import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ProfileClient } from '@/components/features/ProfileClient';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const { data: profiles } = await admin
    .from('patient_profiles')
    .select('*')
    .eq('owner_user_id', auth.userId)
    .order('profile_type', { ascending: true })
    .order('created_at', { ascending: true });

  const list = profiles ?? [];
  const activeProfile = list.find((p) => p.id === auth.activeProfileId) ?? list[0];
  if (!activeProfile) return null;

  const [{ data: contacts }, { data: allergies }, { data: caregiverGrants }] = await Promise.all([
    admin
      .from('emergency_contacts')
      .select('id, full_name, phone, relationship')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', activeProfile.id)
      .limit(1),
    admin
      .from('allergies')
      .select('id, name, allergy_type, reaction, severity, notes')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', activeProfile.id)
      .order('created_at', { ascending: false }),
    admin
      .from('caregiver_grants')
      .select('*')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', activeProfile.id)
      .order('created_at', { ascending: false }),
  ]);

  return (
    <ProfileClient
      key={activeProfile.id}
      email={auth.email}
      timeZone={auth.timezone}
      profiles={list}
      activeProfile={activeProfile}
      emergencyContact={contacts?.[0] ?? null}
      allergies={allergies ?? []}
      caregiverGrants={caregiverGrants ?? []}
    />
  );
}
