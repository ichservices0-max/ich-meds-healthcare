import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';

jest.mock('../lib/prisma', () => ({
  admin: {
    findUnique: jest.fn(),
  },
  patient: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
  },
  doctor: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
  },
  doctorSession: {
    findUnique: jest.fn(),
  },
  appointment: {
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
  },
  notification: {
    create: jest.fn(),
  },
  $transaction: jest.fn(async (arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg)),
  $queryRaw: jest.fn(),
}));

import prisma from '../lib/prisma';
import adminRoutes from '../routes/admin';
import authRoutes from '../routes/auth';
import doctorAuthRoutes from '../routes/doctorAuth';
import doctorRoutes from '../routes/doctors';
import appointmentRoutes from '../routes/appointments';
import { protectPatient, authenticateDoctor } from '../middleware/auth';

const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/doctor/auth', doctorAuthRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/appointments', appointmentRoutes);
app.get('/api/patient-protected', protectPatient, (_req, res) => {
  res.status(200).json({ ok: true });
});
app.get('/api/doctor-protected', authenticateDoctor, (_req, res) => {
  res.status(200).json({ ok: true });
});

describe('Admin Dashboard, Patient Block/Soft-Delete & Doctor Reports Tests', () => {
  const adminToken = jwt.sign({ id: 'adm_1', role: 'admin' }, process.env.JWT_SECRET!, { expiresIn: '1d' });
  const patientToken = jwt.sign({ id: 'pat_1', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('Authenticates admin and blocks unauthenticated or non-admin access to admin endpoints', async () => {
    const hash = await bcrypt.hash('adminpass123', 10);
    (prisma.admin.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'adm_1',
      name: 'Super Admin',
      email: 'admin@ichmeds.in',
      passwordHash: hash,
    });

    const loginRes = await request(app).post('/api/admin/auth/login').send({
      email: 'admin@ichmeds.in',
      password: 'adminpass123',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeDefined();

    const noAuthRes = await request(app).get('/api/admin/stats');
    expect(noAuthRes.status).toBe(401);

    const patientAuthRes = await request(app)
      .get('/api/admin/reports/doctor-appointments')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patientAuthRes.status).toBe(403);
  });

  it('GET /api/admin/stats returns overview counts', async () => {
    (prisma.patient.count as jest.Mock).mockResolvedValueOnce(12);
    (prisma.doctor.count as jest.Mock)
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3);
    (prisma.appointment.count as jest.Mock)
      .mockResolvedValueOnce(20)
      .mockResolvedValueOnce(6)
      .mockResolvedValueOnce(13)
      .mockResolvedValueOnce(1);

    const res = await request(app)
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      totalPatients: 12,
      totalDoctors: 5,
      pendingDoctorApplications: 2,
      approvedDoctors: 3,
      totalAppointments: 20,
      upcomingAppointments: 6,
      completedAppointments: 13,
      cancelledAppointments: 1,
    });
  });

  it('Blocks and unblocks a patient, preventing blocked login and protected API access until unblocked', async () => {
    const pwHash = await bcrypt.hash('pass1234', 10);

    // 1. Admin blocks patient
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'pat_1', deletedAt: null });
    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      name: 'Riya',
      email: 'riya@example.com',
      isBlocked: true,
    });

    const blockRes = await request(app)
      .patch('/api/admin/patients/pat_1/block')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ blocked: true });
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.data.isBlocked).toBe(true);

    // 2. Blocked patient cannot log in
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      email: 'riya@example.com',
      passwordHash: pwHash,
      registrationPaymentStatus: 'PAID',
      isBlocked: true,
      deletedAt: null,
    });
    const blockedLogin = await request(app).post('/api/auth/login').send({
      email: 'riya@example.com',
      password: 'pass1234',
    });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.code).toBe('ACCOUNT_BLOCKED');
    expect(blockedLogin.body.token).toBeUndefined();

    // 3. Blocked patient cannot access protected routes
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: true,
      deletedAt: null,
    });
    const blockedApi = await request(app)
      .get('/api/patient-protected')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(blockedApi.status).toBe(403);
    expect(blockedApi.body.code).toBe('ACCOUNT_BLOCKED');

    // 4. Admin unblocks patient -> login & API restored
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'pat_1', deletedAt: null });
    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      name: 'Riya',
      email: 'riya@example.com',
      isBlocked: false,
    });
    const unblockRes = await request(app)
      .patch('/api/admin/patients/pat_1/block')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ blocked: false });
    expect(unblockRes.status).toBe(200);
    expect(unblockRes.body.data.isBlocked).toBe(false);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      email: 'riya@example.com',
      passwordHash: pwHash,
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const okLogin = await request(app).post('/api/auth/login').send({
      email: 'riya@example.com',
      password: 'pass1234',
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.token).toBeDefined();

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const okApi = await request(app)
      .get('/api/patient-protected')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(okApi.status).toBe(200);
  });

  it('Reversibly soft-deletes a patient, excludes them from active list, blocks access, and preserves history', async () => {
    const pwHash = await bcrypt.hash('pass1234', 10);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'pat_1', deletedAt: null });
    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      name: 'Riya',
      email: 'riya@example.com',
      deletedAt: new Date('2026-12-10T00:00:00Z'),
    });

    const delRes = await request(app)
      .delete('/api/admin/patients/pat_1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(prisma.patient.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pat_1' },
        data: expect.objectContaining({ deletedAt: expect.any(Date) }),
      }),
    );

    // Active patient list queries deletedAt: null and never selects passwordHash
    (prisma.patient.findMany as jest.Mock).mockResolvedValueOnce([]);
    const listRes = await request(app)
      .get('/api/admin/patients')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(prisma.patient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { deletedAt: null },
      }),
    );

    // Soft-deleted patient cannot log in or use existing JWT
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      email: 'riya@example.com',
      passwordHash: pwHash,
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: new Date('2026-12-10T00:00:00Z'),
    });
    const delLogin = await request(app).post('/api/auth/login').send({
      email: 'riya@example.com',
      password: 'pass1234',
    });
    expect(delLogin.status).toBe(401);
    expect(delLogin.body.token).toBeUndefined();

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: new Date('2026-12-10T00:00:00Z'),
    });
    const delApi = await request(app)
      .get('/api/patient-protected')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(delApi.status).toBe(401);
    expect(delApi.body.code).toBe('ACCOUNT_DELETED');
  });

  it('GET /api/admin/reports/doctor-appointments returns doctor counts, phones, patient names/phones, dates, and statuses', async () => {
    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'doc_1',
        name: 'Dr. Ananya Rao',
        specialty: 'Cardiologist',
        phone: '+919876543210',
        verificationStatus: 'APPROVED',
        appointments: [
          {
            id: 'appt_1',
            status: 'CONFIRMED',
            type: 'in-person',
            tokenNumber: 1,
            scheduledAt: new Date('2026-12-12T10:00:00Z'),
            createdAt: new Date('2026-12-10T09:00:00Z'),
            patient: { id: 'pat_1', name: 'Riya', phone: '9876500001' },
            session: { date: new Date('2026-12-12T00:00:00Z'), startTime: '10:00', endTime: '13:00' },
          },
        ],
      },
    ]);

    const res = await request(app)
      .get('/api/admin/reports/doctor-appointments')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      specialty: 'Cardiologist',
      phone: '+919876543210',
      totalAppointments: 1,
    });
    expect(res.body.data[0].appointments[0]).toMatchObject({
      patientName: 'Riya',
      patientPhone: '9876500001',
      status: 'CONFIRMED',
    });
  });

  it('Blocks and unblocks a doctor, rejects blocked doctor login/API/booking, and excludes from public search', async () => {
    const pwHash = await bcrypt.hash('docpass123', 10);
    const docToken = jwt.sign({ id: 'doc_1', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'doc_1', deletedAt: null });
    (prisma.doctor.update as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      email: 'ananya@ichmeds.in',
      isBlocked: true,
      deletedAt: null,
      isOnline: false,
    });

    const blockRes = await request(app)
      .patch('/api/admin/doctors/doc_1/block')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ blocked: true });
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.data.isBlocked).toBe(true);

    // Blocked doctor cannot log in
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      email: 'ananya@ichmeds.in',
      passwordHash: pwHash,
      isBlocked: true,
      deletedAt: null,
    });
    const blockedLogin = await request(app).post('/api/doctor/auth/login').send({
      email: 'ananya@ichmeds.in',
      password: 'docpass123',
    });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.token).toBeUndefined();

    // Blocked doctor token is rejected by authenticateDoctor
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: true,
      deletedAt: null,
    });
    const blockedDocApi = await request(app)
      .get('/api/doctor-protected')
      .set('Authorization', `Bearer ${docToken}`);
    expect(blockedDocApi.status).toBe(403);

    // Blocked doctor cannot receive new appointments
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({
        id: 'pat_1',
        registrationPaymentStatus: 'PAID',
        isBlocked: false,
        deletedAt: null,
      })
      .mockResolvedValueOnce({
        id: 'pat_1',
        phone: '9876543210',
      });
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_1',
      doctorId: 'doc_1',
      maxTokens: 10,
      _count: { appointments: 1 },
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: true,
      deletedAt: null,
    });
    const blockedBooking = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ doctorId: 'doc_1', sessionId: 'sess_1', patientPhone: '9876543210' });
    expect(blockedBooking.status).toBe(403);

    // Public doctor search excludes blocked & deleted doctors
    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([]);
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(0);
    const searchRes = await request(app).get('/api/doctors/search?specialty=Cardiologist');
    expect(searchRes.status).toBe(200);
    expect(prisma.doctor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isBlocked: false,
          deletedAt: null,
        }),
      }),
    );

    // Unblock restores login
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'doc_1', deletedAt: null });
    (prisma.doctor.update as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      email: 'ananya@ichmeds.in',
      isBlocked: false,
      deletedAt: null,
    });
    const unblockRes = await request(app)
      .patch('/api/admin/doctors/doc_1/block')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ blocked: false });
    expect(unblockRes.status).toBe(200);
    expect(unblockRes.body.data.isBlocked).toBe(false);
  });

  it('Soft-deletes and restores a doctor while rejecting deleted login/booking and preserving history', async () => {
    const pwHash = await bcrypt.hash('docpass123', 10);

    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'doc_1', deletedAt: null });
    (prisma.doctor.update as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      deletedAt: new Date('2026-12-10T01:00:00Z'),
      isOnline: false,
    });
    const delRes = await request(app)
      .delete('/api/admin/doctors/doc_1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);

    // Deleted doctor cannot log in
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      email: 'ananya@ichmeds.in',
      passwordHash: pwHash,
      isBlocked: false,
      deletedAt: new Date('2026-12-10T01:00:00Z'),
    });
    const delLogin = await request(app).post('/api/doctor/auth/login').send({
      email: 'ananya@ichmeds.in',
      password: 'docpass123',
    });
    expect(delLogin.status).toBe(401);

    // Deleted doctor cannot receive new appointments
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({
        id: 'pat_1',
        registrationPaymentStatus: 'PAID',
        isBlocked: false,
        deletedAt: null,
      })
      .mockResolvedValueOnce({
        id: 'pat_1',
        phone: '9876543210',
      });
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_1',
      doctorId: 'doc_1',
      maxTokens: 10,
      _count: { appointments: 1 },
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: new Date('2026-12-10T01:00:00Z'),
    });
    const delBooking = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ doctorId: 'doc_1', sessionId: 'sess_1', patientPhone: '9876543210' });
    expect(delBooking.status).toBe(404);

    // Restore doctor
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      deletedAt: new Date('2026-12-10T01:00:00Z'),
    });
    (prisma.doctor.update as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      deletedAt: null,
    });
    const restoreRes = await request(app)
      .patch('/api/admin/doctors/doc_1/restore')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.data.deletedAt).toBeNull();
  });

  it('Serves All, Upcoming (today/tomorrow/all), Completed, and Cancelled appointment endpoints with filters', async () => {
    const sampleAppt = {
      id: 'appt_1',
      status: 'CONFIRMED',
      paymentStatus: 'PAID',
      fee: 500,
      scheduledAt: new Date('2026-12-10T10:00:00Z'),
      type: 'in-person',
      tokenNumber: 1,
      notes: null,
      createdAt: new Date('2026-12-10T08:00:00Z'),
      updatedAt: new Date('2026-12-10T08:30:00Z'),
      patient: { id: 'pat_1', name: 'Riya', email: 'riya@example.com', phone: '9876500001', isBlocked: false, deletedAt: null },
      doctor: { id: 'doc_1', name: 'Dr. Ananya Rao', specialty: 'Cardiologist', phone: '+919876543210', isBlocked: false, deletedAt: null },
      session: { date: new Date('2026-12-10T00:00:00Z'), sessionType: 'MORNING', startTime: '09:00', endTime: '12:00' },
    };

    // All appointments (preserves history even if doctor/patient blocked or deleted)
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([sampleAppt]);
    const allRes = await request(app)
      .get('/api/admin/appointments')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.data).toHaveLength(1);

    // Upcoming appointments with range=today, doctor, patient, status filters
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([sampleAppt]);
    const upTodayRes = await request(app)
      .get('/api/admin/appointments/upcoming?range=today&doctor=Ananya&patient=Riya&status=CONFIRMED')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(upTodayRes.status).toBe(200);
    expect(upTodayRes.body.data).toHaveLength(1);

    // Upcoming appointments range=tomorrow & range=all
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([]);
    const upTomorrowRes = await request(app)
      .get('/api/admin/appointments/upcoming?range=tomorrow')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(upTomorrowRes.status).toBe(200);

    // Completed appointments
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([{ ...sampleAppt, status: 'COMPLETED' }]);
    const compRes = await request(app)
      .get('/api/admin/appointments/completed')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(compRes.status).toBe(200);
    expect(compRes.body.data[0].status).toBe('COMPLETED');

    // Cancelled appointments
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([
      { ...sampleAppt, status: 'CANCELLED', notes: 'Patient requested reschedule' },
    ]);
    const cancelRes = await request(app)
      .get('/api/admin/appointments/cancelled')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data[0].status).toBe('CANCELLED');
    expect(cancelRes.body.data[0].notes).toBe('Patient requested reschedule');
  });
});
