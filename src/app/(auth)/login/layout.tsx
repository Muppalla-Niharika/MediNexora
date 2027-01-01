import { redirect } from 'next/navigation';
import { getActiveAuthContext } from '@/lib/supabase/server';

/** Someone already logged in on this device goes straight to their dashboard. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (await getActiveAuthContext()) redirect('/dashboard');
  return children;
}
