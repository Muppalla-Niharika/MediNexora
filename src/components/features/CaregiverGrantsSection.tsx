'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Trash2, UserCheck, UserMinus, UserPlus } from 'lucide-react';
import {
  createCaregiverGrantAction,
  deleteCaregiverGrantAction,
  revokeCaregiverGrantAction,
  updateCaregiverPermissionsAction,
} from '@/lib/actions/caregivers';
import { ConfirmDialog } from '@/components/ui/primitives';

export interface CaregiverGrantRow {
  id: string;
  caregiver_name: string;
  caregiver_email: string | null;
  caregiver_phone: string | null;
  relationship: string;
  can_receive_missed_dose_alerts: boolean;
  can_receive_refill_alerts: boolean;
  can_view_emergency_summary: boolean;
  escalation_delay_minutes: number;
  consent_confirmed_at: string;
  consent_note: string | null;
  status: 'active' | 'revoked';
  revoked_at: string | null;
}

export function CaregiverGrantsSection({
  profileId,
  profileName,
  timeZone,
  grants,
}: {
  profileId: string;
  profileName: string;
  timeZone: string;
  grants: CaregiverGrantRow[];
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('Spouse');
  const [missedAlerts, setMissedAlerts] = useState(true);
  const [refillAlerts, setRefillAlerts] = useState(false);
  const [summaryAccess, setSummaryAccess] = useState(false);
  const [delayMinutes, setDelayMinutes] = useState(60);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [consentNote, setConsentNote] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CaregiverGrantRow | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    setBusyId('new');
    const res = await createCaregiverGrantAction(profileId, {
      caregiverName: name,
      caregiverEmail: email,
      caregiverPhone: phone,
      relationship,
      canReceiveMissedDoseAlerts: missedAlerts,
      canReceiveRefillAlerts: refillAlerts,
      canViewEmergencySummary: summaryAccess,
      escalationDelayMinutes: delayMinutes,
      consentConfirmed,
      consentNote,
    });
    setBusyId(null);
    if (res.error) {
      setErr(res.error);
      return;
    }
    setName('');
    setEmail('');
    setPhone('');
    setConsentConfirmed(false);
    setConsentNote('');
    setShowForm(false);
    setMsg('Caregiver access recorded with explicit consent.');
    router.refresh();
  }

  async function togglePermission(
    grant: CaregiverGrantRow,
    patch: Partial<{
      canReceiveMissedDoseAlerts: boolean;
      canReceiveRefillAlerts: boolean;
      canViewEmergencySummary: boolean;
      escalationDelayMinutes: number;
    }>,
  ) {
    setBusyId(grant.id);
    setErr('');
    const res = await updateCaregiverPermissionsAction(grant.id, {
      canReceiveMissedDoseAlerts:
        patch.canReceiveMissedDoseAlerts ?? grant.can_receive_missed_dose_alerts,
      canReceiveRefillAlerts: patch.canReceiveRefillAlerts ?? grant.can_receive_refill_alerts,
      canViewEmergencySummary:
        patch.canViewEmergencySummary ?? grant.can_view_emergency_summary,
      escalationDelayMinutes: patch.escalationDelayMinutes ?? grant.escalation_delay_minutes,
    });
    setBusyId(null);
    if (res.error) setErr(res.error);
    else router.refresh();
  }

  async function handleRevoke(grantId: string) {
    setBusyId(grantId);
    setErr('');
    setMsg('');
    const res = await revokeCaregiverGrantAction(grantId);
    setBusyId(null);
    if (res.error) setErr(res.error);
    else {
      setMsg('Caregiver access revoked immediately. Any queued escalation alerts were cancelled.');
      router.refresh();
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-[#102a43]">
            <ShieldCheck className="h-5 w-5 text-teal-800" aria-hidden="true" />
            Caregiver Access, Consent &amp; Escalation ({profileName})
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[#486581]">
            Designate a trusted family caregiver (for example, for an older adult) with explicit
            consent, granular alert permissions, configurable delay, and instant revocation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#102a43] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#1d3e5e]"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Add caregiver
        </button>
      </div>

      {msg && (
        <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-2.5 text-xs font-medium text-teal-950">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-2.5 text-xs font-medium text-[#b42318]">
          {err}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleAdd}
          className="space-y-4 rounded-2xl border border-[#c6d6e6] bg-[#f2f6fa] p-5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              placeholder="Caregiver full name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5 text-sm"
            />
            <select
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
              className="rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5 text-sm"
            >
              {['Spouse', 'Son', 'Daughter', 'Mother', 'Father', 'Sibling', 'Caregiver', 'Friend', 'Other'].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <input
              type="email"
              placeholder="Caregiver email (email or phone required)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5 text-sm"
            />
            <input
              type="tel"
              placeholder="Caregiver phone (email or phone required)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3 text-xs text-[#102a43]">
            <label className="flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white p-3">
              <input
                type="checkbox"
                checked={missedAlerts}
                onChange={(e) => setMissedAlerts(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              Missed / unconfirmed dose alerts
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white p-3">
              <input
                type="checkbox"
                checked={refillAlerts}
                onChange={(e) => setRefillAlerts(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              Low-supply refill alerts
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white p-3">
              <input
                type="checkbox"
                checked={summaryAccess}
                onChange={(e) => setSummaryAccess(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              Emergency summary eligibility
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#334e68]">
                Escalation delay after scheduled dose
              </label>
              <select
                value={delayMinutes}
                onChange={(e) => setDelayMinutes(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
              >
                <option value={30}>30 minutes</option>
                <option value={60}>1 hour (60 min)</option>
                <option value={120}>2 hours</option>
                <option value={180}>3 hours</option>
                <option value={360}>6 hours</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#334e68]">
                Consent note (optional)
              </label>
              <input
                value={consentNote}
                onChange={(e) => setConsentNote(e.target.value)}
                placeholder="e.g., Confirmed with family member"
                className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-amber-700"
            />
            <span>
              I confirm that explicit consent has been granted to share the selected alert types
              with this caregiver. I can modify permissions or revoke access at any time.
            </span>
          </label>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busyId === 'new'}
              className="rounded-xl bg-[#102a43] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Save caregiver with consent
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-xl border border-[#d9d2c5] bg-white px-4 py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {grants.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#d9d2c5] bg-[#faf8f4] p-5 text-center text-xs text-[#486581]">
          No caregivers added for {profileName}. External escalation alerts are sent only when an
          active consented caregiver is configured.
        </p>
      ) : (
        <div className="space-y-3">
          {grants.map((g) => (
            <div
              key={g.id}
              className={`rounded-xl border p-4 ${
                g.status === 'active'
                  ? 'border-[#e4dfd5] bg-[#faf8f4]'
                  : 'border-slate-200 bg-slate-50 opacity-80'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-[#102a43]">{g.caregiver_name}</p>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#486581] ring-1 ring-[#e4dfd5]">
                      {g.relationship}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                        g.status === 'active'
                          ? 'bg-[#eefaf7] text-teal-900'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {g.status === 'active' ? (
                        <UserCheck className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <UserMinus className="h-3 w-3" aria-hidden="true" />
                      )}
                      {g.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#486581]">
                    {[g.caregiver_email, g.caregiver_phone].filter(Boolean).join(' · ')}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#486581]">
                    Consent recorded:{' '}
                    {new Date(g.consent_confirmed_at).toLocaleDateString('en-IN', { timeZone })} ({timeZone})
                    {g.revoked_at
                      ? ` · Revoked: ${new Date(g.revoked_at).toLocaleString('en-IN', { timeZone })}`
                      : ` · Escalation delay: ${g.escalation_delay_minutes} min`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {g.status === 'active' && (
                    <button
                      type="button"
                      disabled={busyId === g.id}
                      onClick={() => handleRevoke(g.id)}
                      className="rounded-lg border border-red-200 bg-[#fef3f2] px-3 py-1.5 text-xs font-semibold text-[#b42318] hover:bg-red-100"
                    >
                      Revoke now
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${g.caregiver_name}`}
                    disabled={busyId === g.id}
                    onClick={() => setDeleteTarget(g)}
                    className="rounded-lg p-1.5 text-[#486581] hover:bg-red-50 hover:text-[#b42318]"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {g.status === 'active' && (
                <div className="mt-3 flex flex-wrap gap-3 border-t border-[#e4dfd5] pt-3 text-xs text-[#334e68]">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={g.can_receive_missed_dose_alerts}
                      onChange={(e) =>
                        togglePermission(g, { canReceiveMissedDoseAlerts: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    Missed doses
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={g.can_receive_refill_alerts}
                      onChange={(e) =>
                        togglePermission(g, { canReceiveRefillAlerts: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    Refill alerts
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={g.can_view_emergency_summary}
                      onChange={(e) =>
                        togglePermission(g, { canViewEmergencySummary: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    Emergency summary eligible
                  </label>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <p className="text-[11px] text-[#486581]">
        Honest status note: Caregiver escalation alerts are queued and tracked inside MediNexora.
        External email/SMS delivery activates only when a live notification sender is configured.
      </p>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove caregiver entry?"
        message={`Remove ${deleteTarget?.caregiver_name} from ${profileName}'s caregiver list? Any active access and queued alerts will be stopped.`}
        confirmLabel="Remove caregiver"
        danger
        busy={Boolean(busyId)}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setBusyId(deleteTarget.id);
          await deleteCaregiverGrantAction(deleteTarget.id);
          setBusyId(null);
          setDeleteTarget(null);
          router.refresh();
        }}
      />
    </section>
  );
}
