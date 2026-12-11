import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma';
import { isMedicalReportsEnabled } from '../config/features';
import { verifyLocalUploadSignature } from '../services/secureDocuments';

interface JwtPayload {
  id: string;
  role?: string;
}

const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]+$/;

const authenticateDocumentUser = async (
  req: Request,
  res: Response,
): Promise<{ id: string; role: 'patient' | 'doctor' | 'admin' } | null> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required to access medical documents.' });
    return null;
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    res.status(401).json({ error: 'Malformed authorization header.' });
    return null;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('JWT_SECRET is not defined in environment variables');
    res.status(500).json({ error: 'Server configuration error.' });
    return null;
  }

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, secret) as JwtPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired. Please log in again.' });
      return null;
    }
    res.status(401).json({ error: 'Invalid token. Authorization denied.' });
    return null;
  }

  const role = decoded.role || 'patient';

  if (role === 'patient') {
    const patient = await prisma.patient.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        registrationPaymentStatus: true,
        isBlocked: true,
        deletedAt: true,
      },
    });
    if (!patient || patient.deletedAt) {
      res.status(401).json({ error: 'Patient account not found.' });
      return null;
    }
    if (patient.isBlocked) {
      res.status(403).json({ error: 'Your account has been blocked by an administrator.' });
      return null;
    }
    if (patient.registrationPaymentStatus !== 'PAID') {
      res.status(403).json({ error: 'Registration payment required.' });
      return null;
    }
    return { id: patient.id, role: 'patient' };
  }

  if (role === 'doctor') {
    const doctor = await prisma.doctor.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        isBlocked: true,
        deletedAt: true,
      },
    });
    if (!doctor || doctor.deletedAt) {
      res.status(401).json({ error: 'Doctor account not found.' });
      return null;
    }
    if (doctor.isBlocked) {
      res.status(403).json({ error: 'Your account has been blocked by an administrator.' });
      return null;
    }
    return { id: doctor.id, role: 'doctor' };
  }

  if (role === 'admin') {
    const admin = await prisma.admin.findUnique({
      where: { id: decoded.id },
      select: { id: true },
    });
    if (!admin) {
      res.status(401).json({ error: 'Admin account not found.' });
      return null;
    }
    return { id: admin.id, role: 'admin' };
  }

  res.status(403).json({ error: 'Forbidden: Unauthorized role.' });
  return null;
};

/**
 * Replaces public express.static('/uploads') with an authenticated, ownership-verified
 * and short-lived-signed-URL document handler.
 */
export const createSecureUploadsRouter = (
  uploadsBasePath: string = path.resolve(__dirname, '../../uploads'),
): Router => {
  const router = Router();
  const resolvedBase = path.resolve(uploadsBasePath);

  router.use(async (req: Request, res: Response): Promise<void> => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }

      const rawPath = req.path || '';
      const isProfileRoute = rawPath.startsWith('/profiles/');
      const filename = isProfileRoute
        ? rawPath.slice('/profiles/'.length)
        : rawPath.startsWith('/')
        ? rawPath.slice(1)
        : rawPath;

      if (
        !filename ||
        filename.includes('/') ||
        filename.includes('\\') ||
        filename.includes('..') ||
        filename.includes('%') ||
        filename.includes('\0') ||
        path.basename(filename) !== filename ||
        !SAFE_FILENAME_REGEX.test(filename)
      ) {
        res.status(400).json({ error: 'Invalid document filename.' });
        return;
      }

      const targetBase = isProfileRoute
        ? path.resolve(resolvedBase, 'profiles')
        : resolvedBase;
      const resolvedPath = path.resolve(targetBase, filename);
      if (!resolvedPath.startsWith(targetBase + path.sep)) {
        res.status(400).json({ error: 'Invalid document filename.' });
        return;
      }

      const canonicalUrl = isProfileRoute
        ? `/uploads/profiles/${filename}`
        : `/uploads/${filename}`;

      if (isProfileRoute) {
        const doctor = await prisma.doctor.findFirst({
          where: { imageUrl: canonicalUrl, deletedAt: null },
          select: { id: true, verificationStatus: true, isBlocked: true },
        });
        if (!doctor) {
          res.status(404).json({ error: 'Document not found.' });
          return;
        }

        const hasSignedQuery =
          req.query.expires !== undefined || req.query.sig !== undefined;

        if (hasSignedQuery) {
          const sigCheck = verifyLocalUploadSignature(
            canonicalUrl,
            req.query.expires,
            req.query.sig,
          );
          if (sigCheck.expired) {
            res.status(403).json({ error: 'Signed document URL has expired.' });
            return;
          }
          if (!sigCheck.valid) {
            res.status(403).json({ error: 'Invalid signed document URL.' });
            return;
          }
        } else {
          const user = await authenticateDocumentUser(req, res);
          if (!user) return;

          const isPubliclyApprovedDoctor =
            !doctor.isBlocked &&
            (doctor.verificationStatus === 'APPROVED' ||
              doctor.verificationStatus === 'VERIFIED');
          const isOwnerOrAdmin =
            user.role === 'admin' ||
            (user.role === 'doctor' && user.id === doctor.id);

          if (!isPubliclyApprovedDoctor && !isOwnerOrAdmin) {
            res.status(403).json({ error: 'Forbidden: Access denied.' });
            return;
          }
        }
      } else {
        // Look up document ownership in MedicalRecord or Prescription
        const medicalRecord = await prisma.medicalRecord.findFirst({
          where: { fileUrl: canonicalUrl },
          select: { id: true, patientId: true },
        });

        if (medicalRecord && !isMedicalReportsEnabled()) {
          res.status(403).json({ error: 'Medical reports access is temporarily disabled.' });
          return;
        }

        const prescription = !medicalRecord
          ? await prisma.prescription.findFirst({
              where: { imageUrl: canonicalUrl },
              select: { id: true, patientId: true, doctorId: true },
            })
          : null;

        if (!medicalRecord && !prescription) {
          res.status(404).json({ error: 'Document not found.' });
          return;
        }

        const hasSignedQuery =
          req.query.expires !== undefined || req.query.sig !== undefined;

        if (hasSignedQuery) {
          const sigCheck = verifyLocalUploadSignature(
            canonicalUrl,
            req.query.expires,
            req.query.sig,
          );
          if (sigCheck.expired) {
            res.status(403).json({ error: 'Signed document URL has expired.' });
            return;
          }
          if (!sigCheck.valid) {
            res.status(403).json({ error: 'Invalid signed document URL.' });
            return;
          }
        } else {
          const user = await authenticateDocumentUser(req, res);
          if (!user) return;

          if (medicalRecord) {
            if (user.role === 'patient' && medicalRecord.patientId !== user.id) {
              res.status(403).json({ error: 'Forbidden: Access denied.' });
              return;
            }
            if (user.role === 'doctor') {
              const hasAppointment = await prisma.appointment.findFirst({
                where: { doctorId: user.id, patientId: medicalRecord.patientId },
                select: { id: true },
              });
              if (!hasAppointment) {
                res.status(403).json({ error: 'Forbidden: Access denied.' });
                return;
              }
            }
          } else if (prescription) {
            if (user.role === 'patient' && prescription.patientId !== user.id) {
              res.status(403).json({ error: 'Forbidden: Access denied.' });
              return;
            }
            if (user.role === 'doctor' && prescription.doctorId !== user.id) {
              res.status(403).json({ error: 'Forbidden: Access denied.' });
              return;
            }
          }
        }
      }

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolvedPath);
      } catch {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      if (!stat.isFile()) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.sendFile(resolvedPath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ error: 'Document not found.' });
        }
      });
    } catch (error) {
      console.error('Secure document access error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Could not retrieve document.' });
      }
    }
  });

  return router;
};

export default createSecureUploadsRouter;
