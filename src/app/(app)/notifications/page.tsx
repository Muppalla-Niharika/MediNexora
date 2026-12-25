import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { NotificationsClient } from '@/components/features/NotificationsClient';

export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const [{ data: prefs }, { data: inbox }, { count: subCount }, dispatchRun, cleanupRun, purgeRun] = await Promise.all([
    admin.from('notification_preferences').select('*').eq('user_id', auth.userId).maybeSingle(),
    admin
      .from('in_app_notifications')
      .select('id, category, title, body, read_at, created_at')
      .eq('user_id', auth.userId)
      .order('created_at', { ascending: false })
      .limit(25),
    admin
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)
      .eq('device_session_id', auth.deviceSessionId)
      .eq('is_active', true),
    admin.from('scheduled_job_runs').select('status, finished_at, started_at').eq('job_name', 'dispatch_notifications').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    admin.from('scheduled_job_runs').select('status, finished_at, started_at').eq('job_name', 'hourly_cleanup').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    admin.from('scheduled_job_runs').select('status, finished_at, started_at').eq('job_name', 'daily_recycle_purge').order('started_at', { ascending: false }).limit(1).maybeSingle(),
  ]);

  const jobHealth = [
    { job_name: 'dispatch_notifications', status: dispatchRun.data?.status ?? 'not_run_yet', lastRunAt: dispatchRun.data?.finished_at ?? dispatchRun.data?.started_at ?? null },
    { job_name: 'hourly_cleanup', status: cleanupRun.data?.status ?? 'not_run_yet', lastRunAt: cleanupRun.data?.finished_at ?? cleanupRun.data?.started_at ?? null },
    { job_name: 'daily_recycle_purge', status: purgeRun.data?.status ?? 'not_run_yet', lastRunAt: purgeRun.data?.finished_at ?? purgeRun.data?.started_at ?? null },
  ];

  const initialPrefs = prefs ?? {
    push_enabled: false,
    medicine_reminders_enabled: true,
    appointment_reminders_enabled: true,
    show_sensitive_details: false,
    lifestyle_enabled: false,
    lifestyle_delivery_mode: 'in_app' as const,
    funny_enabled: false,
    morning_enabled: false,
    afternoon_enabled: false,
    evening_enabled: false,
    night_enabled: false,
    water_enabled: false,
    water_interval_minutes: 120,
    walking_enabled: false,
    walking_time: '18:30',
    wake_time: '07:00',
    bedtime: '22:30',
    max_lifestyle_per_day: 3,
  };

  return (
    <NotificationsClient
      initialPrefs={initialPrefs}
      inbox={inbox ?? []}
      hasActivePushSub={(subCount ?? 0) > 0}
      jobHealth={jobHealth}
      timeZone={auth.timezone}
    />
  );
}
