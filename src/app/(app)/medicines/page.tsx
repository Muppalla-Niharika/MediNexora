import { visibleDoseStatus } from '@/lib/domain/adherence';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { MedicinesClient } from '@/components/features/MedicinesClient';

export const dynamic = 'force-dynamic';

export default async function MedicinesPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [
    { data: profile },
    { data: medicines },
    { data: doseLogs },
    { data: folders },
    { data: caregiverGrants },
    { data: escalationEvents },
  ] = await Promise.all([
    admin.from('patient_profiles').select('full_name').eq('id', profileId).maybeSingle(),
    admin
      .from('medicines')
      .select('*')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .order('created_at', { ascending: false }),
    admin
      .from('dose_logs')
      .select(
        'id, medicine_id, scheduled_for, status, delivery_status, delivery_attempts, last_delivery_error, acted_at, snoozed_until, snooze_count',
      )
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .order('scheduled_for', { ascending: false })
      .limit(120),
    admin
      .from('folders')
      .select('id, name')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('depth', 1)
      .is('trashed_at', null),
    admin
      .from('caregiver_grants')
      .select(
        'id, caregiver_name, relationship, status, can_receive_missed_dose_alerts, can_receive_refill_alerts, escalation_delay_minutes',
      )
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('status', 'active'),
    admin
      .from('caregiver_escalation_events')
      .select(
        'id, caregiver_grant_id, medicine_id, event_type, status, reason, scheduled_for, escalated_at, delivery_note',
      )
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .order('escalated_at', { ascending: false })
      .limit(20),
  ]);

  return (
    <MedicinesClient
      profileId={profileId}
      profileName={profile?.full_name ?? 'Patient'}
      timeZone={auth.timezone}
      medicines={medicines ?? []}
      doseLogs={(doseLogs ?? []).map((log) => ({ ...log, status: visibleDoseStatus(log) as typeof log.status }))}
      folders={folders ?? []}
      activeCaregivers={caregiverGrants ?? []}
      escalationEvents={escalationEvents ?? []}
    />
  );
}
