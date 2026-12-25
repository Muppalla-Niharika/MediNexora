// =============================================================================
// Medinexora — Supabase Edge Function: dispatch-notifications
// Handles BOTH:
//   1. mode="dispatch": Medicine reminders, Appointment reminders, and opt-in
//      Lifestyle/Funny notifications (strictly isolated, quiet-hour safe,
//      generic lock-screen text by default, 410 subscription cleanup).
//   2. mode="purge": Daily 30-day Recycle Bin purge (deletes Storage blob FIRST,
//      then DB row — preventing orphaned sensitive medical files!).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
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

const LIFESTYLE_POOLS = {
  morning: {
    simple: [
      'Good morning. Start your day with a glass of water and a healthy breakfast.',
      'Morning check-in: have you had your breakfast yet?',
      'A calm start helps the whole day. Remember to hydrate.',
    ],
    funny: [
      'Good morning! Have you woken up? Go freshen up and grab a glass of milk or water!',
      'Hey sleepyhead! Your alarm worked harder than you did. Time to rise and shine!',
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
      'Water check! Your body needs water too, not just your phone needs charging.',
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
      'Evening check-in: remember your evening water and scheduled routines.',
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
  const [h, m] = (hhmm || '00:00').split(':').map((n) => parseInt(n, 10));
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

function getLocalClock(now: Date, tz: string): { dateStr: string; dayOfWeek: number; minutes: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const mapDay: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = parseInt(pick('hour'), 10) % 24;
  const minute = parseInt(pick('minute'), 10);
  return {
    dateStr: `${pick('year')}-${pick('month')}-${pick('day')}`,
    dayOfWeek: mapDay[pick('weekday')] ?? 0,
    minutes: hour * 60 + minute,
  };
}

function isQuietHours(currentMin: number, wakeMin: number, bedMin: number): boolean {
  if (bedMin > wakeMin) {
    return currentMin >= bedMin || currentMin < wakeMin;
  }
  return currentMin >= bedMin && currentMin < wakeMin;
}

function computeNextMedicineRun(
  now: Date,
  tz: string,
  times: string[],
  daysOfWeek: number[],
  startDate: string,
  endDate: string | null,
): string | null {
  const sortedTimes = [...new Set(times)].sort();
  const daySet = new Set(daysOfWeek);

  for (let offset = 0; offset <= 14; offset++) {
    const candidateDay = new Date(now.getTime() + offset * 86_400_000);
    const local = getLocalClock(candidateDay, tz);
    if (local.dateStr < startDate) continue;
    if (endDate && local.dateStr > endDate) return null;
    if (!daySet.has(local.dayOfWeek)) continue;

    for (const t of sortedTimes) {
      const targetMin = hhmmToMinutes(t);
      if (offset === 0 && targetMin <= local.minutes) continue;
      // Convert local date + HH:MM in tz to approximate UTC using offset probe
      const baseUtc = new Date(`${local.dateStr}T${t}:00Z`);
      const probeLocal = getLocalClock(baseUtc, tz);
      const diffMin = probeLocal.minutes - targetMin;
      const adjusted = new Date(baseUtc.getTime() - diffMin * 60_000);
      if (adjusted.getTime() > now.getTime()) {
        return adjusted.toISOString();
      }
    }
  }
  return null;
}

async function sendUserPush(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  payload: { title: string; body: string; tag: string; url: string; category: string },
) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return 0;

  const { data: subs } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, device_session_id')
    .eq('user_id', userId)
    .eq('is_active', true);

  if (!subs || subs.length === 0) return 0;

  // Verify each subscription's parent device session is still active
  const sessionIds = subs.map((s) => s.device_session_id);
  const { data: activeSessions } = await supabase
    .from('device_sessions')
    .select('id')
    .in('id', sessionIds)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString());

  const validSessionSet = new Set((activeSessions ?? []).map((s) => s.id));
  let sent = 0;

  for (const sub of subs) {
    if (!validSessionSet.has(sub.device_session_id)) {
      await supabase.from('push_subscriptions').update({ is_active: false }).eq('id', sub.id);
      continue;
    }

    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        JSON.stringify(payload),
        { TTL: 900, urgency: payload.category === 'medicine' || payload.category === 'appointment' ? 'high' : 'normal' },
      );
      sent += 1;
    } catch (err: unknown) {
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await supabase
          .from('push_subscriptions')
          .update({ is_active: false, last_error: `HTTP ${status}` })
          .eq('id', sub.id);
      } else {
        await supabase
          .from('push_subscriptions')
          .update({ last_error: String(status ?? 'push_error') })
          .eq('id', sub.id);
      }
    }
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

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

  if (mode === 'purge') {
    // 1. Delete expired trashed files (Storage blob FIRST, then DB row)
    const { data: expiredFiles } = await supabase
      .from('medical_files')
      .select('id, storage_bucket, storage_key')
      .eq('upload_state', 'trashed')
      .lte('purge_after', now.toISOString())
      .limit(100);

    let purgedFiles = 0;
    for (const file of expiredFiles ?? []) {
      const { error: rmErr } = await supabase.storage
        .from(file.storage_bucket || STORAGE_BUCKET)
        .remove([file.storage_key]);
      if (!rmErr) {
        await supabase.from('medical_files').delete().eq('id', file.id);
        purgedFiles += 1;
      }
    }

    // 2. Delete expired empty trashed folders (children first)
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

    return Response.json({ ok: true, mode: 'purge', purgedFiles });
  }

  // --- MODE: DISPATCH ---
  let medicineCount = 0;
  let appointmentCount = 0;
  let lifestyleCount = 0;

  // A. Medicine reminders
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
    const nextRun = computeNextMedicineRun(now, tz, med.times_of_day, med.days_of_week, med.start_date, med.end_date);

    // Advance next_run_at & record reminded dose slot
    await supabase
      .from('medicines')
      .update({
        next_run_at: nextRun,
        last_notified_at: now.toISOString(),
        ...(nextRun ? {} : { status: 'stopped' }),
      })
      .eq('id', med.id);

    await supabase.from('dose_logs').upsert(
      {
        owner_user_id: med.owner_user_id,
        patient_profile_id: med.patient_profile_id,
        medicine_id: med.id,
        scheduled_for: med.next_run_at,
        status: 'reminded',
      },
      { onConflict: 'medicine_id,scheduled_for', ignoreDuplicates: true },
    );

    if (prefs?.medicine_reminders_enabled !== false) {
      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Medicine Reminder: ${med.name}` : 'Scheduled Medicine Reminder';
      const bodyText = showDetails
        ? `For ${prof?.full_name ?? 'Patient'} — ${med.dosage}. Open Medinexora to log as taken or skipped.`
        : 'It is time for a scheduled medicine. Open Medinexora to view details and update your log.';

      await supabase.from('in_app_notifications').insert({
        user_id: med.owner_user_id,
        patient_profile_id: med.patient_profile_id,
        category: 'medicine',
        title,
        body: bodyText,
        action_url: '/medicines',
      });

      if (prefs?.push_enabled) {
        await sendUserPush(supabase, med.owner_user_id, {
          title,
          body: bodyText,
          tag: `med-${med.id}`,
          url: '/medicines',
          category: 'medicine',
        });
      }
      medicineCount += 1;
    }
  }

  // B. Appointment reminders (strictly separate from medicines)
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
    const apptTime = new Date(appt.appointment_at).getTime();
    const triggerAt = apptTime - (appt.reminder_minutes_before ?? 60) * 60_000;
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
        ? `Reminder for ${prof?.full_name ?? 'Patient'}: your hospital visit is approaching. Open Medinexora to review documents or update status.`
        : 'You have an upcoming appointment. Open Medinexora to view details and update your status.';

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

    // Advance next tick (at least water_interval_minutes, min 60)
    const nextIntervalMin = Math.max(60, pref.water_interval_minutes || 120);
    const nextAt = new Date(now.getTime() + nextIntervalMin * 60_000).toISOString();

    const sentToday = pref.lifestyle_sent_date === local.dateStr ? pref.lifestyle_sent_today : 0;
    if (isQuietHours(local.minutes, wakeMin, bedMin) || sentToday >= (pref.max_lifestyle_per_day ?? 3)) {
      await supabase.from('notification_preferences').update({ next_lifestyle_at: nextAt }).eq('user_id', pref.user_id);
      continue;
    }

    // Choose category based on local time of day + enabled flags
    let pickedCat: keyof typeof LIFESTYLE_POOLS | null = null;
    if (local.minutes >= wakeMin && local.minutes < wakeMin + 150 && pref.morning_enabled) {
      pickedCat = 'morning';
    } else if (Math.abs(local.minutes - hhmmToMinutes(pref.walking_time)) <= 45 && pref.walking_enabled) {
      pickedCat = 'walking';
    } else if (local.minutes >= bedMin - 90 && local.minutes < bedMin && pref.night_enabled) {
      pickedCat = 'night';
    } else if (local.minutes >= 1020 && local.minutes < 1200 && pref.evening_enabled) {
      pickedCat = 'evening';
    } else if (pref.water_enabled) {
      pickedCat = 'water';
    } else if (pref.afternoon_enabled && local.minutes >= 720 && local.minutes < 1020) {
      pickedCat = 'water';
    }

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

  return Response.json({
    ok: true,
    mode: 'dispatch',
    medicineCount,
    appointmentCount,
    lifestyleCount,
  });
});
