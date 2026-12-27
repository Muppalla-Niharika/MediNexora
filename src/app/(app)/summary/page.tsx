import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { calculateExactAge } from '@/lib/domain/age';
import { SummaryClient } from '@/components/features/SummaryClient';

export const dynamic = 'force-dynamic';

export default async function MedicalSummaryPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [
    { data: profile },
    { data: contacts },
    { data: allergies },
    { data: medicines },
    { data: appointments },
    { data: folders },
    { data: files },
  ] = await Promise.all([
    admin.from('patient_profiles').select('*').eq('id', profileId).eq('owner_user_id', auth.userId).maybeSingle(),
    admin.from('emergency_contacts').select('id, full_name, relationship, phone').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId),
    admin.from('allergies').select('id, name, allergy_type, reaction, severity').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId),
    admin.from('medicines').select('id, name, dosage, times_of_day').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('status', 'active'),
    admin.from('appointments').select('id, hospital_name, doctor_name, reason, appointment_at, status, experience_notes, experience_notes_shareable').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).order('appointment_at', { ascending: false }).limit(30),
    admin.from('folders').select('id, name').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).is('trashed_at', null),
    admin.from('medical_files').select('id, folder_id, display_name, mime_type, uploaded_at, created_at').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('upload_state', 'active').order('created_at', { ascending: false }).limit(50),
  ]);

  if (!profile) return null;
  const age = calculateExactAge(profile.date_of_birth, undefined, auth.timezone);
  const folderNameMap = new Map((folders ?? []).map((f) => [f.id, f.name]));

  return (
    <SummaryClient
      profile={profile}
      age={age}
      timeZone={auth.timezone}
      contacts={contacts ?? []}
      allergies={allergies ?? []}
      medicines={(medicines ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        dosage: m.dosage,
        times_of_day: (m.times_of_day as string[]) ?? [],
      }))}
      appointments={(appointments ?? []).map((a) => ({
        ...a,
        experience_notes_shareable: Boolean(a.experience_notes_shareable),
      }))}
      reports={(files ?? []).map((f) => ({
        id: f.id,
        display_name: f.display_name,
        folder_name: folderNameMap.get(f.folder_id) ?? 'Medical Folder',
        mime_type: f.mime_type,
        uploaded_at: f.uploaded_at || f.created_at,
      }))}
    />
  );
}
