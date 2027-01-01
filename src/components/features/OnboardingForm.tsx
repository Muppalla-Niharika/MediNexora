'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Copy } from 'lucide-react';
import { completeOnboardingAction } from '@/lib/actions/profiles';
import { useI18n } from '@/components/i18n/I18nProvider';

export function OnboardingForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const [fullName, setFullName] = useState(initialName);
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
      <div className="w-full max-w-lg rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
        <div className="flex items-center gap-2 text-teal-700">
          <CheckCircle2 className="h-6 w-6 shrink-0" />
          <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">
            Profile created. Save your recovery codes
          </h1>
        </div>
        <p className="mt-2 text-sm text-[#486581]">
          Keep these 8 one-time recovery codes somewhere safe offline. They are shown only once and
          can help if you lose access to your email.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-4 font-mono text-sm font-semibold text-[#102a43]">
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
            className="mnx-btn-secondary"
          >
            <Copy className="h-4 w-4" />
            {copied ? 'Copied!' : 'Copy codes'}
          </button>
          <button
            type="button"
            onClick={() => router.push('/dashboard')}
            className="mnx-btn-primary"
          >
            I have saved them, open Dashboard
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">{t('auth.onboardingTitle')}</h1>
      <p className="mt-1.5 text-sm text-[#486581]">
        Your unique Patient ID is generated automatically. Your age is calculated exactly from your
        complete date of birth.
      </p>

      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-[#fef3f2] p-4 text-sm text-[#b42318]">
          {error}
        </div>
      )}

      <form onSubmit={onSubmit} className="mt-6 space-y-6">
        <fieldset className="space-y-4">
          <legend className="text-base font-semibold text-[#102a43]">1. Patient Details (18+ Account Holder)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="ob-name" className="mnx-label">Full name *</label>
              <input id="ob-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-dob" className="mnx-label">Date of birth *</label>
              <input id="ob-dob" type="date" required value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-gender" className="mnx-label">Gender *</label>
              <select id="ob-gender" value={gender} onChange={(e) => setGender(e.target.value)} className="mnx-input mt-1">
                <option value="female">Female</option>
                <option value="male">Male</option>
                <option value="non_binary">Non-binary</option>
                <option value="other">Other</option>
                <option value="prefer_not_to_say">Prefer not to say</option>
              </select>
            </div>
            <div>
              <label htmlFor="ob-blood" className="mnx-label">Blood group *</label>
              <select id="ob-blood" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="mnx-input mt-1">
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'unknown'].map((bg) => (
                  <option key={bg} value={bg}>
                    {bg === 'unknown' ? 'Unknown' : bg}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ob-phone" className="mnx-label">Phone number</label>
              <input id="ob-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 ..." className="mnx-input mt-1" />
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-[#e4dfd5] pt-5">
          <legend className="pr-3 text-base font-semibold text-[#102a43]">2. Emergency Contact *</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ob-ec-name" className="mnx-label">Full name *</label>
              <input id="ob-ec-name" required value={ecName} onChange={(e) => setEcName(e.target.value)} className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-ec-phone" className="mnx-label">Phone *</label>
              <input id="ob-ec-phone" type="tel" required value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-ec-rel" className="mnx-label">Relationship *</label>
              <select id="ob-ec-rel" value={ecRelation} onChange={(e) => setEcRelation(e.target.value)} className="mnx-input mt-1">
                {['Father', 'Mother', 'Brother', 'Sister', 'Spouse', 'Friend', 'Other'].map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-4 border-t border-[#e4dfd5] pt-5">
          <legend className="pr-3 text-base font-semibold text-[#102a43]">3. First Allergy Entry (Optional)</legend>
          <p className="text-xs text-[#486581]">
            You can add, edit, or delete multiple allergies anytime from your profile. MediNexora
            does not diagnose allergies or determine severity automatically.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ob-al-name" className="mnx-label">Allergy name</label>
              <input id="ob-al-name" value={allergyName} onChange={(e) => setAllergyName(e.target.value)} placeholder="e.g., Penicillin" className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-al-type" className="mnx-label">Type</label>
              <input id="ob-al-type" value={allergyType} onChange={(e) => setAllergyType(e.target.value)} placeholder="Medication, Food, Dust..." className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-al-react" className="mnx-label">Reaction experienced</label>
              <input id="ob-al-react" value={allergyReaction} onChange={(e) => setAllergyReaction(e.target.value)} placeholder="e.g., Skin rash" className="mnx-input mt-1" />
            </div>
            <div>
              <label htmlFor="ob-al-sev" className="mnx-label">Severity</label>
              <select id="ob-al-sev" value={allergySeverity} onChange={(e) => setAllergySeverity(e.target.value as 'mild' | 'moderate' | 'severe')} className="mnx-input mt-1">
                <option value="mild">Mild</option>
                <option value="moderate">Moderate</option>
                <option value="severe">Severe</option>
              </select>
            </div>
          </div>
        </fieldset>

        <button type="submit" disabled={loading} className="mnx-btn-primary w-full text-base">
          {loading ? 'Saving profile...' : 'Save profile & continue'}
        </button>
      </form>
    </div>
  );
}
