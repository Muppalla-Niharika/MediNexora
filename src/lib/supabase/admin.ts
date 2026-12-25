import 'server-only';
import { createClient } from '@supabase/supabase-js';

/**
 * SERVER-ONLY Supabase client using service_role.
 * NEVER import this file in any Client Component or browser bundle.
 * All callers MUST independently verify authentication and authorization first.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error('Server-only Supabase credentials are not configured.');
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
