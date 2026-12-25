'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { medicineSchema } from '@/lib/domain/validation';
import { computeNextMedicineRunUtc, isValidMedicineSlotUtc } from '@/lib/domain/schedule';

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
  await admin.from('medicines').delete().eq('id', medicineId).eq('owner_user_id', auth.userId);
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
 * N2 / G3 / G4 / F5 fix:
 *  - Verifies medicine belongs to auth.userId AND profileId BEFORE any write.
 *  - Rejects 'snoozed' until a real snooze feature exists (prevents silent cancel).
 *  - Validates `scheduledForIso` is a real scheduled slot (including yesterday's).
 *  - Attaches every patient response to its exact `scheduledForIso` timestamp.
 *  - Patient responses (taken, skipped, missed) are authoritative and immediately
 *    cancel any pending retry (`next_retry_at = null`, release claim).
 */
export async function logDoseAction(
  profileId: string,
  medicineId: string,
  status: 'taken' | 'missed' | 'skipped' | 'snoozed',
  scheduledForIso: string,
  notes?: string,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  if (status === 'snoozed') {
    return { error: 'Snooze is not available yet. Please log Taken, Skipped, or Missed.' };
  }
  if (!['taken', 'missed', 'skipped'].includes(status)) {
    return { error: 'Invalid dose response.' };
  }

  if (!scheduledForIso || Number.isNaN(new Date(scheduledForIso).getTime())) {
    return { error: 'A valid scheduled dose time is required to log your response.' };
  }

  const admin = createAdminClient();

  const { data: med } = await admin
    .from('medicines')
    .select('id, owner_user_id, patient_profile_id, times_of_day, days_of_week, start_date, end_date')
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
  const nowIso = new Date().toISOString();

  const { data: existing, error: findErr } = await admin
    .from('dose_logs')
    .select('id, delivery_status')
    .eq('medicine_id', medicineId)
    .eq('scheduled_for', normalizedIso)
    .maybeSingle();

  if (findErr) return { error: 'Could not read existing dose record.' };

  if (existing?.id) {
    // Cancel pending retries cleanly without erasing an already-sent/failed delivery record
    const nextDeliveryStatus =
      existing.delivery_status === 'retry_scheduled' || existing.delivery_status === 'pending'
        ? 'cancelled'
        : existing.delivery_status;

    const { error } = await admin
      .from('dose_logs')
      .update({
        status,
        delivery_status: nextDeliveryStatus,
        next_retry_at: null,
        claimed_at: null,
        claim_token: null,
        acted_at: nowIso,
        responded_at: nowIso,
        notes: notes?.trim() || null,
      })
      .eq('id', existing.id)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);

    if (error) return { error: 'Could not update scheduled dose response.' };
  } else {
    const { error } = await admin.from('dose_logs').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      medicine_id: medicineId,
      scheduled_for: normalizedIso,
      status,
      delivery_status: 'in_app_only',
      next_retry_at: null,
      acted_at: nowIso,
      responded_at: nowIso,
      notes: notes?.trim() || null,
    });
    if (error) return { error: 'Could not log medicine dose.' };
  }

  revalidatePath('/medicines');
  revalidatePath('/dashboard');
  return { ok: true };
}
