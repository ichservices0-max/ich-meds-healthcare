import { Router, Request, Response } from 'express';
import prisma from '../lib/prisma';
import { authenticateUser } from '../middleware/auth';

const router = Router();

router.use(authenticateUser);

// ─── POST /api/precheck/:appointmentId ──────────────────────────────────────────
// Patients use this to submit their pre-check form
router.post('/:appointmentId', async (req: Request, res: Response): Promise<void> => {
  try {
    const { appointmentId } = req.params;
    const { symptoms, vitalSigns, medicalHistory } = req.body;
    const userId = req.user!.id;

    if (!appointmentId || appointmentId === 'undefined') {
      res.status(400).json({ error: 'Invalid appointment ID.' });
      return;
    }

    // Verify appointment exists and belongs to the authenticated patient
    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
    });

    if (!appointment) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    if (appointment.patientId !== userId && appointment.doctorId !== userId) {
      res.status(403).json({ error: 'You are not authorized to update this pre-check.' });
      return;
    }

    // Upsert the pre-check record
    const preCheck = await prisma.preCheck.upsert({
      where: { appointmentId },
      update: { symptoms, vitalSigns, medicalHistory },
      create: {
        appointmentId,
        symptoms,
        vitalSigns,
        medicalHistory,
      },
    });

    res.status(200).json({ success: true, preCheck });
  } catch (error) {
    console.error('Submit pre-check error:', error);
    res.status(500).json({ error: 'Failed to submit pre-check form.' });
  }
});

// ─── GET /api/precheck/:appointmentId ───────────────────────────────────────────
// Both Patients and Doctors of the appointment can view the pre-check info
router.get('/:appointmentId', async (req: Request, res: Response): Promise<void> => {
  try {
    const { appointmentId } = req.params;
    const userId = req.user!.id;

    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: { patientId: true, doctorId: true },
    });

    if (!appointment) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    if (appointment.patientId !== userId && appointment.doctorId !== userId) {
      res.status(403).json({ error: 'You are not authorized to view this pre-check.' });
      return;
    }

    const preCheck = await prisma.preCheck.findUnique({
      where: { appointmentId },
    });

    if (!preCheck) {
      res.status(404).json({ error: 'Pre-check not found.' });
      return;
    }

    res.status(200).json({ preCheck });
  } catch (error) {
    console.error('Get pre-check error:', error);
    res.status(500).json({ error: 'Failed to fetch pre-check data.' });
  }
});

export default router;
