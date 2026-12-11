import Link from 'next/link';
import { LEGAL_CONFIG } from '@/lib/legal';

export default function DeleteAccountPage() {
  return (
    <main className="min-h-screen bg-surface-50 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto bg-white border border-ink-100 rounded-2xl shadow-sm p-6 sm:p-10 space-y-8">
        <header className="border-b border-ink-100 pb-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-primary-600 bg-primary-50 px-3 py-1 rounded-full">
              {LEGAL_CONFIG.appName} Account Management
            </span>
            <span className="text-xs text-ink-400">Last updated: {LEGAL_CONFIG.lastUpdated}</span>
          </div>
          <h1 className="text-3xl font-extrabold text-ink-800 tracking-tight">Account Deletion Request</h1>
          <p className="text-sm text-ink-500">
            Instructions for patients and doctors to request deletion of their {LEGAL_CONFIG.appName} account and associated personal data.
          </p>
        </header>

        <section className="space-y-3">
          <h2 className="text-lg font-bold text-ink-800">1. How to Request Account Deletion</h2>
          <div className="space-y-2 text-sm text-ink-600">
            <p>
              <strong>Option A — In-App Request (Signed-In Users):</strong>
            </p>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <strong>Patients:</strong> Sign in at{' '}
                <Link href="/login" className="text-primary-600 font-semibold hover:underline">/login</Link>, open{' '}
                <strong>Settings &rarr; Security</strong>, and click <strong>Request Account Deletion</strong>.
              </li>
              <li>
                <strong>Doctors:</strong> Sign in at{' '}
                <Link href="/doctor/login" className="text-primary-600 font-semibold hover:underline">/doctor/login</Link>, open{' '}
                <strong>Profile</strong>, and click <strong>Request Account Deletion</strong>.
              </li>
            </ul>
            <p className="pt-2">
              <strong>Option B — External Request (Unable to Sign In):</strong> Contact our Support &amp; Grievance team using the channels listed on the{' '}
              <Link href="/support" className="text-primary-600 font-semibold hover:underline">
                Support &amp; Grievance page
              </Link>{' '}
              from your registered email address or phone number.
            </p>
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">2. What Happens Next</h2>
          <p className="text-sm text-ink-600">
            Submitting a deletion request records your request for administrative verification and processing. Your account is not immediately wiped by the request form alone; our team verifies account ownership, ensures no active pending settlement issues exist, and processes the deletion/anonymization request.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">3. Data Deleted vs. Legally Retained Records</h2>
          <ul className="list-disc pl-5 text-sm text-ink-600 space-y-1.5">
            <li>
              <strong>Deleted / Deactivated:</strong> Your login access, profile details, and active session tokens are deactivated or anonymized upon completion of the deletion request.
            </li>
            <li>
              <strong>Retained Where Legally Required:</strong> Payment transaction records (including PayU registration and appointment payment logs), tax/accounting records, and clinical/prescription or audit records required by applicable healthcare or financial laws may be retained for the statutory retention period.
            </li>
          </ul>
        </section>

        <footer className="pt-6 border-t border-ink-100 flex flex-wrap gap-4 text-xs font-semibold text-primary-600">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/terms" className="hover:underline">Terms &amp; Conditions</Link>
          <Link href="/support" className="hover:underline">Support &amp; Grievance</Link>
          <Link href="/login" className="hover:underline ml-auto">Back to Login</Link>
        </footer>
      </div>
    </main>
  );
}
