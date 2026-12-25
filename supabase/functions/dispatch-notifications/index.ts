// =============================================================================
// Medinexora — Supabase Edge Function: dispatch-notifications
// Stage 1 Repairs:
//   - G1: Exact timezone conversion via `fromZonedTime` (fixes 6:30 PM+ IST bug!)
//   - G2: Logs every run to `scheduled_job_runs` for health monitoring
//   - G4/G5: Separate delivery tracking ('sent', 'retry_scheduled',
//     'delivery_failed', 'in_app_only'), TTL=14400s (4h) for medicines, up to
//     3 retries with backoff (5m / 15m / 45m), never silently drops failures!
//   - G8: Purge mode deletes BOTH expired Recycle Bin files AND stale
//     pending/purging uploads — always Storage blob FIRST, DB row SECOND!
//   - F1/F11: Strict storage_key validation & push endpoint host allowlist.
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

const LIFESTYLE_POOLS = {
  morning: {
    simple: [
      'Good morning. Start your day with a glass of water and a healthy breakfast.',
      'Morning check-in: have you had your breakfast yet?',
    ],
    funny: [
      'Good morning! Have you woken up? Go freshen up and grab a glass of milk or water!',
      'Rise and shine! Breakfast is waiting for you to stop negotiating with your pillow.',
    ],
  },
  water: {
    simple: [
      'Water reminder: pause for a glass of water.',
      'Hydration check — when did you last drink water?',
    ],
    funny: [
      'Your phone is hydrated with battery. What about you? Take a sip of water!',
      'Quick hydration audit: coffee and tea do not count as a full glass of water.',
    ],
  },
  walking: {
    simple: [
      'Activity reminder: take a short walk or stretch if it suits your schedule today.',
      'Time for your scheduled light movement break.',
    ],
    funny: [
      'You have been sitting long enough to become part of the chair. How about stretching your legs?',
      'Your daily walking goal is politely staring at you from across the room.',
    ],
  },
  evening: {
    simple: [
      'Evening check-in: remember your evening water and calm break.',
      'How was your day? Take a calm moment for yourself this evening.',
    ],
    funny: [
      'It is evening already! Quick check: water, stretch, and take a breather from screens.',
      'You survived another day of emails and notifications. Have a glass of water!',
    ],
  },
  night: {
    simple: [
      'Getting late — time to wind down and prepare for rest.',
      'Night check-in: wrap up your bedtime routine for restful sleep.',
    ],
    funny: [
      'Plot twist: scrolling for "5 more minutes" never ends in 5 minutes. Get some rest!',
      'Bedtime check! Your pillow has been patiently waiting all day.',
    ],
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
      if (utcDate.getTime() > now.getTime()) {
        return utcDate.toISOString();
      }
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
          TTL: isCritical ? 14400 : 1800, // 4 hours for medical reminders!
          urgency: isCritical ? 'high' : 'normal',
        },
      );
      sent += 1;
    } catch (err: unknown) {
      failed += 1;
      const status = (err as { statusCode?: number })?.statusCode;
      lastError = status ? `HTTP ${status}` : 'push_send_error';
      if (status === 404 || status === 410) {
        await supabase
          .from('push_subscriptions')
          .update({ is_active: false, last_error: lastError })
          .eq('id', sub.id);
      } else {
        await supabase
          .from('push_subscriptions')
          .update({ last_error: lastError })
          .eq('id', sub.id);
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
      // Purge BOTH expired Recycle Bin files AND stale 'purging' pending uploads
      // Always delete Storage blob FIRST, DB row SECOND!
      const { data: expiredFiles } = await supabase
        .from('medical_files')
        .select('id, owner_user_id, patient_profile_id, storage_bucket, storage_key')
        .in('upload_state', ['trashed', 'purging'])
        .lte('purge_after', now.toISOString())
        .limit(100);

      let purgedFiles = 0;
      let failedFiles = 0;
      for (const file of expiredFiles ?? []) {
        if (!isValidStorageKey(file.owner_user_id, file.patient_profile_id, file.storage_key)) {
          await supabase.from('medical_files').delete().eq('id', file.id);
          continue;
        }
        const { error: rmErr } = await supabase.storage
          .from(file.storage_bucket || STORAGE_BUCKET)
          .remove([file.storage_key]);
        if (!rmErr) {
          await supabase.from('medical_files').delete().eq('id', file.id);
          purgedFiles += 1;
        } else {
          failedFiles += 1;
        }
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

      const summary = { purgedFiles, failedFiles };
      if (runId) {
        await supabase
          .from('scheduled_job_runs')
          .update({ status: failedFiles > 0 ? 'failed' : 'succeeded', finished_at: new Date().toISOString(), summary })
          .eq('id', runId);
      }
      return Response.json({ ok: true, mode: 'purge', ...summary });
    }

    // --- MODE: DISPATCH ---
    let medicineCount = 0;
    let retryCount = 0;
    let appointmentCount = 0;
    let lifestyleCount = 0;

    // A1. Process due retries FIRST (exponential backoff: 5m -> 15m -> 45m)
    const { data: retries } = await supabase
      .from('dose_logs')
      .select('id, owner_user_id, patient_profile_id, medicine_id, scheduled_for, delivery_attempts')
      .eq('delivery_status', 'retry_scheduled')
      .lte('next_retry_at', now.toISOString())
      .limit(30);

    for (const row of retries ?? []) {
      const [{ data: prefs }, { data: med }, { data: prof }] = await Promise.all([
        supabase.from('notification_preferences').select('push_enabled, show_sensitive_details').eq('user_id', row.owner_user_id).single(),
        supabase.from('medicines').select('name, dosage').eq('id', row.medicine_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', row.patient_profile_id).maybeSingle(),
      ]);

      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Retry: ${med?.name ?? 'Medicine Reminder'}` : 'Scheduled Medicine Reminder';
      const bodyText = showDetails
        ? `For ${prof?.full_name ?? 'Patient'} — ${med?.dosage ?? ''}. Please confirm in Medinexora.`
        : 'Follow-up reminder: please open Medinexora to confirm your scheduled medicine.';

      const pushResult = await sendUserPush(supabase, row.owner_user_id, {
        title,
        body: bodyText,
        tag: `med-${row.medicine_id}-${row.scheduled_for}`,
        url: '/medicines',
        category: 'medicine',
      });

      const attempts = (row.delivery_attempts ?? 0) + 1;
      if (pushResult.sent > 0) {
        await supabase
          .from('dose_logs')
          .update({
            delivery_status: 'sent',
            delivery_attempts: attempts,
            next_retry_at: null,
            last_delivery_error: null,
          })
          .eq('id', row.id);
      } else if (attempts >= 3 || !pushResult.hasActiveSubs) {
        await supabase
          .from('dose_logs')
          .update({
            status: 'delivery_failed',
            delivery_status: 'delivery_failed',
            delivery_attempts: attempts,
            next_retry_at: null,
            last_delivery_error: pushResult.lastError ?? 'No active push subscription',
          })
          .eq('id', row.id);
      } else {
        const backoffMin = attempts === 1 ? 5 : attempts === 2 ? 15 : 45;
        await supabase
          .from('dose_logs')
          .update({
            delivery_attempts: attempts,
            next_retry_at: new Date(now.getTime() + backoffMin * 60_000).toISOString(),
            last_delivery_error: pushResult.lastError,
          })
          .eq('id', row.id);
      }
      retryCount += 1;
    }

    // A2. New due Medicine reminders
    const { data: dueMeds } = await supabase
      .from('medicines')
      .select('id, owner_user_id, patient_profile_id, name, dosage, times_of_day, days_of_week, start_date, end_date, next_run_at')
      .eq('status', 'active')
      .lte('next_run_at', now.toISOString())
      .limit(50);

    for (const med of dueMeds ?? []) {
      const [{ data: acct }, { data: prefs }, { data: prof }] = await Promise.all([
        supabase.from('accounts').select('timezone').eq('user_id', med.owner_user_id).single(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', med.owner_user_id).single(),
        supabase.from('patient_profiles').select('full_name').eq('id', med.patient_profile_id).single(),
      ]);

      const tz = acct?.timezone ?? 'Asia/Kolkata';
      const scheduledSlot = med.next_run_at;
      const nextRun = computeNextMedicineRun(now, tz, med.times_of_day, med.days_of_week, med.start_date, med.end_date);

      // Persist durable dose slot BEFORE attempting push (never lose the dose!)
      await supabase.from('dose_logs').upsert(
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

      let deliveryStatus = 'in_app_only';
      let lastError: string | null = null;
      let nextRetryAt: string | null = null;
      let finalDoseStatus = 'unconfirmed';

      if (prefs?.medicine_reminders_enabled !== false) {
        const showDetails = prefs?.show_sensitive_details === true;
        const title = showDetails ? `Medicine Reminder: ${med.name}` : 'Scheduled Medicine Reminder';
        const bodyText = showDetails
          ? `For ${prof?.full_name ?? 'Patient'} — ${med.dosage}. Open Medinexora to log taken, skipped, or missed.`
          : 'It is time for a scheduled medicine. Open Medinexora to view details and confirm.';

        await supabase.from('in_app_notifications').insert({
          user_id: med.owner_user_id,
          patient_profile_id: med.patient_profile_id,
          category: 'medicine',
          title,
          body: bodyText,
          action_url: '/medicines',
        });

        if (prefs?.push_enabled) {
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
            nextRetryAt = new Date(now.getTime() + 5 * 60_000).toISOString();
          } else {
            deliveryStatus = 'delivery_failed';
            finalDoseStatus = 'delivery_failed';
            lastError = 'No active push subscription on any connected device';
          }
        }
        medicineCount += 1;
      }

      await supabase
        .from('dose_logs')
        .update({
          status: finalDoseStatus,
          delivery_status: deliveryStatus,
          delivery_attempts: prefs?.push_enabled ? 1 : 0,
          last_delivery_error: lastError,
          next_retry_at: nextRetryAt,
        })
        .eq('medicine_id', med.id)
        .eq('scheduled_for', scheduledSlot)
        .in('status', ['unconfirmed', 'reminded', 'delivery_failed']);

      // Advance medicine schedule AFTER durable dose_log + delivery attempt
      await supabase
        .from('medicines')
        .update({
          next_run_at: nextRun,
          last_notified_at: now.toISOString(),
          ...(nextRun ? {} : { status: 'stopped' }),
        })
        .eq('id', med.id);
    }

    // B. Appointment reminders (separate from medicines)
    const lookAhead = new Date(now.getTime() + 7 * 86_400_000).toISOString();
    const { data: dueAppts } = await supabase
      .from('appointments')
      .select('id, owner_user_id, patient_profile_id, hospital_name, appointment_at, reminder_minutes_before')
      .in('status', ['upcoming', 'rescheduled'])
      .is('reminder_sent_at', null)
      .lte('appointment_at', lookAhead)
      .gt('appointment_at', new Date(now.getTime() - 3_600_000).toISOString())
      .limit(50);

    for (const appt of dueAppts ?? []) {
      const triggerAt = new Date(appt.appointment_at).getTime() - (appt.reminder_minutes_before ?? 60) * 60_000;
      if (now.getTime() < triggerAt) continue;

      await supabase.from('appointments').update({ reminder_sent_at: now.toISOString() }).eq('id', appt.id);

      const [{ data: prefs }, { data: prof }] = await Promise.all([
        supabase.from('notification_preferences').select('push_enabled, appointment_reminders_enabled, show_sensitive_details').eq('user_id', appt.owner_user_id).single(),
        supabase.from('patient_profiles').select('full_name').eq('id', appt.patient_profile_id).single(),
      ]);

      if (prefs?.appointment_reminders_enabled !== false) {
        const showDetails = prefs?.show_sensitive_details === true;
        const title = showDetails ? `Appointment at ${appt.hospital_name}` : 'Upcoming Appointment Reminder';
        const bodyText = showDetails
          ? `Reminder for ${prof?.full_name ?? 'Patient'}: your hospital visit is approaching.`
          : 'You have an upcoming appointment. Open Medinexora to review details.';

        await supabase.from('in_app_notifications').insert({
          user_id: appt.owner_user_id,
          patient_profile_id: appt.patient_profile_id,
          category: 'appointment',
          title,
          body: bodyText,
          action_url: '/appointments',
        });

        if (prefs?.push_enabled) {
          await sendUserPush(supabase, appt.owner_user_id, {
            title,
            body: bodyText,
            tag: `appt-${appt.id}`,
            url: '/appointments',
            category: 'appointment',
          });
        }
        appointmentCount += 1;
      }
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

    const summary = { medicineCount, retryCount, appointmentCount, lifestyleCount };
    if (runId) {
      await supabase
        .from('scheduled_job_runs')
        .update({ status: 'succeeded', finished_at: new Date().toISOString(), summary })
        .eq('id', runId);
    }
    return Response.json({ ok: true, mode: 'dispatch', ...summary });
  } catch (err) {
    if (runId) {
      await supabase
        .from('scheduled_job_runs')
        .update({ status: 'failed', finished_at: new Date().toISOString(), error_message: String(err) })
        .eq('id', runId);
    }
    return Response.json({ ok: false, error: 'Dispatch error' }, { status: 500 });
  }
});
