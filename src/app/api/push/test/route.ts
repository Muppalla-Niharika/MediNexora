import { NextResponse, type NextRequest } from 'next/server';
import * as webpush from 'web-push';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rejectCrossOriginIfInvalid } from '@/lib/security/origin';
import { isAllowedPushEndpoint } from '@/lib/security/push-validation';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';

export async function POST(request: NextRequest) {
  try {
    const originErr = rejectCrossOriginIfInvalid(request);
    if (originErr) return originErr;
    const auth = await getActiveAuthContext();
    if (!auth) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const limitStatus = await checkRateLimit(`push-test:${hashToken(auth.userId).slice(0, 16)}`, 5, 300);
    if (limitStatus === 'unavailable') {
      return NextResponse.json({ error: 'Notification service temporarily unavailable.' }, { status: 503 });
    }
    if (limitStatus === 'limited') {
      return NextResponse.json({ error: 'Too many test notifications. Please wait a few minutes.' }, { status: 429 });
    }

    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT ?? 'mailto:support@medinexora.xyz';

    if (!publicKey || !privateKey) {
      return NextResponse.json(
        { error: 'Web Push VAPID keys are not configured on the server yet.' },
        { status: 503 },
      );
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const admin = createAdminClient();
    const { data: subs } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('user_id', auth.userId)
      .eq('device_session_id', auth.deviceSessionId)
      .eq('is_active', true);

    if (!subs || subs.length === 0) {
      return NextResponse.json(
        { error: 'Notifications are not enabled on this device yet.' },
        { status: 400 },
      );
    }

    let delivered = 0;
    let expired = false;
    for (const sub of subs) {
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        await admin.from('push_subscriptions').update({ is_active: false, last_error: 'Blocked endpoint' }).eq('id', sub.id);
        continue;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({
            title: 'Medinexora Test Notification',
            body: 'Notifications are working on this device. Reminders are helpful nudges alongside your phone alarm.',
            tag: 'medinexora-test',
            url: '/notifications',
          }),
        );
        delivered += 1;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number })?.statusCode;
        // Status code only: never log the endpoint or keys.
        console.error('[MediNexora] Test alert rejected by the push service:', status ?? 'no-response');
        if (status === 404 || status === 410) {
          expired = true;
          await admin.from('push_subscriptions').update({ is_active: false }).eq('id', sub.id);
        }
      }
    }

    if (delivered === 0) {
      return NextResponse.json(
        expired
          ? { error: 'Alerts for this browser have expired. Turn notifications off and on again, then retry.' }
          : { error: 'The notification service did not accept the alert. Please try again in a few minutes.' },
        { status: expired ? 410 : 502 },
      );
    }

    return NextResponse.json({ ok: true, delivered });
  } catch {
    return NextResponse.json({ error: 'Could not send test notification.' }, { status: 500 });
  }
}
