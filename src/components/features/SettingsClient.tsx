'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { regenerateRecoveryCodesAction } from '@/lib/actions/notifications';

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

export function SettingsClient({
  email,
  activeShares,
}: {
  email: string;
  activeShares: ShareRow[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // TOTP MFA state
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaQr, setMfaQr] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  // Permanent deletion
  const [delPassword, setDelPassword] = useState('');
  const [delConfirmText, setDelConfirmText] = useState('');
  const [delBusy, setDelBusy] = useState(false);

  async function enrollTotp() {
    setErr('');
    setMsg('');
    const supabase = createClient();
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Medinexora Authenticator',
    });
    if (error || !data) {
      setErr(error?.message || 'Could not start 2FA setup.');
      return;
    }
    setMfaFactorId(data.id);
    setMfaQr(data.totp.qr_code);
  }

  async function verifyTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaFactorId) return;
    setErr('');
    const supabase = createClient();
    const challenge = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
    if (challenge.error || !challenge.data) {
      setErr(challenge.error?.message || 'Could not verify code.');
      return;
    }
    const verify = await supabase.auth.mfa.verify({
      factorId: mfaFactorId,
      challengeId: challenge.data.id,
      code: mfaCode,
    });
    if (verify.error) {
      setErr('Incorrect 6-digit code. Please try again.');
      return;
    }
    setMsg('Two-factor authentication (TOTP) enabled.');
    setMfaQr(null);
    setMfaCode('');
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

      {/* Two-Factor Authentication */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-teal-700" />
          <h2 className="text-lg font-semibold text-slate-900">Two-Factor Authentication (TOTP)</h2>
        </div>
        <p className="text-sm text-slate-600">
          Protect your medical locker with an authenticator app (Google Authenticator, Authy, or 1Password).
        </p>
        {!mfaQr ? (
          <button type="button" onClick={enrollTotp} className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
            Set up authenticator app
          </button>
        ) : (
          <form onSubmit={verifyTotp} className="space-y-3 pt-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={mfaQr} alt="TOTP QR code" className="h-44 w-44 rounded-xl border border-slate-200 p-2" />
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
          Regenerating codes invalidates your previous set. Save them safely offline.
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
                    {s.fileCount} file(s) · {s.hasPin ? 'PIN protected' : 'No PIN'} · Views: {s.viewCount}/{s.maxViews} · Expires {new Date(s.expiresAt).toLocaleString('en-IN')}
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

      {/* Download Data */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Export Your Data</h2>
        <p className="text-sm text-slate-600">
          Download a JSON archive of your account profile, dependents, allergies, folders, reminders,
          and appointments. Binary documents can be downloaded from your Medical Folders.
        </p>
        <a
          href="/api/account/export"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          <Download className="h-4 w-4" /> Download data export (JSON)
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
