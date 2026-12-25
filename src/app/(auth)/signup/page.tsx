'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { COMMON_TIMEZONES } from '@/lib/domain/schedule';

export default function SignupPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [dpdpConsent, setDpdpConsent] = useState(false);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    try {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (detected) setTimezone(detected);
    } catch {
      // keep default
    }
  }, []);

  const handleToken = useCallback((t: string) => setTurnstileToken(t), []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          confirmPassword,
          adultConfirmed,
          dpdpConsent,
          timezone,
          turnstileToken,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not create account.');
        return;
      }
      setSuccess(data.message);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
      <h1 className="text-2xl font-bold text-slate-900">Create your Medinexora account</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        Your Medinexora password is separate from your email password.
      </p>

      {success ? (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm leading-relaxed text-teal-900">
            {success}
          </div>
          <Link
            href="/login"
            className="block w-full rounded-xl bg-teal-700 px-4 py-3 text-center text-base font-semibold text-white hover:bg-teal-800"
          >
            Go to login
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-800">
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-800">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
            <p className="mt-1 text-xs text-slate-500">
              At least 10 characters with at least one letter and one number.
            </p>
          </div>

          <div>
            <label htmlFor="confirmPassword" className="block text-sm font-medium text-slate-800">
              Confirm password
            </label>
            <input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label htmlFor="timezone" className="block text-xs font-medium text-slate-800">
              Confirm your time zone (used for medicine reminders &amp; appointments)
            </label>
            <select
              id="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {!COMMON_TIMEZONES.includes(timezone as (typeof COMMON_TIMEZONES)[number]) && (
                <option value={timezone}>{timezone}</option>
              )}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
            <input
              type="checkbox"
              checked={adultConfirmed}
              onChange={(e) => setAdultConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-teal-700"
            />
            <span>
              I confirm that I am <strong>18 years of age or older</strong>. Parents/guardians may
              add separate dependent profiles for children aged 0–17 inside their account.
            </span>
          </label>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label htmlFor="timezone" className="block text-xs font-medium text-slate-800">
              Confirm your time zone (used for medicine reminders &amp; appointments)
            </label>
            <select
              id="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {!COMMON_TIMEZONES.includes(timezone as (typeof COMMON_TIMEZONES)[number]) && (
                <option value={timezone}>{timezone}</option>
              )}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
            <input
              type="checkbox"
              checked={dpdpConsent}
              onChange={(e) => setDpdpConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-teal-700"
            />
            <span>
              I consent to Medinexora processing my entered health records strictly to operate my
              private record locker as described in the{' '}
              <Link href="/legal/privacy" className="font-semibold text-teal-800 underline">
                Privacy &amp; Data Protection Notice
              </Link>{' '}
              and{' '}
              <Link href="/legal/terms" className="font-semibold text-teal-800 underline">
                Terms &amp; Medical Disclaimer
              </Link>
              .
            </span>
          </label>

          <TurnstileWidget onToken={handleToken} />

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-base font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {loading ? 'Creating account...' : 'Create account'}
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{' '}
        <Link href="/login" className="font-semibold text-teal-800 hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}
