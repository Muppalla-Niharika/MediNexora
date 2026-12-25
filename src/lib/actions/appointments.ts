'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { appointmentSchema } from '@/lib/domain/validation';
import { getLocalClockParts, hhmmToMinutes } from '@/lib/domain/schedule';

function localDateTimeToUtcIso(dateStr: string, timeStr: string, timeZone: string): string {
  const targetMin = hhmmToMinutes(timeStr);
  const guessUtc = new Date(`${dateStr}T${timeStr}:00Z`);
  const probe = getLocalClockParts(guessUtc, timeZone);
  const diffMin = probe.minutes - targetMin;
  return new Date(guessUtc.getTime() - diffMin * 60_000).toISOString();
}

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

  const appointmentAtIso = localDateTimeToUtcIso(
    parsed.data.appointmentDate,
    parsed.data.appointmentTime,
    auth.timezone,
  );

  const admin = createAdminClient();
  const payload = {
    hospital_name: parsed.data.hospitalName,
    doctor_name: parsed.data.doctorName || null,
    department: parsed.data.department || null,
    reason: parsed.data.reason,
    appointment_at: appointmentAtIso,
    folder_id: parsed.data.folderId || null,
    relevant_allergies: parsed.data.relevantAllergies || null,
    notes: parsed.data.notes || null,
    reminder_minutes_before: parsed.data.reminderMinutesBefore,
    reminder_sent_at: null,
  };

  if (appointmentId) {
    await admin
      .from('appointments')
      .update({ ...payload, status: 'rescheduled' })
      .eq('id', appointmentId)
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId);
  } else {
    await admin.from('appointments').insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      status: 'upcoming',
      ...payload,
    });
  }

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
  await admin
    .from('appointments')
    .update({ status })
    .eq('id', appointmentId)
    .eq('owner_user_id', auth.userId);

  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function deleteAppointmentAction(appointmentId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  await admin.from('appointments').delete().eq('id', appointmentId).eq('owner_user_id', auth.userId);
  revalidatePath('/appointments');
  revalidatePath('/dashboard');
  return { ok: true };
}
