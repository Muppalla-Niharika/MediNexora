import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { readLoginAlertToken } from '@/lib/security/login-alert';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { checkRateLimit, getClientIpFromHeaders } from '@/lib/security/rate-limit';
import { logAuditEvent } from '@/lib/security/audit';

const bodySchema = z.object({ token: z.string().max(200) });

/** "No, it's not me": disconnects the device named in the signed link, and only that device. */
export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const limit = await checkRateLimit(`login-alert:${getClientIpFromHeaders(request.headers)}`, 20, 900);
    if (limit !== 'allowed') {
      return NextResponse.json({ error: 'Please wait a few minutes and try again.' }, { status: limit === 'limited' ? 429 : 503 });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    const deviceSessionId = parsed.success ? readLoginAlertToken(parsed.data.token) : null;
    if (!deviceSessionId) {
      return NextResponse.json({ error: 'This link has expired or is not valid.' }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: device, error } = await admin
      .from('device_sessions')
      .update({ revoked_at: new Date().toISOString(), revoke_reason: 'owner_denied_login' })
      .eq('id', deviceSessionId)
      .is('revoked_at', null)
      .select('id, user_id')
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: 'Could not disconnect that device right now. Please try again.' }, { status: 500 });
    }
    if (device) {
      await admin.from('push_subscriptions').update({ is_active: false }).eq('device_session_id', device.id);
      await logAuditEvent({
        userId: device.user_id,
        eventType: 'login_denied_by_owner',
        entityType: 'device_session',
        entityId: device.id,
      });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Could not disconnect that device right now. Please try again.' }, { status: 500 });
  }
}
