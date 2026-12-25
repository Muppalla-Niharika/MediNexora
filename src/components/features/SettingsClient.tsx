'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Globe, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import {
  regenerateRecoveryCodesAction,
  updateAccountTimezoneAction,
} from '@/lib/actions/notifications';
import { COMMON_TIMEZONES } from '@/lib/domain/schedule';

interface ShareRow {
  id: string;
  label: string;
  fileCount: number;
  hasPin: boolean;
  viewCount: number;
  maxViews: number;
  expiresAt: string;
  revokedAt: string | null;
}

interface MfaFactor {
  id: string;
  friendlyName: string | null;
}

export function SettingsClient({
  email,
  initialTimezone,
  initialMfaFactors,
  activeShares,
}: {
  email: string;
  initialTimezone: string;
  initialMfaFactors: MfaFactor[];
  activeShares: ShareRow[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // G9: Timezone state + mismatch banner
  const [timezone, setTimezone] = useState(initialTimezone);
  const [deviceTz, setDeviceTz] = useState<string | null>(null);
  const [tzBusy, setTzBusy] = useState(false);

  useEffect(() => {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detected && detected !== initialTimezone) {
        setDeviceTz(detected);
      }
    } catch {
      // ignore
    }
  }, [initialTimezone]);

  // F4: Server-side TOTP MFA state
  const [mfaFactors, setMfaFactors] = useState<MfaFactor[]>(initialMfaFactors);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaQr, setMfaQr] = useState<string | null>(null);
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  // Permanent deletion
  const [delPassword, setDelPassword] = useState('');
  const [delConfirmText, setDelConfirmText] = useState('');
  const [delBusy, setDelBusy] = useState(false);

  async function saveTimezone(nextTz: string) {
    setTzBusy(true);
    setErr('');
    setMsg('');
    const res = await updateAccountTimezoneAction(nextTz);
    setTzBusy(false);
    if (res.error) {
      setErr(res.error);
      return;
    }
    setTimezone(nextTz);
    setDeviceTz(null);
    setMsg(`Time zone updated to ${nextTz}. Active medicine reminder times were recalculated.`);
    router.refresh();
  }

  async function enrollTotp() {
    setErr('');
    setMsg('');
    const res = await fetch('/api/auth/mfa/enroll', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Could not start 2FA setup.');
      return;
    }
    setMfaFactorId(data.factorId);
    setMfaQr(data.qrCode);
    setMfaSecret(data.secret);
  }

  async function verifyTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaFactorId) return;
    setErr('');
    const res = await fetch('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ factorId: mfaFactorId, code: mfaCode, mode: 'enroll' }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Incorrect 6-digit code. Please try again.');
      return;
    }
    setMsg('Two-factor authentication (TOTP) enabled on your account.');
    setMfaFactors((prev) => [...prev, { id: mfaFactorId, friendlyName: 'Medinexora Authenticator' }]);
    setMfaQr(null);
    setMfaSecret(null);
    setMfaCode('');
    router.refresh();
  }

  async function disableTotp(factorId: string) {
    setErr('');
    const res = await fetch('/api/auth/mfa/unenroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ factorId }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Could not disable 2FA.');
      return;
    }
    setMfaFactors((prev) => prev.filter((f) => f.id !== factorId));
    setMsg('Two-factor authentication removed.');
    router.refresh();
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setDelBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: delPassword, confirmText: delConfirmText }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || 'Could not delete account.');
        return;
      }
      router.push('/');
      router.refresh();
    } finally {
      setDelBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account Settings &amp; Security</h1>
        <p className="text-sm text-slate-600">Signed in as <strong>{email}</strong></p>
      </div>

      {msg && <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">{msg}</div>}
      {err && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{err}</div>}

      {/* G9: Time Zone Setting */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <Globe className="h-5 w-5 text-teal-700" />
          <h2 className="text-lg font-semibold text-slate-900">Time Zone</h2>
        </div>
        <p className="text-sm text-slate-600">
          Used for medicine reminders, appointments, quiet hours, and exact birthday age calculation.
        </p>

        {deviceTz && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-950">
            <span>
              Your device is currently in <strong>{deviceTz}</strong>, while your account uses{' '}
              <strong>{timezone}</strong>.
            </span>
            <button
              type="button"
              disabled={tzBusy}
              onClick={() => saveTimezone(deviceTz)}
              className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
            >
              Switch to {deviceTz}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
          >
            {!COMMON_TIMEZONES.includes(timezone as (typeof COMMON_TIMEZONES)[number]) && (
              <option value={timezone}>{timezone}</option>
            )}
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={tzBusy}
            onClick={() => saveTimezone(timezone)}
            className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            {tzBusy ? 'Updating...' : 'Save time zone'}
          </button>
        </div>
      </section>

      {/* F4: Two-Factor Authentication (Server-side via HttpOnly Cookies) */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-teal-700" />
          <h2 className="text-lg font-semibold text-slate-900">Two-Factor Authentication (TOTP)</h2>
        </div>
        <p className="text-sm text-slate-600">
          Protect your medical locker with an authenticator app (Google Authenticator, Authy, or 1Password).
        </p>

        {mfaFactors.length > 0 && (
          <div className="space-y-2">
            {mfaFactors.map((f) => (
              <div key={f.id} className="flex items-center justify-between rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm">
                <span className="font-medium text-teal-950">Enabled: {f.friendlyName || 'Authenticator App'}</span>
                <button
                  type="button"
                  onClick={() => disableTotp(f.id)}
                  className="rounded-lg border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-800"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {!mfaQr ? (
          <button type="button" onClick={enrollTotp} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
            {mfaFactors.length > 0 ? 'Add another authenticator app' : 'Set up authenticator app'}
          </button>
        ) : (
          <form onSubmit={verifyTotp} className="space-y-3 pt-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={mfaQr} alt="TOTP QR code" className="h-44 w-44 rounded-xl border border-slate-200 p-2" />
            {mfaSecret && (
              <p className="text-xs text-slate-600">
                Manual key: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">{mfaSecret}</code>
              </p>
            )}
            <div className="flex gap-2">
              <input
                required
                inputMode="numeric"
                placeholder="6-digit code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                className="rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
              <button type="submit" className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                Verify &amp; enable
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Recovery Codes */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-teal-700" />
          <h2 className="text-lg font-semibold text-slate-900">Recovery Codes</h2>
        </div>
        <p className="text-sm text-slate-600">
          One-time codes accepted during two-step login if you lose your authenticator app.
          Regenerating invalidates your previous set.
        </p>
        <button
          type="button"
          onClick={async () => {
            const res = await regenerateRecoveryCodesAction();
            if (res.recoveryCodes) setRecoveryCodes(res.recoveryCodes);
          }}
          className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          Generate new recovery codes
        </button>
        {recoveryCodes && (
          <div className="grid max-w-md grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm font-semibold">
            {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
        )}
      </section>

      {/* Active Sharing Links */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Temporary Sharing Links</h2>
        {activeShares.length === 0 ? (
          <p className="text-sm text-slate-500">No sharing links created yet.</p>
        ) : (
          <div className="space-y-2">
            {activeShares.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 text-sm">
                <div>
                  <p className="font-semibold text-slate-900">{s.label}</p>
                  <p className="text-xs text-slate-500">
                    {s.fileCount} file(s) · {s.hasPin ? 'PIN protected' : 'No PIN'} · Views: {s.viewCount}/{s.maxViews} · Expires {new Date(s.expiresAt).toLocaleString('en-IN', { timeZone: timezone })} ({timezone})
                  </p>
                </div>
                {s.revokedAt ? (
                  <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-700">Revoked</span>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/shares/${s.id}`, { method: 'DELETE' });
                      router.refresh();
                    }}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800"
                  >
                    Revoke now
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Complete Data Export */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Export Your Data</h2>
        <p className="text-sm text-slate-600">
          Downloads a complete JSON archive of your account, dependent profiles, allergies, folders,
          medicines, dose logs, appointments, share links, connected devices, notifications, audit
          logs, and temporary 5-minute download links for stored documents.
        </p>
        <a
          href="/api/account/export"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" /> Download complete export (JSON)
        </a>
      </section>

      {/* Permanent Account Deletion */}
      <section className="space-y-4 rounded-2xl border border-red-300 bg-red-50/70 p-6">
        <div className="flex items-center gap-2 text-red-800">
          <Trash2 className="h-5 w-5" />
          <h2 className="text-lg font-semibold">Permanent Account Deletion</h2>
        </div>
        <p className="text-sm leading-relaxed text-red-950">
          <strong>Warning:</strong> Permanently deleting your account removes your adult profile,
          any dependent child profiles, all uploaded medical documents from storage, reminders,
          appointments, sessions, and notification subscriptions. Deleted accounts cannot be
          restored. Operational encrypted backups (if any) rotate out automatically and deletion
          markers prevent resurrection.
        </p>
        <form onSubmit={handleDeleteAccount} className="grid max-w-md gap-3">
          <input
            type="password"
            required
            placeholder="Confirm your password"
            value={delPassword}
            onChange={(e) => setDelPassword(e.target.value)}
            className="rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm"
          />
          <input
            required
            placeholder="Type DELETE to confirm"
            value={delConfirmText}
            onChange={(e) => setDelConfirmText(e.target.value)}
            className="rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={delBusy}
            className="rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
          >
            {delBusy ? 'Deleting permanently...' : 'Permanently delete my account'}
          </button>
        </form>
      </section>
    </div>
  );
}
