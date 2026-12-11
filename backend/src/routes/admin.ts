import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma';
import { authenticateAdmin } from '../middleware/auth';
import { getSignedGcsReadUrl, signDoctorDocuments, signLocalUploadPath } from '../services/secureDocuments';

const router = express.Router();

const SAFE_PATIENT_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  dateOfBirth: true,
  bloodGroup: true,
  address: true,
  registrationPaymentStatus: true,
  registrationPaymentId: true,
  isBlocked: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
};

const SAFE_DOCTOR_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  specialty: true,
  qualification: true,
  degree: true,
  experience: true,
  fee: true,
  clinicName: true,
  clinicAddress: true,
  city: true,
  state: true,
  country: true,
  verificationStatus: true,
  isOnline: true,
  isBlocked: true,
  deletedAt: true,
  createdAt: true,
  registrationNumber: true,
  imageUrl: true,
  documents: true,
};

const UPCOMING_STATUSES = [
  'PENDING',
  'WAITING',
  'CONFIRMED',
  'CALLED',
  'IN_PROGRESS',
  'IN_CONSULTATION',
];

const parseUtcDayRange = (dateStr: string): { start: Date; end: Date } | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const start = new Date(`${dateStr}T00:00:00.000Z`);
  const end = new Date(`${dateStr}T23:59:59.999Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return { start, end };
};

const getUtcDayOffsetRange = (offsetDays: number): { start: Date; end: Date } => {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays);
  const start = new Date(base);
  const end = new Date(base + 24 * 60 * 60 * 1000 - 1);
  return { start, end };
};

// Admin Login
router.post('/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    const admin = await prisma.admin.findUnique({ where: { email } });
    if (!admin) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, admin.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error('JWT_SECRET is not defined in environment variables');
      return res.status(500).json({ error: 'Server configuration error.' });
    }

    const token = jwt.sign(
      { id: admin.id, role: 'admin' },
      secret,
      { expiresIn: '1d' }
    );

    res.json({ token, admin: { id: admin.id, name: admin.name, email: admin.email } });
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// Dashboard Overview Stats (Admin Protected)
router.get('/stats', authenticateAdmin, async (_req, res) => {
  try {
    const [
      totalPatients,
      totalDoctors,
      pendingDoctorApplications,
      approvedDoctors,
      totalAppointments,
      upcomingAppointments,
      completedAppointments,
      cancelledAppointments,
    ] = await Promise.all([
      prisma.patient.count({ where: { deletedAt: null } }),
      prisma.doctor.count({ where: { deletedAt: null } }),
      prisma.doctor.count({ where: { verificationStatus: 'PENDING', deletedAt: null } }),
      prisma.doctor.count({
        where: { verificationStatus: { in: ['APPROVED', 'VERIFIED'] }, deletedAt: null },
      }),
      prisma.appointment.count(),
      prisma.appointment.count({
        where: {
          status: { in: UPCOMING_STATUSES },
        },
      }),
      prisma.appointment.count({ where: { status: 'COMPLETED' } }),
      prisma.appointment.count({ where: { status: 'CANCELLED' } }),
    ]);

    res.json({
      data: {
        totalPatients,
        totalDoctors,
        pendingDoctorApplications,
        approvedDoctors,
        totalAppointments,
        upcomingAppointments,
        completedAppointments,
        cancelledAppointments,
      },
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ error: 'Server error fetching dashboard overview' });
  }
});

// Get all doctors (Admin Protected, excludes passwordHash, excludes deleted by default)
router.get('/doctors', authenticateAdmin, async (req, res) => {
  try {
    const { status, search, includeDeleted } = req.query;

    const whereClause: Record<string, any> = {};
    if (includeDeleted !== 'true') {
      whereClause.deletedAt = null;
    }
    if (status && typeof status === 'string' && status.toUpperCase() !== 'ALL') {
      whereClause.verificationStatus = status.toUpperCase();
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      whereClause.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { specialty: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const doctors = await prisma.doctor.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      select: {
        ...SAFE_DOCTOR_SELECT,
        _count: {
          select: {
            appointments: true,
            prescriptions: true,
          },
        },
      },
    });

    const signedDoctors = await Promise.all(
      doctors.map(async (doc) => ({
        ...doc,
        imageUrl: signLocalUploadPath(doc.imageUrl) || doc.imageUrl,
        documents: await signDoctorDocuments(doc.documents),
      })),
    );

    res.json({ data: signedDoctors });
  } catch (error) {
    console.error('Fetch doctors error:', error);
    res.status(500).json({ error: 'Server error fetching doctors' });
  }
});

// Get short-lived signed URL for a doctor's private verification document (Admin Protected)
router.get('/doctors/:id/documents/:docKey', authenticateAdmin, async (req, res) => {
  try {
    const { id, docKey } = req.params;
    const allowedKeys = new Set([
      'medicalLicense',
      'registrationCertificate',
      'degreeCertificate',
      'governmentId',
    ]);
    if (!allowedKeys.has(docKey)) {
      return res.status(400).json({ error: 'Invalid document key' });
    }

    const doctor = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, documents: true },
    });
    if (!doctor) {
      return res.status(404).json({ error: 'Doctor not found' });
    }

    const docs = doctor.documents as Record<string, unknown> | null;
    const rawValue = docs?.[docKey];
    if (typeof rawValue !== 'string' || !rawValue) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const signedUrl = await getSignedGcsReadUrl(rawValue, 300);
    if (!signedUrl) {
      return res.status(404).json({ error: 'Document storage URL unavailable' });
    }

    res.json({ url: signedUrl, expiresInSeconds: 300 });
  } catch (error) {
    console.error('Fetch doctor document signed URL error:', error);
    res.status(500).json({ error: 'Server error retrieving document URL' });
  }
});

// Verify Doctor (Free of charge — no doctor fee)
router.patch('/doctors/:id/verify', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body; // 'APPROVED' or 'REJECTED'

    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const existing = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });
    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: 'Active doctor not found' });
    }

    const doctor = await prisma.doctor.update({
      where: { id },
      data: {
        verificationStatus: status,
        ...(status === 'APPROVED' ? { membershipStatus: 'ACTIVE' } : {}),
      },
      select: SAFE_DOCTOR_SELECT,
    });

    res.json({ data: doctor, message: `Doctor successfully ${status}` });
  } catch (error) {
    console.error('Verify doctor error:', error);
    res.status(500).json({ error: 'Server error updating doctor status' });
  }
});

// Block or Unblock Doctor (Admin Protected)
router.patch('/doctors/:id/block', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { blocked } = req.body;

    if (typeof blocked !== 'boolean') {
      return res.status(400).json({ error: 'blocked must be a boolean' });
    }

    const existing = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: 'Active doctor not found' });
    }

    const doctor = await prisma.doctor.update({
      where: { id },
      data: {
        isBlocked: blocked,
        ...(blocked ? { isOnline: false } : {}),
      },
      select: SAFE_DOCTOR_SELECT,
    });

    res.json({
      data: doctor,
      message: blocked ? 'Doctor account blocked' : 'Doctor account unblocked',
    });
  } catch (error) {
    console.error('Block/unblock doctor error:', error);
    res.status(500).json({ error: 'Server error updating doctor block status' });
  }
});

// Reversible Soft Delete Doctor (Admin Protected — preserves appointments & medical history)
router.delete('/doctors/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Doctor not found' });
    }

    if (existing.deletedAt) {
      return res.status(400).json({ error: 'Doctor is already soft-deleted' });
    }

    const doctor = await prisma.doctor.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isOnline: false,
      },
      select: SAFE_DOCTOR_SELECT,
    });

    res.json({
      data: doctor,
      message: 'Doctor soft-deleted successfully. Historical records remain preserved.',
    });
  } catch (error) {
    console.error('Soft delete doctor error:', error);
    res.status(500).json({ error: 'Server error soft-deleting doctor' });
  }
});

// Restore Soft-Deleted Doctor (Admin Protected)
router.patch('/doctors/:id/restore', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.doctor.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Doctor not found' });
    }

    const doctor = await prisma.doctor.update({
      where: { id },
      data: { deletedAt: null },
      select: SAFE_DOCTOR_SELECT,
    });

    res.json({
      data: doctor,
      message: 'Doctor account restored successfully.',
    });
  } catch (error) {
    console.error('Restore doctor error:', error);
    res.status(500).json({ error: 'Server error restoring doctor' });
  }
});

// Get all patients (Admin Protected, excludes passwordHash, excludes deleted by default)
router.get('/patients', authenticateAdmin, async (req, res) => {
  try {
    const { search, includeDeleted } = req.query;
    const whereClause: Record<string, any> = {};

    if (includeDeleted !== 'true') {
      whereClause.deletedAt = null;
    }

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      whereClause.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const patients = await prisma.patient.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      select: {
        ...SAFE_PATIENT_SELECT,
        _count: {
          select: {
            appointments: true,
            records: true,
            registrationPayments: true,
          },
        },
      },
    });

    res.json({ data: patients });
  } catch (error) {
    console.error('Fetch patients error:', error);
    res.status(500).json({ error: 'Server error fetching patients' });
  }
});

// Block or Unblock Patient (Admin Protected)
router.patch('/patients/:id/block', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { blocked } = req.body;

    if (typeof blocked !== 'boolean') {
      return res.status(400).json({ error: 'blocked must be a boolean' });
    }

    const existing = await prisma.patient.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing || existing.deletedAt) {
      return res.status(404).json({ error: 'Active patient not found' });
    }

    const patient = await prisma.patient.update({
      where: { id },
      data: { isBlocked: blocked },
      select: SAFE_PATIENT_SELECT,
    });

    res.json({
      data: patient,
      message: blocked ? 'Patient account blocked' : 'Patient account unblocked',
    });
  } catch (error) {
    console.error('Block/unblock patient error:', error);
    res.status(500).json({ error: 'Server error updating patient block status' });
  }
});

// Reversible Soft Delete Patient (Admin Protected — preserves payment, medical & appointment history)
router.delete('/patients/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.patient.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    if (existing.deletedAt) {
      return res.status(400).json({ error: 'Patient is already soft-deleted' });
    }

    const patient = await prisma.patient.update({
      where: { id },
      data: { deletedAt: new Date() },
      select: SAFE_PATIENT_SELECT,
    });

    res.json({
      data: patient,
      message: 'Patient soft-deleted safely; payment, medical, and appointment history preserved.',
    });
  } catch (error) {
    console.error('Soft delete patient error:', error);
    res.status(500).json({ error: 'Server error deleting patient' });
  }
});

// Restore Soft-Deleted Patient (Admin Protected)
router.patch('/patients/:id/restore', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.patient.findUnique({
      where: { id },
      select: { id: true, deletedAt: true },
    });

    if (!existing) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const patient = await prisma.patient.update({
      where: { id },
      data: { deletedAt: null },
      select: SAFE_PATIENT_SELECT,
    });

    res.json({
      data: patient,
      message: 'Patient account restored successfully.',
    });
  } catch (error) {
    console.error('Restore patient error:', error);
    res.status(500).json({ error: 'Server error restoring patient' });
  }
});

type AppointmentQueryMode = 'all' | 'upcoming' | 'completed' | 'cancelled';

const queryAdminAppointments = async (
  query: Record<string, any>,
  mode: AppointmentQueryMode
): Promise<{ statusCode: number; payload: any }> => {
  const { search, status, date, doctor, patient, range } = query;
  const andConditions: Record<string, any>[] = [];

  if (mode === 'upcoming') {
    const normalizedStatus =
      typeof status === 'string' && status.trim() && status.toUpperCase() !== 'ALL'
        ? status.toUpperCase()
        : null;
    if (normalizedStatus) {
      andConditions.push({
        status: UPCOMING_STATUSES.includes(normalizedStatus) ? normalizedStatus : '__NONE__',
      });
    } else {
      andConditions.push({ status: { in: UPCOMING_STATUSES } });
    }

    if (date && typeof date === 'string' && date.trim()) {
      const parsed = parseUtcDayRange(date.trim());
      if (!parsed) {
        return { statusCode: 400, payload: { error: 'Invalid date format. Use YYYY-MM-DD.' } };
      }
      andConditions.push({
        OR: [
          { scheduledAt: { gte: parsed.start, lte: parsed.end } },
          { session: { date: { gte: parsed.start, lte: parsed.end } } },
        ],
      });
    } else {
      const rangeVal = typeof range === 'string' ? range.toLowerCase() : 'all';
      if (rangeVal === 'today') {
        const today = getUtcDayOffsetRange(0);
        andConditions.push({
          OR: [
            { scheduledAt: { gte: today.start, lte: today.end } },
            { session: { date: { gte: today.start, lte: today.end } } },
          ],
        });
      } else if (rangeVal === 'tomorrow') {
        const tomorrow = getUtcDayOffsetRange(1);
        andConditions.push({
          OR: [
            { scheduledAt: { gte: tomorrow.start, lte: tomorrow.end } },
            { session: { date: { gte: tomorrow.start, lte: tomorrow.end } } },
          ],
        });
      } else {
        const today = getUtcDayOffsetRange(0);
        andConditions.push({
          OR: [
            { scheduledAt: { gte: today.start } },
            { session: { date: { gte: today.start } } },
          ],
        });
      }
    }
  } else if (mode === 'completed') {
    andConditions.push({ status: 'COMPLETED' });
  } else if (mode === 'cancelled') {
    andConditions.push({ status: 'CANCELLED' });
  } else if (status && typeof status === 'string' && status.toUpperCase() !== 'ALL') {
    andConditions.push({ status: status.toUpperCase() });
  }

  if (mode !== 'upcoming' && date && typeof date === 'string' && date.trim()) {
    const parsed = parseUtcDayRange(date.trim());
    if (!parsed) {
      return { statusCode: 400, payload: { error: 'Invalid date format. Use YYYY-MM-DD.' } };
    }
    andConditions.push({
      OR: [
        { scheduledAt: { gte: parsed.start, lte: parsed.end } },
        { session: { date: { gte: parsed.start, lte: parsed.end } } },
      ],
    });
  }

  if (doctor && typeof doctor === 'string' && doctor.trim()) {
    const dq = doctor.trim();
    andConditions.push({
      doctor: {
        OR: [
          { name: { contains: dq, mode: 'insensitive' } },
          { specialty: { contains: dq, mode: 'insensitive' } },
          { phone: { contains: dq, mode: 'insensitive' } },
        ],
      },
    });
  }

  if (patient && typeof patient === 'string' && patient.trim()) {
    const pq = patient.trim();
    andConditions.push({
      patient: {
        OR: [
          { name: { contains: pq, mode: 'insensitive' } },
          { phone: { contains: pq, mode: 'insensitive' } },
          { email: { contains: pq, mode: 'insensitive' } },
        ],
      },
    });
  }

  if (search && typeof search === 'string' && search.trim()) {
    const q = search.trim();
    andConditions.push({
      OR: [
        { patient: { name: { contains: q, mode: 'insensitive' } } },
        { patient: { email: { contains: q, mode: 'insensitive' } } },
        { patient: { phone: { contains: q, mode: 'insensitive' } } },
        { doctor: { name: { contains: q, mode: 'insensitive' } } },
        { doctor: { specialty: { contains: q, mode: 'insensitive' } } },
        { doctor: { phone: { contains: q, mode: 'insensitive' } } },
      ],
    });
  }

  const whereClause = andConditions.length > 0 ? { AND: andConditions } : {};

  const appointments = await prisma.appointment.findMany({
    where: whereClause,
    orderBy: mode === 'upcoming' ? { scheduledAt: 'asc' } : { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      paymentStatus: true,
      fee: true,
      scheduledAt: true,
      type: true,
      tokenNumber: true,
      notes: true,
      createdAt: true,
      updatedAt: true,
      patient: {
        select: { id: true, name: true, email: true, phone: true, isBlocked: true, deletedAt: true },
      },
      doctor: {
        select: { id: true, name: true, specialty: true, phone: true, isBlocked: true, deletedAt: true },
      },
      session: {
        select: { date: true, sessionType: true, startTime: true, endTime: true },
      },
    },
  });

  return { statusCode: 200, payload: { data: appointments } };
};

// All Appointments (Admin Protected — preserves blocked/deleted doctor & patient history)
router.get('/appointments', authenticateAdmin, async (req, res) => {
  try {
    const result = await queryAdminAppointments(req.query, 'all');
    res.status(result.statusCode).json(result.payload);
  } catch (error) {
    console.error('Fetch admin appointments error:', error);
    res.status(500).json({ error: 'Server error fetching appointments' });
  }
});

// Upcoming Appointments (Admin Protected — today / tomorrow / all)
router.get('/appointments/upcoming', authenticateAdmin, async (req, res) => {
  try {
    const result = await queryAdminAppointments(req.query, 'upcoming');
    res.status(result.statusCode).json(result.payload);
  } catch (error) {
    console.error('Fetch upcoming appointments error:', error);
    res.status(500).json({ error: 'Server error fetching upcoming appointments' });
  }
});

// Completed Appointments (Admin Protected)
router.get('/appointments/completed', authenticateAdmin, async (req, res) => {
  try {
    const result = await queryAdminAppointments(req.query, 'completed');
    res.status(result.statusCode).json(result.payload);
  } catch (error) {
    console.error('Fetch completed appointments error:', error);
    res.status(500).json({ error: 'Server error fetching completed appointments' });
  }
});

// Cancelled Appointments (Admin Protected)
router.get('/appointments/cancelled', authenticateAdmin, async (req, res) => {
  try {
    const result = await queryAdminAppointments(req.query, 'cancelled');
    res.status(result.statusCode).json(result.payload);
  } catch (error) {
    console.error('Fetch cancelled appointments error:', error);
    res.status(500).json({ error: 'Server error fetching cancelled appointments' });
  }
});

// Doctor-wise Appointment Reports (Admin Protected — exposes patient contact info only to admins)
router.get('/reports/doctor-appointments', authenticateAdmin, async (req, res) => {
  try {
    const { search, startDate, endDate } = req.query;

    const doctorWhere: Record<string, any> = {};
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      doctorWhere.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { specialty: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const apptWhere: Record<string, any> = {};
    if (
      (startDate && typeof startDate === 'string' && startDate.trim()) ||
      (endDate && typeof endDate === 'string' && endDate.trim())
    ) {
      const startRange =
        startDate && typeof startDate === 'string' && startDate.trim()
          ? parseUtcDayRange(startDate.trim())
          : null;
      const endRange =
        endDate && typeof endDate === 'string' && endDate.trim()
          ? parseUtcDayRange(endDate.trim())
          : null;

      if ((startDate && !startRange) || (endDate && !endRange)) {
        return res.status(400).json({ error: 'Invalid date filter. Use YYYY-MM-DD.' });
      }

      const dateBounds: Record<string, Date> = {};
      if (startRange) dateBounds.gte = startRange.start;
      if (endRange) dateBounds.lte = endRange.end;

      apptWhere.OR = [
        { scheduledAt: dateBounds },
        { session: { date: dateBounds } },
      ];
    }

    const doctors = await prisma.doctor.findMany({
      where: doctorWhere,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        specialty: true,
        phone: true,
        verificationStatus: true,
        appointments: {
          where: apptWhere,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            status: true,
            type: true,
            tokenNumber: true,
            scheduledAt: true,
            createdAt: true,
            patient: {
              select: { id: true, name: true, phone: true },
            },
            session: {
              select: { date: true, startTime: true, endTime: true },
            },
          },
        },
      },
    });

    const reports = doctors.map(doc => ({
      id: doc.id,
      name: doc.name,
      specialty: doc.specialty,
      phone: doc.phone,
      verificationStatus: doc.verificationStatus,
      totalAppointments: doc.appointments.length,
      appointments: doc.appointments.map(appt => ({
        id: appt.id,
        patientName: appt.patient.name,
        patientPhone: appt.patient.phone,
        appointmentDate: appt.scheduledAt || appt.session?.date || appt.createdAt,
        status: appt.status,
        type: appt.type,
        tokenNumber: appt.tokenNumber,
      })),
    }));

    res.json({ data: reports });
  } catch (error) {
    console.error('Doctor appointment reports error:', error);
    res.status(500).json({ error: 'Server error generating doctor appointment reports' });
  }
});

export default router;
