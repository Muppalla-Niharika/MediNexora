'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function ResetPasswordPage() {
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
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
      <h1 className="text-2xl font-bold text-slate-900">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-slate-600">
        For security, resetting your password disconnects all previously active devices.
      </p>

      {message ? (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-900">
            {message}
          </div>
          {lowCodesWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              You have 2 or fewer recovery codes remaining. After logging in, generate a fresh set
              in Settings.
            </div>
          )}
          <Link
            href="/login"
            className="block w-full rounded-xl bg-teal-700 px-4 py-3 text-center text-base font-semibold text-white hover:bg-teal-800"
          >
            Log in now
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}
            </div>
          )}
          <div>
            <label htmlFor="currentPassword" className="block text-sm font-medium text-slate-800">
              Current password{' '}
              <span className="text-xs font-normal text-slate-500">
                (leave blank if opened from email reset link)
              </span>
            </label>
            <input
              id="currentPassword"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-800">
              New password
            </label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
          </div>
          <div>
            <label htmlFor="confirmPassword" className="block text-sm font-medium text-slate-800">
              Confirm new password
            </label>
            <input
              id="confirmPassword"
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base"
            />
          </div>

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
                className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2 font-mono text-sm"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-base font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {loading ? 'Updating...' : resumable ? 'Resume recovery & finish' : 'Update password'}
          </button>
        </form>
      )}
    </div>
  );
}
