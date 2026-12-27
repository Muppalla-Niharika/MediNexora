import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';
import { EmergencyDirectoryClient } from '@/components/features/EmergencyDirectoryClient';

export const metadata = {
  title: 'Emergency Helpline Directory',
  description:
    'Quick access to verified country-specific emergency numbers without signing in.',
};

export default function EmergencyPage() {
  return (
    <div className="min-h-screen bg-[#f8f6f2] text-[#102a43]">
      <header className="sticky top-0 z-20 border-b border-[#e4dfd5] bg-[#faf8f4]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <BrandLogo href="/" showTagline />
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="hidden text-xs font-semibold text-[#486581] hover:text-[#102a43] hover:underline sm:inline"
            >
              Dashboard
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2 text-xs font-semibold text-[#102a43] hover:bg-[#f1ede6]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Home
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <EmergencyDirectoryClient />
      </main>
    </div>
  );
}
