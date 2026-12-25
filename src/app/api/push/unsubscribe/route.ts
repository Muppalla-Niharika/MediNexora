import { NextResponse, type NextRequest } from 'next/server';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;
  const auth = await getActiveAuthContext();
  if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const admin = createAdminClient();
  await admin
    .from('push_subscriptions')
    .update({ is_active: false })
    .eq('user_id', auth.userId)
    .eq('device_session_id', auth.deviceSessionId);

  const { count } = await admin
    .from('push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', auth.userId)
    .eq('is_active', true);

  if ((count ?? 0) === 0) {
    await admin
      .from('notification_preferences')
      .update({ push_enabled: false })
      .eq('user_id', auth.userId);
  }

  return NextResponse.json({ ok: true });
}
