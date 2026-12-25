import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { AppointmentsClient } from '@/components/features/AppointmentsClient';

export const dynamic = 'force-dynamic';

export default async function AppointmentsPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: profile }, { data: appointments }, { data: folders }, { data: allergies }] =
    await Promise.all([
      admin.from('patient_profiles').select('full_name').eq('id', profileId).maybeSingle(),
      admin
        .from('appointments')
        .select('*')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .order('appointment_at', { ascending: true }),
      admin
        .from('folders')
        .select('id, name')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .eq('depth', 1)
        .is('trashed_at', null),
      admin
        .from('allergies')
        .select('name, severity')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId),
    ]);

  const defaultAllergiesText = (allergies ?? [])
    .map((a) => `${a.name} (${a.severity})`)
    .join(', ');

  return (
    <AppointmentsClient
      profileId={profileId}
      profileName={profile?.full_name ?? 'Patient'}
      timeZone={auth.timezone}
      appointments={appointments ?? []}
      folders={folders ?? []}
      defaultAllergiesText={defaultAllergiesText}
    />
  );
}
