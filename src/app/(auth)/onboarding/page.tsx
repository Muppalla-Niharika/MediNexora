'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Copy } from 'lucide-react';
import { completeOnboardingAction } from '@/lib/actions/profiles';

export default function OnboardingPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('female');
  const [bloodGroup, setBloodGroup] = useState('unknown');
  const [phone, setPhone] = useState('');
  const [ecName, setEcName] = useState('');
  const [ecPhone, setEcPhone] = useState('');
  const [ecRelation, setEcRelation] = useState('Father');
  const [allergyName, setAllergyName] = useState('');
  const [allergyType, setAllergyType] = useState('Medication');
  const [allergyReaction, setAllergyReaction] = useState('');
  const [allergySeverity, setAllergySeverity] = useState<'mild' | 'moderate' | 'severe'>('mild');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const allergies = allergyName.trim()
      ? [
          {
            name: allergyName,
            allergyType,
            reaction: allergyReaction || 'Not specified',
            severity: allergySeverity,
          },
        ]
      : [];

    const res = await completeOnboardingAction({
      profile: { fullName, dateOfBirth, gender, bloodGroup, phone },
      emergencyContact: { fullName: ecName, phone: ecPhone, relationship: ecRelation },
      allergies,
    });
    setLoading(false);

    if (res.error) {
      setError(res.error);
      return;
    }
    setRecoveryCodes(res.recoveryCodes ?? []);
  }

  if (recoveryCodes) {
    return (
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
        <div className="flex items-center gap-2 text-teal-700">
          <CheckCircle2 className="h-6 w-6" />
          <h1 className="text-2xl font-bold text-slate-900">Profile created — save your recovery codes</h1>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Keep these 8 one-time recovery codes somewhere safe offline. They are shown only once and
          can help if you lose access to your email.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm font-semibold text-slate-900">
          {recoveryCodes.map((code) => (
            <span key={code}>{code}</span>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(recoveryCodes.join('\n')).catch(() => {});
              setCopied(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <Copy className="h-4 w-4" />
            {copied ? 'Copied!' : 'Copy codes'}
          </button>
          <button
            type="button"
            onClick={() => router.push('/dashboard')}
            className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            I have saved them — open Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
      <h1 className="text-2xl font-bold text-slate-900">Complete your patient profile</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        Your unique Patient ID is generated automatically. Your age is calculated exactly from your
        complete date of birth.
      </p>

      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={onSubmit} className="mt-6 space-y-6">
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold text-slate-900">1. Patient Details (18+ Account Holder)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-slate-800">Full name *</label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Date of birth *</label>
              <input
                type="date"
                required
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Gender *</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5"
              >
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="non_binary">Non-binary</option>
                <option value="other">Other</option>
                <option value="prefer_not_to_say">Prefer not to say</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Blood group *</label>
              <select
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5"
              >
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                  <option key={bg} value={bg}>
                    {bg === 'unknown' ? 'Unknown' : bg}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Phone number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 ..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-slate-200 pt-5">
          <legend className="text-base font-semibold text-slate-900">2. Emergency Contact *</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-sm font-medium text-slate-800">Full name *</label>
              <input
                required
                value={ecName}
                onChange={(e) => setEcName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Phone *</label>
              <input
                type="tel"
                required
                value={ecPhone}
                onChange={(e) => setEcPhone(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Relationship *</label>
              <select
                value={ecRelation}
                onChange={(e) => setEcRelation(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5"
              >
                {['Father', 'Mother', 'Brother', 'Sister', 'Spouse', 'Friend', 'Other'].map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-slate-200 pt-5">
          <legend className="text-base font-semibold text-slate-900">3. First Allergy Entry (Optional)</legend>
          <p className="text-xs text-slate-500">
            You can add, edit, or delete multiple allergies anytime from your profile. Medinexora
            does not diagnose allergies or determine severity automatically.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-800">Allergy name</label>
              <input
                value={allergyName}
                onChange={(e) => setAllergyName(e.target.value)}
                placeholder="e.g., Penicillin"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Type</label>
              <input
                value={allergyType}
                onChange={(e) => setAllergyType(e.target.value)}
                placeholder="Medication, Food, Dust..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Reaction experienced</label>
              <input
                value={allergyReaction}
                onChange={(e) => setAllergyReaction(e.target.value)}
                placeholder="e.g., Skin rash"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Severity</label>
              <select
                value={allergySeverity}
                onChange={(e) => setAllergySeverity(e.target.value as 'mild' | 'moderate' | 'severe')}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5"
              >
                <option value="mild">Mild</option>
                <option value="moderate">Moderate</option>
                <option value="severe">Severe</option>
              </select>
            </div>
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-xl bg-teal-700 px-5 py-3 text-base font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
        >
          {loading ? 'Saving profile...' : 'Save profile & continue'}
        </button>
      </form>
    </div>
  );
}
