'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { PasswordChecklist } from '@/components/ui/PasswordChecklist';
import { useI18n } from '@/components/i18n/I18nProvider';

export default function ResetPasswordPage() {
  const { t, txMessage } = useI18n();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [mfaCode, setMfaCode] = useState('');
  const [resumable, setResumable] = useState(false);
  const [lowCodesWarning, setLowCodesWarning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/auth/reset-password')
      .then((res) => res.json())
      .then((data) => {
        if (data?.mfaRequired) setMfaRequired(true);
        if (data?.resumable) setResumable(true);
      })
      .catch(() => {});
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          password,
          confirmPassword,
          mfaCode,
          useRecoveryCode,
          resumeRecovery: resumable,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.mfaRequired) setMfaRequired(true);
        if (data.resumable) setResumable(true);
        if (data.lowRecoveryCodesWarning) setLowCodesWarning(true);
        setError(data.error || 'Could not reset password.');
        return;
      }
      if (data.lowRecoveryCodesWarning) setLowCodesWarning(true);
      setResumable(false);
      setMessage(data.message);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">{t('auth.resetTitle')}</h1>
      <p className="mt-1.5 text-sm text-[#486581]">
        {t('auth.resetSubtitle')}
      </p>

      {message ? (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-teal-200 bg-[#eefaf7] p-4 text-sm text-teal-950">
            {message}
          </div>
          {lowCodesWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              You have 2 or fewer recovery codes remaining. After logging in, generate a fresh set
              in Settings.
            </div>
          )}
          <Link href="/login" className="mnx-btn-primary w-full text-base">
            Log in now
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-[#fef3f2] p-4 text-sm text-[#b42318]">
              {txMessage(error)}
            </div>
          )}
          <div>
            <label htmlFor="currentPassword" className="mnx-label">
              Current password{' '}
              <span className="text-xs font-normal text-[#486581]">
                (leave blank if opened from email reset link)
              </span>
            </label>
            <PasswordInput
              id="currentPassword"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              wrapperClassName="mt-1.5"
              className="mnx-input"
            />
          </div>
          <div>
            <label htmlFor="password" className="mnx-label">
              {t('auth.newPasswordLabel')}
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

          {mfaRequired && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <div className="flex items-center justify-between">
                <label htmlFor="mfaCode" className="text-xs font-semibold text-amber-950">
                  {useRecoveryCode ? 'One-time recovery code' : '6-digit authenticator code'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setMfaCode('');
                  }}
                  className="text-xs font-semibold text-teal-800 hover:underline"
                >
                  {useRecoveryCode ? 'Use authenticator' : 'Use recovery code'}
                </button>
              </div>
              <input
                id="mfaCode"
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder={useRecoveryCode ? 'XXXXX-XXXXX' : '123456'}
                className="mnx-input font-mono text-sm"
              />
            </div>
          )}

          <button type="submit" disabled={loading} className="mnx-btn-primary w-full text-base">
            {loading ? t('common.loading') : resumable ? 'Resume recovery & finish' : t('auth.updatePassword')}
          </button>
        </form>
      )}
    </div>
  );
}
