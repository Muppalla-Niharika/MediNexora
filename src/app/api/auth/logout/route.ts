import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { createServerSupabase, extractJwtSessionId } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { PENDING_SWAP_COOKIE } from '@/lib/security/device-session';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { logAuditEvent } from '@/lib/security/audit';

export async function POST(request: NextRequest) {
  const originErr = rejectCrossOriginIfInvalid(request);
  if (originErr) return originErr;
  try {
    const supabase = await createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    const authSessionId = extractJwtSessionId(session?.access_token);
    if (user && authSessionId) {
      const admin = createAdminClient();
      const { data: ds } = await admin
        .from('device_sessions')
        .update({ revoked_at: new Date().toISOString(), revoke_reason: 'user_logout' })
        .eq('user_id', user.id)
        .eq('auth_session_id', authSessionId)
        .is('revoked_at', null)
        .select('id')
        .maybeSingle();

      if (ds?.id) {
        await admin
          .from('push_subscriptions')
          .update({ is_active: false })
          .eq('device_session_id', ds.id);
      }

      await logAuditEvent({
        userId: user.id,
        eventType: 'logout',
        entityType: 'device_session',
        entityId: ds?.id,
      });
    }

    await supabase.auth.signOut({ scope: 'local' });

    const cookieStore = await cookies();
    cookieStore.set(PENDING_SWAP_COOKIE, '', { maxAge: 0, path: '/' });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: true });
  }
}
