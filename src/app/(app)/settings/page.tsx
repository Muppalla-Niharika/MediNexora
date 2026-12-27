import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SettingsClient } from '@/components/features/SettingsClient';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const supabase = await createServerSupabase();

  const [{ data: shareRows }, { data: accessEvents }, { data: mfaData }] = await Promise.all([
    admin
      .from('share_links')
      .select('id, label, file_ids, pin_hash, view_count, max_views, expires_at, revoked_at, locked_at')
      .eq('owner_user_id', auth.userId)
      .order('created_at', { ascending: false })
      .limit(20),
    admin
      .from('share_access_events')
      .select('id, share_link_id, event_type, accessed_at, viewer_hint')
      .eq('owner_user_id', auth.userId)
      .order('accessed_at', { ascending: false })
      .limit(100),
    supabase.auth.mfa.listFactors(),
  ]);

  const eventsByShare = new Map<
    string,
    Array<{ id: string; eventType: string; accessedAt: string; viewerHint: string | null }>
  >();
  for (const ev of accessEvents ?? []) {
    const arr = eventsByShare.get(ev.share_link_id) ?? [];
    arr.push({
      id: ev.id,
      eventType: ev.event_type,
      accessedAt: ev.accessed_at,
      viewerHint: ev.viewer_hint,
    });
    eventsByShare.set(ev.share_link_id, arr);
  }

  const activeShares = (shareRows ?? []).map((r) => ({
    id: r.id,
    label: r.label,
    fileCount: r.file_ids.length,
    hasPin: Boolean(r.pin_hash),
    viewCount: r.view_count,
    maxViews: r.max_views,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    lockedAt: r.locked_at ?? null,
    events: eventsByShare.get(r.id) ?? [],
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
