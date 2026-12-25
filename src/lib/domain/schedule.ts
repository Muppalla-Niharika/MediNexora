export function hhmmToMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function getLocalClockParts(now: Date, timeZone = 'Asia/Kolkata') {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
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
  };
}

/**
 * Computes the next UTC ISO timestamp for a medicine reminder based on the
 * patient's IANA timezone, selected days (0=Sun..6=Sat), multiple HH:MM times,
 * and start/end dates.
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
  const validTimes = [...new Set(params.timesOfDay.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t)))].sort();
  const daySet = new Set(params.daysOfWeek.filter((d) => d >= 0 && d <= 6));

  if (validTimes.length === 0 || daySet.size === 0) return null;

  for (let offset = 0; offset <= 14; offset++) {
    const probeDate = new Date(now.getTime() + offset * 86_400_000);
    const local = getLocalClockParts(probeDate, params.timeZone);
    if (local.dateStr < params.startDate) continue;
    if (params.endDate && local.dateStr > params.endDate) return null;
    if (!daySet.has(local.dayOfWeek)) continue;

    for (const timeStr of validTimes) {
      const targetMin = hhmmToMinutes(timeStr);
      if (offset === 0 && targetMin <= local.minutes) continue;

      const guessUtc = new Date(`${local.dateStr}T${timeStr}:00Z`);
      const probeLocal = getLocalClockParts(guessUtc, params.timeZone);
      const diffMin = probeLocal.minutes - targetMin;
      const adjustedUtc = new Date(guessUtc.getTime() - diffMin * 60_000);

      if (adjustedUtc.getTime() > now.getTime()) {
        return adjustedUtc.toISOString();
      }
    }
  }

  return null;
}

export function isWithinQuietHours(currentMinutes: number, wakeTime: string, bedtime: string): boolean {
  const wakeMin = hhmmToMinutes(wakeTime);
  const bedMin = hhmmToMinutes(bedtime);
  if (bedMin > wakeMin) {
    return currentMinutes >= bedMin || currentMinutes < wakeMin;
  }
  return currentMinutes >= bedMin && currentMinutes < wakeMin;
}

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
