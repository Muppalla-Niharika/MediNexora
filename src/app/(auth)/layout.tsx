import Link from 'next/link';
import { BrandLogo } from '@/components/ui/primitives';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <BrandLogo href="/" />
          <Link href="/legal/privacy" className="text-xs font-medium text-slate-600 hover:text-teal-800 hover:underline">
            Privacy Notice
          </Link>
        </div>
      </header>
      <main id="main-content" className="flex flex-1 items-center justify-center px-4 py-10">
        {children}
      </main>
    </div>
  );
}
