import prisma from '../lib/prisma';

export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;
export const DEFAULT_SWEEP_INTERVAL_MS = 15_000;

interface PresenceEntry {
  lastSeenAt: number;
  kind: 'socket' | 'http';
}

class DoctorPresenceService {
  private sessionsByDoctor = new Map<string, Map<string, PresenceEntry>>();
  private heartbeatTimeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS;
  private sweepTimer: NodeJS.Timeout | null = null;

  setHeartbeatTimeoutMs(ms: number): void {
    this.heartbeatTimeoutMs = ms;
  }

  getHeartbeatTimeoutMs(): number {
    return this.heartbeatTimeoutMs;
  }

  private pruneDoctor(doctorId: string, now: number): boolean {
    const sessions = this.sessionsByDoctor.get(doctorId);
    if (!sessions || sessions.size === 0) return false;
    const hadSessions = sessions.size > 0;
    for (const [sid, entry] of sessions.entries()) {
      if (now - entry.lastSeenAt > this.heartbeatTimeoutMs) {
        sessions.delete(sid);
      }
    }
    if (sessions.size === 0) {
      this.sessionsByDoctor.delete(doctorId);
      return hadSessions;
    }
    return false;
  }

  markOnline(
    doctorId: string,
    sessionId: string,
    kind: 'socket' | 'http' = 'socket',
    now = Date.now(),
  ): { isOnline: boolean; changed: boolean; activeSessions: number } {
    this.pruneDoctor(doctorId, now);
    let sessions = this.sessionsByDoctor.get(doctorId);
    const wasOnline = Boolean(sessions && sessions.size > 0);
    if (!sessions) {
      sessions = new Map<string, PresenceEntry>();
      this.sessionsByDoctor.set(doctorId, sessions);
    }
    sessions.set(sessionId, { lastSeenAt: now, kind });
    return {
      isOnline: true,
      changed: !wasOnline,
      activeSessions: sessions.size,
    };
  }

  heartbeat(
    doctorId: string,
    sessionId: string,
    kind: 'socket' | 'http' = 'socket',
    now = Date.now(),
  ): { isOnline: boolean; changed: boolean; activeSessions: number } {
    return this.markOnline(doctorId, sessionId, kind, now);
  }

  markOffline(
    doctorId: string,
    sessionId: string,
    now = Date.now(),
  ): { isOnline: boolean; changed: boolean; activeSessions: number } {
    const sessions = this.sessionsByDoctor.get(doctorId);
    if (!sessions) {
      return { isOnline: false, changed: false, activeSessions: 0 };
    }
    const wasOnline = sessions.size > 0;
    sessions.delete(sessionId);
    this.pruneDoctor(doctorId, now);
    const remaining = this.sessionsByDoctor.get(doctorId)?.size ?? 0;
    if (remaining === 0) {
      this.sessionsByDoctor.delete(doctorId);
    }
    return {
      isOnline: remaining > 0,
      changed: wasOnline && remaining === 0,
      activeSessions: remaining,
    };
  }

  isDoctorOnline(doctorId: string, now = Date.now()): boolean {
    this.pruneDoctor(doctorId, now);
    const sessions = this.sessionsByDoctor.get(doctorId);
    return Boolean(sessions && sessions.size > 0);
  }

  getActiveSessionCount(doctorId: string, now = Date.now()): number {
    this.pruneDoctor(doctorId, now);
    return this.sessionsByDoctor.get(doctorId)?.size ?? 0;
  }

  pruneExpired(now = Date.now()): string[] {
    const transitionedOffline: string[] = [];
    for (const doctorId of Array.from(this.sessionsByDoctor.keys())) {
      if (this.pruneDoctor(doctorId, now)) {
        transitionedOffline.push(doctorId);
      }
    }
    return transitionedOffline;
  }

  startSweeper(
    onDoctorOffline: (doctorId: string) => void | Promise<void>,
    intervalMs = DEFAULT_SWEEP_INTERVAL_MS,
  ): void {
    this.stopSweeper();
    this.sweepTimer = setInterval(() => {
      const expiredDoctors = this.pruneExpired();
      for (const doctorId of expiredDoctors) {
        Promise.resolve(onDoctorOffline(doctorId)).catch(() => {});
      }
    }, intervalMs);
    if (typeof this.sweepTimer.unref === 'function') {
      this.sweepTimer.unref();
    }
  }

  stopSweeper(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  resetForTests(): void {
    this.stopSweeper();
    this.sessionsByDoctor.clear();
    this.heartbeatTimeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS;
  }
}

export const doctorPresence = new DoctorPresenceService();

export async function syncDoctorOnlineDb(doctorId: string, isOnline: boolean): Promise<void> {
  try {
    await prisma.doctor.update({
      where: { id: doctorId },
      data: { isOnline },
    });
  } catch {
    // Non-fatal: runtime presence map remains authoritative
  }
}
