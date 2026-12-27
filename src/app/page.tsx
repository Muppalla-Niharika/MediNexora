import Link from 'next/link';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  FileText,
  FolderHeart,
  Lock,
  PhoneCall,
  Pill,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
} from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';

export default function HomePage() {
  const coreCapabilities = [
    {
      icon: FolderHeart,
      title: 'Organized by Health Issue',
      desc: 'Group prescriptions, lab reports, scans, and notes cleanly under health conditions and hospital visits.',
    },
    {
      icon: Users,
      title: 'Family & Child Profiles',
      desc: 'Keep your own medical record separate from guardian-managed minor profiles (ages 0–17) with distinct Patient IDs.',
    },
    {
      icon: Pill,
      title: 'Medicine & Visit Reminders',
      desc: 'Weekly schedules, taken/skipped tracking, and hospital appointments separated cleanly from optional wellness nudges.',
    },
    {
      icon: Share2,
      title: 'Private Temporary Sharing',
      desc: 'Share selected records using revocable links with expiry timers, view caps, optional PINs, and short-lived URLs.',
    },
    {
      icon: Trash2,
      title: '30-Day Recycle Bin',
      desc: 'Deleted files and folders stay recoverable for 30 days before permanent removal from private storage.',
    },
    {
      icon: Smartphone,
      title: 'Two-Device Access Control',
      desc: 'Stay signed in on any two active devices at once and disconnect an old phone or laptop immediately.',
    },
  ];

  const sampleFolders = [
    { name: 'Migraine Care', meta: '2 hospital visits · Prescriptions & MRI', tag: 'Condition' },
    { name: 'Dental Treatment', meta: '1 visit · X-ray & follow-up notes', tag: 'Condition' },
    { name: 'Annual Health Check', meta: 'Blood panel & vitals PDF', tag: 'Routine' },
  ];

  return (
    <div className="min-h-screen overflow-x-clip bg-[#f8f6f2] text-[#102a43]">
      <header className="sticky top-0 z-20 border-b border-[#e4dfd5] bg-[#faf8f4]/95 backdrop-blur-xs">
        <div className="flex h-20 w-full items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-10">
          <BrandLogo href="/" size="lg" />
          <nav
            className="flex shrink-0 items-center gap-1.5 sm:gap-3"
            aria-label="Primary navigation"
          >
            <Link
              href="/emergency"
              className="hidden items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3.5 py-2 text-xs font-semibold whitespace-nowrap text-[#b42318] transition hover:bg-red-100 md:inline-flex"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              Emergency Numbers
            </Link>
            <Link
              href="/login"
              className="rounded-xl px-2 py-2 text-xs font-semibold whitespace-nowrap text-[#102a43] transition hover:bg-[#f1ede6] sm:px-3.5 sm:text-sm"
            >
              Log in
            </Link>
            <Link
              href="/signup"
              className="rounded-xl bg-[#102a43] px-2.5 py-2 text-xs font-semibold whitespace-nowrap text-white shadow-xs transition hover:bg-[#1d3e5e] sm:px-4 sm:text-sm"
            >
              Create account
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content">
        {/* Hero */}
        <section className="mnx-hero-grid border-b border-[#e4dfd5]">
          <div className="mx-auto grid max-w-[1400px] items-center gap-8 px-5 pt-8 pb-10 sm:px-8 sm:pt-10 sm:pb-12 lg:grid-cols-12 lg:gap-10 lg:px-12 lg:pt-11 lg:pb-14 xl:gap-14">
            <div className="lg:col-span-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-teal-200/90 bg-[#eefaf7] px-3 py-1 text-xs font-semibold text-teal-900">
                <ShieldCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                Personal &amp; Family Healthcare Platform
              </span>
              <h1 className="mt-4 text-[2.25rem] font-bold leading-[1.12] tracking-tight text-[#102a43] sm:text-5xl xl:text-[3.25rem]">
                Never lose a report,
                <br />
                <span className="text-teal-800">never miss a dose.</span>
              </h1>
              <p className="mt-4 max-w-[33rem] font-serif text-[1.08rem] leading-[1.68] text-[#3b556e] sm:text-[1.15rem]">
                MediNexora brings your prescriptions, medical reports, allergies, appointments, and
                reminders into one calm, private place — designed for individuals and families, and
                simple enough for older adults to use with confidence.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 rounded-xl bg-[#102a43] px-5.5 py-3 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#1d3e5e]"
                >
                  Create your locker
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/login"
                  className="rounded-xl border border-[#d9d2c5] bg-white px-5.5 py-3 text-[15px] font-semibold text-[#102a43] transition hover:bg-[#f1ede6]"
                >
                  Sign in
                </Link>
                <Link
                  href="/emergency"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm font-semibold text-[#b42318] transition hover:bg-red-100 md:hidden"
                >
                  <PhoneCall className="h-4 w-4" aria-hidden="true" />
                  Emergency Numbers
                </Link>
              </div>

              <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-[#486581]">
                <li className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  Private storage with Row Level Security
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  Two-factor authentication &amp; recovery codes
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  No ads, tracking, or data resale
                </li>
              </ul>
            </div>

            {/* Realistic editorial doctor-patient consultation photograph */}
            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-2xl border border-[#dcd6ca] bg-[#e9e4db] shadow-[0_14px_38px_rgba(16,42,67,0.10)] ring-1 ring-white/60">
                {/* eslint-disable-next-line @next/next/no-img-element -- static local hero photograph avoids image optimizer quota */}
                <img
                  src="/images/hero-consultation.jpg"
                  alt="An adult physician in a white coat and navy shirt consulting calmly with an adult patient across a wooden desk in a sunlit modern consultation room."
                  width={1536}
                  height={1024}
                  className="aspect-[3/2] w-full object-cover object-[center_20%]"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Workspace Layout Preview (moved below hero) */}
        <section
          aria-labelledby="workspace-preview-heading"
          className="border-b border-[#e4dfd5] bg-white/70"
        >
          <div className="mx-auto grid max-w-[1400px] items-center gap-10 px-5 py-14 sm:px-8 sm:py-16 lg:grid-cols-12 lg:gap-14 lg:px-12 lg:py-18">
            <div className="lg:col-span-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
                Inside your private locker
              </p>
              <h2
                id="workspace-preview-heading"
                className="mt-2.5 text-3xl font-bold tracking-tight text-[#102a43] sm:text-4xl"
              >
                A calm workspace structured around real health issues
              </h2>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-[#486581]">
                Instead of scattering prescriptions and lab reports across phone galleries and email
                threads, every record sits inside a simple two-level folder structure designed for
                clarity during doctor visits.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-[#334e68]">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-teal-700" aria-hidden="true" />
                  <span>
                    <strong className="text-[#102a43]">Two clear folder levels:</strong> group every
                    prescription, scan, and note under Health Issue → Hospital Visit → Files.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-teal-700" aria-hidden="true" />
                  <span>
                    <strong className="text-[#102a43]">Timezone-aware reminders:</strong> track
                    doses accurately with snooze, refill alerts, and honest delivery statuses.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4.5 w-4.5 shrink-0 text-teal-700" aria-hidden="true" />
                  <span>
                    <strong className="text-[#102a43]">Ready when you need it:</strong> jump to
                    verified emergency helpline numbers directly from your workspace.
                  </span>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-6">
              <div className="mx-auto max-w-xl overflow-hidden rounded-3xl border border-[#d9d2c5] bg-white shadow-[0_18px_45px_rgba(16,42,67,0.09)] lg:mr-0">
                <div className="flex items-center justify-between bg-[#102a43] px-5 py-3.5 text-white">
                  <span className="text-xs font-semibold tracking-wide text-slate-200">
                    WORKSPACE LAYOUT PREVIEW
                  </span>
                  <span className="rounded-full bg-teal-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-teal-200">
                    Private Locker
                  </span>
                </div>
                <div className="space-y-3 p-5 sm:p-6">
                  <div className="flex items-center justify-between rounded-xl border border-[#e4dfd5] bg-[#f8f6f2] px-4 py-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#486581]">
                        Structure
                      </p>
                      <p className="text-sm font-semibold text-[#102a43]">
                        Health Issue → Hospital Visit → Files
                      </p>
                    </div>
                    <FolderHeart className="h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
                  </div>

                  {sampleFolders.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#e4dfd5] bg-white px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#eefaf7] text-teal-800">
                          <FileText className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-[#102a43]">{item.name}</p>
                          <p className="text-xs text-[#627d98]">{item.meta}</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-[#f1ede6] px-2.5 py-0.5 text-[11px] font-medium text-[#334e68]">
                        {item.tag}
                      </span>
                    </div>
                  ))}

                  <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                    <div className="rounded-xl border border-teal-200 bg-[#eefaf7] p-3">
                      <p className="text-[11px] font-semibold uppercase text-teal-900">Reminders</p>
                      <p className="mt-0.5 text-xs text-teal-950">Timezone-aware dose tracking</p>
                    </div>
                    <div className="rounded-xl border border-[#e4dfd5] bg-[#f8f6f2] p-3">
                      <p className="text-[11px] font-semibold uppercase text-[#486581]">Emergency</p>
                      <Link
                        href="/emergency"
                        className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-[#b42318] hover:underline"
                      >
                        Verified helpline numbers →
                      </Link>
                    </div>
                  </div>
                </div>
                <p className="border-t border-[#e4dfd5] bg-[#faf8f4] px-5 py-2.5 text-[11px] text-[#627d98]">
                  Illustrative folder examples only. Your account stores only what you enter.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities */}
        <section className="mx-auto max-w-[1400px] px-5 py-16 sm:px-8 sm:py-20 lg:px-12">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">
              Built for everyday patients
            </p>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-[#102a43]">
              Everything stays organized, private, and easy to read
            </h2>
            <p className="mt-2.5 text-base text-[#486581]">
              Designed for phones and computers alike, with clear labels and straightforward controls
              for every member of your household.
            </p>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {coreCapabilities.map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,67,0.04)]"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#eefaf7] text-teal-800 ring-1 ring-teal-200/70">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-4 text-lg font-semibold text-[#102a43]">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#486581]">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Trust & Principles */}
        <section className="border-t border-[#e4dfd5] bg-[#f1ede6]/60 py-16">
          <div className="mx-auto grid max-w-[1400px] gap-5 px-5 sm:px-8 md:grid-cols-3 lg:px-12">
            <div className="rounded-2xl border border-[#e4dfd5] bg-white p-6">
              <Lock className="h-5 w-5 text-[#102a43]" aria-hidden="true" />
              <h3 className="mt-3 text-base font-semibold text-[#102a43]">Private by Architecture</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#486581]">
                Documents stay in private storage with no public URLs, protected by database-level
                Row Level Security and encryption in transit and at rest.
              </p>
            </div>
            <div className="rounded-2xl border border-[#e4dfd5] bg-white p-6">
              <CalendarClock className="h-5 w-5 text-[#102a43]" aria-hidden="true" />
              <h3 className="mt-3 text-base font-semibold text-[#102a43]">Not a Diagnostic Tool</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#486581]">
                MediNexora never prescribes medicines, recommends dosages, or diagnoses allergies.
                Always verify clinical decisions with a qualified healthcare professional.
              </p>
            </div>
            <div className="rounded-2xl border border-[#e4dfd5] bg-white p-6">
              <Bell className="h-5 w-5 text-[#102a43]" aria-hidden="true" />
              <h3 className="mt-3 text-base font-semibold text-[#102a43]">Honest Reminder Delivery</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#486581]">
                Medicine and appointment alerts stay separate from optional lifestyle check-ins.
                Browser push supplements — and never replaces — your primary phone alarm.
              </p>
            </div>
          </div>
        </section>

        {/* Emergency Access Strip */}
        <section className="mx-auto max-w-[1400px] px-5 py-12 sm:px-8 lg:px-12">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-red-200 bg-[#fef3f2] px-6 py-5">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#b42318] text-white">
                <PhoneCall className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[#7a271a]">
                  Need immediate emergency numbers?
                </h2>
                <p className="mt-0.5 text-sm text-[#912018]">
                  Access verified country-specific emergency helplines without signing in or waiting
                  for any assistant.
                </p>
              </div>
            </div>
            <Link
              href="/emergency"
              className="rounded-xl bg-[#b42318] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#912018]"
            >
              Open Emergency Directory
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e4dfd5] bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-6 px-5 py-8 text-sm text-[#486581] sm:px-8 lg:px-12">
          <div className="flex flex-wrap items-center gap-4">
            <BrandLogo href="/" variant="full" />
            <span className="hidden text-[#bcccdc] sm:inline">·</span>
            <span className="text-xs font-medium">Never lose a report, never miss a dose.</span>
          </div>
          <div className="flex flex-wrap gap-6">
            <Link href="/emergency" className="font-medium text-[#b42318] hover:underline">
              Emergency Numbers
            </Link>
            <Link href="/legal/privacy" className="hover:text-[#102a43] hover:underline">
              Privacy &amp; Data Protection
            </Link>
            <Link href="/legal/terms" className="hover:text-[#102a43] hover:underline">
              Terms &amp; Medical Disclaimer
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
