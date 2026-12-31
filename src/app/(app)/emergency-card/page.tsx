import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { currentEmergencyQr } from '@/lib/security/emergency-qr';
import { EmergencyCardClient } from '@/components/features/EmergencyCardClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Emergency Health Card & QR',
};

export default async function EmergencyCardPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: profile }, { data: contacts }, { count: allergyCount }, { count: medCount }, { data: card }] =
    await Promise.all([
      admin
        .from('patient_profiles')
        .select('full_name, patient_id, blood_group')
        .eq('id', profileId)
        .eq('owner_user_id', auth.userId)
        .maybeSingle(),
      admin
        .from('emergency_contacts')
        .select('id, full_name, relationship, phone')
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId),
      admin
        .from('allergies')
        .select('id', { count: 'exact', head: true })
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId),
      admin
        .from('medicines')
        .select('id', { count: 'exact', head: true })
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .eq('status', 'active'),
      admin
        .from('emergency_cards')
        .select(
          'id, include_blood_group, include_allergies, include_medicines, include_conditions, include_surgeries, include_emergency_contact, emergency_note, expires_at, view_count, last_viewed_at, revoked_at, created_at, token_hash',
        )
        .eq('owner_user_id', auth.userId)
        .eq('patient_profile_id', profileId)
        .maybeSingle(),
    ]);

  if (!profile) return null;

  // The hash stays on the server; only the owner's own QR picture and link are sent to the page.
  const { token_hash: tokenHash, created_at: issuedAt, ...cardSettings } = card ?? { token_hash: '', created_at: '' };
  const existingCard = card ? (cardSettings as Omit<typeof card, 'token_hash' | 'created_at'>) : null;
  const qr = card ? await currentEmergencyQr({ ...card, token_hash: tokenHash, created_at: issuedAt }) : null;

  return (
    <EmergencyCardClient
      key={profileId}
      profileName={profile.full_name}
      patientId={profile.patient_id}
      bloodGroup={profile.blood_group}
      allergiesCount={allergyCount ?? 0}
      medicinesCount={medCount ?? 0}
      contacts={contacts ?? []}
      timeZone={auth.timezone}
      existingCard={existingCard}
      currentQr={qr}
    />
  );
}
