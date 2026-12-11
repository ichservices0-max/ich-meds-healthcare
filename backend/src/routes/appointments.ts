import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { protectPatient } from '../middleware/auth';
import { isChatEnabled, isVideoConsultationEnabled } from '../config/features';
import { signLocalUploadPath } from '../services/secureDocuments';

const router = Router();

// All appointment routes require authentication
router.use(protectPatient);

const normalizeAndValidatePhone = (raw: unknown): { valid: boolean; normalized: string; missing: boolean } => {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { valid: false, normalized: '', missing: true };
  }
  const normalized = raw.trim().replace(/[\s\-().]/g, '');
  const valid = /^\+?[1-9]\d{9,14}$/.test(normalized);
  return { valid, normalized, missing: false };
};

// ─── POST /api/appointments ───────────────────────────────────────────────────
router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const patientId = req.user!.id;
    const { doctorId, sessionId, notes, type, patientPhone } = req.body;

    if (!doctorId || !sessionId) {
      res.status(400).json({ error: 'doctorId and sessionId are required.' });
      return;
    }

    if (type === 'video' && !isVideoConsultationEnabled()) {
      res.status(403).json({ error: 'Video consultation is currently disabled.' });
      return;
    }

    const phoneCheck = normalizeAndValidatePhone(patientPhone);
    if (phoneCheck.missing) {
      res.status(400).json({ error: 'Patient mobile number is required to confirm an appointment.' });
      return;
    }
    if (!phoneCheck.valid) {
      res.status(400).json({ error: 'Please provide a valid mobile number (10-15 digits).' });
      return;
    }

    const currentPatient = await prisma.patient.findUnique({
      where: { id: patientId },
      select: { id: true, phone: true },
    });
    if (!currentPatient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const phoneChanged = currentPatient.phone !== phoneCheck.normalized;
    if (phoneChanged) {
      const existingOwner = await prisma.patient.findUnique({
        where: { phone: phoneCheck.normalized },
        select: { id: true },
      });
      if (existingOwner && existingOwner.id !== patientId) {
        res.status(409).json({ error: 'This mobile number is already registered with another patient account.' });
        return;
      }
    }

    // Validate doctor exists and is active
    const doctor = await prisma.doctor.findUnique({ where: { id: doctorId } });
    if (!doctor || doctor.deletedAt) {
      res.status(404).json({ error: 'Doctor not found.' });
      return;
    }
    if (doctor.isBlocked) {
      res.status(403).json({ error: 'This doctor is currently unavailable for new appointments.' });
      return;
    }

    const CANCELLED_OR_REJECTED = new Set(['CANCELLED', 'REJECTED']);
    const MAX_BOOKING_RETRIES = 3;

    class BookingValidationError extends Error {
      status: number;
      constructor(status: number, message: string) {
        super(message);
        this.status = status;
      }
    }

    let appointment: any;
    for (let attempt = 1; attempt <= MAX_BOOKING_RETRIES; attempt++) {
      try {
        appointment = await prisma.$transaction(
          async (tx) => {
            // Lock session row in PostgreSQL to serialize concurrent token allocation
            if (typeof (tx as any).$executeRaw === 'function') {
              await (tx as any).$executeRaw`SELECT id FROM "doctor_sessions" WHERE id = ${sessionId} FOR UPDATE`;
            }

            const session = await tx.doctorSession.findUnique({
              where: { id: sessionId },
              include: {
                appointments: {
                  select: { tokenNumber: true, status: true },
                },
                _count: { select: { appointments: true } },
              },
            });

            if (!session) {
              throw new BookingValidationError(404, 'Session not found.');
            }

            if (session.doctorId !== doctorId) {
              throw new BookingValidationError(400, 'Session does not belong to the specified doctor.');
            }

            const sessionAppts = Array.isArray((session as any).appointments)
              ? ((session as any).appointments as Array<{ tokenNumber: number; status: string }>)
              : null;

            const activeCount = sessionAppts
              ? sessionAppts.filter((a) => !CANCELLED_OR_REJECTED.has(a.status)).length
              : ((session as any)._count?.appointments ?? 0);

            if (activeCount >= session.maxTokens) {
              throw new BookingValidationError(409, 'This session is fully booked (no tokens left).');
            }

            // Never reuse historical token numbers (including cancelled/rejected/completed)
            const maxExistingToken = sessionAppts
              ? sessionAppts.reduce((max, a) => Math.max(max, a.tokenNumber || 0), 0)
              : ((session as any)._count?.appointments ?? 0);
            const tokenNumber = maxExistingToken + 1;

            if (phoneChanged) {
              await tx.patient.update({
                where: { id: patientId },
                data: { phone: phoneCheck.normalized },
              });
            }

            const created = await tx.appointment.create({
              data: {
                patientId,
                doctorId,
                sessionId,
                tokenNumber,
                notes: notes ?? null,
                status: type === 'video' ? 'PENDING' : 'WAITING',
                type: type || 'in-person',
              },
              include: {
                patient: {
                  select: { id: true, name: true, phone: true },
                },
                doctor: {
                  select: { id: true, name: true, specialty: true, imageUrl: true },
                },
                session: true,
              },
            });

            await tx.notification.create({
              data: {
                patientId,
                title: 'Appointment Booked',
                body: `Your appointment with Dr. ${doctor.name} has been booked successfully.`,
                type: 'APPOINTMENT',
                isRead: false,
              },
            });

            return created;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        break;
      } catch (txErr: any) {
        if (txErr instanceof BookingValidationError) {
          res.status(txErr.status).json({ error: txErr.message });
          return;
        }
        const isRetryableConflict = txErr?.code === 'P2034' || txErr?.code === 'P2002';
        if (isRetryableConflict && attempt < MAX_BOOKING_RETRIES) {
          continue;
        }
        if (isRetryableConflict) {
          res.status(409).json({ error: 'Concurrent booking conflict. Please try again.' });
          return;
        }
        throw txErr;
      }
    }

    res.status(201).json({ success: true, data: appointment });
  } catch (error) {
    console.error('Create appointment error:', error);
    res.status(500).json({ error: 'Could not create appointment.' });
  }
});

// ─── GET /api/appointments ────────────────────────────────────────────────────
const INACTIVE_APPOINTMENT_STATUSES = ['COMPLETED', 'NO_SHOW', 'CANCELLED', 'REJECTED'];

router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const patientId = req.user!.id;
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    const where: any = { patientId };
    if (rawStatus.toLowerCase() === 'upcoming') {
      where.status = { notIn: INACTIVE_APPOINTMENT_STATUSES };
    } else if (rawStatus && rawStatus.toLowerCase() !== 'all') {
      where.status = rawStatus.toUpperCase();
    }

    const appointments = await prisma.appointment.findMany({
      where,
      include: {
        doctor: {
          select: {
            id: true,
            name: true,
            specialty: true,
            imageUrl: true,
            city: true,
          },
        },
        session: true,
        prescriptions: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const signedAppointments = appointments.map((appt) => ({
      ...appt,
      prescriptions: appt.prescriptions
        ? {
            ...appt.prescriptions,
            imageUrl: signLocalUploadPath(appt.prescriptions.imageUrl),
          }
        : appt.prescriptions,
    }));

    res.status(200).json({ success: true, data: signedAppointments });
  } catch (error) {
    console.error('Get appointments error:', error);
    res.status(500).json({ error: 'Could not fetch appointments.' });
  }
});

// ─── GET /api/appointments/:id ────────────────────────────────────────────────
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { id } = req.params;

    const appointment = await prisma.appointment.findFirst({
      where: { 
        id,
        OR: [
          { patientId: userId },
          { doctorId: userId }
        ]
      },
      include: {
        doctor: {
          select: {
            id: true,
            name: true,
            specialty: true,
            imageUrl: true,
            city: true,
            fee: true,
            clinicName: true,
            clinicAddress: true,
          },
        },
        session: true,
        prescriptions: true,
        ...(isChatEnabled()
          ? {
              messages: {
                orderBy: { createdAt: 'asc' },
              },
            }
          : {}),
      },
    });

    if (!appointment) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    const signedAppointment = {
      ...appointment,
      prescriptions: appointment.prescriptions
        ? {
            ...appointment.prescriptions,
            imageUrl: signLocalUploadPath(appointment.prescriptions.imageUrl),
          }
        : appointment.prescriptions,
    };

    res.status(200).json({ success: true, data: signedAppointment });
  } catch (error) {
    console.error('Get appointment error:', error);
    res.status(500).json({ error: 'Could not fetch appointment.' });
  }
});

// ─── PATCH /api/appointments/:id/status ──────────────────────────────────────
router.patch('/:id/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const patientId = req.user!.id;
    const { id } = req.params;
    const { status } = req.body;

    // Patients may only cancel their appointments
    const PATIENT_ALLOWED_STATUSES = ['CANCELLED'];

    if (!status || !PATIENT_ALLOWED_STATUSES.includes(status)) {
      res.status(400).json({
        error: `Patients may only set status to: ${PATIENT_ALLOWED_STATUSES.join(', ')}.`,
      });
      return;
    }

    const appointment = await prisma.appointment.findFirst({
      where: { id, patientId },
    });

    if (!appointment) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    if (appointment.status === 'CANCELLED' || appointment.status === 'COMPLETED') {
      res.status(409).json({ error: `Cannot change status of a ${appointment.status} appointment.` });
      return;
    }

    const updated = await prisma.appointment.update({
      where: { id },
      data: { status },
      include: {
        doctor: { select: { id: true, name: true, specialty: true } },
        session: true,
      },
    });

    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    console.error('Update appointment status error:', error);
    res.status(500).json({ error: 'Could not update appointment status.' });
  }
});

// ─── DELETE /api/appointments/:id ─────────────────────────────────────────────
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const patientId = req.user!.id;
    const { id } = req.params;

    const appointment = await prisma.appointment.findFirst({
      where: { id, patientId },
      include: { session: true },
    });

    if (!appointment) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    if (appointment.status === 'COMPLETED') {
      res.status(409).json({ error: 'Cannot cancel a completed appointment.' });
      return;
    }

    // Atomic: cancel appointment
    await prisma.$transaction([
      prisma.appointment.update({
        where: { id },
        data: { status: 'CANCELLED' },
      }),
    ]);

    res.status(200).json({ success: true, message: 'Appointment cancelled successfully.' });
  } catch (error) {
    console.error('Delete appointment error:', error);
    res.status(500).json({ error: 'Could not cancel appointment.' });
  }
});

export default router;
