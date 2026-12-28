'use client';

import { useState } from 'react';
import { CalendarClock, Download, FileText, Lock, Printer } from 'lucide-react';
import { PageHeader } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';

interface AppointmentItem {
  id: string;
  hospital_name: string;
  doctor_name: string | null;
  reason: string;
  appointment_at: string;
  status: string;
  experience_notes: string | null;
  experience_notes_shareable: boolean;
}

interface ReportItem {
  id: string;
  display_name: string;
  folder_name: string;
  mime_type: string;
  uploaded_at: string;
}

export function SummaryClient({
  profile,
  age,
  timeZone,
  contacts,
  allergies,
  medicines,
  appointments,
  reports,
}: {
  profile: {
    full_name: string;
    patient_id: string;
    date_of_birth: string;
    gender: string;
    blood_group: string;
    phone: string | null;
    existing_conditions: string | null;
    previous_surgeries: string | null;
  };
  age: number;
  timeZone: string;
  contacts: Array<{ id: string; full_name: string; relationship: string; phone: string }>;
  allergies: Array<{ id: string; name: string; allergy_type: string; reaction: string; severity: string }>;
  medicines: Array<{ id: string; name: string; dosage: string; times_of_day: string[] }>;
  appointments: AppointmentItem[];
  reports: ReportItem[];
}) {
  const { t } = useI18n();
  const [includeDemographics, setIncludeDemographics] = useState(true);
  const [includeAllergies, setIncludeAllergies] = useState(true);
  const [includeConditions, setIncludeConditions] = useState(true);
  const [includeSurgeries, setIncludeSurgeries] = useState(true);
  const [includeMedicines, setIncludeMedicines] = useState(true);
  const [includeEmergencyContact, setIncludeEmergencyContact] = useState(true);
  // Private experience notes default to OFF
  const [includeExperienceNotes, setIncludeExperienceNotes] = useState(false);
  const [selectedApptIds, setSelectedApptIds] = useState<string[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [doctorQuestions, setDoctorQuestions] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  function toggleId(id: string, setter: React.Dispatch<React.SetStateAction<string[]>>) {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleDownloadPdf() {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/summary/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeDemographics,
          includeAllergies,
          includeConditions,
          includeSurgeries,
          includeMedicines,
          includeEmergencyContact,
          includeExperienceNotes,
          selectedAppointmentIds: selectedApptIds,
          selectedFileIds,
          doctorQuestions,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => null);
        setErr(d?.error || 'Could not generate Doctor Visit Summary PDF.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `medinexora-summary-${profile.patient_id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMsg('Doctor Visit Summary PDF downloaded successfully.');
    } catch {
      setErr('Network error while generating your PDF.');
    } finally {
      setBusy(false);
    }
  }

  const selectedAppointments = appointments.filter((a) => selectedApptIds.includes(a.id));
  const selectedReports = reports.filter((r) => selectedFileIds.includes(r.id));

  return (
    <div className="space-y-6">
      <div className="no-print">
        <PageHeader
          eyebrow={t('summary.eyebrow')}
          title={t('summary.title')}
          description="Choose exactly what to include in your downloadable PDF. Private experience notes stay excluded unless you explicitly enable them."
          actions={
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-2 rounded-xl bg-[#102a43] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d3e5e] disabled:opacity-60"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {busy ? t('common.working') : t('summary.downloadPdf')}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white px-4 py-2.5 text-sm font-semibold text-[#102a43] hover:bg-[#f1ede6]"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                {t('common.print')}
              </button>
            </div>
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

      {/* Selection Builder */}
      <div className="no-print grid gap-5 lg:grid-cols-2">
        <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-5">
          <h2 className="text-base font-semibold text-[#102a43]">1. Choose Sections</h2>
          <div className="grid gap-2 sm:grid-cols-2 text-sm text-[#334e68]">
            {[
              { label: 'Patient details & DOB/age', checked: includeDemographics, set: setIncludeDemographics },
              { label: `Allergies (${allergies.length})`, checked: includeAllergies, set: setIncludeAllergies },
              { label: 'Existing conditions', checked: includeConditions, set: setIncludeConditions },
              { label: 'Previous surgeries', checked: includeSurgeries, set: setIncludeSurgeries },
              { label: `Active medicines (${medicines.length})`, checked: includeMedicines, set: setIncludeMedicines },
              { label: `Emergency contacts (${contacts.length})`, checked: includeEmergencyContact, set: setIncludeEmergencyContact },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] px-3 py-2.5">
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

          <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
            <input
              type="checkbox"
              checked={includeExperienceNotes}
              onChange={(e) => setIncludeExperienceNotes(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-amber-700"
            />
            <span>
              <strong>Include shareable appointment experience notes</strong> (off by default). Only
              notes you individually marked shareable on Appointments will be included.
            </span>
          </label>
        </section>

        <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-5">
          <h2 className="text-base font-semibold text-[#102a43]">2. Questions for Your Doctor</h2>
          <textarea
            rows={5}
            maxLength={1500}
            value={doctorQuestions}
            onChange={(e) => setDoctorQuestions(e.target.value)}
            placeholder={'Write one question per line, e.g.:\nShould I continue this prescription after next month?\nAre there any side effects to watch for?'}
            className="w-full rounded-xl border border-[#d9d2c5] bg-[#faf8f4] px-3.5 py-2.5 text-sm"
          />
          <p className="text-[11px] text-[#627d98]">
            {doctorQuestions.length} / 1500 characters · Printed in its own section of the PDF.
          </p>
        </section>

        <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#102a43]">
            <CalendarClock className="h-4 w-4 text-teal-800" aria-hidden="true" />
            3. Include Appointments ({selectedApptIds.length} selected)
          </h2>
          {appointments.length === 0 ? (
            <p className="text-xs text-[#627d98]">No appointments recorded for this profile yet.</p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {appointments.map((a) => (
                <label
                  key={a.id}
                  className="flex items-start gap-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedApptIds.includes(a.id)}
                    onChange={() => toggleId(a.id, setSelectedApptIds)}
                    className="mt-0.5 h-4 w-4 accent-teal-700"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-[#102a43]">
                      {a.hospital_name} — {a.reason}
                    </p>
                    <p className="text-[#486581]">
                      {new Date(a.appointment_at).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })} ({a.status})
                    </p>
                    {a.experience_notes && (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[#627d98]">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Experience note: {a.experience_notes_shareable ? 'Shareable if enabled above' : 'Private (always excluded)'}
                      </p>
                    )}
                  </div>
                </label>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-2xl border border-[#e4dfd5] bg-white p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#102a43]">
            <FileText className="h-4 w-4 text-teal-800" aria-hidden="true" />
            4. Reference Medical Reports ({selectedFileIds.length} selected)
          </h2>
          {reports.length === 0 ? (
            <p className="text-xs text-[#627d98]">No uploaded active medical files found for this profile yet.</p>
          ) : (
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {reports.map((r) => (
                <label
                  key={r.id}
                  className="flex items-start gap-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedFileIds.includes(r.id)}
                    onChange={() => toggleId(r.id, setSelectedFileIds)}
                    className="mt-0.5 h-4 w-4 accent-teal-700"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#102a43]">{r.display_name}</p>
                    <p className="text-[#486581]">
                      Folder: {r.folder_name} · {new Date(r.uploaded_at).toLocaleDateString('en-IN', { timeZone })}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Live Summary Preview */}
      <article className="print-card space-y-6 rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-xs sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e4dfd5] pb-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
              Medinexora Doctor Visit Summary
            </p>
            <h2 className="mt-1 text-2xl font-bold text-[#102a43]">{profile.full_name}</h2>
            <p className="mt-1 font-mono text-sm text-[#486581]">Patient ID: {profile.patient_id}</p>
          </div>
          <div className="text-left text-sm text-[#486581] sm:text-right">
            <p>
              {new Date().toLocaleDateString('en-IN', { timeZone, dateStyle: 'long' })} ({timeZone})
            </p>
            {includeDemographics && (
              <p className="font-semibold text-[#102a43]">
                Blood Group: {profile.blood_group === 'unknown' ? 'Not specified' : profile.blood_group}
              </p>
            )}
          </div>
        </header>

        {includeDemographics && (
          <div className="grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <p className="text-xs font-semibold uppercase text-[#627d98]">Date of Birth / Age</p>
              <p className="mt-0.5 font-medium text-[#102a43]">
                {profile.date_of_birth} (Age {age})
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase text-[#627d98]">Gender</p>
              <p className="mt-0.5 font-medium capitalize text-[#102a43]">
                {profile.gender.replace(/_/g, ' ')}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase text-[#627d98]">Phone</p>
              <p className="mt-0.5 font-medium text-[#102a43]">{profile.phone || 'Not provided'}</p>
            </div>
          </div>
        )}

        {includeAllergies && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Allergies</h3>
            {allergies.length === 0 ? (
              <p className="text-sm text-[#486581]">No allergies recorded.</p>
            ) : (
              <ul className="space-y-2">
                {allergies.map((a) => (
                  <li key={a.id} className="rounded-xl border border-[#e4dfd5] p-3 text-sm">
                    <strong>{a.name}</strong> ({a.allergy_type}) — Severity:{' '}
                    <span className="font-semibold uppercase">{a.severity}</span>
                    <br />
                    <span className="text-[#486581]">Reaction: {a.reaction}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {(includeConditions || includeSurgeries) && (
          <section className="grid gap-5 border-t border-[#e4dfd5] pt-5 sm:grid-cols-2">
            {includeConditions && (
              <div>
                <h3 className="text-base font-bold text-[#102a43]">Existing Medical Conditions</h3>
                <p className="mt-1 whitespace-pre-wrap text-sm text-[#334e68]">
                  {profile.existing_conditions || 'None entered.'}
                </p>
              </div>
            )}
            {includeSurgeries && (
              <div>
                <h3 className="text-base font-bold text-[#102a43]">Previous Surgeries</h3>
                <p className="mt-1 whitespace-pre-wrap text-sm text-[#334e68]">
                  {profile.previous_surgeries || 'None entered.'}
                </p>
              </div>
            )}
          </section>
        )}

        {includeMedicines && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Current Active Medicines</h3>
            {medicines.length === 0 ? (
              <p className="text-sm text-[#486581]">No active medicines recorded.</p>
            ) : (
              <ul className="space-y-1.5 text-sm text-[#334e68]">
                {medicines.map((m) => (
                  <li key={m.id}>
                    • <strong>{m.name}</strong> — {m.dosage} (Times: {m.times_of_day.join(', ')})
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {selectedAppointments.length > 0 && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Selected Appointments</h3>
            <ul className="space-y-2 text-sm">
              {selectedAppointments.map((a) => (
                <li key={a.id} className="rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3">
                  <p className="font-semibold text-[#102a43]">
                    {a.hospital_name} {a.doctor_name ? `— Dr. ${a.doctor_name}` : ''}
                  </p>
                  <p className="text-xs text-[#486581]">
                    {new Date(a.appointment_at).toLocaleString('en-IN', { timeZone, dateStyle: 'medium', timeStyle: 'short' })} · {a.reason} ({a.status})
                  </p>
                  {includeExperienceNotes && a.experience_notes_shareable && a.experience_notes && (
                    <p className="mt-1.5 text-xs text-[#334e68]">
                      <strong>Experience note:</strong> {a.experience_notes}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {selectedReports.length > 0 && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Referenced Medical Reports</h3>
            <ul className="space-y-1.5 text-sm text-[#334e68]">
              {selectedReports.map((r) => (
                <li key={r.id}>
                  • <strong>{r.display_name}</strong> ({r.folder_name})
                </li>
              ))}
            </ul>
          </section>
        )}

        {doctorQuestions.trim() && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Questions for the Doctor</h3>
            <p className="whitespace-pre-wrap text-sm text-[#334e68]">{doctorQuestions}</p>
          </section>
        )}

        {includeEmergencyContact && (
          <section className="space-y-2 border-t border-[#e4dfd5] pt-5">
            <h3 className="text-base font-bold text-[#102a43]">Emergency Contact</h3>
            {contacts.length === 0 ? (
              <p className="text-sm text-[#486581]">No emergency contact recorded.</p>
            ) : (
              <ul className="space-y-1 text-sm text-[#334e68]">
                {contacts.map((c) => (
                  <li key={c.id}>
                    <strong>{c.full_name}</strong> ({c.relationship}) — {c.phone}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <footer className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
          <strong>Important notice:</strong> This summary contains patient-entered (or guardian-entered)
          information organized in Medinexora. It has not been independently verified by a clinic or
          hospital and may require confirmation by a qualified healthcare professional before making
          clinical decisions.
        </footer>
      </article>
    </div>
  );
}
