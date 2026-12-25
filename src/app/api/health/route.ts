import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * G2 fix: Never returns healthy ("ok") when scheduled jobs have never run,
 * failed, or gone stale. Returns HTTP 503 with status="degraded" and
 * actionable non-PHI diagnostics instead.
 */
export async function GET() {
  const configured = isSupabaseConfigured() && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!configured) {
    return NextResponse.json(
      {
        status: 'unconfigured',
        service: 'medinexora',
        timestamp: new Date().toISOString(),
        message: 'Supabase environment variables are not configured.',
        jobs: [],
      },
      { status: 503 },
    );
  }

  try {
    const admin = createAdminClient();
    const jobSpecs = [
      { name: 'dispatch_notifications', maxAgeMs: 15 * 60_000 },
      { name: 'hourly_cleanup', maxAgeMs: 3 * 3_600_000 },
      { name: 'daily_recycle_purge', maxAgeMs: 36 * 3_600_000 },
    ];

    const jobs = await Promise.all(
      jobSpecs.map(async ({ name, maxAgeMs }) => {
        const { data, error } = await admin
          .from('scheduled_job_runs')
          .select('status, finished_at, started_at')
          .eq('job_name', name)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (error) {
          return { job: name, status: 'query_error', lastRunAt: null, stale: true };
        }
        const ts = data?.finished_at ?? data?.started_at ?? null;
        const stale = !ts || Date.now() - new Date(ts).getTime() > maxAgeMs;
        return { job: name, status: data?.status ?? 'never_run', lastRunAt: ts, stale };
      }),
    );

    const healthy = jobs.every((j) => j.status === 'succeeded' && !j.stale);
    return NextResponse.json(
      {
        status: healthy ? 'ok' : 'degraded',
        service: 'medinexora',
        timestamp: new Date().toISOString(),
        jobs,
      },
      { status: healthy ? 200 : 503 },
    );
  } catch {
    return NextResponse.json(
      {
        status: 'degraded',
        service: 'medinexora',
        timestamp: new Date().toISOString(),
        jobs: [],
      },
      { status: 503 },
    );
  }
}
