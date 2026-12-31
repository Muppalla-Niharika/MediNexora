import {
  addCalendarDays,
  DAY_LABELS,
  getLocalClockParts,
  zonedDateTimeToUtcIso,
} from './schedule';

export const MAX_EXPERIENCE_NOTE_WORDS = 250;
export const MAX_SNOOZES_PER_DOSE = 3;
export const ALLOWED_SNOOZE_MINUTES = [10, 15, 30, 60] as const;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export interface RefillInput {
  quantityRemaining: number | null;
  quantityUnit: string;
  doseQuantity: number;
  timesOfDay: string[];
  daysOfWeek: number[];
  refillThreshold: number | null;
  refillThresholdDays: number;
  timeZone: string;
  status: string;
  startDate?: string | null;
  endDate?: string | null;
  now?: Date;
}

export interface RefillEstimate {
  trackingEnabled: boolean;
  dailyConsumption: number;
  estimatedDaysRemaining: number | null;
  estimatedRunOutDate: string | null;
  needsRefill: boolean;
  severity: 'ok' | 'low' | 'critical' | 'untracked';
  reason: string | null;
}

/**
 * Computes honest medicine refill run-out estimates from the user's entered
 * remaining supply and prescribed schedule. Never prescribes or recommends refills.
 */
export function calculateRefillEstimate(input: RefillInput): RefillEstimate {
  if (input.quantityRemaining === null || input.quantityRemaining === undefined) {
    return {
      trackingEnabled: false,
      dailyConsumption: 0,
      estimatedDaysRemaining: null,
      estimatedRunOutDate: null,
      needsRefill: false,
      severity: 'untracked',
      reason: null,
    };
  }

  const now = input.now ?? new Date();
  const safeRemaining = Math.max(0, Number(input.quantityRemaining));
  const safeDoseQty = Math.max(0.01, Number(input.doseQuantity || 1));
  const timesCount = new Set(input.timesOfDay.filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t))).size;
  const daysCount = new Set(input.daysOfWeek.filter((d) => d >= 0 && d <= 6)).size;

  const dailyConsumption =
    input.status === 'active' && timesCount > 0 && daysCount > 0
      ? Number(((safeDoseQty * timesCount * daysCount) / 7).toFixed(2))
      : 0;

  if (safeRemaining === 0) {
    const todayLocal = getLocalClockParts(now, input.timeZone).dateStr;
    return {
      trackingEnabled: true,
      dailyConsumption,
      estimatedDaysRemaining: 0,
      estimatedRunOutDate: todayLocal,
      needsRefill: true,
      severity: 'critical',
      reason: `0 ${input.quantityUnit} remaining`,
    };
  }

  const estimatedDaysRemaining =
    dailyConsumption > 0 ? Math.floor(safeRemaining / dailyConsumption) : null;
  const todayLocal = getLocalClockParts(now, input.timeZone).dateStr;
  // A medicine that has not started yet uses no supply until its first day.
  const firstUseDay = input.startDate && input.startDate > todayLocal ? input.startDate : todayLocal;
  const estimatedRunOutDate =
    estimatedDaysRemaining !== null ? addCalendarDays(firstUseDay, estimatedDaysRemaining) : null;

  // If course ends before supply runs out, no refill alert is needed
  const courseEndsBeforeRunOut = Boolean(
    input.endDate && estimatedRunOutDate && input.endDate < estimatedRunOutDate,
  );

  const hitCountThreshold =
    input.refillThreshold !== null &&
    input.refillThreshold !== undefined &&
    safeRemaining <= input.refillThreshold;

  const hitDaysThreshold =
    !courseEndsBeforeRunOut &&
    estimatedDaysRemaining !== null &&
    estimatedDaysRemaining <= input.refillThresholdDays;

  const needsRefill = input.status === 'active' && (hitCountThreshold || hitDaysThreshold);
  const severity: RefillEstimate['severity'] = !needsRefill
    ? 'ok'
    : (estimatedDaysRemaining !== null && estimatedDaysRemaining <= 2) ||
        safeRemaining <= safeDoseQty * 2
      ? 'critical'
      : 'low';

  let reason: string | null = null;
  if (needsRefill) {
    if (hitCountThreshold && hitDaysThreshold && estimatedDaysRemaining !== null) {
      reason = `${safeRemaining} ${input.quantityUnit} left (~${estimatedDaysRemaining} day${estimatedDaysRemaining === 1 ? '' : 's'})`;
    } else if (hitCountThreshold) {
      reason = `At or below your ${input.refillThreshold} ${input.quantityUnit} threshold`;
    } else if (estimatedDaysRemaining !== null) {
      reason = `Estimated ~${estimatedDaysRemaining} day${estimatedDaysRemaining === 1 ? '' : 's'} of supply remaining`;
    }
  }

  return {
    trackingEnabled: true,
    dailyConsumption,
    estimatedDaysRemaining,
    estimatedRunOutDate,
    needsRefill,
    severity,
    reason,
  };
}

export interface WeeklyAdherenceMedicine {
  id: string;
  name: string;
  times_of_day: string[];
  days_of_week: number[];
  start_date: string;
  end_date: string | null;
  status: string;
}

export interface WeeklyAdherenceLog {
  id: string;
  medicine_id: string;
  scheduled_for: string;
  status: string;
  delivery_status: string;
}

export interface AdherenceDayBucket {
  dateStr: string;
  dayLabel: string;
  isToday: boolean;
  taken: number;
  missed: number;
  skipped: number;
  snoozed: number;
  unconfirmed: number;
  deliveryFailed: number;
  upcoming: number;
  totalScheduled: number;
}

export interface WeeklyAdherenceSummary {
  days: AdherenceDayBucket[];
  taken: number;
  missed: number;
  skipped: number;
  snoozed: number;
  unconfirmed: number;
  deliveryFailed: number;
  totalDue: number;
  adherencePct: number | null;
}

/**
 * Builds an honest 7-day rolling adherence view (today and the previous 6 days)
 * strictly from the user's real medicine schedules and logged responses.
 * Unconfirmed / delivery-failed doses are kept separate from genuinely missed doses.
 */
export function buildWeeklyAdherence(params: {
  medicines: WeeklyAdherenceMedicine[];
  doseLogs: WeeklyAdherenceLog[];
  timeZone: string;
  now?: Date;
}): WeeklyAdherenceSummary {
  const now = params.now ?? new Date();
  const nowMs = now.getTime();
  const todayLocal = getLocalClockParts(now, params.timeZone).dateStr;

  const logMap = new Map<string, WeeklyAdherenceLog>();
  for (const log of params.doseLogs) {
    const key = `${log.medicine_id}:${new Date(log.scheduled_for).toISOString()}`;
    logMap.set(key, log);
  }

  const days: AdherenceDayBucket[] = [];
  let taken = 0;
  let missed = 0;
  let skipped = 0;
  let snoozed = 0;
  let unconfirmed = 0;
  let deliveryFailed = 0;

  for (let offset = -6; offset <= 0; offset++) {
    const dateStr = addCalendarDays(todayLocal, offset);
    const [cy, cm, cd] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(cy!, cm! - 1, cd!)).getUTCDay();

    const bucket: AdherenceDayBucket = {
      dateStr,
      dayLabel: DAY_LABELS[dow] ?? 'Day',
      isToday: offset === 0,
      taken: 0,
      missed: 0,
      skipped: 0,
      snoozed: 0,
      unconfirmed: 0,
      deliveryFailed: 0,
      upcoming: 0,
      totalScheduled: 0,
    };

    for (const m of params.medicines) {
      if (m.status !== 'active') continue;
      if (dateStr < m.start_date) continue;
      if (m.end_date && dateStr > m.end_date) continue;
      if (!m.days_of_week.includes(dow)) continue;

      for (const hhmm of [...new Set(m.times_of_day)]) {
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(hhmm)) continue;
        const slotIso = zonedDateTimeToUtcIso(dateStr, hhmm, params.timeZone);
        const slotMs = new Date(slotIso).getTime();
        const log = logMap.get(`${m.id}:${slotIso}`);
        bucket.totalScheduled++;

        if (log) {
          if (log.status === 'taken') {
            bucket.taken++;
            taken++;
          } else if (log.status === 'missed') {
            bucket.missed++;
            missed++;
          } else if (log.status === 'skipped') {
            bucket.skipped++;
            skipped++;
          } else if (log.status === 'snoozed') {
            bucket.snoozed++;
            snoozed++;
          } else if (log.status === 'delivery_failed' || log.delivery_status === 'failed') {
            bucket.deliveryFailed++;
            deliveryFailed++;
          } else {
            bucket.unconfirmed++;
            unconfirmed++;
          }
        } else if (slotMs <= nowMs) {
          bucket.unconfirmed++;
          unconfirmed++;
        } else {
          bucket.upcoming++;
        }
      }
    }

    days.push(bucket);
  }

  // Adherence % strictly compares Taken vs. resolved+unconfirmed due doses (never upcoming future slots)
  const totalDue = taken + missed + skipped + snoozed + unconfirmed + deliveryFailed;
  const adherencePct = totalDue > 0 ? Math.round((taken / totalDue) * 100) : null;

  return {
    days,
    taken,
    missed,
    skipped,
    snoozed,
    unconfirmed,
    deliveryFailed,
    totalDue,
    adherencePct,
  };
}

export interface EscalationCandidateGrant {
  id: string;
  caregiver_name: string;
  status: string;
  can_receive_missed_dose_alerts: boolean;
  escalation_delay_minutes: number;
}

export interface EscalationCandidateLog {
  id: string;
  medicine_id: string;
  scheduled_for: string;
  status: string;
}

/**
 * Pure evaluator identifying unconfirmed/missed doses eligible for consented
 * caregiver escalation. Never escalates taken/skipped/snoozed doses or revoked grants.
 */
export function findEligibleMissedDoseEscalations(params: {
  grants: EscalationCandidateGrant[];
  doseLogs: EscalationCandidateLog[];
  existingKeys: Set<string>;
  nowMs?: number;
}): Array<{ grantId: string; caregiverName: string; doseLogId: string; medicineId: string; scheduledFor: string; reason: string }> {
  const nowMs = params.nowMs ?? Date.now();
  const activeGrants = params.grants.filter(
    (g) => g.status === 'active' && g.can_receive_missed_dose_alerts,
  );
  if (activeGrants.length === 0) return [];

  const results: Array<{
    grantId: string;
    caregiverName: string;
    doseLogId: string;
    medicineId: string;
    scheduledFor: string;
    reason: string;
  }> = [];

  for (const log of params.doseLogs) {
    // Only genuinely missed or past-delay unconfirmed doses qualify
    if (!['missed', 'unconfirmed', 'reminded'].includes(log.status)) continue;
    const schedMs = new Date(log.scheduled_for).getTime();
    if (Number.isNaN(schedMs) || schedMs > nowMs) continue;

    for (const grant of activeGrants) {
      const key = `${grant.id}:${log.id}`;
      if (params.existingKeys.has(key)) continue;
      const delayMs = grant.escalation_delay_minutes * 60_000;
      if (nowMs - schedMs >= delayMs) {
        results.push({
          grantId: grant.id,
          caregiverName: grant.caregiver_name,
          doseLogId: log.id,
          medicineId: log.medicine_id,
          scheduledFor: log.scheduled_for,
          reason:
            log.status === 'missed'
              ? `Dose marked missed (${grant.escalation_delay_minutes} min window passed)`
              : `Dose still unconfirmed after ${grant.escalation_delay_minutes} minutes`,
        });
      }
    }
  }
  return results;
}

/** A snoozed dose is stored as waiting for its next reminder; screens show it as snoozed until then. */
export function visibleDoseStatus(
  log: { status: string; delivery_status?: string | null; snoozed_until?: string | null },
  nowMs: number = Date.now(),
): string {
  const waiting = log.status === 'reminded' && log.delivery_status === 'retry_scheduled' && log.snoozed_until;
  return waiting && new Date(log.snoozed_until as string).getTime() > nowMs ? 'snoozed' : log.status;
}

/** Plain sentence about the supply a person entered, e.g. "You have 1 tablet. Enough for 1 dose, and you take 2 doses a day." */
export function describeSupply(input: {
  quantity: number;
  unit: string;
  doseQuantity: number;
  dosesPerDay: number;
  estimatedDaysRemaining: number | null;
}): string {
  const { quantity, unit, doseQuantity, dosesPerDay, estimatedDaysRemaining: days } = input;
  const one = unit.replace(/s$/, '');
  const amount = `${quantity} ${quantity === 1 ? one : unit}`;
  if (quantity <= 0) return `You have no ${unit} left.`;
  if (days === null) return `You have ${amount}.`;
  if (days >= 1) return `You have ${amount}. Enough for about ${days} day${days === 1 ? '' : 's'}.`;
  const doses = Math.floor(quantity / Math.max(0.01, doseQuantity));
  if (doses < 1) return `You have ${amount}. That is less than one dose.`;
  return `You have ${amount}. Enough for ${doses} dose${doses === 1 ? '' : 's'}, and you take ${dosesPerDay} doses a day.`;
}
