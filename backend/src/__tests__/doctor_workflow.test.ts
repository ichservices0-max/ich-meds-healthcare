import jwt from 'jsonwebtoken';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.JWT_SECRET = 'test-jwt-secret-ich-meds-2026';
const tempDoctorUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ich-meds-doc-profile-'));
process.env.UPLOADS_DIR = tempDoctorUploadsDir;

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
import createSecureUploadsRouter from '../routes/documents';

const app = express();
app.use(express.json());
app.use('/api/doctor/auth', doctorAuthRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/uploads', createSecureUploadsRouter(tempDoctorUploadsDir));

describe('Free Doctor Application, Admin Approval & Search Workflow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(() => {
    delete process.env.UPLOADS_DIR;
    fs.rmSync(tempDoctorUploadsDir, { recursive: true, force: true });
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

  it('POST /api/doctor/auth/register accepts JSON without document files and still requires registrationNumber', async () => {
    const missingRegRes = await request(app)
      .post('/api/doctor/auth/register')
      .send({
        name: 'Dr. No Reg',
        email: 'noreg@example.com',
        phone: '+919876543211',
        password: 'securepass123',
        specialty: 'General Physician',
        clinicAddress: '12 Main St',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
      });
    expect(missingRegRes.status).toBe(400);

    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce(null);
    (prisma.doctor.create as jest.Mock).mockImplementationOnce(async ({ data }) => ({
      id: 'doc_2',
      ...data,
    }));

    const okRes = await request(app)
      .post('/api/doctor/auth/register')
      .send({
        name: 'Dr. Vikram Mehta',
        email: 'vikram@example.com',
        phone: '+919876543212',
        password: 'securepass123',
        registrationNumber: 'KMC-55443',
        qualification: 'MBBS',
        degree: 'MBBS',
        experience: 6,
        specialty: 'General Physician',
        clinicAddress: '45 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        fee: 400,
      });

    expect(okRes.status).toBe(201);
    expect(okRes.body.doctor.verificationStatus).toBe('PENDING');
    expect(okRes.body.doctor.registrationNumber).toBe('KMC-55443');
    expect(prisma.doctor.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ documents: expect.anything() }),
      }),
    );
  });

  it('Saves optional doctor profileImage locally under uploads/profiles with UUID filename and serves via secure signed/auth route', async () => {
    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce(null);
    let savedImageUrl = '';
    (prisma.doctor.create as jest.Mock).mockImplementationOnce(async ({ data }) => {
      savedImageUrl = data.imageUrl;
      return {
        id: 'doc_profile_1',
        ...data,
      };
    });

    const regRes = await request(app)
      .post('/api/doctor/auth/register')
      .field('name', 'Dr. Priya Nair')
      .field('email', 'priya.nair@example.com')
      .field('phone', '+919876543299')
      .field('password', 'securepass123')
      .field('registrationNumber', 'KMC-77889')
      .field('qualification', 'MBBS, MS')
      .field('degree', 'MS Orthopedics')
      .field('experience', '7')
      .field('specialty', 'Orthopedics')
      .field('clinicAddress', '99 Indiranagar')
      .field('city', 'Bengaluru')
      .field('state', 'Karnataka')
      .field('country', 'India')
      .field('fee', '600')
      .attach('profileImage', Buffer.from('fake-png-bytes'), {
        filename: '../../evil-original.png',
        contentType: 'image/png',
      });

    expect(regRes.status).toBe(201);
    expect(regRes.body.doctor.verificationStatus).toBe('PENDING');
    expect(savedImageUrl).toMatch(/^\/uploads\/profiles\/[0-9a-f-]+\.png$/);
    expect(savedImageUrl).not.toContain('evil-original');
    expect(regRes.body.doctor.imageUrl).toContain(`${savedImageUrl}?expires=`);

    const storedFilename = path.basename(savedImageUrl);
    expect(fs.existsSync(path.join(tempDoctorUploadsDir, 'profiles', storedFilename))).toBe(true);

    // Unauthenticated direct access without signature is rejected (401)
    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'doc_profile_1',
      verificationStatus: 'PENDING',
      isBlocked: false,
    });
    const unauthRes = await request(app).get(savedImageUrl);
    expect(unauthRes.status).toBe(401);

    // Signed URL returned during registration works (200)
    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'doc_profile_1',
      verificationStatus: 'PENDING',
      isBlocked: false,
    });
    const signedRes = await request(app).get(regRes.body.doctor.imageUrl);
    expect(signedRes.status).toBe(200);

    // Invalid file type rejected (415)
    const badFileRes = await request(app)
      .post('/api/doctor/auth/register')
      .field('name', 'Dr. Bad File')
      .field('email', 'badfile@example.com')
      .field('phone', '+919876543288')
      .field('password', 'securepass123')
      .field('registrationNumber', 'KMC-00001')
      .field('specialty', 'General Physician')
      .field('clinicAddress', '10 Main Rd')
      .field('city', 'Bengaluru')
      .field('state', 'Karnataka')
      .field('country', 'India')
      .attach('profileImage', Buffer.from('not-an-image'), {
        filename: 'payload.exe',
        contentType: 'application/octet-stream',
      });
    expect(badFileRes.status).toBe(415);
  });

  it('Signs local /uploads/profiles imageUrl in public search/detail and admin list while preserving legacy GCS URLs', async () => {
    const adminToken = jwt.sign({ id: 'adm_1', role: 'admin' }, process.env.JWT_SECRET!);

    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'doc_local',
        name: 'Dr. Local Avatar',
        specialty: 'Cardiology',
        imageUrl: '/uploads/profiles/avatar-1.png',
        verificationStatus: 'APPROVED',
      },
      {
        id: 'doc_gcs',
        name: 'Dr. Legacy GCS',
        specialty: 'Dermatology',
        imageUrl: 'https://storage.googleapis.com/ich-meds-d307e.firebasestorage.app/doctors/profiles/legacy.png',
        verificationStatus: 'APPROVED',
      },
    ]);
    (prisma.doctor.count as jest.Mock).mockResolvedValueOnce(2);

    const searchRes = await request(app).get('/api/doctors/search');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.doctors[0].imageUrl).toMatch(/^\/uploads\/profiles\/avatar-1\.png\?expires=\d+&sig=[0-9a-f]+$/);
    expect(searchRes.body.doctors[1].imageUrl).toBe(
      'https://storage.googleapis.com/ich-meds-d307e.firebasestorage.app/doctors/profiles/legacy.png',
    );

    (prisma.doctor.findFirst as jest.Mock).mockResolvedValueOnce({
      id: 'doc_local',
      name: 'Dr. Local Avatar',
      specialty: 'Cardiology',
      imageUrl: '/uploads/profiles/avatar-1.png',
      verificationStatus: 'APPROVED',
      sessions: [],
    });
    const detailRes = await request(app).get('/api/doctors/doc_local');
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.doctor.imageUrl).toMatch(/^\/uploads\/profiles\/avatar-1\.png\?expires=\d+&sig=[0-9a-f]+$/);

    (prisma.doctor.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'doc_local',
        name: 'Dr. Local Avatar',
        imageUrl: '/uploads/profiles/avatar-1.png',
        documents: { medicalLicense: 'doctors/documents/private-license.pdf' },
      },
    ]);
    const adminRes = await request(app)
      .get('/api/admin/doctors')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data[0].imageUrl).toMatch(/^\/uploads\/profiles\/avatar-1\.png\?expires=\d+&sig=[0-9a-f]+$/);
    expect(adminRes.body.data[0].documents.medicalLicense).toBeNull();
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
