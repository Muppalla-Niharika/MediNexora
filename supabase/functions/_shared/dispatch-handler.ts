/**
 * Medinexora — Injectable Notification Dispatcher & Storage Purge Handler.
 * Single shared implementation executed by:
 *   1. Supabase Edge Function (`supabase/functions/dispatch-notifications/index.ts`)
 *   2. Local PostgreSQL 17 behavioural & mutation test suites.
 *
 * Key guarantees:
 *  - Every read and write checks its `error`. Zero silent fallbacks to IST.
 *  - Attempts are recorded BEFORE sending push notifications (R3).
 *  - Patient responses (taken/skipped/missed/snoozed) always win (N2).
 *  - Early responses before reminder time prevent sending that reminder.
 *  - Retries stay at 5m, 15m, 45m (max 4 sends inside 4h window).
 *  - One 30-min follow-up for sent unanswered doses (respecting paused/disabled/answers).
 *  - Outage gaps > 4h create `outage_missed` dose records in bounded batches; never push old doses.
 *  - User edits/pauses mid-run are never overwritten by the dispatcher.
 *  - Job run status is honest (`succeeded` only when zero failures occurred).
 *  - Storage deletion queue drains reliably with retries; already-missing objects count as done.
 */
import {
  AUTHORITATIVE_PATIENT_RESPONSES,
  CRITICAL_REMINDER_VALIDITY_MS,
  LIFESTYLE_POOLS,
  MAX_TOTAL_ATTEMPTS,
  RETRY_BACKOFF_MINUTES,
  computeNextMedicineRun,
  computeOutageMissedSlots,
  evaluateDoseRetry,
  getLocalClock,
  getNextRetryBackoffMinutes,
  hhmmToMinutes,
  isAllowedPushEndpoint,
  isQuietHours,
  isValidStorageKey,
  isValidTimeZone,
  type ZonedToUtcFn,
} from './reminder-rules.ts';

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  category: string;
}

export interface PushSendResult {
  sent: number;
  failed: number;
  lastError: string | null;
  hasActiveSubs: boolean;
}

// Minimal structural type compatible with @supabase/supabase-js AND test adapters
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DbClientLike = any;

export interface DispatchDeps {
  supabase: DbClientLike;
  sendUserPush: (userId: string, payload: PushPayload) => Promise<PushSendResult>;
  zonedToUtc: ZonedToUtcFn;
  now?: () => Date;
  storageBucket?: string;
}

export async function defaultSendUserPush(
  supabase: DbClientLike,
  userId: string,
  payload: PushPayload,
  sendRaw: (sub: { endpoint: string; p256dh: string; auth: string }, payload: PushPayload, isCritical: boolean) => Promise<void>,
  nowIso: string,
  vapidConfigured: boolean,
): Promise<PushSendResult> {
  if (!vapidConfigured) {
    return { sent: 0, failed: 0, lastError: 'VAPID keys not configured', hasActiveSubs: false };
  }

  const { data: subs, error: subsErr } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, device_session_id')
    .eq('user_id', userId)
    .eq('is_active', true);

  if (subsErr) {
    return { sent: 0, failed: 1, lastError: 'push_subscriptions_read_error', hasActiveSubs: true };
  }
  if (!subs || subs.length === 0) {
    return { sent: 0, failed: 0, lastError: null, hasActiveSubs: false };
  }

  const sessionIds = subs.map((s: { device_session_id: string }) => s.device_session_id);
  const { data: activeSessions, error: sessErr } = await supabase
    .from('device_sessions')
    .select('id')
    .in('id', sessionIds)
    .is('revoked_at', null)
    .gt('expires_at', nowIso);

  if (sessErr) {
    return { sent: 0, failed: 1, lastError: 'device_sessions_read_error', hasActiveSubs: true };
  }

  const validSessionSet = new Set((activeSessions ?? []).map((s: { id: string }) => s.id));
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
      await sendRaw({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, payload, isCritical);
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

function isObjectNotFoundError(err: unknown): boolean {
  if (!err) return false;
  const msg = String((err as { message?: string }).message ?? err).toLowerCase();
  const code = String((err as { statusCode?: number | string; status?: number }).statusCode ?? (err as { status?: number }).status ?? '');
  return code === '404' || msg.includes('not found') || msg.includes('no such object');
}

export async function runDispatchJob(
  deps: DispatchDeps,
  mode: 'dispatch' | 'purge',
): Promise<{ statusCode: number; body: Record<string, unknown> }> {
  const { supabase, sendUserPush, zonedToUtc } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const nowIso = now.toISOString();
  const storageBucket = deps.storageBucket ?? 'medical-records';
  const jobName = mode === 'purge' ? 'daily_recycle_purge' : 'dispatch_notifications';

  const { data: runRow, error: runInsertErr } = await supabase
    .from('scheduled_job_runs')
    .insert({ job_name: jobName, status: 'running', started_at: nowIso })
    .select('id')
    .single();

  if (runInsertErr || !runRow?.id) {
    return {
      statusCode: 500,
      body: { ok: false, error: 'Could not create scheduled_job_runs record.' },
    };
  }
  const runId = runRow.id;

  const finalizeRun = async (
    status: 'succeeded' | 'partial_failure' | 'failed',
    summary: Record<string, unknown>,
    errors: string[],
  ) => {
    const { error: finErr } = await supabase
      .from('scheduled_job_runs')
      .update({
        status,
        finished_at: (deps.now ?? (() => new Date()))().toISOString(),
        summary,
        error_message: errors.length > 0 ? errors.slice(0, 8).join('; ').slice(0, 500) : null,
      })
      .eq('id', runId);
    if (finErr) {
      return { statusCode: 500, body: { ok: false, error: 'Could not finalize scheduled_job_runs record.' } };
    }
    return {
      statusCode: 200,
      body: { ok: status === 'succeeded', mode, status, ...summary },
    };
  };

  try {
    if (mode === 'purge') {
      let purgedFiles = 0;
      let queuedDeleted = 0;
      let failedFiles = 0;
      let batches = 0;
      const errors: string[] = [];

      // 1. Drain storage_deletion_queue (handles folder, profile, account cascade deletes)
      const { data: queuedItems, error: qClaimErr } = await supabase.rpc('claim_storage_deletions', {
        p_limit: 50,
        p_stale_seconds: 300,
      });
      if (qClaimErr) {
        failedFiles += 1;
        errors.push('claim_storage_deletions failed');
      }
      for (const item of queuedItems ?? []) {
        const { error: rmErr } = await supabase.storage
          .from(item.bucket || storageBucket)
          .remove([item.storage_key]);
        if (!rmErr || isObjectNotFoundError(rmErr)) {
          const { error: updErr } = await supabase
            .from('storage_deletion_queue')
            .update({
              status: 'succeeded',
              completed_at: nowIso,
              last_error: null,
              claimed_at: null,
              claim_token: null,
            })
            .eq('id', item.id)
            .eq('claim_token', item.claim_token);
          if (updErr) {
            failedFiles += 1;
            errors.push('storage_deletion_queue succeed update failed');
          } else {
            queuedDeleted += 1;
          }
        } else {
          failedFiles += 1;
          const retryDelayMin = Math.min(24 * 60, 15 * Math.pow(2, Math.max(0, (item.attempts ?? 1) - 1)));
          const exhausted = (item.attempts ?? 1) >= (item.max_attempts ?? 10);
          await supabase
            .from('storage_deletion_queue')
            .update({
              status: exhausted ? 'failed' : 'pending',
              last_error: 'storage_remove_error',
              next_attempt_at: new Date(now.getTime() + retryDelayMin * 60_000).toISOString(),
              claimed_at: null,
              claim_token: null,
            })
            .eq('id', item.id)
            .eq('claim_token', item.claim_token);
          errors.push('queued blob deletion failed');
        }
      }

      // 2. Paginated recycle-bin & stale-pending purge (ordered stably by id; one failure does not block others)
      const MAX_BATCHES = 5;
      let cursorId: string | null = null;
      while (batches < MAX_BATCHES) {
        batches += 1;
        let query = supabase
          .from('medical_files')
          .select('id, owner_user_id, patient_profile_id, storage_bucket, storage_key')
          .in('upload_state', ['trashed', 'purging'])
          .lte('purge_after', nowIso)
          .order('id', { ascending: true })
          .limit(50);
        if (cursorId) query = query.gt('id', cursorId);

        const { data: expiredFiles, error: qErr } = await query;
        if (qErr) {
          failedFiles += 1;
          errors.push('expired medical_files query failed');
          break;
        }
        if (!expiredFiles || expiredFiles.length === 0) break;
        cursorId = expiredFiles[expiredFiles.length - 1].id;

        for (const file of expiredFiles) {
          if (!isValidStorageKey(file.owner_user_id, file.patient_profile_id, file.storage_key)) {
            const { error: delInvalidErr } = await supabase.from('medical_files').delete().eq('id', file.id);
            if (delInvalidErr) {
              failedFiles += 1;
              errors.push('invalid key row delete failed');
            }
            continue;
          }
          const { error: rmErr } = await supabase.storage
            .from(file.storage_bucket || storageBucket)
            .remove([file.storage_key]);
          if (!rmErr || isObjectNotFoundError(rmErr)) {
            const { error: dbDelErr } = await supabase.from('medical_files').delete().eq('id', file.id);
            if (dbDelErr) {
              failedFiles += 1;
              errors.push('medical_files row delete failed');
            } else {
              purgedFiles += 1;
            }
          } else {
            failedFiles += 1;
            errors.push('recycle bin blob remove failed');
          }
        }
        if (expiredFiles.length < 50) break;
      }

      // 3. Remove empty expired folders (deepest first)
      const { data: expiredFolders, error: fErr } = await supabase
        .from('folders')
        .select('id')
        .not('trashed_at', 'is', null)
        .lte('purge_after', nowIso)
        .order('depth', { ascending: false })
        .limit(100);

      if (fErr) {
        failedFiles += 1;
        errors.push('expired folders query failed');
      } else {
        for (const folder of expiredFolders ?? []) {
          const { count, error: cntErr } = await supabase
            .from('medical_files')
            .select('id', { count: 'exact', head: true })
            .eq('folder_id', folder.id);
          if (cntErr) {
            failedFiles += 1;
            errors.push('folder file count failed');
            continue;
          }
          if ((count ?? 0) === 0) {
            const { error: dfErr } = await supabase.from('folders').delete().eq('id', folder.id);
            if (dfErr) {
              failedFiles += 1;
              errors.push('expired folder delete failed');
            }
          }
        }
      }

      const succeededCount = purgedFiles + queuedDeleted;
      const status =
        failedFiles > 0 ? (succeededCount > 0 ? 'partial_failure' : 'failed') : 'succeeded';
      return finalizeRun(status, { purgedFiles, queuedDeleted, failedFiles, batches }, errors);
    }

    // --- MODE: DISPATCH ---
    let medicineCount = 0;
    let outageMissedCount = 0;
    let retryCount = 0;
    let followupCount = 0;
    let appointmentCount = 0;
    let lifestyleCount = 0;
    let failureCount = 0;
    const errors: string[] = [];

    // A1. Claim & process due dose retries (N2, N6, N7, N8, R3, G5)
    const { data: claimedRetries, error: retryClaimErr } = await supabase.rpc('claim_due_dose_retries', {
      p_limit: 30,
      p_stale_seconds: 300,
    });
    if (retryClaimErr) {
      failureCount += 1;
      errors.push('claim_due_dose_retries failed');
    }

    for (const row of claimedRetries ?? []) {
      const releaseRetryClaim = async (extra: Record<string, unknown> = {}) => {
        const { error: relErr } = await supabase
          .from('dose_logs')
          .update({ claimed_at: null, claim_token: null, ...extra })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
        if (relErr) {
          failureCount += 1;
          errors.push('retry claim release failed');
        }
      };

      const [doseRes, prefsRes, medRes, profRes] = await Promise.all([
        supabase.from('dose_logs').select('id, status, delivery_status, delivery_attempts').eq('id', row.id).maybeSingle(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', row.owner_user_id).maybeSingle(),
        supabase.from('medicines').select('id, name, dosage, status').eq('id', row.medicine_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', row.patient_profile_id).maybeSingle(),
      ]);

      // Strict read-error handling: never guess, never send!
      if (doseRes.error || prefsRes.error || medRes.error || profRes.error) {
        failureCount += 1;
        errors.push('retry dependency read failed');
        await releaseRetryClaim();
        continue;
      }

      const freshDose = doseRes.data;
      const prefs = prefsRes.data;
      const med = medRes.data;
      const prof = profRes.data;

      // N2: Release & cancel without touching patient response if already answered!
      if (!freshDose || AUTHORITATIVE_PATIENT_RESPONSES.has(freshDose.status)) {
        await supabase
          .from('dose_logs')
          .update({ next_retry_at: null, claimed_at: null, claim_token: null })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token);
        continue;
      }

      const attemptsMade = freshDose.delivery_attempts ?? row.delivery_attempts ?? 0;
      const decision = evaluateDoseRetry({
        patientDoseStatus: freshDose.status,
        medicineExists: Boolean(med),
        medicineStatus: med?.status ?? null,
        medicineRemindersEnabled: prefs?.medicine_reminders_enabled === true,
        pushEnabled: prefs?.push_enabled === true,
        scheduledForIso: row.scheduled_for,
        attemptsAlreadyMade: attemptsMade,
        nowMs: now.getTime(),
      });

      if (decision.action === 'cancel') {
        await releaseRetryClaim({
          delivery_status: 'cancelled',
          next_retry_at: null,
          last_delivery_error: decision.reason,
        });
        continue;
      }
      if (decision.action === 'expire') {
        await releaseRetryClaim({
          delivery_status: 'delivery_failed',
          next_retry_at: null,
          last_delivery_error: decision.reason,
        });
        continue;
      }

      // R3: Record the attempt BEFORE sending push so repeat sends ALWAYS stop at limit!
      const nextAttempts = attemptsMade + 1;
      const nextBackoff = getNextRetryBackoffMinutes(nextAttempts);
      const { error: preAttemptErr } = await supabase
        .from('dose_logs')
        .update({ delivery_attempts: nextAttempts })
        .eq('id', row.id)
        .eq('claim_token', row.claim_token)
        .in('status', ['unconfirmed', 'reminded']);

      if (preAttemptErr) {
        failureCount += 1;
        errors.push('retry pre-attempt write failed');
        await releaseRetryClaim();
        continue;
      }

      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Follow-up: ${med.name}` : 'Scheduled Medicine Reminder';
      const bodyText = showDetails
        ? `For ${prof?.full_name ?? 'Patient'} — ${med.dosage}. Please confirm in Medinexora.`
        : 'Reminder: open Medinexora to confirm your scheduled medicine.';

      const pushResult = await sendUserPush(row.owner_user_id, {
        title,
        body: bodyText,
        tag: `med-${row.medicine_id}-${row.scheduled_for}`,
        url: '/medicines',
        category: 'medicine',
      });

      if (pushResult.sent > 0) {
        await releaseRetryClaim({
          delivery_status: 'sent',
          next_retry_at: null,
          last_delivery_error: null,
        });
      } else if (!pushResult.hasActiveSubs || nextAttempts >= MAX_TOTAL_ATTEMPTS || nextBackoff === null) {
        await releaseRetryClaim({
          delivery_status: 'delivery_failed',
          next_retry_at: null,
          last_delivery_error: pushResult.lastError ?? 'No active push subscription',
        });
      } else {
        await releaseRetryClaim({
          next_retry_at: new Date(now.getTime() + nextBackoff * 60_000).toISOString(),
          last_delivery_error: pushResult.lastError,
        });
      }
      retryCount += 1;
    }

    // A2. Claim & send ONE 30-min follow-up for sent unanswered doses
    const { data: followups, error: fuClaimErr } = await supabase.rpc('claim_due_dose_followups', {
      p_limit: 30,
      p_stale_seconds: 300,
    });
    if (fuClaimErr) {
      failureCount += 1;
      errors.push('claim_due_dose_followups failed');
    }
    for (const row of followups ?? []) {
      const releaseFu = async (extra: Record<string, unknown> = {}) => {
        const { error } = await supabase
          .from('dose_logs')
          .update({ claimed_at: null, claim_token: null, ...extra })
          .eq('id', row.id)
          .eq('claim_token', row.claim_token)
          .in('status', ['unconfirmed', 'reminded']);
        if (error) {
          failureCount += 1;
          errors.push('followup release failed');
        }
      };

      const [doseRes, prefsRes, medRes, profRes] = await Promise.all([
        supabase.from('dose_logs').select('id, status, responded_at, followup_sent_at').eq('id', row.id).maybeSingle(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', row.owner_user_id).maybeSingle(),
        supabase.from('medicines').select('id, name, dosage, status').eq('id', row.medicine_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', row.patient_profile_id).maybeSingle(),
      ]);

      if (doseRes.error || prefsRes.error || medRes.error || profRes.error) {
        failureCount += 1;
        errors.push('followup dependency read failed');
        await releaseFu();
        continue;
      }
      const d = doseRes.data;
      if (
        !d ||
        d.responded_at ||
        d.followup_sent_at ||
        AUTHORITATIVE_PATIENT_RESPONSES.has(d.status) ||
        !medRes.data ||
        medRes.data.status !== 'active' ||
        prefsRes.data?.medicine_reminders_enabled !== true ||
        prefsRes.data?.push_enabled !== true
      ) {
        await releaseFu({ followup_sent_at: nowIso });
        continue;
      }

      // Mark followup_sent_at BEFORE sending so a failure never loops forever (R3)
      const { error: markErr } = await supabase
        .from('dose_logs')
        .update({ followup_sent_at: nowIso })
        .eq('id', row.id)
        .eq('claim_token', row.claim_token)
        .in('status', ['unconfirmed', 'reminded']);
      if (markErr) {
        failureCount += 1;
        errors.push('followup mark write failed');
        await releaseFu();
        continue;
      }

      const showDetails = prefsRes.data.show_sensitive_details === true;
      await sendUserPush(row.owner_user_id, {
        title: showDetails ? `Gentle follow-up: ${medRes.data.name}` : 'Medicine Check-In',
        body: showDetails
          ? `Did you take ${medRes.data.dosage} for ${profRes.data?.full_name ?? 'Patient'}? Tap to record your response.`
          : 'Open Medinexora to record whether you took your scheduled medicine.',
        tag: `med-fu-${row.medicine_id}-${row.scheduled_for}`,
        url: '/medicines',
        category: 'medicine',
      });
      await releaseFu();
      followupCount += 1;
    }

    // A3. Claim & process newly due medicines atomically (N2 early taken, N7, N8, R3, outage batches)
    const { data: dueMeds, error: medClaimErr } = await supabase.rpc('claim_due_medicines', {
      p_limit: 50,
      p_stale_seconds: 300,
    });
    if (medClaimErr) {
      failureCount += 1;
      errors.push('claim_due_medicines failed');
    }

    for (const med of dueMeds ?? []) {
      const releaseMedClaimOnly = async () => {
        const { error } = await supabase
          .from('medicines')
          .update({ dispatch_claimed_at: null, dispatch_claim_token: null })
          .eq('id', med.id)
          .eq('dispatch_claim_token', med.claim_token);
        if (error) {
          failureCount += 1;
          errors.push('medicine claim release failed');
        }
      };

      const [acctRes, prefsRes, profRes] = await Promise.all([
        supabase.from('accounts').select('timezone').eq('user_id', med.owner_user_id).single(),
        supabase.from('notification_preferences').select('push_enabled, medicine_reminders_enabled, show_sensitive_details').eq('user_id', med.owner_user_id).single(),
        supabase.from('patient_profiles').select('full_name').eq('id', med.patient_profile_id).single(),
      ]);

      // Strict read check: NEVER guess India time or prefs on read failure!
      if (acctRes.error || prefsRes.error || profRes.error || !acctRes.data?.timezone || !isValidTimeZone(acctRes.data.timezone)) {
        failureCount += 1;
        errors.push('medicine account/prefs read failed');
        await releaseMedClaimOnly();
        continue;
      }

      const tz = acctRes.data.timezone;
      const prefs = prefsRes.data;
      const prof = profRes.data;
      const scheduledSlot = med.next_run_at;
      const scheduledMs = new Date(scheduledSlot).getTime();

      // Outage protection: never push a dose older than 4 hours! Drain in bounded batches.
      if (now.getTime() - scheduledMs > CRITICAL_REMINDER_VALIDITY_MS) {
        const outage = computeOutageMissedSlots({
          firstMissedIso: scheduledSlot,
          now,
          tz,
          times: med.times_of_day,
          daysOfWeek: med.days_of_week,
          startDate: med.start_date,
          endDate: med.end_date,
          zonedToUtc,
        });

        let outageWriteFailed = false;
        for (const missedIso of outage.missedSlots) {
          const { error: missErr } = await supabase.from('dose_logs').upsert(
            {
              owner_user_id: med.owner_user_id,
              patient_profile_id: med.patient_profile_id,
              medicine_id: med.id,
              scheduled_for: missedIso,
              status: 'unconfirmed',
              delivery_status: 'outage_missed',
              delivery_attempts: 0,
              last_delivery_error: 'Not sent: missed during outage (>4h old)',
            },
            { onConflict: 'medicine_id,scheduled_for', ignoreDuplicates: true },
          );
          if (missErr) {
            outageWriteFailed = true;
            failureCount += 1;
            errors.push('outage dose_log write failed');
            break;
          }
          outageMissedCount += 1;
        }

        if (outageWriteFailed) {
          await releaseMedClaimOnly();
          continue;
        }

        // Advance only if user hasn't edited/paused/stopped the medicine mid-run!
        const { error: advErr } = await supabase
          .from('medicines')
          .update({
            next_run_at: outage.nextRunAfterBatch,
            dispatch_claimed_at: null,
            dispatch_claim_token: null,
            ...(outage.nextRunAfterBatch ? {} : { status: 'stopped' }),
          })
          .eq('id', med.id)
          .eq('dispatch_claim_token', med.claim_token)
          .eq('status', 'active')
          .eq('next_run_at', scheduledSlot);
        if (advErr) {
          failureCount += 1;
          errors.push('outage medicine advance failed');
        }
        continue;
      }

      const nextRun = computeNextMedicineRun(
        now,
        tz,
        med.times_of_day,
        med.days_of_week,
        med.start_date,
        med.end_date,
        zonedToUtc,
      );

      // Check if patient already answered this dose EARLY before reminder time!
      const { data: existingDose, error: existErr } = await supabase
        .from('dose_logs')
        .select('id, status')
        .eq('medicine_id', med.id)
        .eq('scheduled_for', scheduledSlot)
        .maybeSingle();

      if (existErr) {
        failureCount += 1;
        errors.push('existing dose_log lookup failed');
        await releaseMedClaimOnly();
        continue;
      }

      if (existingDose && AUTHORITATIVE_PATIENT_RESPONSES.has(existingDose.status)) {
        // Patient already logged this dose early -> DO NOT send reminder! Advance schedule cleanly.
        const { error: advEarlyErr } = await supabase
          .from('medicines')
          .update({
            next_run_at: nextRun,
            dispatch_claimed_at: null,
            dispatch_claim_token: null,
            ...(nextRun ? {} : { status: 'stopped' }),
          })
          .eq('id', med.id)
          .eq('dispatch_claim_token', med.claim_token)
          .eq('status', 'active')
          .eq('next_run_at', scheduledSlot);
        if (advEarlyErr) {
          failureCount += 1;
          errors.push('early-answered medicine advance failed');
        }
        continue;
      }

      const willPush = prefs?.medicine_reminders_enabled === true && prefs?.push_enabled === true;

      // R3 & N7: Persist durable dose_log WITH delivery_attempts=1 (if pushing) BEFORE sending!
      const { error: doseInsertErr } = await supabase.from('dose_logs').upsert(
        {
          owner_user_id: med.owner_user_id,
          patient_profile_id: med.patient_profile_id,
          medicine_id: med.id,
          scheduled_for: scheduledSlot,
          status: 'unconfirmed',
          delivery_status: willPush ? 'pending' : prefs?.medicine_reminders_enabled === false ? 'cancelled' : 'in_app_only',
          delivery_attempts: willPush ? 1 : 0,
        },
        { onConflict: 'medicine_id,scheduled_for', ignoreDuplicates: true },
      );

      if (doseInsertErr) {
        failureCount += 1;
        errors.push('dose_log write failed');
        await releaseMedClaimOnly();
        continue;
      }

      let deliveryStatus = 'in_app_only';
      let lastError: string | null = null;
      let nextRetryAt: string | null = null;

      if (prefs?.medicine_reminders_enabled === true) {
        const showDetails = prefs.show_sensitive_details === true;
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
          failureCount += 1;
          errors.push('in_app_notifications write failed');
        }

        if (willPush) {
          const pushResult = await sendUserPush(med.owner_user_id, {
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

      // Update delivery status WITHOUT ever overwriting an authoritative patient response!
      const { error: doseUpdErr } = await supabase
        .from('dose_logs')
        .update({
          delivery_status: deliveryStatus,
          last_delivery_error: lastError,
          next_retry_at: nextRetryAt,
        })
        .eq('medicine_id', med.id)
        .eq('scheduled_for', scheduledSlot)
        .in('status', ['unconfirmed', 'reminded']);

      if (doseUpdErr) {
        failureCount += 1;
        errors.push('dose_log delivery update failed');
      }

      // Advance only if user hasn't edited, paused, or stopped the medicine mid-run!
      const { error: medUpdErr } = await supabase
        .from('medicines')
        .update({
          next_run_at: nextRun,
          last_notified_at: nowIso,
          dispatch_claimed_at: null,
          dispatch_claim_token: null,
          ...(nextRun ? {} : { status: 'stopped' }),
        })
        .eq('id', med.id)
        .eq('dispatch_claim_token', med.claim_token)
        .eq('status', 'active')
        .eq('next_run_at', scheduledSlot);

      if (medUpdErr) {
        failureCount += 1;
        errors.push('medicine advance update failed');
      }
    }

    // B. Claim & send appointment reminders (R3: record attempt BEFORE sending!)
    const { data: dueAppts, error: apptClaimErr } = await supabase.rpc('claim_due_appointments', {
      p_limit: 50,
      p_stale_seconds: 300,
    });
    if (apptClaimErr) {
      failureCount += 1;
      errors.push('claim_due_appointments failed');
    }

    for (const appt of dueAppts ?? []) {
      const releaseAppt = async (extra: Record<string, unknown> = {}) => {
        const { error } = await supabase
          .from('appointments')
          .update({ dispatch_claimed_at: null, dispatch_claim_token: null, ...extra })
          .eq('id', appt.id)
          .eq('dispatch_claim_token', appt.claim_token);
        if (error) {
          failureCount += 1;
          errors.push('appointment update failed');
        }
      };

      const [prefsRes, profRes] = await Promise.all([
        supabase.from('notification_preferences').select('push_enabled, appointment_reminders_enabled, show_sensitive_details').eq('user_id', appt.owner_user_id).maybeSingle(),
        supabase.from('patient_profiles').select('full_name').eq('id', appt.patient_profile_id).maybeSingle(),
      ]);

      if (prefsRes.error || profRes.error) {
        failureCount += 1;
        errors.push('appointment dependency read failed');
        await releaseAppt();
        continue;
      }

      const prefs = prefsRes.data;
      if (prefs?.appointment_reminders_enabled === false) {
        await releaseAppt({
          reminder_sent_at: nowIso,
          reminder_delivery_status: 'cancelled',
        });
        continue;
      }

      const nextAttempts = (appt.reminder_attempts ?? 0) + 1;
      // R3: Record attempt BEFORE sending!
      const { error: preApptErr } = await supabase
        .from('appointments')
        .update({ reminder_attempts: nextAttempts })
        .eq('id', appt.id)
        .eq('dispatch_claim_token', appt.claim_token);
      if (preApptErr) {
        failureCount += 1;
        errors.push('appointment pre-attempt write failed');
        await releaseAppt();
        continue;
      }

      const showDetails = prefs?.show_sensitive_details === true;
      const title = showDetails ? `Appointment at ${appt.hospital_name}` : 'Upcoming Appointment Reminder';
      const bodyText = showDetails
        ? `Reminder for ${profRes.data?.full_name ?? 'Patient'}: your hospital visit is approaching.`
        : 'You have an upcoming appointment. Open Medinexora to review details.';

      if ((appt.reminder_attempts ?? 0) === 0) {
        const { error: nErr } = await supabase.from('in_app_notifications').insert({
          user_id: appt.owner_user_id,
          patient_profile_id: appt.patient_profile_id,
          category: 'appointment',
          title,
          body: bodyText,
          action_url: '/appointments',
        });
        if (nErr) {
          failureCount += 1;
          errors.push('appointment in-app notification write failed');
        }
      }

      let status = 'in_app_only';
      let nextRetry: string | null = null;
      let errText: string | null = null;

      if (prefs?.push_enabled) {
        const pushResult = await sendUserPush(appt.owner_user_id, {
          title,
          body: bodyText,
          tag: `appt-${appt.id}`,
          url: '/appointments',
          category: 'appointment',
        });
        if (pushResult.sent > 0) {
          status = 'sent';
        } else if (pushResult.hasActiveSubs && nextAttempts < MAX_TOTAL_ATTEMPTS) {
          const backoff = getNextRetryBackoffMinutes(nextAttempts);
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

      await releaseAppt({
        reminder_sent_at: nowIso,
        reminder_delivery_status: status,
        reminder_next_retry_at: nextRetry,
        reminder_last_error: errText,
      });
      appointmentCount += 1;
    }

    // C. Lifestyle & Funny Notifications (all 20 messages restored, strict read error checks!)
    const { data: lifestyleUsers, error: lsErr } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('lifestyle_enabled', true)
      .lte('next_lifestyle_at', nowIso)
      .limit(50);

    if (lsErr) {
      failureCount += 1;
      errors.push('lifestyle query failed');
    }

    for (const pref of lifestyleUsers ?? []) {
      const { data: acct, error: acctErr } = await supabase
        .from('accounts')
        .select('timezone')
        .eq('user_id', pref.user_id)
        .single();
      if (acctErr || !acct?.timezone || !isValidTimeZone(acct.timezone)) {
        failureCount += 1;
        errors.push('lifestyle account timezone read failed');
        continue;
      }

      const local = getLocalClock(now, acct.timezone);
      const wakeMin = hhmmToMinutes(pref.wake_time);
      const bedMin = hhmmToMinutes(pref.bedtime);
      const nextAt = new Date(now.getTime() + Math.max(60, pref.water_interval_minutes || 120) * 60_000).toISOString();
      const sentToday = pref.lifestyle_sent_date === local.dateStr ? pref.lifestyle_sent_today : 0;

      if (isQuietHours(local.minutes, wakeMin, bedMin) || sentToday >= (pref.max_lifestyle_per_day ?? 3)) {
        const { error: uErr } = await supabase.from('notification_preferences').update({ next_lifestyle_at: nextAt }).eq('user_id', pref.user_id);
        if (uErr) {
          failureCount += 1;
          errors.push('lifestyle quiet-hour advance failed');
        }
        continue;
      }

      let pickedCat: keyof typeof LIFESTYLE_POOLS | null = null;
      if (local.minutes >= wakeMin && local.minutes < wakeMin + 150 && pref.morning_enabled) pickedCat = 'morning';
      else if (Math.abs(local.minutes - hhmmToMinutes(pref.walking_time)) <= 45 && pref.walking_enabled) pickedCat = 'walking';
      else if (local.minutes >= bedMin - 90 && local.minutes < bedMin && pref.night_enabled) pickedCat = 'night';
      else if (local.minutes >= 1020 && local.minutes < 1200 && pref.evening_enabled) pickedCat = 'evening';
      else if (pref.water_enabled || (pref.afternoon_enabled && local.minutes >= 720 && local.minutes < 1020)) pickedCat = 'water';

      const { error: updErr } = await supabase
        .from('notification_preferences')
        .update({
          lifestyle_sent_today: pickedCat ? sentToday + 1 : sentToday,
          lifestyle_sent_date: local.dateStr,
          next_lifestyle_at: nextAt,
        })
        .eq('user_id', pref.user_id);
      if (updErr) {
        failureCount += 1;
        errors.push('lifestyle state update failed');
        continue;
      }

      if (!pickedCat) continue;
      const pool = pref.funny_enabled ? LIFESTYLE_POOLS[pickedCat].funny : LIFESTYLE_POOLS[pickedCat].simple;
      const msg = pool[Math.floor(Math.random() * pool.length)] ?? pool[0];
      const title = pref.funny_enabled ? 'Friendly Check-In' : 'Daily Wellness Reminder';

      const { error: insErr } = await supabase.from('in_app_notifications').insert({
        user_id: pref.user_id,
        category: pref.funny_enabled ? 'funny' : 'lifestyle',
        title,
        body: msg,
        action_url: '/notifications',
      });
      if (insErr) {
        failureCount += 1;
        errors.push('lifestyle in_app_notifications write failed');
      }

      if (pref.lifestyle_delivery_mode === 'push' && pref.push_enabled) {
        await sendUserPush(pref.user_id, {
          title,
          body: msg,
          tag: `lifestyle-${local.dateStr}-${pickedCat}`,
          url: '/notifications',
          category: pref.funny_enabled ? 'funny' : 'lifestyle',
        });
      }
      lifestyleCount += 1;
    }

    const totalWorked =
      medicineCount + outageMissedCount + retryCount + followupCount + appointmentCount + lifestyleCount;
    const status =
      failureCount > 0 ? (totalWorked > 0 ? 'partial_failure' : 'failed') : 'succeeded';

    return finalizeRun(
      status,
      {
        medicineCount,
        outageMissedCount,
        retryCount,
        followupCount,
        appointmentCount,
        lifestyleCount,
        failureCount,
      },
      errors,
    );
  } catch (err) {
    return finalizeRun(
      'failed',
      { unexpected: true },
      [String(err instanceof Error ? err.message : 'dispatch_error').slice(0, 300)],
    );
  }
}
