'use client'

import { useState, useEffect } from 'react'
import { motion } from 'framer-motion'
import {
  User, Lock, Bell, Save, Eye, EyeOff, Camera, Loader2, CheckCircle,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { authApi } from '@/lib/api'
import { CHAT_ENABLED } from '@/lib/features'
import Link from 'next/link'

type Tab = 'profile' | 'security' | 'notifications'

const TABS: { key: Tab; label: string; icon: React.ElementType }[] = [
  { key: 'profile', label: 'Profile', icon: User },
  { key: 'security', label: 'Security', icon: Lock },
  { key: 'notifications', label: 'Notifications', icon: Bell },
]

export default function SettingsPage() {
  const { patient, refreshUser } = useAuth()
  const [activeTab, setActiveTab] = useState<Tab>('profile')

  // Profile state
  const [profileForm, setProfileForm] = useState({
    name: patient?.name || '',
    email: patient?.email || '',
    phone: '',
    dateOfBirth: '',
    bloodGroup: '',
    address: '',
  })
  const [profileSaving, setProfileSaving] = useState(false)
  const [profileSaved, setProfileSaved] = useState(false)

  useEffect(() => {
    authApi.getProfile().then((res) => {
      const p = (res.data as any)?.patient || (res.data as any)?.data
      if (p) {
        setProfileForm({
          name: p.name || '',
          email: p.email || '',
          phone: p.phone || '',
          dateOfBirth: p.dateOfBirth || '',
          bloodGroup: p.bloodGroup || '',
          address: p.address || '',
        })
      }
    }).catch(() => {})
  }, [])

  // Security state
  const [passwordForm, setPasswordForm] = useState({ current: '', newPass: '', confirm: '' })
  const [showPasswords, setShowPasswords] = useState({ current: false, new: false, confirm: false })
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordSaved, setPasswordSaved] = useState(false)
  const [deletionSubmitting, setDeletionSubmitting] = useState(false)
  const [deletionStatus, setDeletionStatus] = useState<string | null>(null)
  const [deletionError, setDeletionError] = useState('')

  // Notification preferences
  const [notifPrefs, setNotifPrefs] = useState({
    appointmentReminders: true,
    newMessages: true,
  })

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault()
    setProfileSaving(true)
    try {
      await authApi.updateProfile(profileForm)
      refreshUser()
      setProfileSaved(true)
      setTimeout(() => setProfileSaved(false), 3000)
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Could not update profile.')
    } finally {
      setProfileSaving(false)
    }
  }

  async function handlePasswordSave(e: React.FormEvent) {
    e.preventDefault()
    setPasswordError('')
    if (passwordForm.newPass !== passwordForm.confirm) {
      setPasswordError('New passwords do not match')
      return
    }
    if (passwordForm.newPass.length < 8) {
      setPasswordError('Password must be at least 8 characters')
      return
    }
    setPasswordSaving(true)
    try {
      await authApi.changePassword(passwordForm.current, passwordForm.newPass)
      setPasswordSaved(true)
      setPasswordForm({ current: '', newPass: '', confirm: '' })
      setTimeout(() => setPasswordSaved(false), 3000)
    } catch {
      setPasswordError('Current password is incorrect')
    } finally {
      setPasswordSaving(false)
    }
  }

  const avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(profileForm.name || 'User')}&background=4F46E5&color=fff&bold=true&size=128`

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="section-title text-3xl mb-1">Settings</h1>
        <p className="section-subtitle text-base">Manage your account, security, and preferences</p>
      </motion.div>

      <div className="grid lg:grid-cols-4 gap-8">
        {/* Sidebar tabs */}
        <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} className="lg:col-span-1 space-y-2">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-xl text-sm font-bold transition-all border ${
                activeTab === key 
                  ? 'bg-white border-ink-200 text-ink-800 shadow-sm' 
                  : 'bg-transparent border-transparent text-ink-500 hover:bg-white/50 hover:text-ink-700'
              }`}
            >
              <Icon className={`w-4.5 h-4.5 ${activeTab === key ? 'text-primary-600' : ''}`} /> {label}
            </button>
          ))}
        </motion.div>

        {/* Content */}
        <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} className="lg:col-span-3">
          {/* ===== PROFILE TAB ===== */}
          {activeTab === 'profile' && (
            <div className="premium-card p-6 sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-800 mb-6">Profile Information</h2>

              {/* Avatar */}
              <div className="flex items-center gap-5 mb-6">
                <div className="relative">
                  <img src={avatarUrl} alt="Profile" className="w-24 h-24 rounded-2xl border-2 border-primary-100 shadow-sm" />
                  <button className="absolute -bottom-2 -right-2 w-9 h-9 bg-white text-ink-600 hover:text-primary-600 rounded-full flex items-center justify-center border border-ink-200 shadow-sm transition-colors">
                    <Camera className="w-4 h-4" />
                  </button>
                </div>
                <div>
                  <p className="font-extrabold text-ink-800 text-xl">{profileForm.name}</p>
                  <p className="text-sm font-medium text-ink-500 mt-0.5">{profileForm.email}</p>
                  <button className="text-xs font-bold text-primary-600 hover:text-primary-700 mt-2">Change photo</button>
                </div>
              </div>

              {/* Profile Making Status */}
              <div className="mb-6 p-4 rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-200/90 flex items-center justify-between shadow-sm">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold text-sm shadow-sm shrink-0">
                    ₹10
                  </div>
                  <div>
                    <p className="text-sm font-bold text-emerald-950">Verified Digital Health Profile</p>
                    <p className="text-xs text-emerald-700 font-medium">Profile Making Fee: <span className="font-bold text-emerald-900">₹10 Paid & Active</span></p>
                  </div>
                </div>
                <span className="badge-success text-xs font-bold px-3 py-1 bg-emerald-100 text-emerald-800 border border-emerald-200">Active</span>
              </div>

              <form onSubmit={handleProfileSave} className="space-y-5">
                <div className="grid sm:grid-cols-2 gap-5">
                  {[
                    { key: 'name' as const, label: 'Full Name', type: 'text', placeholder: 'Alex Johnson' },
                    { key: 'email' as const, label: 'Email Address', type: 'email', placeholder: 'alex@example.com' },
                    { key: 'phone' as const, label: 'Phone Number', type: 'tel', placeholder: '+1 234 567 8900' },
                    { key: 'dateOfBirth' as const, label: 'Date of Birth', type: 'date', placeholder: '' },
                    { key: 'bloodGroup' as const, label: 'Blood Group', type: 'text', placeholder: 'e.g. A+' },
                  ].map(({ key, label, type, placeholder }) => (
                    <div key={key} className="space-y-2">
                      <label className="text-sm font-bold text-ink-700">{label}</label>
                      <input
                        type={type}
                        value={profileForm[key]}
                        onChange={(e) => setProfileForm((p) => ({ ...p, [key]: e.target.value }))}
                        placeholder={placeholder}
                        className="premium-input w-full text-sm"
                      />
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-bold text-ink-700">Address</label>
                  <textarea
                    value={profileForm.address}
                    onChange={(e) => setProfileForm((p) => ({ ...p, address: e.target.value }))}
                    placeholder="Enter your full address..."
                    rows={2}
                    className="premium-input w-full text-sm resize-none"
                  />
                </div>

                <div className="pt-4 border-t border-ink-100">
                  <button type="submit" disabled={profileSaving} className="btn-primary w-full sm:w-auto px-8 flex items-center justify-center gap-2">
                    {profileSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : profileSaved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                    {profileSaved ? 'Saved!' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ===== SECURITY TAB ===== */}
          {activeTab === 'security' && (
            <div className="premium-card p-6 sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-800 mb-6">Change Password</h2>
              {passwordError && (
                <div className="mb-6 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm font-medium text-red-600 flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  {passwordError}
                </div>
              )}
              <form onSubmit={handlePasswordSave} className="space-y-5 max-w-md">
                {[
                  { key: 'current' as const, label: 'Current Password', showKey: 'current' as const },
                  { key: 'newPass' as const, label: 'New Password', showKey: 'new' as const },
                  { key: 'confirm' as const, label: 'Confirm New Password', showKey: 'confirm' as const },
                ].map(({ key, label, showKey }) => (
                  <div key={key} className="space-y-2">
                    <label className="text-sm font-bold text-ink-700">{label}</label>
                    <div className="relative">
                      <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-400" />
                      <input
                        type={showPasswords[showKey] ? 'text' : 'password'}
                        value={passwordForm[key]}
                        onChange={(e) => setPasswordForm((p) => ({ ...p, [key]: e.target.value }))}
                        placeholder="••••••••"
                        required
                        className="premium-input w-full pl-11 pr-11 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasswords((p) => ({ ...p, [showKey]: !p[showKey] }))}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600"
                      >
                        {showPasswords[showKey] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                ))}

                <button type="submit" disabled={passwordSaving} className="btn-primary w-full sm:w-auto px-8 flex items-center justify-center gap-2 mt-4">
                  {passwordSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : passwordSaved ? <CheckCircle className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  {passwordSaved ? 'Password Updated!' : 'Update Password'}
                </button>
              </form>

              {/* Security info */}
              <div className="mt-10 pt-8 border-t border-ink-100">
                <h3 className="text-lg font-bold text-ink-800 mb-5">Security Overview</h3>
                <div className="space-y-2">
                  {[
                    { label: 'Login Notifications', status: 'Enabled', action: 'Disable', positive: true },
                    { label: 'Active Sessions', status: '1 device', action: 'View All', positive: true },
                  ].map(({ label, status, action, positive }) => (
                    <div key={label} className="flex items-center justify-between p-4 bg-ink-50 rounded-xl border border-ink-100">
                      <div>
                        <p className="text-sm font-bold text-ink-700">{label}</p>
                        <p className={`text-xs font-semibold mt-0.5 ${positive ? 'text-emerald-600' : 'text-amber-600'}`}>{status}</p>
                      </div>
                      <button className="text-sm font-bold text-ink-600 hover:text-primary-600">{action}</button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Account Deletion Request */}
              <div className="mt-10 pt-8 border-t border-ink-100">
                <h3 className="text-lg font-bold text-ink-800 mb-2">Account Deletion</h3>
                <p className="text-xs text-ink-500 mb-4">
                  Submit a request to delete your patient account. Legally required payment and clinical records are retained per our{' '}
                  <Link href="/delete-account" className="text-primary-600 font-semibold hover:underline">
                    Account Deletion Policy
                  </Link>
                  .
                </p>
                {deletionStatus ? (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
                    {deletionStatus}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {deletionError && (
                      <p className="text-xs font-semibold text-red-600">{deletionError}</p>
                    )}
                    <button
                      type="button"
                      disabled={deletionSubmitting}
                      onClick={async () => {
                        if (!confirm('Submit an account deletion request for administrative review?')) return
                        setDeletionSubmitting(true)
                        setDeletionError('')
                        try {
                          const res = await authApi.requestAccountDeletion()
                          setDeletionStatus(res.data.message)
                        } catch {
                          setDeletionError('Could not submit deletion request. Please try again.')
                        } finally {
                          setDeletionSubmitting(false)
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm font-bold hover:bg-red-100 transition-colors disabled:opacity-50"
                    >
                      {deletionSubmitting ? 'Submitting Request...' : 'Request Account Deletion'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===== NOTIFICATIONS TAB ===== */}
          {activeTab === 'notifications' && (
            <div className="premium-card p-6 sm:p-8">
              <h2 className="text-xl font-extrabold text-ink-800 mb-6">Notification Preferences</h2>
              <div className="space-y-2">
                {(Object.entries(notifPrefs) as [keyof typeof notifPrefs, boolean][])
                  .filter(([key]) => CHAT_ENABLED || key !== 'newMessages')
                  .map(([key, enabled]) => {
                  const labels: Record<keyof typeof notifPrefs, { title: string; desc: string }> = {
                    appointmentReminders: { title: 'Appointment Reminders', desc: 'Get notified 24 hours and 1 hour before appointments' },
                    newMessages: { title: 'New Messages', desc: 'Notifications when doctors send you messages' },
                  }
                  const { title, desc } = labels[key]
                  return (
                    <div key={key} className="flex items-center justify-between p-4 hover:bg-ink-50 rounded-xl transition-colors">
                      <div className="pr-4">
                        <p className="text-sm font-bold text-ink-700">{title}</p>
                        <p className="text-xs font-medium text-ink-500 mt-0.5">{desc}</p>
                      </div>
                      <button
                        onClick={() => setNotifPrefs((p) => ({ ...p, [key]: !p[key] }))}
                        className={`relative shrink-0 w-12 h-6 rounded-full transition-colors ${enabled ? 'bg-primary-500' : 'bg-ink-200'}`}
                      >
                        <span className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${enabled ? 'translate-x-7' : 'translate-x-1'}`} />
                      </button>
                    </div>
                  )
                })}
              </div>
              <div className="pt-6 mt-4 border-t border-ink-100">
                <button className="btn-primary flex items-center justify-center gap-2 w-full sm:w-auto px-8">
                  <Save className="w-4 h-4" /> Save Preferences
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  )
}
