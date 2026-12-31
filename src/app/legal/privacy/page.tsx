import Link from 'next/link';
import { BrandLogo } from '@/components/ui/primitives';
import { LanguageSwitcherCompact } from '@/components/i18n/LanguageSelector';
import { getServerI18n } from '@/lib/i18n/server';

export const metadata = { title: 'Privacy & Data Protection Notice' };

export default async function PrivacyPage() {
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
        <h1 className="text-3xl font-bold text-[#102a43]">{t('legal.privacyTitle')}</h1>
        <p className="text-sm text-slate-600">Notice version: 1.0 · Applies to medinexora.xyz</p>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">1. What Information We Collect</h2>
          <p className="text-sm leading-relaxed">
            When you create a MediNexora account, we collect the information you enter:
            account email address, hashed authentication credentials, patient profile details (name,
            date of birth, gender, blood group, optional phone number), emergency contacts, allergies,
            optional guardian-managed dependent profiles for minors aged 0–17, uploaded medical
            documents (PDF, JPG, JPEG, PNG, WebP), folders, notes, medicine reminders, appointments,
            active device session metadata, notification preferences, and the name,
            relationship, email address, and phone number of any caregivers you add.
          </p>
          <p className="text-sm leading-relaxed">
            We also keep technical details needed for security: your IP address, held for about one
            day to limit repeated attempts; a scrambled (hashed) form of the email used in failed logins,
            to lock password login after too many wrong passwords; a log of account activity such as logins and shares; and
            basic device details when someone opens a link you shared.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">2. Purpose &amp; Zero Tracking</h2>
          <p className="text-sm leading-relaxed">
            Your data is processed solely to provide your personal and family medical-record locker,
            send account security emails, display reminders you configure, and generate temporary
            sharing links you explicitly create. MediNexora does <strong>not</strong> run advertising,
            third-party behavioral tracking, profiling, or data resale.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">3. Storage Location &amp; Encryption</h2>
          <p className="text-sm leading-relaxed">
            Primary database, authentication, and private document storage are hosted in the{' '}
            <strong>Mumbai, India (ap-south-1)</strong> cloud region. Files are stored in private
            buckets with no public URLs. Data is encrypted in transit (HTTPS/TLS) and at rest
            (provider-managed AES-256 encryption). This is server-managed encryption, not
            zero-knowledge client-side end-to-end encryption.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">4. Guardian-Managed Profiles (Ages 0–17)</h2>
          <p className="text-sm leading-relaxed">
            Only adults aged 18 or older may register a MediNexora login account. Under India&apos;s
            Digital Personal Data Protection framework, minors under 18 require lawful parent or
            guardian consent. Parents or lawful guardians may maintain separate dependent profiles
            for children aged 0–17 within their adult account without creating separate child login
            credentials. For teens aged 15–17, guardians are encouraged to keep the teenager informed
            about stored records.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">5. Retention, Deletion &amp; Backups</h2>
          <p className="text-sm leading-relaxed">
            Deleted files and folders remain in your Recycle Bin for 30 days so you can restore or
            download them, after which automated cleanup removes both the stored file and database
            record. When you permanently delete your account, your profile, records, files, active
            sessions, and notification subscriptions are deleted from the live service, and you cannot
            undo this.
            Some activity log entries that no longer show your name or email may remain. An encrypted
            backup made before you deleted your account may still contain your data until that backup
            is removed.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">6. Your Rights &amp; Data Export</h2>
          <p className="text-sm leading-relaxed">
            You may view, edit, download your metadata export as JSON, download your stored files,
            disconnect active devices, withdraw notification consent, or permanently delete your
            account directly from Settings at any time.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-xl font-semibold text-slate-900">7. Companies That Process Data for Us</h2>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed">
            <li>
              <strong>Supabase</strong> stores your account, records, and files in Mumbai, India, and
              handles sign-in and account emails.
            </li>
            <li>
              <strong>Vercel</strong> runs the website from servers in Mumbai, India. Its worldwide
              network carries your request there, so parts of that journey can pass through other countries.
            </li>
            <li>
              <strong>Cloudflare Turnstile</strong> checks that signup, login, and password reset
              requests come from a person and not a bot. It receives technical details such as your IP
              address.
            </li>
            <li>
              <strong>Browser notification services</strong> from Google, Apple, Mozilla, or Microsoft
              deliver reminders if you turn them on.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}
