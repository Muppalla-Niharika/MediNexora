import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { MedicinesClient } from '@/components/features/MedicinesClient';

export const dynamic = 'force-dynamic';

export default async function MedicinesPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: profile }, { data: medicines }, { data: doseLogs }, { data: folders }] =
    await Promise.all([
      admin.from('patient_profiles').select('full_name').eq('id', profileId).maybeSingle(),
      admin
        .from('medicines')
        .select('*')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .order('created_at', { ascending: false }),
      admin
        .from('dose_logs')
        .select('id, medicine_id, scheduled_for, status, acted_at')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .order('acted_at', { ascending: false })
        .limit(30),
      admin
        .from('folders')
        .select('id, name')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .eq('depth', 1)
        .is('trashed_at', null),
    ]);

  return (
    <MedicinesClient
      profileId={profileId}
      profileName={profile?.full_name ?? 'Patient'}
      medicines={medicines ?? []}
      doseLogs={doseLogs ?? []}
      folders={folders ?? []}
    />
  );
}
