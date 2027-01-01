import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Inter, Lora } from 'next/font/google';
import { getServerI18n } from '@/lib/i18n/server';
import { getPhrases } from '@/lib/i18n/phrases';
import { I18nProvider } from '@/components/i18n/I18nProvider';
import { ActivityIndicator } from '@/components/layout/ActivityIndicator';
import './globals.css';

// N1 / F13 fix: Next.js 15 only injects per-request CSP nonces into its generated
// hydration <script> tags when routes are dynamically rendered with request headers.
export const dynamic = 'force-dynamic';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

const lora = Lora({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
  variable: '--font-lora',
});

export const metadata: Metadata = {
  title: {
    default: 'MediNexora: Personal Medical Record Locker',
    template: '%s | MediNexora',
  },
  description:
    'A private place to organize prescriptions, reports, allergies, appointments, and family health profiles.',
  manifest: '/manifest.json',
  applicationName: 'MediNexora',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'MediNexora',
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f766e',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Touch request nonce header so Next.js attaches nonce="<value>" to framework scripts
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const { locale, meta } = await getServerI18n();

  return (
    <html
      lang={meta.code}
      dir={meta.dir}
      data-locale={meta.code}
      data-script={meta.script}
      className={`${inter.variable} ${lora.variable}`}
      data-csp-nonce={nonce ? 'active' : 'none'}
    >
      <body className="min-h-screen font-sans antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-teal-700 focus:px-4 focus:py-2 focus:text-white"
        >
          Skip to main content
        </a>
        <I18nProvider initialLocale={locale} phrases={getPhrases(locale)}>
          <ActivityIndicator />
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
