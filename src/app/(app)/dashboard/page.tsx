import Link from 'next/link';
import {
  Bell,
  CalendarClock,
  FileText,
  FolderHeart,
  MessageSquare,
  PhoneCall,
  Pill,
  QrCode,
  Smartphone,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { calculateExactAge } from '@/lib/domain/age';
import { getServerI18n } from '@/lib/i18n/server';
import { formatLocaleDateTime } from '@/lib/i18n/locales';
import {
  EmptyState,
  SectionCard,
  StatCard,
  StatusBadge,
  StorageMeter,
} from '@/components/ui/primitives';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const { locale, t } = await getServerI18n();
  const admin = createAdminClient();
  const { data: account } = await admin
    .from('accounts')
    .select('storage_used_bytes, storage_quota_bytes, active_profile_id, timezone')
    .eq('user_id', auth.userId)
    .single();

  const profileId = account?.active_profile_id ?? '';

  const [
    { data: profile },
    { count: folderCount },
    { count: fileCount },
    { count: upcomingApptCount },
    { count: activeMedCount },
    { count: binCount },
    { count: deviceCount },
    { data: recentAppts },
    { data: activeMeds },
    { data: recentNotifications },
  ] = await Promise.all([
    admin.from('patient_profiles').select('*').eq('id', profileId).maybeSingle(),
    admin
      .from('folders')
      .select('id', { count: 'exact', head: true })
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('depth', 1)
      .is('trashed_at', null),
    admin
      .from('medical_files')
      .select('id', { count: 'exact', head: true })
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('upload_state', 'active'),
    admin
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .in('status', ['upcoming', 'rescheduled']),
    admin
      .from('medicines')
      .select('id', { count: 'exact', head: true })
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('status', 'active'),
    admin
      .from('medical_files')
      .select('id', { count: 'exact', head: true })
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('upload_state', 'trashed'),
    admin
      .from('device_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', auth.userId)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()),
    admin
      .from('appointments')
      .select('id, hospital_name, reason, appointment_at')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .in('status', ['upcoming', 'rescheduled'])
      .order('appointment_at', { ascending: true })
      .limit(3),
    admin
      .from('medicines')
      .select('id, name, dosage, times_of_day')
      .eq('owner_user_id', auth.userId)
      .eq('patient_profile_id', profileId)
      .eq('status', 'active')
      .limit(4),
    admin
      .from('in_app_notifications')
      .select('id, category, title, body, read_at, created_at')
      .eq('user_id', auth.userId)
      .order('created_at', { ascending: false })
      .limit(3),
  ]);

  const userTimeZone = account?.timezone ?? auth.timezone ?? 'Asia/Kolkata';
  const age = profile ? calculateExactAge(profile.date_of_birth, undefined, userTimeZone) : null;

  const quickCards = [
    {
      href: '/folders',
      label: 'Medical Folders',
      value: `${folderCount ?? 0} folders · ${fileCount ?? 0} files`,
      hint: 'Health issue → hospital visits',
      icon: <FolderHeart className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-[#eefaf7] text-teal-800',
    },
    {
      href: '/appointments',
      label: 'Appointments',
      value: `${upcomingApptCount ?? 0} upcoming`,
      hint: `Shown in ${userTimeZone}`,
      icon: <CalendarClock className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-[#e6eef5] text-[#102a43]',
    },
    {
      href: '/medicines',
      label: 'Medicine Reminders',
      value: `${activeMedCount ?? 0} active`,
      hint: 'Schedule & dose tracking',
      icon: <Pill className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-indigo-50 text-indigo-800',
    },
    {
      href: '/summary',
      label: 'Medical Summary',
      value: 'View & print PDF',
      hint: 'Ready for doctor visits',
      icon: <FileText className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-emerald-50 text-emerald-800',
    },
    {
      href: '/profile',
      label: 'Profile & Family',
      value:
        age !== null
          ? `Age ${age} · ${profile?.blood_group === 'unknown' ? 'Blood unset' : profile?.blood_group}`
          : 'Manage profiles',
      hint: 'Allergies & emergency contact',
      icon: <UserCircle2 className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-amber-50 text-amber-800',
    },
    {
      href: '/recycle-bin',
      label: 'Recycle Bin',
      value: `${binCount ?? 0} trashed files`,
      hint: '30-day recovery window',
      icon: <Trash2 className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-[#fef3f2] text-[#b42318]',
    },
    {
      href: '/devices',
      label: 'Devices',
      value: `${deviceCount ?? 0} / 2 active`,
      hint: 'Instant disconnect anytime',
      icon: <Smartphone className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-[#f1ede6] text-[#102a43]',
    },
    {
      href: '/notifications',
      label: 'Notifications',
      value: 'Push & preferences',
      hint: 'Privacy-safe lock screen',
      icon: <Bell className="h-5 w-5" aria-hidden="true" />,
      toneClass: 'bg-[#eefaf7] text-teal-800',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Calm Navy Greeting Banner */}
      <section className="rounded-2xl bg-[#102a43] p-6 text-white shadow-[0_8px_24px_rgba(16,42,67,0.12)] sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-teal-500/20 px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-teal-200">
                {profile?.profile_type === 'dependent' ? 'Child Profile' : 'Primary Account'}
              </span>
              {profile?.patient_id && (
                <span className="rounded-full bg-white/10 px-3 py-0.5 font-mono text-[11px] text-slate-200">
                  ID: {profile.patient_id}
                </span>
              )}
              {age !== null && (
                <span className="rounded-full bg-white/10 px-3 py-0.5 text-[11px] font-medium text-slate-200">
                  Age {age}
                </span>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {t('dashboard.welcome', { name: profile?.full_name ?? 'Patient' })}
            </h1>
            <p className="max-w-xl text-sm text-slate-300">
              {t('nav.tagline')} {t('dashboard.timezoneInfo', { timezone: userTimeZone })}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/folders"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-500 px-4 py-2 text-sm font-semibold text-[#0b1f33] transition hover:bg-teal-400"
            >
              <FolderHeart className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.openFolders')}
            </Link>
            <Link
              href="/assistant"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.askAssistant')}
            </Link>
            <Link
              href="/emergency-card"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-white/15"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              {t('dashboard.emergencyCard')}
            </Link>
            <Link
              href="/emergency"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-red-300/40 bg-red-500/20 px-3.5 py-2 text-sm font-semibold text-red-100 transition hover:bg-red-500/30"
            >
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              {t('nav.emergencyShort')}
            </Link>
          </div>
        </div>
      </section>

      {/* Primary Operational Panels — real backend data prioritized first */}
      <div className="grid gap-5 lg:grid-cols-3">
        <SectionCard
          title={t('dashboard.todaysMeds')}
          description={t('medicines.eyebrow')}
          action={
            <Link
              href="/medicines"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              {t('common.manage')}
            </Link>
          }
        >
          {!activeMeds || activeMeds.length === 0 ? (
            <EmptyState
              icon={<Pill className="h-6 w-6" aria-hidden="true" />}
              title={t('dashboard.noReminders')}
              description={t('medicines.empty')}
              action={
                <Link href="/medicines" className="mnx-btn-primary text-xs">
                  {t('medicines.addMedicine')}
                </Link>
              }
            />
          ) : (
            <ul className="space-y-3">
              {activeMeds.map((m) => (
                <li
                  key={m.id}
                  className="rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#102a43]">{m.name}</p>
                    <StatusBadge tone="teal">{t('common.active')}</StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-[#486581]">
                    {m.dosage} · {(m.times_of_day as string[]).join(', ')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title={t('dashboard.upcomingAppts')}
          description={userTimeZone}
          action={
            <Link
              href="/appointments"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              {t('common.viewAll')}
            </Link>
          }
        >
          {!recentAppts || recentAppts.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="h-6 w-6" aria-hidden="true" />}
              title={t('dashboard.noAppointments')}
              description={t('appointments.empty')}
              action={
                <Link href="/appointments" className="mnx-btn-primary text-xs">
                  {t('appointments.addAppointment')}
                </Link>
              }
            />
          ) : (
            <ul className="space-y-3">
              {recentAppts.map((a) => (
                <li
                  key={a.id}
                  className="rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#102a43]">{a.hospital_name}</p>
                    <StatusBadge tone="navy">{t('common.upcoming')}</StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-[#486581]">{a.reason}</p>
                  <p className="mt-2 text-xs font-semibold text-teal-800">
                    {formatLocaleDateTime(a.appointment_at, locale, userTimeZone)}{' '}
                    <span className="font-normal text-[#486581]">({userTimeZone})</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title={t('dashboard.recentNotifications')}
          description={t('notifications.eyebrow')}
          action={
            <Link
              href="/notifications"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              {t('common.open')}
            </Link>
          }
        >
          {!recentNotifications || recentNotifications.length === 0 ? (
            <EmptyState
              icon={<Bell className="h-6 w-6" aria-hidden="true" />}
              title={t('dashboard.allCaughtUp')}
              description={t('notifications.title')}
              action={
                <Link href="/notifications" className="mnx-btn-secondary text-xs">
                  {t('nav.notifications')}
                </Link>
              }
            />
          ) : (
            <ul className="space-y-3">
              {recentNotifications.map((n) => (
                <li
                  key={n.id}
                  className={`rounded-xl border p-3.5 ${
                    n.read_at
                      ? 'border-[#e4dfd5] bg-[#faf8f4]'
                      : 'border-teal-200 bg-[#eefaf7]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#486581]">
                      {n.category}
                    </span>
                    {!n.read_at && <StatusBadge tone="teal">Unread</StatusBadge>}
                  </div>
                  <p className="mt-1 text-sm font-semibold text-[#102a43]">{n.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-xs text-[#486581]">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Quick Access Workspace Cards */}
      <section aria-labelledby="workspace-quick-access" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="workspace-quick-access" className="text-sm font-semibold uppercase tracking-wider text-[#486581]">
            Workspace Quick Access
          </h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {quickCards.map((card) => (
            <StatCard key={card.href} {...card} />
          ))}
        </div>
      </section>

      {/* Account Storage Overview */}
      <SectionCard
        title="Account Storage"
        description="Shared across your profile and any child profiles"
        action={
          <Link
            href="/recycle-bin"
            className="text-xs font-semibold text-teal-800 hover:underline"
          >
            Recycle Bin
          </Link>
        }
      >
        <div className="grid gap-4 md:grid-cols-12 md:items-center">
          <div className="md:col-span-7">
            <StorageMeter
              usedBytes={account?.storage_used_bytes ?? 0}
              quotaBytes={account?.storage_quota_bytes ?? 52_428_800}
            />
          </div>
          <p className="rounded-xl border border-[#e4dfd5] bg-[#f8f6f2] p-3.5 text-xs leading-relaxed text-[#486581] md:col-span-5">
            Files stay private with no public URLs. Items in your 30-day Recycle Bin remain
            recoverable and count toward the 50 MB shared pool until permanently deleted.
          </p>
        </div>
      </SectionCard>
    </div>
  );
}
