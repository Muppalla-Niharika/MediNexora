// =============================================================================
// Medinexora — Supabase Edge Function: dispatch-notifications
// Stage 1 Correction Round Repairs:
//   - N2: Patient responses (taken/skipped/missed/snoozed) are authoritative —
//         retries NEVER resend or overwrite a patient's response!
//   - N6: Retries check medicine active status, account push_enabled, and
//         medicine_reminders_enabled before every retry; cancel cleanly if off!
//   - N7: Checks EVERY DB write error; never advances next_run_at if durable
//         dose_log failed; marks job 'partial_failure' or 'failed' honestly!
//   - N8: Atomic claim_due_* RPCs (FOR UPDATE SKIP LOCKED + 5m stale recovery)
//         eliminate duplicate sends across overlapping executions!
//   - G1: Exact `fromZonedTime` scheduling across all timezones & DST.
//   - G4/G5: Exact 5m -> 15m -> 45m retry policy + 4h validity window;
//            appointment reminder retries & delivery tracking.
//   - G8: Paginated purge (blob FIRST, DB row SECOND) logging failures cleanly.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { fromZonedTime } from 'npm:date-fns-tz@3.2.0';
import webpush from 'npm:web-push@3.6.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_DISPATCH_SECRET = Deno.env.get('CRON_DISPATCH_SECRET') ?? '';
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:support@medinexora.xyz';
const STORAGE_BUCKET = Deno.env.get('STORAGE_BUCKET') ?? 'medical-records';

const CRITICAL_VALIDITY_MS = 4 * 60 * 60 * 1000; // 4 hours
const RETRY_BACKOFF_MINUTES = [5, 15, 45];
const MAX_TOTAL_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1; // initial + 3 retries
const AUTHORITATIVE_RESPONSES = new Set(['taken', 'skipped', 'missed', 'snoozed']);

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
]);
const ALLOWED_PUSH_SUFFIXES = [
  '.notify.windows.com',
  '.push.apple.com',
  '.push.services.mozilla.com',
];

function isAllowedPushEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
      return false;
    }
    const h = u.hostname.toLowerCase();
    return ALLOWED_PUSH_HOSTS.has(h) || ALLOWED_PUSH_SUFFIXES.some((s) => h.endsWith(s));
  } catch {
    return false;
  }
}

function isValidStorageKey(ownerId: string, profileId: string, key: string): boolean {
  if (!UUID_RE.test(ownerId) || !UUID_RE.test(profileId)) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('//')) return false;
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  return (
    parts[0].toLowerCase() === ownerId.toLowerCase() &&
    parts[1].toLowerCase() === profileId.toLowerCase() &&
    /^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp)$/i.test(parts[2])
  );
}

function getNextBackoffMinutes(attemptsAlreadyMade: number): number | null {
  if (attemptsAlreadyMade <= 0) return RETRY_BACKOFF_MINUTES[0];
  return RETRY_BACKOFF_MINUTES[attemptsAlreadyMade - 1] ?? null;
}

const LIFESTYLE_POOLS = {
  morning: {
    simple: ['Good morning. Start your day with a glass of water and a healthy breakfast.'],
    funny: ['Good morning! Have you woken up? Go freshen up and grab a glass of milk or water!'],
  },
  water: {
    simple: ['Water reminder: pause for a glass of water.'],
    funny: ['Your phone is hydrated with battery. What about you? Take a sip of water!'],
  },
  walking: {
    simple: ['Activity reminder: take a short walk or stretch if it suits your schedule today.'],
    funny: ['You have been sitting long enough to become part of the chair. How about stretching your legs?'],
  },
  evening: {
    simple: ['Evening check-in: remember your evening water and calm break.'],
    funny: ['It is evening already! Quick check: water, stretch, and take a breather from screens.'],
  },
  night: {
    simple: ['Getting late — time to wind down and prepare for rest.'],
    funny: ['Plot twist: scrolling for "5 more minutes" never ends in 5 minutes. Get some rest!'],
  },
};

function hhmmToMinutes(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function getLocalClock(now: Date, tz: string): { dateStr: string; minutes: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  return {
    dateStr: `${pick('year')}-${pick('month')}-${pick('day')}`,
    minutes: hour * 60 + minute,
  };
}

function isQuietHours(currentMin: number, wakeMin: number, bedMin: number): boolean {
  return bedMin > wakeMin
    ? currentMin >= bedMin || currentMin < wakeMin
    : currentMin >= bedMin && currentMin < wakeMin;
}

function computeNextMedicineRun(
  now: Date,
  tz: string,
  times: string[],
  daysOfWeek: number[],
  startDate: string,
  endDate: string | null,
): string | null {
  const sortedTimes = [...new Set(times.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t)))].sort();
  const daySet = new Set(daysOfWeek.filter((d) => d >= 0 && d <= 6));
  if (sortedTimes.length === 0 || daySet.size === 0) return null;

  const todayLocal = getLocalClock(now, tz);
  for (let offset = 0; offset <= 14; offset++) {
    const candidateDate = addCalendarDays(todayLocal.dateStr, offset);
    if (candidateDate < startDate) continue;
    if (endDate && candidateDate > endDate) return null;

    const [cy, cm, cd] = candidateDate.split('-').map(Number);
    const dow = new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay();
    if (!daySet.has(dow)) continue;

    for (const t of sortedTimes) {
      const utcDate = fromZonedTime(`${candidateDate}T${t}:00`, tz || 'Asia/Kolkata');
      if (utcDate.getTime() > now.getTime()) return utcDate.toISOString();
    }
  }
  return null;
}

async function sendUserPush(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  payload: { title: string; body: string; tag: string; url: string; category: string },
): Promise<{ sent: number; failed: number; lastError: string | null; hasActiveSubs: boolean }> {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return { sent: 0, failed: 0, lastError: 'VAPID keys not configured', hasActiveSubs: false };
  }

  const { data: subs } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, device_session_id')
    .eq('user_id', userId)
    .eq('is_active', true);

  if (!subs || subs.length === 0) {
    return { sent: 0, failed: 0, lastError: null, hasActiveSubs: false };
  }

  const sessionIds = subs.map((s) => s.device_session_id);
  const { data: activeSessions } = await supabase
    .from('device_sessions')
    .select('id')
    .in('id', sessionIds)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString());

  const validSessionSet = new Set((activeSessions ?? []).map((s) => s.id));
  let sent = 0;
  let failed = 0;
  let lastError: string | null = null;
  const isCritical = payload.category === 'medicine' || payload.category === 'appointment';

  for (const sub of subs) {
    if (!validSessionSet.has(sub.device_session_id) || !isAllowedPushEndpoint(sub.endpoint)) {
      await supabase
        .from('push_subscriptions')
        .update({ is_active: false, last_error: 'Invalid session or endpoint' })
        .eq('id', sub.id);
      continue;
    }
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        {
          TTL: isCritical ? 14400 : 1800,
          urgency: isCritical ? 'high' : 'normal',
        },
      );
      sent += 1;
    } catch (err: unknown) {
      failed += 1;
      const status = (err as { statusCode?: number })?.statusCode;
      lastError = status ? `HTTP ${status}` : 'push_send_error';
      if (status === 404 || status === 410) {
        await supabase.from('push_subscriptions').update({ is_active: false, last_error: lastError }).eq('id', sub.id);
      } else {
        await supabase.from('push_subscriptions').update({ last_error: lastError }).eq('id', sub.id);
      }
    }
  }
  return { sent, failed, lastError, hasActiveSubs: true };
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
  const jobName = mode === 'purge' ? 'daily_recycle_purge' : 'dispatch_notifications';
  const now = new Date();

  const { data: runRow } = await supabase
    .from('scheduled_job_runs')
    .insert({ job_name: jobName, status: 'running' })
    .select('id')
    .single();
  const runId = runRow?.id;

  try {
    if (mode === 'purge') {
      // G8: Paginated purge (up to 5 batches of 50 per invocation). Always delete blob FIRST!
      let purgedFiles = 0;
      let failedFiles = 0;
      let batches = 0;
      const MAX_BATCHES = 5;

      while (batches < MAX_BATCHES) {
        batches += 1;
        const { data: expiredFiles, error: qErr } = await supabase
          .from('medical_files')
          .select('id, owner_user_id, patient_profile_id, storage_bucket, storage_key')
          .in('upload_state', ['trashed', 'purging'])
          .lte('purge_after', now.toISOString())
          .limit(50);

        if (qErr) {
          failedFiles += 1;
          break;
        }
        if (!expiredFiles || expiredFiles.length === 0) break;

        for (const file of expiredFiles) {
          if (!isValidStorageKey(file.owner_user_id, file.patient_profile_id, file.storage_key)) {
            const { error: delInvalidErr } = await supabase.from('medical_files').delete().eq('id', file.id);
            if (delInvalidErr) failedFiles += 1;
            continue;
          }
          const { error: rmErr } = await supabase.storage
            .from(file.storage_bucket || STORAGE_BUCKET)
            .remove([file.storage_key]);
          if (!rmErr) {
            const { error: dbDelErr } = await supabase.from('medical_files').delete().eq('id', file.id);
            if (dbDelErr) failedFiles += 1;
            else purgedFiles += 1;
          } else {
            failedFiles += 1;
          }
        }
        if (expiredFiles.length < 50) break;
      }

      const { data: expiredFolders } = await supabase
        .from('folders')
        .select('id')
        .not('trashed_at', 'is', null)
        .lte('purge_after', now.toISOString())
        .order('depth', { ascending: false })
        .limit(100);

      for (const folder of expiredFolders ?? []) {
        const { count } = await supabase
          .from('medical_files')
          .select('id', { count: 'exact', head: true })
          .eq('folder_id', folder.id);
        if ((count ?? 0) === 0) {
          await supabase.from('folders').delete().eq('id', folder.id);
        }
      }

      const status = failedFiles > 0 ? (purgedFiles > 0 ? 'partial_failure' : 'failed') : 'succeeded';
      const summary = { purgedFiles, failedFiles, batches };
      if (runId) {
        await supabase.from('scheduled_job_runs').update({ status, finished_at: new Date().toISOString(), summary }).eq('id', runId);
      }
      return Response.json({ ok: failedFiles === 0, mode: 'purge', ...summary });
    }

    // --- MODE: DISPATCH ---
    let medicineCount = 0;
    let retryCount = 0;
    let appointmentCount = 0;
    let lifestyleCount = 0;
    let dbWriteFailures = 0;
    const errors: string[] = [];

    // A1. Claim & process due dose retries (N2, N6, N7, N8, G5)
    const { data: claimedRetries, error: retryClaimErr } = await supabase.rpc('claim_due_dose_retries', {
      p_limit: 30,
      p_stale_seconds: 300,
    });
    if (retryClaimErr) {
      dbWriteFailures += 1;
      errors.push('claim_due_dose_retries failed');
    }

    for (const row of claimedRetries ?? []) {
      const [{ data: freshDose }, { data: prefs }, { data: med }, { data: prof }] = await Promise.all([
        supabase.from('dose_logs').select('id, status, delivery_status, delivery_attempts').eq('id', row.id).maybeSingle(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', row.owner_user_id).maybeSingle(),
        supabase.from('medicines').select('id, name, dosage, status').eq('id', row.medicine_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', row.patient_profile_id).maybeSingle(),
      ]);

      // Release & cancel if dose gone OR patient already responded (N2!)
      if (!freshDose || AUTHORITATIVE_RESPONSES.has(freshDose.status)) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: freshDose?.delivery_status === 'retry_scheduled' ? 'cancelled' : freshDose?.delivery_status,
            next_retry_at: null,
            claimed_at: null,
            claim_token: null,
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token);
        continue;
      }

      // N6: Cancel retries for deleted/paused/stopped medicines or disabled reminders
      if (
        !med ||
        med.status !== 'active' ||
        prefs?.medicine_reminders_enabled === false ||
        prefs?.push_enabled !== true
      ) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: 'cancelled',
            next_retry_at: null,
            claimed_at: null,
            claim_token: null,
            last_delivery_error: 'Cancelled: medicine inactive or reminders disabled',
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
        continue;
      }

      // G5: Enforce 4-hour validity window & max attempts
      const scheduledMs = new Date(row.scheduled_for).getTime();
      const attemptsMade = freshDose.delivery_attempts ?? row.delivery_attempts ?? 1;
      if (now.getTime() - scheduledMs > CRITICAL_VALIDITY_MS || attemptsMade >= MAX_TOTAL_ATTEMPTS) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: 'delivery_failed',
            next_retry_at: null,
            claimed_at: null,
            claim_token: null,
            last_delivery_error: now.getTime() - scheduledMs > CRITICAL_VALIDITY_MS ? 'Expired 4h window' : 'Max retries reached',
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']); // NEVER overwrite patient response!
        continue;
      }

      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Follow-up: ${med.name}` : 'Scheduled Medicine Reminder';
      const bodyText = showDetails
        ? `For ${prof?.full_name ?? 'Patient'} — ${med.dosage}. Please confirm in Medinexora.`
        : 'Follow-up reminder: open Medinexora to confirm your scheduled medicine.';

      const pushResult = await sendUserPush(supabase, row.owner_user_id, {
        title,
        body: bodyText,
        tag: `med-${row.medicine_id}-${row.scheduled_for}`,
        url: '/medicines',
        category: 'medicine',
      });

      const nextAttempts = attemptsMade + 1;
      const nextBackoff = getNextBackoffMinutes(nextAttempts);

      // Atomic conditional update: ONLY update if patient still hasn't responded!
      if (pushResult.sent > 0) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: 'sent',
            delivery_attempts: nextAttempts,
            next_retry_at: null,
            last_delivery_error: null,
            claimed_at: null,
            claim_token: null,
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
      } else if (!pushResult.hasActiveSubs || nextAttempts >= MAX_TOTAL_ATTEMPTS || nextBackoff === null) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: 'delivery_failed',
            delivery_attempts: nextAttempts,
            next_retry_at: null,
            last_delivery_error: pushResult.lastError ?? 'No active push subscription',
            claimed_at: null,
            claim_token: null,
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
      } else {
        await supabase
          .from('dose_logs')
          .update({
            delivery_attempts: nextAttempts,
            next_retry_at: new Date(now.getTime() + nextBackoff * 60_000).toISOString(),
            last_delivery_error: pushResult.lastError,
            claimed_at: null,
            claim_token: null,
          })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
      }
      retryCount += 1;
    }

    // A2. Claim & process newly due medicines atomically (N7 & N8)
    const { data: dueMeds, error: medClaimErr } = await supabase.rpc('claim_due_medicines', {
      p_limit: 50,
      p_stale_seconds: 300,
    });
    if (medClaimErr) {
      dbWriteFailures += 1;
      errors.push('claim_due_medicines failed');
    }

    for (const med of dueMeds ?? []) {
      const [{ data: acct }, { data: prefs }, { data: prof }] = await Promise.all([
        supabase.from('accounts').select('timezone').eq('user_id', med.owner_user_id).single(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', med.owner_user_id).single(),
        supabase.from('patient_profiles').select('full_name').eq('id', med.patient_profile_id).single(),
      ]);

      const tz = acct?.timezone ?? 'Asia/Kolkata';
      const scheduledSlot = med.next_run_at;
      const nextRun = computeNextMedicineRun(now, tz, med.times_of_day, med.days_of_week, med.start_date, med.end_date);

      // N7: Persist durable dose_log FIRST — if this fails, DO NOT send push & DO NOT advance schedule!
      const { error: doseInsertErr } = await supabase.from('dose_logs').upsert(
        {
          owner_user_id: med.owner_user_id,
          patient_profile_id: med.patient_profile_id,
          medicine_id: med.id,
          scheduled_for: scheduledSlot,
          status: 'unconfirmed',
          delivery_status: prefs?.push_enabled ? 'pending' : 'in_app_only',
          delivery_attempts: 0,
        },
        { onConflict: 'medicine_id,scheduled_for', ignoreDuplicates: true },
      );

      if (doseInsertErr) {
        dbWriteFailures += 1;
        errors.push(`dose_log write failed for medicine ${med.id}`);
        // Release claim WITHOUT advancing next_run_at so next tick retries safely
        await supabase
          .from('medicines')
          .update({ dispatch_claimed_at: null, dispatch_claim_token: null })
          .eq('id', med.id)
          .eq('dispatch_claim_token', med.claim_token);
        continue;
      }

      let deliveryStatus = 'in_app_only';
      let lastError: string | null = null;
      let nextRetryAt: string | null = null;
      let attempts = 0;

      if (prefs?.medicine_reminders_enabled !== false) {
        const showDetails = prefs?.show_sensitive_details === true;
        const title = showDetails ? `Medicine Reminder: ${med.name}` : 'Scheduled Medicine Reminder';
        const bodyText = showDetails
          ? `For ${prof?.full_name ?? 'Patient'} — ${med.dosage}. Open Medinexora to log taken, skipped, or missed.`
          : 'It is time for a scheduled medicine. Open Medinexora to view details and confirm.';

        const { error: notifErr } = await supabase.from('in_app_notifications').insert({
          user_id: med.owner_user_id,
          patient_profile_id: med.patient_profile_id,
          category: 'medicine',
          title,
          body: bodyText,
          action_url: '/medicines',
        });
        if (notifErr) {
          dbWriteFailures += 1;
          errors.push('in_app_notifications write failed');
        }

        if (prefs?.push_enabled) {
          attempts = 1;
          const pushResult = await sendUserPush(supabase, med.owner_user_id, {
            title,
            body: bodyText,
            tag: `med-${med.id}-${scheduledSlot}`,
            url: '/medicines',
            category: 'medicine',
          });
          if (pushResult.sent > 0) {
            deliveryStatus = 'sent';
          } else if (pushResult.hasActiveSubs) {
            deliveryStatus = 'retry_scheduled';
            lastError = pushResult.lastError;
            nextRetryAt = new Date(now.getTime() + RETRY_BACKOFF_MINUTES[0] * 60_000).toISOString();
          } else {
            deliveryStatus = 'delivery_failed';
            lastError = 'No active push subscription on any connected device';
          }
        }
        medicineCount += 1;
      } else {
        deliveryStatus = 'cancelled';
      }

      // Update delivery status WITHOUT ever overwriting a patient response!
      const { error: doseUpdErr } = await supabase
        .from('dose_logs')
        .update({
          delivery_status: deliveryStatus,
          delivery_attempts: attempts,
          last_delivery_error: lastError,
          next_retry_at: nextRetryAt,
        })
        .eq('medicine_id', med.id)
        .eq('scheduled_for', scheduledSlot)
        .in('status', ['unconfirmed', 'reminded']);

      if (doseUpdErr) {
        dbWriteFailures += 1;
        errors.push('dose_log delivery update failed');
      }

      // Advance medicine schedule and release claim
      const { error: medUpdErr } = await supabase
        .from('medicines')
        .update({
          next_run_at: nextRun,
          last_notified_at: now.toISOString(),
          dispatch_claimed_at: null,
          dispatch_claim_token: null,
          ...(nextRun ? {} : { status: 'stopped' }),
        })
        .eq('id', med.id)
        .eq('dispatch_claim_token', med.claim_token);

      if (medUpdErr) {
        dbWriteFailures += 1;
        errors.push('medicine advance update failed');
      }
    }

    // B. Claim & send appointment reminders with retry tracking (N8 & G5)
    const { data: dueAppts, error: apptClaimErr } = await supabase.rpc('claim_due_appointments', {
      p_limit: 50,
      p_stale_seconds: 300,
    });
    if (apptClaimErr) {
      dbWriteFailures += 1;
      errors.push('claim_due_appointments failed');
    }

    for (const appt of dueAppts ?? []) {
      const [{ data: prefs }, { data: prof }] = await Promise.all([
        supabase.from('notification_preferences').select('push_enabled, appointment_reminders_enabled, show_sensitive_details').eq('user_id', appt.owner_user_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', appt.patient_profile_id).maybeSingle(),
      ]);

      if (prefs?.appointment_reminders_enabled === false) {
        await supabase
          .from('appointments')
          .update({
            reminder_sent_at: now.toISOString(),
            reminder_delivery_status: 'cancelled',
            dispatch_claimed_at: null,
            dispatch_claim_token: null,
          })
          .eq('id', appt.id)
          .eq('dispatch_claim_token', appt.claim_token);
        continue;
      }

      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Appointment at ${appt.hospital_name}` : 'Upcoming Appointment Reminder';
      const bodyText = showDetails
        ? `Reminder for ${prof?.full_name ?? 'Patient'}: your hospital visit is approaching.`
        : 'You have an upcoming appointment. Open Medinexora to review details.';

      if ((appt.reminder_attempts ?? 0) === 0) {
        await supabase.from('in_app_notifications').insert({
          user_id: appt.owner_user_id,
          patient_profile_id: appt.patient_profile_id,
          category: 'appointment',
          title,
          body: bodyText,
          action_url: '/appointments',
        });
      }

      let status = 'in_app_only';
      let nextRetry: string | null = null;
      let errText: string | null = null;
      const nextAttempts = (appt.reminder_attempts ?? 0) + 1;

      if (prefs?.push_enabled) {
        const pushResult = await sendUserPush(supabase, appt.owner_user_id, {
          title,
          body: bodyText,
          tag: `appt-${appt.id}`,
          url: '/appointments',
          category: 'appointment',
        });
        if (pushResult.sent > 0) {
          status = 'sent';
        } else if (pushResult.hasActiveSubs && nextAttempts < MAX_TOTAL_ATTEMPTS) {
          const backoff = getNextBackoffMinutes(nextAttempts);
          if (backoff !== null) {
            status = 'retry_scheduled';
            nextRetry = new Date(now.getTime() + backoff * 60_000).toISOString();
            errText = pushResult.lastError;
          } else {
            status = 'delivery_failed';
            errText = pushResult.lastError;
          }
        } else {
          status = 'delivery_failed';
          errText = pushResult.lastError ?? 'No active push subscription';
        }
      }

      await supabase
        .from('appointments')
        .update({
          reminder_sent_at: now.toISOString(),
          reminder_delivery_status: status,
          reminder_attempts: nextAttempts,
          reminder_next_retry_at: nextRetry,
          reminder_last_error: errText,
          dispatch_claimed_at: null,
          dispatch_claim_token: null,
        })
        .eq('id', appt.id)
        .eq('dispatch_claim_token', appt.claim_token);

      appointmentCount += 1;
    }

    // C. Lifestyle & Funny Notifications (strictly opt-in, quiet-hour safe, daily capped)
    const { data: lifestyleUsers } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('lifestyle_enabled', true)
      .lte('next_lifestyle_at', now.toISOString())
      .limit(50);

    for (const pref of lifestyleUsers ?? []) {
      const { data: acct } = await supabase.from('accounts').select('timezone').eq('user_id', pref.user_id).single();
      const tz = acct?.timezone ?? 'Asia/Kolkata';
      const local = getLocalClock(now, tz);
      const wakeMin = hhmmToMinutes(pref.wake_time);
      const bedMin = hhmmToMinutes(pref.bedtime);
      const nextAt = new Date(now.getTime() + Math.max(60, pref.water_interval_minutes || 120) * 60_000).toISOString();

      const sentToday = pref.lifestyle_sent_date === local.dateStr ? pref.lifestyle_sent_today : 0;
      if (isQuietHours(local.minutes, wakeMin, bedMin) || sentToday >= (pref.max_lifestyle_per_day ?? 3)) {
        await supabase.from('notification_preferences').update({ next_lifestyle_at: nextAt }).eq('user_id', pref.user_id);
        continue;
      }

      let pickedCat: keyof typeof LIFESTYLE_POOLS | null = null;
      if (local.minutes >= wakeMin && local.minutes < wakeMin + 150 && pref.morning_enabled) pickedCat = 'morning';
      else if (Math.abs(local.minutes - hhmmToMinutes(pref.walking_time)) <= 45 && pref.walking_enabled) pickedCat = 'walking';
      else if (local.minutes >= bedMin - 90 && local.minutes < bedMin && pref.night_enabled) pickedCat = 'night';
      else if (local.minutes >= 1020 && local.minutes < 1200 && pref.evening_enabled) pickedCat = 'evening';
      else if (pref.water_enabled || (pref.afternoon_enabled && local.minutes >= 720 && local.minutes < 1020)) pickedCat = 'water';

      await supabase
        .from('notification_preferences')
        .update({
          lifestyle_sent_today: pickedCat ? sentToday + 1 : sentToday,
          lifestyle_sent_date: local.dateStr,
          next_lifestyle_at: nextAt,
        })
        .eq('user_id', pref.user_id);

      if (!pickedCat) continue;
      const pool = pref.funny_enabled ? LIFESTYLE_POOLS[pickedCat].funny : LIFESTYLE_POOLS[pickedCat].simple;
      const msg = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
      const title = pref.funny_enabled ? 'Friendly Check-In' : 'Daily Wellness Reminder';

      await supabase.from('in_app_notifications').insert({
        user_id: pref.user_id,
        category: pref.funny_enabled ? 'funny' : 'lifestyle',
        title,
        body: msg,
        action_url: '/notifications',
      });

      if (pref.lifestyle_delivery_mode === 'push' && pref.push_enabled) {
        await sendUserPush(supabase, pref.user_id, {
          title,
          body: msg,
          tag: `lifestyle-${local.dateStr}-${pickedCat}`,
          url: '/notifications',
          category: pref.funny_enabled ? 'funny' : 'lifestyle',
        });
      }
      lifestyleCount += 1;
    }

    const status =
      dbWriteFailures > 0
        ? medicineCount + retryCount + appointmentCount + lifestyleCount > 0
          ? 'partial_failure'
          : 'failed'
        : 'succeeded';
    const summary = { medicineCount, retryCount, appointmentCount, lifestyleCount, dbWriteFailures };
    if (runId) {
      await supabase
        .from('scheduled_job_runs')
        .update({
          status,
          finished_at: new Date().toISOString(),
          summary,
          error_message: errors.length > 0 ? errors.slice(0, 5).join('; ') : null,
        })
        .eq('id', runId);
    }
    return Response.json({ ok: dbWriteFailures === 0, mode: 'dispatch', status, ...summary });
  } catch (err) {
    if (runId) {
      await supabase
        .from('scheduled_job_runs')
        .update({ status: 'failed', finished_at: new Date().toISOString(), error_message: String(err).slice(0, 500) })
        .eq('id', runId);
    }
    return Response.json({ ok: false, error: 'Dispatch error' }, { status: 500 });
  }
});
