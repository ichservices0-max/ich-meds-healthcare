import { Router, Request, Response } from 'express';
import prisma from '../lib/prisma';
import { doctorPresence } from '../services/doctorPresence';
import { signLocalUploadPath } from '../services/secureDocuments';

const router = Router();

async function attachPresenceAndAvailability<T extends { id: string; imageUrl?: string | null }>(doctors: T[]) {
  if (doctors.length === 0) return [];

  const now = new Date();
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
  const todayEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  const tomorrowStart = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
  const tomorrowEnd = new Date(todayEnd.getTime() + 24 * 60 * 60 * 1000);

  const sessions = prisma.doctorSession?.findMany
    ? await prisma.doctorSession.findMany({
        where: {
          doctorId: { in: doctors.map((d) => d.id) },
          date: { gte: todayStart },
        },
        include: {
          _count: {
            select: {
              appointments: {
                where: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
              },
            },
          },
        },
        orderBy: { date: 'asc' },
      })
    : [];

  const sessionsByDoctor = new Map<string, typeof sessions>();
  for (const s of sessions) {
    const list = sessionsByDoctor.get(s.doctorId) || [];
    list.push(s);
    sessionsByDoctor.set(s.doctorId, list);
  }

  return doctors.map((doc) => {
    const docSessions = sessionsByDoctor.get(doc.id) || [];
    let todayAvailableSlots = 0;
    let tomorrowAvailableSlots = 0;
    let futureAvailableSlots = 0;

    for (const s of docSessions) {
      const remaining = Math.max(0, s.maxTokens - (s._count?.appointments ?? 0));
      const ts = s.date.getTime();
      futureAvailableSlots += remaining;
      if (ts >= todayStart.getTime() && ts <= todayEnd.getTime()) {
        todayAvailableSlots += remaining;
      } else if (ts >= tomorrowStart.getTime() && ts <= tomorrowEnd.getTime()) {
        tomorrowAvailableSlots += remaining;
      }
    }

    let availabilityLabel = 'No slots available';
    if (docSessions.length > 0) {
      if (todayAvailableSlots > 0) {
        availabilityLabel = 'Appointments available today';
      } else if (tomorrowAvailableSlots > 0) {
        availabilityLabel = 'Available tomorrow';
      } else if (futureAvailableSlots > 0) {
        availabilityLabel = 'Upcoming slots available';
      } else {
        availabilityLabel = 'Fully booked';
      }
    }

    return {
      ...doc,
      imageUrl: signLocalUploadPath(doc.imageUrl) || (doc.imageUrl ?? null),
      isOnline: doctorPresence.isDoctorOnline(doc.id),
      availableSlots: futureAvailableSlots,
      todayAvailableSlots,
      tomorrowAvailableSlots,
      hasPublishedSessions: docSessions.length > 0,
      availabilityLabel,
    };
  });
}

// ─── GET /api/doctors/specialties ─────────────────────────────────────────────
// Must be defined BEFORE /:id to avoid route conflict
router.get('/specialties', async (_req: Request, res: Response): Promise<void> => {
  try {
    const specialties = await prisma.doctor.findMany({
      where: {
        verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
        isBlocked: false,
        deletedAt: null,
      },
      select: { specialty: true },
      distinct: ['specialty'],
      orderBy: { specialty: 'asc' },
    });

    res.status(200).json({ specialties: specialties.map((s) => s.specialty) });
  } catch (error) {
    console.error('Get specialties error:', error);
    res.status(500).json({ error: 'Could not fetch specialties.' });
  }
});

// ─── GET /api/doctors/search ──────────────────────────────────────────────────
router.get('/search', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      specialty,
      city,
      lat,
      lng,
      radius = '50',
      page = '1',
      limit = '12',
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 12));
    const offset = (pageNum - 1) * limitNum;
    const radiusKm = parseFloat(radius) || 50;

    const parsedLat = lat ? parseFloat(lat) : null;
    const parsedLng = lng ? parseFloat(lng) : null;
    const useGeo = parsedLat !== null && parsedLng !== null && !isNaN(parsedLat) && !isNaN(parsedLng);

    if (useGeo) {
      type DoctorRow = {
        id: string;
        name: string;
        specialty: string;
        city: string;
        lat: number | null;
        lng: number | null;
        profileImage: string | null;
        rating: number | null;
        reviewCount: number;
        consultationFee: number | null;
        experience: number | null;
        isOnline: boolean;
        distance: number;
      };

      const specialtyFilter = specialty || null;
      const cityFilter = city ? `%${city}%` : null;

      const doctors = await prisma.$queryRaw<DoctorRow[]>`
        SELECT
          d.id, d.name, d.specialty, d.city, d.lat, d.lng,
          d."imageUrl" AS "profileImage", d.rating, d."reviewCount",
          d.fee AS "consultationFee", d.experience, d."isOnline",
          (6371 * acos(
            LEAST(1.0, GREATEST(-1.0,
              cos(radians(${parsedLat})) * cos(radians(d.lat)) *
              cos(radians(d.lng) - radians(${parsedLng})) +
              sin(radians(${parsedLat})) * sin(radians(d.lat))
            ))
          )) AS distance
        FROM "doctors" d
        WHERE d."verificationStatus" IN ('APPROVED', 'VERIFIED')
          AND d."isBlocked" = false
          AND d."deletedAt" IS NULL
          AND (${specialtyFilter}::text IS NULL OR d.specialty = ${specialtyFilter})
          AND (${cityFilter}::text IS NULL OR LOWER(d.city) LIKE LOWER(${cityFilter}))
          AND (6371 * acos(
            LEAST(1.0, GREATEST(-1.0,
              cos(radians(${parsedLat})) * cos(radians(d.lat)) *
              cos(radians(d.lng) - radians(${parsedLng})) +
              sin(radians(${parsedLat})) * sin(radians(d.lat))
            ))
          )) <= ${radiusKm}
        ORDER BY distance ASC
        LIMIT ${limitNum} OFFSET ${offset}
      `;

      const countResult = await prisma.$queryRaw<[{ total: bigint }]>`
        SELECT COUNT(*) AS total
        FROM "doctors" d
        WHERE d."verificationStatus" IN ('APPROVED', 'VERIFIED')
          AND d."isBlocked" = false
          AND d."deletedAt" IS NULL
          AND (${specialtyFilter}::text IS NULL OR d.specialty = ${specialtyFilter})
          AND (${cityFilter}::text IS NULL OR LOWER(d.city) LIKE LOWER(${cityFilter}))
          AND (6371 * acos(
            LEAST(1.0, GREATEST(-1.0,
              cos(radians(${parsedLat})) * cos(radians(d.lat)) *
              cos(radians(d.lng) - radians(${parsedLng})) +
              sin(radians(${parsedLat})) * sin(radians(d.lat))
            ))
          )) <= ${radiusKm}
      `;

      const total = Number(countResult[0]?.total ?? 0);
      const enrichedDoctors = await attachPresenceAndAvailability(doctors);

      res.status(200).json({
        doctors: enrichedDoctors,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum),
        },
      });
      return;
    }

    // Non-geo search (Prisma ORM)
    const where: Record<string, unknown> = {
      verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
      isBlocked: false,
      deletedAt: null,
    };
    if (specialty) where.specialty = specialty;
    if (city) where.city = { contains: city, mode: 'insensitive' };

    const [doctors, total] = await prisma.$transaction([
      prisma.doctor.findMany({
        where,
        select: {
          id: true,
          name: true,
          specialty: true,
          city: true,
          lat: true,
          lng: true,
          imageUrl: true,
          rating: true,
          reviewCount: true,
          fee: true,
          experience: true,
          isOnline: true,
        },
        skip: offset,
        take: limitNum,
        orderBy: { rating: 'desc' },
      }),
      prisma.doctor.count({ where }),
    ]);

    const enrichedDoctors = await attachPresenceAndAvailability(doctors);

    res.status(200).json({
      doctors: enrichedDoctors,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    console.error('Doctor search error:', error);
    res.status(500).json({ error: 'Could not search doctors.' });
  }
});

// ─── GET /api/doctors/:id ─────────────────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const doctor = await prisma.doctor.findFirst({
      where: {
        id,
        verificationStatus: { in: ['APPROVED', 'VERIFIED'] },
        isBlocked: false,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        specialty: true,
        qualification: true,
        degree: true,
        experience: true,
        clinicName: true,
        clinicAddress: true,
        city: true,
        state: true,
        country: true,
        lat: true,
        lng: true,
        rating: true,
        reviewCount: true,
        fee: true,
        bio: true,
        imageUrl: true,
        languagesSpoken: true,
        verificationStatus: true,
        isOnline: true,
        sessions: {
          orderBy: { date: 'asc' },
        },
      },
    });

    if (!doctor) {
      res.status(404).json({ error: 'Doctor not found.' });
      return;
    }

    const [enrichedDoctor] = await attachPresenceAndAvailability([doctor]);
    res.status(200).json({ doctor: enrichedDoctor });
  } catch (error) {
    console.error('Get doctor error:', error);
    res.status(500).json({ error: 'Could not fetch doctor.' });
  }
});

// ─── GET /api/doctors/:id/sessions ─────────────────────────────────────────────
router.get('/:id/sessions', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { date } = req.query;

    if (!date || typeof date !== 'string') {
      res.status(400).json({ error: 'Date is required (YYYY-MM-DD)' });
      return;
    }

    const targetDate = new Date(date);
    const startOfDay = new Date(targetDate);
    startOfDay.setUTCHours(0,0,0,0);
    const endOfDay = new Date(targetDate);
    endOfDay.setUTCHours(23,59,59,999);
    
    const sessions = await prisma.doctorSession.findMany({
      where: {
        doctorId: id,
        date: {
          gte: startOfDay,
          lte: endOfDay
        },
      },
      include: {
        _count: {
          select: { appointments: true }
        }
      },
      orderBy: { sessionType: 'asc' },
    });

    // Format sessions for frontend
    const formattedSessions = sessions.map((session) => {
      const bookedTokens = session._count.appointments;
      return {
        id: session.id,
        sessionType: session.sessionType,
        startTime: session.startTime,
        endTime: session.endTime,
        maxTokens: session.maxTokens,
        bookedTokens,
        currentToken: session.currentToken,
        isAvailable: bookedTokens < session.maxTokens,
        date: session.date.toISOString(),
      };
    });

    res.status(200).json({ success: true, data: formattedSessions });
  } catch (error) {
    console.error('Get doctor sessions error:', error);
    res.status(500).json({ error: 'Could not fetch sessions.' });
  }
});

export default router;
