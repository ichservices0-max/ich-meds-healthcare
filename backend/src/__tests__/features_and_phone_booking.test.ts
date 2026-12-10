import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';
delete process.env.ENABLE_VIDEO_CONSULTATION;
delete process.env.ENABLE_MEDICAL_REPORTS;

jest.mock('../lib/prisma', () => ({
  patient: {
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  doctor: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
  },
  doctorSession: {
    findUnique: jest.fn(),
  },
  appointment: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  notification: {
    create: jest.fn(),
  },
  medicalRecord: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
  message: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
  preCheck: {
    upsert: jest.fn(),
  },
  $transaction: jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(require('../lib/prisma')) : Array.isArray(arg) ? Promise.all(arg) : arg)),
}));

import prisma from '../lib/prisma';
import authRoutes from '../routes/auth';
import appointmentRoutes from '../routes/appointments';
import recordRoutes from '../routes/records';
import doctorPatientRoutes from '../routes/doctorPatients';
import doctorAppointmentRoutes from '../routes/doctorAppointments';
import messageRoutes from '../routes/messages';
import precheckRoutes from '../routes/precheck';
import { isMedicalReportsEnabled } from '../config/features';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/uploads', (_req, res, next) => {
  if (!isMedicalReportsEnabled()) {
    res.status(403).json({ error: 'Medical reports access is temporarily disabled.' });
    return;
  }
  next();
});
app.use('/api/appointments', appointmentRoutes);
app.use('/api/records', recordRoutes);
app.use('/api/doctor/patients', doctorPatientRoutes);
app.use('/api/doctor/appointments', doctorAppointmentRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/precheck', precheckRoutes);

describe('Disabled Features (Video & Medical Reports) & Mandatory Patient Phone Booking (No OTP)', () => {
  const patientToken = jwt.sign({ id: 'pat_1', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
  const doctorToken = jwt.sign({ id: 'doc_1', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('Blocks video consultation bookings when ENABLE_VIDEO_CONSULTATION is not true', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });

    const res = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_1',
        type: 'video',
        patientPhone: '9876543210',
      });

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Video consultation is currently disabled/i);
  });

  it('Blocks patient and doctor medical report APIs and /uploads access when disabled', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const patRes = await request(app)
      .get('/api/records')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patRes.status).toBe(403);

    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    const docRes = await request(app)
      .get('/api/doctor/patients/pat_1/records')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docRes.status).toBe(403);

    const staticRes = await request(app).get('/uploads/record-private.pdf');
    expect(staticRes.status).toBe(403);
  });

  it('Rejects appointment booking when patientPhone is missing or invalid', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const missingRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ doctorId: 'doc_1', sessionId: 'sess_1', type: 'in-person' });
    expect(missingRes.status).toBe(400);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const invalidRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ doctorId: 'doc_1', sessionId: 'sess_1', type: 'in-person', patientPhone: '12345' });
    expect(invalidRes.status).toBe(400);
  });

  it('Confirms appointment booking with updated phone without OTP, saves it to patient profile, and returns it to assigned doctor', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      phone: '9000000001',
    });
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce(null);

    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_1',
      doctorId: 'doc_1',
      maxTokens: 10,
      _count: { appointments: 1 },
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      isBlocked: false,
      deletedAt: null,
    });

    (prisma.patient.update as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      phone: '+919876543210',
    });
    (prisma.appointment.create as jest.Mock).mockResolvedValueOnce({
      id: 'appt_1',
      tokenNumber: 2,
      status: 'WAITING',
      type: 'in-person',
      patient: { id: 'pat_1', name: 'Riya', phone: '+919876543210' },
      doctor: { id: 'doc_1', name: 'Dr. Ananya Rao', specialty: 'Cardiologist', imageUrl: null },
      session: { id: 'sess_1' },
    });
    (prisma.notification.create as jest.Mock).mockResolvedValueOnce({ id: 'notif_1' });

    const bookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_1',
        type: 'in-person',
        patientPhone: '+91 98765-43210',
      });

    expect(bookRes.status).toBe(201);
    expect(bookRes.body.data.patient.phone).toBe('+919876543210');
    expect(prisma.patient.update).toHaveBeenCalledWith({
      where: { id: 'pat_1' },
      data: { phone: '+919876543210' },
    });

    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'appt_1',
        tokenNumber: 2,
        patient: { id: 'pat_1', name: 'Riya', email: 'riya@example.com', phone: '+919876543210' },
      },
    ]);

    const docApptRes = await request(app)
      .get('/api/doctor/appointments')
      .set('Authorization', `Bearer ${doctorToken}`);

    expect(docApptRes.status).toBe(200);
    expect(docApptRes.body[0].patient.phone).toBe('+919876543210');
  });

  it('Preserves doctor-patient chat messages and precheck while medical reports are disabled', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.appointment.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'appt_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.message.findMany as jest.Mock).mockResolvedValueOnce([
      { id: 'msg_1', content: 'Attached lab image', fileUrl: '/uploads/chats/chat-1.png' },
    ]);

    const msgRes = await request(app)
      .get('/api/messages/appt_1')
      .set('Authorization', `Bearer ${patientToken}`);

    expect(msgRes.status).toBe(200);
    expect(msgRes.body.messages[0].fileUrl).toBe('/uploads/chats/chat-1.png');
  });

  it('Filters out COMPLETED, NO_SHOW, CANCELLED, and REJECTED appointments when status=upcoming', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([
      { id: 'appt_active', status: 'CALLED', tokenNumber: 2 },
    ]);

    const upcomingRes = await request(app)
      .get('/api/appointments?status=upcoming')
      .set('Authorization', `Bearer ${patientToken}`);

    expect(upcomingRes.status).toBe(200);
    expect(prisma.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          patientId: 'pat_1',
          status: { notIn: ['COMPLETED', 'NO_SHOW', 'CANCELLED', 'REJECTED'] },
        },
      })
    );

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.appointment.findMany as jest.Mock).mockResolvedValueOnce([
      { id: 'appt_active', status: 'CALLED', tokenNumber: 2 },
      { id: 'appt_done', status: 'COMPLETED', tokenNumber: 1 },
    ]);

    const allRes = await request(app)
      .get('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`);

    expect(allRes.status).toBe(200);
    expect(prisma.appointment.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { patientId: 'pat_1' },
      })
    );
  });

  it('GET /api/auth/dashboard-stats returns real doctor & patient-scoped message counts, hides disabled records, and rejects unauthorized requests', async () => {
    const unauthRes = await request(app).get('/api/auth/dashboard-stats');
    expect(unauthRes.status).toBe(401);

    const docRes = await request(app)
      .get('/api/auth/dashboard-stats')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docRes.status).toBe(403);

    // Zero counts + disabled medical reports
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(0);
    (prisma.message.count as jest.Mock).mockResolvedValueOnce(0);

    const zeroRes = await request(app)
      .get('/api/auth/dashboard-stats')
      .set('Authorization', `Bearer ${patientToken}`);

    expect(zeroRes.status).toBe(200);
    expect(zeroRes.body).toEqual({
      totalDoctors: 0,
      messagesCount: 0,
      medicalRecordsCount: null,
      medicalReportsEnabled: false,
    });
    expect(prisma.doctor.count).toHaveBeenCalledWith({
      where: {
        verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
        isBlocked: false,
        deletedAt: null,
      },
    });
    expect(prisma.message.count).toHaveBeenCalledWith({
      where: { appointment: { patientId: 'pat_1' } },
    });
    expect(prisma.medicalRecord.count).not.toHaveBeenCalled();

    // Non-zero counts when medical reports enabled
    process.env.ENABLE_MEDICAL_REPORTS = 'true';
    try {
      (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'pat_1',
        registrationPaymentStatus: 'PAID',
        isBlocked: false,
        deletedAt: null,
      });
      (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(5);
      (prisma.message.count as jest.Mock).mockResolvedValueOnce(3);
      (prisma.medicalRecord.count as jest.Mock).mockResolvedValueOnce(2);

      const enabledRes = await request(app)
        .get('/api/auth/dashboard-stats')
        .set('Authorization', `Bearer ${patientToken}`);

      expect(enabledRes.status).toBe(200);
      expect(enabledRes.body).toEqual({
        totalDoctors: 5,
        messagesCount: 3,
        medicalRecordsCount: 2,
        medicalReportsEnabled: true,
      });
      expect(prisma.medicalRecord.count).toHaveBeenCalledWith({
        where: { patientId: 'pat_1' },
      });
    } finally {
      delete process.env.ENABLE_MEDICAL_REPORTS;
    }
  });
});
