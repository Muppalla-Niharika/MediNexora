// =============================================================================
// Medinexora — Supabase Edge Function: dispatch-notifications
// Thin Deno wrapper calling the shared injectable handler so the exact same
// production code runs in Edge Function deployments and local PG17 test suites.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { fromZonedTime } from 'npm:date-fns-tz@3.2.0';
import webpush from 'npm:web-push@3.6.7';
import { defaultSendUserPush, runDispatchJob } from '../_shared/dispatch-handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_DISPATCH_SECRET = Deno.env.get('CRON_DISPATCH_SECRET') ?? '';
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:support@medinexora.xyz';
const STORAGE_BUCKET = Deno.env.get('STORAGE_BUCKET') ?? 'medical-records';

const vapidConfigured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (vapidConfigured) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!CRON_DISPATCH_SECRET || authHeader !== `Bearer ${CRON_DISPATCH_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const body = await req.json().catch(() => ({ mode: 'dispatch' }));
  const mode = body?.mode === 'purge' ? 'purge' : 'dispatch';
  const now = new Date();

  const result = await runDispatchJob(
    {
      supabase,
      storageBucket: STORAGE_BUCKET,
      zonedToUtc: (localIso, tz) => fromZonedTime(localIso, tz),
      now: () => new Date(),
      sendUserPush: (userId, payload) =>
        defaultSendUserPush(
          supabase,
          userId,
          payload,
          async (sub, p, isCritical) => {
            await webpush.sendNotification(
              { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
              JSON.stringify(p),
              { TTL: isCritical ? 14400 : 1800, urgency: isCritical ? 'high' : 'normal' },
            );
          },
          now.toISOString(),
          vapidConfigured,
        ),
    },
    mode,
  );

  return Response.json(result.body, { status: result.statusCode });
});
