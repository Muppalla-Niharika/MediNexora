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
  MessageSquare,
  PhoneCall,
  Pill,
  QrCode,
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

const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/assistant', label: 'Assistant', icon: MessageSquare },
      { href: '/summary', label: 'Medical Summary', icon: FileText },
      { href: '/emergency-card', label: 'Emergency Card & QR', icon: QrCode },
      { href: '/emergency', label: 'Emergency Numbers', icon: PhoneCall },
    ],
  },
  {
    label: 'Health Records',
    items: [
      { href: '/folders', label: 'Medical Folders', icon: FolderHeart },
      { href: '/medicines', label: 'Medicine Reminders', icon: Pill },
      { href: '/appointments', label: 'Appointments', icon: CalendarClock },
      { href: '/recycle-bin', label: 'Recycle Bin', icon: Trash2 },
    ],
  },
  {
    label: 'Account & Safety',
    items: [
      { href: '/profile', label: 'Profile & Family', icon: UserCircle2 },
      { href: '/notifications', label: 'Notifications', icon: Bell },
      { href: '/devices', label: 'Devices', icon: Smartphone },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const ACCENT_BANNER: Record<string, string> = {
  teal: 'bg-[#eefaf7] border-teal-200 text-teal-950',
  indigo: 'bg-indigo-50 border-indigo-200 text-indigo-950',
  amber: 'bg-amber-50 border-amber-200 text-amber-950',
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-950',
  rose: 'bg-rose-50 border-rose-200 text-rose-950',
  slate: 'bg-[#f1ede6] border-[#d9d2c5] text-[#102a43]',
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

  function renderNavLinks(onItemClick?: () => void) {
    return NAV_GROUPS.map((group) => (
      <div key={group.label} className="space-y-1">
        <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {group.label}
        </p>
        {group.items.map(({ href, label, icon: Icon }) => {
          const active =
            pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
          const isEmergency = href === '/emergency';
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              onClick={onItemClick}
              className={`flex min-h-[42px] items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                active
                  ? 'bg-teal-500/20 text-white ring-1 ring-teal-400/35'
                  : isEmergency
                    ? 'text-red-200 hover:bg-red-500/20 hover:text-white'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-4.5 w-4.5 shrink-0 ${
                    active ? 'text-teal-300' : isEmergency ? 'text-red-300' : 'text-slate-300'
                  }`}
                  aria-hidden="true"
                />
                {label}
              </span>
              {href === '/notifications' && unreadCount > 0 && (
                <span className="rounded-full bg-teal-400 px-2 py-0.5 text-[11px] font-bold text-[#0b1f33]">
                  {unreadCount}
                </span>
              )}
            </Link>
          );
        })}
      </div>
    ));
  }

  return (
    <div className="min-h-screen bg-[#f8f6f2]">
      <ServiceWorkerRegistrar />

      {/* Desktop Deep Navy Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-68 flex-col bg-[#0b1f33] text-white lg:flex">
        <div className="flex h-16 items-center border-b border-white/10 px-5">
          <BrandLogo href="/dashboard" inverted />
        </div>
        <nav
          className="flex-1 space-y-3 overflow-y-auto px-3 py-4"
          aria-label="Primary navigation"
        >
          {renderNavLinks()}
        </nav>
        <div className="border-t border-white/10 p-3">
          <p className="px-3.5 pb-2 text-[11px] text-slate-400">
            Never lose a report, never miss a dose.
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-red-500/20 hover:text-red-100"
          >
            <LogOut className="h-4.5 w-4.5" aria-hidden="true" />
            Log out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#0b1f33]/60" onClick={() => setMenuOpen(false)} />
          <div className="relative flex h-full w-76 max-w-[85vw] flex-col bg-[#0b1f33] text-white shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
              <BrandLogo href="/dashboard" inverted />
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="rounded-lg p-2 text-slate-300 hover:bg-white/10"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-3 overflow-y-auto px-3 py-4">
              {renderNavLinks(() => setMenuOpen(false))}
            </nav>
            <div className="border-t border-white/10 p-3">
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-base font-medium text-red-200 hover:bg-red-500/20"
              >
                <LogOut className="h-5 w-5" aria-hidden="true" />
                Log out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-screen flex-col lg:pl-68">
        {/* Top Header */}
        <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between border-b border-[#e4dfd5] bg-[#faf8f4]/95 px-4 backdrop-blur-xs lg:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="rounded-lg p-2 text-[#102a43] hover:bg-[#f1ede6]"
              aria-label="Open navigation menu"
            >
              <Menu className="h-6 w-6" />
            </button>
            <BrandLogo href="/dashboard" compact />
          </div>

          <div className="hidden text-xs font-medium tracking-wide text-[#486581] lg:block">
            Personal &amp; Family Healthcare Locker
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/emergency"
              className="hidden items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3 py-1.5 text-xs font-semibold text-[#b42318] transition hover:bg-red-100 sm:inline-flex"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              Emergency
            </Link>
            {profiles.length > 0 && (
              <div className="flex items-center gap-2">
                <Users className="hidden h-4 w-4 text-[#486581] sm:block" aria-hidden="true" />
                <label htmlFor="active-profile-switcher" className="sr-only">
                  Switch active patient profile
                </label>
                <select
                  id="active-profile-switcher"
                  value={activeProfile?.id ?? ''}
                  disabled={switching}
                  onChange={(e) => handleSwitchProfile(e.target.value)}
                  className="max-w-[185px] rounded-xl border border-[#d9d2c5] bg-white px-3 py-1.5 text-sm font-medium text-[#102a43] sm:max-w-xs"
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
              <span className="rounded-md bg-white/85 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide shadow-2xs">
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

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 pb-24 lg:px-8 lg:pb-10"
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Quick Nav */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-[#e4dfd5] bg-white/95 px-1 py-1.5 backdrop-blur-xs lg:hidden"
        aria-label="Quick mobile navigation"
      >
        {[
          { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
          { href: '/folders', label: 'Folders', icon: FolderHeart },
          { href: '/medicines', label: 'Meds', icon: Pill },
          { href: '/appointments', label: 'Visits', icon: CalendarClock },
          { href: '/emergency', label: 'Help', icon: PhoneCall },
        ].map(({ href, label, icon: Icon }) => {
          const active =
            pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
          const isEmergency = href === '/emergency';
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[48px] min-w-[56px] flex-col items-center justify-center gap-0.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition ${
                active
                  ? 'bg-[#eefaf7] text-teal-900'
                  : isEmergency
                    ? 'text-[#b42318]'
                    : 'text-[#486581]'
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
