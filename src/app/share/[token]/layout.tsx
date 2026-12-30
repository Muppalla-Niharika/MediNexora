import type { Metadata } from 'next';

// Private share links must never appear in search results.
export const metadata: Metadata = {
  title: 'Shared records',
  robots: { index: false, follow: false },
};

export default function ShareLayout({ children }: { children: React.ReactNode }) {
  return children;
}
