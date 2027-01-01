'use client';

import { useEffect, useState } from 'react';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { useRouter } from 'next/navigation';
import { Download, Globe, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import JSZip from 'jszip';
import {
  regenerateRecoveryCodesAction,
  updateAccountTimezoneAction,
} from '@/lib/actions/notifications';
import { COMMON_TIMEZONES } from '@/lib/domain/schedule';
import { allocateUniqueZipEntryName } from '@/lib/domain/reminder-policy';
import { PageHeader } from '@/components/ui/primitives';
import { LanguageSelectorCard } from '@/components/i18n/LanguageSelector';
import { useI18n } from '@/components/i18n/I18nProvider';

interface ShareAccessEvent {
  id: string;
  eventType: string;
  accessedAt: string;
  viewerHint: string | null;
}

interface ShareRow {
  id: string;
  label: string;
  fileCount: number;
  hasPin: boolean;
  viewCount: number;
  maxViews: number;
  expiresAt: string;
  revokedAt: string | null;
  lockedAt?: string | null;
  events?: ShareAccessEvent[];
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
  const { t } = useI18n();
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
  const [removingFactorId, setRemovingFactorId] = useState<string | null>(null);
  const [removeMfaPassword, setRemoveMfaPassword] = useState('');
  const [removeMfaCode, setRemoveMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [regenPassword, setRegenPassword] = useState('');
  const [regenMfaCode, setRegenMfaCode] = useState('');
  const [regenBusy, setRegenBusy] = useState(false);

  // Complete ZIP Export state with live progress
  const [exportBusy, setExportBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState('');
  const [exportWarning, setExportWarning] = useState('');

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

  async function disableTotp(e: React.FormEvent, factorId: string) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/auth/mfa/unenroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        factorId,
        currentPassword: removeMfaPassword,
        ...(removeMfaCode.trim() ? { code: removeMfaCode.trim() } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || 'Could not disable 2FA.');
      return;
    }
    setMfaFactors((prev) => prev.filter((f) => f.id !== factorId));
    setRemovingFactorId(null);
    setRemoveMfaPassword('');
    setRemoveMfaCode('');
    setMsg('Two-factor authentication removed.');
    router.refresh();
  }

  async function handleZipExport() {
    setExportBusy(true);
    setExportProgress('Fetching account records...');
    setErr('');
    setMsg('');
    setExportWarning('');
    try {
      const res = await fetch('/api/account/export', { cache: 'no-store' });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        setErr(d?.error || 'Could not generate account export.');
        return;
      }
      const data = await res.json();
      const zip = new JSZip();
      const usedNames = new Set<string>();
      const filesMeta: Array<{
        id: string;
        entryName: string | null;
        sizeBytes: number;
        sha256: string | null;
        status: 'included' | 'missing';
      }> = [];
      const missingFiles: string[] = [];

      const docs = Array.isArray(data.files) ? data.files : [];
      for (let i = 0; i < docs.length; i++) {
        const f = docs[i];
        setExportProgress(`Downloading document ${i + 1} of ${docs.length}...`);
        if (!f.temporary_download_url) {
          missingFiles.push(f.display_name || f.id);
          filesMeta.push({ id: f.id, entryName: null, sizeBytes: 0, sha256: null, status: 'missing' });
          continue;
        }
        try {
          const fileRes = await fetch(f.temporary_download_url);
          if (!fileRes.ok) throw new Error('download failed');
          const buf = await fileRes.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', buf);
          const sha256 = Array.from(new Uint8Array(digest))
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
          const entryName = allocateUniqueZipEntryName(f.display_name || `${f.id}`, usedNames);
          zip.file(`documents/${entryName}`, buf);
          filesMeta.push({
            id: f.id,
            entryName: `documents/${entryName}`,
            sizeBytes: buf.byteLength,
            sha256,
            status: 'included',
          });
        } catch {
          missingFiles.push(f.display_name || f.id);
          filesMeta.push({ id: f.id, entryName: null, sizeBytes: 0, sha256: null, status: 'missing' });
        }
      }

      const complete = missingFiles.length === 0 && data.integrity?.complete !== false;
      zip.file('data.json', JSON.stringify(data, null, 2));
      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            complete,
            counts: data.integrity?.counts ?? {},
            documentsIncluded: filesMeta.filter((x) => x.status === 'included').length,
            documentsMissing: missingFiles.length,
            missingFiles,
            files: filesMeta,
          },
          null,
          2,
        ),
      );

      setExportProgress('Packaging ZIP archive & SHA-256 manifest...');
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `medinexora-export-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      if (!complete) {
        setExportWarning(
          `Incomplete export: ${missingFiles.length} document(s) could not be downloaded (${missingFiles.slice(0, 5).join(', ')}). Check manifest.json inside the ZIP.`,
        );
      } else {
        setMsg(`Complete ZIP export downloaded (${filesMeta.length} document(s) verified with SHA-256 checksums).`);
      }
    } catch {
      setErr('Network error while building your ZIP export.');
    } finally {
      setExportBusy(false);
      setExportProgress('');
    }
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
      <PageHeader
        eyebrow={t('settings.eyebrow')}
        title={t('settings.title')}
        description={
          <>
            Signed in as <strong>{email}</strong>
          </>
        }
      />

      {msg && <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">{msg}</div>}
      {err && <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">{err}</div>}

      {/* Multilingual Language & Regional Format Selector */}
      <LanguageSelectorCard />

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
            aria-label="Time zone"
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
              <div key={f.id} className="space-y-2 rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-teal-950">Enabled: {f.friendlyName || 'Authenticator App'}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setRemovingFactorId((prev) => (prev === f.id ? null : f.id));
                      setRemoveMfaPassword('');
                      setRemoveMfaCode('');
                    }}
                    className="rounded-lg border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-800"
                  >
                    {removingFactorId === f.id ? 'Cancel' : 'Remove'}
                  </button>
                </div>
                {removingFactorId === f.id && (
                  <form onSubmit={(e) => disableTotp(e, f.id)} className="flex flex-wrap gap-2 pt-1">
                    <PasswordInput
                      required
                      placeholder="Current password"
                      value={removeMfaPassword}
                      onChange={(e) => setRemoveMfaPassword(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <input
                      required
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      placeholder="6-digit code"
                      value={removeMfaCode}
                      onChange={(e) => setRemoveMfaCode(e.target.value)}
                      className="w-32 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <button type="submit" className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white">
                      Confirm removal
                    </button>
                  </form>
                )}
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
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setRegenBusy(true);
            setErr('');
            setMsg('');
            const res = await regenerateRecoveryCodesAction({
              currentPassword: regenPassword,
              ...(regenMfaCode.trim() ? { mfaCode: regenMfaCode.trim() } : {}),
            });
            setRegenBusy(false);
            if (res.error) {
              setErr(res.error);
              return;
            }
            if (res.recoveryCodes) {
              setRecoveryCodes(res.recoveryCodes);
              setRegenPassword('');
              setRegenMfaCode('');
              setMsg('New recovery codes generated. Save them somewhere safe now — they are shown only once.');
            }
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <PasswordInput
            required
            placeholder="Current password"
            value={regenPassword}
            onChange={(e) => setRegenPassword(e.target.value)}
            className="rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
          />
          {mfaFactors.length > 0 && (
            <input
              required
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              placeholder="6-digit 2FA code"
              value={regenMfaCode}
              onChange={(e) => setRegenMfaCode(e.target.value)}
              className="w-36 rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          )}
          <button
            type="submit"
            disabled={regenBusy}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {regenBusy ? 'Generating...' : 'Generate new recovery codes'}
          </button>
        </form>
        {recoveryCodes && (
          <div className="grid max-w-md grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm font-semibold">
            {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
        )}
      </section>

      {/* Active Sharing Links & Access History */}
      <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-6">
        <h2 className="text-lg font-semibold text-[#102a43]">
          Temporary Sharing Links &amp; Access History
        </h2>
        <p className="text-xs text-[#486581]">
          Viewer browser/device hints are shown only when sent by the viewer’s browser. Raw IP
          addresses and public document URLs are never exposed.
        </p>
        {activeShares.length === 0 ? (
          <p className="text-sm text-[#486581]">No sharing links created yet.</p>
        ) : (
          <div className="space-y-3">
            {activeShares.map((s) => {
              const isExpired = new Date(s.expiresAt).getTime() <= Date.now();
              const statusLabel = s.revokedAt
                ? 'Revoked'
                : s.lockedAt
                  ? 'Locked (PIN)'
                  : isExpired
                    ? 'Expired'
                    : 'Active';
              const statusClass = s.revokedAt || s.lockedAt
                ? 'bg-red-100 text-red-800'
                : isExpired
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-[#eefaf7] text-teal-900';

              return (
                <div key={s.id} className="space-y-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-[#102a43]">{s.label}</p>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#486581]">
                        {s.fileCount} file(s) · {s.hasPin ? 'PIN protected' : 'No PIN'} · Views: {s.viewCount}/{s.maxViews} · Expires {new Date(s.expiresAt).toLocaleString('en-IN', { timeZone: timezone })} ({timezone})
                      </p>
                    </div>
                    {!s.revokedAt && !isExpired && (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/shares/${s.id}`, { method: 'DELETE' });
                          router.refresh();
                        }}
                        className="rounded-lg border border-red-200 bg-[#fef3f2] px-3 py-1.5 text-xs font-semibold text-[#b42318] hover:bg-red-100"
                      >
                        Revoke now
                      </button>
                    )}
                  </div>

                  {s.events && s.events.length > 0 && (
                    <div className="border-t border-[#e4dfd5] pt-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#486581]">
                        Access History ({s.events.length})
                      </p>
                      <ul className="mt-1.5 space-y-1 text-xs text-[#334e68]">
                        {s.events.slice(0, 8).map((ev) => (
                          <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              <strong className="uppercase text-[#102a43]">
                                {ev.eventType.replace('_', ' ')}
                              </strong>
                              {ev.viewerHint ? ` · ${ev.viewerHint}` : ' · Device info unavailable'}
                            </span>
                            <span className="text-[11px] text-[#486581]">
                              {new Date(ev.accessedAt).toLocaleString('en-IN', { timeZone: timezone })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Complete Data Export (Browser-built ZIP with actual documents + manifest) */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Export Your Data</h2>
        <p className="text-sm text-slate-600">
          Downloads a ZIP archive containing your complete JSON data (excluding secrets, token
          hashes, PIN hashes, and push keys), your actual uploaded documents, and a manifest with
          counts and SHA-256 checksums.
        </p>
        {exportWarning && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {exportWarning}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={exportBusy}
            onClick={handleZipExport}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {exportBusy ? (exportProgress || 'Building ZIP export...') : 'Download complete ZIP (data + documents)'}
          </button>
          <a
            href="/api/account/export"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" /> JSON metadata only
          </a>
        </div>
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
          <div>
            <label htmlFor="del-password" className="block text-xs font-semibold text-[#7a271a]">
              Confirm your password *
            </label>
            <PasswordInput
              id="del-password"
              required
              value={delPassword}
              onChange={(e) => setDelPassword(e.target.value)}
              wrapperClassName="mt-1"
              className="min-h-[44px] w-full rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm text-[#102a43]"
            />
          </div>
          <div>
            <label htmlFor="del-confirm" className="block text-xs font-semibold text-[#7a271a]">
              Type DELETE to confirm *
            </label>
            <input
              id="del-confirm"
              required
              placeholder="DELETE"
              value={delConfirmText}
              onChange={(e) => setDelConfirmText(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm text-[#102a43]"
            />
          </div>
          <button type="submit" disabled={delBusy} className="mnx-btn-danger">
            {delBusy ? 'Deleting permanently...' : 'Permanently delete my account'}
          </button>
        </form>
      </section>
    </div>
  );
}
