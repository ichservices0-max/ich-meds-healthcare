'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { resolveBackendMediaUrl } from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Users,
  Stethoscope,
  Clock,
  CheckCircle2,
  Calendar,
  CalendarCheck,
  Search,
  Ban,
  Unlock,
  Trash2,
  RotateCcw,
  Eye,
  X,
  AlertCircle,
} from 'lucide-react';

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'https://api.ichmeds.in').replace(/\/+$/, '');

interface OverviewStats {
  totalPatients: number;
  totalDoctors: number;
  pendingDoctorApplications: number;
  approvedDoctors: number;
  totalAppointments: number;
  upcomingAppointments: number;
  completedAppointments: number;
  cancelledAppointments?: number;
}

interface Doctor {
  id: string;
  name: string;
  email: string;
  phone?: string;
  specialty: string;
  qualification?: string;
  degree?: string;
  experience?: number;
  fee?: number;
  clinicName?: string | null;
  clinicAddress?: string;
  city?: string;
  state?: string;
  country?: string;
  verificationStatus: string;
  isOnline?: boolean;
  isBlocked?: boolean;
  deletedAt?: string | null;
  registrationNumber: string;
  imageUrl?: string | null;
  documents?: Record<string, string | null> | null;
  createdAt: string;
  _count?: {
    appointments: number;
    prescriptions: number;
  };
}

interface PatientRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  registrationPaymentStatus: 'PENDING' | 'PAID';
  isBlocked: boolean;
  deletedAt: string | null;
  createdAt: string;
  _count?: {
    appointments: number;
    records: number;
    registrationPayments: number;
  };
}

interface AdminAppointment {
  id: string;
  status: string;
  paymentStatus: string;
  fee: number | null;
  scheduledAt: string | null;
  type: string | null;
  tokenNumber: number;
  notes?: string | null;
  createdAt: string;
  updatedAt?: string;
  patient: { id: string; name: string; email: string; phone: string; isBlocked?: boolean; deletedAt?: string | null };
  doctor: { id: string; name: string; specialty: string; phone: string; isBlocked?: boolean; deletedAt?: string | null };
  session?: { date: string; sessionType: string; startTime: string; endTime: string } | null;
}

interface DoctorReport {
  id: string;
  name: string;
  specialty: string;
  phone: string;
  verificationStatus: string;
  totalAppointments: number;
  appointments: Array<{
    id: string;
    patientName: string;
    patientPhone: string;
    appointmentDate: string;
    status: string;
    type: string | null;
    tokenNumber: number;
  }>;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  tone: 'danger' | 'warning' | 'success';
  onConfirm: () => Promise<void>;
}

function AdminDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get('tab') || 'overview';

  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [appointments, setAppointments] = useState<AdminAppointment[]>([]);
  const [reports, setReports] = useState<DoctorReport[]>([]);

  // Filters
  const [approvalFilter, setApprovalFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'VERIFIED'>('ALL');
  const [doctorSearch, setDoctorSearch] = useState('');
  const [showDeletedDoctors, setShowDeletedDoctors] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState<Doctor | null>(null);

  const [patientSearch, setPatientSearch] = useState('');
  const [showDeletedPatients, setShowDeletedPatients] = useState(false);

  const [apptSearch, setApptSearch] = useState('');
  const [apptDoctorFilter, setApptDoctorFilter] = useState('');
  const [apptPatientFilter, setApptPatientFilter] = useState('');
  const [apptStatus, setApptStatus] = useState('ALL');
  const [apptDate, setApptDate] = useState('');
  const [upcomingRange, setUpcomingRange] = useState<'today' | 'tomorrow' | 'all'>('all');

  const [reportSearch, setReportSearch] = useState('');
  const [reportStartDate, setReportStartDate] = useState('');
  const [reportEndDate, setReportEndDate] = useState('');

  const authHeaders = useCallback(() => {
    const token = localStorage.getItem('adminToken');
    if (!token) {
      router.push('/admin/login');
      return null;
    }
    return { Authorization: `Bearer ${token}` };
  }, [router]);

  const handleAuthError = useCallback(
    (err: any) => {
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        localStorage.removeItem('adminToken');
        router.push('/admin/login');
      }
    },
    [router],
  );

  const fetchOverviewAndDoctors = useCallback(async () => {
    const headers = authHeaders();
    if (!headers) return;
    try {
      const [statsRes, docsRes] = await Promise.all([
        axios.get(`${API_BASE}/api/admin/stats`, { headers }),
        axios.get(`${API_BASE}/api/admin/doctors`, {
          headers,
          params: showDeletedDoctors ? { includeDeleted: 'true' } : undefined,
        }),
      ]);
      setStats(statsRes.data.data);
      setDoctors(docsRes.data.data || []);
    } catch (err: any) {
      handleAuthError(err);
      setBanner({ type: 'error', text: err?.response?.data?.error || 'Failed to load admin overview.' });
    }
  }, [authHeaders, handleAuthError, showDeletedDoctors]);

  const fetchPatients = useCallback(async () => {
    const headers = authHeaders();
    if (!headers) return;
    try {
      const res = await axios.get(`${API_BASE}/api/admin/patients`, {
        headers,
        params: {
          ...(patientSearch.trim() ? { search: patientSearch.trim() } : {}),
          ...(showDeletedPatients ? { includeDeleted: 'true' } : {}),
        },
      });
      setPatients(res.data.data || []);
    } catch (err: any) {
      handleAuthError(err);
      setBanner({ type: 'error', text: err?.response?.data?.error || 'Failed to load patients.' });
    }
  }, [authHeaders, handleAuthError, patientSearch, showDeletedPatients]);

  const fetchAppointments = useCallback(async () => {
    const headers = authHeaders();
    if (!headers) return;
    const endpoint =
      activeTab === 'upcoming'
        ? '/api/admin/appointments/upcoming'
        : activeTab === 'completed'
        ? '/api/admin/appointments/completed'
        : activeTab === 'cancelled'
        ? '/api/admin/appointments/cancelled'
        : '/api/admin/appointments';

    try {
      const res = await axios.get(`${API_BASE}${endpoint}`, {
        headers,
        params: {
          ...(apptSearch.trim() ? { search: apptSearch.trim() } : {}),
          ...(apptDoctorFilter.trim() ? { doctor: apptDoctorFilter.trim() } : {}),
          ...(apptPatientFilter.trim() ? { patient: apptPatientFilter.trim() } : {}),
          ...(apptStatus !== 'ALL' && (activeTab === 'appointments' || activeTab === 'upcoming')
            ? { status: apptStatus }
            : {}),
          ...(apptDate ? { date: apptDate } : {}),
          ...(activeTab === 'upcoming' && !apptDate ? { range: upcomingRange } : {}),
        },
      });
      setAppointments(res.data.data || []);
    } catch (err: any) {
      handleAuthError(err);
      setBanner({ type: 'error', text: err?.response?.data?.error || 'Failed to load appointments.' });
    }
  }, [
    authHeaders,
    handleAuthError,
    activeTab,
    apptSearch,
    apptDoctorFilter,
    apptPatientFilter,
    apptStatus,
    apptDate,
    upcomingRange,
  ]);

  const fetchReports = useCallback(async () => {
    const headers = authHeaders();
    if (!headers) return;
    try {
      const res = await axios.get(`${API_BASE}/api/admin/reports/doctor-appointments`, {
        headers,
        params: {
          ...(reportSearch.trim() ? { search: reportSearch.trim() } : {}),
          ...(reportStartDate ? { startDate: reportStartDate } : {}),
          ...(reportEndDate ? { endDate: reportEndDate } : {}),
        },
      });
      setReports(res.data.data || []);
    } catch (err: any) {
      handleAuthError(err);
      setBanner({ type: 'error', text: err?.response?.data?.error || 'Failed to load doctor appointment reports.' });
    }
  }, [authHeaders, handleAuthError, reportSearch, reportStartDate, reportEndDate]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      setLoading(true);
      await fetchOverviewAndDoctors();
      if (mounted) setLoading(false);
    })();
    return () => {
      mounted = false;
    };
  }, [fetchOverviewAndDoctors]);

  useEffect(() => {
    if (activeTab === 'patients') fetchPatients();
    if (
      activeTab === 'appointments' ||
      activeTab === 'upcoming' ||
      activeTab === 'completed' ||
      activeTab === 'cancelled'
    ) {
      fetchAppointments();
    }
    if (activeTab === 'reports') fetchReports();
  }, [activeTab, fetchPatients, fetchAppointments, fetchReports]);

  const handleVerifyDoctor = (doc: Doctor, status: 'APPROVED' | 'REJECTED') => {
    setConfirmState({
      title: `${status === 'APPROVED' ? 'Approve' : 'Reject'} Doctor Application`,
      message: `Confirm marking ${doc.name} (${doc.specialty}) as ${status}? Approved doctors receive free platform access with no fees.`,
      confirmLabel: status === 'APPROVED' ? 'Approve Doctor' : 'Reject Doctor',
      tone: status === 'APPROVED' ? 'success' : 'danger',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.patch(`${API_BASE}/api/admin/doctors/${doc.id}/verify`, { status }, { headers });
        setBanner({ type: 'success', text: `${doc.name} marked as ${status}.` });
        await fetchOverviewAndDoctors();
      },
    });
  };

  const handleToggleBlockDoctor = (doc: Doctor) => {
    const nextBlocked = !doc.isBlocked;
    setConfirmState({
      title: nextBlocked ? 'Block Doctor Account' : 'Unblock Doctor Account',
      message: nextBlocked
        ? `Blocking ${doc.name} (${doc.email}) will immediately prevent them from logging in or receiving new appointments. Existing appointments and medical history remain preserved.`
        : `Unblocking ${doc.name} (${doc.email}) will restore their login and availability.`,
      confirmLabel: nextBlocked ? 'Block Doctor' : 'Unblock Doctor',
      tone: nextBlocked ? 'warning' : 'success',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.patch(
          `${API_BASE}/api/admin/doctors/${doc.id}/block`,
          { blocked: nextBlocked },
          { headers },
        );
        setBanner({
          type: 'success',
          text: `${doc.name} has been ${nextBlocked ? 'blocked' : 'unblocked'}.`,
        });
        await fetchOverviewAndDoctors();
      },
    });
  };

  const handleSoftDeleteDoctor = (doc: Doctor) => {
    setConfirmState({
      title: 'Soft Delete Doctor Account',
      message: `Soft-deleting ${doc.name} (${doc.email}) disables login and hides them from public search while preserving all appointments, prescriptions, and history. This action is reversible.`,
      confirmLabel: 'Confirm Soft Delete',
      tone: 'danger',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.delete(`${API_BASE}/api/admin/doctors/${doc.id}`, { headers });
        setBanner({
          type: 'success',
          text: `${doc.name} was soft-deleted (history preserved).`,
        });
        await fetchOverviewAndDoctors();
      },
    });
  };

  const handleRestoreDoctor = (doc: Doctor) => {
    setConfirmState({
      title: 'Restore Doctor Account',
      message: `Restore ${doc.name} (${doc.email}) back to active doctors?`,
      confirmLabel: 'Restore Doctor',
      tone: 'success',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.patch(`${API_BASE}/api/admin/doctors/${doc.id}/restore`, {}, { headers });
        setBanner({ type: 'success', text: `${doc.name} restored to active doctors.` });
        await fetchOverviewAndDoctors();
      },
    });
  };

  const handleToggleBlockPatient = (pat: PatientRecord) => {
    const nextBlocked = !pat.isBlocked;
    setConfirmState({
      title: nextBlocked ? 'Block Patient Account' : 'Unblock Patient Account',
      message: nextBlocked
        ? `Blocking ${pat.name} (${pat.email}) will immediately prevent them from logging in or accessing patient APIs.`
        : `Unblocking ${pat.name} (${pat.email}) will restore their normal login and portal access.`,
      confirmLabel: nextBlocked ? 'Block Patient' : 'Unblock Patient',
      tone: nextBlocked ? 'warning' : 'success',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.patch(
          `${API_BASE}/api/admin/patients/${pat.id}/block`,
          { blocked: nextBlocked },
          { headers },
        );
        setBanner({
          type: 'success',
          text: `${pat.name} has been ${nextBlocked ? 'blocked' : 'unblocked'}.`,
        });
        await fetchPatients();
      },
    });
  };

  const handleSoftDeletePatient = (pat: PatientRecord) => {
    setConfirmState({
      title: 'Soft Delete Patient Account',
      message: `Soft-deleting ${pat.name} (${pat.email}) disables login and hides them from active lists while preserving all payment, medical, and appointment history. This action is reversible.`,
      confirmLabel: 'Confirm Soft Delete',
      tone: 'danger',
      onConfirm: async () => {
        const headers = authHeaders();
        if (!headers) return;
        await axios.delete(`${API_BASE}/api/admin/patients/${pat.id}`, { headers });
        setBanner({
          type: 'success',
          text: `${pat.name} was soft-deleted (history preserved).`,
        });
        await Promise.all([fetchPatients(), fetchOverviewAndDoctors()]);
      },
    });
  };

  const handleRestorePatient = async (pat: PatientRecord) => {
    const headers = authHeaders();
    if (!headers) return;
    try {
      await axios.patch(`${API_BASE}/api/admin/patients/${pat.id}/restore`, {}, { headers });
      setBanner({ type: 'success', text: `${pat.name} restored to active patients.` });
      await Promise.all([fetchPatients(), fetchOverviewAndDoctors()]);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.response?.data?.error || 'Failed to restore patient.' });
    }
  };

  const filteredDoctors = useMemo(() => {
    const q = doctorSearch.trim().toLowerCase();
    return doctors.filter((doc) => {
      if (activeTab === 'approvals' && approvalFilter !== 'ALL' && doc.verificationStatus !== approvalFilter) {
        return false;
      }
      if (!q) return true;
      return (
        doc.name.toLowerCase().includes(q) ||
        doc.specialty.toLowerCase().includes(q) ||
        doc.email.toLowerCase().includes(q)
      );
    });
  }, [doctors, doctorSearch, activeTab, approvalFilter]);

  const statusBadge = (status: string) => {
    const s = status.toUpperCase();
    if (s === 'APPROVED' || s === 'VERIFIED' || s === 'PAID' || s === 'COMPLETED' || s === 'CONFIRMED') {
      return 'bg-emerald-100 text-emerald-700';
    }
    if (s === 'REJECTED' || s === 'CANCELLED' || s === 'BLOCKED') {
      return 'bg-red-100 text-red-700';
    }
    return 'bg-amber-100 text-amber-800';
  };

  if (loading) {
    return <div className="text-center mt-10 text-sm text-ink-500">Loading Admin Dashboard...</div>;
  }

  return (
    <div className="space-y-6">
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. DASHBOARD OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Patients', value: stats?.totalPatients ?? 0, icon: Users, color: 'text-primary bg-primary/10' },
              { label: 'Total Doctors', value: stats?.totalDoctors ?? 0, icon: Stethoscope, color: 'text-indigo-600 bg-indigo-50' },
              { label: 'Pending Doctor Applications', value: stats?.pendingDoctorApplications ?? 0, icon: Clock, color: 'text-amber-600 bg-amber-50' },
              { label: 'Approved Doctors', value: stats?.approvedDoctors ?? 0, icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-50' },
              { label: 'Total Appointments', value: stats?.totalAppointments ?? 0, icon: Calendar, color: 'text-sky-600 bg-sky-50' },
              { label: 'Upcoming Appointments', value: stats?.upcomingAppointments ?? 0, icon: Clock, color: 'text-violet-600 bg-violet-50' },
              { label: 'Completed Appointments', value: stats?.completedAppointments ?? 0, icon: CalendarCheck, color: 'text-teal-600 bg-teal-50' },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.label} className="bg-white rounded-xl border border-surface-200 p-5 shadow-sm flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-ink-400 uppercase tracking-wide">{card.label}</p>
                    <p className="text-2xl font-bold text-ink-800 mt-1">{card.value}</p>
                  </div>
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${card.color}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-white rounded-xl border border-surface-200 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-ink-800">Pending Doctor Applications</h2>
              <button
                type="button"
                onClick={() => router.push('/admin?tab=approvals')}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Open Doctor Approvals →
              </button>
            </div>
            {doctors.filter((d) => d.verificationStatus === 'PENDING').length === 0 ? (
              <p className="text-sm text-ink-400">No pending doctor applications.</p>
            ) : (
              <div className="space-y-3">
                {doctors
                  .filter((d) => d.verificationStatus === 'PENDING')
                  .slice(0, 5)
                  .map((doc) => (
                    <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-surface-50 border border-surface-200">
                      <div>
                        <p className="text-sm font-semibold text-ink-800">{doc.name}</p>
                        <p className="text-xs text-ink-500">{doc.specialty} • Reg: {doc.registrationNumber}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleVerifyDoctor(doc, 'APPROVED')}
                          className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-semibold hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleVerifyDoctor(doc, 'REJECTED')}
                          className="px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-xs font-semibold hover:bg-red-100"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2 & 3. DOCTOR APPROVALS & DOCTOR MANAGEMENT */}
      {(activeTab === 'approvals' || activeTab === 'doctors') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-ink-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={doctorSearch}
                onChange={(e) => setDoctorSearch(e.target.value)}
                placeholder="Search doctors by name, specialty, or email..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-surface-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            {activeTab === 'approvals' ? (
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'VERIFIED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setApprovalFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      approvalFilter === st
                        ? 'bg-primary text-white'
                        : 'bg-white border border-surface-200 text-ink-600 hover:bg-surface-100'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            ) : (
              <label className="flex items-center gap-2 text-sm text-ink-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showDeletedDoctors}
                  onChange={(e) => setShowDeletedDoctors(e.target.checked)}
                  className="rounded border-surface-300"
                />
                Show Deleted Doctors
              </label>
            )}
          </div>

          <div className="bg-white rounded-xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-50 text-ink-500 border-b border-surface-200">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Doctor</th>
                    <th className="px-6 py-3.5 font-medium">Specialty</th>
                    <th className="px-6 py-3.5 font-medium">Reg. Number</th>
                    <th className="px-6 py-3.5 font-medium">Verification</th>
                    <th className="px-6 py-3.5 font-medium">Account Status</th>
                    <th className="px-6 py-3.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 text-ink-700">
                  {filteredDoctors.map((doc) => {
                    const accountStatus = doc.deletedAt
                      ? 'DELETED'
                      : doc.isBlocked
                      ? 'BLOCKED'
                      : 'ACTIVE';
                    return (
                    <tr key={doc.id} className="hover:bg-surface-50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={resolveBackendMediaUrl(
                              doc.imageUrl,
                              `https://ui-avatars.com/api/?name=${encodeURIComponent(doc.name)}&background=4F46E5&color=fff&size=64`,
                            )}
                            alt={doc.name}
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(doc.name)}&background=4F46E5&color=fff&size=64`;
                            }}
                            className="w-9 h-9 rounded-full object-cover border border-surface-200 shrink-0"
                          />
                          <div>
                            <p className="font-semibold text-ink-800">{doc.name}</p>
                            <p className="text-xs text-ink-400">{doc.email}</p>
                            {doc.phone && <p className="text-xs text-ink-400">{doc.phone}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">{doc.specialty}</td>
                      <td className="px-6 py-4 text-ink-500">{doc.registrationNumber}</td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex px-2.5 py-1 text-xs font-semibold rounded-full ${statusBadge(doc.verificationStatus)}`}>
                          {doc.verificationStatus}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex px-2.5 py-1 text-xs font-semibold rounded-full ${
                            accountStatus === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-700'
                              : accountStatus === 'BLOCKED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {accountStatus}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedDoctor(doc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-surface-100 text-ink-700 hover:bg-surface-200 rounded-lg text-xs font-medium"
                        >
                          <Eye className="w-3.5 h-3.5" /> Details
                        </button>
                        {doc.verificationStatus === 'PENDING' && !doc.deletedAt && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleVerifyDoctor(doc, 'APPROVED')}
                              className="px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-xs font-semibold"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleVerifyDoctor(doc, 'REJECTED')}
                              className="px-3 py-1.5 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg text-xs font-semibold"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {activeTab === 'doctors' && (
                          doc.deletedAt ? (
                            <button
                              type="button"
                              onClick={() => handleRestoreDoctor(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-xs font-semibold"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Restore
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleBlockDoctor(doc)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                                  doc.isBlocked
                                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                                }`}
                              >
                                {doc.isBlocked ? (
                                  <>
                                    <Unlock className="w-3.5 h-3.5" /> Unblock
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" /> Block
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSoftDeleteDoctor(doc)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg text-xs font-semibold"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            </>
                          )
                        )}
                      </td>
                    </tr>
                    );
                  })}
                  {filteredDoctors.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-ink-400">
                        No matching doctors found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. PATIENT MANAGEMENT */}
      {activeTab === 'patients' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-ink-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={patientSearch}
                onChange={(e) => setPatientSearch(e.target.value)}
                placeholder="Search patients by name, email, or phone..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-surface-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-600 bg-white px-3 py-2 rounded-xl border border-surface-200 cursor-pointer">
              <input
                type="checkbox"
                checked={showDeletedPatients}
                onChange={(e) => setShowDeletedPatients(e.target.checked)}
                className="rounded border-surface-300"
              />
              Show Soft-Deleted Patients
            </label>
          </div>

          <div className="bg-white rounded-xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-50 text-ink-500 border-b border-surface-200">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Patient</th>
                    <th className="px-6 py-3.5 font-medium">Phone</th>
                    <th className="px-6 py-3.5 font-medium">₹10 Fee</th>
                    <th className="px-6 py-3.5 font-medium">Account Status</th>
                    <th className="px-6 py-3.5 font-medium">History</th>
                    <th className="px-6 py-3.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 text-ink-700">
                  {patients.map((pat) => (
                    <tr key={pat.id} className="hover:bg-surface-50">
                      <td className="px-6 py-4">
                        <p className="font-semibold text-ink-800">{pat.name}</p>
                        <p className="text-xs text-ink-400">{pat.email}</p>
                      </td>
                      <td className="px-6 py-4 text-ink-600">{pat.phone}</td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex px-2.5 py-1 text-xs font-semibold rounded-full ${statusBadge(pat.registrationPaymentStatus)}`}>
                          {pat.registrationPaymentStatus}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {pat.deletedAt ? (
                          <span className="inline-flex px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-200 text-slate-700">
                            DELETED
                          </span>
                        ) : pat.isBlocked ? (
                          <span className="inline-flex px-2.5 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-700">
                            BLOCKED
                          </span>
                        ) : (
                          <span className="inline-flex px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-700">
                            ACTIVE
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-xs text-ink-500">
                        {pat._count ? `${pat._count.appointments} appts • ${pat._count.records} records` : '—'}
                      </td>
                      <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap">
                        {!pat.deletedAt ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleBlockPatient(pat)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold ${
                                pat.isBlocked
                                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                              }`}
                            >
                              {pat.isBlocked ? <Unlock className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                              {pat.isBlocked ? 'Unblock' : 'Block'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSoftDeletePatient(pat)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-50 text-red-600 hover:bg-red-100 rounded-lg text-xs font-semibold"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRestorePatient(pat)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-primary/10 text-primary hover:bg-primary/20 rounded-lg text-xs font-semibold"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Restore
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {patients.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-ink-400">
                        No patients found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 5. APPOINTMENT MANAGEMENT */}
      {/* 5. APPOINTMENT MANAGEMENT (ALL / UPCOMING / COMPLETED / CANCELLED) */}
      {(activeTab === 'appointments' ||
        activeTab === 'upcoming' ||
        activeTab === 'completed' ||
        activeTab === 'cancelled') && (
        <div className="space-y-4">
          {activeTab === 'upcoming' && (
            <div className="flex flex-wrap gap-2">
              {([
                { key: 'today', label: 'Today' },
                { key: 'tomorrow', label: 'Tomorrow' },
                { key: 'all', label: 'All Upcoming' },
              ] as const).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setApptDate('');
                    setUpcomingRange(item.key);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    !apptDate && upcomingRange === item.key
                      ? 'bg-primary text-white'
                      : 'bg-white border border-surface-200 text-ink-600 hover:bg-surface-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-4 h-4 text-ink-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={apptSearch}
                onChange={(e) => setApptSearch(e.target.value)}
                placeholder="Search any patient or doctor..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-surface-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <input
              type="text"
              value={apptDoctorFilter}
              onChange={(e) => setApptDoctorFilter(e.target.value)}
              placeholder="Filter by doctor..."
              className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700 min-w-[160px]"
            />

            <input
              type="text"
              value={apptPatientFilter}
              onChange={(e) => setApptPatientFilter(e.target.value)}
              placeholder="Filter by patient..."
              className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700 min-w-[160px]"
            />

            <input
              type="date"
              value={apptDate}
              onChange={(e) => setApptDate(e.target.value)}
              className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700"
            />

            {(activeTab === 'appointments' || activeTab === 'upcoming') && (
              <select
                value={apptStatus}
                onChange={(e) => setApptStatus(e.target.value)}
                className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700"
              >
                {(activeTab === 'upcoming'
                  ? ['ALL', 'PENDING', 'WAITING', 'CONFIRMED', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION']
                  : ['ALL', 'PENDING', 'WAITING', 'CONFIRMED', 'CALLED', 'IN_PROGRESS', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED']
                ).map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            )}
          </div>

          <div className="bg-white rounded-xl border border-surface-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-50 text-ink-500 border-b border-surface-200">
                  <tr>
                    <th className="px-6 py-3.5 font-medium">Patient</th>
                    <th className="px-6 py-3.5 font-medium">Doctor</th>
                    <th className="px-6 py-3.5 font-medium">Specialty</th>
                    <th className="px-6 py-3.5 font-medium">Date & Time</th>
                    <th className="px-6 py-3.5 font-medium">Token / Type</th>
                    <th className="px-6 py-3.5 font-medium">Status</th>
                    {activeTab === 'cancelled' && (
                      <th className="px-6 py-3.5 font-medium">Cancellation Info</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 text-ink-700">
                  {appointments.map((appt) => {
                    const displayDate = appt.scheduledAt || appt.session?.date || appt.createdAt;
                    return (
                      <tr key={appt.id} className="hover:bg-surface-50">
                        <td className="px-6 py-4">
                          <p className="font-semibold text-ink-800">{appt.patient.name}</p>
                          <p className="text-xs text-ink-400">{appt.patient.phone}</p>
                        </td>
                        <td className="px-6 py-4">
                          <p className="font-semibold text-ink-800">{appt.doctor.name}</p>
                          <p className="text-xs text-ink-400">{appt.doctor.phone}</p>
                        </td>
                        <td className="px-6 py-4 text-ink-600">{appt.doctor.specialty}</td>
                        <td className="px-6 py-4 text-xs text-ink-600">
                          <p>{new Date(displayDate).toLocaleDateString()}</p>
                          {appt.session ? (
                            <p className="text-ink-400">{appt.session.sessionType} ({appt.session.startTime}–{appt.session.endTime})</p>
                          ) : appt.scheduledAt ? (
                            <p className="text-ink-400">{new Date(appt.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                          ) : null}
                        </td>
                        <td className="px-6 py-4 text-xs text-ink-600">
                          #{appt.tokenNumber} • {appt.type || 'in-person'}
                        </td>
                        <td className="px-6 py-4">
                          <span className={`inline-flex px-2.5 py-1 text-xs font-semibold rounded-full ${statusBadge(appt.status)}`}>
                            {appt.status}
                          </span>
                        </td>
                        {activeTab === 'cancelled' && (
                          <td className="px-6 py-4 text-xs text-ink-500">
                            {appt.updatedAt && (
                              <p>Updated: {new Date(appt.updatedAt).toLocaleString()}</p>
                            )}
                            <p className="text-ink-400">{appt.notes || 'No cancellation reason recorded'}</p>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {appointments.length === 0 && (
                    <tr>
                      <td colSpan={activeTab === 'cancelled' ? 7 : 6} className="px-6 py-10 text-center text-ink-400">
                        No matching appointments found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. DOCTOR APPOINTMENT REPORTS */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-4 h-4 text-ink-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                placeholder="Search doctor name, specialty, or phone..."
                className="w-full pl-10 pr-4 py-2 bg-white border border-surface-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div className="flex items-center gap-2 text-xs text-ink-500">
              <span>From</span>
              <input
                type="date"
                value={reportStartDate}
                onChange={(e) => setReportStartDate(e.target.value)}
                className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700"
              />
              <span>To</span>
              <input
                type="date"
                value={reportEndDate}
                onChange={(e) => setReportEndDate(e.target.value)}
                className="px-3 py-2 bg-white border border-surface-200 rounded-xl text-sm text-ink-700"
              />
            </div>
          </div>

          <div className="space-y-4">
            {reports.map((rep) => (
              <div key={rep.id} className="bg-white rounded-xl border border-surface-200 overflow-hidden shadow-sm">
                <div className="px-6 py-4 bg-surface-50 border-b border-surface-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-ink-800">{rep.name}</h3>
                    <p className="text-xs text-ink-500">
                      {rep.specialty} • Phone: <span className="font-semibold text-ink-700">{rep.phone}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex px-2.5 py-1 text-xs font-semibold rounded-full ${statusBadge(rep.verificationStatus)}`}>
                      {rep.verificationStatus}
                    </span>
                    <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold">
                      Total Appointments: {rep.totalAppointments}
                    </span>
                  </div>
                </div>

                {rep.appointments.length === 0 ? (
                  <p className="px-6 py-4 text-xs text-ink-400">No appointments in the selected range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="text-ink-500 border-b border-surface-100">
                        <tr>
                          <th className="px-6 py-2.5 font-medium">Patient Name</th>
                          <th className="px-6 py-2.5 font-medium">Patient Phone</th>
                          <th className="px-6 py-2.5 font-medium">Appointment Date</th>
                          <th className="px-6 py-2.5 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-surface-100 text-ink-700">
                        {rep.appointments.map((appt) => (
                          <tr key={appt.id}>
                            <td className="px-6 py-3 font-medium text-ink-800">{appt.patientName}</td>
                            <td className="px-6 py-3 text-ink-600">{appt.patientPhone}</td>
                            <td className="px-6 py-3 text-ink-500">
                              {new Date(appt.appointmentDate).toLocaleDateString()}
                            </td>
                            <td className="px-6 py-3">
                              <span className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded-full ${statusBadge(appt.status)}`}>
                                {appt.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
            {reports.length === 0 && (
              <div className="bg-white rounded-xl border border-surface-200 p-8 text-center text-sm text-ink-400">
                No doctor appointment reports matched your filters.
              </div>
            )}
          </div>
        </div>
      )}

      {/* DOCTOR DETAILS MODAL */}
      {selectedDoctor && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <img
                  src={resolveBackendMediaUrl(
                    selectedDoctor.imageUrl,
                    `https://ui-avatars.com/api/?name=${encodeURIComponent(selectedDoctor.name)}&background=4F46E5&color=fff&size=96`,
                  )}
                  alt={selectedDoctor.name}
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(selectedDoctor.name)}&background=4F46E5&color=fff&size=96`;
                  }}
                  className="w-12 h-12 rounded-xl object-cover border border-surface-200 shrink-0"
                />
                <div>
                  <h3 className="text-lg font-bold text-ink-800">{selectedDoctor.name}</h3>
                  <p className="text-xs text-ink-500">{selectedDoctor.specialty} • {selectedDoctor.registrationNumber}</p>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedDoctor(null)} className="p-1 text-ink-400 hover:text-ink-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-surface-50 p-4 rounded-xl border border-surface-200">
              <div><span className="text-ink-400 block">Email</span><span className="font-semibold text-ink-800">{selectedDoctor.email}</span></div>
              <div><span className="text-ink-400 block">Phone</span><span className="font-semibold text-ink-800">{selectedDoctor.phone || '—'}</span></div>
              <div><span className="text-ink-400 block">Qualification</span><span className="font-semibold text-ink-800">{selectedDoctor.qualification || '—'}</span></div>
              <div><span className="text-ink-400 block">Experience</span><span className="font-semibold text-ink-800">{selectedDoctor.experience ?? 0} yrs</span></div>
              <div><span className="text-ink-400 block">Consultation Fee</span><span className="font-semibold text-ink-800">₹{selectedDoctor.fee ?? 0}</span></div>
              <div><span className="text-ink-400 block">Location</span><span className="font-semibold text-ink-800">{[selectedDoctor.city, selectedDoctor.state].filter(Boolean).join(', ') || '—'}</span></div>
            </div>
            {selectedDoctor.documents && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-ink-600 uppercase">Uploaded Documents</p>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(selectedDoctor.documents).map(([docKey, url]) =>
                    url ? (
                      <a
                        key={docKey}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs px-3 py-1.5 rounded-lg bg-primary/10 text-primary font-semibold hover:bg-primary/20"
                      >
                        {docKey}
                      </a>
                    ) : null,
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFIRMATION DIALOG */}
      {confirmState && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-ink-800">{confirmState.title}</h3>
            <p className="text-sm text-ink-600 leading-relaxed">{confirmState.message}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmState(null)}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-ink-600 bg-surface-100 hover:bg-surface-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  setActionBusy(true);
                  try {
                    await confirmState.onConfirm();
                    setConfirmState(null);
                  } catch (err: any) {
                    setBanner({ type: 'error', text: err?.response?.data?.error || 'Action failed.' });
                    setConfirmState(null);
                  } finally {
                    setActionBusy(false);
                  }
                }}
                className={`px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50 ${
                  confirmState.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : confirmState.tone === 'warning'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {actionBusy ? 'Processing...' : confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminDashboard() {
  return (
    <Suspense fallback={<div className="text-center mt-10 text-sm text-ink-500">Loading Admin Dashboard...</div>}>
      <AdminDashboardContent />
    </Suspense>
  );
}
