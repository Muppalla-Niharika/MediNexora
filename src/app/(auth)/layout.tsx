import Link from 'next/link';
import { PhoneCall } from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';
import { LanguageSwitcherCompact } from '@/components/i18n/LanguageSelector';
import { BackButton } from '@/components/layout/BackButton';
import { AuthArt, AuthArtSmall } from '@/components/layout/AuthArt';
import { getServerI18n } from '@/lib/i18n/server';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t } = await getServerI18n();
  return (
    <div className="mnx-hero-grid flex min-h-screen flex-col">
      <header className="border-b border-[#e4dfd5] bg-[#faf8f4]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-20 w-full items-center justify-between gap-3 px-4 sm:px-8 lg:px-10">
          <BrandLogo href="/" size="lg" />
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcherCompact />
            <Link
              href="/emergency"
              className="hidden items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3.5 py-2 text-xs font-semibold text-[#b42318] transition hover:bg-red-100 sm:inline-flex"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              {t('nav.emergencyShort')}
            </Link>
            <Link
              href="/legal/privacy"
              className="hidden text-xs font-medium text-[#486581] hover:text-[#102a43] hover:underline md:inline"
            >
              {t('nav.privacyNotice')}
            </Link>
          </div>
        </div>
      </header>
      <div className="px-4 pt-4 sm:px-8 lg:px-10">
        <BackButton />
      </div>
      <main id="main-content" className="flex flex-1 items-center justify-center px-4 py-6 lg:py-10">
        <div className="mx-auto w-full max-w-7xl lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-8">
          <AuthArt side="left" />
          <div className="flex flex-col items-center lg:min-w-[28rem]">
            <AuthArtSmall />
            {children}
          </div>
          <AuthArt side="right" />
        </div>
      </main>
    </div>
  );
}
