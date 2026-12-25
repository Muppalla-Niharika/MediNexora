import { fromZonedTime, toZonedTime } from 'date-fns-tz';

export function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 80) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function hhmmToMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Adds whole calendar days to a YYYY-MM-DD date string using pure UTC calendar
 * arithmetic (never affected by DST or server timezone).
 */
export function addCalendarDays(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) throw new Error(`Invalid YYYY-MM-DD date: ${dateStr}`);
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalClockParts(now: Date, timeZone = 'Asia/Kolkata') {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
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
  const dayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  return {
    dateStr: `${pick('year')}-${pick('month')}-${pick('day')}`,
    dayOfWeek: dayMap[pick('weekday')] ?? 0,
    minutes: hour * 60 + minute,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Converts a local calendar date (YYYY-MM-DD) and wall-clock time (HH:MM) in
 * the given IANA timezone to the exact UTC ISO timestamp using `fromZonedTime`.
 *
 * Correctly handles evening IST times (>= 18:30), midnight crossings, month/year
 * boundaries, leap years, and DST transitions across all IANA timezones.
 */
export function zonedDateTimeToUtcIso(
  dateStr: string,
  timeStr: string,
  timeZone = 'Asia/Kolkata',
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    throw new Error(`Invalid date format: ${dateStr}`);
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim())) {
    throw new Error(`Invalid time format: ${timeStr}`);
  }
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  const utcDate = fromZonedTime(`${dateStr.trim()}T${timeStr.trim()}:00`, safeTz);
  if (Number.isNaN(utcDate.getTime())) {
    throw new Error(`Could not convert ${dateStr} ${timeStr} in ${safeTz}`);
  }
  return utcDate.toISOString();
}

/**
 * Converts a UTC ISO timestamp back into local YYYY-MM-DD and HH:MM in the
 * patient's chosen IANA timezone.
 */
export function utcIsoToZonedDateTime(
  utcIso: string,
  timeZone = 'Asia/Kolkata',
): { dateStr: string; timeStr: string } {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  const zoned = toZonedTime(new Date(utcIso), safeTz);
  const y = zoned.getFullYear();
  const m = String(zoned.getMonth() + 1).padStart(2, '0');
  const d = String(zoned.getDate()).padStart(2, '0');
  const hh = String(zoned.getHours()).padStart(2, '0');
  const mm = String(zoned.getMinutes()).padStart(2, '0');
  return { dateStr: `${y}-${m}-${d}`, timeStr: `${hh}:${mm}` };
}

/**
 * Computes the next UTC ISO timestamp strictly after `now` for a medicine
 * reminder using the patient's IANA timezone, selected days (0=Sun..6=Sat),
 * multiple HH:MM times, and start/end dates.
 */
export function computeNextMedicineRunUtc(params: {
  now?: Date;
  timeZone: string;
  timesOfDay: string[];
  daysOfWeek: number[];
  startDate: string;
  endDate?: string | null;
}): string | null {
  const now = params.now ?? new Date();
  const safeTz = isValidTimeZone(params.timeZone) ? params.timeZone : 'Asia/Kolkata';
  const validTimes = [
    ...new Set(params.timesOfDay.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t))),
  ].sort();
  const daySet = new Set(params.daysOfWeek.filter((d) => d >= 0 && d <= 6));

  if (validTimes.length === 0 || daySet.size === 0) return null;

  const todayLocal = getLocalClockParts(now, safeTz);

  for (let offset = 0; offset <= 14; offset++) {
    const candidateDateStr = addCalendarDays(todayLocal.dateStr, offset);
    if (candidateDateStr < params.startDate) continue;
    if (params.endDate && candidateDateStr > params.endDate) return null;

    const [cy, cm, cd] = candidateDateStr.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(cy!, cm! - 1, cd!)).getUTCDay();
    if (!daySet.has(dayOfWeek)) continue;

    for (const timeStr of validTimes) {
      const candidateIso = zonedDateTimeToUtcIso(candidateDateStr, timeStr, safeTz);
      if (new Date(candidateIso).getTime() > now.getTime()) {
        return candidateIso;
      }
    }
  }

  return null;
}

/**
 * Generates scheduled dose slots (UTC ISO) for `daysAhead` calendar days so
 * the UI binds every patient response directly to its exact scheduled dose.
 */
export function computeUpcomingDoseSlots(params: {
  now?: Date;
  timeZone: string;
  timesOfDay: string[];
  daysOfWeek: number[];
  startDate: string;
  endDate?: string | null;
  daysAhead?: number;
}): Array<{ scheduledForIso: string; localDate: string; localTime: string }> {
  const now = params.now ?? new Date();
  const safeTz = isValidTimeZone(params.timeZone) ? params.timeZone : 'Asia/Kolkata';
  const daysAhead = params.daysAhead ?? 1;
  const validTimes = [
    ...new Set(params.timesOfDay.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t))),
  ].sort();
  const daySet = new Set(params.daysOfWeek.filter((d) => d >= 0 && d <= 6));
  const todayLocal = getLocalClockParts(now, safeTz);

  const slots: Array<{ scheduledForIso: string; localDate: string; localTime: string }> = [];
  for (let offset = 0; offset <= daysAhead; offset++) {
    const candidateDateStr = addCalendarDays(todayLocal.dateStr, offset);
    if (candidateDateStr < params.startDate) continue;
    if (params.endDate && candidateDateStr > params.endDate) break;

    const [cy, cm, cd] = candidateDateStr.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(cy!, cm! - 1, cd!)).getUTCDay();
    if (!daySet.has(dayOfWeek)) continue;

    for (const timeStr of validTimes) {
      slots.push({
        scheduledForIso: zonedDateTimeToUtcIso(candidateDateStr, timeStr, safeTz),
        localDate: candidateDateStr,
        localTime: timeStr,
      });
    }
  }
  return slots;
}

export function isWithinQuietHours(currentMinutes: number, wakeTime: string, bedtime: string): boolean {
  const wakeMin = hhmmToMinutes(wakeTime);
  const bedMin = hhmmToMinutes(bedtime);
  if (bedMin > wakeMin) {
    return currentMinutes >= bedMin || currentMinutes < wakeMin;
  }
  return currentMinutes >= bedMin && currentMinutes < wakeMin;
}

/**
 * Validates that `scheduledForIso` is a genuine scheduled slot for the given
 * medicine in the patient's IANA timezone, permitting yesterday's doses as well
 * as today's and upcoming doses (Section 4.2).
 */
export function isValidMedicineSlotUtc(params: {
  scheduledForIso: string;
  timeZone: string;
  timesOfDay: string[];
  daysOfWeek: number[];
  startDate: string;
  endDate?: string | null;
  now?: Date;
}): boolean {
  const d = new Date(params.scheduledForIso);
  if (Number.isNaN(d.getTime())) return false;
  const targetMs = d.getTime();
  const safeTz = isValidTimeZone(params.timeZone) ? params.timeZone : 'Asia/Kolkata';
  const now = params.now ?? new Date();
  const todayLocal = getLocalClockParts(now, safeTz);
  const yesterdayStr = addCalendarDays(todayLocal.dateStr, -1);

  const localSlot = utcIsoToZonedDateTime(d.toISOString(), safeTz);
  // Only allow slots from yesterday onward (and reject arbitrary distant future dates > 14d)
  const maxDateStr = addCalendarDays(todayLocal.dateStr, 14);
  if (localSlot.dateStr < yesterdayStr || localSlot.dateStr > maxDateStr) return false;
  if (localSlot.dateStr < params.startDate) return false;
  if (params.endDate && localSlot.dateStr > params.endDate) return false;

  const [cy, cm, cd] = localSlot.dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(cy!, cm! - 1, cd!)).getUTCDay();
  if (!params.daysOfWeek.includes(dow)) return false;
  if (!params.timesOfDay.includes(localSlot.timeStr)) return false;

  const canonicalIso = zonedDateTimeToUtcIso(localSlot.dateStr, localSlot.timeStr, safeTz);
  return Math.abs(new Date(canonicalIso).getTime() - targetMs) < 60_000;
}

export function formatInTimeZoneWithLabel(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  return `${d.toLocaleString('en-IN', { timeZone: safeTz, dateStyle: 'medium', timeStyle: 'short' })} (${safeTz})`;
}

export const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
] as const;

export const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const FULL_DAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;
