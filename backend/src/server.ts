import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';

import { setupSocket } from './socket';
import { publicLimiter, apiLimiter } from './middleware/rateLimiter';

import authRoutes from './routes/auth';
import doctorRoutes from './routes/doctors';
import appointmentRoutes from './routes/appointments';
import recordRoutes from './routes/records';
import notificationRoutes from './routes/notifications';
import messageRoutes from './routes/messages';

import doctorAuthRoutes from './routes/doctorAuth';
import doctorProfileRoutes from './routes/doctorProfile';
import doctorAppointmentsRoutes from './routes/doctorAppointments';
import doctorReviewsRoutes from './routes/doctorReviews';
import doctorPatientsRoutes from './routes/doctorPatients';
import doctorMessagesRoutes from './routes/doctorMessages';
import precheckRoutes from './routes/precheck';
import adminRoutes from './routes/admin';
import paymentRoutes from './routes/payment';
import registrationPaymentRoutes from './routes/registrationPayment';
import prisma from './lib/prisma';
import { isMedicalReportsEnabled } from './config/features';

// â”€â”€â”€ Express App â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const app = express();
import helmet from 'helmet';

// â”€â”€â”€ Security Headers (Helmet) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }, // Allow cross-origin resources for WebRTC/APIs
  contentSecurityPolicy: false, // CSP disabled to not interfere with Firebase Auth / Agora WebRTC if not configured perfectly
}));

// ─── CORS ─────────────────────────────────────────────────────────────────────
const allowedOrigins = (process.env.FRONTEND_URL ?? 'http://localhost:3000,https://frontend-kappa-liard-40.vercel.app')
  .split(',')
  .map((o) => o.trim());

const payuCallbackPaths = new Set([
  '/r/s',
  '/r/f',
  '/r/success',
  '/r/failure',
  '/registration-payment/s',
  '/registration-payment/f',
  '/registration-payment/success',
  '/registration-payment/failure',
  '/api/registration-payment/s',
  '/api/registration-payment/f',
  '/api/registration-payment/success',
  '/api/registration-payment/failure',
  '/payment/success',
  '/payment/failure',
  '/api/payment/success',
  '/api/payment/failure',
]);

const payuCallbackOrigins = new Set([
  'https://secure.payu.in',
  'https://test.payu.in',
  'null',
]);

export const corsOptionsDelegate: cors.CorsOptionsDelegate<express.Request> = (req, callback) => {
  const origin = req.headers.origin;
  const requestPath = (req.path || req.url.split('?')[0] || '').replace(/\/+$/, '') || '/';
  const isPayUCallback = req.method === 'POST' && payuCallbackPaths.has(requestPath);

  if (isPayUCallback && (!origin || payuCallbackOrigins.has(origin))) {
    callback(null, { origin: true, credentials: false });
    return;
  }

  const baseOptions: cors.CorsOptions = {
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };

  // Allow requests with no origin (e.g. mobile, curl, server-to-server)
  if (!origin) {
    callback(null, { ...baseOptions, origin: true });
    return;
  }

  if (
    allowedOrigins.includes(origin) ||
    origin.endsWith('.vercel.app') ||
    origin.endsWith('ichmeds.in') ||
    origin.includes('localhost')
  ) {
    callback(null, { ...baseOptions, origin: true });
  } else {
    callback(new Error(`CORS policy: Origin ${origin} not allowed`));
  }
};

app.use(cors(corsOptionsDelegate));

// â”€â”€â”€ Body Parsers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ─── Static Files ─────────────────────────────────────────────────────────────
const uploadsPath = path.resolve(__dirname, '../uploads');
// Preserve chat attachments while blocking public access to medical reports when disabled
app.use('/uploads/chats', express.static(path.join(uploadsPath, 'chats')));
app.use('/uploads', (req, res, next) => {
  if (!isMedicalReportsEnabled()) {
    return res.status(403).json({ error: 'Medical reports access is temporarily disabled.' });
  }
  return express.static(uploadsPath)(req, res, next);
});

// â”€â”€â”€ Health & Debug Check â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.get(['/health', '/api/health'], (_req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV ?? 'development',
  });
});

app.get(['/debug', '/api/debug'], async (_req, res) => {
  try {
    const patientCount = await prisma.patient.count();
    const doctorCount = await prisma.doctor.count();
    res.status(200).json({
      status: 'ok',
      database: 'connected',
      patientCount,
      doctorCount,
      environment: process.env.NODE_ENV ?? 'development',
    });
  } catch (err: any) {
    res.status(500).json({
      status: 'error',
      database: 'failed',
      message: err.message,
    });
  }
});

// â”€â”€â”€ Trust Proxy (Vercel / Reverse Proxy support) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.set('trust proxy', 1);

// â”€â”€â”€ API Routes (Mounted on both /api/* and /* for full Vercel compatibility) â”€â”€
const mount = (routePath: string, ...handlers: any[]) => {
  app.use(`/api${routePath}`, ...handlers);
  app.use(routePath, ...handlers);
};

mount('/auth', authRoutes);
mount('/doctors', doctorRoutes);
mount('/appointments', appointmentRoutes);
mount('/records', recordRoutes);
mount('/notifications', notificationRoutes);
mount('/messages', messageRoutes);

// Doctor specific routes
mount('/doctor/auth', doctorAuthRoutes);
mount('/doctor/profile', doctorProfileRoutes);
mount('/doctor/appointments', doctorAppointmentsRoutes);
mount('/doctor/reviews', doctorReviewsRoutes);
mount('/doctor/patients', doctorPatientsRoutes);
mount('/doctor/messages', doctorMessagesRoutes);

// Admin routes
mount('/admin', adminRoutes);

// Precheck routes
mount('/precheck', precheckRoutes);

// Payment routes
mount('/payment', paymentRoutes);
mount('/registration-payment', registrationPaymentRoutes);
app.use('/r', registrationPaymentRoutes);

// â”€â”€â”€ 404 Handler â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// â”€â”€â”€ Global Error Handler â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error('[Global Error Handler]', err.message, err.stack);
    res.status(500).json({ error: err.message ?? 'Internal server error.' });
  },
);

// â”€â”€â”€ HTTP Server + Socket.io (Standalone mode only) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
if (!process.env.VERCEL) {
  const httpServer = http.createServer(app);
  setupSocket(httpServer);

  const PORT = parseInt(process.env.PORT ?? '5000', 10);
  httpServer.listen(PORT, () => {
    console.log(`[Server] Healthcare backend running on http://localhost:${PORT}`);
    console.log(`[Server] Environment: ${process.env.NODE_ENV ?? 'development'}`);
    console.log(`[Server] CORS allowed origins: ${allowedOrigins.join(', ')}`);
  });
}

export default app;

