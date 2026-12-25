import Link from 'next/link';
import {
  Bell,
  CalendarClock,
  FileText,
  FolderHeart,
  Pill,
  Settings,
  Smartphone,
  Trash2,
  UserCircle2,
} from 'lucide-react';
import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { calculateExactAge } from '@/lib/domain/age';
import { StorageMeter } from '@/components/ui/primitives';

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
    admin.from('folders').select('id', { count: 'exact', head: true }).eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('depth', 1).is('trashed_at', null),
    admin.from('medical_files').select('id', { count: 'exact', head: true }).eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('upload_state', 'active'),
    admin.from('appointments').select('id', { count: 'exact', head: true }).eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).in('status', ['upcoming', 'rescheduled']),
    admin.from('medicines').select('id', { count: 'exact', head: true }).eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('status', 'active'),
    admin.from('medical_files').select('id', { count: 'exact', head: true }).eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('upload_state', 'trashed'),
    admin.from('device_sessions').select('id', { count: 'exact', head: true }).eq('user_id', auth.userId).is('revoked_at', null).gt('expires_at', new Date().toISOString()),
    admin.from('appointments').select('id, hospital_name, reason, appointment_at').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).in('status', ['upcoming', 'rescheduled']).order('appointment_at', { ascending: true }).limit(3),
    admin.from('medicines').select('id, name, dosage, times_of_day').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('status', 'active').limit(4),
  ]);

  const userTimeZone = account?.timezone ?? auth.timezone ?? 'Asia/Kolkata';
  const age = profile ? calculateExactAge(profile.date_of_birth, undefined, userTimeZone) : null;

  const quickCards = [
    { href: '/folders', label: 'Medical Folders', value: `${folderCount ?? 0} folders · ${fileCount ?? 0} files`, icon: FolderHeart, color: 'bg-teal-50 text-teal-800' },
    { href: '/appointments', label: 'Appointments', value: `${upcomingApptCount ?? 0} upcoming`, icon: CalendarClock, color: 'bg-sky-50 text-sky-800' },
    { href: '/medicines', label: 'Medicine Reminders', value: `${activeMedCount ?? 0} active`, icon: Pill, color: 'bg-indigo-50 text-indigo-800' },
    { href: '/summary', label: 'Medical Summary', value: 'View & print PDF', icon: FileText, color: 'bg-emerald-50 text-emerald-800' },
    { href: '/profile', label: 'My Profile & Family', value: age !== null ? `Age ${age} · ${profile?.blood_group === 'unknown' ? 'Blood group unset' : profile?.blood_group}` : 'Manage', icon: UserCircle2, color: 'bg-amber-50 text-amber-800' },
    { href: '/recycle-bin', label: 'Recycle Bin', value: `${binCount ?? 0} trashed files`, icon: Trash2, color: 'bg-rose-50 text-rose-800' },
    { href: '/devices', label: 'Device Management', value: `${deviceCount ?? 0} / 2 active`, icon: Smartphone, color: 'bg-slate-100 text-slate-800' },
    { href: '/notifications', label: 'Notification Settings', value: 'Push & preferences', icon: Bell, color: 'bg-teal-50 text-teal-800' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Welcome, {profile?.full_name ?? 'Patient'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Patient ID: <span className="font-mono font-semibold">{profile?.patient_id}</span>
            {age !== null ? ` · Age ${age}` : ''}
          </p>
        </div>
        <Link
          href="/settings"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <Settings className="h-4 w-4" />
          Account settings
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {quickCards.map(({ href, label, value, icon: Icon, color }) => (
          <Link
            key={href}
            href={href}
            className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-teal-300 hover:shadow-xs"
          >
            <span className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${color}`}>
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-3 text-base font-semibold text-slate-900 group-hover:text-teal-800">
              {label}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{value}</p>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-1">
          <h2 className="text-base font-semibold text-slate-900">Account Storage</h2>
          <p className="mt-1 text-xs text-slate-500">
            Shared across your adult profile and any dependent child profiles.
          </p>
          <div className="mt-4">
            <StorageMeter
              usedBytes={account?.storage_used_bytes ?? 0}
              quotaBytes={account?.storage_quota_bytes ?? 52_428_800}
            />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-1">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Upcoming Appointments</h2>
            <Link href="/appointments" className="text-xs font-semibold text-teal-800 hover:underline">
              View all
            </Link>
          </div>
          {!recentAppts || recentAppts.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No upcoming appointments added yet.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {recentAppts.map((a) => (
                <li key={a.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-900">{a.hospital_name}</p>
                  <p className="text-xs text-slate-600">{a.reason}</p>
                  <p className="mt-1 text-xs font-medium text-teal-800">
                    {new Date(a.appointment_at).toLocaleString('en-IN', {
                      timeZone: userTimeZone,
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}{' '}
                    <span className="font-normal text-slate-500">({userTimeZone})</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-1">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Active Medicines</h2>
            <Link href="/medicines" className="text-xs font-semibold text-teal-800 hover:underline">
              Manage
            </Link>
          </div>
          {!activeMeds || activeMeds.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No active medicine reminders yet.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {activeMeds.map((m) => (
                <li key={m.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-900">{m.name}</p>
                  <p className="text-xs text-slate-600">
                    {m.dosage} · {(m.times_of_day as string[]).join(', ')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
