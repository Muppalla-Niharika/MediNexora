'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import {
  createDependentProfileAction,
  deleteAllergyAction,
  saveAllergyAction,
  saveEmergencyContactAction,
  switchActiveProfileAction,
  updateProfileAction,
} from '@/lib/actions/profiles';
import { calculateExactAge, isTeen15To17 } from '@/lib/domain/age';
import {
  CaregiverGrantsSection,
  type CaregiverGrantRow,
} from '@/components/features/CaregiverGrantsSection';
import { ConfirmDialog, PageHeader } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';

interface ProfileRow {
  id: string;
  patient_id: string;
  profile_type: 'self' | 'dependent';
  full_name: string;
  date_of_birth: string;
  gender: string;
  blood_group: string;
  phone: string | null;
  relationship_to_guardian: string | null;
  existing_conditions: string | null;
  previous_surgeries: string | null;
  accent_color: string;
}

interface ContactRow {
  id: string;
  full_name: string;
  phone: string;
  relationship: string;
}

interface AllergyRow {
  id: string;
  name: string;
  allergy_type: string;
  reaction: string;
  severity: 'mild' | 'moderate' | 'severe';
  notes: string | null;
}

export function ProfileClient({
  email,
  timeZone,
  profiles,
  activeProfile,
  emergencyContact,
  allergies,
  caregiverGrants = [],
}: {
  email: string;
  timeZone: string;
  profiles: ProfileRow[];
  activeProfile: ProfileRow;
  emergencyContact: ContactRow | null;
  allergies: AllergyRow[];
  caregiverGrants?: CaregiverGrantRow[];
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Active profile form
  const [fullName, setFullName] = useState(activeProfile.full_name);
  const [dob, setDob] = useState(activeProfile.date_of_birth);
  const [gender, setGender] = useState(activeProfile.gender);
  const [bloodGroup, setBloodGroup] = useState(activeProfile.blood_group);
  const [phone, setPhone] = useState(activeProfile.phone ?? '');
  const [conditions, setConditions] = useState(activeProfile.existing_conditions ?? '');
  const [surgeries, setSurgeries] = useState(activeProfile.previous_surgeries ?? '');

  // Emergency contact
  const [ecName, setEcName] = useState(emergencyContact?.full_name ?? '');
  const [ecPhone, setEcPhone] = useState(emergencyContact?.phone ?? '');
  const [ecRel, setEcRel] = useState(emergencyContact?.relationship ?? 'Father');

  // Allergy form
  const [aId, setAId] = useState<string | null>(null);
  const [aName, setAName] = useState('');
  const [aType, setAType] = useState('Medication');
  const [aReaction, setAReaction] = useState('');
  const [aSeverity, setASeverity] = useState<'mild' | 'moderate' | 'severe'>('mild');
  const [deleteAllergyTarget, setDeleteAllergyTarget] = useState<AllergyRow | null>(null);
  const [savingBusy, setSavingBusy] = useState(false);

  // Dependent form (0-17)
  const [showDepForm, setShowDepForm] = useState(false);
  const [depName, setDepName] = useState('');
  const [depDob, setDepDob] = useState('');
  const [depGender, setDepGender] = useState('female');
  const [depBlood, setDepBlood] = useState('unknown');
  const [depRel, setDepRel] = useState('Child');
  const [depAccent, setDepAccent] = useState('indigo');
  const [guardianAttested, setGuardianAttested] = useState(false);
  const [teenAck, setTeenAck] = useState(false);

  const exactAge = calculateExactAge(activeProfile.date_of_birth, undefined, timeZone);
  const depIsTeen = /^\d{4}-\d{2}-\d{2}$/.test(depDob) && isTeen15To17(depDob, timeZone);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    const res = await updateProfileAction(activeProfile.id, {
      fullName,
      dateOfBirth: dob,
      gender,
      bloodGroup,
      phone,
      existingConditions: conditions,
      previousSurgeries: surgeries,
      accentColor: activeProfile.accent_color,
    });
    if (res.error) setErr(res.error);
    else {
      setMsg('Patient profile updated.');
      router.refresh();
    }
  }

  async function saveContact(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    const res = await saveEmergencyContactAction(activeProfile.id, emergencyContact?.id ?? null, {
      fullName: ecName,
      phone: ecPhone,
      relationship: ecRel,
    });
    if (res.error) setErr(res.error);
    else {
      setMsg('Emergency contact saved.');
      router.refresh();
    }
  }

  async function saveAllergy(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    const res = await saveAllergyAction(activeProfile.id, aId, {
      name: aName,
      allergyType: aType,
      reaction: aReaction,
      severity: aSeverity,
    });
    if (res.error) setErr(res.error);
    else {
      setMsg(aId ? 'Allergy updated.' : 'Allergy added.');
      setAId(null);
      setAName('');
      setAReaction('');
      setASeverity('mild');
      router.refresh();
    }
  }

  async function handleAddDependent(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErr('');
    const res = await createDependentProfileAction({
      fullName: depName,
      dateOfBirth: depDob,
      gender: depGender,
      bloodGroup: depBlood,
      relationshipToGuardian: depRel,
      accentColor: depAccent,
      guardianAttested,
      teenNoticeAcknowledged: teenAck,
    });
    if (res.error) {
      setErr(res.error);
      return;
    }
    setShowDepForm(false);
    setDepName('');
    setDepDob('');
    setGuardianAttested(false);
    setTeenAck(false);
    if (res.id) {
      await switchActiveProfileAction(res.id);
    }
    setMsg(`Child profile created (${res.patientId}). Switched to the new profile.`);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('profile.eyebrow')}
        title={t('profile.title')}
        description={
          <>
            {email} · {t('profile.dateOfBirth')}
          </>
        }
      />

      {msg && <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">{msg}</div>}
      {err && <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">{err}</div>}

      {/* Family Profiles Switcher + Add Child (0-17) */}
      <section className="rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-teal-800" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-[#102a43]">{t('profile.familyHeading')}</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowDepForm((v) => !v)}
            className="mnx-btn-primary text-sm"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            {t('profile.addChild')}
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {profiles.map((p) => {
            const active = p.id === activeProfile.id;
            const age = calculateExactAge(p.date_of_birth, undefined, timeZone);
            return (
              <button
                key={p.id}
                type="button"
                onClick={async () => {
                  await switchActiveProfileAction(p.id);
                  router.refresh();
                }}
                className={`rounded-xl border p-4 text-left transition ${
                  active ? 'border-teal-600 bg-[#eefaf7]' : 'border-[#e4dfd5] bg-[#faf8f4] hover:border-[#bfb7a7]'
                }`}
              >
                <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-bold uppercase text-[#334e68] ring-1 ring-[#e4dfd5]">
                  {p.profile_type === 'dependent' ? 'Child (0–17)' : 'Adult Account'}
                </span>
                <p className="mt-2 font-semibold text-[#102a43]">{p.full_name}</p>
                <p className="text-xs text-[#486581]">
                  Age {age} · {p.blood_group === 'unknown' ? 'Blood unset' : p.blood_group}
                </p>
                <p className="mt-1 font-mono text-[11px] text-[#486581]">{p.patient_id}</p>
              </button>
            );
          })}
        </div>

        {showDepForm && (
          <form
            onSubmit={handleAddDependent}
            className="mt-5 space-y-4 rounded-2xl border border-[#c6d6e6] bg-[#f2f6fa] p-5"
          >
            <h3 className="text-base font-semibold text-[#102a43]">
              Create Guardian-Managed Child Profile (Ages 0–17)
            </h3>
            <p className="text-xs text-[#486581]">
              Children do not receive separate login credentials. All records, folders, reminders,
              and Patient ID stay completely separate from your own profile.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="dep-name" className="mnx-label text-xs">Child&apos;s full name *</label>
                <input id="dep-name" required value={depName} onChange={(e) => setDepName(e.target.value)} className="mnx-input mt-1 text-sm" />
              </div>
              <div>
                <label htmlFor="dep-dob" className="mnx-label text-xs">{t('profile.dateOfBirth')} *</label>
                <input id="dep-dob" required type="date" value={depDob} onChange={(e) => setDepDob(e.target.value)} className="mnx-input mt-1 text-sm" />
              </div>
              <div>
                <label htmlFor="dep-gender" className="mnx-label text-xs">{t('profile.gender')}</label>
                <select id="dep-gender" value={depGender} onChange={(e) => setDepGender(e.target.value)} className="mnx-input mt-1 text-sm">
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </div>
              <div>
                <label htmlFor="dep-blood" className="mnx-label text-xs">{t('profile.bloodGroup')}</label>
                <select id="dep-blood" value={depBlood} onChange={(e) => setDepBlood(e.target.value)} className="mnx-input mt-1 text-sm">
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                    <option key={bg} value={bg}>{bg === 'unknown' ? 'Blood group unknown' : bg}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dep-rel" className="mnx-label text-xs">{t('profile.relationship')}</label>
                <input id="dep-rel" value={depRel} onChange={(e) => setDepRel(e.target.value)} placeholder="Son, Daughter, Ward..." className="mnx-input mt-1 text-sm" />
              </div>
              <div>
                <label htmlFor="dep-accent" className="mnx-label text-xs">Banner colour</label>
                <select id="dep-accent" value={depAccent} onChange={(e) => setDepAccent(e.target.value)} className="mnx-input mt-1 text-sm">
                  <option value="indigo">Indigo banner</option>
                  <option value="emerald">Emerald banner</option>
                  <option value="amber">Amber banner</option>
                  <option value="rose">Rose banner</option>
                </select>
              </div>
            </div>
            <label className="flex items-start gap-2 text-xs text-[#102a43]">
              <input type="checkbox" checked={guardianAttested} onChange={(e) => setGuardianAttested(e.target.checked)} className="mt-0.5 h-4 w-4 accent-teal-700" />
              <span>I confirm I am the parent or lawful guardian authorized to store and manage medical records for this minor (0–17).</span>
            </label>
            {depIsTeen && (
              <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <input type="checkbox" checked={teenAck} onChange={(e) => setTeenAck(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-700" />
                <span>
                  <strong>Notice for ages 15–17:</strong> Under India’s DPDP framework, minors under 18 require guardian consent. Please keep the teenager informed about records stored under their profile.
                </span>
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="mnx-btn-primary">Create child profile</button>
              <button type="button" onClick={() => setShowDepForm(false)} className="mnx-btn-secondary">{t('common.cancel')}</button>
            </div>
          </form>
        )}
      </section>

      {/* Active Patient Profile Edit */}
      <form onSubmit={saveProfile} className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-[#102a43]">
            Patient Details: {activeProfile.full_name}
          </h2>
          <span className="rounded-lg bg-[#f1ede6] px-3 py-1 font-mono text-xs font-semibold text-[#102a43]">
            ID: {activeProfile.patient_id} · Age {exactAge}
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pf-name" className="mnx-label">{t('profile.fullName')} *</label>
            <input id="pf-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div>
            <label htmlFor="pf-dob" className="mnx-label">{t('profile.dateOfBirth')} *</label>
            <input id="pf-dob" required type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div>
            <label htmlFor="pf-gender" className="mnx-label">{t('profile.gender')}</label>
            <select id="pf-gender" value={gender} onChange={(e) => setGender(e.target.value)} className="mnx-input mt-1">
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="non_binary">Non-binary</option>
              <option value="other">Other</option>
              <option value="prefer_not_to_say">Prefer not to say</option>
            </select>
          </div>
          <div>
            <label htmlFor="pf-blood" className="mnx-label">{t('profile.bloodGroup')}</label>
            <select id="pf-blood" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="mnx-input mt-1">
              {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                <option key={bg} value={bg}>{bg === 'unknown' ? 'Unknown' : bg}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pf-phone" className="mnx-label">{t('profile.phone')}</label>
            <input id="pf-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="pf-cond" className="mnx-label">Existing medical conditions (for Medical Summary)</label>
            <textarea id="pf-cond" rows={2} value={conditions} onChange={(e) => setConditions(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="pf-surg" className="mnx-label">Previous surgeries (optional)</label>
            <textarea id="pf-surg" rows={2} value={surgeries} onChange={(e) => setSurgeries(e.target.value)} className="mnx-input mt-1" />
          </div>
        </div>
        <button type="submit" className="mnx-btn-primary">
          {t('profile.saveDetails')}
        </button>
      </form>

      {/* Emergency Contact */}
      <form onSubmit={saveContact} className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <h2 className="text-lg font-semibold text-[#102a43]">{t('profile.emergencyContact')} ({activeProfile.full_name})</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="ec-name" className="mnx-label">{t('profile.fullName')} *</label>
            <input id="ec-name" required value={ecName} onChange={(e) => setEcName(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div>
            <label htmlFor="ec-phone" className="mnx-label">{t('profile.phone')} *</label>
            <input id="ec-phone" required type="tel" value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} className="mnx-input mt-1" />
          </div>
          <div>
            <label htmlFor="ec-rel" className="mnx-label">{t('profile.relationship')} *</label>
            <select id="ec-rel" value={ecRel} onChange={(e) => setEcRel(e.target.value)} className="mnx-input mt-1">
              {['Father', 'Mother', 'Brother', 'Sister', 'Spouse', 'Friend', 'Other'].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
        </div>
        <button type="submit" className="mnx-btn-primary">
          {t('profile.saveContact')}
        </button>
      </form>

      {/* Caregiver Access, Consent & Revocation */}
      <CaregiverGrantsSection
        profileId={activeProfile.id}
        profileName={activeProfile.full_name}
        timeZone={timeZone}
        grants={caregiverGrants}
      />

      {/* Allergies Section */}
      <section className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-semibold text-[#102a43]">{t('profile.allergiesHeading')} ({activeProfile.full_name})</h2>
            <p className="text-xs text-[#486581]">
              MediNexora stores only what you enter and does not automatically diagnose allergies or determine severity.
            </p>
          </div>
        </div>

        {allergies.length > 0 && (
          <div className="space-y-2.5">
            {allergies.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5">
                <div>
                  <p className="font-semibold text-[#102a43]">
                    {a.name} <span className="text-xs font-normal text-[#486581]">({a.allergy_type})</span>
                  </p>
                  <p className="text-xs text-[#486581]">Reaction: {a.reaction}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                      a.severity === 'severe'
                        ? 'bg-red-100 text-red-800'
                        : a.severity === 'moderate'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-[#eefaf7] text-teal-900'
                    }`}
                  >
                    {a.severity}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAId(a.id);
                      setAName(a.name);
                      setAType(a.allergy_type);
                      setAReaction(a.reaction);
                      setASeverity(a.severity);
                    }}
                    className="rounded-lg px-2 py-1 text-xs font-semibold text-teal-800 hover:bg-[#eefaf7]"
                  >
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${a.name}`}
                    onClick={() => setDeleteAllergyTarget(a)}
                    className="rounded-lg p-1.5 text-[#b42318] hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={saveAllergy} className="grid gap-3 border-t border-[#e4dfd5] pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label htmlFor="al-name" className="mnx-label text-xs">Allergy name *</label>
            <input id="al-name" required value={aName} onChange={(e) => setAName(e.target.value)} className="mnx-input mt-1 text-sm" />
          </div>
          <div>
            <label htmlFor="al-type" className="mnx-label text-xs">Type *</label>
            <input id="al-type" required value={aType} onChange={(e) => setAType(e.target.value)} className="mnx-input mt-1 text-sm" />
          </div>
          <div>
            <label htmlFor="al-reaction" className="mnx-label text-xs">Reaction experienced *</label>
            <input id="al-reaction" required value={aReaction} onChange={(e) => setAReaction(e.target.value)} className="mnx-input mt-1 text-sm" />
          </div>
          <div>
            <label htmlFor="al-sev" className="mnx-label text-xs">Severity *</label>
            <select id="al-sev" value={aSeverity} onChange={(e) => setASeverity(e.target.value as 'mild' | 'moderate' | 'severe')} className="mnx-input mt-1 text-sm">
              <option value="mild">Mild</option>
              <option value="moderate">Moderate</option>
              <option value="severe">Severe</option>
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" className="mnx-btn-primary w-full text-sm">
              <Plus className="h-4 w-4" aria-hidden="true" />
              {aId ? t('common.save') : t('profile.addAllergy')}
            </button>
          </div>
        </form>
      </section>

      <ConfirmDialog
        open={Boolean(deleteAllergyTarget)}
        title="Delete allergy entry?"
        message={`Remove "${deleteAllergyTarget?.name}" from ${activeProfile.full_name}'s profile?`}
        confirmLabel="Delete allergy"
        danger
        busy={savingBusy}
        onCancel={() => setDeleteAllergyTarget(null)}
        onConfirm={async () => {
          if (!deleteAllergyTarget) return;
          setSavingBusy(true);
          await deleteAllergyAction(deleteAllergyTarget.id);
          setSavingBusy(false);
          setDeleteAllergyTarget(null);
          router.refresh();
        }}
      />
    </div>
  );
}
