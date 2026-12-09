import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../lib/prisma';

// ─── TypeScript Augmentation ─────────────────────────────────────────────────
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role?: string };
    }
  }
}

// ─── JWT Payload shape ────────────────────────────────────────────────────────
interface JwtPayload {
  id: string;
  role?: string;
  iat?: number;
  exp?: number;
}

const getJwtSecret = (): string | null => process.env.JWT_SECRET || null;

// ─── Middleware ───────────────────────────────────────────────────────────────
export const protectPatient = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'No token provided. Authorization denied.' });
      return;
    }

    const token = authHeader.split(' ')[1];

    if (!token) {
      res.status(401).json({ error: 'Malformed authorization header.' });
      return;
    }

    const secret = getJwtSecret();
    if (!secret) {
      console.error('JWT_SECRET is not defined in environment variables');
      res.status(500).json({ error: 'Server configuration error.' });
      return;
    }

    const decoded = jwt.verify(token, secret) as JwtPayload;

    if (decoded.role && decoded.role !== 'patient') {
      res.status(403).json({ error: 'Forbidden: Patient access required.' });
      return;
    }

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
      res.status(401).json({
        error: 'Patient account not found.',
        ...(patient?.deletedAt ? { code: 'ACCOUNT_DELETED' } : {}),
      });
      return;
    }

    if (patient.isBlocked) {
      res.status(403).json({
        error: 'Your account has been blocked by an administrator.',
        code: 'ACCOUNT_BLOCKED',
      });
      return;
    }

    if (patient.registrationPaymentStatus !== 'PAID') {
      res.status(403).json({
        error: 'Registration payment required before accessing patient features.',
        code: 'REGISTRATION_PAYMENT_REQUIRED',
      });
      return;
    }

    req.user = { id: decoded.id, role: 'patient' };
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired. Please log in again.' });
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token. Authorization denied.' });
      return;
    }
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};

export const protectPendingPatient = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'No token provided. Authorization denied.' });
      return;
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      res.status(401).json({ error: 'Malformed authorization header.' });
      return;
    }

    const secret = getJwtSecret();
    if (!secret) {
      res.status(500).json({ error: 'Server configuration error.' });
      return;
    }

    const decoded = jwt.verify(token, secret) as JwtPayload;
    if (decoded.role && decoded.role !== 'patient' && decoded.role !== 'registration') {
      res.status(403).json({ error: 'Forbidden: Patient registration access required.' });
      return;
    }

    const patient = await prisma.patient.findUnique({
      where: { id: decoded.id },
      select: { id: true, isBlocked: true, deletedAt: true },
    });

    if (!patient || patient.deletedAt) {
      res.status(401).json({
        error: 'Patient account not found.',
        ...(patient?.deletedAt ? { code: 'ACCOUNT_DELETED' } : {}),
      });
      return;
    }

    if (patient.isBlocked) {
      res.status(403).json({
        error: 'Your account has been blocked by an administrator.',
        code: 'ACCOUNT_BLOCKED',
      });
      return;
    }

    req.user = { id: decoded.id, role: decoded.role || 'patient' };
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({
        error: 'Session expired. Please try again.',
        code: 'SESSION_EXPIRED',
      });
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({
        error: 'Invalid token. Authorization denied.',
        code: 'INVALID_TOKEN',
      });
      return;
    }
    console.error('Pending patient auth error:', error);
    res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};

export const authenticateUser = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'No token provided. Authorization denied.' });
      return;
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      res.status(401).json({ error: 'Malformed authorization header.' });
      return;
    }

    const secret = getJwtSecret();
    if (!secret) {
      res.status(500).json({ error: 'Server configuration error.' });
      return;
    }

    const decoded = jwt.verify(token, secret) as JwtPayload;
    if (decoded.role === 'registration') {
      res.status(403).json({ error: 'Registration payment required.' });
      return;
    }

    req.user = { id: decoded.id, role: decoded.role || 'patient' };
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired. Please log in again.' });
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token. Authorization denied.' });
      return;
    }
    console.error('User auth middleware error:', error);
    res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};

export const authenticateDoctor = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'No token provided. Authorization denied.' });
      return;
    }

    const token = authHeader.split(' ')[1];

    if (!token) {
      res.status(401).json({ error: 'Malformed authorization header.' });
      return;
    }

    const secret = getJwtSecret();
    if (!secret) {
      console.error('JWT_SECRET is not defined in environment variables');
      res.status(500).json({ error: 'Server configuration error.' });
      return;
    }

    const decoded = jwt.verify(token, secret) as JwtPayload;

    if (decoded.role !== 'doctor') {
      res.status(403).json({ error: 'Forbidden: Doctor access required' });
      return;
    }

    const doctor = await prisma.doctor.findUnique({
      where: { id: decoded.id },
      select: { id: true, isBlocked: true, deletedAt: true },
    });

    if (!doctor || doctor.deletedAt) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }

    if (doctor.isBlocked) {
      res.status(403).json({ error: 'Your doctor account has been blocked by an administrator. Please contact support.' });
      return;
    }

    req.user = { id: decoded.id, role: 'doctor' };
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired. Please log in again.' });
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token. Authorization denied.' });
      return;
    }
    console.error('Doctor Auth middleware error:', error);
    res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};

export const authenticateAdmin = (
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'No token provided. Authorization denied.' });
      return;
    }

    const token = authHeader.split(' ')[1];

    if (!token) {
      res.status(401).json({ error: 'Malformed authorization header.' });
      return;
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error('JWT_SECRET is not defined in environment variables');
      res.status(500).json({ error: 'Server configuration error.' });
      return;
    }

    const decoded = jwt.verify(token, secret) as JwtPayload;

    if (decoded.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Admin access required' });
      return;
    }

    req.user = { id: decoded.id };
    next();
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired. Please log in again.' });
      return;
    }
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token. Authorization denied.' });
      return;
    }
    console.error('Auth middleware error:', error);
    res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};
