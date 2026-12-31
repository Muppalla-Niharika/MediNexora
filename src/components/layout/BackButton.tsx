'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

/** Pages visited since the site was opened in this tab, oldest first. */
const visited: string[] = [];

/** Pages where going back makes no sense, or must not skip a sign-in step. */
const NO_BACK = ['/dashboard', '/onboarding', '/device-limit', '/reset-password'];
const SIGN_IN_PAGES = ['/login', '/signup', '/forgot-password', '/reset-password', '/onboarding', '/device-limit'];

function parentOf(pathname: string): string {
  if (SIGN_IN_PAGES.includes(pathname)) return pathname === '/forgot-password' ? '/login' : '/';
  return pathname.startsWith('/folders/') ? '/folders' : '/dashboard';
}

export function BackButton() {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useI18n();

  useEffect(() => {
    if (visited[visited.length - 1] === pathname) return;
    if (visited[visited.length - 2] === pathname) visited.pop();
    else visited.push(pathname);
  }, [pathname]);

  if (NO_BACK.includes(pathname)) return null;

  function goBack() {
    const previous = visited[visited.length - 2];
    const crossesSignIn = previous && SIGN_IN_PAGES.includes(previous) !== SIGN_IN_PAGES.includes(pathname);
    if (previous && !crossesSignIn) router.back();
    else router.push(parentOf(pathname));
  }

  return (
    <button
      type="button"
      onClick={goBack}
      className="no-print mb-4 inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white px-4 text-sm font-semibold text-[#102a43] hover:bg-[#faf8f4]"
    >
      <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
      {t('common.back')}
    </button>
  );
}
