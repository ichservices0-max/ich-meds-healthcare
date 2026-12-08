import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma';
import { protectPendingPatient } from '../middleware/auth';

const router = Router();

const AMOUNT = '10.00';
const PRODUCT_INFO = 'ICH Meds Patient Registration';
const MAX_TXNID_ATTEMPTS = 5;
const PAYU_ENV = (process.env.PAYU_ENV || 'production').trim().toLowerCase();
const PAYU_IS_SANDBOX = PAYU_ENV === 'sandbox';

// In-process per-patient lock preventing concurrent duplicate payment creation requests.
const activePatientPaymentLocks = new Set<string>();

const safeErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unexpected error';

const generateTxnId = (): string =>
  `r_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;

const isUniqueConstraintError = (error: unknown): boolean =>
  Boolean(
    error &&
      typeof error === 'object' &&
      (error as { code?: string }).code === 'P2002',
  );

const signPatientJwt = (patientId: string): string | null => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    console.error('JWT_SECRET is not defined in environment variables.');
    return null;
  }
  return jwt.sign({ id: patientId, role: 'patient' }, jwtSecret, {
    expiresIn: '7d',
  });
};

const getBackendUrl = (): string => {
  if (!PAYU_IS_SANDBOX) return 'https://api.ichmeds.in';
  const url = (process.env.PAYU_CALLBACK_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!url.startsWith('https://')) {
    throw new Error('A valid HTTPS PAYU_CALLBACK_BASE_URL is required for sandbox.');
  }
  return url;
};

const PAYU_PAYMENT_URL = PAYU_IS_SANDBOX
  ? 'https://test.payu.in/_payment'
  : 'https://secure.payu.in/_payment';

const PAYU_VERIFY_URL = PAYU_IS_SANDBOX
  ? 'https://test.payu.in/merchant/postservice.php?form=2'
  : 'https://info.payu.in/merchant/postservice.php?form=2';

const getPayUCredentials = (): { key: string; salt: string } => {
  const key = PAYU_IS_SANDBOX ? process.env.PAYU_TEST_KEY : process.env.PAYU_KEY;
  const salt = PAYU_IS_SANDBOX ? process.env.PAYU_TEST_SALT : process.env.PAYU_SALT;

  if (!key || !salt) {
    throw new Error(`PayU ${PAYU_ENV} credentials are not configured.`);
  }

  return { key, salt };
};

type PayUFields = {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  surl: string;
  furl: string;
  hash: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4: string;
  udf5: string;
  service_provider: string;
};

const sha512 = (value: string): string =>
  crypto.createHash('sha512').update(value, 'utf8').digest('hex');

const safeEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a.toLowerCase(), 'utf8');
  const right = Buffer.from(b.toLowerCase(), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const frontendUrl = (): string => {
  if (PAYU_IS_SANDBOX) {
    return process.env.PAYU_SANDBOX_FRONTEND_URL || 'http://localhost:3000';
  }

  const configured = (process.env.FRONTEND_URL || '')
    .split(',')
    .map(value => value.trim())
    .filter(value => value.startsWith('https://'));

  return (
    configured.find(value => value === 'https://www.ichmeds.in') ||
    configured.find(value => value.includes('ichmeds.in')) ||
    configured[0] ||
    'https://www.ichmeds.in'
  );
};

const verifyResponseHash = (
  response: Record<string, any>,
  salt: string,
): boolean => {
  const key = String(response.key || '');
  const status = String(response.status || '');
  const txnid = String(response.txnid || '');
  const amount = String(response.amount || '');
  const productinfo = String(response.productinfo || '');
  const firstname = String(response.firstname || '');
  const email = String(response.email || '');
  const udf1 = String(response.udf1 || '');
  const udf2 = String(response.udf2 || '');
  const udf3 = String(response.udf3 || '');
  const udf4 = String(response.udf4 || '');
  const udf5 = String(response.udf5 || '');
  const additionalCharges = String(
    response.additional_charges || response.additionalCharges || '',
  );

  const reverseString = additionalCharges
    ? `${additionalCharges}|${salt}|${status}||||||${udf5}|${udf4}|${udf3}|${udf2}|${udf1}|${email}|${firstname}|${productinfo}|${amount}|${txnid}|${key}`
    : `${salt}|${status}||||||${udf5}|${udf4}|${udf3}|${udf2}|${udf1}|${email}|${firstname}|${productinfo}|${amount}|${txnid}|${key}`;

  return Boolean(response.hash) &&
    safeEqual(sha512(reverseString), String(response.hash));
};

const verifyWithPayU = async (txnid: string, key: string, salt: string) => {
  const command = 'verify_payment';
  const hash = sha512(`${key}|${command}|${txnid}|${salt}`);

  const body = new URLSearchParams({
    key,
    command,
    var1: txnid,
    hash,
  });

  const response = await fetch(PAYU_VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`PayU verification HTTP ${response.status}`);
  }

  const result = await response.json() as Record<string, any>;
  const details = result.transaction_details?.[txnid];

  const detailStatus =
    details && typeof details === 'object'
      ? String(details.status || '').trim().toLowerCase()
      : '';
  const notFoundMsg = /not found|no transaction/i.test(
    String(result.msg || (typeof details === 'string' ? details : '')),
  );

  if (detailStatus === 'not found' || (result.status === 0 && notFoundMsg)) {
    return {
      payuNotFound: true,
      txnid,
      status: 'not_found',
      msg: String(result.msg || 'Transaction not found at PayU'),
    } as Record<string, any>;
  }

  if (result.status !== 1 || !details || typeof details !== 'object') {
    throw new Error('PayU did not return verified transaction details.');
  }

  return details as Record<string, any>;
};

type ReconciliationResult =
  | { kind: 'NONE' }
  | { kind: 'CONFIRMED_FAILED'; txnid: string }
  | { kind: 'PAID'; txnid: string; token: string; source: 'db' | 'payu' }
  | { kind: 'VERIFY_PENDING'; txnid: string }
  | { kind: 'VERIFY_UNAVAILABLE'; txnid: string }
  | { kind: 'MISMATCH_BLOCK'; txnid: string }
  | { kind: 'OWNERSHIP_MISMATCH' }
  | { kind: 'UNEXPECTED_STATUS' }
  | { kind: 'CONFIG_ERROR' };

const reconcilePatientRegistrationPayments = async (
  patientId: string,
  linkedTxnid: string | null,
  key: string,
  salt: string,
  strictLinkedTxnid = false,
): Promise<ReconciliationResult> => {
  let linkedPayment: Record<string, any> | null = null;

  if (linkedTxnid) {
    linkedPayment = (await prisma.registrationPayment.findUnique({
      where: { txnid: linkedTxnid },
    })) as Record<string, any> | null;

    if (!linkedPayment || linkedPayment.patientId !== patientId) {
      return { kind: 'OWNERSHIP_MISMATCH' };
    }
  }

  const findManyFn = (
    prisma.registrationPayment as unknown as {
      findMany?: (args: Record<string, unknown>) => Promise<Record<string, any>[]>;
    }
  ).findMany;

  const otherActivePayments =
    !strictLinkedTxnid && typeof findManyFn === 'function'
      ? ((await findManyFn({
          where: {
            patientId,
            status: { in: ['SUCCESS', 'INITIATED', 'VERIFY_PENDING'] },
          },
          orderBy: { createdAt: 'desc' },
        })) ?? [])
      : [];

  const seenTxnIds = new Set<string>();
  const candidates: Record<string, any>[] = [];

  for (const item of [
    ...(linkedPayment ? [linkedPayment] : []),
    ...otherActivePayments,
  ]) {
    if (item && typeof item.txnid === 'string' && !seenTxnIds.has(item.txnid)) {
      seenTxnIds.add(item.txnid);
      candidates.push(item);
    }
  }

  if (candidates.length === 0) {
    return { kind: 'NONE' };
  }

  // 1. Check if any transaction belonging to this patient is already verified SUCCESS in DB.
  const existingSuccess = candidates.find(item => item.status === 'SUCCESS');
  if (existingSuccess) {
    if (
      existingSuccess.patientId !== patientId ||
      Number(existingSuccess.amount).toFixed(2) !== AMOUNT
    ) {
      return { kind: 'OWNERSHIP_MISMATCH' };
    }

    await prisma.patient.update({
      where: { id: patientId },
      data: {
        registrationPaymentStatus: 'PAID',
        registrationPaymentId: existingSuccess.txnid,
      },
    });

    const token = signPatientJwt(patientId);
    if (!token) {
      return { kind: 'CONFIG_ERROR' };
    }

    return {
      kind: 'PAID',
      txnid: existingSuccess.txnid,
      token,
      source: 'db',
    };
  }

  if (
    linkedPayment &&
    linkedPayment.status !== 'INITIATED' &&
    linkedPayment.status !== 'VERIFY_PENDING' &&
    linkedPayment.status !== 'FAILED'
  ) {
    return { kind: 'UNEXPECTED_STATUS' };
  }

  const unresolved = candidates.filter(
    item => item.status === 'INITIATED' || item.status === 'VERIFY_PENDING',
  );

  if (unresolved.length === 0) {
    if (linkedPayment && linkedPayment.status === 'FAILED') {
      await prisma.patient.updateMany({
        where: {
          id: patientId,
          registrationPaymentId: linkedPayment.txnid,
          registrationPaymentStatus: 'PENDING',
        },
        data: { registrationPaymentId: null },
      });
      return { kind: 'CONFIRMED_FAILED', txnid: linkedPayment.txnid };
    }
    return { kind: 'NONE' };
  }

  let mismatchTxnid: string | null = null;
  let unavailableTxnid: string | null = null;
  let pendingTxnid: string | null = null;

  // 2. Reconcile every unresolved INITIATED / VERIFY_PENDING transaction with PayU.
  for (const payment of unresolved) {
    const candidateTxnid = String(payment.txnid);

    if (
      payment.patientId !== patientId ||
      Number(payment.amount).toFixed(2) !== AMOUNT
    ) {
      return { kind: 'OWNERSHIP_MISMATCH' };
    }

    try {
      const verified = await verifyWithPayU(candidateTxnid, key, salt);

      // PayU explicitly confirmed this txnid has no record at PayU (e.g. abandoned before submission).
      // When verifying an explicit txnid (strictLinkedTxnid), never assume Not Found means failure—keep VERIFY_PENDING.
      // When reconciling for a new payment attempt, mark stale INITIATED as FAILED (preserving history) so a fresh txnid can be issued.
      if (verified.payuNotFound === true) {
        if (strictLinkedTxnid) {
          await prisma.registrationPayment.update({
            where: { txnid: candidateTxnid },
            data: {
              status: 'VERIFY_PENDING',
              payuResponse: verified,
            },
          });
          pendingTxnid = pendingTxnid || candidateTxnid;
          continue;
        }
        await prisma.$transaction([
          prisma.registrationPayment.update({
            where: { txnid: candidateTxnid },
            data: {
              status: 'FAILED',
              payuResponse: verified,
            },
          }),
          prisma.patient.updateMany({
            where: {
              id: patientId,
              registrationPaymentId: candidateTxnid,
              registrationPaymentStatus: 'PENDING',
            },
            data: { registrationPaymentId: null },
          }),
        ]);
        continue;
      }

      const verifiedStatus = String(verified.status || '').toLowerCase();
      const rawAmount =
        verified.amt ?? verified.amount ?? verified.transaction_amount;
      const verifiedAmount = Number(rawAmount).toFixed(2);

      // Never reconcile a different transaction, amount, or patient ID.
      if (
        String(verified.txnid) !== candidateTxnid ||
        verifiedAmount !== AMOUNT ||
        String(verified.udf1) !== patientId
      ) {
        console.error(
          'Registration status check returned mismatched transaction details.',
        );
        await prisma.registrationPayment.updateMany({
          where: {
            txnid: candidateTxnid,
            status: { in: ['INITIATED', 'VERIFY_PENDING'] },
          },
          data: { status: 'VERIFY_PENDING' },
        });
        mismatchTxnid = mismatchTxnid || candidateTxnid;
        continue;
      }

      if (verifiedStatus === 'success') {
        await prisma.$transaction([
          prisma.registrationPayment.update({
            where: { txnid: candidateTxnid },
            data: {
              status: 'SUCCESS',
              mihpayid: String(verified.mihpayid || ''),
              payuResponse: verified,
            },
          }),
          prisma.patient.update({
            where: { id: patientId },
            data: {
              registrationPaymentStatus: 'PAID',
              registrationPaymentId: candidateTxnid,
            },
          }),
        ]);

        const token = signPatientJwt(patientId);
        if (!token) {
          return { kind: 'CONFIG_ERROR' };
        }

        return {
          kind: 'PAID',
          txnid: candidateTxnid,
          token,
          source: 'payu',
        };
      }

      if (verifiedStatus === 'failure') {
        await prisma.$transaction([
          prisma.registrationPayment.update({
            where: { txnid: candidateTxnid },
            data: {
              status: 'FAILED',
              ...(verified.mihpayid ? { mihpayid: String(verified.mihpayid) } : {}),
              payuResponse: verified,
            },
          }),
          prisma.patient.updateMany({
            where: {
              id: patientId,
              registrationPaymentId: candidateTxnid,
              registrationPaymentStatus: 'PENDING',
            },
            data: { registrationPaymentId: null },
          }),
        ]);
        continue;
      }

      await prisma.registrationPayment.update({
        where: { txnid: candidateTxnid },
        data: {
          status: 'VERIFY_PENDING',
          payuResponse: verified,
        },
      });
      pendingTxnid = pendingTxnid || candidateTxnid;
    } catch (verifyError) {
      // Never assume a network error or unverified PayU response means payment failure.
      console.error(
        'Registration payment reconciliation error:',
        safeErrorMessage(verifyError),
      );
      try {
        await prisma.registrationPayment.updateMany({
          where: {
            txnid: candidateTxnid,
            status: { in: ['INITIATED', 'VERIFY_PENDING'] },
          },
          data: { status: 'VERIFY_PENDING' },
        });
      } catch (updateError) {
        console.error(
          'Could not save pending registration status:',
          safeErrorMessage(updateError),
        );
      }
      unavailableTxnid = unavailableTxnid || candidateTxnid;
    }
  }

  const blockingTxnid = mismatchTxnid || unavailableTxnid || pendingTxnid;
  if (blockingTxnid) {
    if (!linkedTxnid) {
      await prisma.patient.updateMany({
        where: {
          id: patientId,
          registrationPaymentStatus: 'PENDING',
          registrationPaymentId: null,
        },
        data: { registrationPaymentId: blockingTxnid },
      });
    }

    if (mismatchTxnid) {
      return { kind: 'MISMATCH_BLOCK', txnid: mismatchTxnid };
    }
    if (unavailableTxnid) {
      return { kind: 'VERIFY_UNAVAILABLE', txnid: unavailableTxnid };
    }
    return { kind: 'VERIFY_PENDING', txnid: blockingTxnid };
  }

  // Every unresolved historical transaction was confirmed FAILED by PayU.
  await prisma.patient.updateMany({
    where: {
      id: patientId,
      registrationPaymentStatus: 'PENDING',
    },
    data: { registrationPaymentId: null },
  });

  return { kind: 'CONFIRMED_FAILED', txnid: String(unresolved[0].txnid) };
};

// Create a ₹10 registration payment.
router.post(
  '/create-registration-payment',
  protectPendingPatient,
  async (req: Request, res: Response): Promise<void> => {
    const patientId = req.user?.id;

    if (!patientId) {
      res.status(401).json({ error: 'Patient authentication required.' });
      return;
    }

    if (activePatientPaymentLocks.has(patientId)) {
      res.status(409).json({
        success: false,
        code: 'PAYMENT_REQUEST_IN_PROGRESS',
        error:
          'A registration payment request is already in progress. Please wait.',
      });
      return;
    }

    activePatientPaymentLocks.add(patientId);

    try {
      const backendUrl = getBackendUrl();
      const { key, salt } = getPayUCredentials();

      if (!key || !salt) {
        console.error('PayU credentials are not configured.');
        res.status(500).json({ error: 'Payment service is not configured.' });
        return;
      }

      const patient = await prisma.patient.findUnique({
        where: { id: patientId },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          registrationPaymentStatus: true,
          registrationPaymentId: true,
        },
      });

      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      if (patient.registrationPaymentStatus === 'PAID') {
        const token = signPatientJwt(patientId);
        if (!token) {
          res.status(500).json({ error: 'Server configuration error.' });
          return;
        }
        res.status(200).json({
          success: true,
          alreadyPaid: true,
          status: 'PAID',
          token,
          message: 'Registration payment is already complete.',
        });
        return;
      }

      if (
        !patient.name.trim() ||
        !patient.email.trim() ||
        !patient.phone.trim()
      ) {
        res.status(400).json({
          error:
            'Please complete your name, email and phone number before payment.',
        });
        return;
      }

      // Reconcile any earlier INITIATED / VERIFY_PENDING transaction(s) with PayU
      // before ever creating a new checkout attempt. Never resend a used txnid.
      const reconciliation = await reconcilePatientRegistrationPayments(
        patientId,
        patient.registrationPaymentId,
        key,
        salt,
      );

      if (reconciliation.kind === 'CONFIG_ERROR') {
        res.status(500).json({ error: 'Server configuration error.' });
        return;
      }

      if (reconciliation.kind === 'OWNERSHIP_MISMATCH') {
        res.status(409).json({
          success: false,
          error: 'Registration transaction could not be matched to this patient.',
        });
        return;
      }

      if (reconciliation.kind === 'UNEXPECTED_STATUS') {
        res.status(409).json({
          success: false,
          error: 'The registration transaction has an unexpected status.',
        });
        return;
      }

      if (reconciliation.kind === 'PAID') {
        res.status(200).json({
          success: true,
          alreadyPaid: true,
          status: 'PAID',
          token: reconciliation.token,
          message: 'Registration payment verified successfully.',
        });
        return;
      }

      if (reconciliation.kind === 'MISMATCH_BLOCK') {
        res.status(502).json({
          success: false,
          status: 'VERIFY_PENDING',
          verificationPending: true,
          canRetry: false,
          error:
            'PayU returned transaction details that could not be matched safely. Please contact support before trying again.',
        });
        return;
      }

      if (reconciliation.kind === 'VERIFY_PENDING') {
        res.status(409).json({
          success: false,
          status: 'VERIFY_PENDING',
          verificationPending: true,
          canRetry: false,
          error:
            'Your previous payment is still being verified with PayU. Please do not make another payment yet.',
        });
        return;
      }

      if (reconciliation.kind === 'VERIFY_UNAVAILABLE') {
        res.status(503).json({
          success: false,
          status: 'VERIFY_PENDING',
          verificationPending: true,
          canRetry: false,
          error:
            'Payment verification is temporarily unavailable. Please check your payment status again before retrying.',
        });
        return;
      }

      // Generate a fresh cryptographically random txnid (retrying safely on DB uniqueness collision).
      const firstname = patient.name.trim().split(/\s+/)[0];
      const trimmedEmail = patient.email.trim();
      const trimmedPhone = patient.phone.trim();

      let createdFields: PayUFields | null = null;
      let createdTxnid: string | null = null;

      for (let attempt = 0; attempt < MAX_TXNID_ATTEMPTS; attempt += 1) {
        const candidateTxnid = generateTxnId();

        const fieldsWithoutHash = {
          key,
          txnid: candidateTxnid,
          amount: AMOUNT,
          productinfo: PRODUCT_INFO,
          firstname,
          email: trimmedEmail,
          phone: trimmedPhone,
          surl: `${backendUrl}/r/s`,
          furl: `${backendUrl}/r/f`,
          udf1: patient.id,
          udf2: '',
          udf3: '',
          udf4: '',
          udf5: '',
          service_provider: 'payu_paisa',
        };

        const hashString =
          [
            key,
            candidateTxnid,
            AMOUNT,
            PRODUCT_INFO,
            firstname,
            trimmedEmail,
            patient.id,
            '',
            '',
            '',
            '',
          ].join('|') + `||||||${salt}`;

        const candidateFields: PayUFields = {
          ...fieldsWithoutHash,
          hash: sha512(hashString),
        };

        try {
          await prisma.registrationPayment.create({
            data: {
              txnid: candidateTxnid,
              patientId: patient.id,
              amount: 10,
              status: 'INITIATED',
              mode: 'PAYU',
              payuRequest: candidateFields,
            },
          });
          createdTxnid = candidateTxnid;
          createdFields = candidateFields;
          break;
        } catch (createError) {
          if (
            isUniqueConstraintError(createError) &&
            attempt < MAX_TXNID_ATTEMPTS - 1
          ) {
            continue;
          }
          throw createError;
        }
      }

      if (!createdTxnid || !createdFields) {
        res
          .status(500)
          .json({ error: 'Could not generate a unique transaction ID.' });
        return;
      }

      // Atomically bind the new active txnid only if no concurrent request claimed the patient first.
      const claimed = await prisma.patient.updateMany({
        where: {
          id: patient.id,
          registrationPaymentStatus: 'PENDING',
          registrationPaymentId: null,
        },
        data: { registrationPaymentId: createdTxnid },
      });

      if (claimed && typeof claimed.count === 'number' && claimed.count === 0) {
        await prisma.registrationPayment.update({
          where: { txnid: createdTxnid },
          data: {
            status: 'FAILED',
            payuResponse: { reason: 'superseded_by_concurrent_request' },
          },
        });
        res.status(409).json({
          success: false,
          code: 'PAYMENT_REQUEST_IN_PROGRESS',
          error:
            'Another registration payment request is already active. Please check your payment status.',
        });
        return;
      }

      res.status(200).json({
        success: true,
        paymentUrl: PAYU_PAYMENT_URL,
        fields: createdFields,
      });
    } catch (error) {
      console.error(
        'Registration payment creation error:',
        safeErrorMessage(error),
      );
      res.status(500).json({ error: 'Could not create registration payment.' });
    } finally {
      activePatientPaymentLocks.delete(patientId);
    }
  },
);

// Check and reconcile the authenticated patient's existing registration payment.
router.post(
  '/check-status',
  protectPendingPatient,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const patientId = req.user?.id;

      if (!patientId) {
        res.status(401).json({ error: 'Patient authentication required.' });
        return;
      }

      const { key, salt } = getPayUCredentials();

      if (!key || !salt) {
        res.status(500).json({ error: 'Payment service is not configured.' });
        return;
      }

      const rawTxnid = req.body?.txnid;
      let requestedTxnid: string | null = null;
      if (
        rawTxnid !== undefined &&
        rawTxnid !== null &&
        String(rawTxnid).trim() !== ''
      ) {
        const trimmedTxnid = String(rawTxnid).trim();
        if (!/^[a-zA-Z0-9_-]{4,100}$/.test(trimmedTxnid)) {
          res.status(400).json({
            success: false,
            code: 'INVALID_TXNID',
            error: 'Invalid transaction ID.',
          });
          return;
        }
        requestedTxnid = trimmedTxnid;
      }

      const patient = await prisma.patient.findUnique({
        where: { id: patientId },
        select: {
          id: true,
          registrationPaymentStatus: true,
          registrationPaymentId: true,
        },
      });

      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      if (requestedTxnid) {
        const requestedPayment = await prisma.registrationPayment.findUnique({
          where: { txnid: requestedTxnid },
        });

        if (!requestedPayment) {
          res.status(404).json({
            success: false,
            code: 'TXNID_NOT_FOUND',
            error: 'Registration transaction not found.',
          });
          return;
        }

        if (requestedPayment.patientId !== patientId) {
          res.status(403).json({
            success: false,
            code: 'OWNERSHIP_MISMATCH',
            error: 'Registration transaction could not be matched to this patient.',
          });
          return;
        }

        if (Number(requestedPayment.amount).toFixed(2) !== AMOUNT) {
          res.status(409).json({
            success: false,
            code: 'AMOUNT_MISMATCH',
            error: 'Registration transaction amount is invalid.',
          });
          return;
        }
      }

      const isPatientAlreadyPaid = patient.registrationPaymentStatus === 'PAID';

      if (!requestedTxnid && isPatientAlreadyPaid) {
        const token = signPatientJwt(patientId);
        if (!token) {
          res.status(500).json({ error: 'Server configuration error.' });
          return;
        }
        res.status(200).json({
          success: true,
          status: 'PAID',
          alreadyPaid: true,
          txnid: patient.registrationPaymentId || undefined,
          amount: AMOUNT,
          token,
          message: 'Registration payment is already complete.',
        });
        return;
      }

      const reconciliation = await reconcilePatientRegistrationPayments(
        patientId,
        requestedTxnid || patient.registrationPaymentId,
        key,
        salt,
        Boolean(requestedTxnid),
      );

      if (reconciliation.kind === 'CONFIG_ERROR') {
        res.status(500).json({ error: 'Server configuration error.' });
        return;
      }

      if (reconciliation.kind === 'OWNERSHIP_MISMATCH') {
        res.status(409).json({
          success: false,
          error: 'Registration transaction could not be matched to this patient.',
        });
        return;
      }

      if (reconciliation.kind === 'UNEXPECTED_STATUS') {
        res.status(409).json({
          success: false,
          error: 'The registration transaction has an unexpected status.',
        });
        return;
      }

      if (reconciliation.kind === 'NONE') {
        res.status(200).json({
          success: true,
          status: 'NOT_STARTED',
          alreadyPaid: isPatientAlreadyPaid,
          canRetry: !isPatientAlreadyPaid,
          message: 'No registration payment is currently pending.',
        });
        return;
      }

      if (reconciliation.kind === 'PAID') {
        res.status(200).json({
          success: true,
          status: 'PAID',
          alreadyPaid: true,
          txnid: reconciliation.txnid,
          amount: AMOUNT,
          token: reconciliation.token,
          message:
            reconciliation.source === 'db'
              ? 'Registration payment is already verified.'
              : 'Registration payment verified successfully.',
        });
        return;
      }

      if (reconciliation.kind === 'CONFIRMED_FAILED') {
        res.status(200).json({
          success: true,
          status: 'FAILED',
          txnid: reconciliation.txnid,
          alreadyPaid: isPatientAlreadyPaid,
          canRetry: !isPatientAlreadyPaid,
          message: isPatientAlreadyPaid
            ? 'PayU confirmed that this transaction failed. Your registration is already active from another verified payment.'
            : 'PayU confirmed that the previous payment failed.',
        });
        return;
      }

      if (reconciliation.kind === 'MISMATCH_BLOCK') {
        res.status(502).json({
          success: false,
          txnid: requestedTxnid || reconciliation.txnid,
          alreadyPaid: isPatientAlreadyPaid,
          verificationPending: true,
          canRetry: false,
          error: 'PayU returned transaction details that could not be matched safely.',
        });
        return;
      }

      if (reconciliation.kind === 'VERIFY_PENDING') {
        res.status(202).json({
          success: false,
          status: 'VERIFY_PENDING',
          txnid: requestedTxnid || reconciliation.txnid,
          alreadyPaid: isPatientAlreadyPaid,
          verificationPending: true,
          canRetry: false,
          message: 'Payment is not yet confirmed. Please check again later.',
        });
        return;
      }

      res.status(503).json({
        success: false,
        txnid: requestedTxnid || undefined,
        alreadyPaid: isPatientAlreadyPaid,
        verificationPending: true,
        canRetry: false,
        error:
          'Payment verification is temporarily unavailable. Please check again later.',
      });
    } catch (error) {
      console.error(
        'Registration payment status error:',
        safeErrorMessage(error),
      );
      res.status(503).json({
        success: false,
        verificationPending: true,
        canRetry: false,
        error:
          'Payment verification is temporarily unavailable. Please check again later.',
      });
    }
  },
);

// PayU returns its transaction result to these server-side callback routes.
const handlePayUCallback = async (
  req: Request,
  res: Response,
): Promise<void> => {
  let txnid: string | null = null;
  const frontend = frontendUrl();

  try {
    const response = req.body as Record<string, any>;
    const { key, salt } = getPayUCredentials();

    if (!key || !salt) {
      res.status(500).send('Payment service is not configured.');
      return;
    }

    txnid = String(response.txnid || '');
    const callbackKey = String(response.key || '');

    const callbackKeyMatches = callbackKey === key;
    const callbackHashPresent = Boolean(response.hash);
    const callbackHashMatches = verifyResponseHash(response, salt);

    if (!txnid || !callbackKeyMatches || !callbackHashMatches) {
      console.error('Registration callback validation diagnostics:', {
        txnidPresent: Boolean(txnid),
        callbackKeyMatches,
        callbackHashPresent,
        callbackHashMatches,
        callbackStatusPresent: Boolean(response.status),
        additionalChargesPresent: Boolean(
          response.additional_charges || response.additionalCharges,
        ),
      });

      // When PayU sends an unsigned gateway error-only callback (no txnid and no hash),
      // redirect safely to /payment-failure?status=verification_pending so the user can
      // reconcile via /check-status without ever altering DB state or granting PAID access.
      if (
        !txnid &&
        !callbackHashPresent &&
        typeof response.error === 'string' &&
        response.error.trim().length > 0
      ) {
        res.redirect(303, `${frontend}/payment-failure?status=verification_pending`);
        return;
      }

      res.status(400).send('Invalid payment response.');
      return;
    }

    const payment = await prisma.registrationPayment.findUnique({
      where: { txnid },
      include: { patient: true },
    });

    if (!payment) {
      res.status(404).send('Registration transaction not found.');
      return;
    }

    const expectedFields = payment.payuRequest as unknown as PayUFields;

    if (
      payment.patientId !== response.udf1 ||
      expectedFields.email !== response.email ||
      expectedFields.productinfo !== response.productinfo ||
      expectedFields.firstname !== response.firstname ||
      Number(response.amount).toFixed(2) !== AMOUNT ||
      Number(payment.amount).toFixed(2) !== AMOUNT
    ) {
      console.error('Registration callback transaction details did not match.');
      res.status(400).send('Payment details do not match.');
      return;
    }

    // Idempotent callback: a previously verified payment stays paid without re-mutating payment state.
    if (payment.status === 'SUCCESS') {
      if (payment.patient.registrationPaymentStatus !== 'PAID') {
        await prisma.patient.update({
          where: { id: payment.patientId },
          data: {
            registrationPaymentStatus: 'PAID',
            registrationPaymentId: txnid,
          },
        });
      }
      res.redirect(
        303,
        `${frontend}/payment-success?txnid=${encodeURIComponent(txnid)}`,
      );
      return;
    }

    // Never trust the browser callback alone. Reconcile with PayU.
    const verified = await verifyWithPayU(txnid, key, salt);
    const rawVerifiedAmount =
      verified.amt ?? verified.amount ?? verified.transaction_amount;
    const verifiedAmount = Number(rawVerifiedAmount).toFixed(2);

    if (
      String(verified.status).toLowerCase() === 'success' &&
      verifiedAmount === AMOUNT &&
      String(verified.txnid) === txnid &&
      String(verified.udf1) === payment.patientId
    ) {
      await prisma.$transaction([
        prisma.registrationPayment.update({
          where: { txnid },
          data: {
            status: 'SUCCESS',
            mihpayid: String(verified.mihpayid || response.mihpayid || ''),
            payuResponse: response,
          },
        }),
        prisma.patient.update({
          where: { id: payment.patientId },
          data: {
            registrationPaymentStatus: 'PAID',
            registrationPaymentId: txnid,
          },
        }),
      ]);

      res.redirect(
        303,
        `${frontend}/payment-success?txnid=${encodeURIComponent(txnid)}`,
      );
      return;
    }

    if (
      String(verified.status).toLowerCase() === 'failure' &&
      verifiedAmount === AMOUNT &&
      String(verified.txnid) === txnid &&
      String(verified.udf1) === payment.patientId
    ) {
      await prisma.$transaction([
        prisma.registrationPayment.update({
          where: { txnid },
          data: { status: 'FAILED', payuResponse: response },
        }),
        prisma.patient.updateMany({
          where: {
            id: payment.patientId,
            registrationPaymentId: txnid,
            registrationPaymentStatus: 'PENDING',
          },
          data: { registrationPaymentId: null },
        }),
      ]);

      res.redirect(
        303,
        `${frontend}/payment-failure?txnid=${encodeURIComponent(txnid)}`,
      );
      return;
    }

    // Pending or ambiguous status must never grant paid access.
    await prisma.registrationPayment.update({
      where: { txnid },
      data: { status: 'VERIFY_PENDING', payuResponse: response },
    });

    res.redirect(
      303,
      `${frontend}/payment-failure?txnid=${encodeURIComponent(txnid)}&status=verification_pending`,
    );
  } catch (error) {
    console.error(
      'Registration callback verification error:',
      safeErrorMessage(error),
    );

    if (txnid) {
      try {
        await prisma.registrationPayment.updateMany({
          where: {
            txnid,
            status: { in: ['INITIATED', 'VERIFY_PENDING'] },
          },
          data: {
            status: 'VERIFY_PENDING',
          },
        });
      } catch (updateError) {
        console.error(
          'Could not save pending callback status:',
          safeErrorMessage(updateError),
        );
      }
    }

    res
      .status(503)
      .send(
        'Payment verification is temporarily unavailable. Please contact support before retrying.',
      );
  }
};

router.post('/success', handlePayUCallback);
router.post('/s', handlePayUCallback);
router.post('/failure', handlePayUCallback);
router.post('/f', handlePayUCallback);

export default router;


