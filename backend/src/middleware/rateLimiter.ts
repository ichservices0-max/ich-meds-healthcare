import { Request, Response, NextFunction } from 'express';

function createMemoryLimiter(maxRequests: number, windowMs: number, message: string) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (entry.count >= maxRequests) {
      res.status(429).json({ error: message });
      return;
    }

    entry.count += 1;
    next();
  };
}

export const authIpLimiter = createMemoryLimiter(30, 15 * 60 * 1000, 'Too many authentication attempts. Please try again later.');
export const authAccountLimiter = createMemoryLimiter(20, 15 * 60 * 1000, 'Too many login/registration attempts. Please try again later.');
export const publicLimiter = createMemoryLimiter(120, 60 * 1000, 'Too many requests. Please slow down.');
export const apiLimiter = createMemoryLimiter(200, 60 * 1000, 'Too many API requests. Please slow down.');
