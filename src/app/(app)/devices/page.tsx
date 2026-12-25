import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { DevicesClient } from '@/components/features/DevicesClient';

export const dynamic = 'force-dynamic';

export default async function DevicesPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const { data: devices } = await admin
    .from('device_sessions')
    .select('id, device_label, device_type, browser_family, os_family, last_active_at, expires_at')
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('last_active_at', { ascending: false });

  return (
    <DevicesClient
      devices={devices ?? []}
      currentDeviceId={auth.deviceSessionId}
      timeZone={auth.timezone}
    />
  );
}
