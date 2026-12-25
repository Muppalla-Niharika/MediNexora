import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export async function consumeRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('consume_rate_limit', {
      p_bucket_key: bucketKey,
      p_max_hits: maxHits,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      // Fail closed on sensitive endpoints? Log generically without PHI.
      return false;
    }
    return data === true;
  } catch {
    return false;
  }
}

export function getClientIpFromHeaders(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return headers.get('x-real-ip') ?? 'unknown';
}
