'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { appointmentSchema } from '@/lib/domain/validation';
import { zonedDateTimeToUtcIso } from '@/lib/domain/schedule';

export async function saveAppointmentAction(
  profileId: string,
  appointmentId: string | null,
  raw: Record<string, unknown>,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = appointmentSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid appointment details.' };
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

  // G1 fix: Single shared timezone-aware converter using `fromZonedTime`
  const appointmentAtIso = zonedDateTimeToUtcIso(
    parsed.data.appointmentDate,
    parsed.data.appointmentTime,
    auth.timezone,
  );

  const payload = {
    hospital_name: parsed.data.hospitalName,
    doctor_name: parsed.data.doctorName || null,
    department: parsed.data.department || null,
    reason: parsed.data.reason,
    appointment_at: appointmentAtIso,
    folder_id: parsed.data.folderId || null,
    relevant_allergies: parsed.data.relevantAllergies || null,
    notes: parsed.data.notes || null,
    experience_notes: parsed.data.experienceNotes || null,
    experience_notes_shareable: Boolean(parsed.data.experienceNotesShareable),
    reminder_minutes_before: parsed.data.reminderMinutesBefore,
    needs_time_review: false,
  };

  if (appointmentId) {
    // Only mark 'rescheduled' if the visit date/time ACTUALLY changed!
    const { data: existing } = await admin
      .from('appointments')
      .select('appointment_at, status, reminder_sent_at')
      .eq('id', appointmentId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .maybeSingle();

    if (!existing) return { error: 'Appointment not found.' };

    const timeChanged =
      new Date(existing.appointment_at).getTime() !== new Date(appointmentAtIso).getTime();

    const { error: updErr } = await admin
      .from('appointments')
      .update({
        ...payload,
        status: timeChanged && existing.status === 'upcoming' ? 'rescheduled' : existing.status,
        reminder_sent_at: timeChanged ? null : existing.reminder_sent_at,
        ...(timeChanged
          ? {
              reminder_delivery_status: 'pending',
              reminder_attempts: 0,
              reminder_next_retry_at: null,
              reminder_last_error: null,
            }
          : {}),
      })
      .eq('id', appointmentId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);
    if (updErr) return { error: 'Could not update appointment.' };
  } else {
    const { error: insErr } = await admin.from('appointments').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      status: 'upcoming',
      reminder_sent_at: null,
      ...payload,
    });
    if (insErr) return { error: 'Could not save appointment.' };
  }

  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function confirmAppointmentTimeAction(appointmentId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  const { error } = await admin
    .from('appointments')
    .update({ needs_time_review: false })
    .eq('id', appointmentId)
    .eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not confirm appointment time.' };
  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function setAppointmentStatusAction(
  appointmentId: string,
  status: 'upcoming' | 'completed' | 'cancelled' | 'rescheduled',
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { error } = await admin
    .from('appointments')
    .update({ status })
    .eq('id', appointmentId)
    .eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not update appointment status.' };

  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function deleteAppointmentAction(appointmentId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { error } = await admin
    .from('appointments')
    .delete()
    .eq('id', appointmentId)
    .eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not delete appointment.' };
  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}
