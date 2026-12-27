import { getActiveAuthContext } from '@/lib/supabase/server';
import { createServerSupabase } from '@/lib/supabase/server';
import { AssistantClient } from '@/components/features/AssistantClient';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Assistant',
};

export default async function AssistantPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const supabase = await createServerSupabase();
  const { data: profile } = auth.activeProfileId
    ? await supabase
        .from('patient_profiles')
        .select('full_name')
        .eq('id', auth.activeProfileId)
        .eq('owner_user_id', auth.userId)
        .maybeSingle()
    : { data: null };

  return (
    <AssistantClient
      profileName={profile?.full_name ?? 'your profile'}
      timeZone={auth.timezone}
    />
  );
}
