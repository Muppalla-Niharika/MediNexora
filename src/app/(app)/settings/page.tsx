import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SettingsClient } from '@/components/features/SettingsClient';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const supabase = await createServerSupabase();

  const [{ data: shareRows }, { data: mfaData }] = await Promise.all([
    admin
      .from('share_links')
      .select('id, label, file_ids, pin_hash, view_count, max_views, expires_at, revoked_at')
      .eq('owner_user_id', auth.userId)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.auth.mfa.listFactors(),
  ]);

  const activeShares = (shareRows ?? []).map((r) => ({
    id: r.id,
    label: r.label,
    fileCount: r.file_ids.length,
    hasPin: Boolean(r.pin_hash),
    viewCount: r.view_count,
    maxViews: r.max_views,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
  }));

  const mfaFactors = (mfaData?.totp ?? [])
    .filter((f) => f.status === 'verified')
    .map((f) => ({ id: f.id, friendlyName: f.friendly_name ?? null }));

  return (
    <SettingsClient
      email={auth.email}
      initialTimezone={auth.timezone}
      initialMfaFactors={mfaFactors}
      activeShares={activeShares}
    />
  );
}
