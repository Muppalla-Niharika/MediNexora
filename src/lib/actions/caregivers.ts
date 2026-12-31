'use server';

import { revalidatePath } from 'next/cache';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { caregiverGrantSchema } from '@/lib/domain/validation';
import { findEligibleMissedDoseEscalations, visibleDoseStatus } from '@/lib/domain/adherence';
import { logAuditEvent } from '@/lib/security/audit';

export async function createCaregiverGrantAction(
  profileId: string,
  raw: Record<string, unknown>,
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const parsed = caregiverGrantSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid caregiver details.' };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from('patient_profiles')
    .select('id')
    .eq('id', profileId)
    .eq('owner_user_id', auth.userId)
    .maybeSingle();
  if (!profile) return { error: 'Patient profile not found.' };

  const { count } = await admin
    .from('caregiver_grants')
    .select('id', { count: 'exact', head: true })
    .eq('owner_user_id', auth.userId)
    .eq('patient_profile_id', profileId)
    .eq('status', 'active');

  if ((count ?? 0) >= 5) {
    return { error: 'You can keep up to 5 active caregivers per patient profile.' };
  }

  const nowIso = new Date().toISOString();
  const { data: created, error } = await admin
    .from('caregiver_grants')
    .insert({
      owner_user_id: auth.userId,
      patient_profile_id: profileId,
      caregiver_name: parsed.data.caregiverName,
      caregiver_email: parsed.data.caregiverEmail || null,
      caregiver_phone: parsed.data.caregiverPhone || null,
      relationship: parsed.data.relationship,
      can_receive_missed_dose_alerts: parsed.data.canReceiveMissedDoseAlerts,
      can_receive_refill_alerts: parsed.data.canReceiveRefillAlerts,
      can_view_emergency_summary: parsed.data.canViewEmergencySummary,
      escalation_delay_minutes: parsed.data.escalationDelayMinutes,
      consent_confirmed_at: nowIso,
      consent_note: parsed.data.consentNote || null,
      status: 'active',
      revoked_at: null,
    })
    .select('id')
    .single();

  if (error || !created) return { error: 'Could not save caregiver access.' };

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'caregiver_grant_created',
    entityType: 'caregiver_grant',
    entityId: created.id,
  });

  revalidatePath('/profile');
  revalidatePath('/medicines');
  return { ok: true, id: created.id };
}

export async function updateCaregiverPermissionsAction(
  grantId: string,
  raw: {
    canReceiveMissedDoseAlerts: boolean;
    canReceiveRefillAlerts: boolean;
    canViewEmergencySummary: boolean;
    escalationDelayMinutes: number;
  },
) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const delay = Math.min(720, Math.max(15, Math.round(Number(raw.escalationDelayMinutes) || 60)));
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('caregiver_grants')
    .update({
      can_receive_missed_dose_alerts: Boolean(raw.canReceiveMissedDoseAlerts),
      can_receive_refill_alerts: Boolean(raw.canReceiveRefillAlerts),
      can_view_emergency_summary: Boolean(raw.canViewEmergencySummary),
      escalation_delay_minutes: delay,
    })
    .eq('id', grantId)
    .eq('owner_user_id', auth.userId)
    .eq('status', 'active')
    .select('id')
    .maybeSingle();

  if (error || !data) return { error: 'Active caregiver grant not found.' };

  // Cancel queued escalations if permission was turned off
  if (!raw.canReceiveMissedDoseAlerts) {
    await admin
      .from('caregiver_escalation_events')
      .update({
        status: 'cancelled',
        delivery_note: 'Missed-dose alert permission turned off by account owner.',
      })
      .eq('caregiver_grant_id', grantId)
      .eq('owner_user_id', auth.userId)
      .eq('event_type', 'missed_dose')
      .eq('status', 'queued');
  }

  if (!raw.canReceiveRefillAlerts) {
    await admin
      .from('caregiver_escalation_events')
      .update({
        status: 'cancelled',
        delivery_note: 'Refill alert permission turned off by account owner.',
      })
      .eq('caregiver_grant_id', grantId)
      .eq('owner_user_id', auth.userId)
      .eq('event_type', 'refill_alert')
      .eq('status', 'queued');
  }

  revalidatePath('/profile');
  revalidatePath('/medicines');
  return { ok: true };
}

export async function revokeCaregiverGrantAction(grantId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();
  const { data, error } = await admin
    .from('caregiver_grants')
    .update({ status: 'revoked', revoked_at: nowIso })
    .eq('id', grantId)
    .eq('owner_user_id', auth.userId)
    .eq('status', 'active')
    .select('id')
    .maybeSingle();

  if (error || !data) return { error: 'Active caregiver grant not found.' };

  // Immediately cancel any queued escalations for the revoked caregiver
  await admin
    .from('caregiver_escalation_events')
    .update({
      status: 'cancelled',
      delivery_note: 'Caregiver access revoked by account owner.',
    })
    .eq('caregiver_grant_id', grantId)
    .eq('owner_user_id', auth.userId)
    .eq('status', 'queued');

  await logAuditEvent({
    userId: auth.userId,
    eventType: 'caregiver_grant_revoked',
    entityType: 'caregiver_grant',
    entityId: grantId,
  });

  revalidatePath('/profile');
  revalidatePath('/medicines');
  return { ok: true };
}

export async function deleteCaregiverGrantAction(grantId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { error } = await admin
    .from('caregiver_grants')
    .delete()
    .eq('id', grantId)
    .eq('owner_user_id', auth.userId);
  if (error) return { error: 'Could not remove caregiver entry.' };

  revalidatePath('/profile');
  revalidatePath('/medicines');
  return { ok: true };
}

/**
 * Evaluates past-due unconfirmed/missed doses for the active profile and queues
 * honest escalation events for active consented caregivers.
 * Never claims external email/SMS was delivered unless a delivery provider sends it.
 */
export async function checkCaregiverEscalationsAction(profileId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };

  const admin = createAdminClient();
  const { data: prefs } = await admin
    .from('notification_preferences')
    .select('caregiver_alerts_enabled')
    .eq('user_id', auth.userId)
    .maybeSingle();

  if (prefs?.caregiver_alerts_enabled === false) {
    return { ok: true, queuedCount: 0 };
  }

  const [{ data: grants }, { data: logs }, { data: existing }] = await Promise.all([
    admin
      .from('caregiver_grants')
      .select('id, caregiver_name, status, can_receive_missed_dose_alerts, escalation_delay_minutes')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('status', 'active'),
    admin
      .from('dose_logs')
      .select('id, medicine_id, scheduled_for, status, delivery_status, snoozed_until')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .in('status', ['missed', 'unconfirmed', 'reminded'])
      .order('scheduled_for', { ascending: false })
      .limit(100),
    admin
      .from('caregiver_escalation_events')
      .select('caregiver_grant_id, dose_log_id')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .not('dose_log_id', 'is', null),
  ]);

  const existingKeys = new Set(
    (existing ?? []).map((e) => `${e.caregiver_grant_id}:${e.dose_log_id}`),
  );

  const candidates = findEligibleMissedDoseEscalations({
    grants: grants ?? [],
    doseLogs: (logs ?? []).map((l) => ({ ...l, status: visibleDoseStatus(l) })),
    existingKeys,
  });

  if (candidates.length === 0) {
    return { ok: true, queuedCount: 0 };
  }

  const rows = candidates.map((c) => ({
    owner_user_id: auth.userId,
    patient_profile_id: profileId,
    caregiver_grant_id: c.grantId,
    medicine_id: c.medicineId,
    dose_log_id: c.doseLogId,
    event_type: 'missed_dose',
    status: 'queued',
    reason: c.reason,
    scheduled_for: c.scheduledFor,
    delivery_note: 'Saved inside MediNexora only. No email or SMS is sent to caregivers yet.',
  }));

  const { error } = await admin.from('caregiver_escalation_events').insert(rows);
  if (error) return { error: 'Could not queue caregiver escalation alerts.' };

  // Also notify the account owner in-app (never expose medicine names in lock-screen push)
  await admin.from('in_app_notifications').insert({
    user_id: auth.userId,
    category: 'medicine',
    title: 'Caregiver alert entry saved',
    body: `${candidates.length} missed or unconfirmed dose${candidates.length === 1 ? '' : 's'} saved for your caregivers. They were not emailed or texted.`,
  });

  revalidatePath('/medicines');
  revalidatePath('/notifications');
  return { ok: true, queuedCount: candidates.length };
}

export async function cancelEscalationEventAction(eventId: string) {
  const auth = await getActiveAuthContext();
  if (!auth) return { error: 'Authentication required.' };
  const admin = createAdminClient();
  const { error } = await admin
    .from('caregiver_escalation_events')
    .update({ status: 'cancelled', delivery_note: 'Cancelled manually by account owner.' })
    .eq('id', eventId)
    .eq('owner_user_id', auth.userId)
    .eq('status', 'queued');
  if (error) return { error: 'Could not cancel escalation.' };
  revalidatePath('/medicines');
  return { ok: true };
}
