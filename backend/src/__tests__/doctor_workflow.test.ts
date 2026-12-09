import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';

jest.mock('../lib/prisma', () => ({
  doctor: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
}));

import prisma from '../lib/prisma';
import doctorAuthRoutes from '../routes/doctorAuth';
import adminRoutes from '../routes/admin';
import doctorRoutes from '../routes/doctors';

const app = express();
app.use(express.json());
app.use('/api/doctor/auth', doctorAuthRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/doctors', doctorRoutes);

describe('Free Doctor Application, Admin Approval & Search Workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('POST /api/doctor/auth/register submits doctor application free of charge with PENDING verification', async () => {
    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.doctor.create as jest.Mock).mockImplementation(async ({ data }) => ({
      id: 'doc_1',
      ...data,
    }));

    const res = await request(app)
      .post('/api/doctor/auth/register')
      .field('name', 'Dr. Ananya Rao')
      .field('email', 'ananya@example.com')
      .field('phone', '+919876543210')
      .field('password', 'securepass123')
      .field('registrationNumber', 'MCI-99887')
      .field('qualification', 'MBBS, MD')
      .field('degree', 'MD Medicine')
      .field('experience', '9')
      .field('specialty', 'Cardiologist')
      .field('clinicAddress', '12 Residency Road')
      .field('city', 'Bengaluru')
      .field('state', 'Karnataka')
      .field('country', 'India')
      .field('fee', '500');

    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.doctor.verificationStatus).toBe('PENDING');
    expect(res.body.doctor.membershipStatus).toBe('ACTIVE');
  });

  it('PATCH /api/doctor/auth/pay-membership is removed (404)', async () => {
    const docToken = jwt.sign({ id: 'doc_1', role: 'doctor' }, process.env.JWT_SECRET!);
    const res = await request(app)
      .patch('/api/doctor/auth/pay-membership')
      .set('Authorization', `Bearer ${docToken}`);

    expect(res.status).toBe(404);
  });

  it('PATCH /api/admin/doctors/:id/verify approves doctor with no payment required', async () => {
    const adminToken = jwt.sign({ id: 'adm_1', role: 'admin' }, process.env.JWT_SECRET!);
    (prisma.doctor.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      deletedAt: null,
    });
    (prisma.doctor.update as jest.Mock).mockResolvedValueOnce({
      id: 'doc_1',
      verificationStatus: 'APPROVED',
      membershipStatus: 'ACTIVE',
    });

    const res = await request(app)
      .patch('/api/admin/doctors/doc_1/verify')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'APPROVED' });

    expect(res.status).toBe(200);
    expect(prisma.doctor.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'doc_1' },
        data: {
          verificationStatus: 'APPROVED',
          membershipStatus: 'ACTIVE',
        },
      })
    );
  });

  it('GET /api/doctors/search queries approved doctors without requiring membership payment', async () => {
    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      { id: 'doc_1', name: 'Dr. Ananya Rao', specialty: 'Cardiologist', city: 'Bengaluru', fee: 500 },
    ]);
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(1);

    const res = await request(app).get('/api/doctors/search');

    expect(res.status).toBe(200);
    expect(res.body.doctors).toHaveLength(1);
    expect(prisma.doctor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
          isBlocked: false,
          deletedAt: null,
        },
      })
    );
  });
});
