import { redirect } from 'next/navigation';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { AppShell, type ShellProfile } from '@/components/layout/AppShell';
import { I18nProvider } from '@/components/i18n/I18nProvider';
import { isValidLocale } from '@/lib/i18n/locales';
import { getRequestLocale } from '@/lib/i18n/server';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const auth = await getActiveAuthContext();
  if (!auth) {
    redirect('/login?reason=device_revoked');
  }

  const admin = createAdminClient();
  const [{ data: account }, { data: profileRows }, { count: unreadCount }, { count: pushCount }] = await Promise.all([
    admin
      .from('accounts')
      .select('active_profile_id, onboarding_completed_at, preferred_language')
      .eq('user_id', auth.userId)
      .maybeSingle(),
    admin
      .from('patient_profiles')
      .select('id, patient_id, profile_type, full_name, accent_color')
      .eq('owner_user_id', auth.userId)
      .order('profile_type', { ascending: true })
      .order('created_at', { ascending: true }),
    admin
      .from('in_app_notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)
      .is('read_at', null),
    admin
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)
      .eq('device_session_id', auth.deviceSessionId)
      .eq('is_active', true),
  ]);

  if (!account?.onboarding_completed_at || !profileRows || profileRows.length === 0) {
    redirect('/onboarding');
  }

  const profiles = profileRows as ShellProfile[];
  const activeProfile =
    profiles.find((p) => p.id === account.active_profile_id) ?? profiles[0] ?? null;

  const cookieLocale = await getRequestLocale();
  const effectiveLocale =
    account.preferred_language && isValidLocale(account.preferred_language)
      ? account.preferred_language
      : cookieLocale;

  return (
    <I18nProvider initialLocale={effectiveLocale}>
      <AppShell
        profiles={profiles}
        activeProfile={activeProfile}
        unreadCount={unreadCount ?? 0}
        remindersOn={(pushCount ?? 0) > 0}
      >
        {children}
      </AppShell>
    </I18nProvider>
  );
}
