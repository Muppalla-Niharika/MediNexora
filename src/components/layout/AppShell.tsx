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
import { AlertPopup } from '@/components/layout/AlertPopup';
import { BackButton } from '@/components/layout/BackButton';
import { ReminderPrompt } from '@/components/layout/ReminderPrompt';
import { BrandLogo, ServiceWorkerRegistrar } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';
import { LanguageSwitcherCompact } from '@/components/i18n/LanguageSelector';
import type { TranslationKey } from '@/lib/i18n/messages';
import { switchActiveProfileAction } from '@/lib/actions/profiles';

export interface ShellProfile {
  id: string;
  patient_id: string;
  profile_type: 'self' | 'dependent';
  full_name: string;
  accent_color: string;
}

const NAV_GROUPS: Array<{
  labelKey: TranslationKey;
  items: Array<{ href: string; labelKey: TranslationKey; icon: typeof LayoutDashboard }>;
}> = [
  {
    labelKey: 'nav.overview',
    items: [
      { href: '/dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
      { href: '/assistant', labelKey: 'nav.assistant', icon: MessageSquare },
      { href: '/summary', labelKey: 'nav.summary', icon: FileText },
      { href: '/emergency-card', labelKey: 'nav.emergencyCard', icon: QrCode },
      { href: '/emergency', labelKey: 'nav.emergency', icon: PhoneCall },
    ],
  },
  {
    labelKey: 'nav.healthRecords',
    items: [
      { href: '/folders', labelKey: 'nav.folders', icon: FolderHeart },
      { href: '/medicines', labelKey: 'nav.medicines', icon: Pill },
      { href: '/appointments', labelKey: 'nav.appointments', icon: CalendarClock },
      { href: '/recycle-bin', labelKey: 'nav.recycleBin', icon: Trash2 },
    ],
  },
  {
    labelKey: 'nav.accountSafety',
    items: [
      { href: '/profile', labelKey: 'nav.profile', icon: UserCircle2 },
      { href: '/notifications', labelKey: 'nav.notifications', icon: Bell },
      { href: '/devices', labelKey: 'nav.devices', icon: Smartphone },
      { href: '/settings', labelKey: 'nav.settings', icon: Settings },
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
  remindersOn,
}: {
  children: React.ReactNode;
  profiles: ShellProfile[];
  activeProfile: ShellProfile | null;
  unreadCount: number;
  remindersOn: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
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
      <div key={group.labelKey} className="space-y-1">
        <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {t(group.labelKey)}
        </p>
        {group.items.map(({ href, labelKey, icon: Icon }) => {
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
                {t(labelKey)}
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
      <AlertPopup />

      {/* Desktop Deep Navy Sidebar (flips automatically in RTL) */}
      <aside className="mnx-sidebar no-print fixed inset-y-0 left-0 z-30 hidden w-68 flex-col bg-[#0b1f33] text-white lg:flex">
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
            {t('nav.tagline')}
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-red-500/20 hover:text-red-100"
          >
            <LogOut className="h-4.5 w-4.5" aria-hidden="true" />
            {t('nav.logout')}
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
                {t('nav.logout')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area (flips automatically in RTL) */}
      <div className="mnx-main-offset flex min-h-screen flex-col lg:pl-68">
        {/* Top Header */}
        <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between gap-2 border-b border-[#e4dfd5] bg-[#faf8f4]/95 px-4 backdrop-blur-xs lg:px-8">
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
            {t('nav.lockerSubtitle')}
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden sm:block">
              <LanguageSwitcherCompact />
            </div>
            <Link
              href="/emergency"
              className="hidden items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3 py-1.5 text-xs font-semibold text-[#b42318] transition hover:bg-red-100 md:inline-flex"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              {t('nav.emergencyShort')}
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
                  className="max-w-[160px] rounded-xl border border-[#d9d2c5] bg-white px-2.5 py-1.5 text-sm font-medium text-[#102a43] sm:max-w-[210px]"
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
                {activeProfile.profile_type === 'dependent' ? t('nav.childProfile') : t('nav.myProfile')}
              </span>
              <span className="font-semibold">{t('nav.viewing')}: {activeProfile.full_name}</span>
              <span className="font-mono text-xs opacity-80">ID: {activeProfile.patient_id}</span>
            </div>
            <Link href="/profile" className="text-xs font-semibold underline underline-offset-2">
              {t('nav.manageProfiles')}
            </Link>
          </div>
        )}

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 pb-24 lg:px-8 lg:pb-10"
        >
          <BackButton />
          <ReminderPrompt remindersOn={remindersOn} />
          {children}
        </main>
      </div>

      {/* Mobile Bottom Quick Nav */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-[#e4dfd5] bg-white/95 px-1 py-1.5 backdrop-blur-xs lg:hidden"
        aria-label="Quick mobile navigation"
      >
        {(
          [
            { href: '/dashboard', labelKey: 'nav.homeShort', icon: LayoutDashboard },
            { href: '/folders', labelKey: 'nav.folders', icon: FolderHeart },
            { href: '/medicines', labelKey: 'nav.medsShort', icon: Pill },
            { href: '/appointments', labelKey: 'nav.visitsShort', icon: CalendarClock },
            { href: '/emergency', labelKey: 'nav.helpShort', icon: PhoneCall },
          ] as Array<{ href: string; labelKey: TranslationKey; icon: typeof LayoutDashboard }>
        ).map(({ href, labelKey, icon: Icon }) => {
          const active =
            pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
          const isEmergency = href === '/emergency';
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[48px] min-w-[56px] max-w-[78px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-semibold transition ${
                active
                  ? 'bg-[#eefaf7] text-teal-900'
                  : isEmergency
                    ? 'text-[#b42318]'
                    : 'text-[#486581]'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate max-w-full">{t(labelKey)}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
