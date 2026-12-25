'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { medicineSchema } from '@/lib/domain/validation';
import { computeNextMedicineRunUtc } from '@/lib/domain/schedule';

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

  // Verify profile ownership
  const { data: profile } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();
  if (!profile) return { error: 'Patient profile not found.' };

  // F10 fix: Verify optional folder_id belongs to THIS user & profile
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
  }

  await admin
    .from('medicines')
    .update({ status, next_run_at: nextRunAt })
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId);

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

/**
 * G3/G4/F5 fix:
 *  - Verifies medicine belongs to auth.userId AND profileId BEFORE writing!
 *  - Attaches every patient response to its EXACT scheduled_for dose timestamp!
 *  - Preserves notification delivery_status separately from patient response.
 */
export async function logDoseAction(
  profileId: string,
  medicineId: string,
  status: 'taken' | 'missed' | 'skipped',
  scheduledForIso: string,
  notes?: string,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  if (!scheduledForIso || Number.isNaN(new Date(scheduledForIso).getTime())) {
    return { error: 'A valid scheduled dose time is required to log your response.' };
  }

  const admin = createAdminClient();

  // F5 fix: verify medicine ownership and profile match before ANY write
  const { data: med } = await admin
    .from('medicines')
    .select('id, owner_user_id, patient_profile_id')
    .eq('id', medicineId)
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .maybeSingle();

  if (!med) {
    return { error: 'Medicine reminder not found for this patient profile.' };
  }

  const normalizedIso = new Date(scheduledForIso).toISOString();
  const nowIso = new Date().toISOString();

  // Check if a durable reminder slot already exists so we preserve its delivery_status
  const { data: existing } = await admin
    .from('dose_logs')
    .select('id')
    .eq('medicine_id', medicineId)
    .eq('scheduled_for', normalizedIso)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await admin
      .from('dose_logs')
      .update({
        status,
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
