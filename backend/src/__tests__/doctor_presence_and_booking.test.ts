import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';

jest.mock('../lib/prisma', () => ({
  patient: {
    findUnique: jest.fn(),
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
    findMany: jest.fn(),
  },
  appointment: {
    create: jest.fn(),
  },
  notification: {
    create: jest.fn(),
  },
  $transaction: jest.fn(async (arg: any) =>
    typeof arg === 'function'
      ? arg(require('../lib/prisma'))
      : Array.isArray(arg)
      ? Promise.all(arg)
      : arg
  ),
}));

import prisma from '../lib/prisma';
import doctorAuthRoutes from '../routes/doctorAuth';
import doctorRoutes from '../routes/doctors';
import appointmentRoutes from '../routes/appointments';
import { doctorPresence } from '../services/doctorPresence';

const app = express();
app.use(express.json());
app.use('/api/doctor/auth', doctorAuthRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/appointments', appointmentRoutes);

describe('Doctor Real-Time Presence & Independent Appointment Availability', () => {
  const doctorToken = jwt.sign({ id: 'doc_1', role: 'doctor' }, process.env.JWT_SECRET!, { expiresIn: '7d' });
  const patientToken = jwt.sign({ id: 'pat_1', role: 'patient' }, process.env.JWT_SECRET!, { expiresIn: '7d' });

  beforeEach(() => {
    jest.clearAllMocks();
    doctorPresence.resetForTests();
  });

  it('1. Rejects unauthenticated or non-doctor presence heartbeat/logout requests', async () => {
    const unauth = await request(app).post('/api/doctor/auth/presence/heartbeat').send({ sessionId: 'tab1' });
    expect(unauth.status).toBe(401);

    const patAttempt = await request(app)
      .post('/api/doctor/auth/presence/heartbeat')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ sessionId: 'tab1' });
    expect(patAttempt.status).toBe(403);
  });

  it('2. Tracks authenticated login/heartbeat -> ONLINE and explicit logout -> OFFLINE', async () => {
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValue({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.update as jest.Mock).mockResolvedValue({ id: 'doc_1', isOnline: true });

    const hb = await request(app)
      .post('/api/doctor/auth/presence/heartbeat')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'browser-tab-1' });

    expect(hb.status).toBe(200);
    expect(hb.body.isOnline).toBe(true);
    expect(doctorPresence.isDoctorOnline('doc_1')).toBe(true);

    const lo = await request(app)
      .post('/api/doctor/auth/presence/logout')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'browser-tab-1' });

    expect(lo.status).toBe(200);
    expect(lo.body.isOnline).toBe(false);
    expect(doctorPresence.isDoctorOnline('doc_1')).toBe(false);
  });

  it('3. Keeps doctor ONLINE across multiple active sessions until the last session logs out', async () => {
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValue({
      id: 'doc_1',
      isBlocked: false,
      deletedAt: null,
    });
    (prisma.doctor.update as jest.Mock).mockResolvedValue({ id: 'doc_1' });

    await request(app)
      .post('/api/doctor/auth/presence/heartbeat')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'tab-A' });
    await request(app)
      .post('/api/doctor/auth/presence/heartbeat')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'tab-B' });

    expect(doctorPresence.getActiveSessionCount('doc_1')).toBe(2);

    const logoutA = await request(app)
      .post('/api/doctor/auth/presence/logout')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'tab-A' });

    expect(logoutA.status).toBe(200);
    expect(logoutA.body.isOnline).toBe(true);
    expect(doctorPresence.isDoctorOnline('doc_1')).toBe(true);

    const logoutB = await request(app)
      .post('/api/doctor/auth/presence/logout')
      .set('Authorization', `Bearer ${doctorToken}`)
      .send({ sessionId: 'tab-B' });

    expect(logoutB.status).toBe(200);
    expect(logoutB.body.isOnline).toBe(false);
    expect(doctorPresence.isDoctorOnline('doc_1')).toBe(false);
  });

  it('4. Marks doctor OFFLINE automatically after heartbeat timeout expiry', () => {
    doctorPresence.setHeartbeatTimeoutMs(30_000);
    const t0 = 1_700_000_000_000;
    doctorPresence.markOnline('doc_1', 'socket-1', 'socket', t0);
    expect(doctorPresence.isDoctorOnline('doc_1', t0 + 10_000)).toBe(true);
    expect(doctorPresence.isDoctorOnline('doc_1', t0 + 35_000)).toBe(false);
  });

  it('5. Offline doctor with published tomorrow session shows OFFLINE + Available tomorrow and remains bookable', async () => {
    const now = new Date();
    const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));

    // Doctor is completely offline
    expect(doctorPresence.isDoctorOnline('doc_1')).toBe(false);

    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'doc_1',
        name: 'Dr. Ananya Rao',
        specialty: 'Cardiologist',
        city: 'Mumbai',
        lat: 19.07,
        lng: 72.87,
        imageUrl: null,
        rating: 4.9,
        reviewCount: 10,
        fee: 500,
        experience: 8,
        isOnline: true, // stale DB value must NOT override real-time presence
      },
    ]);
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(1);
    (prisma.doctorSession.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'sess_tomorrow',
        doctorId: 'doc_1',
        date: tomorrow,
        sessionType: 'MORNING',
        startTime: '10:00',
        endTime: '14:00',
        maxTokens: 10,
        _count: { appointments: 2 },
      },
    ]);

    const searchRes = await request(app).get('/api/doctors/search');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.doctors[0]).toMatchObject({
      id: 'doc_1',
      isOnline: false,
      availableSlots: 8,
      tomorrowAvailableSlots: 8,
      hasPublishedSessions: true,
      availabilityLabel: 'Available tomorrow',
    });

    // Tomorrow's session is visible and bookable even while doctor is OFFLINE
    (prisma.doctorSession.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'sess_tomorrow',
        sessionType: 'MORNING',
        startTime: '10:00',
        endTime: '14:00',
        maxTokens: 10,
        currentToken: 0,
        date: tomorrow,
        _count: { appointments: 2 },
      },
    ]);
    const dateStr = tomorrow.toISOString().split('T')[0];
    const sessRes = await request(app).get(`/api/doctors/doc_1/sessions?date=${dateStr}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.data[0].isAvailable).toBe(true);

    // Booking succeeds while doctor is OFFLINE
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'pat_1', registrationPaymentStatus: 'PAID', isBlocked: false, deletedAt: null })
      .mockResolvedValueOnce({ id: 'pat_1', phone: '9876543210' });
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_tomorrow',
      doctorId: 'doc_1',
      maxTokens: 10,
      _count: { appointments: 2 },
    });
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      name: 'Dr. Ananya Rao',
      isBlocked: false,
      deletedAt: null,
      isOnline: false,
    });
    (prisma.appointment.create as jest.Mock).mockResolvedValueOnce({
      id: 'appt_tomorrow',
      tokenNumber: 3,
      status: 'WAITING',
      type: 'in-person',
      patient: { id: 'pat_1', name: 'Riya', phone: '9876543210' },
      doctor: { id: 'doc_1', name: 'Dr. Ananya Rao', specialty: 'Cardiologist', imageUrl: null },
      session: { id: 'sess_tomorrow' },
    });
    (prisma.notification.create as jest.Mock).mockResolvedValueOnce({ id: 'notif_1' });

    const bookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_tomorrow',
        type: 'in-person',
        patientPhone: '9876543210',
      });
    expect(bookRes.status).toBe(201);
  });

  it('6. Logged-in doctor with no sessions shows ONLINE + No slots available; fully booked rejects over-capacity', async () => {
    doctorPresence.markOnline('doc_1', 'tab-1', 'socket');

    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'doc_1',
        name: 'Dr. Ananya Rao',
        specialty: 'Cardiologist',
        city: 'Mumbai',
        lat: 19.07,
        lng: 72.87,
        imageUrl: null,
        rating: 4.9,
        reviewCount: 10,
        fee: 500,
        experience: 8,
        isOnline: false,
      },
    ]);
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(1);
    (prisma.doctorSession.findMany as jest.Mock).mockResolvedValueOnce([]);

    const noSlotRes = await request(app).get('/api/doctors/search');
    expect(noSlotRes.status).toBe(200);
    expect(noSlotRes.body.doctors[0]).toMatchObject({
      isOnline: true,
      availableSlots: 0,
      hasPublishedSessions: false,
      availabilityLabel: 'No slots available',
    });

    // Fully booked capacity check (regression)
    (prisma.patient.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'pat_1', registrationPaymentStatus: 'PAID', isBlocked: false, deletedAt: null })
      .mockResolvedValueOnce({ id: 'pat_1', phone: '9876543210' });
    (prisma.doctorSession.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'sess_full',
      doctorId: 'doc_1',
      maxTokens: 5,
      _count: { appointments: 5 },
    });

    const fullBookRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        doctorId: 'doc_1',
        sessionId: 'sess_full',
        type: 'in-person',
        patientPhone: '9876543210',
      });
    expect(fullBookRes.status).toBe(409);
  });
});
