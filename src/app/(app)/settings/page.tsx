import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SettingsClient } from '@/components/features/SettingsClient';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const { data: shareRows } = await admin
    .from('share_links')
    .select('id, label, file_ids, pin_hash, view_count, max_views, expires_at, revoked_at')
    .eq('owner_user_id', auth.userId)
    .order('created_at', { ascending: false })
    .limit(20);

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

  return <SettingsClient email={auth.email} activeShares={activeShares} />;
}
