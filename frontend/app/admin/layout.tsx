'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  LayoutDashboard,
  UserCheck,
  Stethoscope,
  Users,
  Calendar,
  CalendarClock,
  CheckCircle2,
  XCircle,
  BarChart3,
  LogOut,
  Menu,
  X,
  Shield,
} from 'lucide-react';

const navItems = [
  { tab: 'overview', label: 'Dashboard Overview', icon: LayoutDashboard },
  { tab: 'approvals', label: 'Doctor Approvals', icon: UserCheck },
  { tab: 'doctors', label: 'Doctor Management', icon: Stethoscope },
  { tab: 'patients', label: 'Patient Management', icon: Users },
  { tab: 'appointments', label: 'All Appointments', icon: Calendar },
  { tab: 'upcoming', label: 'Upcoming Appointments', icon: CalendarClock },
  { tab: 'completed', label: 'Completed Appointments', icon: CheckCircle2 },
  { tab: 'cancelled', label: 'Cancelled Appointments', icon: XCircle },
  { tab: 'reports', label: 'Doctor Reports', icon: BarChart3 },
];

function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const isLoginPage = pathname === '/admin/login';
  const activeTab = searchParams.get('tab') || 'overview';

  const handleLogout = () => {
    localStorage.removeItem('adminToken');
    router.push('/admin/login');
  };

  if (isLoginPage) {
    return (
      <div className="min-h-screen bg-surface-50 flex flex-col">
        <nav className="bg-white border-b border-surface-200 px-6 py-4 flex justify-between items-center sticky top-0 z-50">
          <Link href="/admin/login" className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-primary" />
            <span className="text-xl font-bold bg-gradient-to-r from-primary via-accent to-electric bg-clip-text text-transparent">
              ICH Meds Admin
            </span>
          </Link>
        </nav>
        <main className="flex-1 max-w-7xl w-full mx-auto p-6">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface-50 flex">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
        />
      )}

      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 bg-white border-r border-surface-200 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-5 border-b border-surface-200 flex items-center justify-between">
          <Link href="/admin?tab=overview" className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <p className="text-base font-bold text-ink-800 leading-tight">ICH Meds</p>
              <p className="text-[11px] font-semibold text-ink-400 uppercase tracking-wider">Admin Portal</p>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1.5 text-ink-400 hover:text-ink-700 rounded-lg"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map(({ tab, label, icon: Icon }) => {
            const active = activeTab === tab;
            return (
              <Link
                key={tab}
                href={`/admin?tab=${tab}`}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-600 hover:bg-surface-100 hover:text-ink-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-surface-200">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold text-red-600 hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-surface-200 px-4 sm:px-6 py-3.5 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-ink-600 hover:bg-surface-100"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-ink-800">
              {navItems.find((n) => n.tab === activeTab)?.label || 'Admin Dashboard'}
            </h1>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" /> Logout
          </button>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-surface-50 flex items-center justify-center text-sm text-ink-500">Loading Admin Portal...</div>}>
      <AdminShell>{children}</AdminShell>
    </Suspense>
  );
}
