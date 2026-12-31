'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { medicineSchema } from '@/lib/domain/validation';
import { computeNextMedicineRunUtc, isValidMedicineSlotUtc } from '@/lib/domain/schedule';
import {
  ALLOWED_SNOOZE_MINUTES,
  calculateRefillEstimate,
  MAX_SNOOZES_PER_DOSE,
} from '@/lib/domain/adherence';

export async function saveMedicineAction(
  profileId: string,
  medicineId: string | null,
  raw: Record<string, unknown>,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = medicineSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid medicine reminder details.' };
  }

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();
  if (!profile) return { error: 'Patient profile not found.' };

  if (parsed.data.folderId) {
    const { data: folder } = await admin
      .from('folders')
      .select('id')
      .eq('id', parsed.data.folderId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .is('trashed_at', null)
      .maybeSingle();
    if (!folder) {
      return { error: 'Selected medical folder does not belong to this patient profile.' };
    }
  }

  const nextRunAt = computeNextMedicineRunUtc({
    timeZone: auth.timezone,
    timesOfDay: parsed.data.timesOfDay,
    daysOfWeek: parsed.data.daysOfWeek,
    startDate: parsed.data.startDate,
    endDate: parsed.data.endDate || null,
  });

  const payload = {
    name: parsed.data.name,
    dosage: parsed.data.dosage,
    instructions: parsed.data.instructions || null,
    folder_id: parsed.data.folderId || null,
    times_of_day: parsed.data.timesOfDay,
    days_of_week: parsed.data.daysOfWeek,
    start_date: parsed.data.startDate,
    end_date: parsed.data.endDate || null,
    next_run_at: nextRunAt,
    needs_schedule_review: false,
    quantity_remaining:
      parsed.data.quantityRemaining === undefined ? null : parsed.data.quantityRemaining,
    quantity_unit: parsed.data.quantityUnit ?? 'tablets',
    dose_quantity: parsed.data.doseQuantity ?? 1,
    refill_threshold:
      parsed.data.refillThreshold === undefined ? null : parsed.data.refillThreshold,
    refill_threshold_days: parsed.data.refillThresholdDays ?? 5,
  };

  if (medicineId) {
    const { error } = await admin
      .from('medicines')
      .update(payload)
      .eq('id', medicineId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);
    if (error) return { error: 'Could not update medicine reminder.' };
  } else {
    const { error } = await admin.from('medicines').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      status: 'active',
      ...payload,
    });
    if (error) return { error: 'Could not create medicine reminder.' };
  }

  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  revalidatePath('/summary');
  return { ok: true };
}

export async function refillMedicineAction(medicineId: string, addAmount: number) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const amount = Number(addAmount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return { error: 'Enter a valid positive refill quantity.' };
  }

  const admin = createAdminClient();
  const { data: med, error: readErr } = await admin
    .from('medicines')
    .select('id, patient_profile_id, quantity_remaining, quantity_unit')
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();
  if (readErr) return { error: 'Could not read medicine supply.' };
  if (!med) return { error: 'Medicine reminder not found.' };

  let nextQty: number | null = null;
  if (med.quantity_remaining === null || med.quantity_remaining === undefined) {
    const { data: initRow, error: initErr } = await admin
      .from('medicines')
      .update({ quantity_remaining: Number(amount.toFixed(2)), last_refill_alert_at: null })
      .eq('id', medicineId)
      .eq('owner_user_id', auth.userId)
      .is('quantity_remaining', null)
      .select('quantity_remaining')
      .maybeSingle();
    if (initErr) return { error: 'Could not record refill supply.' };
    if (initRow && initRow.quantity_remaining !== null && initRow.quantity_remaining !== undefined) {
      nextQty = Number(initRow.quantity_remaining);
    }
  }

  if (nextQty === null) {
    const { data: adjQty, error: adjErr } = await admin.rpc('adjust_medicine_quantity', {
      p_user_id: auth.userId,
      p_profile_id: med.patient_profile_id,
      p_medicine_id: medicineId,
      p_delta: amount,
    });
    if (adjErr || adjQty === null || adjQty === undefined) {
      return { error: 'Could not record refill supply.' };
    }
    nextQty = Number(adjQty);

    const { error: alertResetErr } = await admin
      .from('medicines')
      .update({ last_refill_alert_at: null })
      .eq('id', medicineId)
      .eq('owner_user_id', auth.userId);
    if (alertResetErr) {
      return { error: 'Refill supply updated, but refill alert status could not be reset. Please refresh.' };
    }
  }

  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  return { ok: true, quantityRemaining: nextQty, unit: med.quantity_unit };
}

export async function setMedicineStatusAction(
  medicineId: string,
  status: 'active' | 'paused' | 'stopped',
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  let nextRunAt: string | null = null;

  if (status === 'active') {
    const { data: med } = await admin
      .from('medicines')
      .select('times_of_day, days_of_week, start_date, end_date')
      .eq('id', medicineId)
      .eq('owner_user_id', auth.userId)
      .maybeSingle();
    if (!med) return { error: 'Medicine reminder not found.' };
    nextRunAt = computeNextMedicineRunUtc({
      timeZone: auth.timezone,
      timesOfDay: med.times_of_day,
      daysOfWeek: med.days_of_week,
      startDate: med.start_date,
      endDate: med.end_date,
    });
  } else {
    // N6: Cancel any pending retries immediately when pausing or stopping a medicine!
    await admin
      .from('dose_logs')
      .update({
        delivery_status: 'cancelled',
        next_retry_at: null,
        claimed_at: null,
        claim_token: null,
      })
      .eq('medicine_id', medicineId)
      .eq('owner_user_id', auth.userId)
      .eq('delivery_status', 'retry_scheduled');
  }

  const { error } = await admin
    .from('medicines')
    .update({ status, next_run_at: nextRunAt, dispatch_claimed_at: null, dispatch_claim_token: null })
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId);

  if (error) return { error: 'Could not update medicine status.' };

  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function deleteMedicineAction(medicineId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  const { error } = await admin.from('medicines').delete().eq('id', medicineId).eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not delete medicine reminder.' };
  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  revalidatePath('/summary');
  return { ok: true };
}

export async function confirmMedicineScheduleAction(medicineId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  const { error } = await admin
    .from('medicines')
    .update({ needs_schedule_review: false })
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not confirm medicine schedule.' };
  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  return { ok: true };
}

/**
 * N2 / G3 / G4 / F5 + Phase 1:
 *  - Verifies medicine belongs to auth.userId AND profileId BEFORE any write.
 *  - Validates `scheduledForIso` is a real scheduled slot (including yesterday's).
 *  - Supports REAL `'snoozed'` (10 / 15 / 30 / 60 min, max 3 snoozes per dose;
 *    never overwrites an already-recorded 'taken' or 'skipped' answer).
 *  - Automatically adjusts `medicines.quantity_remaining` when transitioning
 *    to/from `'taken'`, and queues an honest in-app refill alert when low.
 *  - Cancels any queued caregiver escalation when the patient marks Taken/Skipped.
 */
export async function logDoseAction(
  profileId: string,
  medicineId: string,
  status: 'taken' | 'missed' | 'skipped' | 'snoozed',
  scheduledForIso: string,
  notes?: string,
  snoozeMinutes?: number,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  if (!['taken', 'missed', 'skipped', 'snoozed'].includes(status)) {
    return { error: 'Invalid dose response.' };
  }

  let validatedSnoozeMinutes = 15;
  if (status === 'snoozed') {
    const requested = snoozeMinutes ?? 15;
    if (!ALLOWED_SNOOZE_MINUTES.includes(requested as (typeof ALLOWED_SNOOZE_MINUTES)[number])) {
      return { error: 'Choose a snooze duration of 10, 15, 30, or 60 minutes.' };
    }
    validatedSnoozeMinutes = requested;
  }

  if (!scheduledForIso || Number.isNaN(new Date(scheduledForIso).getTime())) {
    return { error: 'A valid scheduled dose time is required to log your response.' };
  }

  const admin = createAdminClient();

  const { data: med } = await admin
    .from('medicines')
    .select(
      'id, name, owner_user_id, patient_profile_id, times_of_day, days_of_week, start_date, end_date, status, quantity_remaining, quantity_unit, dose_quantity, refill_threshold, refill_threshold_days, last_refill_alert_at',
    )
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .maybeSingle();

  if (!med) {
    return { error: 'Medicine reminder not found for this patient profile.' };
  }

  const isRealSlot = isValidMedicineSlotUtc({
    scheduledForIso,
    timeZone: auth.timezone,
    timesOfDay: med.times_of_day,
    daysOfWeek: med.days_of_week,
    startDate: med.start_date,
    endDate: med.end_date,
  });
  if (!isRealSlot) {
    return { error: 'Selected dose time does not match a scheduled slot for this medicine.' };
  }

  const normalizedIso = new Date(scheduledForIso).toISOString();
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: existing, error: findErr } = await admin
    .from('dose_logs')
    .select('id, status, delivery_status, snooze_count')
    .eq('medicine_id', medicineId)
    .eq('scheduled_for', normalizedIso)
    .maybeSingle();

  if (findErr) return { error: 'Could not read existing dose record.' };

  if (status === 'snoozed') {
    if (existing && (existing.status === 'taken' || existing.status === 'skipped')) {
      return { error: 'This dose is already recorded as taken or skipped and cannot be snoozed.' };
    }
    const currentSnoozes = Number(existing?.snooze_count ?? 0);
    if (currentSnoozes >= MAX_SNOOZES_PER_DOSE) {
      return { error: `You can snooze a single dose up to ${MAX_SNOOZES_PER_DOSE} times. Please log Taken, Skipped, or Missed.` };
    }
    const snoozedUntilIso = new Date(now.getTime() + validatedSnoozeMinutes * 60_000).toISOString();

    if (existing?.id) {
      const { data: updSnooze, error } = await admin
        .from('dose_logs')
        .update({
          // Stored as 'reminded' so the reminder job picks it up again at snoozed_until;
          // screens show it as snoozed until then (see visibleDoseStatus).
          status: 'reminded',
          delivery_status: 'retry_scheduled',
          delivery_attempts: 0,
          last_delivery_error: null,
          followup_sent_at: null,
          followup_attempts: 0,
          followup_next_retry_at: null,
          next_retry_at: snoozedUntilIso,
          snoozed_until: snoozedUntilIso,
          snooze_count: currentSnoozes + 1,
          claimed_at: null,
          claim_token: null,
          acted_at: nowIso,
          responded_at: null,
          notes: notes?.trim() || null,
        })
        .eq('id', existing.id)
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .eq('status', existing.status)
        .eq('snooze_count', currentSnoozes)
        .select('id')
        .maybeSingle();
      if (error) return { error: 'Could not snooze medicine dose.' };
      if (!updSnooze) return { error: 'This dose was updated in another tab or device. Please refresh and try again.' };
    } else {
      const { error } = await admin.from('dose_logs').insert({
        owner_user_id: auth.userId,
        patient_profile_id: profileId,
        medicine_id: medicineId,
        scheduled_for: normalizedIso,
        status: 'reminded',
        delivery_status: 'retry_scheduled',
        next_retry_at: snoozedUntilIso,
        snoozed_until: snoozedUntilIso,
        snooze_count: 1,
        acted_at: nowIso,
        responded_at: null,
        notes: notes?.trim() || null,
      });
      if (error) {
        if (error.code === '23505') {
          return { error: 'This dose was already updated in another tab or device. Please refresh and try again.' };
        }
        return { error: 'Could not snooze medicine dose.' };
      }
    }

    revalidatePath('/medicines');
    revalidatePath('/dashboard');
    return { ok: true, snoozedUntil: snoozedUntilIso };
  }

  const prevStatus = existing?.status ?? null;
  let savedDoseLogId = existing?.id ?? null;

  if (existing?.id) {
    // Cancel pending retries cleanly without erasing an already-sent/failed delivery record.
    // Optimistic CAS on `status` guarantees two simultaneous requests cannot BOTH adjust supply!
    const nextDeliveryStatus =
      existing.delivery_status === 'retry_scheduled' || existing.delivery_status === 'pending'
        ? 'cancelled'
        : existing.delivery_status;

    const { data: updatedRow, error } = await admin
      .from('dose_logs')
      .update({
        status,
        delivery_status: nextDeliveryStatus,
        next_retry_at: null,
        snoozed_until: null,
        claimed_at: null,
        claim_token: null,
        acted_at: nowIso,
        responded_at: nowIso,
        notes: notes?.trim() || null,
      })
      .eq('id', existing.id)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('status', existing.status)
      .select('id')
      .maybeSingle();

    if (error) return { error: 'Could not update scheduled dose response.' };
    if (!updatedRow) {
      return { error: 'This dose was just updated in another tab or device. Please refresh and try again.' };
    }
  } else {
    const { data: inserted, error } = await admin
      .from('dose_logs')
      .insert({
        owner_user_id: auth.userId,
        patient_profile_id: profileId,
        medicine_id: medicineId,
        scheduled_for: normalizedIso,
        status,
        delivery_status: 'in_app_only',
        next_retry_at: null,
        snoozed_until: null,
        acted_at: nowIso,
        responded_at: nowIso,
        notes: notes?.trim() || null,
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') {
        return { error: 'This dose was already logged in another tab or device. Please refresh and try again.' };
      }
      return { error: 'Could not log medicine dose.' };
    }
    savedDoseLogId = inserted?.id ?? null;
  }

  // Cancel queued caregiver escalations once patient confirms Taken or Skipped
  if (savedDoseLogId && (status === 'taken' || status === 'skipped')) {
    await admin
      .from('caregiver_escalation_events')
      .update({
        status: 'cancelled',
        delivery_note: `Dose marked ${status} by patient.`,
      })
      .eq('dose_log_id', savedDoseLogId)
      .eq('owner_user_id', auth.userId)
      .eq('status', 'queued');
  }

  // Automatically decrement/restore remaining supply atomically on real transition to/from 'taken'
  if (med.quantity_remaining !== null && med.quantity_remaining !== undefined) {
    const doseQty = Number(med.dose_quantity ?? 1);
    let delta: number | null = null;

    if (status === 'taken' && prevStatus !== 'taken') {
      delta = -doseQty;
    } else if (status !== 'taken' && prevStatus === 'taken') {
      delta = doseQty;
    }

    if (delta !== null) {
      const { data: adjQty, error: adjErr } = await admin.rpc('adjust_medicine_quantity', {
        p_user_id: auth.userId,
        p_profile_id: profileId,
        p_medicine_id: medicineId,
        p_delta: delta,
      });

      if (adjErr || adjQty === null || adjQty === undefined) {
        revalidatePath('/medicines');
        revalidatePath('/dashboard');
        revalidatePath('/notifications');
        return {
          error:
            'Your dose response was saved, but the remaining medicine supply could not be updated. Please check your supply count and refresh.',
          doseSaved: true,
        };
      }

      const updatedQty = Number(adjQty);
        // Evaluate refill alert cleanly (deduped to once per 24h)
        const refill = calculateRefillEstimate({
          quantityRemaining: updatedQty,
          quantityUnit: med.quantity_unit ?? 'tablets',
          doseQuantity: doseQty,
          timesOfDay: med.times_of_day,
          daysOfWeek: med.days_of_week,
          refillThreshold:
            med.refill_threshold !== null && med.refill_threshold !== undefined
              ? Number(med.refill_threshold)
              : null,
          refillThresholdDays: Number(med.refill_threshold_days ?? 5),
          timeZone: auth.timezone,
          status: med.status,
          startDate: med.start_date,
          endDate: med.end_date,
          now,
        });

        const lastAlertMs = med.last_refill_alert_at
          ? new Date(med.last_refill_alert_at).getTime()
          : 0;
        if (refill.needsRefill && now.getTime() - lastAlertMs >= 24 * 60 * 60_000) {
          const { data: prefs } = await admin
            .from('notification_preferences')
            .select('refill_alerts_enabled, caregiver_alerts_enabled')
            .eq('user_id', auth.userId)
            .maybeSingle();

          const refillEnabled = prefs?.refill_alerts_enabled !== false;
          const caregiverEnabled = prefs?.caregiver_alerts_enabled !== false;

          if (refillEnabled) {
            await admin
              .from('medicines')
              .update({ last_refill_alert_at: nowIso })
              .eq('id', medicineId)
              .eq('owner_user_id', auth.userId);

            await admin.from('in_app_notifications').insert({
              user_id: auth.userId,
              patient_profile_id: profileId,
              category: 'medicine',
              title: 'Medicine Refill Reminder',
              body: `${med.name} is running low (${refill.reason ?? `${updatedQty} ${med.quantity_unit} left`}).`,
              action_url: '/medicines',
            });

            if (caregiverEnabled) {
              // Queue honest refill alert for active caregivers with refill permission
              const { data: refillGrants } = await admin
                .from('caregiver_grants')
                .select('id')
                .eq('owner_user_id', auth.userId)
                .eq('patient_profile_id', profileId)
                .eq('status', 'active')
                .eq('can_receive_refill_alerts', true);

              if (refillGrants && refillGrants.length > 0) {
                await admin.from('caregiver_escalation_events').insert(
                  refillGrants.map((g) => ({
                    owner_user_id: auth.userId,
                    patient_profile_id: profileId,
                    caregiver_grant_id: g.id,
                    medicine_id: medicineId,
                    dose_log_id: null,
                    event_type: 'refill_alert',
                    status: 'queued',
                    reason: `${med.name}: ${refill.reason ?? 'Low supply'}`,
                    delivery_note: 'Saved inside MediNexora only. No email or SMS is sent to caregivers yet.',
                  })),
                );
              }
            }
          }
      }
    }
  }

  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  revalidatePath('/notifications');
  return { ok: true };
}
