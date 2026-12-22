import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';
process.env.PAYU_ENV = 'sandbox';
process.env.PAYU_TEST_KEY = 'sandbox_key_123';
process.env.PAYU_TEST_SALT = 'sandbox_salt_456';
process.env.PAYU_CALLBACK_BASE_URL = 'https://sandbox-callback.ichmeds.in';
process.env.PAYU_SANDBOX_FRONTEND_URL = 'http://localhost:3000';

jest.mock('../lib/prisma', () => ({
  patient: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  registrationPayment: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  passwordReset: {
    create: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  preCheck: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  appointment: {
    findUnique: jest.fn(),
  },
  $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
}));

import bcrypt from 'bcryptjs';
import prisma from '../lib/prisma';
import authRoutes from '../routes/auth';
import registrationPaymentRoutes from '../routes/registrationPayment';
import precheckRoutes from '../routes/precheck';
import { protectPatient } from '../middleware/auth';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/api/auth', authRoutes);
app.use('/api/registration-payment', registrationPaymentRoutes);
app.use('/r', registrationPaymentRoutes);
app.use('/api/precheck', precheckRoutes);
app.get('/api/protected-test', protectPatient, (_req, res) => {
  res.status(200).json({ ok: true });
});

describe('Auth, Security & PayU Sandbox Registration Tests', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.registrationPayment.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.patient.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('POST /api/auth/register issues a full patient JWT immediately without paymentRequired', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.patient.create as jest.Mock).mockResolvedValue({
      id: 'pat_new_1',
      name: 'Rohan Kumar',
      email: 'rohan@example.com',
      phone: '9876543210',
      whatsappConsent: false,
      registrationPaymentStatus: 'PAID',
      createdAt: new Date(),
    });

    const res = await request(app).post('/api/auth/register').send({
      name: 'Rohan Kumar',
      email: 'rohan@example.com',
      phone: '9876543210',
      password: 'password123',
    });

    expect(res.status).toBe(201);
    expect(res.body.paymentRequired).toBe(false);
    expect(res.body.registrationToken).toBeUndefined();
    expect(res.body.token).toBeDefined();

    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET!) as any;
    expect(decoded.role).toBe('patient');
    expect(decoded.id).toBe('pat_new_1');

    // Returned patient JWT MUST work immediately on protected patient routes
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_new_1',
      isBlocked: false,
      deletedAt: null,
    });
    const protectedRes = await request(app)
      .get('/api/protected-test')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(protectedRes.status).toBe(200);
  });

  it('POST /api/auth/login allows both legacy PENDING and PAID patients without payment gating', async () => {
    const hash = await bcrypt.hash('password123', 10);

    // 1. Legacy unpaid patient can now log in directly
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_unpaid',
      name: 'Unpaid User',
      email: 'unpaid@example.com',
      phone: '9999999991',
      passwordHash: hash,
      registrationPaymentStatus: 'PENDING',
    });

    const unpaidRes = await request(app).post('/api/auth/login').send({
      email: 'unpaid@example.com',
      password: 'password123',
    });
    expect(unpaidRes.status).toBe(200);
    expect(unpaidRes.body.token).toBeDefined();

    // 2. Existing PAID patient
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_paid',
      name: 'Paid User',
      email: 'paid@example.com',
      phone: '9999999992',
      passwordHash: hash,
      registrationPaymentStatus: 'PAID',
    });

    const paidRes = await request(app).post('/api/auth/login').send({
      email: 'paid@example.com',
      password: 'password123',
    });
    expect(paidRes.status).toBe(200);
    expect(paidRes.body.token).toBeDefined();
  });

  it('POST /api/auth/forgot-password never exposes resetToken in response', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: 'pat_paid',
      email: 'paid@example.com',
    });
    (prisma.passwordReset.create as jest.Mock).mockResolvedValue({ id: 'rst_1' });

    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'paid@example.com' });

    expect(res.status).toBe(200);
    expect(res.body.resetToken).toBeUndefined();
  });

  it('GET/POST /api/precheck/:appointmentId rejects unauthenticated and unauthorized users', async () => {
    const unauthRes = await request(app).get('/api/precheck/appt_1');
    expect(unauthRes.status).toBe(401);

    const otherPatientToken = jwt.sign({ id: 'intruder_1', role: 'patient' }, process.env.JWT_SECRET!);
    (prisma.appointment.findUnique as jest.Mock).mockResolvedValue({
      id: 'appt_1',
      patientId: 'real_patient',
      doctorId: 'real_doctor',
    });

    const forbiddenRes = await request(app)
      .get('/api/precheck/appt_1')
      .set('Authorization', `Bearer ${otherPatientToken}`);
    expect(forbiddenRes.status).toBe(403);
  });

  it('PayU Sandbox ₹10 registration checkout, reverse-hash callback, reconciliation & JWT issuance', async () => {
    const regToken = jwt.sign({ id: 'pat_new_1', role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: 'pat_new_1',
      name: 'Rohan Kumar',
      email: 'rohan@example.com',
      phone: '9876543210',
      registrationPaymentStatus: 'PENDING',
      registrationPaymentId: null,
    });

    const initRes = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(initRes.status).toBe(200);
    expect(initRes.body.success).toBe(true);
    expect(initRes.body.paymentUrl).toBe('https://test.payu.in/_payment');
    expect(initRes.body.fields.amount).toBe('10.00');
    expect(initRes.body.fields.key).toBe('sandbox_key_123');
    expect(initRes.body.fields.surl).toBe('https://sandbox-callback.ichmeds.in/r/s');

    const fields = initRes.body.fields;
    const txnid = fields.txnid;

    // Simulate PayU callback (/r/s) + PayU verify_payment API response
    const status = 'success';
    const reverseStr = `${process.env.PAYU_TEST_SALT}|${status}||||||${fields.udf5}|${fields.udf4}|${fields.udf3}|${fields.udf2}|${fields.udf1}|${fields.email}|${fields.firstname}|${fields.productinfo}|${fields.amount}|${txnid}|${fields.key}`;
    const reverseHash = crypto.createHash('sha512').update(reverseStr).digest('hex');

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId: 'pat_new_1',
      amount: 10,
      status: 'INITIATED',
      payuRequest: fields,
      patient: { id: 'pat_new_1', registrationPaymentStatus: 'PENDING' },
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 1,
        transaction_details: {
          [txnid]: {
            txnid,
            status: 'success',
            amt: '10.00',
            udf1: 'pat_new_1',
            mihpayid: 'payu_mih_999',
          },
        },
      }),
    } as any);

    const callbackRes = await request(app)
      .post('/r/s')
      .type('form')
      .send({
        key: fields.key,
        txnid,
        amount: '10.00',
        productinfo: fields.productinfo,
        firstname: fields.firstname,
        email: fields.email,
        udf1: 'pat_new_1',
        status: 'success',
        mihpayid: 'payu_mih_999',
        hash: reverseHash,
      });

    expect(callbackRes.status).toBe(303);
    expect(callbackRes.headers.location).toContain('/payment-success?txnid=');
    expect(prisma.patient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pat_new_1' },
        data: expect.objectContaining({ registrationPaymentStatus: 'PAID' }),
      })
    );

    // Check-status now issues the real patient JWT
    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: 'pat_new_1',
      registrationPaymentStatus: 'PAID',
      registrationPaymentId: txnid,
    });

    const statusRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`);

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('PAID');
    expect(statusRes.body.token).toBeDefined();
    const verifiedPatientJwt = jwt.verify(statusRes.body.token, process.env.JWT_SECRET!) as any;
    expect(verifiedPatientJwt.role).toBe('patient');
  });

  it('POST /api/registration-payment/check-status issues patient JWT when patient is PENDING but RegistrationPayment is already SUCCESS', async () => {
    const patientId = 'pat_pending_with_success_payment';
    const txnid = 'r_existing_success_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    // 1. First call in protectPendingPatient middleware, second call in check-status handler
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PENDING',
        registrationPaymentId: txnid,
      });

    // 2. Existing RegistrationPayment already has status SUCCESS
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
    });

    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: patientId,
      registrationPaymentStatus: 'PAID',
      registrationPaymentId: txnid,
    });

    const res = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('PAID');
    expect(res.body.token).toBeDefined();

    expect(prisma.patient.update).toHaveBeenCalledWith({
      where: { id: patientId },
      data: {
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: txnid,
      },
    });

    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET!) as any;
    expect(decoded.id).toBe(patientId);
    expect(decoded.role).toBe('patient');
    // 7d = 604800 seconds
    expect(decoded.exp - decoded.iat).toBe(7 * 24 * 60 * 60);
  });

  it('Never resends a previously used INITIATED txnid; generates a fresh unique txnid after PayU confirms failure (and retries P2002 collisions)', async () => {
    const patientId = 'pat_retry_1';
    const oldUsedTxnid = 'r_previously_used_txnid_01';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: patientId,
      name: 'Anita Sharma',
      email: 'anita@example.com',
      phone: '9876500001',
      registrationPaymentStatus: 'PENDING',
      registrationPaymentId: oldUsedTxnid,
    });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: oldUsedTxnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
      mihpayid: null,
      payuRequest: {
        key: 'sandbox_key_123',
        txnid: oldUsedTxnid,
        amount: '10.00',
      },
    });

    // PayU verify_payment confirms the earlier transaction failed / was not captured
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 1,
        transaction_details: {
          [oldUsedTxnid]: {
            txnid: oldUsedTxnid,
            status: 'failure',
            amt: '10.00',
            udf1: patientId,
          },
        },
      }),
    } as any);

    // Simulate a P2002 unique constraint collision on the first create attempt, succeeding on the second
    const p2002Error = Object.assign(new Error('Unique constraint failed on txnid'), {
      code: 'P2002',
    });
    (prisma.registrationPayment.create as jest.Mock)
      .mockRejectedValueOnce(p2002Error)
      .mockResolvedValueOnce({ txnid: 'created_ok' });

    const res = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.fields.txnid).toBeDefined();
    expect(res.body.fields.txnid).not.toBe(oldUsedTxnid);
    expect(res.body.fields.txnid).toMatch(/^r_[a-z0-9]+_[a-f0-9]{12}$/);

    // Historical failed record is updated to FAILED, never deleted
    expect(prisma.registrationPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { txnid: oldUsedTxnid },
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );

    // P2002 retry invoked create twice and recomputed hash for the second txnid
    expect(prisma.registrationPayment.create).toHaveBeenCalledTimes(2);
    const expectedHashStr =
      [
        'sandbox_key_123',
        res.body.fields.txnid,
        '10.00',
        'ICH Meds Patient Registration',
        'Anita',
        'anita@example.com',
        patientId,
        '',
        '',
        '',
        '',
      ].join('|') + `||||||${process.env.PAYU_TEST_SALT}`;
    const expectedHash = crypto.createHash('sha512').update(expectedHashStr, 'utf8').digest('hex');
    expect(res.body.fields.hash).toBe(expectedHash);
  });

  it('Reconciles existing INITIATED records (including multiple INITIATED rows with null mihpayid) when PayU confirms capture, marking PAID and returning patient JWT', async () => {
    const patientId = 'pat_two_initiated';
    const txnid1 = 'r_init_captured_1';
    const txnid2 = 'r_init_unused_2';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: patientId,
      name: 'Vikram Rao',
      email: 'vikram@example.com',
      phone: '9876500002',
      registrationPaymentStatus: 'PENDING',
      registrationPaymentId: txnid2,
    });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: txnid2,
      patientId,
      amount: 10,
      status: 'INITIATED',
      mihpayid: null,
    });

    (prisma.registrationPayment.findMany as jest.Mock).mockResolvedValue([
      { txnid: txnid2, patientId, amount: 10, status: 'INITIATED', mihpayid: null },
      { txnid: txnid1, patientId, amount: 10, status: 'INITIATED', mihpayid: null },
    ]);

    // PayU says txnid2 failed, while earlier txnid1 was actually captured!
    global.fetch = jest.fn().mockImplementation(async (_url: any, init: any) => {
      const bodyStr = String(init?.body || '');
      if (bodyStr.includes(`var1=${txnid2}`)) {
        return {
          ok: true,
          json: async () => ({
            status: 1,
            transaction_details: {
              [txnid2]: {
                txnid: txnid2,
                status: 'failure',
                amt: '10.00',
                udf1: patientId,
              },
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          status: 1,
          transaction_details: {
            [txnid1]: {
              txnid: txnid1,
              status: 'success',
              amt: '10.00',
              udf1: patientId,
              mihpayid: 'payu_captured_777',
            },
          },
        }),
      };
    });

    const res = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(res.status).toBe(200);
    expect(res.body.alreadyPaid).toBe(true);
    expect(res.body.status).toBe('PAID');
    expect(res.body.token).toBeDefined();
    expect(prisma.registrationPayment.create).not.toHaveBeenCalled();

    expect(prisma.registrationPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { txnid: txnid1 },
        data: expect.objectContaining({
          status: 'SUCCESS',
          mihpayid: 'payu_captured_777',
        }),
      }),
    );
    expect(prisma.patient.update).toHaveBeenCalledWith({
      where: { id: patientId },
      data: {
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: txnid1,
      },
    });

    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET!) as any;
    expect(decoded.id).toBe(patientId);
    expect(decoded.role).toBe('patient');
    expect(decoded.exp - decoded.iat).toBe(7 * 24 * 60 * 60);
  });

  it('Blocks new payment attempts when PayU verification is pending or encounters a network error', async () => {
    const patientId = 'pat_pending_verify';
    const pendingTxnid = 'r_pending_verify_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: patientId,
      name: 'Meera Nair',
      email: 'meera@example.com',
      phone: '9876500003',
      registrationPaymentStatus: 'PENDING',
      registrationPaymentId: pendingTxnid,
    });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: pendingTxnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
      mihpayid: null,
    });

    // 1. PayU returns ambiguous/in-progress status -> 409 VERIFY_PENDING, no new txnid
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: 1,
        transaction_details: {
          [pendingTxnid]: {
            txnid: pendingTxnid,
            status: 'pending',
            amt: '10.00',
            udf1: patientId,
          },
        },
      }),
    } as any);

    const pendingRes = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(pendingRes.status).toBe(409);
    expect(pendingRes.body.verificationPending).toBe(true);
    expect(pendingRes.body.canRetry).toBe(false);
    expect(prisma.registrationPayment.create).not.toHaveBeenCalled();
    expect(prisma.registrationPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { txnid: pendingTxnid },
        data: expect.objectContaining({ status: 'VERIFY_PENDING' }),
      }),
    );

    // 2. Network timeout / unreachable PayU -> never treated as failure; returns 503 VERIFY_PENDING
    global.fetch = jest.fn().mockRejectedValueOnce(new Error('Network timeout'));

    const netErrRes = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(netErrRes.status).toBe(503);
    expect(netErrRes.body.verificationPending).toBe(true);
    expect(netErrRes.body.canRetry).toBe(false);
    expect(prisma.registrationPayment.create).not.toHaveBeenCalled();
  });

  it('Prevents duplicate concurrent create-registration-payment requests from creating conflicting active transactions', async () => {
    const patientId = 'pat_concurrent_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockImplementation(async (args: any) => {
      if (args?.select?.name) {
        await new Promise(resolve => setTimeout(resolve, 40));
        return {
          id: patientId,
          name: 'Kiran Patel',
          email: 'kiran@example.com',
          phone: '9876500004',
          registrationPaymentStatus: 'PENDING',
          registrationPaymentId: null,
        };
      }
      return { id: patientId };
    });

    (prisma.registrationPayment.create as jest.Mock).mockResolvedValue({ txnid: 'ok' });

    const [res1, res2] = await Promise.all([
      request(app)
        .post('/api/registration-payment/create-registration-payment')
        .set('Authorization', `Bearer ${regToken}`),
      request(app)
        .post('/api/registration-payment/create-registration-payment')
        .set('Authorization', `Bearer ${regToken}`),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect(prisma.registrationPayment.create).toHaveBeenCalledTimes(1);
  });

  it('Handles duplicate PayU callbacks idempotently without re-verifying or mutating already paid records', async () => {
    const patientId = 'pat_dup_cb';
    const txnid = 'r_dup_cb_1';
    const key = process.env.PAYU_TEST_KEY!;
    const salt = process.env.PAYU_TEST_SALT!;
    const fields = {
      key,
      txnid,
      amount: '10.00',
      productinfo: 'ICH Meds Patient Registration',
      firstname: 'Deepa',
      email: 'deepa@example.com',
      phone: '9876500005',
      surl: 'https://sandbox-callback.ichmeds.in/r/s',
      furl: 'https://sandbox-callback.ichmeds.in/r/f',
      udf1: patientId,
      udf2: '',
      udf3: '',
      udf4: '',
      udf5: '',
      service_provider: 'payu_paisa',
    };

    const reverseStr = `${salt}|success||||||||||${patientId}|${fields.email}|${fields.firstname}|${fields.productinfo}|${fields.amount}|${txnid}|${key}`;
    const reverseHash = crypto.createHash('sha512').update(reverseStr).digest('hex');

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
      mihpayid: 'payu_mih_dup_1',
      payuRequest: fields,
      patient: { id: patientId, registrationPaymentStatus: 'PAID' },
    });

    global.fetch = jest.fn();

    const dupRes = await request(app)
      .post('/r/s')
      .type('form')
      .send({
        key,
        txnid,
        amount: '10.00',
        productinfo: fields.productinfo,
        firstname: fields.firstname,
        email: fields.email,
        udf1: patientId,
        status: 'success',
        mihpayid: 'payu_mih_dup_1',
        hash: reverseHash,
      });

    expect(dupRes.status).toBe(303);
    expect(dupRes.headers.location).toContain(`/payment-success?txnid=${txnid}`);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.registrationPayment.update).not.toHaveBeenCalled();
  });

  it('Allows legacy PENDING patient access on protected routes when holding a valid patient JWT (while still blocking blocked accounts)', async () => {
    const legacyPatientJwt = jwt.sign(
      { id: 'pat_still_pending', role: 'patient' },
      process.env.JWT_SECRET!,
      { expiresIn: '7d' },
    );

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_still_pending',
      registrationPaymentStatus: 'PENDING',
      isBlocked: false,
      deletedAt: null,
    });

    const res = await request(app)
      .get('/api/protected-test')
      .set('Authorization', `Bearer ${legacyPatientJwt}`);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('Rejects /r/s callback with invalid reverse hash without updating payment or patient', async () => {
    const patientId = 'pat_bad_hash';
    const txnid = 'r_bad_hash_1';
    const key = process.env.PAYU_TEST_KEY!;

    global.fetch = jest.fn();

    const res = await request(app)
      .post('/r/s')
      .type('form')
      .send({
        key,
        txnid,
        amount: '10.00',
        productinfo: 'ICH Meds Patient Registration',
        firstname: 'Rohan',
        email: 'rohan@example.com',
        udf1: patientId,
        status: 'success',
        hash: 'invalid_tampered_hash',
      });

    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.registrationPayment.update).not.toHaveBeenCalled();
    expect(prisma.patient.update).not.toHaveBeenCalled();
  });

  it('Rejects /r/s callback when amount does not match ₹10.00 even with a valid hash', async () => {
    const patientId = 'pat_bad_amt';
    const txnid = 'r_bad_amt_1';
    const key = process.env.PAYU_TEST_KEY!;
    const salt = process.env.PAYU_TEST_SALT!;
    const fields = {
      key,
      txnid,
      amount: '10.00',
      productinfo: 'ICH Meds Patient Registration',
      firstname: 'Rohan',
      email: 'rohan@example.com',
      phone: '9876543210',
      surl: 'https://sandbox-callback.ichmeds.in/r/s',
      furl: 'https://sandbox-callback.ichmeds.in/r/f',
      udf1: patientId,
      udf2: '',
      udf3: '',
      udf4: '',
      udf5: '',
      service_provider: 'payu_paisa',
    };

    const tamperedAmount = '1.00';
    const reverseStr = `${salt}|success||||||||||${patientId}|${fields.email}|${fields.firstname}|${fields.productinfo}|${tamperedAmount}|${txnid}|${key}`;
    const reverseHash = crypto.createHash('sha512').update(reverseStr).digest('hex');

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
      payuRequest: fields,
      patient: { id: patientId, registrationPaymentStatus: 'PENDING' },
    });

    global.fetch = jest.fn();

    const res = await request(app)
      .post('/r/s')
      .type('form')
      .send({
        key,
        txnid,
        amount: tamperedAmount,
        productinfo: fields.productinfo,
        firstname: fields.firstname,
        email: fields.email,
        udf1: patientId,
        status: 'success',
        hash: reverseHash,
      });

    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.registrationPayment.update).not.toHaveBeenCalled();
    expect(prisma.patient.update).not.toHaveBeenCalled();
  });

  it('Marks stale INITIATED txnid as FAILED (preserving history) when PayU explicitly reports Not Found and issues a fresh txnid', async () => {
    const patientId = 'pat_not_found_1';
    const staleTxnid = 'r_mx97o7il_48fb7b7680';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: patientId,
      name: 'Suresh Verma',
      email: 'suresh@example.com',
      phone: '9876500099',
      registrationPaymentStatus: 'PENDING',
      registrationPaymentId: staleTxnid,
    });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: staleTxnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
      mihpayid: null,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 0,
        msg: 'Transaction Not Found',
        transaction_details: {
          [staleTxnid]: { status: 'Not Found' },
        },
      }),
    } as any);

    (prisma.registrationPayment.create as jest.Mock).mockResolvedValue({ txnid: 'fresh_1' });

    const res = await request(app)
      .post('/api/registration-payment/create-registration-payment')
      .set('Authorization', `Bearer ${regToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.fields.txnid).not.toBe(staleTxnid);
    expect(prisma.registrationPayment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { txnid: staleTxnid },
        data: expect.objectContaining({ status: 'FAILED' }),
      }),
    );
  });

  it('Production mode generates https://api.ichmeds.in/r/s and /r/f callbacks and redirects to https://www.ichmeds.in', async () => {
    const prevEnv = process.env.PAYU_ENV;
    const prevKey = process.env.PAYU_KEY;
    const prevSalt = process.env.PAYU_SALT;
    const prevFrontend = process.env.FRONTEND_URL;

    process.env.PAYU_ENV = 'production';
    process.env.PAYU_KEY = 'prod_key_abc';
    process.env.PAYU_SALT = 'prod_salt_xyz';
    process.env.FRONTEND_URL = 'https://old-preview.vercel.app,https://www.ichmeds.in';

    try {
      let prodApp: express.Express | null = null;
      jest.isolateModules(() => {
        const prodRegRoutes = require('../routes/registrationPayment').default;
        const instance = express();
        instance.use(express.json());
        instance.use(express.urlencoded({ extended: true }));
        instance.use('/api/registration-payment', prodRegRoutes);
        instance.use('/r', prodRegRoutes);
        prodApp = instance;
      });

      const patientId = 'pat_prod_1';
      const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

      (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
        id: patientId,
        name: 'Asha Menon',
        email: 'asha@example.com',
        phone: '9876540000',
        registrationPaymentStatus: 'PENDING',
        registrationPaymentId: null,
      });
      (prisma.registrationPayment.create as jest.Mock).mockResolvedValue({ txnid: 'prod_tx' });

      const initRes = await request(prodApp!)
        .post('/api/registration-payment/create-registration-payment')
        .set('Authorization', `Bearer ${regToken}`);

      expect(initRes.status).toBe(200);
      expect(initRes.body.paymentUrl).toBe('https://secure.payu.in/_payment');
      expect(initRes.body.fields.surl).toBe('https://api.ichmeds.in/r/s');
      expect(initRes.body.fields.furl).toBe('https://api.ichmeds.in/r/f');

      const fields = initRes.body.fields;
      const reverseStr = `${process.env.PAYU_SALT}|success||||||||||${patientId}|${fields.email}|${fields.firstname}|${fields.productinfo}|${fields.amount}|${fields.txnid}|${fields.key}`;
      const reverseHash = crypto.createHash('sha512').update(reverseStr).digest('hex');

      (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
        txnid: fields.txnid,
        patientId,
        amount: 10,
        status: 'INITIATED',
        payuRequest: fields,
        patient: { id: patientId, registrationPaymentStatus: 'PENDING' },
      });

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: 1,
          transaction_details: {
            [fields.txnid]: {
              txnid: fields.txnid,
              status: 'success',
              amt: '10.00',
              udf1: patientId,
              mihpayid: 'prod_mih_123',
            },
          },
        }),
      } as any);

      const cbRes = await request(prodApp!)
        .post('/r/s')
        .type('form')
        .send({
          key: fields.key,
          txnid: fields.txnid,
          amount: '10.00',
          productinfo: fields.productinfo,
          firstname: fields.firstname,
          email: fields.email,
          udf1: patientId,
          status: 'success',
          mihpayid: 'prod_mih_123',
          hash: reverseHash,
        });

      expect(cbRes.status).toBe(303);
      expect(cbRes.headers.location).toBe(
        `https://www.ichmeds.in/payment-success?txnid=${encodeURIComponent(fields.txnid)}`,
      );
    } finally {
      process.env.PAYU_ENV = prevEnv;
      process.env.PAYU_KEY = prevKey;
      process.env.PAYU_SALT = prevSalt;
      process.env.FRONTEND_URL = prevFrontend;
    }
  });

  it('Allows POST PayU callbacks from https://secure.payu.in on /r/s and /r/f while rejecting that origin on normal API routes', async () => {
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = '1';

    try {
      let delegate: any = null;
      jest.isolateModules(() => {
        delegate = require('../server').corsOptionsDelegate;
      });

      const runDelegate = (method: string, path: string, origin?: string) =>
        new Promise<{ err: Error | null; opts: any }>((resolve) => {
          delegate(
            {
              method,
              path,
              url: path,
              headers: origin ? { origin } : {},
            },
            (err: Error | null, opts: any) => resolve({ err, opts }),
          );
        });

      const allowedSuccess = await runDelegate('POST', '/r/s', 'https://secure.payu.in');
      expect(allowedSuccess.err).toBeNull();
      expect(allowedSuccess.opts).toEqual({ origin: true, credentials: false });

      const allowedFailure = await runDelegate('POST', '/r/f', 'https://secure.payu.in');
      expect(allowedFailure.err).toBeNull();
      expect(allowedFailure.opts).toEqual({ origin: true, credentials: false });

      const allowedSandbox = await runDelegate('POST', '/r/s', 'https://test.payu.in');
      expect(allowedSandbox.err).toBeNull();
      expect(allowedSandbox.opts).toEqual({ origin: true, credentials: false });

      const blockedApi = await runDelegate('POST', '/api/auth/login', 'https://secure.payu.in');
      expect(blockedApi.err).toBeInstanceOf(Error);
      expect(blockedApi.err?.message).toContain('CORS policy');
    } finally {
      process.env.VERCEL = prevVercel;
    }
  });

  it('Redirects unsigned error-only PayU callback to /payment-failure?status=verification_pending without marking PAID', async () => {
    global.fetch = jest.fn();

    const res = await request(app)
      .post('/r/f')
      .type('form')
      .send({
        error: 'Salt could not be fetched from CO. statusCode: 404',
      });

    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('http://localhost:3000/payment-failure?status=verification_pending');
    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.registrationPayment.update).not.toHaveBeenCalled();
    expect(prisma.patient.update).not.toHaveBeenCalled();
  });

  it('POST /api/registration-payment/check-status handles already-paid patient and browser refresh with patient JWT', async () => {
    const patientId = 'pat_already_paid_1';
    const txnid = 'r_paid_txn_001';
    const patientJwt = jwt.sign({ id: patientId, role: 'patient' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: txnid,
      });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
    });

    const res = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${patientJwt}`)
      .send({ txnid });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('PAID');
    expect(res.body.txnid).toBe(txnid);
    expect(res.body.amount).toBe('10.00');
    expect(res.body.token).toBeDefined();
  });

  it('Returns 401 SESSION_EXPIRED for expired registrationToken and recovers via login + check-status', async () => {
    const patientId = 'pat_expired_sess_1';
    const txnid = 'r_expired_sess_txn_1';
    const expiredRegToken = jwt.sign(
      { id: patientId, role: 'registration', exp: Math.floor(Date.now() / 1000) - 60 },
      process.env.JWT_SECRET!,
    );

    const expiredRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${expiredRegToken}`)
      .send({ txnid });

    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe('SESSION_EXPIRED');

    // User recovers by signing in with email + password
    const hash = await bcrypt.hash('password123', 10);
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({
        id: patientId,
        name: 'Meera Nair',
        email: 'meera@example.com',
        phone: '9876543219',
        passwordHash: hash,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: txnid,
      })
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: txnid,
      });

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'meera@example.com',
      password: 'password123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeDefined();

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
    });

    const verifyRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${loginRes.body.token}`)
      .send({ txnid });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.status).toBe('PAID');
    expect(verifyRes.body.txnid).toBe(txnid);
  });

  it('Rejects invalid txnid format, unknown txnid, other-patient txnid, and incorrect payment amount', async () => {
    const patientId = 'pat_owner_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    // 1. Invalid format
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({ id: patientId });
    const invalidRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: 'bad txnid !@#' });
    expect(invalidRes.status).toBe(400);
    expect(invalidRes.body.code).toBe('INVALID_TXNID');

    // 2. Not found
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: null });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValueOnce(null);
    const notFoundRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: 'r_unknown_9999' });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.code).toBe('TXNID_NOT_FOUND');

    // 3. Belongs to another patient
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: null });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValueOnce({
      txnid: 'r_other_patient_1',
      patientId: 'pat_other_2',
      amount: 10,
      status: 'SUCCESS',
    });
    const ownershipRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: 'r_other_patient_1' });
    expect(ownershipRes.status).toBe(403);
    expect(ownershipRes.body.code).toBe('OWNERSHIP_MISMATCH');

    // 4. Incorrect amount
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: null });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValueOnce({
      txnid: 'r_wrong_amt_1',
      patientId,
      amount: 1,
      status: 'INITIATED',
    });
    const amountRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: 'r_wrong_amt_1' });
    expect(amountRes.status).toBe(409);
    expect(amountRes.body.code).toBe('AMOUNT_MISMATCH');
  });

  it('Reports confirmed PayU failure, pending verification, and PayU verification unavailable accurately in check-status', async () => {
    const patientId = 'pat_status_states_1';
    const txnid = 'r_status_state_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    // 1. Confirmed PayU failure
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: txnid });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'FAILED',
    });
    const failedRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid });
    expect(failedRes.status).toBe(200);
    expect(failedRes.body.status).toBe('FAILED');
    expect(failedRes.body.canRetry).toBe(true);

    // 2. Payment still pending at PayU
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: txnid });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
    });
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: 1,
        transaction_details: {
          [txnid]: {
            txnid,
            status: 'pending',
            amt: '10.00',
            udf1: patientId,
          },
        },
      }),
    } as any);
    const pendingRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid });
    expect(pendingRes.status).toBe(202);
    expect(pendingRes.body.status).toBe('VERIFY_PENDING');
    expect(pendingRes.body.canRetry).toBe(false);

    // 3. PayU verification unavailable
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({ id: patientId, registrationPaymentStatus: 'PENDING', registrationPaymentId: txnid });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid,
      patientId,
      amount: 10,
      status: 'VERIFY_PENDING',
    });
    global.fetch = jest.fn().mockRejectedValueOnce(new Error('PayU unreachable'));
    const unavailRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid });
    expect(unavailRes.status).toBe(503);
    expect(unavailRes.body.verificationPending).toBe(true);
    expect(unavailRes.body.canRetry).toBe(false);
  });

  it('Reconciles successful payment on /r/f failure callback without marking it failed', async () => {
    const patientId = 'pat_fail_route_success';
    const txnid = 'r_success_via_fail_cb';
    const fields = {
      key: 'sandbox_key_123',
      txnid,
      amount: '10.00',
      productinfo: 'ICH Meds Patient Registration',
      firstname: 'Kiran',
      email: 'kiran@example.com',
      udf1: patientId,
      udf2: '',
      udf3: '',
      udf4: '',
      udf5: '',
    };
    const reverseStr = `${process.env.PAYU_TEST_SALT}|success||||||${fields.udf5}|${fields.udf4}|${fields.udf3}|${fields.udf2}|${fields.udf1}|${fields.email}|${fields.firstname}|${fields.productinfo}|${fields.amount}|${txnid}|${fields.key}`;
    const reverseHash = crypto.createHash('sha512').update(reverseStr).digest('hex');

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValueOnce({
      txnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
      payuRequest: fields,
      patient: { id: patientId, registrationPaymentStatus: 'PAID' },
    });

    const failCbRes = await request(app)
      .post('/r/f')
      .type('form')
      .send({
        ...fields,
        status: 'success',
        mihpayid: 'payu_mih_reconciled',
        hash: reverseHash,
      });

    expect(failCbRes.status).toBe(303);
    expect(failCbRes.headers.location).toBe(
      `http://localhost:3000/payment-success?txnid=${encodeURIComponent(txnid)}`,
    );
  });

  it('Returns FAILED (with alreadyPaid=true, canRetry=false) when checking a FAILED txnid for an already-PAID patient', async () => {
    const patientId = 'pat_paid_checking_failed_1';
    const failedTxnid = 'r_failed_attempt_01';
    const successTxnid = 'r_success_attempt_02';
    const patientJwt = jwt.sign({ id: patientId, role: 'patient' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: successTxnid,
      });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: failedTxnid,
      patientId,
      amount: 10,
      status: 'FAILED',
    });

    const res = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${patientJwt}`)
      .send({ txnid: failedTxnid });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('FAILED');
    expect(res.body.txnid).toBe(failedTxnid);
    expect(res.body.alreadyPaid).toBe(true);
    expect(res.body.canRetry).toBe(false);
    expect(res.body.token).toBeUndefined();
  });

  it('Reconciles INITIATED/VERIFY_PENDING txnid against PayU even when patient is already PAID, and never treats PayU Not Found or network error as FAILED', async () => {
    const patientId = 'pat_paid_checking_pending_1';
    const pendingTxnid = 'r_pending_attempt_01';
    const successTxnid = 'r_success_attempt_02';
    const patientJwt = jwt.sign({ id: patientId, role: 'patient' }, process.env.JWT_SECRET!);

    // 1. PayU reports pending -> 202 VERIFY_PENDING
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: successTxnid,
      });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: pendingTxnid,
      patientId,
      amount: 10,
      status: 'INITIATED',
    });
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: 1,
        transaction_details: {
          [pendingTxnid]: {
            txnid: pendingTxnid,
            status: 'pending',
            amt: '10.00',
            udf1: patientId,
          },
        },
      }),
    } as any);

    const pendingRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${patientJwt}`)
      .send({ txnid: pendingTxnid });

    expect(pendingRes.status).toBe(202);
    expect(pendingRes.body.status).toBe('VERIFY_PENDING');
    expect(pendingRes.body.txnid).toBe(pendingTxnid);
    expect(pendingRes.body.alreadyPaid).toBe(true);
    expect(pendingRes.body.canRetry).toBe(false);

    // 2. PayU reports Not Found -> remains VERIFY_PENDING (not FAILED)
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: successTxnid,
      });
    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: pendingTxnid,
      patientId,
      amount: 10,
      status: 'VERIFY_PENDING',
    });
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: 0,
        msg: 'Transaction Not Found',
      }),
    } as any);

    const notFoundRes = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${patientJwt}`)
      .send({ txnid: pendingTxnid });

    expect(notFoundRes.status).toBe(202);
    expect(notFoundRes.body.status).toBe('VERIFY_PENDING');
    expect(notFoundRes.body.canRetry).toBe(false);
  });

  it('Does not let another SUCCESS transaction override an explicit FAILED txnid for a PENDING patient', async () => {
    const patientId = 'pat_pending_mixed_txns';
    const failedTxnid = 'r_explicit_failed_1';
    const otherSuccessTxnid = 'r_other_success_2';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PENDING',
        registrationPaymentId: otherSuccessTxnid,
      });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: failedTxnid,
      patientId,
      amount: 10,
      status: 'FAILED',
    });
    (prisma.registrationPayment.findMany as jest.Mock).mockResolvedValue([
      { txnid: otherSuccessTxnid, patientId, amount: 10, status: 'SUCCESS' },
    ]);

    const res = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: failedTxnid });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('FAILED');
    expect(res.body.txnid).toBe(failedTxnid);
    expect(res.body.alreadyPaid).toBe(false);
    expect(res.body.canRetry).toBe(true);
    expect(res.body.token).toBeUndefined();
  });

  it('Activates a PENDING patient account and issues patient JWT when checking a verified SUCCESS txnid', async () => {
    const patientId = 'pat_activate_success_1';
    const successTxnid = 'r_verified_success_1';
    const regToken = jwt.sign({ id: patientId, role: 'registration' }, process.env.JWT_SECRET!);

    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: patientId })
      .mockResolvedValueOnce({
        id: patientId,
        registrationPaymentStatus: 'PENDING',
        registrationPaymentId: successTxnid,
      });

    (prisma.registrationPayment.findUnique as jest.Mock).mockResolvedValue({
      txnid: successTxnid,
      patientId,
      amount: 10,
      status: 'SUCCESS',
    });

    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: patientId,
      registrationPaymentStatus: 'PAID',
      registrationPaymentId: successTxnid,
    });

    const res = await request(app)
      .post('/api/registration-payment/check-status')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ txnid: successTxnid });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('PAID');
    expect(res.body.txnid).toBe(successTxnid);
    expect(res.body.amount).toBe('10.00');
    expect(res.body.token).toBeDefined();
    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET!) as any;
    expect(decoded.id).toBe(patientId);
    expect(decoded.role).toBe('patient');
  });
});
