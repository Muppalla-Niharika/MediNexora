'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { notificationPrefsSchema } from '@/lib/domain/validation';

export async function saveNotificationPreferencesAction(raw: Record<string, unknown>) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = notificationPrefsSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid notification settings.' };
  }

  const d = parsed.data;
  const admin = createAdminClient();
  const nextLifestyleAt = d.lifestyleEnabled
    ? new Date(Date.now() + 60_000 * Math.max(30, Math.min(d.waterIntervalMinutes, 120))).toISOString()
    : null;

  await admin.from('notification_preferences').upsert(
    {
      user_id: auth.userId,
      medicine_reminders_enabled: d.medicineRemindersEnabled,
      appointment_reminders_enabled: d.appointmentRemindersEnabled,
      refill_alerts_enabled: d.refillAlertsEnabled,
      caregiver_alerts_enabled: d.caregiverAlertsEnabled,
      show_sensitive_details: d.showSensitiveDetails,
      lifestyle_enabled: d.lifestyleEnabled,
      lifestyle_delivery_mode: d.lifestyleDeliveryMode,
      funny_enabled: d.funnyEnabled,
      morning_enabled: d.morningEnabled,
      afternoon_enabled: d.afternoonEnabled,
      evening_enabled: d.eveningEnabled,
      night_enabled: d.nightEnabled,
      water_enabled: d.waterEnabled,
      water_interval_minutes: d.waterIntervalMinutes,
      walking_enabled: d.walkingEnabled,
      walking_time: d.walkingTime,
      wake_time: d.wakeTime,
      bedtime: d.bedtime,
      max_lifestyle_per_day: d.maxLifestylePerDay,
      next_lifestyle_at: nextLifestyleAt,
    },
    { onConflict: 'user_id' },
  );

  revalidatePath('/notifications');
  return { ok: true };
}

export async function markNotificationReadAction(notificationId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  await admin
    .from('in_app_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', auth.userId);
  revalidatePath('/notifications');
  revalidatePath('/dashboard');
  return { ok: true };
}

export async function renameDeviceAction(deviceId: string, newLabel: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const cleaned = newLabel.trim().slice(0, 80);
  if (!cleaned) return { error: 'Device name cannot be empty.' };

  const admin = createAdminClient();
  await admin
    .from('device_sessions')
    .update({ device_label: cleaned })
    .eq('id', deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null);

  revalidatePath('/devices');
  return { ok: true };
}

export async function disconnectDeviceAction(deviceId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  await admin
    .from('device_sessions')
    .update({ revoked_at: new Date().toISOString(), revoke_reason: 'user_disconnected' })
    .eq('id', deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null);

  await admin
    .from('push_subscriptions')
    .update({ is_active: false })
    .eq('device_session_id', deviceId)
    .eq('user_id', auth.userId);

  revalidatePath('/devices');
  return { ok: true, disconnectedCurrent: deviceId === auth.deviceSessionId };
}

export async function disconnectAllDevicesAction() {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  await admin
    .from('device_sessions')
    .update({ revoked_at: new Date().toISOString(), revoke_reason: 'user_disconnected_all' })
    .eq('user_id', auth.userId)
    .is('revoked_at', null);

  await admin
    .from('push_subscriptions')
    .update({ is_active: false })
    .eq('user_id', auth.userId);

  return { ok: true };
}

export async function regenerateRecoveryCodesAction() {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const { generateRecoveryCodes, hashSecret } = await import('@/lib/security/crypto');
  const codes = generateRecoveryCodes(8);
  const admin = createAdminClient();
  await admin.from('recovery_codes').delete().eq('user_id', auth.userId);
  await admin.from('recovery_codes').insert(
    codes.map((c) => ({ user_id: auth.userId, code_hash: hashSecret(c) })),
  );
  revalidatePath('/settings');
  return { ok: true, recoveryCodes: codes };
}

/** G9 fix: Change account IANA timezone and recalculate all active medicine schedules */
export async function updateAccountTimezoneAction(timeZone: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const { computeNextMedicineRunUtc, isValidTimeZone } = await import('@/lib/domain/schedule');
  const cleaned = timeZone.trim();
  if (!isValidTimeZone(cleaned)) {
    return { error: 'Invalid IANA time zone.' };
  }

  const admin = createAdminClient();
  await admin.from('accounts').update({ timezone: cleaned }).eq('user_id', auth.userId);

  const { data: activeMeds } = await admin
    .from('medicines')
    .select('id, times_of_day, days_of_week, start_date, end_date')
    .eq('owner_user_id', auth.userId)
    .eq('status', 'active');

  for (const med of activeMeds ?? []) {
    const nextRunAt = computeNextMedicineRunUtc({
      timeZone: cleaned,
      timesOfDay: med.times_of_day,
      daysOfWeek: med.days_of_week,
      startDate: med.start_date,
      endDate: med.end_date,
    });
    await admin.from('medicines').update({ next_run_at: nextRunAt }).eq('id', med.id);
  }

  revalidatePath('/', 'layout');
  return { ok: true, timezone: cleaned };
}
