import Link from 'next/link';
import { PhoneCall } from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mnx-hero-grid flex min-h-screen flex-col">
      <header className="border-b border-[#e4dfd5] bg-[#faf8f4]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <BrandLogo href="/" showTagline />
          <div className="flex items-center gap-3">
            <Link
              href="/emergency"
              className="hidden items-center gap-1 rounded-lg border border-red-200 bg-[#fef3f2] px-2.5 py-1.5 text-xs font-semibold text-[#b42318] hover:bg-red-100 sm:inline-flex"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              Emergency
            </Link>
            <Link
              href="/legal/privacy"
              className="text-xs font-medium text-[#486581] hover:text-[#102a43] hover:underline"
            >
              Privacy Notice
            </Link>
          </div>
        </div>
      </header>
      <main id="main-content" className="flex flex-1 items-center justify-center px-4 py-10">
        {children}
      </main>
    </div>
  );
}
