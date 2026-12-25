import { getActiveAuthContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { calculateExactAge } from '@/lib/domain/age';
import { SummaryPrintButton } from '@/components/features/SummaryPrintButton';

export const dynamic = 'force-dynamic';

export default async function MedicalSummaryPage() {
  const auth = await getActiveAuthContext();
  if (!auth) return null;

  const admin = createAdminClient();
  const profileId = auth.activeProfileId ?? '';

  const [{ data: profile }, { data: contacts }, { data: allergies }, { data: medicines }] =
    await Promise.all([
      admin.from('patient_profiles').select('*').eq('id', profileId).maybeSingle(),
      admin.from('emergency_contacts').select('*').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId),
      admin.from('allergies').select('*').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId),
      admin.from('medicines').select('*').eq('owner_user_id', auth.userId).eq('patient_profile_id', profileId).eq('status', 'active'),
    ]);

  if (!profile) return null;
  const age = calculateExactAge(profile.date_of_birth, undefined, auth.timezone);

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Medical Summary</h1>
          <p className="text-sm text-slate-600">
            Use &ldquo;Download / Print PDF&rdquo; and choose &ldquo;Save as PDF&rdquo; to share a clean copy with your doctor.
          </p>
        </div>
        <SummaryPrintButton />
      </div>

      <article className="print-card space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
              Medinexora Patient Summary
            </p>
            <h2 className="mt-1 text-2xl font-bold text-slate-900">{profile.full_name}</h2>
            <p className="mt-1 font-mono text-sm text-slate-600">Patient ID: {profile.patient_id}</p>
          </div>
          <div className="text-left text-sm text-slate-600 sm:text-right">
            <p>Generated: {new Date().toLocaleDateString('en-IN', { timeZone: auth.timezone, dateStyle: 'long' })} ({auth.timezone})</p>
            <p className="font-semibold text-slate-900">
              Blood Group: {profile.blood_group === 'unknown' ? 'Not specified' : profile.blood_group}
            </p>
          </div>
        </header>

        <div className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Date of Birth / Age</p>
            <p className="mt-0.5 font-medium text-slate-900">
              {profile.date_of_birth} (Age {age})
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Gender</p>
            <p className="mt-0.5 font-medium capitalize text-slate-900">
              {profile.gender.replace(/_/g, ' ')}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase text-slate-500">Phone</p>
            <p className="mt-0.5 font-medium text-slate-900">{profile.phone || 'Not provided'}</p>
          </div>
        </div>

        <section className="space-y-2 border-t border-slate-200 pt-5">
          <h3 className="text-base font-bold text-slate-900">Allergies</h3>
          {!allergies || allergies.length === 0 ? (
            <p className="text-sm text-slate-600">No allergies recorded.</p>
          ) : (
            <ul className="space-y-2">
              {allergies.map((a) => (
                <li key={a.id} className="rounded-xl border border-slate-200 p-3 text-sm">
                  <strong className="text-slate-900">{a.name}</strong> ({a.allergy_type}) — Severity:{' '}
                  <span className="font-semibold uppercase">{a.severity}</span>
                  <br />
                  <span className="text-slate-600">Reaction: {a.reaction}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-5 border-t border-slate-200 pt-5 sm:grid-cols-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">Existing Medical Conditions</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {profile.existing_conditions || 'None entered.'}
            </p>
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Previous Surgeries</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {profile.previous_surgeries || 'None entered.'}
            </p>
          </div>
        </section>

        <section className="space-y-2 border-t border-slate-200 pt-5">
          <h3 className="text-base font-bold text-slate-900">Current Active Medicines</h3>
          {!medicines || medicines.length === 0 ? (
            <p className="text-sm text-slate-600">No active medicines recorded.</p>
          ) : (
            <ul className="space-y-2">
              {medicines.map((m) => (
                <li key={m.id} className="text-sm text-slate-800">
                  • <strong>{m.name}</strong> — {m.dosage} (Times: {(m.times_of_day as string[]).join(', ')})
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 border-t border-slate-200 pt-5">
          <h3 className="text-base font-bold text-slate-900">Emergency Contact</h3>
          {!contacts || contacts.length === 0 ? (
            <p className="text-sm text-slate-600">No emergency contact recorded.</p>
          ) : (
            <ul className="space-y-1 text-sm text-slate-800">
              {contacts.map((c) => (
                <li key={c.id}>
                  <strong>{c.full_name}</strong> ({c.relationship}) — {c.phone}
                </li>
              ))}
            </ul>
          )}
        </section>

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
