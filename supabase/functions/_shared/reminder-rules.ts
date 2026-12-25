/**
 * Single authoritative source of truth for Medinexora reminder rules,
 * scheduling helpers, push endpoint validation, storage-key validation,
 * and all 20 optional lifestyle/funny wellness messages (R6).
 *
 * Pure TypeScript — zero Deno-only or Node-only imports so Supabase Edge
 * Functions, Next.js server code, and automated tests import the exact same module.
 */

export const CRITICAL_REMINDER_VALIDITY_MS = 4 * 60 * 60 * 1000; // 4 hours
export const RETRY_BACKOFF_MINUTES = [5, 15, 45] as const;
export const MAX_TOTAL_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1; // initial send + 3 retries
export const FOLLOWUP_DELAY_MINUTES = 30;
export const OUTAGE_BATCH_LIMIT = 50;

export const AUTHORITATIVE_PATIENT_RESPONSES = new Set([
  'taken',
  'skipped',
  'missed',
  'snoozed',
]);

export function getNextRetryBackoffMinutes(attemptsAlreadyMade: number): number | null {
  if (attemptsAlreadyMade <= 0) return RETRY_BACKOFF_MINUTES[0];
  const idx = attemptsAlreadyMade - 1;
  return RETRY_BACKOFF_MINUTES[idx] ?? null;
}

export interface RetryDecisionInput {
  patientDoseStatus: string;
  medicineExists: boolean;
  medicineStatus: string | null;
  medicineRemindersEnabled: boolean;
  pushEnabled: boolean;
  scheduledForIso: string;
  attemptsAlreadyMade: number;
  nowMs?: number;
}

export type RetryDecision =
  | { action: 'send' }
  | { action: 'cancel'; reason: string }
  | { action: 'expire'; reason: string };

export function evaluateDoseRetry(input: RetryDecisionInput): RetryDecision {
  // N2: Patient responses are ALWAYS authoritative — never resend or overwrite!
  if (AUTHORITATIVE_PATIENT_RESPONSES.has(input.patientDoseStatus)) {
    return { action: 'cancel', reason: 'patient_already_responded' };
  }

  // N6: Cancelled if medicine deleted, paused, stopped, or reminders disabled
  if (!input.medicineExists) {
    return { action: 'cancel', reason: 'medicine_deleted' };
  }
  if (input.medicineStatus !== 'active') {
    return { action: 'cancel', reason: `medicine_${input.medicineStatus ?? 'inactive'}` };
  }
  if (!input.medicineRemindersEnabled || !input.pushEnabled) {
    return { action: 'cancel', reason: 'reminders_disabled' };
  }

  // G5: Enforce 4-hour validity window
  const nowMs = input.nowMs ?? Date.now();
  const scheduledMs = new Date(input.scheduledForIso).getTime();
  if (Number.isNaN(scheduledMs) || nowMs - scheduledMs > CRITICAL_REMINDER_VALIDITY_MS) {
    return { action: 'expire', reason: 'validity_window_expired' };
  }

  // G5: Enforce max attempt count (initial + 3 retries: 5m, 15m, 45m)
  if (input.attemptsAlreadyMade >= MAX_TOTAL_ATTEMPTS) {
    return { action: 'expire', reason: 'max_retries_exhausted' };
  }

  return { action: 'send' };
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

export function isAllowedPushEndpoint(raw: string): boolean {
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

export function isValidStorageKey(ownerId: string, profileId: string, key: string): boolean {
  if (!UUID_RE.test(ownerId) || !UUID_RE.test(profileId)) return false;
  if (key.includes('..') || key.includes('\\') || key.includes('//')) return false;
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  const [p0, p1, p2] = parts;
  if (!p0 || !p1 || !p2) return false;
  return (
    p0.toLowerCase() === ownerId.toLowerCase() &&
    p1.toLowerCase() === profileId.toLowerCase() &&
    /^[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp)$/i.test(p2)
  );
}

/**
 * R6: Restored all 20 optional lifestyle/funny wellness messages (5 categories × 2 simple + 2 funny).
 */
export const LIFESTYLE_POOLS = {
  morning: {
    simple: [
      'Good morning. Start your day with a glass of water and breakfast.',
      'Morning check-in: have you had your breakfast yet?',
    ],
    funny: [
      'Good morning! Have you woken up? Go freshen up and get yourself a glass of milk!',
      'Hey sleepyhead! Rise and shine — breakfast is waiting.',
    ],
  },
  water: {
    simple: [
      'Water check: pause for a glass of water.',
      'When was the last time you had some water?',
    ],
    funny: [
      'Your phone is hydrated with battery. What about you? Take a sip of water!',
      'Your body needs water too, not just your phone needs charging!',
    ],
  },
  walking: {
    simple: [
      'Activity reminder: take a short walk or stretch if it suits your day.',
      'A gentle stretch or walk might be a nice break right now.',
    ],
    funny: [
      'You have been sitting for a while. How about stretching your legs?',
      'Today’s walking goal is still politely waiting for you!',
    ],
  },
  evening: {
    simple: [
      'Evening check-in: remember your evening water and calm break.',
      'How was your day? Take a moment to check in with yourself.',
    ],
    funny: [
      'It is evening already! Time to pause screens and grab some water.',
      'You survived another busy day. Treat yourself to a glass of water!',
    ],
  },
  night: {
    simple: [
      'Getting late — time to complete your bedtime routine.',
      'Time to slow down and get some rest.',
    ],
    funny: [
      'Scrolling for "5 more minutes" never ends in 5 minutes. Get some rest!',
      'Your pillow has been waiting patiently all day.',
    ],
  },
} as const;

export function hhmmToMinutes(hhmm: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 80) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getLocalClock(now: Date, tz: string): { dateStr: string; minutes: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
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

export function isQuietHours(currentMin: number, wakeMin: number, bedMin: number): boolean {
  return bedMin > wakeMin
    ? currentMin >= bedMin || currentMin < wakeMin
    : currentMin >= bedMin && currentMin < wakeMin;
}

export type ZonedToUtcFn = (localDateTimeIsoNoOffset: string, timeZone: string) => Date;

export function computeNextMedicineRun(
  afterDate: Date,
  tz: string,
  times: string[],
  daysOfWeek: number[],
  startDate: string,
  endDate: string | null,
  zonedToUtc: ZonedToUtcFn,
): string | null {
  const sortedTimes = [
    ...new Set(times.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t))),
  ].sort();
  const daySet = new Set(daysOfWeek.filter((d) => d >= 0 && d <= 6));
  if (sortedTimes.length === 0 || daySet.size === 0) return null;

  const startLocal = getLocalClock(afterDate, tz);
  for (let offset = 0; offset <= 14; offset++) {
    const candidateDate = addCalendarDays(startLocal.dateStr, offset);
    if (candidateDate < startDate) continue;
    if (endDate && candidateDate > endDate) return null;

    const [cy, cm, cd] = candidateDate.split('-').map(Number);
    if (cy === undefined || cm === undefined || cd === undefined) continue;
    const dow = new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay();
    if (!daySet.has(dow)) continue;

    for (const t of sortedTimes) {
      const utcDate = zonedToUtc(`${candidateDate}T${t}:00`, tz);
      if (utcDate.getTime() > afterDate.getTime()) return utcDate.toISOString();
    }
  }
  return null;
}

/**
 * Computes missed slots strictly older than the 4-hour validity window starting
 * from `firstMissedIso`, up to `batchLimit`, plus the next cursor (`nextRunAfterBatch`)
 * so large multi-day outages are drained cleanly without dropping a single slot.
 */
export function computeOutageMissedSlots(params: {
  firstMissedIso: string;
  now: Date;
  tz: string;
  times: string[];
  daysOfWeek: number[];
  startDate: string;
  endDate: string | null;
  zonedToUtc: ZonedToUtcFn;
  batchLimit?: number;
}): { missedSlots: string[]; nextRunAfterBatch: string | null; moreMissedRemain: boolean } {
  const limit = params.batchLimit ?? OUTAGE_BATCH_LIMIT;
  const cutoffMs = params.now.getTime() - CRITICAL_REMINDER_VALIDITY_MS;
  const missedSlots: string[] = [];

  let cursorMs = new Date(params.firstMissedIso).getTime();
  if (Number.isNaN(cursorMs)) {
    return { missedSlots: [], nextRunAfterBatch: null, moreMissedRemain: false };
  }

  let currentIso: string | null = new Date(cursorMs).toISOString();
  while (currentIso && missedSlots.length < limit) {
    const ms = new Date(currentIso).getTime();
    if (ms >= cutoffMs) break;
    missedSlots.push(currentIso);
    currentIso = computeNextMedicineRun(
      new Date(ms),
      params.tz,
      params.times,
      params.daysOfWeek,
      params.startDate,
      params.endDate,
      params.zonedToUtc,
    );
  }

  const moreMissedRemain = Boolean(currentIso && new Date(currentIso).getTime() < cutoffMs);
  return {
    missedSlots,
    nextRunAfterBatch: currentIso,
    moreMissedRemain,
  };
}
