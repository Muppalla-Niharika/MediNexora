'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BellRing,
  Check,
  Clock,
  PackagePlus,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  confirmMedicineScheduleAction,
  deleteMedicineAction,
  logDoseAction,
  refillMedicineAction,
  saveMedicineAction,
  setMedicineStatusAction,
} from '@/lib/actions/medicines';
import {
  cancelEscalationEventAction,
  checkCaregiverEscalationsAction,
} from '@/lib/actions/caregivers';
import { computeUpcomingDoseSlots, DAY_LABELS } from '@/lib/domain/schedule';
import {
  ALLOWED_SNOOZE_MINUTES,
  buildWeeklyAdherence,
  calculateRefillEstimate,
  describeSupply,
  MAX_SNOOZES_PER_DOSE,
} from '@/lib/domain/adherence';
import { ConfirmDialog, PageHeader } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';
import { formLabel, type FormLabelKey } from '@/lib/i18n/form-labels';

interface MedicineRow {
  id: string;
  name: string;
  dosage: string;
  instructions: string | null;
  folder_id: string | null;
  times_of_day: string[];
  days_of_week: number[];
  start_date: string;
  end_date: string | null;
  status: 'active' | 'paused' | 'stopped';
  next_run_at: string | null;
  needs_schedule_review?: boolean;
  quantity_remaining?: number | string | null;
  quantity_unit?: string | null;
  dose_quantity?: number | string | null;
  refill_threshold?: number | string | null;
  refill_threshold_days?: number | null;
}

interface DoseLogRow {
  id: string;
  medicine_id: string;
  scheduled_for: string;
  status: 'taken' | 'missed' | 'skipped' | 'snoozed' | 'reminded' | 'unconfirmed' | 'delivery_failed';
  delivery_status: string;
  delivery_attempts: number;
  last_delivery_error: string | null;
  acted_at: string;
  snoozed_until?: string | null;
  snooze_count?: number | null;
}

interface ActiveCaregiverRow {
  id: string;
  caregiver_name: string;
  relationship: string;
  status: string;
  can_receive_missed_dose_alerts: boolean;
  can_receive_refill_alerts: boolean;
  escalation_delay_minutes: number;
}

interface EscalationEventRow {
  id: string;
  caregiver_grant_id: string;
  medicine_id: string | null;
  event_type: string;
  status: string;
  reason: string;
  scheduled_for: string | null;
  escalated_at: string;
  delivery_note: string | null;
}

function supplyText(m: MedicineRow, estimatedDaysRemaining: number | null): string {
  return describeSupply({
    quantity: Number(m.quantity_remaining ?? 0),
    unit: m.quantity_unit ?? 'tablets',
    doseQuantity: Number(m.dose_quantity ?? 1),
    dosesPerDay: m.times_of_day.length,
    estimatedDaysRemaining,
  });
}

function supplyBadge(m: MedicineRow, severity: string): string {
  if (Number(m.quantity_remaining ?? 0) <= 0) return 'Finished';
  return severity === 'critical' ? 'Almost finished' : 'Running low';
}

function plainDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' });
}

export function MedicinesClient({
  profileId,
  profileName,
  timeZone,
  medicines,
  doseLogs,
  folders,
  activeCaregivers = [],
  escalationEvents = [],
}: {
  profileId: string;
  profileName: string;
  timeZone: string;
  medicines: MedicineRow[];
  doseLogs: DoseLogRow[];
  folders: Array<{ id: string; name: string }>;
  activeCaregivers?: ActiveCaregiverRow[];
  escalationEvents?: EscalationEventRow[];
}) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const label = (key: FormLabelKey) => formLabel(locale, key);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [instructions, setInstructions] = useState('');
  const [folderId, setFolderId] = useState('');
  const [timeInput, setTimeInput] = useState('08:00');
  const [timesOfDay, setTimesOfDay] = useState<string[]>(['08:00']);
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [startDate, setStartDate] = useState(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()));
  const [endDate, setEndDate] = useState('');
  const [quantityRemaining, setQuantityRemaining] = useState('');
  const [quantityUnit, setQuantityUnit] = useState<'tablets' | 'capsules' | 'ml' | 'drops' | 'doses'>('tablets');
  const [doseQuantity, setDoseQuantity] = useState('1');
  const [refillThreshold, setRefillThreshold] = useState('');
  const [refillThresholdDays, setRefillThresholdDays] = useState('5');
  const [refillInputMap, setRefillInputMap] = useState<Record<string, string>>({});
  const [snoozeOpenKey, setSnoozeOpenKey] = useState<string | null>(null);
  const [earlyDose, setEarlyDose] = useState<{
    medicineId: string;
    scheduledForIso: string;
    status: 'taken' | 'missed' | 'skipped';
  } | null>(null);
  const [deleteMedTarget, setDeleteMedTarget] = useState<MedicineRow | null>(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const medNameMap = new Map(medicines.map((m) => [m.id, m.name]));
  const caregiverNameMap = new Map(activeCaregivers.map((c) => [c.id, c.caregiver_name]));
  const logLookup = new Map(
    doseLogs.map((l) => [`${l.medicine_id}:${new Date(l.scheduled_for).toISOString()}`, l]),
  );

  const weekly = useMemo(
    () =>
      buildWeeklyAdherence({
        medicines,
        doseLogs,
        timeZone,
      }),
    [medicines, doseLogs, timeZone],
  );

  // Explains the supply numbers while the form is being filled in.
  const formQuantity = Number(quantityRemaining);
  const formSupplyText =
    quantityRemaining.trim() === '' || Number.isNaN(formQuantity)
      ? ''
      : describeSupply({
          quantity: formQuantity,
          unit: quantityUnit,
          doseQuantity: Number(doseQuantity || 1),
          dosesPerDay: timesOfDay.length,
          estimatedDaysRemaining: calculateRefillEstimate({
            quantityRemaining: formQuantity,
            quantityUnit,
            doseQuantity: Number(doseQuantity || 1),
            timesOfDay,
            daysOfWeek,
            refillThreshold: null,
            refillThresholdDays: Number(refillThresholdDays || 5),
            timeZone,
            status: 'active',
          }).estimatedDaysRemaining,
        });

  const refillAlerts = useMemo(
    () =>
      medicines
        .map((m) => ({
          medicine: m,
          estimate: calculateRefillEstimate({
            quantityRemaining:
              m.quantity_remaining !== null && m.quantity_remaining !== undefined
                ? Number(m.quantity_remaining)
                : null,
            quantityUnit: m.quantity_unit ?? 'tablets',
            doseQuantity: Number(m.dose_quantity ?? 1),
            timesOfDay: m.times_of_day,
            daysOfWeek: m.days_of_week,
            refillThreshold:
              m.refill_threshold !== null && m.refill_threshold !== undefined
                ? Number(m.refill_threshold)
                : null,
            refillThresholdDays: Number(m.refill_threshold_days ?? 5),
            timeZone,
            status: m.status,
            startDate: m.start_date,
            endDate: m.end_date,
          }),
        }))
        .filter((x) => x.estimate.needsRefill),
    [medicines, timeZone],
  );

  function resetForm() {
    setEditId(null);
    setName('');
    setDosage('');
    setInstructions('');
    setFolderId('');
    setTimesOfDay(['08:00']);
    setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    setStartDate(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()));
    setEndDate('');
    setQuantityRemaining('');
    setQuantityUnit('tablets');
    setDoseQuantity('1');
    setRefillThreshold('');
    setRefillThresholdDays('5');
    setShowForm(false);
  }

  function startEdit(m: MedicineRow) {
    setEditId(m.id);
    setName(m.name);
    setDosage(m.dosage);
    setInstructions(m.instructions ?? '');
    setFolderId(m.folder_id ?? '');
    setTimesOfDay(m.times_of_day);
    setDaysOfWeek(m.days_of_week);
    setStartDate(m.start_date);
    setEndDate(m.end_date ?? '');
    setQuantityRemaining(
      m.quantity_remaining !== null && m.quantity_remaining !== undefined
        ? String(m.quantity_remaining)
        : '',
    );
    setQuantityUnit((m.quantity_unit as typeof quantityUnit) ?? 'tablets');
    setDoseQuantity(String(m.dose_quantity ?? 1));
    setRefillThreshold(
      m.refill_threshold !== null && m.refill_threshold !== undefined
        ? String(m.refill_threshold)
        : '',
    );
    setRefillThresholdDays(String(m.refill_threshold_days ?? 5));
    setShowForm(true);
  }

  function toggleDay(day: number) {
    setDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  }

  function addTime() {
    if (!/^\d{2}:\d{2}$/.test(timeInput)) return;
    setTimesOfDay((prev) => [...new Set([...prev, timeInput])].sort());
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMsg('');
    const parsedQty = quantityRemaining.trim() === '' ? null : Number(quantityRemaining);
    const parsedThreshold = refillThreshold.trim() === '' ? null : Number(refillThreshold);

    const res = await saveMedicineAction(profileId, editId, {
      name,
      dosage,
      instructions,
      folderId: folderId || null,
      timesOfDay,
      daysOfWeek,
      startDate,
      endDate,
      quantityRemaining: parsedQty,
      quantityUnit,
      doseQuantity: Number(doseQuantity || 1),
      refillThreshold: parsedThreshold,
      refillThresholdDays: Number(refillThresholdDays || 5),
    });
    if (res.error) {
      setError(res.error);
      return;
    }
    setMsg(editId ? 'Medicine reminder updated.' : 'Medicine reminder created.');
    resetForm();
    router.refresh();
  }

  async function handleLogDose(
    medicineId: string,
    scheduledForIso: string,
    status: 'taken' | 'missed' | 'skipped' | 'snoozed',
    snoozeMinutes?: number,
    confirmedEarly = false,
  ) {
    // Answering a later dose switches off its reminder, so make sure that is wanted.
    if (!confirmedEarly && status !== 'snoozed' && new Date(scheduledForIso).getTime() - Date.now() > 60 * 60_000) {
      setEarlyDose({ medicineId, scheduledForIso, status });
      return;
    }
    setError('');
    setMsg('');
    const res = await logDoseAction(profileId, medicineId, status, scheduledForIso, undefined, snoozeMinutes);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSnoozeOpenKey(null);
    if (status === 'snoozed' && snoozeMinutes) {
      setMsg(`Dose snoozed for ${snoozeMinutes} minutes.`);
    }
    router.refresh();
  }

  async function handleRefill(medicineId: string) {
    const raw = refillInputMap[medicineId] ?? '';
    const amount = Number(raw);
    setError('');
    setMsg('');
    const res = await refillMedicineAction(medicineId, amount);
    if (res.error) {
      setError(res.error);
      return;
    }
    setRefillInputMap((prev) => ({ ...prev, [medicineId]: '' }));
    setMsg(`Supply updated to ${res.quantityRemaining} ${res.unit}.`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('medicines.eyebrow')}
        title={t('medicines.title')}
        description={
          <>
            <strong>{profileName}</strong> ({timeZone})
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => (showForm ? resetForm() : setShowForm(true))}
            className="mnx-btn-primary"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('medicines.addMedicine')}
          </button>
        }
      />

      {msg && (
        <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
          {error}
        </div>
      )}

      {/* Refill Alerts Summary */}
      {refillAlerts.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <div className="flex items-center gap-2 text-amber-950">
            <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden="true" />
            <h2 className="text-base font-semibold">
              {t('medicines.refillAlerts')} ({refillAlerts.length})
            </h2>
          </div>
          <ul className="mt-3 space-y-2 text-sm text-amber-950">
            {refillAlerts.map(({ medicine, estimate }) => (
              <li
                key={medicine.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3.5 py-2.5"
              >
                <div>
                  <strong>{medicine.name}</strong>:{' '}
                  <span className={estimate.severity === 'critical' ? 'font-semibold text-[#b42318]' : 'text-amber-900'}>
                    {supplyText(medicine, estimate.estimatedDaysRemaining)}
                  </span>
                  {estimate.estimatedRunOutDate && (
                    <span className="ml-2 text-xs text-[#486581]">
                      (Runs out around {plainDate(estimate.estimatedRunOutDate)})
                    </span>
                  )}
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    estimate.severity === 'critical'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {supplyBadge(medicine, estimate.severity)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 7-Day Rolling Weekly Adherence View */}
      <section className="rounded-2xl border border-[#e4dfd5] bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#102a43]">
              {t('medicines.adherenceTitle')} ({timeZone})
            </h2>
            <p className="text-xs text-[#486581]">
              Unconfirmed and delivery-failed alerts stay separate from genuinely missed doses.
            </p>
          </div>
          <div className="rounded-xl bg-[#eefaf7] px-3.5 py-1.5 text-sm font-bold text-teal-900">
            {weekly.adherencePct !== null
              ? `${weekly.adherencePct}% taken (${weekly.taken}/${weekly.totalDue})`
              : 'No due doses yet'}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2 sm:grid-cols-7">
          {weekly.days.map((d) => {
            const pct =
              d.totalScheduled - d.upcoming > 0
                ? Math.round((d.taken / (d.totalScheduled - d.upcoming)) * 100)
                : null;
            return (
              <div
                key={d.dateStr}
                className={`rounded-xl border p-2.5 text-center ${
                  d.isToday ? 'border-teal-500 bg-[#eefaf7]' : 'border-[#e4dfd5] bg-[#faf8f4]'
                }`}
              >
                <p className="text-[11px] font-bold uppercase text-[#102a43]">{d.dayLabel}</p>
                <p className="text-[10px] text-[#486581]">{d.dateStr.slice(5)}</p>
                <p className="mt-1.5 text-sm font-bold text-[#102a43]">
                  {pct !== null ? `${pct}%` : 'No data'}
                </p>
                <p className="mt-0.5 text-[10px] text-[#486581]">
                  {d.taken}✓ {d.missed}✕ {d.unconfirmed}?
                </p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-medium text-[#334e68]">
          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-900">Taken: {weekly.taken}</span>
          <span className="rounded-full bg-red-50 px-2.5 py-1 text-red-800">Missed: {weekly.missed}</span>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">Skipped: {weekly.skipped}</span>
          <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-800">Snoozed: {weekly.snoozed}</span>
          <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-900">Unconfirmed: {weekly.unconfirmed}</span>
          <span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-900">Delivery failed: {weekly.deliveryFailed}</span>
        </div>
      </section>

      {showForm && (
        <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-teal-200 bg-white p-6 shadow-xs">
          <h2 className="text-lg font-semibold text-[#102a43]">
            {editId ? 'Edit medicine reminder' : `New medicine reminder (${profileName})`}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="med-name" className="block text-sm font-medium text-[#334e68]">{label('medicineName')} *</label>
              <input id="med-name" required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5" />
            </div>
            <div>
              <label htmlFor="med-dosage" className="block text-sm font-medium text-[#334e68]">{label('dosage')} *</label>
              <input id="med-dosage" required value={dosage} onChange={(e) => setDosage(e.target.value)} placeholder="As prescribed (e.g., 1 tablet)" className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5" />
            </div>
            <div>
              <label htmlFor="med-start" className="block text-sm font-medium text-[#334e68]">{label('startDate')} *</label>
              <input id="med-start" type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5" />
            </div>
            <div>
              <label htmlFor="med-end" className="block text-sm font-medium text-[#334e68]">{label('endDate')} ({t('common.optional')})</label>
              <input id="med-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5" />
            </div>
            <div>
              <label htmlFor="med-folder" className="block text-sm font-medium text-[#334e68]">Related folder (optional)</label>
              <select id="med-folder" value={folderId} onChange={(e) => setFolderId(e.target.value)} className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5">
                <option value="">None</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="med-notes" className="block text-sm font-medium text-[#334e68]">Notes / instructions</label>
              <input id="med-notes" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g., After breakfast" className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5" />
            </div>
          </div>

          {/* Quantity Tracking & Refill Alert Settings */}
          <div className="space-y-3 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-4">
            <p className="text-sm font-semibold text-[#102a43]">
              Tablet / Supply Quantity &amp; Refill Alert (Optional)
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label htmlFor="med-qty" className="block text-xs font-medium text-[#486581]">{label('haveNow')}</label>
                <input
                  id="med-qty"
                  type="number"
                  min={0}
                  step="any"
                  value={quantityRemaining}
                  onChange={(e) => setQuantityRemaining(e.target.value)}
                  placeholder="e.g., 30"
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="med-unit" className="block text-xs font-medium text-[#486581]">Unit</label>
                <select
                  id="med-unit"
                  value={quantityUnit}
                  onChange={(e) => setQuantityUnit(e.target.value as typeof quantityUnit)}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
                >
                  <option value="tablets">tablets</option>
                  <option value="capsules">capsules</option>
                  <option value="ml">ml</option>
                  <option value="drops">drops</option>
                  <option value="doses">doses</option>
                </select>
              </div>
              <div>
                <label htmlFor="med-dose-qty" className="block text-xs font-medium text-[#486581]">{label('eachTime')}</label>
                <input
                  id="med-dose-qty"
                  type="number"
                  min={0.1}
                  step="any"
                  value={doseQuantity}
                  onChange={(e) => setDoseQuantity(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="med-alert-qty" className="block text-xs font-medium text-[#486581]">Warn when this many left</label>
                <input
                  id="med-alert-qty"
                  type="number"
                  min={0}
                  step="any"
                  value={refillThreshold}
                  onChange={(e) => setRefillThreshold(e.target.value)}
                  placeholder={t('common.optional')}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="med-alert-days" className="block text-xs font-medium text-[#486581]">Warn when days left</label>
                <input
                  id="med-alert-days"
                  type="number"
                  min={1}
                  max={60}
                  value={refillThresholdDays}
                  onChange={(e) => setRefillThresholdDays(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
            {quantityRemaining.trim() !== '' && (
              <p className="text-sm font-medium text-[#102a43]" aria-live="polite">
                {formSupplyText}
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-[#334e68]">{label('daysOfWeek')} *</label>
              <button type="button" onClick={() => setDaysOfWeek([0, 1, 2, 3, 4, 5, 6])} className="text-xs font-semibold text-teal-800 hover:underline">
                Select all 7 days
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {DAY_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => toggleDay(idx)}
                  className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
                    daysOfWeek.includes(idx)
                      ? 'border-[#102a43] bg-[#102a43] text-white'
                      : 'border-[#d9d2c5] bg-white text-[#334e68] hover:bg-[#f8f6f2]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="med-time" className="block text-sm font-medium text-[#334e68]">{label('reminderTimes')} *</label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input id="med-time" type="time" value={timeInput} onChange={(e) => setTimeInput(e.target.value)} className="rounded-xl border border-[#d9d2c5] px-3 py-2 text-sm" />
              <button type="button" onClick={addTime} className="rounded-xl border border-teal-300 bg-[#eefaf7] px-3 py-2 text-sm font-semibold text-teal-900">
                {label('addTime')}
              </button>
              {timesOfDay.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 rounded-full bg-[#f1ede6] px-3 py-1 text-sm font-medium text-[#102a43]">
                  {t}
                  {timesOfDay.length > 1 && (
                    <button type="button" onClick={() => setTimesOfDay((prev) => prev.filter((x) => x !== t))} aria-label={`Remove time ${t}`}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button type="submit" className="rounded-xl bg-[#102a43] px-5 py-2.5 text-sm font-semibold text-white">
              {label('saveReminder')}
            </button>
            <button type="button" onClick={resetForm} className="rounded-xl border border-[#d9d2c5] px-4 py-2.5 text-sm">
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {medicines.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-[#d9d2c5] bg-white p-8 text-center text-sm text-[#486581]">
            No medicine reminders added for {profileName} yet.
          </p>
        ) : (
          medicines.map((m) => {
            const todaySlots =
              m.status === 'active'
                ? computeUpcomingDoseSlots({
                    timeZone,
                    timesOfDay: m.times_of_day,
                    daysOfWeek: m.days_of_week,
                    startDate: m.start_date,
                    endDate: m.end_date,
                    daysAhead: 0,
                  })
                : [];

            const refill = calculateRefillEstimate({
              quantityRemaining:
                m.quantity_remaining !== null && m.quantity_remaining !== undefined
                  ? Number(m.quantity_remaining)
                  : null,
              quantityUnit: m.quantity_unit ?? 'tablets',
              doseQuantity: Number(m.dose_quantity ?? 1),
              timesOfDay: m.times_of_day,
              daysOfWeek: m.days_of_week,
              refillThreshold:
                m.refill_threshold !== null && m.refill_threshold !== undefined
                  ? Number(m.refill_threshold)
                  : null,
              refillThresholdDays: Number(m.refill_threshold_days ?? 5),
              timeZone,
              status: m.status,
              startDate: m.start_date,
              endDate: m.end_date,
            });

            return (
              <div key={m.id} className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold text-[#102a43]">{m.name}</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                          m.status === 'active'
                            ? 'bg-[#eefaf7] text-teal-900'
                            : m.status === 'paused'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {m.status}
                      </span>
                      {refill.needsRefill && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            refill.severity === 'critical'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {supplyBadge(m, refill.severity)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-[#334e68]">
                      Dosage: <strong>{m.dosage}</strong> {m.instructions ? `· ${m.instructions}` : ''}
                    </p>
                    <p className="mt-1 text-xs text-[#486581]">
                      Times: <strong>{m.times_of_day.join(', ')}</strong> · Days:{' '}
                      {m.days_of_week.length === 7
                        ? label('everyDay')
                        : m.days_of_week.map((d) => DAY_LABELS[d]).join(', ')}
                    </p>
                    <p className="mt-0.5 text-xs text-[#486581]">
                      {m.start_date} → {m.end_date || 'Ongoing'}
                      {m.next_run_at && m.status === 'active'
                        ? ` · Next reminder: ${new Date(m.next_run_at).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })} (${timeZone})`
                        : ''}
                    </p>

                    {refill.trackingEnabled && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] px-3 py-2 text-xs text-[#334e68]">
                        <span>
                          {supplyText(m, refill.estimatedDaysRemaining)}
                          {refill.estimatedRunOutDate ? ` Runs out around ${plainDate(refill.estimatedRunOutDate)}.` : ''}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            placeholder="+Add"
                            aria-label={`Add stock for ${m.name}`}
                            value={refillInputMap[m.id] ?? ''}
                            onChange={(e) =>
                              setRefillInputMap((prev) => ({ ...prev, [m.id]: e.target.value }))
                            }
                            className="w-20 rounded-lg border border-[#d9d2c5] bg-white px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleRefill(m.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-[#eefaf7] px-2 py-1 text-xs font-semibold text-teal-900"
                          >
                            <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                            Refill
                          </button>
                        </div>
                      </div>
                    )}

                    {m.needs_schedule_review && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                        <span>
                          <strong>Please verify reminder schedule:</strong> Saved before our timezone scheduling update or repaired automatically.
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await confirmMedicineScheduleAction(m.id);
                            router.refresh();
                          }}
                          className="rounded border border-amber-400 bg-white px-2 py-0.5 font-semibold text-amber-950 hover:bg-amber-100"
                        >
                          Confirm schedule is correct
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => startEdit(m)} className="rounded-lg border border-[#d9d2c5] px-2.5 py-1.5 text-xs font-medium">
                      {t('common.edit')}
                    </button>
                    {m.status === 'active' ? (
                      <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'paused'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-[#d9d2c5] px-2.5 py-1.5 text-xs">
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </button>
                    ) : (
                      <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'active'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-[#eefaf7] px-2.5 py-1.5 text-xs text-teal-900">
                        <Play className="h-3.5 w-3.5" /> Resume
                      </button>
                    )}
                    <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'stopped'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-[#d9d2c5] px-2.5 py-1.5 text-xs">
                      <Square className="h-3.5 w-3.5" /> Stop
                    </button>
                    <button type="button" aria-label={`Delete ${m.name}`} onClick={() => setDeleteMedTarget(m)} className="rounded-lg p-1.5 text-[#b42318] hover:bg-red-50">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Per-slot scheduled doses today with REAL Snooze */}
                {todaySlots.length > 0 && (
                  <div className="space-y-2 border-t border-[#f1ede6] pt-3">
                    <p className="text-xs font-semibold uppercase text-[#486581]">
                      Today’s scheduled doses ({timeZone})
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {todaySlots.map((slot) => {
                        const slotKey = `${m.id}:${slot.scheduledForIso}`;
                        const existing = logLookup.get(slotKey);
                        const snoozeCount = Number(existing?.snooze_count ?? 0);
                        const canSnooze =
                          (!existing || (existing.status !== 'taken' && existing.status !== 'skipped')) &&
                          snoozeCount < MAX_SNOOZES_PER_DOSE;

                        return (
                          <div
                            key={slot.scheduledForIso}
                            className="space-y-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] px-3.5 py-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="text-sm font-semibold text-[#102a43]">
                                  {slot.localTime}
                                </span>
                                {existing && (
                                  <span className="ml-2 text-xs text-[#486581]">
                                    ({existing.status.replace('_', ' ')}
                                    {existing.status === 'snoozed' && existing.snoozed_until
                                      ? ` until ${new Date(existing.snoozed_until).toLocaleTimeString('en-IN', { timeZone, hour: '2-digit', minute: '2-digit' })}`
                                      : ''}
                                    {' '}· push:{' '}
                                    {existing.delivery_status === 'sent'
                                      ? 'sent'
                                      : existing.delivery_status.replace('_', ' ')})
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'taken')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white"
                                >
                                  <Check className="h-3 w-3" /> {t('common.taken')}
                                </button>
                                {canSnooze && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSnoozeOpenKey((k) => (k === slotKey ? null : slotKey))
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-900"
                                  >
                                    <Clock className="h-3 w-3" /> {t('medicines.snooze')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'skipped')}
                                  className="rounded-lg border border-[#d9d2c5] bg-white px-2 py-1 text-xs font-medium text-[#334e68]"
                                >
                                  {label('skip')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'missed')}
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900"
                                >
                                  {t('common.missed')}
                                </button>
                              </div>
                            </div>

                            {snoozeOpenKey === slotKey && (
                              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#e4dfd5] pt-2 text-xs">
                                <span className="text-[#486581]">
                                  Remind again in ({MAX_SNOOZES_PER_DOSE - snoozeCount} left):
                                </span>
                                {ALLOWED_SNOOZE_MINUTES.map((mins) => (
                                  <button
                                    key={mins}
                                    type="button"
                                    onClick={() =>
                                      handleLogDose(m.id, slot.scheduledForIso, 'snoozed', mins)
                                    }
                                    className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 font-semibold text-indigo-900 hover:bg-indigo-100"
                                  >
                                    {mins} min
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Consented Caregiver Escalation Panel */}
      <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#102a43]">
              <BellRing className="h-4.5 w-4.5 text-teal-800" aria-hidden="true" />
              Caregiver Alert Entries ({activeCaregivers.length} saved caregiver{activeCaregivers.length === 1 ? '' : 's'})
            </h2>
            <p className="text-xs text-[#486581]">
              Saves missed-dose or refill entries for your caregivers inside this account. No email or SMS is sent yet.
            </p>
          </div>
          {activeCaregivers.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                setError('');
                setMsg('');
                const res = await checkCaregiverEscalationsAction(profileId);
                if (res.error) setError(res.error);
                else {
                  setMsg(
                    res.queuedCount && res.queuedCount > 0
                      ? `Saved ${res.queuedCount} caregiver alert entries in your account. They were not emailed or texted.`
                      : 'No overdue unconfirmed or missed doses need escalation right now.',
                  );
                  router.refresh();
                }
              }}
              className="rounded-xl border border-[#d9d2c5] bg-[#faf8f4] px-3.5 py-2 text-xs font-semibold text-[#102a43] hover:bg-[#eefaf7]"
            >
              Check due escalations
            </button>
          )}
        </div>

        {escalationEvents.length === 0 ? (
          <p className="text-xs text-[#486581]">
            No caregiver alert entries yet. Manage caregiver contacts on your Profile page.
          </p>
        ) : (
          <ul className="divide-y divide-[#f1ede6] text-xs">
            {escalationEvents.map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-semibold text-[#102a43]">
                    {caregiverNameMap.get(ev.caregiver_grant_id) ?? 'Caregiver'}
                  </span>{' '}
                  · <span className="uppercase">{ev.event_type.replace('_', ' ')}</span>: {ev.reason}
                  {ev.delivery_note && (
                    <p className="text-[11px] text-[#486581]">{ev.delivery_note}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      ev.status === 'sent'
                        ? 'bg-emerald-100 text-emerald-900'
                        : ev.status === 'queued'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {ev.status}
                  </span>
                  {ev.status === 'queued' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await cancelEscalationEventAction(ev.id);
                        router.refresh();
                      }}
                      className="text-[11px] font-semibold text-[#b42318] hover:underline"
                    >
                      {t('common.cancel')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* History separating response vs delivery status */}
      <section className="rounded-2xl border border-[#e4dfd5] bg-white p-6">
        <h2 className="text-base font-semibold text-[#102a43]">Recent Dose &amp; Delivery History</h2>
        {doseLogs.length === 0 ? (
          <p className="mt-2 text-sm text-[#486581]">No logged doses yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[#f1ede6] text-sm">
            {doseLogs.slice(0, 40).map((log) => (
              <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-medium text-[#102a43]">
                    {medNameMap.get(log.medicine_id) ?? 'Medicine'}
                  </span>
                  <span className="ml-2 text-xs text-[#486581]">
                    Scheduled: {new Date(log.scheduled_for).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#f1ede6] px-2 py-0.5 text-[11px] font-medium text-[#486581]">
                    Delivery: {log.delivery_status.replace('_', ' ')}
                    {log.delivery_attempts > 1 ? ` (${log.delivery_attempts} tries)` : ''}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                      log.status === 'taken'
                        ? 'bg-emerald-100 text-emerald-900'
                        : log.status === 'missed' || log.status === 'delivery_failed'
                          ? 'bg-red-100 text-red-800'
                          : log.status === 'snoozed'
                            ? 'bg-indigo-100 text-indigo-900'
                            : log.status === 'unconfirmed'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {log.status.replace('_', ' ')}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(earlyDose)}
        title="This dose is not due yet"
        message={
          earlyDose
            ? `It is scheduled for ${new Date(earlyDose.scheduledForIso).toLocaleTimeString('en-IN', { timeZone, hour: 'numeric', minute: '2-digit' })}. If you mark it now, you will not get a reminder for it.`
            : ''
        }
        confirmLabel="Mark it now"
        onCancel={() => setEarlyDose(null)}
        onConfirm={async () => {
          const dose = earlyDose;
          setEarlyDose(null);
          if (dose) await handleLogDose(dose.medicineId, dose.scheduledForIso, dose.status, undefined, true);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteMedTarget)}
        title="Delete medicine reminder?"
        message={`Delete "${deleteMedTarget?.name}" and stop all future reminders for ${profileName}? Existing logged dose history will also be removed.`}
        confirmLabel="Delete medicine"
        danger
        onCancel={() => setDeleteMedTarget(null)}
        onConfirm={async () => {
          if (!deleteMedTarget) return;
          await deleteMedicineAction(deleteMedTarget.id);
          setDeleteMedTarget(null);
          router.refresh();
        }}
      />
    </div>
  );
}
