'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { PasswordChecklist } from '@/components/ui/PasswordChecklist';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { COMMON_TIMEZONES } from '@/lib/domain/schedule';
import { useI18n } from '@/components/i18n/I18nProvider';

/** The website where this address reads its mail, so people can go straight to our email. */
function inboxFor(email: string): { name: string; url: string } | null {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return { name: 'Gmail', url: 'https://mail.google.com/mail/' };
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return { name: 'Outlook', url: 'https://outlook.live.com/mail/' };
  if (/^(yahoo|ymail|rocketmail)\./.test(domain)) return { name: 'Yahoo Mail', url: 'https://mail.yahoo.com/' };
  if (domain === 'icloud.com' || domain === 'me.com') return { name: 'iCloud Mail', url: 'https://www.icloud.com/mail/' };
  return null;
}

export default function SignupPage() {
  const { t, tx, txMessage } = useI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [dpdpConsent, setDpdpConsent] = useState(false);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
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
    if (loading) return;
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          email,
          password,
          confirmPassword,
          adultConfirmed,
          dpdpConsent,
          timezone,
          turnstileToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not create account right now. Please try again.');
        setTurnstileReset((n) => n + 1);
        return;
      }
      setSuccess(data.message);
    } catch {
      setError('Network error. Please try again.');
      setTurnstileReset((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  const inbox = inboxFor(email);

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">{t('auth.signupTitle')}</h1>
      <p className="mt-1.5 text-sm text-[#486581]">
        {t('auth.signupSubtitle')}
      </p>

      {success ? (
        <div className="mt-6 space-y-4">
          <div role="status" className="rounded-xl border border-teal-200 bg-[#eefaf7] p-4 text-sm leading-relaxed text-teal-950">
            {txMessage(success)}
          </div>
          {inbox && (
            <a href={inbox.url} target="_blank" rel="noopener noreferrer" className="mnx-btn-primary w-full text-base">
              {tx('Open {name}', { name: inbox.name })}
            </a>
          )}
          <Link href="/login" className={`${inbox ? 'mnx-btn-secondary' : 'mnx-btn-primary'} w-full text-base`}>
            {t('auth.backToLogin')}
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
              {txMessage(error)}
            </div>
          )}

          <div>
            <label htmlFor="name" className="mnx-label">
              {tx('Your name')}
            </label>
            <input
              id="name"
              autoComplete="name"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mnx-input mt-1.5"
            />
          </div>

          <div>
            <label htmlFor="email" className="mnx-label">
              {t('auth.emailLabel')}
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mnx-input mt-1.5"
            />
          </div>

          <div>
            <label htmlFor="password" className="mnx-label">
              {t('auth.passwordLabel')}
            </label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              wrapperClassName="mt-1.5"
              className="mnx-input"
            />
          </div>

          <div>
            <label htmlFor="confirmPassword" className="mnx-label">
              {t('auth.confirmPasswordLabel')}
            </label>
            <PasswordInput
              id="confirmPassword"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              wrapperClassName="mt-1.5"
              className="mnx-input"
            />
          </div>

          <PasswordChecklist password={password} confirm={confirmPassword} />

          <div className="rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5">
            <label htmlFor="timezone" className="block text-xs font-semibold text-[#243b53]">
              {t('auth.timezoneLabel')}
            </label>
            <select
              id="timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="mnx-input mt-1.5 text-sm"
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

          <label className="flex items-start gap-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5 text-xs leading-relaxed text-[#334e68]">
            <input
              type="checkbox"
              checked={adultConfirmed}
              onChange={(e) => setAdultConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-teal-700"
            />
            <span>
              {tx(
                'I confirm that I am 18 years of age or older. Parents/guardians may add separate dependent profiles for children aged 0–17 inside their account.',
              )}
            </span>
          </label>

          <label className="flex items-start gap-2.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5 text-xs leading-relaxed text-[#334e68]">
            <input
              type="checkbox"
              checked={dpdpConsent}
              onChange={(e) => setDpdpConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded accent-teal-700"
            />
            <span>
              {tx(
                'I consent to MediNexora processing my entered health records strictly to operate my private record locker, as described in these documents:',
              )}{' '}
              <Link href="/legal/privacy" className="font-semibold text-teal-800 underline">
                {tx('Privacy & Data Protection Notice')}
              </Link>
              {', '}
              <Link href="/legal/terms" className="font-semibold text-teal-800 underline">
                {tx('Terms & Medical Disclaimer')}
              </Link>
            </span>
          </label>

          <TurnstileWidget onToken={handleToken} resetSignal={turnstileReset} />

          <button type="submit" disabled={loading} className="mnx-btn-primary w-full text-base">
            {loading ? t('auth.creatingAccount') : t('nav.createAccount')}
          </button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-[#486581]">
        {t('auth.alreadyHaveAccount')}{' '}
        <Link href="/login" className="font-semibold text-teal-800 hover:underline">
          {t('nav.login')}
        </Link>
      </p>
    </div>
  );
}
