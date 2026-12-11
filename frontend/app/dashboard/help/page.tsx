'use client'

import { useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, Mail, ExternalLink, Search, ShieldCheck } from 'lucide-react'
import { LEGAL_CONFIG, UNCONFIGURED_LABEL } from '@/lib/legal'

interface FAQ {
  id: string
  question: string
  answer: string
  category: string
}

const FAQS: FAQ[] = [
  {
    id: 'f1',
    category: 'Appointments',
    question: 'How do I book an appointment with a doctor?',
    answer:
      'Navigate to "Find Doctors" in the sidebar, search for an approved specialist by specialty or city, and click "Book Appointment" on any doctor with an open clinic session. Select an available session, provide your contact number, and confirm your in-person booking.',
  },
  {
    id: 'f2',
    category: 'Appointments',
    question: 'Can I cancel an upcoming appointment?',
    answer:
      'Yes. Go to "Appointments" in the sidebar, locate your upcoming appointment, and click "Cancel". If you need a different time, you can book another open clinic session.',
  },
  {
    id: 'f3',
    category: 'Appointments',
    question: 'How does the Live Queue Tracker work?',
    answer:
      'For active in-person appointments, open the Live Queue Tracker from your dashboard or Appointments page to view your token number and real-time queue progress.',
  },
  {
    id: 'f4',
    category: 'Account & Security',
    question: 'How do I change my password or request account deletion?',
    answer:
      'Go to "Settings" in the sidebar and open the "Security" tab to update your password or submit an account deletion request. You can also view deletion instructions at any time on our Account Deletion page.',
  },
  {
    id: 'f5',
    category: 'Account & Security',
    question: 'How is my account information protected?',
    answer:
      'We use HTTPS/TLS encryption in transit, bcrypt password hashing, and role-based access controls. Video consultations, medical report uploads, and doctor-patient chat are currently disabled for the initial launch. See our Privacy Policy for full details.',
  },
  {
    id: 'f6',
    category: 'Payments',
    question: 'How does the ₹10 registration payment work?',
    answer:
      'New patient accounts require a one-time ₹10 Profile Making Charge processed through PayU before activating dashboard and booking access. Supported payment methods are provided on the PayU checkout page.',
  },
]

const CATEGORIES = ['All', ...Array.from(new Set(FAQS.map((f) => f.category)))]

export default function HelpPage() {
  const [openFaq, setOpenFaq] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [category, setCategory] = useState('All')

  const filtered = FAQS.filter((faq) => {
    const matchesSearch = searchQuery === '' ||
      faq.question.toLowerCase().includes(searchQuery.toLowerCase()) ||
      faq.answer.toLowerCase().includes(searchQuery.toLowerCase())
    const matchesCategory = category === 'All' || faq.category === category
    return matchesSearch && matchesCategory
  })

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="text-center py-8">
        <h1 className="text-4xl font-extrabold text-ink-800 mb-4 tracking-tight">How can we help?</h1>
        <p className="text-ink-500 text-lg mb-8 font-medium">Find answers to common questions about ICH Meds</p>
        <div className="relative max-w-xl mx-auto">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-ink-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search for answers..."
            className="premium-input w-full pl-14 py-4 text-base shadow-sm"
          />
        </div>
      </motion.div>

      {/* Category filter */}
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }} className="flex gap-2 flex-wrap justify-center">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-5 py-2.5 rounded-xl text-sm font-bold border transition-all shadow-sm ${
              category === cat 
                ? 'bg-ink-700 border-ink-700 text-white' 
                : 'bg-white border-ink-200 text-ink-600 hover:text-ink-800 hover:bg-ink-50 hover:border-ink-300'
            }`}
          >
            {cat}
          </button>
        ))}
      </motion.div>

      {/* FAQ accordion */}
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15 }} className="space-y-4 max-w-3xl mx-auto">
        {filtered.length === 0 ? (
          <div className="premium-card p-12 text-center">
            <Search className="w-12 h-12 text-ink-300 mx-auto mb-4" />
            <p className="text-ink-700 font-bold text-lg mb-1">No results found for &quot;{searchQuery}&quot;</p>
            <p className="text-ink-500">Try checking for typos or searching with different keywords.</p>
          </div>
        ) : (
          filtered.map((faq, idx) => (
            <motion.div
              key={faq.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.04 }}
              className={`premium-card overflow-hidden transition-all hover:border-ink-300 ${openFaq === faq.id ? 'border-primary-300 ring-4 ring-primary-50' : ''}`}
            >
              <button
                onClick={() => setOpenFaq(openFaq === faq.id ? null : faq.id)}
                className="w-full flex items-center justify-between p-5 sm:p-6 text-left focus:outline-none"
              >
                <div className="flex items-start gap-4">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-primary-700 bg-primary-50 px-2.5 py-1 rounded-md shrink-0 mt-0.5">
                    {faq.category}
                  </span>
                  <span className="font-bold text-ink-800 text-[15px] sm:text-base">{faq.question}</span>
                </div>
                <span className={`text-ink-400 ml-4 shrink-0 transition-transform duration-200 ${openFaq === faq.id ? 'rotate-180' : ''}`}>
                  <ChevronDown className="w-5 h-5" />
                </span>
              </button>
              <AnimatePresence>
                {openFaq === faq.id && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    <div className="px-5 sm:px-6 pb-6 pt-2">
                      <p className="text-ink-600 text-[15px] leading-relaxed border-t border-ink-100 pt-4">{faq.answer}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))
        )}
      </motion.div>

      {/* Contact support */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3 }}
        className="premium-card p-8 sm:p-10 text-center"
      >
        <h2 className="text-2xl font-extrabold text-ink-800 mb-2">Still need help?</h2>
        <p className="text-ink-500 font-medium mb-8">
          ICH Meds is not an emergency service. For urgent medical care, contact your local emergency services.
        </p>
        <div className="grid sm:grid-cols-2 gap-6">
          <div className="bg-white border border-ink-100 rounded-2xl p-6 text-center shadow-sm">
            <div className="w-14 h-14 border text-accent-600 bg-accent-50 border-accent-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Mail className="w-6 h-6" />
            </div>
            <p className="font-bold text-ink-800">Email Support</p>
            <a
              href={`mailto:${LEGAL_CONFIG.supportEmail}`}
              className="inline-block text-sm font-semibold text-primary-600 mt-1 mb-4 hover:underline break-all"
            >
              {LEGAL_CONFIG.supportEmail}
            </a>
          </div>
          <Link href="/support" className="bg-white border border-ink-100 rounded-2xl p-6 text-center transition-all shadow-sm group hover:border-primary-300">
            <div className="w-14 h-14 border text-primary-600 bg-primary-50 border-primary-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <p className="font-bold text-ink-800">Support &amp; Grievance</p>
            <p className="text-sm font-medium text-ink-500 mt-1 mb-4">View official contact &amp; legal pages</p>
            <span className="text-sm text-ink-700 font-bold inline-flex items-center gap-1.5 group-hover:text-primary-600 transition-colors">
              Open Support <ExternalLink className="w-3.5 h-3.5" />
            </span>
          </Link>
        </div>
        <div className="mt-6 pt-4 border-t border-ink-100 flex flex-wrap justify-center gap-4 text-xs font-semibold text-primary-600">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/terms" className="hover:underline">Terms &amp; Conditions</Link>
          <Link href="/delete-account" className="hover:underline">Account Deletion</Link>
          <Link href="/support" className="hover:underline">Support &amp; Grievance</Link>
        </div>
      </motion.div>
    </div>
  )
}
