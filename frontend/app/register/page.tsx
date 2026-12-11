'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Heart, User, Mail, Phone, Lock, Eye, EyeOff, Loader2, AlertCircle,
  CheckCircle, Quote, ArrowLeft, ArrowRight, ShieldCheck
} from 'lucide-react'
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
  const paymentForm = document.createElement('form')
  paymentForm.method = 'POST'
  paymentForm.action = paymentUrl
  paymentForm.setAttribute('data-payu-checkout', 'true')

  Object.entries(fields).forEach(([name, value]) => {
    if (value === null || value === undefined) return
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = String(value)
    paymentForm.appendChild(input)
  })

  document.body.appendChild(paymentForm)
  paymentForm.submit()
}

export default function RegisterPage() {
  const router = useRouter()
  const { register, login, completeLoginWithToken } = useAuth()
  const [step, setStep] = useState<'details' | 'payment'>('details')
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    mobile: '',
    password: '',
    confirmPassword: '',
  })
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [registrationCompleted, setRegistrationCompleted] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [verificationPending, setVerificationPending] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [error, setError] = useState('')
  const [agreed, setAgreed] = useState(false)
  const paymentInFlightRef = useRef(false)

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      removeStalePayUForms()
      if (event.persisted) {
        paymentInFlightRef.current = false
        setIsLoading(false)
      }
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  function handleChange(field: keyof typeof formData) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = e.target.value
      setFormData((prev) => ({ ...prev, [field]: nextVal }))
      if (field === 'email' && registeredEmail && nextVal.trim().toLowerCase() !== registeredEmail) {
        setRegistrationCompleted(false)
      }
      setError('')
      setStatusMessage('')
    }
  }

  function validatePassword(password: string): string | null {
    if (password.length < 6) return 'Password must be at least 6 characters'
    return null
  }

  function handleProceedToPayment(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setStatusMessage('')

    if (!formData.name || !formData.email || !formData.mobile || !formData.password) {
      setError('Please fill in all required fields')
      return
    }

    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match')
      return
    }

    if (!agreed) {
      setError('You must agree to the Terms of Service and Privacy Policy')
      return
    }

    const passwordError = validatePassword(formData.password)
    if (passwordError) {
      setError(passwordError)
      return
    }

    if (!/^\d{10}$/.test(formData.mobile.replace(/\s/g, ''))) {
      setError('Please enter a valid 10-digit mobile number')
      return
    }

    // Move to ₹10 Payment Step
    setStep('payment')
  }

  async function handleCheckPendingStatus() {
    if (paymentInFlightRef.current || isLoading) return
    const regToken = typeof window !== 'undefined' ? localStorage.getItem('ICH Meds_reg_token') : null
    if (!regToken) {
      setError('Session expired. Please sign in to verify your payment status.')
      return
    }

    paymentInFlightRef.current = true
    setIsLoading(true)
    setError('')
    setStatusMessage('')
    let navigating = false

    try {
      const res = await api.post(
        '/registration-payment/check-status',
        {},
        { headers: { Authorization: `Bearer ${regToken}` } }
      )
      const data = res.data

      if (data?.status === 'PAID' && isValidJwtToken(data?.token)) {
        completeLoginWithToken(data.token)
        localStorage.removeItem('ICH Meds_reg_token')
        navigating = true
        router.push('/dashboard')
        return
      }

      if (data?.status === 'FAILED' || data?.status === 'NOT_STARTED') {
        setVerificationPending(false)
        setStatusMessage('PayU confirmed the previous attempt was not captured. You may safely start a new ₹10 payment.')
        return
      }

      setVerificationPending(true)
      setStatusMessage(
        data?.message || 'Payment verification is still in progress with PayU. Please wait and check again shortly.'
      )
    } catch (err: unknown) {
      const errData = (err as { response?: { data?: { error?: string; message?: string; verificationPending?: boolean } } })?.response?.data
      if (errData?.verificationPending) {
        setVerificationPending(true)
      }
      setError(errData?.error || errData?.message || 'Could not verify payment status right now. Please try checking again shortly.')
    } finally {
      if (!navigating) {
        paymentInFlightRef.current = false
        setIsLoading(false)
      }
    }
  }

  async function handleCompletePaymentAndRegister() {
    if (paymentInFlightRef.current || isLoading || verificationPending) return
    paymentInFlightRef.current = true
    setError('')
    setStatusMessage('')
    setIsLoading(true)
    let navigatingAway = false

    try {
      const normalizedEmail = formData.email.trim().toLowerCase()
      let regToken = typeof window !== 'undefined' ? localStorage.getItem('ICH Meds_reg_token') : null

      if (!registrationCompleted || registeredEmail !== normalizedEmail) {
        try {
          const result = await register({
            name: formData.name,
            email: formData.email,
            mobile: formData.mobile,
            password: formData.password,
          })
          regToken = result?.registrationToken || regToken
        } catch (registrationError: unknown) {
          const errObj = registrationError as {
            response?: {
              status?: number
              data?: { error?: string; message?: string; code?: string; registrationToken?: string }
            }
          }

          const errorMessage =
            errObj.response?.data?.error ||
            errObj.response?.data?.message ||
            ''

          if (
            errObj.response?.status === 409 &&
            /email is already registered/i.test(errorMessage)
          ) {
            try {
              await login(formData.email, formData.password)
              // Already paid & logged in via verified backend JWT
              navigatingAway = true
              router.push('/dashboard')
              return
            } catch (loginErr: unknown) {
              const loginErrObj = loginErr as {
                response?: { status?: number; data?: { code?: string; registrationToken?: string } }
              }
              if (
                loginErrObj.response?.status === 403 &&
                loginErrObj.response?.data?.code === 'REGISTRATION_PAYMENT_REQUIRED' &&
                loginErrObj.response?.data?.registrationToken
              ) {
                regToken = loginErrObj.response.data.registrationToken
                if (typeof window !== 'undefined') {
                  localStorage.setItem('ICH Meds_reg_token', regToken)
                }
              } else {
                throw loginErr
              }
            }
          } else {
            throw registrationError
          }
        }

        setRegisteredEmail(normalizedEmail)
        setRegistrationCompleted(true)
      }

      // Request a fresh server-generated PayU checkout payload (reconciles any earlier attempt first).
      const response = await api.post(
        '/registration-payment/create-registration-payment',
        {},
        regToken ? { headers: { Authorization: `Bearer ${regToken}` } } : undefined
      )
      const data = response.data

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
        navigatingAway = true
        router.push('/login')
        return
      }

      if (
        !data.paymentUrl ||
        !data.fields ||
        typeof data.fields !== 'object' ||
        !(data.fields as Record<string, unknown>).txnid ||
        !(data.fields as Record<string, unknown>).hash
      ) {
        throw new Error('The payment service returned an invalid checkout response.')
      }

      // Keep button locked while browser submits fresh server-generated fields to PayU.
      navigatingAway = true
      submitFreshPayUForm(data.paymentUrl, data.fields as Record<string, unknown>)
    } catch (err: unknown) {
      const errData = (err as {
        response?: {
          data?: {
            message?: string
            error?: string
            verificationPending?: boolean
          }
        }
      })?.response?.data

      if (errData?.verificationPending) {
        setVerificationPending(true)
      }

      const message =
        errData?.message ||
        errData?.error ||
        (err instanceof Error ? err.message : 'Registration or payment initiation failed. Please try again.')
      setError(message)
    } finally {
      if (!navigatingAway) {
        paymentInFlightRef.current = false
        setIsLoading(false)
      }
    }
  }
  const passwordStrength = (() => {
    const p = formData.password
    if (!p) return null
    let score = 0
    if (p.length >= 8) score++
    if (/[A-Z]/.test(p)) score++
    if (/[0-9]/.test(p)) score++
    if (/[^A-Za-z0-9]/.test(p)) score++
    if (score <= 1) return { label: 'Weak', color: 'bg-red-500', width: '25%' }
    if (score === 2) return { label: 'Fair', color: 'bg-yellow-500', width: '50%' }
    if (score === 3) return { label: 'Good', color: 'bg-blue-500', width: '75%' }
    return { label: 'Strong', color: 'bg-emerald-500', width: '100%' }
  })()

  const fields = [
    { key: 'name' as const, label: 'Full Name', type: 'text', placeholder: 'Alex Johnson', Icon: User, autoComplete: 'name' },
    { key: 'email' as const, label: 'Email address', type: 'email', placeholder: 'you@example.com', Icon: Mail, autoComplete: 'email' },
    { key: 'mobile' as const, label: 'Mobile Number', type: 'tel', placeholder: '9876543210', Icon: Phone, autoComplete: 'tel' },
  ]

  return (
    <div className="min-h-screen bg-surface-50 flex">
      {/* Right Image Section */}
      <div className="hidden lg:flex lg:w-1/2 relative bg-slate-950 overflow-hidden items-center justify-center p-12 order-2">
        <Image
          src="/images/hospital_hero.png"
          alt="Modern Hospital"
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
            <Quote className="w-12 h-12 text-electric-300 mb-6 opacity-60 drop-shadow-md" />
            <h2 className="text-4xl font-display font-bold text-white mb-6 leading-tight drop-shadow-lg">
              "Healing is a matter of time, but it is sometimes also a matter of opportunity."
            </h2>
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-white/10 flex items-center justify-center backdrop-blur-md border border-white/20">
                <Heart className="w-6 h-6 text-white" fill="white" />
              </div>
              <div>
                <p className="text-white font-semibold">Join ICH Meds</p>
                <p className="text-electric-200 text-sm">Take control of your wellbeing today</p>
              </div>
            </div>
          </motion.div>
        </div>
      </div>

      {/* Left Form Section */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-4 sm:p-8 relative order-1">
        <div className="absolute top-0 right-0 w-full h-full overflow-hidden pointer-events-none">
          <div className="absolute top-1/4 -left-40 w-96 h-96 bg-primary-50 rounded-full blur-3xl opacity-60" />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
          className="w-full max-w-md relative z-10"
        >
          {/* Logo */}
          <div className="flex items-center gap-3 mb-6">
            <Link href="/" className="w-10 h-10 bg-gradient-hero rounded-xl flex items-center justify-center shadow-glow-indigo hover:scale-105 transition-transform">
              <Heart className="w-5 h-5 text-white" fill="white" />
            </Link>
            <div>
              <h1 className="text-xl font-bold text-ink-700 leading-tight">ICH Meds</h1>
              <p className="text-xs text-ink-400">Patient Portal</p>
            </div>
          </div>

          {/* Stepper indicator */}
          <div className="flex items-center justify-between mb-6 bg-white p-2 rounded-xl border border-ink-100 shadow-sm">
            <div className={`flex items-center gap-2 text-xs font-bold ${step === 'details' ? 'text-primary-600' : 'text-ink-400'}`}>
              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${step === 'details' ? 'bg-primary-600 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
                {step === 'payment' ? '✓' : '1'}
              </span>
              Patient Info
            </div>
            <div className="w-8 h-0.5 bg-ink-200" />
            <div className={`flex items-center gap-2 text-xs font-bold ${step === 'payment' ? 'text-emerald-600' : 'text-ink-400'}`}>
              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${step === 'payment' ? 'bg-emerald-600 text-white' : 'bg-ink-100 text-ink-500'}`}>
                2
              </span>
              Profile Fee (₹10)
            </div>
          </div>

          {/* Status Notice Banner */}
          {statusMessage && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`mb-6 flex items-start gap-2 rounded-xl px-4 py-3 border ${
                verificationPending
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <CheckCircle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  verificationPending ? 'text-amber-600' : 'text-emerald-600'
                }`}
              />
              <p
                className={`text-sm ${
                  verificationPending ? 'text-amber-800' : 'text-emerald-800'
                }`}
              >
                {statusMessage}
              </p>
            </motion.div>
          )}

          {/* Error Banner */}
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`mb-6 flex items-start gap-2 rounded-xl px-4 py-3 border ${
                verificationPending
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-red-50 border-red-100'
              }`}
            >
              <AlertCircle
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  verificationPending ? 'text-amber-600' : 'text-red-500'
                }`}
              />
              <p
                className={`text-sm ${
                  verificationPending ? 'text-amber-800' : 'text-red-700'
                }`}
              >
                {error}
              </p>
            </motion.div>
          )}

          <AnimatePresence mode="wait">
            {/* STEP 1: PATIENT DETAILS */}
            {step === 'details' && (
              <motion.div
                key="step-details"
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
              >
                <h2 className="text-2xl font-display font-bold text-ink-800 mb-1">Create your profile</h2>
                <p className="text-ink-500 text-sm mb-6">Enter your details to initiate digital patient registration</p>

                <form onSubmit={handleProceedToPayment} className="space-y-4">
                  {fields.map(({ key, label, type, placeholder, Icon, autoComplete }) => (
                    <div key={key} className="space-y-1.5">
                      <label className="text-sm font-semibold text-ink-600">{label}</label>
                      <div className="relative">
                        <Icon className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-ink-300" />
                        <input
                          type={type}
                          value={formData[key]}
                          onChange={handleChange(key)}
                          placeholder={placeholder}
                          required
                          className="premium-input pl-11"
                          autoComplete={autoComplete}
                        />
                      </div>
                    </div>
                  ))}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Password */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold text-ink-600">Password</label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-300" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={formData.password}
                          onChange={handleChange('password')}
                          placeholder="Min 6 chars"
                          required
                          className="premium-input pl-10 pr-10 text-sm"
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-ink-300 hover:text-ink-500 transition-colors"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Confirm Password */}
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold text-ink-600">Confirm Password</label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-300" />
                        <input
                          type={showConfirm ? 'text' : 'password'}
                          value={formData.confirmPassword}
                          onChange={handleChange('confirmPassword')}
                          placeholder="Re-enter password"
                          required
                          className="premium-input pl-10 pr-10 text-sm"
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirm(!showConfirm)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-ink-300 hover:text-ink-500 transition-colors"
                        >
                          {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                        {formData.confirmPassword && formData.password === formData.confirmPassword && (
                          <CheckCircle className="absolute right-10 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-emerald-500 bg-white" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Password strength indicator */}
                  {passwordStrength && (
                    <div className="space-y-1 mt-1 pb-1">
                      <div className="flex gap-1 h-1.5">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${passwordStrength.color}`}
                          style={{ width: passwordStrength.width, maxWidth: '100%' }}
                        />
                        <div className="h-full flex-1 bg-ink-100 rounded-full" />
                      </div>
                      <p className="text-xs text-ink-400 font-medium">
                        Strength: <span className="font-bold">{passwordStrength.label}</span>
                      </p>
                    </div>
                  )}

                  {/* Profile Fee Notice Banner */}
                  <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-200/90 rounded-2xl p-3.5 flex items-center justify-between shadow-sm">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white font-extrabold text-base flex items-center justify-center shadow-sm shrink-0">
                        ₹10
                      </div>
                      <div>
                        <p className="text-xs font-bold text-emerald-950 uppercase tracking-wide">One-Time Profile Making Charge</p>
                        <p className="text-[11.5px] text-emerald-700 font-medium">Payable next before activating your health profile</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-200/70 text-emerald-800 px-2 py-0.5 rounded-full shrink-0">
                      ₹10
                    </span>
                  </div>

                  <div className="flex items-start pt-1 pb-2">
                    <input
                      id="terms"
                      type="checkbox"
                      checked={agreed}
                      onChange={(e) => setAgreed(e.target.checked)}
                      className="w-4 h-4 mt-1 border-surface-300 rounded text-primary focus:ring-primary cursor-pointer shrink-0"
                    />
                    <label htmlFor="terms" className="ml-2 text-xs text-ink-500 leading-relaxed select-none cursor-pointer">
                      I agree to the{' '}
                      <Link href="/terms" target="_blank" rel="noopener noreferrer" className="text-primary-600 font-medium hover:underline">
                        Terms
                      </Link>{' '}
                      &amp;{' '}
                      <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="text-primary-600 font-medium hover:underline">
                        Privacy Policy
                      </Link>{' '}
                      and consent to digital record processing.
                    </label>
                  </div>

                  <motion.button
                    type="submit"
                    whileTap={{ scale: 0.98 }}
                    className="btn-primary w-full flex items-center justify-center gap-2 py-3.5 mt-2 text-sm font-bold shadow-glow-indigo"
                  >
                    Proceed to Profile Fee (₹10) <ArrowRight className="w-4 h-4" />
                  </motion.button>
                </form>
              </motion.div>
            )}

            {/* STEP 2: ONE-TIME PROFILE CHARGE PAYMENT */}
            {step === 'payment' && (
              <motion.div
                key="step-payment"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                className="space-y-5"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-2xl font-display font-bold text-ink-800">Profile Making Charge</h2>
                    <p className="text-ink-500 text-xs mt-0.5">One-time registration fee to activate digital patient profile</p>
                  </div>
                  <button
                    onClick={() => setStep('details')}
                    className="text-xs font-bold text-ink-500 hover:text-ink-800 flex items-center gap-1 bg-ink-100 hover:bg-ink-200 px-3 py-1.5 rounded-lg transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                </div>

                {/* Profile Summary Card */}
                <div className="bg-white border border-ink-100 rounded-2xl p-4 shadow-sm space-y-2.5">
                  <div className="flex items-center justify-between text-xs pb-2 border-b border-ink-100">
                    <span className="text-ink-400">Patient Name</span>
                    <span className="text-ink-800 font-bold">{formData.name}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs pb-2 border-b border-ink-100">
                    <span className="text-ink-400">Mobile Number</span>
                    <span className="text-ink-800 font-bold">+91 {formData.mobile}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs pb-2 border-b border-ink-100">
                    <span className="text-ink-400">Profile Registration Fee</span>
                    <span className="text-ink-800 font-bold">₹10.00</span>
                  </div>
                  <div className="flex items-center justify-between text-sm pt-1">
                    <span className="text-ink-700 font-extrabold">Total Amount to Pay</span>
                    <span className="text-emerald-600 font-black text-lg">₹10</span>
                  </div>
                </div>

                {/* Secure PayU Checkout Information */}
                <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                    <ShieldCheck className="w-5 h-5 text-emerald-600" />
                    Secure payment powered by PayU
                  </div>
                  <p className="text-xs text-emerald-900 leading-relaxed">
                    Continue to PayU's secure checkout to pay the one-time ₹10 registration fee.
                    Available payment methods will be displayed by PayU.
                  </p>
                  <p className="text-[11px] text-emerald-800 font-medium">
                    Your patient account will be activated after the payment is verified by ICH Meds.
                  </p>
                </div>
                {/* Final Confirmation Action */}
                {verificationPending ? (
                  <div className="space-y-3">
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 leading-relaxed">
                      <strong>Payment Verification Pending:</strong> Your previous payment attempt is being reconciled with PayU. Please do not submit another ₹10 payment until verification finishes.
                    </div>
                    <motion.button
                      type="button"
                      onClick={handleCheckPendingStatus}
                      disabled={isLoading}
                      whileTap={{ scale: 0.98 }}
                      className="w-full py-4 bg-amber-600 hover:bg-amber-700 text-white font-extrabold rounded-2xl shadow-lg flex items-center justify-center gap-2 text-sm transition-all disabled:opacity-50"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          Checking Status with PayU...
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-5 h-5" /> Check Payment Status
                        </>
                      )}
                    </motion.button>
                  </div>
                ) : (
                  <motion.button
                    type="button"
                    onClick={handleCompletePaymentAndRegister}
                    disabled={isLoading}
                    whileTap={{ scale: 0.98 }}
                    className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-2xl shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 text-sm transition-all disabled:opacity-50"
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        Verifying ₹10 Payment & Creating Profile...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-5 h-5" /> Pay ₹10 & Activate My Profile
                      </>
                    )}
                  </motion.button>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="mt-8 text-center text-[15px] text-ink-500">
            Already have an account?{' '}
            <Link href="/login" className="text-primary-600 hover:text-primary-700 font-semibold transition-colors">
              Sign in here
            </Link>
          </div>
        </motion.div>
      </div>
    </div>
  )
}
