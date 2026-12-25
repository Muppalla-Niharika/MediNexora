import Link from 'next/link';
import {
  Bell,
  CalendarClock,
  FolderHeart,
  Lock,
  Pill,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';

export default function HomePage() {
  const features = [
    {
      icon: FolderHeart,
      title: 'Organized by Health Issue',
      desc: 'Keep prescriptions, lab reports, scans, and notes sorted neatly under health conditions and hospital visits.',
    },
    {
      icon: Users,
      title: 'Parent & Child Profiles',
      desc: 'Adults manage their own records and separate profiles for minors (ages 0–17) with distinct Patient IDs.',
    },
    {
      icon: Pill,
      title: 'Medicine & Visit Reminders',
      desc: 'Track weekly medication schedules, taken or skipped doses, and upcoming hospital appointments in one place.',
    },
    {
      icon: Share2,
      title: 'Private Temporary Sharing',
      desc: 'Share selected records with optional PIN protection, expiry timers, view limits, and instant revocation.',
    },
    {
      icon: Trash2,
      title: '30-Day Recycle Bin',
      desc: 'Accidentally deleted files stay safely recoverable for 30 days before permanent removal.',
    },
    {
      icon: Smartphone,
      title: 'Strict Two-Device Access',
      desc: 'Keep your account connected to up to two active devices at a time and disconnect old devices instantly.',
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <BrandLogo href="/" />
          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Create account
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-2 rounded-full border border-teal-200 bg-teal-50 px-3.5 py-1 text-xs font-semibold text-teal-800">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Private Personal Medical Record Locker
            </span>
            <h1 className="mt-6 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
              Every prescription, report, and hospital visit — kept calmly in one place.
            </h1>
            <p className="mt-5 text-lg leading-relaxed text-slate-600">
              Medinexora helps individuals and families organize medical records by health issue,
              keep allergy and emergency details ready, track medicines and appointments, and share
              selected documents privately when visiting a doctor.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/signup"
                className="rounded-xl bg-teal-700 px-6 py-3 text-base font-semibold text-white shadow-xs hover:bg-teal-800"
              >
                Create your locker
              </Link>
              <Link
                href="/login"
                className="rounded-xl border border-slate-300 bg-white px-6 py-3 text-base font-semibold text-slate-800 hover:bg-slate-50"
              >
                Sign in
              </Link>
            </div>
          </div>
        </section>

        <section className="border-t border-slate-200 bg-white py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Built for clarity, privacy, and everyday use
            </h2>
            <p className="mt-2 max-w-2xl text-base text-slate-600">
              Designed to stay straightforward on both phones and computers, including for family
              members who prefer simple, readable screens.
            </p>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, desc }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-6"
                >
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-teal-100 text-teal-800">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="grid gap-6 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <Lock className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h3 className="mt-3 font-semibold text-slate-900">Private by Architecture</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                Documents are stored in private storage buckets without public URLs and protected by
                database-level Row Level Security. Data is encrypted in transit and at rest.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <CalendarClock className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h3 className="mt-3 font-semibold text-slate-900">Not a Diagnostic Tool</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                Medinexora never prescribes medicines, recommends dosages, or diagnoses allergies.
                Patient-entered records should be verified by a qualified healthcare professional.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <Bell className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h3 className="mt-3 font-semibold text-slate-900">Thoughtful Reminders</h3>
              <p className="mt-1.5 text-sm text-slate-600">
                Medicine and appointment reminders stay separate from optional lifestyle check-ins.
                Browser push reminders supplement — and do not replace — your phone alarm.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-slate-600 sm:px-6">
          <div className="flex items-center gap-3">
            <BrandLogo href="/" />
            <span className="text-slate-400">·</span>
            <span>medinexora.xyz</span>
          </div>
          <div className="flex flex-wrap gap-6">
            <Link href="/legal/privacy" className="hover:text-teal-800 hover:underline">
              Privacy &amp; Data Protection
            </Link>
            <Link href="/legal/terms" className="hover:text-teal-800 hover:underline">
              Terms &amp; Medical Disclaimer
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
