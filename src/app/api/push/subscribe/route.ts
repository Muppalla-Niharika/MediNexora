import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAllowedPushEndpoint } from '@/lib/security/push-validation';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';

const subSchema = z.object({
  endpoint: z.string().url().max(1500),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(10).max(500),
  }),
});

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;

    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const body = await request.json().catch(() => null);
    const parsed = subSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid push subscription.' }, { status: 400 });
    }

    // F11 fix: strictly allow only known browser push services over HTTPS (blocks SSRF)
    if (!isAllowedPushEndpoint(parsed.data.endpoint)) {
      return NextResponse.json(
        { error: 'Unsupported push notification service endpoint.' },
        { status: 400 },
      );
    }

    const admin = createAdminClient();
    await admin.from('push_subscriptions').upsert(
      {
        user_id: auth.userId,
        device_session_id: auth.deviceSessionId,
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        is_active: true,
        last_error: null,
      },
      { onConflict: 'device_session_id,endpoint' },
    );

    await admin
      .from('notification_preferences')
      .upsert({ user_id: auth.userId, push_enabled: true }, { onConflict: 'user_id' });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'Could not save notification subscription.' }, { status: 500 });
  }
}
