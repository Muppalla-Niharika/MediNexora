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
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Profile, Family &amp; Allergies</h1>
        <p className="text-sm text-slate-600">
          Registered email: <strong>{email}</strong> · Age updates automatically from the complete
          date of birth (day, month, and year).
        </p>
      </div>

      {msg && <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">{msg}</div>}
      {err && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{err}</div>}

      {/* Family Profiles Switcher + Add Child (0-17) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-teal-700" />
            <h2 className="text-lg font-semibold text-slate-900">Family Profiles</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowDepForm((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-800"
          >
            <UserPlus className="h-4 w-4" />
            Add child profile (0–17)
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
                  active ? 'border-teal-500 bg-teal-50/70' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span className="rounded bg-white px-2 py-0.5 text-[11px] font-bold uppercase text-slate-700">
                  {p.profile_type === 'dependent' ? 'Child (0–17)' : 'Adult Account'}
                </span>
                <p className="mt-2 font-semibold text-slate-900">{p.full_name}</p>
                <p className="text-xs text-slate-600">
                  Age {age} · {p.blood_group === 'unknown' ? 'Blood unset' : p.blood_group}
                </p>
                <p className="mt-1 font-mono text-[11px] text-slate-500">{p.patient_id}</p>
              </button>
            );
          })}
        </div>

        {showDepForm && (
          <form
            onSubmit={handleAddDependent}
            className="mt-5 space-y-4 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Create Guardian-Managed Child Profile (Ages 0–17)
            </h3>
            <p className="text-xs text-slate-600">
              Children do not receive separate login credentials. All records, folders, reminders,
              and Patient ID stay completely separate from your own profile.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <input required placeholder="Child's full name" value={depName} onChange={(e) => setDepName(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm" />
              <input required type="date" value={depDob} onChange={(e) => setDepDob(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm" />
              <select value={depGender} onChange={(e) => setDepGender(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm">
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
                <option value="prefer_not_to_say">Prefer not to say</option>
              </select>
              <select value={depBlood} onChange={(e) => setDepBlood(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm">
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                  <option key={bg} value={bg}>{bg === 'unknown' ? 'Blood group unknown' : bg}</option>
                ))}
              </select>
              <input value={depRel} onChange={(e) => setDepRel(e.target.value)} placeholder="Relationship (Son, Daughter, Ward...)" className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm" />
              <select value={depAccent} onChange={(e) => setDepAccent(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm">
                <option value="indigo">Indigo banner</option>
                <option value="emerald">Emerald banner</option>
                <option value="amber">Amber banner</option>
                <option value="rose">Rose banner</option>
              </select>
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-800">
              <input type="checkbox" checked={guardianAttested} onChange={(e) => setGuardianAttested(e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-700" />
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
            <div className="flex gap-2">
              <button type="submit" className="rounded-xl bg-indigo-700 px-4 py-2 text-sm font-semibold text-white">Create child profile</button>
              <button type="button" onClick={() => setShowDepForm(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm">Cancel</button>
            </div>
          </form>
        )}
      </section>

      {/* Active Patient Profile Edit */}
      <form onSubmit={saveProfile} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">
            Patient Details — {activeProfile.full_name}
          </h2>
          <span className="rounded-lg bg-slate-100 px-3 py-1 font-mono text-xs font-semibold text-slate-800">
            ID: {activeProfile.patient_id} · Age {exactAge}
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-slate-700">Full name</label>
            <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Date of birth</label>
            <input required type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Gender</label>
            <select value={gender} onChange={(e) => setGender(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="non_binary">Non-binary</option>
              <option value="other">Other</option>
              <option value="prefer_not_to_say">Prefer not to say</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Blood group</label>
            <select value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
              {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                <option key={bg} value={bg}>{bg === 'unknown' ? 'Unknown' : bg}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Phone number</label>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700">Existing medical conditions (for Medical Summary)</label>
            <textarea rows={2} value={conditions} onChange={(e) => setConditions(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700">Previous surgeries (optional)</label>
            <textarea rows={2} value={surgeries} onChange={(e) => setSurgeries(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5" />
          </div>
        </div>
        <button type="submit" className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800">
          Save patient details
        </button>
      </form>

      {/* Emergency Contact */}
      <form onSubmit={saveContact} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-slate-900">Emergency Contact ({activeProfile.full_name})</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <input required placeholder="Full name" value={ecName} onChange={(e) => setEcName(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
          <input required type="tel" placeholder="Phone number" value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} className="rounded-xl border border-slate-300 px-3.5 py-2.5" />
          <select value={ecRel} onChange={(e) => setEcRel(e.target.value)} className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5">
            {['Father', 'Mother', 'Brother', 'Sister', 'Spouse', 'Friend', 'Other'].map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
        </div>
        <button type="submit" className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800">
          Save emergency contact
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
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-600" />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Allergies ({activeProfile.full_name})</h2>
            <p className="text-xs text-slate-500">
              Medinexora stores only what you enter and does not automatically diagnose allergies or determine severity.
            </p>
          </div>
        </div>

        {allergies.length > 0 && (
          <div className="space-y-2.5">
            {allergies.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div>
                  <p className="font-semibold text-slate-900">
                    {a.name} <span className="text-xs font-normal text-slate-600">({a.allergy_type})</span>
                  </p>
                  <p className="text-xs text-slate-600">Reaction: {a.reaction}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                      a.severity === 'severe'
                        ? 'bg-red-100 text-red-800'
                        : a.severity === 'moderate'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-teal-100 text-teal-900'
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
                    className="text-xs font-semibold text-teal-800 hover:underline"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${a.name}`}
                    onClick={async () => {
                      await deleteAllergyAction(a.id);
                      router.refresh();
                    }}
                    className="rounded-lg p-1 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={saveAllergy} className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <input required placeholder="Allergy name" value={aName} onChange={(e) => setAName(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input required placeholder="Type (Food, Drug...)" value={aType} onChange={(e) => setAType(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input required placeholder="Reaction experienced" value={aReaction} onChange={(e) => setAReaction(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <select value={aSeverity} onChange={(e) => setASeverity(e.target.value as 'mild' | 'moderate' | 'severe')} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="mild">Mild</option>
            <option value="moderate">Moderate</option>
            <option value="severe">Severe</option>
          </select>
          <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
            <Plus className="h-4 w-4" />
            {aId ? 'Update' : 'Add allergy'}
          </button>
        </form>
      </section>
    </div>
  );
}
