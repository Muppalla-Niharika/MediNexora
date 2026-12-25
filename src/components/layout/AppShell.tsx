'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  CalendarClock,
  FileText,
  FolderHeart,
  LayoutDashboard,
  LogOut,
  Menu,
  Pill,
  Settings,
  Smartphone,
  Trash2,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { BrandLogo, ServiceWorkerRegistrar } from '@/components/ui/primitives';
import { switchActiveProfileAction } from '@/lib/actions/profiles';

export interface ShellProfile {
  id: string;
  patient_id: string;
  profile_type: 'self' | 'dependent';
  full_name: string;
  accent_color: string;
}

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/folders', label: 'Medical Folders', icon: FolderHeart },
  { href: '/appointments', label: 'Appointments', icon: CalendarClock },
  { href: '/medicines', label: 'Medicine Reminders', icon: Pill },
  { href: '/summary', label: 'Medical Summary', icon: FileText },
  { href: '/profile', label: 'My Profile & Family', icon: UserCircle2 },
  { href: '/recycle-bin', label: 'Recycle Bin', icon: Trash2 },
  { href: '/devices', label: 'Devices', icon: Smartphone },
  { href: '/notifications', label: 'Notifications', icon: Bell },
  { href: '/settings', label: 'Settings', icon: Settings },
];

const ACCENT_BANNER: Record<string, string> = {
  teal: 'bg-teal-50 border-teal-200 text-teal-950',
  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-950',
  amber: 'bg-amber-50 border-amber-200 text-amber-950',
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-950',
  rose: 'bg-rose-50 border-rose-200 text-rose-950',
  slate: 'bg-slate-100 border-slate-300 text-slate-900',
};

export function AppShell({
  children,
  profiles,
  activeProfile,
  unreadCount,
}: {
  children: React.ReactNode;
  profiles: ShellProfile[];
  activeProfile: ShellProfile | null;
  unreadCount: number;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [switching, setSwitching] = useState(false);

  async function handleSwitchProfile(profileId: string) {
    if (!profileId || profileId === activeProfile?.id) return;
    setSwitching(true);
    await switchActiveProfileAction(profileId);
    setSwitching(false);
    router.refresh();
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  const bannerClass =
    activeProfile?.profile_type === 'dependent'
      ? ACCENT_BANNER[activeProfile.accent_color] ?? ACCENT_BANNER.indigo
      : ACCENT_BANNER.teal;

  return (
    <div className="min-h-screen bg-slate-50">
      <ServiceWorkerRegistrar />

      {/* Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center border-b border-slate-100 px-5">
          <BrandLogo href="/dashboard" />
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  {label}
                </span>
                {href === '/notifications' && unreadCount > 0 && (
                  <span className="rounded-full bg-teal-700 px-2 py-0.5 text-xs font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-red-50 hover:text-red-700"
          >
            <LogOut className="h-5 w-5" aria-hidden="true" />
            Log out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMenuOpen(false)} />
          <div className="relative flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-100 px-5">
              <BrandLogo href="/dashboard" />
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
              {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={() => setMenuOpen(false)}
                    className={`flex items-center justify-between rounded-xl px-3.5 py-3 text-base font-medium ${
                      active ? 'bg-teal-50 text-teal-800' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      {label}
                    </span>
                    {href === '/notifications' && unreadCount > 0 && (
                      <span className="rounded-full bg-teal-700 px-2 py-0.5 text-xs font-semibold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-slate-100 p-3">
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-base font-medium text-red-700 hover:bg-red-50"
              >
                <LogOut className="h-5 w-5" />
                Log out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-64">
        {/* Top Header */}
        <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs lg:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="rounded-lg p-2 text-slate-700 hover:bg-slate-100"
              aria-label="Open navigation menu"
            >
              <Menu className="h-6 w-6" />
            </button>
            <BrandLogo href="/dashboard" />
          </div>

          <div className="hidden text-sm text-slate-500 lg:block">
            Personal &amp; Family Medical Record Locker
          </div>

          <div className="flex items-center gap-3">
            {profiles.length > 0 && (
              <div className="flex items-center gap-2">
                <Users className="hidden h-4 w-4 text-slate-500 sm:block" aria-hidden="true" />
                <label htmlFor="active-profile-switcher" className="sr-only">
                  Switch active patient profile
                </label>
                <select
                  id="active-profile-switcher"
                  value={activeProfile?.id ?? ''}
                  disabled={switching}
                  onChange={(e) => handleSwitchProfile(e.target.value)}
                  className="max-w-[180px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 sm:max-w-xs"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.profile_type === 'dependent' ? 'Child' : 'Me'})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </header>

        {/* Unmistakable Active Profile Banner — prevents mixing parent & child records */}
        {activeProfile && (
          <div
            className={`no-print flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm lg:px-8 ${bannerClass}`}
            role="status"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-white/80 px-2 py-0.5 text-xs font-bold uppercase tracking-wide">
                {activeProfile.profile_type === 'dependent' ? 'Child Profile' : 'My Profile'}
              </span>
              <span className="font-semibold">Viewing: {activeProfile.full_name}</span>
              <span className="font-mono text-xs opacity-80">ID: {activeProfile.patient_id}</span>
            </div>
            <Link href="/profile" className="text-xs font-semibold underline underline-offset-2">
              Manage profiles
            </Link>
          </div>
        )}

        <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 lg:px-8 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Quick Nav */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-slate-200 bg-white py-2 lg:hidden"
        aria-label="Quick mobile navigation"
      >
        {[
          { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
          { href: '/folders', label: 'Folders', icon: FolderHeart },
          { href: '/medicines', label: 'Meds', icon: Pill },
          { href: '/appointments', label: 'Visits', icon: CalendarClock },
          { href: '/profile', label: 'Profile', icon: UserCircle2 },
        ].map(({ href, label, icon: Icon }) => {
          const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
          return (
            <Link
              key={href}
              href={href}
              className={`flex flex-col items-center gap-0.5 rounded-lg px-3 py-1 text-xs font-medium ${
                active ? 'text-teal-700' : 'text-slate-600'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
