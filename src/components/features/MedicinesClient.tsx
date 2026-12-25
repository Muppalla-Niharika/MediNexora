'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Pause, Play, Plus, Square, Trash2, X } from 'lucide-react';
import {
  confirmMedicineScheduleAction,
  deleteMedicineAction,
  logDoseAction,
  saveMedicineAction,
  setMedicineStatusAction,
} from '@/lib/actions/medicines';
import { computeUpcomingDoseSlots, DAY_LABELS } from '@/lib/domain/schedule';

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
}

interface DoseLogRow {
  id: string;
  medicine_id: string;
  scheduled_for: string;
  status: 'taken' | 'missed' | 'skipped' | 'reminded' | 'unconfirmed' | 'delivery_failed';
  delivery_status: string;
  delivery_attempts: number;
  last_delivery_error: string | null;
  acted_at: string;
}

export function MedicinesClient({
  profileId,
  profileName,
  timeZone,
  medicines,
  doseLogs,
  folders,
}: {
  profileId: string;
  profileName: string;
  timeZone: string;
  medicines: MedicineRow[];
  doseLogs: DoseLogRow[];
  folders: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [instructions, setInstructions] = useState('');
  const [folderId, setFolderId] = useState('');
  const [timeInput, setTimeInput] = useState('08:00');
  const [timesOfDay, setTimesOfDay] = useState<string[]>(['08:00']);
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const medNameMap = new Map(medicines.map((m) => [m.id, m.name]));
  const logLookup = new Map(doseLogs.map((l) => [`${l.medicine_id}:${new Date(l.scheduled_for).toISOString()}`, l]));

  function resetForm() {
    setEditId(null);
    setName('');
    setDosage('');
    setInstructions('');
    setFolderId('');
    setTimesOfDay(['08:00']);
    setDaysOfWeek([0, 1, 2, 3, 4, 5, 6]);
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate('');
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
    const res = await saveMedicineAction(profileId, editId, {
      name,
      dosage,
      instructions,
      folderId: folderId || null,
      timesOfDay,
      daysOfWeek,
      startDate,
      endDate,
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
    status: 'taken' | 'missed' | 'skipped',
  ) {
    setError('');
    const res = await logDoseAction(profileId, medicineId, status, scheduledForIso);
    if (res.error) {
      setError(res.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Medicine Reminders</h1>
          <p className="text-sm text-slate-600">
            Schedule for <strong>{profileName}</strong> ({timeZone}). Enter only medicines and
            dosages prescribed by your doctor. Every response is linked to its exact scheduled dose.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (showForm ? resetForm() : setShowForm(true))}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
        >
          <Plus className="h-4 w-4" />
          Add medicine
        </button>
      </div>

      {msg && <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">{msg}</div>}
      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

      {showForm && (
        <form onSubmit={handleSave} className="space-y-4 rounded-2xl border border-teal-200 bg-white p-6 shadow-xs">
          <h2 className="text-lg font-semibold text-slate-900">
            {editId ? 'Edit medicine reminder' : `New medicine reminder (${profileName})`}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Medicine name *</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Prescribed dosage *</label>
              <input required value={dosage} onChange={(e) => setDosage(e.target.value)} placeholder="As prescribed (e.g., 1 tablet)" className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Start date *</label>
              <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">End date (optional)</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Related folder (optional)</label>
              <select value={folderId} onChange={(e) => setFolderId(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
                <option value="">None</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700">Notes / instructions</label>
              <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g., After breakfast" className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-700">Days of the week *</label>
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
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Reminder times *</label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input type="time" value={timeInput} onChange={(e) => setTimeInput(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              <button type="button" onClick={addTime} className="rounded-xl border border-teal-300 bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-900">
                Add time
              </button>
              {timesOfDay.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-800">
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
            <button type="submit" className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white">
              {editId ? 'Update reminder' : 'Save reminder'}
            </button>
            <button type="button" onClick={resetForm} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {medicines.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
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

            return (
              <div key={m.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold text-slate-900">{m.name}</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                          m.status === 'active'
                            ? 'bg-teal-100 text-teal-900'
                            : m.status === 'paused'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">
                      Dosage: <strong>{m.dosage}</strong> {m.instructions ? `· ${m.instructions}` : ''}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      Times: <strong>{m.times_of_day.join(', ')}</strong> · Days:{' '}
                      {m.days_of_week.length === 7
                        ? 'Every day'
                        : m.days_of_week.map((d) => DAY_LABELS[d]).join(', ')}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {m.start_date} → {m.end_date || 'Ongoing'}
                      {m.next_run_at && m.status === 'active'
                        ? ` · Next reminder: ${new Date(m.next_run_at).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })} (${timeZone})`
                        : ''}
                    </p>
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
                    <button type="button" onClick={() => startEdit(m)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium">
                      Edit
                    </button>
                    {m.status === 'active' ? (
                      <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'paused'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </button>
                    ) : (
                      <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'active'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs text-teal-900">
                        <Play className="h-3.5 w-3.5" /> Resume
                      </button>
                    )}
                    <button type="button" onClick={async () => { await setMedicineStatusAction(m.id, 'stopped'); router.refresh(); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs">
                      <Square className="h-3.5 w-3.5" /> Stop
                    </button>
                    <button type="button" aria-label={`Delete ${m.name}`} onClick={async () => { await deleteMedicineAction(m.id); router.refresh(); }} className="rounded-lg p-1.5 text-red-700 hover:bg-red-50">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* G3 fix: Per-slot scheduled doses today */}
                {todaySlots.length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <p className="text-xs font-semibold uppercase text-slate-500">
                      Today’s scheduled doses ({timeZone})
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {todaySlots.map((slot) => {
                        const existing = logLookup.get(`${m.id}:${slot.scheduledForIso}`);
                        return (
                          <div
                            key={slot.scheduledForIso}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5"
                          >
                            <div>
                              <span className="text-sm font-semibold text-slate-900">
                                {slot.localTime}
                              </span>
                              {existing && (
                                <span className="ml-2 text-xs text-slate-600">
                                  ({existing.status.replace('_', ' ')} · push:{' '}
                                  {existing.delivery_status === 'sent'
                                    ? 'sent (accepted by push service)'
                                    : existing.delivery_status.replace('_', ' ')})
                                </span>
                              )}
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'taken')}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white"
                              >
                                <Check className="h-3 w-3" /> Taken
                              </button>
                              <button
                                type="button"
                                onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'skipped')}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                              >
                                Skip
                              </button>
                              <button
                                type="button"
                                onClick={() => handleLogDose(m.id, slot.scheduledForIso, 'missed')}
                                className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900"
                              >
                                Missed
                              </button>
                            </div>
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

      {/* History separating response vs delivery status */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Recent Dose &amp; Delivery History</h2>
        {doseLogs.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No logged doses yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {doseLogs.map((log) => (
              <li key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-medium text-slate-900">
                    {medNameMap.get(log.medicine_id) ?? 'Medicine'}
                  </span>
                  <span className="ml-2 text-xs text-slate-500">
                    Scheduled: {new Date(log.scheduled_for).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    Delivery: {log.delivery_status.replace('_', ' ')}
                    {log.delivery_attempts > 1 ? ` (${log.delivery_attempts} tries)` : ''}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                      log.status === 'taken'
                        ? 'bg-emerald-100 text-emerald-900'
                        : log.status === 'missed' || log.status === 'delivery_failed'
                          ? 'bg-red-100 text-red-800'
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
    </div>
  );
}
