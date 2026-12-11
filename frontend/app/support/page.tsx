import Link from 'next/link';
import { LEGAL_CONFIG, UNCONFIGURED_LABEL } from '@/lib/legal';

export default function SupportPage() {
  const hasMissingFields =
    !LEGAL_CONFIG.legalEntityName ||
    !LEGAL_CONFIG.supportEmail ||
    !LEGAL_CONFIG.grievanceOfficerName ||
    !LEGAL_CONFIG.grievanceOfficerEmail;

  return (
    <main className="min-h-screen bg-surface-50 py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto bg-white border border-ink-100 rounded-2xl shadow-sm p-6 sm:p-10 space-y-8">
        <header className="border-b border-ink-100 pb-6 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-primary-600 bg-primary-50 px-3 py-1 rounded-full">
            {LEGAL_CONFIG.appName} Support
          </span>
          <h1 className="text-3xl font-extrabold text-ink-800 tracking-tight">Support &amp; Grievance Redressal</h1>
          <p className="text-sm text-ink-500">
            Contact channels for technical support, appointment inquiries, privacy requests, and regulatory grievances.
          </p>
        </header>

        <section className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-1.5">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-red-800">
            Not an Emergency Medical Service
          </h2>
          <p className="text-sm text-red-900">
            {LEGAL_CONFIG.appName} helps users find doctors and book appointments. For urgent medical emergencies, contact your local emergency services or visit the nearest hospital immediately.
          </p>
        </section>

        {hasMissingFields && (
          <section className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900">
            <strong>Launch Configuration Notice:</strong> One or more official contact or Grievance Officer fields have not yet been configured in environment variables and must be supplied before public launch.
          </section>
        )}

        <section className="grid sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-ink-100 bg-ink-50 space-y-1.5">
            <h2 className="text-sm font-bold text-ink-800 uppercase tracking-wide">General &amp; Technical Support</h2>
            <p className="text-sm text-ink-600">
              <strong>Legal Entity:</strong> {LEGAL_CONFIG.legalEntityName || UNCONFIGURED_LABEL}
            </p>
            <p className="text-sm text-ink-600">
              <strong>Support Email:</strong>{' '}
              <a href={`mailto:${LEGAL_CONFIG.supportEmail}`} className="text-primary-600 font-semibold hover:underline break-words inline-block max-w-full">
                {LEGAL_CONFIG.supportEmail}
              </a>
            </p>
            <p className="text-sm text-ink-600">
              <strong>Business Address:</strong> {LEGAL_CONFIG.businessAddress || UNCONFIGURED_LABEL}
            </p>
          </div>

          <div className="p-4 rounded-xl border border-ink-100 bg-ink-50 space-y-1.5">
            <h2 className="text-sm font-bold text-ink-800 uppercase tracking-wide">Grievance Officer</h2>
            <p className="text-sm text-ink-600">
              <strong>Name:</strong> {LEGAL_CONFIG.grievanceOfficerName || UNCONFIGURED_LABEL}
            </p>
            <p className="text-sm text-ink-600">
              <strong>Email:</strong> {LEGAL_CONFIG.grievanceOfficerEmail || UNCONFIGURED_LABEL}
            </p>
          </div>
        </section>

        <footer className="pt-6 border-t border-ink-100 flex flex-wrap gap-4 text-xs font-semibold text-primary-600">
          <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
          <Link href="/terms" className="hover:underline">Terms &amp; Conditions</Link>
          <Link href="/delete-account" className="hover:underline">Account Deletion</Link>
          <Link href="/login" className="hover:underline ml-auto">Back to Login</Link>
        </footer>
      </div>
    </main>
  );
}
