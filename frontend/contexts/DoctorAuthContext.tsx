'use client';

import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';

interface Doctor {
  id: string;
  name: string;
  email: string;
  phone: string;
  registrationNumber: string;
  specialty: string;
  verificationStatus: string;
  membershipStatus: string;
  imageUrl?: string;
  [key: string]: any;
}

interface DoctorAuthContextType {
  doctor: Doctor | null;
  loading: boolean;
  login: (token: string, doctorData: Doctor) => void;
  logout: () => void;
  updateDoctorInfo: (data: Partial<Doctor>) => void;
}

const DoctorAuthContext = createContext<DoctorAuthContextType | undefined>(undefined);

export const DoctorAuthProvider = ({ children }: { children: ReactNode }) => {
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();
  const presenceSocketRef = useRef<Socket | null>(null);
  const presenceSessionIdRef = useRef<string | null>(null);

  const getPresenceSessionId = () => {
    if (presenceSessionIdRef.current) return presenceSessionIdRef.current;
    if (typeof window !== 'undefined') {
      const existing = window.sessionStorage.getItem('doctorPresenceSessionId');
      if (existing) {
        presenceSessionIdRef.current = existing;
        return existing;
      }
      const generated =
        typeof window.crypto?.randomUUID === 'function'
          ? window.crypto.randomUUID()
          : `doc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem('doctorPresenceSessionId', generated);
      presenceSessionIdRef.current = generated;
      return generated;
    }
    return `doc_${Date.now()}`;
  };

  useEffect(() => {
    if (loading || !doctor) {
      if (presenceSocketRef.current) {
        presenceSocketRef.current.disconnect();
        presenceSocketRef.current = null;
      }
      return;
    }

    const token = typeof window !== 'undefined' ? localStorage.getItem('doctorToken') : null;
    if (!token) return;

    const baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '');
    const socketUrl = (process.env.NEXT_PUBLIC_SOCKET_URL || process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '');
    const sessionId = getPresenceSessionId();

    const sock = io(socketUrl, {
      auth: { token, sessionId },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    presenceSocketRef.current = sock;

    const sendHttpHeartbeat = () => {
      axios.post(
        `${baseUrl}/api/doctor/auth/presence/heartbeat`,
        { sessionId },
        { headers: { Authorization: `Bearer ${token}` } },
      ).catch(() => {});
    };

    sendHttpHeartbeat();

    const heartbeatTimer = setInterval(() => {
      if (sock.connected) {
        sock.emit('doctor-heartbeat');
      } else {
        sendHttpHeartbeat();
      }
    }, 15_000);

    return () => {
      clearInterval(heartbeatTimer);
      sock.disconnect();
      if (presenceSocketRef.current === sock) {
        presenceSocketRef.current = null;
      }
    };
  }, [doctor?.id, loading]);

  useEffect(() => {
    const initAuth = async () => {
      const token = localStorage.getItem('doctorToken');
      if (token) {
        try {
          const baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '');
          const res = await axios.get(`${baseUrl}/api/doctor/auth/me`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          setDoctor(res.data.doctor);
        } catch (error) {
          console.error('Doctor auth failed:', error);
          localStorage.removeItem('doctorToken');
        }
      }
      setLoading(false);
    };

    initAuth();
  }, []);

  useEffect(() => {
    if (!loading) {
      if (!doctor && pathname.startsWith('/doctor') && !pathname.includes('/doctor/login') && !pathname.includes('/doctor/register')) {
        router.push('/doctor/login');
      }
      if (doctor && (pathname === '/doctor/login' || pathname === '/doctor/register')) {
        router.push('/doctor');
      }
    }
  }, [doctor, loading, pathname, router]);

  const login = (token: string, doctorData: Doctor) => {
    localStorage.setItem('doctorToken', token);
    setDoctor(doctorData);
    router.push('/doctor');
  };

  const logout = () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('doctorToken') : null;
    const sessionId = presenceSessionIdRef.current || (typeof window !== 'undefined' ? window.sessionStorage.getItem('doctorPresenceSessionId') : null);
    if (token && sessionId) {
      const baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '');
      axios.post(
        `${baseUrl}/api/doctor/auth/presence/logout`,
        { sessionId },
        { headers: { Authorization: `Bearer ${token}` } },
      ).catch(() => {});
    }
    if (presenceSocketRef.current) {
      presenceSocketRef.current.disconnect();
      presenceSocketRef.current = null;
    }
    localStorage.removeItem('doctorToken');
    setDoctor(null);
    router.push('/doctor/login');
  };

  const updateDoctorInfo = (data: Partial<Doctor>) => {
    setDoctor(prev => prev ? { ...prev, ...data } : null);
  };

  return (
    <DoctorAuthContext.Provider value={{ doctor, loading, login, logout, updateDoctorInfo }}>
      {children}
    </DoctorAuthContext.Provider>
  );
};

export const useDoctorAuth = () => {
  const context = useContext(DoctorAuthContext);
  if (context === undefined) {
    throw new Error('useDoctorAuth must be used within a DoctorAuthProvider');
  }
  return context;
};
