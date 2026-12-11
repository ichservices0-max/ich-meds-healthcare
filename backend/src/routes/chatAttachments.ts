import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma';
import { isChatEnabled } from '../config/features';

interface JwtPayload {
  id: string;
  role?: string;
}

const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]+$/;

const authenticateChatAttachmentUser = async (
  req: Request,
  res: Response,
): Promise<{ id: string; role: 'patient' | 'doctor' | 'admin' } | null> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided. Authorization denied.' });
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
 * Creates a terminal router for /uploads/chats that:
 * - Always rejects requests when ENABLE_CHAT !== 'true'
 * - Never uses express.static or falls through to /uploads
 * - Requires authentication, appointment participation/ownership (or admin), and safe filename validation
 */
export const createChatAttachmentsRouter = (
  uploadsBasePath: string = path.resolve(__dirname, '../../uploads'),
): Router => {
  const router = Router();
  const chatsDir = path.resolve(uploadsBasePath, 'chats');

  router.use(async (req: Request, res: Response): Promise<void> => {
    try {
      if (!isChatEnabled()) {
        res.status(403).json({ error: 'Doctor-patient chat is temporarily disabled.' });
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }

      const user = await authenticateChatAttachmentUser(req, res);
      if (!user) return;

      const rawPath = req.path || '';
      const filename = rawPath.startsWith('/') ? rawPath.slice(1) : rawPath;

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
        res.status(400).json({ error: 'Invalid attachment filename.' });
        return;
      }

      const resolvedPath = path.resolve(chatsDir, filename);
      if (!resolvedPath.startsWith(chatsDir + path.sep)) {
        res.status(400).json({ error: 'Invalid attachment filename.' });
        return;
      }

      const canonicalFileUrl = `/uploads/chats/${filename}`;
      const message = await prisma.message.findFirst({
        where: { fileUrl: canonicalFileUrl },
        select: {
          id: true,
          appointment: {
            select: {
              id: true,
              patientId: true,
              doctorId: true,
            },
          },
        },
      });

      if (!message || !message.appointment) {
        res.status(404).json({ error: 'Chat attachment not found.' });
        return;
      }

      if (user.role === 'patient' && message.appointment.patientId !== user.id) {
        res.status(403).json({ error: 'Forbidden: Access denied.' });
        return;
      }

      if (user.role === 'doctor' && message.appointment.doctorId !== user.id) {
        res.status(403).json({ error: 'Forbidden: Access denied.' });
        return;
      }

      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(resolvedPath);
      } catch {
        res.status(404).json({ error: 'Chat attachment not found.' });
        return;
      }

      if (!stat.isFile()) {
        res.status(404).json({ error: 'Chat attachment not found.' });
        return;
      }

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.sendFile(resolvedPath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ error: 'Chat attachment not found.' });
        }
      });
    } catch (error) {
      console.error('Chat attachment access error:', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Could not retrieve chat attachment.' });
      }
    }
  });

  return router;
};

export default createChatAttachmentsRouter;
