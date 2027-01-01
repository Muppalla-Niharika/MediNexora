import { OnboardingForm } from '@/components/features/OnboardingForm';
import { createServerSupabase } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const name: unknown = user?.user_metadata?.name;
  return <OnboardingForm initialName={typeof name === 'string' && name !== 'there' ? name.slice(0, 60) : ''} />;
}
