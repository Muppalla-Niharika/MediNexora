import Link from 'next/link';
import { BrandLogo } from '@/components/ui/primitives';
import { LanguageSwitcherCompact } from '@/components/i18n/LanguageSelector';
import { getServerI18n } from '@/lib/i18n/server';

export const metadata = { title: 'Terms of Use & Medical Disclaimer' };

export default async function TermsPage() {
  const { t } = await getServerI18n();
  return (
    <div className="min-h-screen bg-[#f8f6f2] text-[#102a43]">
      <header className="border-b border-[#e4dfd5] bg-[#faf8f4]">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4">
          <BrandLogo href="/" />
          <div className="flex items-center gap-3">
            <LanguageSwitcherCompact />
            <Link href="/" className="text-sm font-medium text-teal-800 hover:underline">
              {t('legal.backHome')}
            </Link>
          </div>
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-4xl space-y-6 px-4 py-10 text-[#334e68]">
        <h1 className="text-3xl font-bold text-[#102a43]">{t('legal.termsTitle')}</h1>

        <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h2 className="text-xl font-semibold">Medical Disclaimer</h2>
          <p className="text-sm leading-relaxed">
            MediNexora is a personal record-keeping tool only. It does <strong>not</strong> provide
            medical advice, diagnoses, prescriptions, or dosage recommendations. All health details,
            allergies, conditions, and medicine entries are patient-entered and may require
            verification by a qualified healthcare professional. In a medical emergency, contact
            local emergency services or visit the nearest hospital immediately.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">Web Push &amp; Reminder Limitations</h2>
          <p className="text-sm leading-relaxed">
            Browser-based Web Push notifications depend on device support, operating-system battery
            settings, internet connectivity, and granted notification permissions. Delivery cannot be
            guaranteed on every device at all times (for example, iOS requires installing the app to
            the Home Screen on iOS 16.4+). Always use a dedicated device alarm or clinical guidance
            for time-critical medications.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">Lifestyle Check-Ins</h2>
          <p className="text-sm leading-relaxed">
            Optional water, walking, morning, evening, night, and humorous reminders are provided
            purely as friendly daily nudges. They do not claim to treat, prevent, or cure any
            medical condition and are turned off by default.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">Account Responsibility</h2>
          <p className="text-sm leading-relaxed">
            Accounts are restricted to adults aged 18+ who accept responsibility for safeguarding
            their password, recovery codes, temporary sharing links, and any dependent minor
            profiles managed under their account. Each account permits up to two active devices at a
            time; inactive device sessions expire automatically after 30 days.
          </p>
        </section>
      </main>
    </div>
  );
}
