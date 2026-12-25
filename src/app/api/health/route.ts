import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function GET() {
  let jobs: Array<{ job: string; status: string; lastRunAt: string | null; stale: boolean }> = [];

  if (isSupabaseConfigured() && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const admin = createAdminClient();
      const jobSpecs = [
        { name: 'dispatch_notifications', maxAgeMs: 15 * 60_000 },
        { name: 'hourly_cleanup', maxAgeMs: 3 * 3_600_000 },
        { name: 'daily_recycle_purge', maxAgeMs: 36 * 3_600_000 },
      ];

      jobs = await Promise.all(
        jobSpecs.map(async ({ name, maxAgeMs }) => {
          const { data } = await admin
            .from('scheduled_job_runs')
            .select('status, finished_at, started_at')
            .eq('job_name', name)
            .order('started_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          const ts = data?.finished_at ?? data?.started_at ?? null;
          const stale = !ts || Date.now() - new Date(ts).getTime() > maxAgeMs;
          return { job: name, status: data?.status ?? 'never_run', lastRunAt: ts, stale };
        }),
      );
    } catch {
      jobs = [];
    }
  }

  return NextResponse.json({
    status: 'ok',
    service: 'medinexora',
    timestamp: new Date().toISOString(),
    jobs,
  });
}
