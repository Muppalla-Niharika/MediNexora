import Link from 'next/link';
import {
  Bell,
  CalendarClock,
  FileText,
  FolderHeart,
  MessageSquare,
  PhoneCall,
  Pill,
  Settings,
  Smartphone,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { calculateExactAge } from '@/lib/domain/age';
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
  ]);

  const userTimeZone = account?.timezone ?? auth.timezone ?? 'Asia/Kolkata';
  const age = profile ? calculateExactAge(profile.date_of_birth, undefined, userTimeZone) : null;

  const quickCards = [
    {
      href: '/folders',
      label: 'Medical Folders',
      value: `${folderCount ?? 0} folders · ${fileCount ?? 0} files`,
      hint: 'Health issue → hospital visits',
      icon: FolderHeart,
      toneClass: 'bg-[#eefaf7] text-teal-800',
    },
    {
      href: '/appointments',
      label: 'Appointments',
      value: `${upcomingApptCount ?? 0} upcoming`,
      hint: `Shown in ${userTimeZone}`,
      icon: CalendarClock,
      toneClass: 'bg-[#e6eef5] text-[#102a43]',
    },
    {
      href: '/medicines',
      label: 'Medicine Reminders',
      value: `${activeMedCount ?? 0} active`,
      hint: 'Schedule & dose tracking',
      icon: Pill,
      toneClass: 'bg-indigo-50 text-indigo-800',
    },
    {
      href: '/summary',
      label: 'Medical Summary',
      value: 'View & print PDF',
      hint: 'Ready for doctor visits',
      icon: FileText,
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
      icon: UserCircle2,
      toneClass: 'bg-amber-50 text-amber-800',
    },
    {
      href: '/recycle-bin',
      label: 'Recycle Bin',
      value: `${binCount ?? 0} trashed files`,
      hint: '30-day recovery window',
      icon: Trash2,
      toneClass: 'bg-[#fef3f2] text-[#b42318]',
    },
    {
      href: '/devices',
      label: 'Devices',
      value: `${deviceCount ?? 0} / 2 active`,
      hint: 'Instant disconnect anytime',
      icon: Smartphone,
      toneClass: 'bg-[#f1ede6] text-[#102a43]',
    },
    {
      href: '/notifications',
      label: 'Notifications',
      value: 'Push & preferences',
      hint: 'Privacy-safe lock screen',
      icon: Bell,
      toneClass: 'bg-[#eefaf7] text-teal-800',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Calm Navy Greeting Banner */}
      <section className="rounded-3xl bg-[#102a43] p-6 text-white shadow-[0_8px_28px_rgba(16,42,67,0.14)] sm:p-7">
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
              Welcome, {profile?.full_name ?? 'Patient'}
            </h1>
            <p className="max-w-xl text-sm text-slate-300">
              Never lose a report. Never miss a dose. Your time zone is set to{' '}
              <strong className="text-white">{userTimeZone}</strong>.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              href="/folders"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 px-4 py-2.5 text-sm font-semibold text-[#0b1f33] transition hover:bg-teal-400"
            >
              <FolderHeart className="h-4 w-4" aria-hidden="true" />
              Open Folders
            </Link>
            <Link
              href="/assistant"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Ask Assistant
            </Link>
            <Link
              href="/emergency"
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-300/40 bg-red-500/20 px-3.5 py-2.5 text-sm font-semibold text-red-100 transition hover:bg-red-500/30"
            >
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              Emergency
            </Link>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2.5 text-sm font-medium text-white transition hover:bg-white/15"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              Settings
            </Link>
          </div>
        </div>
      </section>

      {/* Primary Quick Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {quickCards.map((card) => (
          <StatCard key={card.href} {...card} />
        ))}
      </div>

      {/* Operational Panels */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Upcoming Appointments"
          description="Displayed in your account time zone"
          action={
            <Link
              href="/appointments"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              View all
            </Link>
          }
        >
          {!recentAppts || recentAppts.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No upcoming visits yet"
              description="Add hospital visits and keep reminders separate from medicine alerts."
              action={
                <Link
                  href="/appointments"
                  className="inline-flex rounded-xl bg-[#102a43] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1d3e5e]"
                >
                  Add appointment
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
                    <StatusBadge tone="navy">Upcoming</StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-[#486581]">{a.reason}</p>
                  <p className="mt-2 text-xs font-semibold text-teal-800">
                    {new Date(a.appointment_at).toLocaleString('en-IN', {
                      timeZone: userTimeZone,
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}{' '}
                    <span className="font-normal text-[#627d98]">({userTimeZone})</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Active Medicines"
          description="Your scheduled reminders"
          action={
            <Link
              href="/medicines"
              className="text-xs font-semibold text-teal-800 hover:underline"
            >
              Manage
            </Link>
          }
        >
          {!activeMeds || activeMeds.length === 0 ? (
            <EmptyState
              icon={Pill}
              title="No active reminders"
              description="Add only medicines and dosages prescribed by your doctor."
              action={
                <Link
                  href="/medicines"
                  className="inline-flex rounded-xl bg-[#102a43] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1d3e5e]"
                >
                  Add medicine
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
                    <StatusBadge tone="teal">Active</StatusBadge>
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
          <div className="space-y-4">
            <StorageMeter
              usedBytes={account?.storage_used_bytes ?? 0}
              quotaBytes={account?.storage_quota_bytes ?? 52_428_800}
            />
            <div className="rounded-xl border border-[#e4dfd5] bg-[#f8f6f2] p-3.5 text-xs leading-relaxed text-[#486581]">
              Files stay private with no public URLs. Items in your 30-day Recycle Bin remain
              recoverable and count toward the 50 MB shared pool until permanently deleted.
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
