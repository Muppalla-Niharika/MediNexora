'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { useI18n } from '@/components/i18n/I18nProvider';

export default function ForgotPasswordPage() {
  const { t, txMessage } = useI18n();
  const [email, setEmail] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errCode = params.get('error');
    if (errCode === 'recovery_save_failed') {
      setError(
        'We verified your email link, but could not prepare the secure reset session right now. Please request a fresh password-reset link and retry.',
      );
    } else if (errCode === 'link_expired_or_invalid') {
      setError(
        'This password-reset link is invalid or has expired. Please request a fresh password-reset link below.',
      );
    }
  }, []);

  const handleToken = useCallback((t: string) => setTurnstileToken(t), []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, turnstileToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not send reset email.');
        setTurnstileReset((n) => n + 1);
        return;
      }
      setMessage(data.message);
    } catch {
      setError('Network error. Please try again.');
      setTurnstileReset((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">{t('auth.forgotTitle')}</h1>
      <p className="mt-1.5 text-sm text-[#486581]">
        {t('auth.forgotSubtitle')}
      </p>

      {message && (
        <div className="mt-4 rounded-xl border border-teal-200 bg-[#eefaf7] p-4 text-sm text-teal-950">
          {message}
        </div>
      )}
      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-[#fef3f2] p-4 text-sm text-[#b42318]">
          {txMessage(error)}
        </div>
      )}

      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <div>
          <label htmlFor="email" className="mnx-label">
            {t('auth.emailLabel')}
          </label>
          <input
            id="email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mnx-input mt-1.5"
          />
        </div>
        <TurnstileWidget onToken={handleToken} resetSignal={turnstileReset} />
        <button type="submit" disabled={loading} className="mnx-btn-primary w-full text-base">
          {loading ? t('common.loading') : t('auth.sendResetLink')}
        </button>
      </form>

      <p className="mt-6 text-center text-sm">
        <Link href="/login" className="font-semibold text-teal-800 hover:underline">
          {t('auth.backToLogin')}
        </Link>
      </p>
    </div>
  );
}
