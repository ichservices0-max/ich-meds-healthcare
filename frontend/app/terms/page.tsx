import Link from 'next/link';
import { LEGAL_CONFIG } from '@/lib/legal';

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-surface-50 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto bg-white border border-ink-100 rounded-2xl shadow-sm p-6 sm:p-10 space-y-8">
        <header className="border-b border-ink-100 pb-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-primary-600 bg-primary-50 px-3 py-1 rounded-full">
              {LEGAL_CONFIG.appName} Legal
            </span>
            <span className="text-xs text-ink-400">Last updated: {LEGAL_CONFIG.lastUpdated}</span>
          </div>
          <h1 className="text-3xl font-extrabold text-ink-800 tracking-tight">Terms and Conditions</h1>
          <p className="text-sm text-ink-500">
            These Terms govern access to and use of {LEGAL_CONFIG.appName} ({LEGAL_CONFIG.websiteUrl}) by patients and doctors.
          </p>
        </header>

        <section className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-1.5">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-red-800">
            Medical &amp; Emergency Disclaimer
          </h2>
          <p className="text-sm text-red-900">
            {LEGAL_CONFIG.appName} helps users discover doctors and book clinic appointments. It does <strong>not</strong> provide medical advice, diagnosis, or emergency medical services. If you experience a medical emergency, immediately contact your local emergency services or go to the nearest hospital emergency department.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">1. Account Responsibilities</h2>
          <p className="text-sm text-ink-600">
            You must provide accurate, truthful registration information and keep your login credentials confidential. You are responsible for all activity under your account. Accounts found to contain false information or misuse may be suspended or blocked by administrators.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">2. Doctor Applications &amp; Manual Review</h2>
          <p className="text-sm text-ink-600">
            Doctor registration is free of charge with no membership or subscription fees. New doctor applications enter a <code>PENDING</code> state and require manual administrative review and approval before appearing in public patient search results. Doctors must provide an accurate medical registration number and professional details.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">3. Appointments, Published Sessions &amp; Availability</h2>
          <p className="text-sm text-ink-600">
            Patients may book available slots in published future doctor clinic sessions. A doctor&apos;s real-time Online/Offline indicator reflects active platform login status and is independent of published clinic session availability. Patients may cancel upcoming appointments through the dashboard prior to consultation.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">4. Account Registration</h2>
          <p className="text-sm text-ink-600">
            Creating a patient or doctor account on {LEGAL_CONFIG.appName} is free of charge. Patient accounts gain immediate access to the patient dashboard upon registration, while doctor accounts remain subject to administrative verification and approval.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">5. Platform Limitations</h2>
          <p className="text-sm text-ink-600">
            {LEGAL_CONFIG.appName} acts as a scheduling and coordination platform between patients and independent doctors. Doctors are solely responsible for their clinical judgment, consultation services, and adherence to applicable medical regulations. For the initial launch, video consultations, medical report uploads, and in-app chat are disabled.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">6. Complaints &amp; Dispute Contact</h2>
          <p className="text-sm text-ink-600">
            If you have a complaint, payment dispute, or grievance, please use the contact details listed on our{' '}
            <Link href="/support" className="text-primary-600 font-semibold hover:underline">
              Support &amp; Grievance page
            </Link>
            .
          </p>
        </section>

        <footer className="pt-6 border-t border-ink-100 flex flex-wrap gap-4 text-xs font-semibold text-primary-600">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/delete-account" className="hover:underline">Account Deletion</Link>
          <Link href="/support" className="hover:underline">Support &amp; Grievance</Link>
          <Link href="/login" className="hover:underline ml-auto">Back to Login</Link>
        </footer>
      </div>
    </main>
  );
}
