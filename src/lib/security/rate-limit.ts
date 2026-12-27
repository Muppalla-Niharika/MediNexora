import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export type RateLimitStatus = 'allowed' | 'limited' | 'unavailable';

function hasRateLimitBackendEnv(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return false;
  if (url.includes('YOUR_PROJECT_REF')) return false;
  return true;
}

/**
 * Checks rate limit while distinguishing a genuine 429 limit hit ('limited')
 * from missing environment configuration or a database outage ('unavailable').
 * Still fails closed: callers MUST reject both 'limited' and 'unavailable'.
 */
export async function checkRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
): Promise<RateLimitStatus> {
  if (!hasRateLimitBackendEnv()) {
    return 'unavailable';
  }
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc('consume_rate_limit', {
      p_bucket_key: bucketKey,
      p_max_hits: maxHits,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      return 'unavailable';
    }
    return data === true ? 'allowed' : 'limited';
  } catch {
    return 'unavailable';
  }
}

export async function consumeRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSeconds: number,
): Promise<boolean> {
  return (await checkRateLimit(bucketKey, maxHits, windowSeconds)) === 'allowed';
}

export function getClientIpFromHeaders(headers: Headers): string {
  const xff = headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return headers.get('x-real-ip') ?? 'unknown';
}
