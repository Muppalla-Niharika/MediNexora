'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  PhoneCall,
  ShieldAlert,
  UserCircle2,
} from 'lucide-react';
import {
  detectDefaultCountryCode,
  EMERGENCY_DIRECTORIES,
} from '@/lib/domain/emergency-numbers';

const CATEGORY_LABEL: Record<string, { label: string; style: string }> = {
  universal: {
    label: 'Primary Emergency',
    style: 'bg-[#b42318] text-white border-[#b42318]',
  },
  medical: {
    label: 'Medical',
    style: 'bg-[#eefaf7] text-teal-900 border-teal-200',
  },
  safety: {
    label: 'Safety',
    style: 'bg-[#e6eef5] text-[#102a43] border-[#c6d6e6]',
  },
  support: {
    label: 'Helpline',
    style: 'bg-[#f1ede6] text-[#334e68] border-[#e4dfd5]',
  },
};

export function EmergencyDirectoryClient({
  signedIn = false,
  profileName = null,
  savedContacts = [],
}: {
  signedIn?: boolean;
  profileName?: string | null;
  savedContacts?: Array<{ id: string; full_name: string; relationship: string; phone: string }>;
}) {
  const [countryCode, setCountryCode] = useState('IN');
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    setCountryCode(detectDefaultCountryCode());
    const syncOnline = () => setIsOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, []);

  const selected =
    EMERGENCY_DIRECTORIES.find((c) => c.code === countryCode) ?? EMERGENCY_DIRECTORIES[0];

  if (!selected) return null;

  return (
    <div className="space-y-6">
      {/* Immediate Call Alert */}
      {isOffline && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3 text-xs font-semibold text-amber-950">
          You appear to be offline. Cached national emergency numbers remain available below — dial
          directly using your phone app. Private records are never cached offline for security.
        </div>
      )}

      {signedIn && savedContacts.length > 0 && (
        <section className="rounded-2xl border border-teal-200 bg-[#eefaf7] p-5">
          <h2 className="text-sm font-bold text-teal-950">
            Saved Emergency Contacts {profileName ? `— ${profileName}` : ''}
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {savedContacts.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-teal-200 bg-white px-4 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-[#102a43]">{c.full_name}</p>
                  <p className="text-xs text-[#486581]">{c.relationship}</p>
                </div>
                <a
                  href={`tel:${c.phone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#102a43] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1d3e5e]"
                >
                  <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                  {c.phone}
                </a>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="rounded-2xl border border-red-300 bg-[#fef3f2] p-6 shadow-xs sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#b42318] px-3 py-0.5 text-xs font-semibold text-white">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Immediate Emergency Access
            </span>
            <h1 className="text-2xl font-bold tracking-tight text-[#7a271a] sm:text-3xl">
              Emergency Helpline Directory
            </h1>
            <p className="text-sm leading-relaxed text-[#912018]">
              Available instantly without logging in or waiting for any assistant. If someone is in
              immediate danger, call your local emergency number right away using your phone dialer.
            </p>
          </div>

          <div className="min-w-[220px] rounded-2xl border border-red-200 bg-white p-3.5">
            <label
              htmlFor="emergency-country"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#102a43]"
            >
              <Globe className="h-3.5 w-3.5 text-teal-800" aria-hidden="true" />
              Country / Region
            </label>
            <select
              id="emergency-country"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-[#d9d2c5] bg-[#faf8f4] px-3 py-2 text-sm font-medium text-[#102a43]"
            >
              {EMERGENCY_DIRECTORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Helplines Grid */}
      <section className="space-y-3" aria-label={`Emergency numbers for ${selected.name}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[#102a43]">
            Verified Numbers — {selected.name}
          </h2>
          <a
            href={selected.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
          >
            Source: {selected.sourceLabel}
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>

        <p className="rounded-xl border border-[#e4dfd5] bg-white px-4 py-3 text-sm text-[#486581]">
          {selected.defaultNote}
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          {selected.helplines.map((h) => {
            const cat = CATEGORY_LABEL[h.category] ?? CATEGORY_LABEL.support;
            return (
              <div
                key={`${selected.code}-${h.number}-${h.label}`}
                className="flex flex-col justify-between gap-4 rounded-2xl border border-[#e4dfd5] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,67,0.04)]"
              >
                <div className="space-y-2">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cat?.style ?? ''}`}
                  >
                    {cat?.label ?? 'Helpline'}
                  </span>
                  <h3 className="text-base font-semibold text-[#102a43]">{h.label}</h3>
                  <p className="text-xs leading-relaxed text-[#486581]">{h.purpose}</p>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-[#f1ede6] pt-3">
                  <span className="font-mono text-2xl font-bold tracking-tight text-[#102a43]">
                    {h.number}
                  </span>
                  <a
                    href={`tel:${h.number}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#b42318] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#912018]"
                  >
                    <PhoneCall className="h-4 w-4" aria-hidden="true" />
                    Call now
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Practical Emergency Readiness Checklist */}
      <section className="grid gap-5 md:grid-cols-2">
        <div className="rounded-2xl border border-[#e4dfd5] bg-white p-6">
          <h2 className="text-base font-semibold text-[#102a43]">While Calling Emergency Help</h2>
          <ul className="mt-3 space-y-2.5 text-sm text-[#486581]">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              State your exact address or nearest landmark first.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              Describe what happened clearly and follow dispatcher instructions.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              Keep known allergies, blood group, and current medicines ready if available.
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              Stay on the line until the operator tells you it is safe to disconnect.
            </li>
          </ul>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-[#e4dfd5] bg-[#f1ede6]/70 p-6">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#102a43]">
              <UserCircle2 className="h-5 w-5 text-teal-800" aria-hidden="true" />
              Your Personal Emergency Details
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#486581]">
              If you have a Medinexora account, your saved blood group, allergies, active
              medicines, and emergency contact are available inside your Profile and Medical
              Summary.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2.5">
            {signedIn && (
              <Link
                href="/emergency-card"
                className="rounded-xl bg-[#b42318] px-4 py-2 text-sm font-semibold text-white hover:bg-[#912018]"
              >
                Emergency Card &amp; QR
              </Link>
            )}
            <Link
              href="/summary"
              className="rounded-xl bg-[#102a43] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1d3e5e]"
            >
              Open Medical Summary
            </Link>
            <Link
              href="/profile"
              className="rounded-xl border border-[#d9d2c5] bg-white px-4 py-2 text-sm font-semibold text-[#102a43] hover:bg-[#faf8f4]"
            >
              Open Profile
            </Link>
          </div>
        </div>
      </section>

      {/* Honest Scope & Safety Notice */}
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-xs leading-relaxed text-amber-950">
        <p className="flex items-center gap-1.5 font-semibold">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          Important information &amp; current availability
        </p>
        <p className="mt-1.5">
          Regional numbers and state services can change; verify local numbers with official
          government directories. Medinexora does not dispatch ambulances or provide medical
          diagnosis. This public helpline page is cached for offline use by your browser’s service
          worker once visited; private account data is never cached offline.
        </p>
      </div>
    </div>
  );
}
