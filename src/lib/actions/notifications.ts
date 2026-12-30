'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabase, getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { notificationPrefsSchema } from '@/lib/domain/validation';
import { verifyPasswordWithoutMutatingSession } from '@/lib/security/ephemeral-auth';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashToken } from '@/lib/security/crypto';
import { logAuditEvent } from '@/lib/security/audit';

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

  const { error } = await admin.from('notification_preferences').upsert(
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

  if (error) return { error: 'Could not save notification preferences.' };

  revalidatePath('/notifications');
  return { ok: true };
}

export async function markNotificationReadAction(notificationId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  const { error } = await admin
    .from('in_app_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', auth.userId);
  if (error) return { error: 'Could not mark notification as read.' };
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
  const { data, error } = await admin
    .from('device_sessions')
    .update({ device_label: cleaned })
    .eq('id', deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (error || !data) return { error: 'Could not rename this device.' };

  revalidatePath('/devices');
  return { ok: true };
}

export async function disconnectDeviceAction(deviceId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data, error: dsErr } = await admin
    .from('device_sessions')
    .update({ revoked_at: new Date().toISOString(), revoke_reason: 'user_disconnected' })
    .eq('id', deviceId)
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .select('id')
    .maybeSingle();

  if (dsErr || !data) return { error: 'Active device session not found or could not be disconnected.' };

  const { error: psErr } = await admin
    .from('push_subscriptions')
    .update({ is_active: false })
    .eq('device_session_id', deviceId)
    .eq('user_id', auth.userId);
  if (psErr) {
    return { error: 'Device session revoked, but push notification cleanup failed. Please retry.' };
  }

  revalidatePath('/devices');
  return { ok: true, disconnectedCurrent: deviceId === auth.deviceSessionId };
}

export async function disconnectAllDevicesAction() {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { error: dsErr } = await admin
    .from('device_sessions')
    .update({ revoked_at: new Date().toISOString(), revoke_reason: 'user_disconnected_all' })
    .eq('user_id', auth.userId)
    .is('revoked_at', null);
  if (dsErr) return { error: 'Could not disconnect all devices. Please retry.' };

  const { error: psErr } = await admin
    .from('push_subscriptions')
    .update({ is_active: false })
    .eq('user_id', auth.userId);
  if (psErr) return { error: 'Devices disconnected, but push notification cleanup failed. Please retry.' };

  // Also revoke Supabase Auth refresh tokens globally
  try {
    const supabase = await createServerSupabase();
    await supabase.auth.signOut({ scope: 'global' });
  } catch {
    // Device sessions are already revoked in DB & enforced by RLS
  }

  return { ok: true };
}

/**
 * Re-authenticates the user (password + TOTP if 2FA enabled) and atomically
 * replaces all recovery codes inside a single database transaction so a failed
 * insert can NEVER wipe a user's recovery codes to zero.
 */
export async function regenerateRecoveryCodesAction(input?: {
  currentPassword?: string;
  mfaCode?: string;
}) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const limitStatus = await checkRateLimit(
    `regen-recovery:${hashToken(auth.userId).slice(0, 16)}`,
    5,
    900,
  );
  if (limitStatus === 'unavailable') {
    return { error: 'Security service temporarily unavailable. Please try again shortly.' };
  }
  if (limitStatus === 'limited') {
    return { error: 'Too many recovery-code requests. Please wait a few minutes.' };
  }

  const currentPassword = typeof input?.currentPassword === 'string' ? input.currentPassword : '';
  if (!currentPassword) {
    return { error: 'Enter your current password to regenerate recovery codes.' };
  }

  const pwCheck = await verifyPasswordWithoutMutatingSession(auth.email, currentPassword);
  if (!pwCheck.ok) {
    return { error: 'Current password is incorrect.' };
  }

  const supabase = await createServerSupabase();
  const { data: factorsData, error: factorsErr } = await supabase.auth.mfa.listFactors();
  if (factorsErr || !factorsData) {
    return { error: 'Could not verify two-factor status. Please try again.' };
  }
  const verifiedTotp = (factorsData.totp ?? []).filter((f) => f.status === 'verified');
  if (verifiedTotp.length > 0) {
    const mfaCode = typeof input?.mfaCode === 'string' ? input.mfaCode.replace(/\s+/g, '') : '';
    if (!/^\d{6}$/.test(mfaCode)) {
      return { error: 'Enter your 6-digit authenticator code to regenerate recovery codes.', mfaRequired: true };
    }
    const factorId = verifiedTotp[0]?.id;
    if (!factorId) return { error: 'Two-factor factor unavailable.' };
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error || !challenge.data) {
      return { error: 'Could not start two-factor verification challenge.' };
    }
    const verify = await supabase.auth.mfa.verify({
      factorId,
      challengeId: challenge.data.id,
      code: mfaCode,
    });
    if (verify.error) {
      return { error: 'Incorrect 6-digit authenticator code.', mfaRequired: true };
    }
  }

  const { generateRecoveryCodes, hashSecret } = await import('@/lib/security/crypto');
  const codes = generateRecoveryCodes(8);
  const hashes = codes.map((c) => hashSecret(c));
  const admin = createAdminClient();
  const { error: rpcErr } = await admin.rpc('replace_recovery_codes', {
    p_user_id: auth.userId,
    p_code_hashes: hashes,
  });
  if (rpcErr) {
    return { error: 'Could not save new recovery codes. Your previous codes remain valid.' };
  }

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'recovery_codes_regenerated',
    entityType: 'account',
    entityId: auth.userId,
  });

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
  const { error: acctErr } = await admin
    .from('accounts')
    .update({ timezone: cleaned })
    .eq('user_id', auth.userId);
  if (acctErr) return { error: 'Could not update time zone.' };

  const { data: activeMeds, error: medReadErr } = await admin
    .from('medicines')
    .select('id, times_of_day, days_of_week, start_date, end_date')
    .eq('owner_user_id', auth.userId)
    .eq('status', 'active');
  if (medReadErr) {
    return { error: 'Time zone saved, but active medicine schedules could not be recalculated. Please retry.' };
  }

  let failedMeds = 0;
  for (const med of activeMeds ?? []) {
    const nextRunAt = computeNextMedicineRunUtc({
      timeZone: cleaned,
      timesOfDay: med.times_of_day,
      daysOfWeek: med.days_of_week,
      startDate: med.start_date,
      endDate: med.end_date,
    });
    const { error: updErr } = await admin
      .from('medicines')
      .update({ next_run_at: nextRunAt })
      .eq('id', med.id)
      .eq('owner_user_id', auth.userId);
    if (updErr) failedMeds += 1;
  }

  if (failedMeds > 0) {
    return { error: `Time zone saved, but ${failedMeds} medicine schedule(s) could not be recalculated. Please retry.` };
  }

  revalidatePath('/', 'layout');
  return { ok: true, timezone: cleaned };
}
