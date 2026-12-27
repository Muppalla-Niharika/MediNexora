'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CheckCircle2, Lock, Plus, Trash2, XCircle } from 'lucide-react';
import {
  confirmAppointmentTimeAction,
  deleteAppointmentAction,
  saveAppointmentAction,
  setAppointmentStatusAction,
} from '@/lib/actions/appointments';
import { countWords, MAX_EXPERIENCE_NOTE_WORDS } from '@/lib/domain/adherence';

interface ApptRow {
  id: string;
  hospital_name: string;
  doctor_name: string | null;
  department: string | null;
  reason: string;
  appointment_at: string;
  relevant_allergies: string | null;
  folder_id: string | null;
  notes: string | null;
  experience_notes?: string | null;
  experience_notes_shareable?: boolean;
  status: 'upcoming' | 'completed' | 'cancelled' | 'rescheduled';
  reminder_minutes_before: number;
  needs_time_review?: boolean;
}

export function AppointmentsClient({
  profileId,
  profileName,
  timeZone,
  appointments,
  folders,
  defaultAllergiesText,
}: {
  profileId: string;
  profileName: string;
  timeZone: string;
  appointments: ApptRow[];
  folders: Array<{ id: string; name: string }>;
  defaultAllergiesText: string;
}) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [hospitalName, setHospitalName] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [department, setDepartment] = useState('');
  const [reason, setReason] = useState('');
  const [appointmentDate, setAppointmentDate] = useState(new Date().toISOString().slice(0, 10));
  const [appointmentTime, setAppointmentTime] = useState('10:30');
  const [folderId, setFolderId] = useState('');
  const [relevantAllergies, setRelevantAllergies] = useState(defaultAllergiesText);
  const [notes, setNotes] = useState('');
  const [experienceNotes, setExperienceNotes] = useState('');
  const [experienceNotesShareable, setExperienceNotesShareable] = useState(false);
  const [reminderMins, setReminderMins] = useState(60);
  const [error, setError] = useState('');

  const experienceWordCount = countWords(experienceNotes);
  const experienceOverLimit = experienceWordCount > MAX_EXPERIENCE_NOTE_WORDS;

  const upcoming = appointments.filter((a) => a.status === 'upcoming' || a.status === 'rescheduled');
  const past = appointments.filter((a) => a.status === 'completed' || a.status === 'cancelled');

  function resetForm() {
    setEditId(null);
    setHospitalName('');
    setDoctorName('');
    setDepartment('');
    setReason('');
    setFolderId('');
    setRelevantAllergies(defaultAllergiesText);
    setNotes('');
    setExperienceNotes('');
    setExperienceNotesShareable(false);
    setReminderMins(60);
    setShowForm(false);
  }

  function startEdit(a: ApptRow) {
    const dt = new Date(a.appointment_at);
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone }).format(dt);
    const localTime = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    setEditId(a.id);
    setHospitalName(a.hospital_name);
    setDoctorName(a.doctor_name ?? '');
    setDepartment(a.department ?? '');
    setReason(a.reason);
    setAppointmentDate(localDate);
    setAppointmentTime(localTime);
    setFolderId(a.folder_id ?? '');
    setRelevantAllergies(a.relevant_allergies ?? '');
    setNotes(a.notes ?? '');
    setExperienceNotes(a.experience_notes ?? '');
    setExperienceNotesShareable(Boolean(a.experience_notes_shareable));
    setReminderMins(a.reminder_minutes_before);
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (experienceOverLimit) {
      setError(`Experience notes must be ${MAX_EXPERIENCE_NOTE_WORDS} words or fewer.`);
      return;
    }
    const res = await saveAppointmentAction(profileId, editId, {
      hospitalName,
      doctorName,
      department,
      reason,
      appointmentDate,
      appointmentTime,
      folderId: folderId || null,
      relevantAllergies,
      notes,
      experienceNotes,
      experienceNotesShareable,
      reminderMinutesBefore: reminderMins,
    });
    if (res.error) {
      setError(res.error);
      return;
    }
    resetForm();
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Appointments{' '}
            <span className="ml-2 rounded-full bg-sky-100 px-3 py-0.5 text-sm font-semibold text-sky-900">
              {upcoming.length} upcoming
            </span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Hospital visits for <strong>{profileName}</strong> — kept separate from medicine reminders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (showForm ? resetForm() : setShowForm(true))}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
        >
          <Plus className="h-4 w-4" />
          Add appointment
        </button>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-teal-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            {editId ? 'Reschedule / edit appointment' : `New appointment (${profileName})`}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <input required placeholder="Hospital name *" value={hospitalName} onChange={(e) => setHospitalName(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <input placeholder="Doctor name (optional)" value={doctorName} onChange={(e) => setDoctorName(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <input placeholder="Department (optional)" value={department} onChange={(e) => setDepartment(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <input required placeholder="Reason for appointment *" value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <input type="date" required value={appointmentDate} onChange={(e) => setAppointmentDate(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <input type="time" required value={appointmentTime} onChange={(e) => setAppointmentTime(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
              <option value="">Link medical folder (optional)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
            <select value={reminderMins} onChange={(e) => setReminderMins(Number(e.target.value))} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
              <option value={30}>Remind 30 min before</option>
              <option value={60}>Remind 1 hour before</option>
              <option value={180}>Remind 3 hours before</option>
              <option value={1440}>Remind 1 day before</option>
            </select>
            <input placeholder="Relevant allergies" value={relevantAllergies} onChange={(e) => setRelevantAllergies(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5 sm:col-span-2" />
            <textarea rows={2} placeholder="Additional notes (preparation, questions...)" value={notes} onChange={(e) => setNotes(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5 sm:col-span-2" />
            <div className="space-y-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-4 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="experience-notes" className="flex items-center gap-1.5 text-sm font-semibold text-[#102a43]">
                  <Lock className="h-4 w-4 text-teal-800" aria-hidden="true" />
                  Personal Experience Notes (Private)
                </label>
                <span className={`text-xs font-semibold ${experienceOverLimit ? 'text-[#b42318]' : 'text-[#486581]'}`}>
                  {experienceWordCount} / {MAX_EXPERIENCE_NOTE_WORDS} words
                </span>
              </div>
              <textarea
                id="experience-notes"
                rows={4}
                placeholder="How did the visit go? Note what you felt, doctor guidance you want to remember, or follow-up impressions (max 250 words)..."
                value={experienceNotes}
                onChange={(e) => setExperienceNotes(e.target.value)}
                className="w-full rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2.5 text-sm"
              />
              <label className="flex items-center gap-2 text-xs text-[#486581]">
                <input
                  type="checkbox"
                  checked={experienceNotesShareable}
                  onChange={(e) => setExperienceNotesShareable(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                Allow including this note when generating my Doctor Visit Summary (off by default for privacy)
              </label>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white">Save appointment</button>
            <button type="button" onClick={resetForm} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm">Cancel</button>
          </div>
        </form>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Upcoming Appointments</h2>
        {upcoming.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            <CalendarClock className="mx-auto mb-2 h-8 w-8 text-slate-400" />
            No upcoming appointments scheduled.
          </div>
        ) : (
          upcoming.map((a) => (
            <div key={a.id} className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-slate-900">{a.hospital_name}</h3>
                  <p className="text-sm text-slate-700">
                    {a.reason}
                    {a.doctor_name ? ` · Dr. ${a.doctor_name}` : ''}
                    {a.department ? ` (${a.department})` : ''}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-teal-800">
                    {new Date(a.appointment_at).toLocaleString('en-IN', { timeZone, dateStyle: 'full', timeStyle: 'short' })}{' '}
                    <span className="text-xs font-normal text-slate-500">({timeZone})</span>
                  </p>
                  {a.needs_time_review && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                      <span>
                        <strong>Please verify date &amp; time:</strong> Saved before our timezone scheduling fix. Click &ldquo;Reschedule / Edit&rdquo; to change it or confirm it is correct.
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await confirmAppointmentTimeAction(a.id);
                          router.refresh();
                        }}
                        className="rounded border border-amber-400 bg-white px-2 py-0.5 font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        Confirm time is correct
                      </button>
                    </div>
                  )}
                  {a.relevant_allergies && (
                    <p className="mt-1 text-xs text-amber-800">Allergies: {a.relevant_allergies}</p>
                  )}
                  {a.notes && <p className="mt-1 text-xs text-slate-600">{a.notes}</p>}
                  {a.experience_notes && (
                    <div className="mt-2 rounded-lg border border-[#e4dfd5] bg-[#faf8f4] p-2.5 text-xs text-[#334e68]">
                      <span className="font-semibold text-[#102a43]">
                        Experience note ({a.experience_notes_shareable ? 'Shareable in summary' : 'Private'}):
                      </span>{' '}
                      {a.experience_notes}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await setAppointmentStatusAction(a.id, 'completed');
                      router.refresh();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(a)}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium"
                  >
                    Reschedule / Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await setAppointmentStatusAction(a.id, 'cancelled');
                      router.refresh();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Cancel
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Past &amp; Cancelled History</h2>
        {past.length === 0 ? (
          <p className="text-sm text-slate-500">No past appointments yet.</p>
        ) : (
          past.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <p className="font-medium text-slate-900">
                  {a.hospital_name} — <span className="text-sm font-normal text-slate-600">{a.reason}</span>
                </p>
                <p className="text-xs text-slate-500">
                  {new Date(a.appointment_at).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })}
                </p>
                {a.experience_notes && (
                  <p className="mt-1 max-w-2xl text-xs text-[#486581]">
                    <span className="font-semibold text-[#102a43]">
                      Experience ({a.experience_notes_shareable ? 'Summary-eligible' : 'Private'}):
                    </span>{' '}
                    {a.experience_notes}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold uppercase text-slate-700">
                  {a.status}
                </span>
                <button
                  type="button"
                  aria-label="Delete appointment"
                  onClick={async () => {
                    await deleteAppointmentAction(a.id);
                    router.refresh();
                  }}
                  className="rounded-lg p-1.5 text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
