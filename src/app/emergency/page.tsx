import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { BrandLogo, ServiceWorkerRegistrar } from '@/components/ui/primitives';
import { LanguageSwitcherCompact } from '@/components/i18n/LanguageSelector';
import { getServerI18n } from '@/lib/i18n/server';
import { EmergencyDirectoryClient } from '@/components/features/EmergencyDirectoryClient';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Emergency Helpline Directory',
  description:
    'Quick access to verified country-specific emergency numbers without signing in.',
};

export default async function EmergencyPage() {
  const { t } = await getServerI18n();
  // Gracefully load the signed-in user's emergency contacts under RLS when authenticated.
  // Public unauthenticated visitors continue to get the full helpline directory immediately.
  let savedContacts: Array<{ id: string; full_name: string; relationship: string; phone: string }> = [];
  let profileName: string | null = null;
  let signedIn = false;

  try {
    const auth = await getActiveAuthContext();
    if (auth && auth.activeProfileId) {
      signedIn = true;
      const supabase = await createServerSupabase();
      const [{ data: prof }, { data: contacts }] = await Promise.all([
        supabase
          .from('patient_profiles')
          .select('full_name')
          .eq('id', auth.activeProfileId)
          .eq('owner_user_id', auth.userId)
          .maybeSingle(),
        supabase
          .from('emergency_contacts')
          .select('id, full_name, relationship, phone')
          .eq('owner_user_id', auth.userId)
          .eq('patient_profile_id', auth.activeProfileId),
      ]);
      profileName = prof?.full_name ?? null;
      savedContacts = contacts ?? [];
    }
  } catch {
    // Public fallback — never block emergency helpline numbers on auth/env errors
  }

  return (
    <div className="min-h-screen bg-[#f8f6f2] text-[#102a43]">
      <ServiceWorkerRegistrar />
      <header className="sticky top-0 z-20 border-b border-[#e4dfd5] bg-[#faf8f4]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-20 w-full items-center justify-between gap-4 px-5 sm:px-8 lg:px-10">
          <BrandLogo href="/" size="lg" />
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcherCompact />
            {signedIn && (
              <Link
                href="/emergency-card"
                className="hidden text-xs font-semibold text-teal-800 hover:underline md:inline"
              >
                {t('nav.emergencyCard')}
              </Link>
            )}
            <Link
              href="/dashboard"
              prefetch={false}
              className="hidden text-xs font-semibold text-[#486581] hover:text-[#102a43] hover:underline sm:inline"
            >
              {t('nav.dashboard')}
            </Link>
            <Link
              href="/"
              className="hidden items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-xs font-semibold text-[#102a43] hover:bg-[#f1ede6] sm:inline-flex"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {t('common.home')}
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <EmergencyDirectoryClient
          signedIn={signedIn}
          profileName={profileName}
          savedContacts={savedContacts}
        />
      </main>
    </div>
  );
}
