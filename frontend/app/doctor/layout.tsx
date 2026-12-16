'use client';

import { useState, useEffect } from 'react';
import { DoctorAuthProvider, useDoctorAuth } from '@/contexts/DoctorAuthContext';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Toaster } from 'react-hot-toast';
import {
  LayoutDashboard,
  Radio,
  CalendarCheck,
  Calendar,
  Star,
  Bell,
  User,
  LifeBuoy,
  Menu,
  X,
} from 'lucide-react';

const DOCTOR_NAV_LINKS = [
  { name: 'Overview', path: '/doctor', icon: LayoutDashboard },
  { name: 'Live Queue', path: '/doctor/queue', icon: Radio },
  { name: 'Appointments', path: '/doctor/appointments', icon: CalendarCheck },
  { name: 'Calendar', path: '/doctor/calendar', icon: Calendar },
  { name: 'Reviews', path: '/doctor/reviews', icon: Star },
  { name: 'Notifications', path: '/doctor/notifications', icon: Bell },
  { name: 'Profile', path: '/doctor/profile', icon: User },
  { name: 'Support', path: '/doctor/support', icon: LifeBuoy },
];

function DoctorHeader({
  onOpenMobileMenu,
}: {
  onOpenMobileMenu: () => void;
}) {
  const { doctor, logout } = useDoctorAuth();

  return (
    <motion.header
      initial={{ y: -20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="sticky top-0 z-50 px-3 sm:px-6 py-3 sm:py-4"
    >
      <div className="max-w-7xl mx-auto">
        <div className="glass-card h-16 flex items-center justify-between gap-2 px-3 sm:px-6 rounded-2xl">
          <div className="flex items-center space-x-2 sm:space-x-3 min-w-0 shrink-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 bg-gradient-to-br from-primary to-accent rounded-xl flex items-center justify-center shadow-glow-indigo">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </div>
            <span className="text-lg sm:text-xl font-extrabold tracking-tight gradient-text whitespace-nowrap">
              ICH Pro
            </span>
            <span className="ml-1 px-2 py-0.5 rounded text-[11px] font-bold bg-primary-50 text-primary-600 uppercase tracking-wider hidden sm:block whitespace-nowrap">
              Doctor
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button onClick={logout} className="btn-ghost px-2.5 sm:px-3 py-1.5 text-[12px] sm:text-[13px] whitespace-nowrap shrink-0">Logout</button>
            <div className="w-9 h-9 shrink-0 rounded-full bg-gradient-to-tr from-electric to-primary flex items-center justify-center text-white font-bold text-sm shadow-sm border-2 border-white cursor-pointer hover:scale-105 transition-transform overflow-hidden">
              {doctor?.imageUrl ? (
                <img src={doctor.imageUrl.startsWith('http') ? doctor.imageUrl : `${(process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '')}${doctor.imageUrl}`} alt="Profile" className="w-full h-full object-cover" />
              ) : (
                doctor?.name?.[0] || 'D'
              )}
            </div>
            <button
              type="button"
              onClick={onOpenMobileMenu}
              aria-label="Open navigation menu"
              className="xl:hidden shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-surface-200 bg-white/95 text-ink-700 hover:bg-primary-50 hover:text-primary-700 hover:border-primary-200 shadow-sm transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </motion.header>
  );
}

function DoctorNavList({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Doctor navigation" className="flex flex-col space-y-1.5">
      {DOCTOR_NAV_LINKS.map((link) => {
        const Icon = link.icon;
        const isActive = pathname === link.path;

        return (
          <Link
            key={link.name}
            href={link.path}
            onClick={onNavigate}
            aria-current={isActive ? 'page' : undefined}
            className={`relative flex items-center gap-3 w-full px-3.5 py-2.5 text-[14px] rounded-xl transition-all duration-200 ${
              isActive
                ? 'font-semibold text-primary-700 bg-primary-50/90 border border-primary-100 shadow-sm'
                : 'font-medium text-ink-500 hover:text-ink-800 hover:bg-black/[0.03] border border-transparent'
            }`}
          >
            <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-primary-600' : 'text-ink-400'}`} />
            <span className="truncate">{link.name}</span>
            {isActive && (
              <span
                aria-hidden="true"
                className="ml-auto w-1.5 h-5 rounded-full bg-primary-600"
              />
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function DoctorRightSidebar({ pathname }: { pathname: string }) {
  return (
    <aside className="hidden xl:block w-64 shrink-0 self-start sticky top-24">
      <div className="glass-card rounded-2xl p-4">
        <p className="px-3.5 pb-2.5 text-[11px] font-bold uppercase tracking-wider text-ink-400">
          Navigation
        </p>
        <DoctorNavList pathname={pathname} />
      </div>
    </aside>
  );
}

function DoctorMobileDrawer({
  pathname,
  isOpen,
  onClose,
}: {
  pathname: string;
  isOpen: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] xl:hidden" role="dialog" aria-modal="true" aria-label="Doctor navigation drawer">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-ink-900/40 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="absolute top-0 right-0 bottom-0 w-72 max-w-[85vw] bg-white shadow-2xl p-5 flex flex-col overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-4 mb-3 border-b border-surface-200">
              <span className="text-sm font-bold uppercase tracking-wider text-ink-500">
                Navigation
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="p-2 rounded-xl text-ink-500 hover:bg-black/[0.04] transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <DoctorNavList pathname={pathname} onNavigate={onClose} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

export default function DoctorLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname();
  const isAuthPage = pathname === '/doctor/login' || pathname === '/doctor/register';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  return (
    <DoctorAuthProvider>
      <div className="min-h-screen bg-surface-50 text-ink flex flex-col relative z-0">
        {!isAuthPage && (
          <>
            <DoctorHeader onOpenMobileMenu={() => setMobileMenuOpen(true)} />
            <DoctorMobileDrawer
              pathname={pathname}
              isOpen={mobileMenuOpen}
              onClose={() => setMobileMenuOpen(false)}
            />
          </>
        )}

        {isAuthPage ? (
          <main className="flex-grow">
            {children}
          </main>
        ) : (
          <div className="flex-grow px-4 sm:px-6 xl:px-10 py-6 sm:py-8 max-w-7xl mx-auto w-full flex flex-col xl:flex-row gap-6 xl:gap-8">
            <main className="flex-1 min-w-0">
              {children}
            </main>
            <DoctorRightSidebar pathname={pathname} />
          </div>
        )}
      </div>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: { borderRadius: '12px', fontWeight: '600', fontSize: '14px' },
        }}
      />
    </DoctorAuthProvider>
  );
}
