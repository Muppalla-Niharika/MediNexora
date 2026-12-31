'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Copy,
  Download,
  PhoneCall,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react';
import { ConfirmDialog, PageHeader } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';

interface ExistingCard {
  id: string;
  include_blood_group: boolean;
  include_allergies: boolean;
  include_medicines: boolean;
  include_conditions: boolean;
  include_surgeries: boolean;
  include_emergency_contact: boolean;
  emergency_note: string | null;
  expires_at: string | null;
  view_count: number;
  last_viewed_at: string | null;
  revoked_at: string | null;
}

export function EmergencyCardClient({
  profileName,
  patientId,
  bloodGroup,
  allergiesCount,
  medicinesCount,
  contacts,
  timeZone,
  existingCard,
  currentQr,
}: {
  profileName: string;
  patientId: string;
  bloodGroup: string;
  allergiesCount: number;
  medicinesCount: number;
  contacts: Array<{ id: string; full_name: string; relationship: string; phone: string }>;
  timeZone: string;
  existingCard: ExistingCard | null;
  currentQr: { cardUrl: string; qrDataUrl: string } | null;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [includeBloodGroup, setIncludeBloodGroup] = useState(existingCard?.include_blood_group ?? true);
  const [includeAllergies, setIncludeAllergies] = useState(existingCard?.include_allergies ?? true);
  const [includeMedicines, setIncludeMedicines] = useState(existingCard?.include_medicines ?? true);
  const [includeConditions, setIncludeConditions] = useState(existingCard?.include_conditions ?? false);
  const [includeSurgeries, setIncludeSurgeries] = useState(existingCard?.include_surgeries ?? false);
  const [includeEmergencyContact, setIncludeEmergencyContact] = useState(
    existingCard?.include_emergency_contact ?? true,
  );
  const [emergencyNote, setEmergencyNote] = useState(existingCard?.emergency_note ?? '');
  const [expiresInDays, setExpiresInDays] = useState<string>(
    existingCard && !existingCard.revoked_at ? 'keep' : '90',
  );
  // A QR made just now is shown at once; otherwise the one the server worked out.
  const [newQr, setNewQr] = useState<{ cardUrl: string; qrDataUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const isActive = Boolean(existingCard && !existingCard.revoked_at);
  const shownQr = newQr ?? currentQr;
  const qrDataUrl = shownQr?.qrDataUrl ?? null;
  const cardUrl = shownQr?.cardUrl ?? null;

  async function saveCard(rotateToken: boolean) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/emergency-card', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeBloodGroup,
          includeAllergies,
          includeMedicines,
          includeConditions,
          includeSurgeries,
          includeEmergencyContact,
          emergencyNote,
          expiresInDays: expiresInDays === 'never' ? null : expiresInDays === 'keep' ? 90 : Number(expiresInDays),
          keepExpiry: expiresInDays === 'keep',
          rotateToken,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setErr(data?.error || 'Could not save emergency health card.');
        return;
      }
      if (data?.qrDataUrl && data?.cardUrl) setNewQr({ qrDataUrl: data.qrDataUrl, cardUrl: data.cardUrl });
      setExpiresInDays('keep');
      setMsg(
        data?.qrRotated
          ? 'New Emergency QR ready. Older QR codes no longer work.'
          : 'Emergency Health Card settings updated. Your existing QR stays active.',
      );
      router.refresh();
    } catch {
      setErr('Network error while saving your Emergency Health Card.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke() {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/emergency-card', { method: 'DELETE' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setErr(data?.error || 'Could not revoke QR code.');
        return;
      }
      setNewQr(null);
      setExpiresInDays('90');
      setMsg('Emergency QR revoked immediately. Anyone scanning the old QR will see an unavailable notice.');
      router.refresh();
    } finally {
      setBusy(false);
      setConfirmRevoke(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="no-print">
        <PageHeader
          eyebrow={t('emergencyCard.eyebrow')}
          title={t('emergencyCard.title')}
          description={`Create a minimal, revocable emergency card for ${profileName}. Scanning the QR never grants access to your private account, folders, or medical documents.`}
          actions={
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white px-4 py-2.5 text-sm font-semibold text-[#102a43] hover:bg-[#f1ede6]"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t('common.print')}
            </button>
          }
        />
      </div>

      {msg && (
        <div className="no-print rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">
          {msg}
        </div>
      )}
      {err && (
        <div className="no-print rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Controls */}
        <section className="no-print space-y-5 rounded-2xl border border-[#e4dfd5] bg-white p-6 lg:col-span-7">
          <div>
            <h2 className="text-base font-semibold text-[#102a43]">
              Fields Visible When QR Is Scanned
            </h2>
            <p className="text-xs text-[#486581]">
              Only check the essential details responders need. Email, full DOB, folders, and files
              are always excluded.
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 text-sm text-[#102a43]">
            {[
              { label: `Blood group (${bloodGroup === 'unknown' ? 'Unset' : bloodGroup})`, checked: includeBloodGroup, set: setIncludeBloodGroup },
              { label: `Allergies (${allergiesCount})`, checked: includeAllergies, set: setIncludeAllergies },
              { label: `Active medicines (${medicinesCount})`, checked: includeMedicines, set: setIncludeMedicines },
              { label: `Emergency contacts (${contacts.length})`, checked: includeEmergencyContact, set: setIncludeEmergencyContact },
              { label: 'Existing conditions', checked: includeConditions, set: setIncludeConditions },
              { label: 'Previous surgeries', checked: includeSurgeries, set: setIncludeSurgeries },
            ].map((item) => (
              <label
                key={item.label}
                className="flex items-center gap-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] px-3.5 py-2.5"
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => item.set(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                {item.label}
              </label>
            ))}
          </div>

          <div>
            <label htmlFor="ec-note" className="block text-sm font-medium text-[#334e68]">
              Short emergency note (optional, max 400 chars)
            </label>
            <textarea
              id="ec-note"
              rows={2}
              maxLength={400}
              value={emergencyNote}
              onChange={(e) => setEmergencyNote(e.target.value)}
              placeholder="e.g., Carries rescue inhaler in left bag pocket."
              className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-[#faf8f4] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label htmlFor="ec-expiry" className="block text-sm font-medium text-[#334e68]">
              QR code expiration
            </label>
            <select
              id="ec-expiry"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2 text-sm sm:w-auto"
            >
              {isActive && (
                <option value="keep">
                  {existingCard?.expires_at
                    ? `Keep current date (${new Date(existingCard.expires_at).toLocaleDateString('en-IN', { timeZone, dateStyle: 'medium' })})`
                    : 'Keep: no automatic expiry'}
                </option>
              )}
              <option value="30">Expires in 30 days</option>
              <option value="90">Expires in 90 days</option>
              <option value="180">Expires in 6 months</option>
              <option value="365">Expires in 1 year</option>
              <option value="never">No automatic expiry (revoke manually anytime)</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => saveCard(!existingCard || Boolean(existingCard.revoked_at))}
              className="inline-flex items-center gap-2 rounded-xl bg-[#102a43] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d3e5e] disabled:opacity-60"
            >
              <QrCode className="h-4 w-4" aria-hidden="true" />
              {!isActive ? t('emergencyCard.generateQr') : t('common.save')}
            </button>

            {isActive && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => saveCard(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-300 bg-[#eefaf7] px-3.5 py-2.5 text-sm font-semibold text-teal-900 hover:bg-teal-100"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {t('emergencyCard.regenerateQr')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRevoke(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3.5 py-2.5 text-sm font-semibold text-[#b42318] hover:bg-red-100"
                >
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                  {t('emergencyCard.revokeQr')}
                </button>
              </>
            )}
          </div>

          {existingCard && (
            <div className="rounded-xl border border-[#e4dfd5] bg-[#f8f6f2] p-3.5 text-xs text-[#486581]">
              Status:{' '}
              <strong className={isActive ? 'text-teal-800' : 'text-[#b42318]'}>
                {isActive ? 'Active' : 'Revoked'}
              </strong>
              {' · '}QR scans: <strong>{existingCard.view_count}</strong>
              {existingCard.expires_at
                ? ` · Expires: ${new Date(existingCard.expires_at).toLocaleDateString('en-IN', { timeZone })} (${timeZone})`
                : ' · No expiry'}
              {existingCard.last_viewed_at
                ? ` · Last scanned: ${new Date(existingCard.last_viewed_at).toLocaleString('en-IN', { timeZone })}`
                : ''}
            </div>
          )}
        </section>

        {/* Right: Printable Card + QR Preview */}
        <section className="print-card space-y-4 rounded-2xl border border-red-200 bg-white p-6 shadow-xs lg:col-span-5">
          <div className="rounded-2xl bg-[#b42318] p-4 text-white">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-red-100">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Emergency Health Card
            </p>
            <h2 className="mt-1 text-xl font-bold">{profileName}</h2>
            <p className="font-mono text-xs text-red-100">ID: {patientId}</p>
            {includeBloodGroup && (
              <p className="mt-2 inline-block rounded-lg bg-white px-2.5 py-1 text-xs font-extrabold text-[#b42318]">
                Blood Group: {bloodGroup === 'unknown' ? 'Not specified' : bloodGroup}
              </p>
            )}
          </div>

          {qrDataUrl ? (
            <div className="space-y-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt="Emergency Health Card QR code"
                className="mx-auto h-52 w-52 rounded-2xl border border-[#e4dfd5] p-2"
              />
              <p className="text-[11px] text-[#486581]">
                This is your current QR. You can open this page anytime to see, download or print it.
              </p>
              <div className="no-print flex flex-wrap justify-center gap-2">
                <a
                  href={qrDataUrl}
                  download={`medinexora-emergency-qr-${patientId}.png`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#102a43] px-3 py-2 text-xs font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download PNG
                </a>
                {cardUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(cardUrl).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-xs font-semibold text-[#102a43]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    {copied ? 'Copied!' : 'Copy link'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#d9d2c5] bg-[#faf8f4] p-6 text-center text-xs text-[#486581]">
              <QrCode className="mx-auto h-10 w-10 text-[#829ab1]" aria-hidden="true" />
              <p className="mt-2 font-medium text-[#102a43]">
                {isActive
                  ? 'This QR was made before QR codes could be shown again.'
                  : 'No active QR code yet.'}
              </p>
              <p className="mt-1">
                {isActive
                  ? 'Press "Regenerate QR" once. The new QR will always show here, and the old one stops working.'
                  : 'Click "Generate Emergency QR" to create your printable code.'}
              </p>
            </div>
          )}

          {includeEmergencyContact && contacts.length > 0 && (
            <div className="space-y-1.5 border-t border-[#e4dfd5] pt-3 text-xs">
              <p className="font-bold uppercase tracking-wider text-[#486581]">Emergency Contact</p>
              {contacts.map((c) => (
                <p key={c.id} className="flex items-center justify-between text-[#102a43]">
                  <span>
                    <strong>{c.full_name}</strong> ({c.relationship})
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono font-semibold">
                    <PhoneCall className="h-3 w-3 text-[#b42318]" aria-hidden="true" />
                    {c.phone}
                  </span>
                </p>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmRevoke}
        title="Revoke Emergency QR?"
        message="Anyone who scans your existing printed or saved QR code will immediately see an unavailable notice. You can generate a new QR anytime."
        confirmLabel="Revoke QR now"
        danger
        busy={busy}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={handleRevoke}
      />
    </div>
  );
}
