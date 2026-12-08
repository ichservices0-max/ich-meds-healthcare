'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { motion } from 'framer-motion'
import { Mail, Lock, Eye, EyeOff, Loader2, AlertCircle, Quote, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import api from '@/lib/api'

function isValidJwtToken(token: unknown): token is string {
  return typeof token === 'string' && token.split('.').length === 3 && token.length > 20
}

function removeStalePayUForms() {
  if (typeof document === 'undefined') return
  document.querySelectorAll('form[data-payu-checkout="true"]').forEach((el) => el.remove())
}

function submitFreshPayUForm(paymentUrl: string, fields: Record<string, unknown>) {
  removeStalePayUForms()
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = paymentUrl
  form.setAttribute('data-payu-checkout', 'true')
  Object.entries(fields).forEach(([name, value]) => {
    if (value === null || value === undefined) return
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = String(value)
    form.appendChild(input)
  })
  document.body.appendChild(form)
  form.submit()
}

export default function LoginPage() {
  const router = useRouter()
  const { login, completeLoginWithToken } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [statusNotice, setStatusNotice] = useState('')
  const [pendingRegToken, setPendingRegToken] = useState<string | null>(null)
  const [verificationPending, setVerificationPending] = useState(false)
  const actionInFlightRef = useRef(false)

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      removeStalePayUForms()
      if (event.persisted) {
        actionInFlightRef.current = false
        setIsLoading(false)
      }
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  async function handleCheckPendingStatus() {
    if (!pendingRegToken || actionInFlightRef.current || isLoading) return
    actionInFlightRef.current = true
    setIsLoading(true)
    setError('')
    setStatusNotice('')
    let navigating = false

    try {
      const res = await api.post(
        '/registration-payment/check-status',
        {},
        { headers: { Authorization: `Bearer ${pendingRegToken}` } }
      )
      const data = res.data

      if (data?.status === 'PAID' && isValidJwtToken(data?.token)) {
        completeLoginWithToken(data.token)
        if (typeof window !== 'undefined') {
          localStorage.removeItem('ICH Meds_reg_token')
        }
        navigating = true
        router.push('/dashboard')
        return
      }

      if (data?.status === 'FAILED' || data?.status === 'NOT_STARTED') {
        setVerificationPending(false)
        setStatusNotice('PayU confirmed the earlier attempt was not captured. You can now safely complete the ₹10 payment.')
        return
      }

      setVerificationPending(true)
      setStatusNotice(data?.message || 'Payment verification with PayU is still pending. Please check again shortly.')
    } catch (err: any) {
      if (err?.response?.data?.verificationPending) {
        setVerificationPending(true)
      }
      setError(err?.response?.data?.error || 'Could not verify payment status right now. Please try again shortly.')
    } finally {
      if (!navigating) {
        actionInFlightRef.current = false
        setIsLoading(false)
      }
    }
  }

  async function handlePayPendingRegistration() {
    if (!pendingRegToken || actionInFlightRef.current || isLoading || verificationPending) return
    actionInFlightRef.current = true
    setIsLoading(true)
    setError('')
    setStatusNotice('')
    let navigatingAway = false

    try {
      const res = await api.post(
        '/registration-payment/create-registration-payment',
        {},
        { headers: { Authorization: `Bearer ${pendingRegToken}` } }
      )
      const data = res.data
      if (data.alreadyPaid) {
        if (data.status === 'PAID' && isValidJwtToken(data.token)) {
          completeLoginWithToken(data.token)
          if (typeof window !== 'undefined') {
            localStorage.removeItem('ICH Meds_reg_token')
          }
          navigatingAway = true
          router.push('/dashboard')
          return
        }
        await login(email, password)
        navigatingAway = true
        router.push('/dashboard')
        return
      }
      if (
        data.paymentUrl &&
        data.fields &&
        typeof data.fields === 'object' &&
        (data.fields as Record<string, unknown>).txnid &&
        (data.fields as Record<string, unknown>).hash
      ) {
        navigatingAway = true
        submitFreshPayUForm(data.paymentUrl, data.fields as Record<string, unknown>)
      } else {
        setError('Could not initiate registration payment.')
      }
    } catch (err: any) {
      if (err?.response?.data?.verificationPending) {
        setVerificationPending(true)
      }
      setError(err?.response?.data?.error || 'Could not initiate registration payment.')
    } finally {
      if (!navigatingAway) {
        actionInFlightRef.current = false
        setIsLoading(false)
      }
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (actionInFlightRef.current || isLoading) return
    actionInFlightRef.current = true
    setError('')
    setStatusNotice('')
    setPendingRegToken(null)
    setVerificationPending(false)
    setIsLoading(true)
    let navigating = false

    try {
      await login(email, password)
      navigating = true
      router.push('/dashboard')
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: { message?: string; error?: string; code?: string; registrationToken?: string } }
      }
      if (
        errObj?.response?.status === 403 &&
        errObj?.response?.data?.code === 'REGISTRATION_PAYMENT_REQUIRED' &&
        errObj?.response?.data?.registrationToken
      ) {
        const regTok = errObj.response.data.registrationToken
        if (typeof window !== 'undefined') {
          localStorage.setItem('ICH Meds_reg_token', regTok)
        }
        setPendingRegToken(regTok)
      }
      const message =
        errObj?.response?.data?.message ||
        errObj?.response?.data?.error ||
        'Invalid credentials. Please try again.'
      setError(message)
    } finally {
      if (!navigating) {
        actionInFlightRef.current = false
        setIsLoading(false)
      }
    }
  }

  return (
    <div className="min-h-screen bg-surface-50 flex">
      {/* Left Image Section - Hidden on mobile */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-slate-950 overflow-hidden items-center justify-center p-12">
        <Image
          src="/images/ich_meds_logo.jpg"
          alt="ICH Meds"
          fill
          className="object-cover opacity-20"
          priority
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/90 to-slate-900/70" />
        
        <div className="relative z-10 max-w-lg">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
          >
            <Quote className="w-12 h-12 text-primary-300 mb-6 opacity-60 drop-shadow-md" />
            <h2 className="text-4xl font-display font-bold text-white mb-6 leading-tight drop-shadow-lg">
              "ICH Meds is not just about treating illness, it's about empowering wellness."
            </h2>
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center backdrop-blur-md border border-white/20">
                <span className="text-white font-black text-lg tracking-tight">ICH</span>
              </div>
              <div>
                <p className="text-white font-semibold">ICH Meds Portal</p>
                <p className="text-primary-200 text-sm">Your trusted medical companion</p>
              </div>
            </div>
          </motion.div>
        </div>
      </div>

      {/* Right Login Section */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-4 sm:p-8 relative">
        {/* Subtle background decoration */}
        <div className="absolute top-0 right-0 w-full h-full overflow-hidden pointer-events-none">
          <div className="absolute -top-40 -right-40 w-96 h-96 bg-primary-50 rounded-full blur-3xl opacity-60" />
          <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-electric-50 rounded-full blur-3xl opacity-60" />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className="premium-card w-full max-w-md p-8 sm:p-10 relative z-10"
        >
          {/* Logo - Mobile only */}
          <div className="flex lg:hidden items-center justify-center gap-3 mb-8">
            <div className="w-12 h-12 bg-gradient-to-br from-primary-600 to-primary-800 rounded-2xl flex items-center justify-center shadow-glow-indigo">
              <span className="text-white font-black text-base tracking-tight">ICH</span>
            </div>
            <div>
              <h1 className="text-2xl font-black text-ink-800 tracking-tight">ICH Meds</h1>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
          >
            <h2 className="text-2xl font-bold text-ink-700 mb-2">Welcome back</h2>
            <p className="text-ink-400 text-sm mb-8">Sign in to your account to continue</p>
          </motion.div>

          {/* Status / Error message */}
          {(error || statusNotice) && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`mb-6 space-y-3 rounded-xl px-4 py-3 border ${
                verificationPending
                  ? 'bg-amber-50 border-amber-200'
                  : error
                    ? 'bg-red-50 border-red-100'
                    : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertCircle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    verificationPending
                      ? 'text-amber-600'
                      : error
                        ? 'text-red-500'
                        : 'text-emerald-600'
                  }`}
                />
                <p
                  className={`text-sm ${
                    verificationPending
                      ? 'text-amber-800'
                      : error
                        ? 'text-red-700'
                        : 'text-emerald-800'
                  }`}
                >
                  {error || statusNotice}
                </p>
              </div>
              {pendingRegToken && verificationPending && (
                <button
                  type="button"
                  onClick={handleCheckPendingStatus}
                  disabled={isLoading}
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" /> Check Payment Status with PayU
                </button>
              )}
              {pendingRegToken && !verificationPending && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handlePayPendingRegistration}
                    disabled={isLoading}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4" /> Complete ₹10 Registration Payment
                  </button>
                  <button
                    type="button"
                    onClick={handleCheckPendingStatus}
                    disabled={isLoading}
                    className="w-full py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                  >
                    Check Previous Payment Status
                  </button>
                </div>
              )}
            </motion.div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Email field */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-ink-600">Email address</label>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-ink-300" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  className="premium-input pl-11"
                  autoComplete="email"
                />
              </div>
            </div>

            {/* Password field */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-ink-600">Password</label>
                <Link
                  href="/forgot-password"
                  className="text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-ink-300" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="premium-input pl-11 pr-11"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-300 hover:text-ink-500 transition-colors"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            {/* Submit button */}
            <motion.button
              type="submit"
              disabled={isLoading}
              whileTap={{ scale: 0.98 }}
              className="btn-primary w-full mt-8 flex items-center justify-center gap-2 py-3.5 text-[15px]"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Signing in...
                </>
              ) : (
                'Sign In'
              )}
            </motion.button>
          </form>

          {/* Divider */}
          <div className="relative mt-8 mb-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-ink-100" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-4 bg-white text-ink-400 font-medium">New to ICH Meds?</span>
            </div>
          </div>

          {/* Register link */}
          <Link 
            href="/register" 
            className="btn-secondary w-full flex items-center justify-center py-3.5 text-[15px]"
          >
            Create an account
          </Link>
        </motion.div>
      </div>
    </div>
  )
}
