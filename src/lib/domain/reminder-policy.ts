/**
 * Authoritative reminder retry policy & collision-safe ZIP filename helper.
 * Pure functions shared across server logic and unit/behavioural tests.
 */

export const CRITICAL_REMINDER_VALIDITY_MS = 4 * 60 * 60 * 1000; // 4 hours
export const RETRY_BACKOFF_MINUTES = [5, 15, 45] as const;
export const MAX_TOTAL_ATTEMPTS = RETRY_BACKOFF_MINUTES.length + 1; // initial send + 3 retries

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

/**
 * G12 fix: Collision-safe ZIP entry naming.
 * Properly handles `a.pdf`, `a (2).pdf`, `a.pdf` -> `a.pdf`, `a (2).pdf`, `a (3).pdf`.
 * Case-insensitive uniqueness protects extraction on Windows/macOS.
 */
export function allocateUniqueZipEntryName(original: string, usedLower: Set<string>): string {
  const safeBase = (original || 'document').replace(/[\\/]/g, '_').trim() || 'document';
  if (!usedLower.has(safeBase.toLowerCase())) {
    usedLower.add(safeBase.toLowerCase());
    return safeBase;
  }

  const dotIdx = safeBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeBase.slice(0, dotIdx) : safeBase;
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx) : '';

  let counter = 2;
  while (counter < 10_000) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }
  const fallback = `${stem} (${Date.now()})${ext}`;
  usedLower.add(fallback.toLowerCase());
  return fallback;
}
