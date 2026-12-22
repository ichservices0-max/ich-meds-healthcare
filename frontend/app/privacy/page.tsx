import Link from 'next/link';
import { LEGAL_CONFIG, UNCONFIGURED_LABEL } from '@/lib/legal';

export default function PrivacyPolicyPage() {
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
          <h1 className="text-3xl font-extrabold text-ink-800 tracking-tight">Privacy Policy</h1>
          <p className="text-sm text-ink-500">
            This Privacy Policy explains how {LEGAL_CONFIG.appName} ({LEGAL_CONFIG.websiteUrl}) collects, uses, stores, and protects information for patients and doctors.
          </p>
        </header>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">1. Information We Collect</h2>
          <ul className="list-disc pl-5 text-sm text-ink-600 space-y-1.5">
            <li>
              <strong>Patient Account Information:</strong> Full name, email address, mobile phone number, and password (stored as a one-way cryptographic hash), plus optional profile fields you choose to add (date of birth, blood group, and residential address).
            </li>
            <li>
              <strong>Doctor Account &amp; Professional Information:</strong> Full name, email address, mobile phone number, password hash, medical registration number, qualifications, degree, years of experience, medical specialty, clinic name and address, city/state/country, consultation fee, and optional profile photo.
            </li>
            <li>
              <strong>Appointment &amp; Clinical Information:</strong> Selected doctor, clinic session, token number, appointment status, optional pre-check symptoms/notes voluntarily submitted for an appointment, and digital prescriptions issued by a treating doctor.
            </li>
            <li>
              <strong>Legacy Verification Documents:</strong> If a doctor previously uploaded verification documents under an earlier workflow, those files remain stored privately and are restricted to authorized administrative review. New doctor registrations do not require document uploads.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">2. Features Currently Disabled</h2>
          <p className="text-sm text-ink-600">
            For the initial launch, doctor–patient chat, medical report uploads, and video consultations are disabled. {LEGAL_CONFIG.appName} currently supports doctor discovery, in-person appointment booking, live queue token tracking, and appointment management.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">3. Payment Processing (PayU)</h2>
          <p className="text-sm text-ink-600">
            Patient and doctor registration on {LEGAL_CONFIG.appName} is free of charge. Where payments are processed through PayU (including historical or appointment transactions), {LEGAL_CONFIG.appName} stores transaction identifiers, payment status, and gateway verification metadata needed for reconciliation and auditability, and does not store raw debit/credit card numbers, CVVs, or UPI PINs.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">4. Infrastructure &amp; Third-Party Service Providers</h2>
          <ul className="list-disc pl-5 text-sm text-ink-600 space-y-1.5">
            <li><strong>Vercel:</strong> Hosts the web frontend application.</li>
            <li><strong>Railway:</strong> Hosts the backend API and real-time queue service.</li>
            <li><strong>Supabase (PostgreSQL):</strong> Stores application account, appointment, and payment records.</li>
            <li><strong>Google Cloud / Firebase:</strong> Used where configured for notification delivery, authentication helpers, and private object storage.</li>
            <li><strong>Google Gemini API:</strong> Used only when a doctor invokes optional prescription text extraction on an uploaded prescription image.</li>
            <li><strong>PayU:</strong> Processes patient registration and appointment payments.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">5. Data Access Controls &amp; Security Practices</h2>
          <p className="text-sm text-ink-600">
            Access to accounts and clinical records is restricted using role-based JSON Web Token (JWT) authentication (patient, doctor, and admin), HTTPS/TLS transport encryption, bcrypt password hashing, and short-lived signed URLs for authorized document access. No public directory listing or unauthenticated static access is permitted for stored medical records, prescriptions, or legacy chat/verification files.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">6. Retention &amp; Account Deletion Requests</h2>
          <p className="text-sm text-ink-600">
            You may submit an account deletion request from inside your signed-in account (Patient Settings or Doctor Profile) or review our public instructions on the{' '}
            <Link href="/delete-account" className="text-primary-600 font-semibold hover:underline">
              Account Deletion page
            </Link>
            . Certain payment, tax, and clinical/audit records may be retained where required by applicable law.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-bold text-ink-800">7. Contact &amp; Grievance Procedures</h2>
          <div className="bg-ink-50 border border-ink-100 rounded-xl p-4 text-sm text-ink-600 space-y-1">
            <p><strong>Operator / Legal Entity:</strong> {LEGAL_CONFIG.legalEntityName || UNCONFIGURED_LABEL}</p>
            <p><strong>Support Email:</strong> {LEGAL_CONFIG.supportEmail || UNCONFIGURED_LABEL}</p>
            <p><strong>Grievance Officer:</strong> {LEGAL_CONFIG.grievanceOfficerName || UNCONFIGURED_LABEL}</p>
            <p><strong>Grievance Email:</strong> {LEGAL_CONFIG.grievanceOfficerEmail || UNCONFIGURED_LABEL}</p>
          </div>
          <p className="text-sm text-ink-600">
            For full contact and grievance details, visit our{' '}
            <Link href="/support" className="text-primary-600 font-semibold hover:underline">
              Support &amp; Grievance page
            </Link>
            .
          </p>
        </section>

        <footer className="pt-6 border-t border-ink-100 flex flex-wrap gap-4 text-xs font-semibold text-primary-600">
          <Link href="/terms" className="hover:underline">Terms &amp; Conditions</Link>
          <Link href="/delete-account" className="hover:underline">Account Deletion</Link>
          <Link href="/support" className="hover:underline">Support &amp; Grievance</Link>
          <Link href="/login" className="hover:underline ml-auto">Back to Login</Link>
        </footer>
      </div>
    </main>
  );
}
