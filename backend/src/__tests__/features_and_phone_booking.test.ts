import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';
delete process.env.ENABLE_VIDEO_CONSULTATION;
delete process.env.ENABLE_MEDICAL_REPORTS;
delete process.env.ENABLE_CHAT;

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
    update: jest.fn(),
  },
  appointment: {
    create: jest.fn(),
    update: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  notification: {
    create: jest.fn(),
  },
  medicalRecord: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
  },
  prescription: {
    findFirst: jest.fn(),
  },
  message: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
  },
  admin: {
    findUnique: jest.fn(),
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
import doctorProfileRoutes from '../routes/doctorProfile';
import messageRoutes from '../routes/messages';
import doctorMessageRoutes from '../routes/doctorMessages';
import precheckRoutes from '../routes/precheck';
import createChatAttachmentsRouter from '../routes/chatAttachments';
import createSecureUploadsRouter from '../routes/documents';
import adminRoutes from '../routes/admin';
import { signLocalUploadPath } from '../services/secureDocuments';

const tempUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ich-meds-chat-test-'));
fs.mkdirSync(path.join(tempUploadsDir, 'chats'), { recursive: true });
fs.writeFileSync(path.join(tempUploadsDir, 'chats', 'chat-1.png'), Buffer.from('fake-png-data'));
fs.writeFileSync(path.join(tempUploadsDir, 'record-private.pdf'), Buffer.from('fake-pdf-data'));
fs.writeFileSync(path.join(tempUploadsDir, 'prescription-1.png'), Buffer.from('fake-rx-data'));
fs.writeFileSync(path.join(tempUploadsDir, 'secret.txt'), 'secret-outside-chats');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/uploads/chats', createChatAttachmentsRouter(tempUploadsDir));
app.use('/uploads', createSecureUploadsRouter(tempUploadsDir));
app.use('/api/appointments', appointmentRoutes);
app.use('/api/records', recordRoutes);
app.use('/api/doctor/patients', doctorPatientRoutes);
app.use('/api/doctor/appointments', doctorAppointmentRoutes);
app.use('/api/doctor/profile', doctorProfileRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/doctor/messages', doctorMessageRoutes);
app.use('/api/precheck', precheckRoutes);

describe('Disabled Features (Video & Medical Reports) & Mandatory Patient Phone Booking (No OTP)', () => {
  const patientToken = jwt.sign({ id: 'pat_1', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
  const doctorToken = jwt.sign({ id: 'doc_1', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    fs.rmSync(tempUploadsDir, { recursive: true, force: true });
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

    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rec_1',
      patientId: 'pat_1',
    });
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

  it('Blocks patient/doctor chat APIs and unauthenticated /uploads/chats while preserving history for future reactivation', async () => {
    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValue({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });

    const patGetRes = await request(app)
      .get('/api/messages/appt_1')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patGetRes.status).toBe(403);

    const patUploadRes = await request(app)
      .post('/api/messages/upload')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(patUploadRes.status).toBe(403);

    const docGetRes = await request(app)
      .get('/api/doctor/messages/appt_1')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docGetRes.status).toBe(403);

    const docUploadRes = await request(app)
      .post('/api/doctor/messages/upload')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(docUploadRes.status).toBe(403);

    const unauthChatFileRes = await request(app).get('/uploads/chats/chat-1.png');
    expect(unauthChatFileRes.status).toBe(403);

    const authChatFileDisabledRes = await request(app)
      .get('/uploads/chats/chat-1.png')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(authChatFileDisabledRes.status).toBe(403);

    // When ENABLE_CHAT is explicitly re-enabled, preserved messages remain readable
    // and attachment downloads require auth, ownership, and safe paths
    process.env.ENABLE_CHAT = 'true';
    try {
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

      // 1. Unauthenticated attachment request rejected
      const unauthEnabledRes = await request(app).get('/uploads/chats/chat-1.png');
      expect(unauthEnabledRes.status).toBe(401);

      // 2. Unrelated patient rejected
      const otherPatientToken = jwt.sign({ id: 'pat_other', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
      (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'pat_other',
        registrationPaymentStatus: 'PAID',
        isBlocked: false,
        deletedAt: null,
      });
      (prisma.message.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'msg_1',
        appointment: { id: 'appt_1', patientId: 'pat_1', doctorId: 'doc_1' },
      });
      const otherPatRes = await request(app)
        .get('/uploads/chats/chat-1.png')
        .set('Authorization', `Bearer ${otherPatientToken}`);
      expect(otherPatRes.status).toBe(403);

      // 3. Unassigned doctor rejected
      const otherDoctorToken = jwt.sign({ id: 'doc_other', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
      (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'doc_other',
        isBlocked: false,
        deletedAt: null,
      });
      (prisma.message.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'msg_1',
        appointment: { id: 'appt_1', patientId: 'pat_1', doctorId: 'doc_1' },
      });
      const otherDocRes = await request(app)
        .get('/uploads/chats/chat-1.png')
        .set('Authorization', `Bearer ${otherDoctorToken}`);
      expect(otherDocRes.status).toBe(403);

      // 4. Path traversal rejected without leaking physical paths
      const traversalRes = await request(app)
        .get('/uploads/chats/%2e%2e%2fsecret.txt')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(traversalRes.status).toBe(400);
      expect(JSON.stringify(traversalRes.body)).not.toContain(tempUploadsDir);

      // 5. Owning patient allowed
      (prisma.message.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'msg_1',
        appointment: { id: 'appt_1', patientId: 'pat_1', doctorId: 'doc_1' },
      });
      const ownerPatRes = await request(app)
        .get('/uploads/chats/chat-1.png')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(ownerPatRes.status).toBe(200);

      // 6. Assigned doctor allowed
      (prisma.message.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'msg_1',
        appointment: { id: 'appt_1', patientId: 'pat_1', doctorId: 'doc_1' },
      });
      const assignedDocRes = await request(app)
        .get('/uploads/chats/chat-1.png')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(assignedDocRes.status).toBe(200);

      // 7. Authorized admin allowed
      const adminToken = jwt.sign({ id: 'admin_1', role: 'admin' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
      (prisma.admin.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'admin_1' });
      (prisma.message.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'msg_1',
        appointment: { id: 'appt_1', patientId: 'pat_1', doctorId: 'doc_1' },
      });
      const adminRes = await request(app)
        .get('/uploads/chats/chat-1.png')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminRes.status).toBe(200);
    } finally {
      delete process.env.ENABLE_CHAT;
    }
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

    // Zero counts + disabled medical reports & disabled chat
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(0);

    const zeroRes = await request(app)
      .get('/api/auth/dashboard-stats')
      .set('Authorization', `Bearer ${patientToken}`);

    expect(zeroRes.status).toBe(200);
    expect(zeroRes.body).toEqual({
      totalDoctors: 0,
      messagesCount: 0,
      medicalRecordsCount: null,
      medicalReportsEnabled: false,
      chatEnabled: false,
    });
    expect(prisma.doctor.count).toHaveBeenCalledWith({
      where: {
        verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
        isBlocked: false,
        deletedAt: null,
      },
    });
    expect(prisma.message.count).not.toHaveBeenCalled();
    expect(prisma.medicalRecord.count).not.toHaveBeenCalled();

    // Non-zero counts when medical reports & chat enabled
    process.env.ENABLE_MEDICAL_REPORTS = 'true';
    process.env.ENABLE_CHAT = 'true';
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
        chatEnabled: true,
      });
      expect(prisma.medicalRecord.count).toHaveBeenCalledWith({
        where: { patientId: 'pat_1' },
      });
    } finally {
      delete process.env.ENABLE_MEDICAL_REPORTS;
      delete process.env.ENABLE_CHAT;
    }
  });

  it('Secures medical records, prescriptions, and doctor verification documents with auth, ownership, and short-lived signed URLs', async () => {
    const adminToken = jwt.sign({ id: 'admin_1', role: 'admin' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
    const otherPatientToken = jwt.sign({ id: 'pat_other', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
    const otherDoctorToken = jwt.sign({ id: 'doc_other', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

    // 1. Unauthenticated prescription request rejected (401)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    const unauthRxRes = await request(app).get('/uploads/prescription-1.png');
    expect(unauthRxRes.status).toBe(401);

    // 2. Unrelated patient rejected (403)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_other',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const otherPatRxRes = await request(app)
      .get('/uploads/prescription-1.png')
      .set('Authorization', `Bearer ${otherPatientToken}`);
    expect(otherPatRxRes.status).toBe(403);

    // 3. Unassigned doctor rejected (403)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_other',
      isBlocked: false,
      deletedAt: null,
    });
    const otherDocRxRes = await request(app)
      .get('/uploads/prescription-1.png')
      .set('Authorization', `Bearer ${otherDoctorToken}`);
    expect(otherDocRxRes.status).toBe(403);

    // 4. Authorized patient succeeds (200)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const ownerPatRxRes = await request(app)
      .get('/uploads/prescription-1.png')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(ownerPatRxRes.status).toBe(200);

    // 5. Authorized assigned doctor succeeds (200)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    const assignedDocRxRes = await request(app)
      .get('/uploads/prescription-1.png')
      .set('Authorization', `Bearer ${doctorToken}`);
    expect(assignedDocRxRes.status).toBe(200);

    // 6. Authorized admin succeeds (200)
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    (prisma.admin.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'admin_1' });
    const adminRxRes = await request(app)
      .get('/uploads/prescription-1.png')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRxRes.status).toBe(200);

    // 7. Short-lived signed URL succeeds, expired signed URL fails (403)
    const validSignedUrl = signLocalUploadPath('/uploads/prescription-1.png', 300)!;
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    const signedOkRes = await request(app).get(validSignedUrl);
    expect(signedOkRes.status).toBe(200);

    const expiredSignedUrl = signLocalUploadPath('/uploads/prescription-1.png', -10)!;
    (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.prescription.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'rx_1',
      patientId: 'pat_1',
      doctorId: 'doc_1',
    });
    const signedExpiredRes = await request(app).get(expiredSignedUrl);
    expect(signedExpiredRes.status).toBe(403);

    // 8. MedicalRecord access when ENABLE_MEDICAL_REPORTS=true checks patient/doctor appointment ownership
    process.env.ENABLE_MEDICAL_REPORTS = 'true';
    try {
      (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'rec_1',
        patientId: 'pat_1',
      });
      (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'doc_other',
        isBlocked: false,
        deletedAt: null,
      });
      (prisma.appointment.findFirst as jest.Mock).mockResolvedValueOnce(null);
      const unassignedDocRecRes = await request(app)
        .get('/uploads/record-private.pdf')
        .set('Authorization', `Bearer ${otherDoctorToken}`);
      expect(unassignedDocRecRes.status).toBe(403);

      (prisma.medicalRecord.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'rec_1',
        patientId: 'pat_1',
      });
      (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'doc_1',
        isBlocked: false,
        deletedAt: null,
      });
      (prisma.appointment.findFirst as jest.Mock).mockResolvedValueOnce({ id: 'appt_1' });
      const assignedDocRecRes = await request(app)
        .get('/uploads/record-private.pdf')
        .set('Authorization', `Bearer ${doctorToken}`);
      expect(assignedDocRecRes.status).toBe(200);
    } finally {
      delete process.env.ENABLE_MEDICAL_REPORTS;
    }

    // 9. Path traversal rejected without leaking physical paths
    const traversalRes = await request(app)
      .get('/uploads/%2e%2e%2fsecret.txt')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(traversalRes.status).toBe(400);
    expect(JSON.stringify(traversalRes.body)).not.toContain(tempUploadsDir);

    // 10. Admin-only doctor verification document endpoint rejects non-admins
    const nonAdminDocUrlRes = await request(app)
      .get('/api/admin/doctors/doc_1/documents/medicalLicense')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(nonAdminDocUrlRes.status).toBe(403);
  });

  it('Accepts authenticated patient & doctor account deletion requests without deleting records', async () => {
    const unauthPat = await request(app).post('/api/auth/deletion-request');
    expect(unauthPat.status).toBe(401);

    const unauthDoc = await request(app).post('/api/doctor/profile/deletion-request');
    expect(unauthDoc.status).toBe(401);

    (prisma.patient.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'pat_1',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    const patDelRes = await request(app)
      .post('/api/auth/deletion-request')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'No longer needed' });
    expect(patDelRes.status).toBe(202);
    expect(patDelRes.body.status).toBe('REQUEST_SUBMITTED');

    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    const docDelRes = await request(app)
      .post('/api/doctor/profile/deletion-request')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ reason: 'Retiring' });
    expect(docDelRes.status).toBe(202);
    expect(docDelRes.body.status).toBe('REQUEST_SUBMITTED');
  });

  it('Allocates atomic non-reused tokens with retry on conflict, excludes cancelled from capacity, and runs queue actions by UUID', async () => {
    // 1. Cancelled appointment does not consume maxTokens, and new booking gets tokenNumber=2 (never reuses 1)
    (prisma.patient.findUnique as jest.Mock).mockResolvedValue({
      id: 'pat_1',
      phone: '+919876543210',
      registrationPaymentStatus: 'PAID',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValue({
      id: 'doc_1',
      name: 'Dr. Ananya',
      isBlocked: false,
      deletedAt: null,
    });

    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_cap_1',
      doctorId: 'doc_1',
      maxTokens: 1,
      appointments: [{ tokenNumber: 1, status: 'CANCELLED' }],
    });
    (prisma.appointment.create as jest.Mock).mockImplementationOnce(async ({ data }) => ({
      id: 'appt_new_2',
      ...data,
    }));

    const rebookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_cap_1',
        type: 'in-person',
        patientPhone: '+919876543210',
      });

    expect(rebookRes.status).toBe(201);
    expect(rebookRes.body.data.tokenNumber).toBe(2);

    // 2. Maximum session capacity rejects new booking when activeCount >= maxTokens
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_cap_1',
      doctorId: 'doc_1',
      maxTokens: 1,
      appointments: [
        { tokenNumber: 1, status: 'CANCELLED' },
        { tokenNumber: 2, status: 'WAITING' },
      ],
    });
    const fullRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_cap_1',
        type: 'in-person',
        patientPhone: '+919876543210',
      });
    expect(fullRes.status).toBe(409);

    // 3. Concurrent conflict (P2034) retries safely and allocates next sequential token
    (prisma.doctorSession.findUnique as jest.Mock)
      .mockResolvedValueOnce({
        id: 'sess_race',
        doctorId: 'doc_1',
        maxTokens: 5,
        appointments: [{ tokenNumber: 1, status: 'WAITING' }],
      })
      .mockResolvedValueOnce({
        id: 'sess_race',
        doctorId: 'doc_1',
        maxTokens: 5,
        appointments: [
          { tokenNumber: 1, status: 'WAITING' },
          { tokenNumber: 2, status: 'WAITING' },
        ],
      });
    (prisma.appointment.create as jest.Mock)
      .mockRejectedValueOnce({ code: 'P2034' })
      .mockImplementationOnce(async ({ data }) => ({
        id: 'appt_race_3',
        ...data,
      }));

    const raceRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_race',
        type: 'in-person',
        patientPhone: '+919876543210',
      });
    expect(raceRes.status).toBe(201);
    expect(raceRes.body.data.tokenNumber).toBe(3);

    // 4. Queue CALL_NEXT and COMPLETE target exact UUID and skip CANCELLED/REJECTED tokens
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValue({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_q',
      doctorId: 'doc_1',
      currentToken: 0,
      appointments: [
        { id: 'appt_cancel_1', tokenNumber: 1, status: 'CANCELLED' },
        { id: 'appt_active_2', tokenNumber: 2, status: 'WAITING' },
      ],
    });
    (prisma.doctorSession.update as jest.Mock).mockResolvedValueOnce({ id: 'sess_q', currentToken: 2 });
    (prisma.appointment.update as jest.Mock).mockResolvedValueOnce({ id: 'appt_active_2', status: 'CALLED' });

    const callNextRes = await request(app)
      .patch('/api/doctor/appointments/sessions/sess_q/action')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ action: 'CALL_NEXT' });

    expect(callNextRes.status).toBe(200);
    expect(prisma.doctorSession.update).toHaveBeenCalledWith({
      where: { id: 'sess_q' },
      data: { currentToken: 2 },
    });
    expect(prisma.appointment.update).toHaveBeenCalledWith({
      where: { id: 'appt_active_2' },
      data: { status: 'CALLED' },
    });

    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_q',
      doctorId: 'doc_1',
      currentToken: 2,
      appointments: [
        { id: 'appt_cancel_1', tokenNumber: 1, status: 'CANCELLED' },
        { id: 'appt_active_2', tokenNumber: 2, status: 'CALLED' },
      ],
    });
    (prisma.appointment.update as jest.Mock).mockResolvedValueOnce({ id: 'appt_active_2', status: 'COMPLETED' });

    const completeRes = await request(app)
      .patch('/api/doctor/appointments/sessions/sess_q/action')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ action: 'COMPLETE', tokenNumber: 2 });

    expect(completeRes.status).toBe(200);
    expect(prisma.appointment.update).toHaveBeenLastCalledWith({
      where: { id: 'appt_active_2' },
      data: { status: 'COMPLETED' },
    });
  });
});
