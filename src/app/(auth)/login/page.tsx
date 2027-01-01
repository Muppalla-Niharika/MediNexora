'use client';

import { Suspense, useCallback, useState } from 'react';
import Link from 'next/link';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { useRouter, useSearchParams } from 'next/navigation';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { useI18n } from '@/components/i18n/I18nProvider';

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wrongLogin, setWrongLogin] = useState(false);
  const [lock, setLock] = useState<{ blocked: boolean; lockedUntil: string | null } | null>(null);

  // F4 / F7: Second-step TOTP or recovery code challenge
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | undefined>(undefined);
  const [mfaMode, setMfaMode] = useState<'login' | 'recovery'>('login');
  const [mfaCode, setMfaCode] = useState('');
  const [lowCodesWarning, setLowCodesWarning] = useState<{
    remainingCodes: number;
    redirectTo: string;
  } | null>(null);

  const handleToken = useCallback((t: string) => setTurnstileToken(t), []);

  const notice =
    params.get('verified') === '1'
      ? 'Email verified! You can now log in to MediNexora.'
      : params.get('swapped') === '1'
        ? 'Previous device disconnected. Please enter your password once more to complete login.'
        : params.get('reason') === 'device_revoked'
          ? 'This device was disconnected because your account was signed in elsewhere or logged out.'
          : params.get('reason') === 'auth_required'
            ? 'Please log in to access your medical records.'
            : '';

  const linkError =
    params.get('error') === 'link_expired_or_invalid'
      ? 'This email link is invalid or has expired. If you already confirmed your email in another browser or device, you can log in normally below. Otherwise, sign up again with the same email to get a new link.'
      : '';

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    setWrongLogin(false);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, turnstileToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.status === 'locked' || data.status === 'blocked') {
          setPassword('');
          setTurnstileToken('');
          setLock({ blocked: data.status === 'blocked', lockedUntil: data.lockedUntil ?? null });
          return;
        }
        setError(data.error || 'Could not log in right now. Please try again.');
        setWrongLogin(res.status === 401);
        setTurnstileReset((n) => n + 1);
        return;
      }
      if (data.status === 'mfa_required') {
        setMfaFactorId(data.factorId);
        setMfaStep(true);
        return;
      }
      if (data.status === 'limit_reached') {
        router.push('/device-limit');
        return;
      }
      if (data.lowRecoveryCodesWarning) {
        setLowCodesWarning({
          remainingCodes: typeof data.remainingCodes === 'number' ? data.remainingCodes : 0,
          redirectTo: data.redirectTo || '/dashboard',
        });
        return;
      }
      router.push(data.redirectTo || '/dashboard');
      router.refresh();
    } catch {
      setError('Network error. Please check your connection and try again.');
      setTurnstileReset((n) => n + 1);
    } finally {
      setLoading(false);
    }
  }

  async function onVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          factorId: mfaMode === 'login' ? mfaFactorId : undefined,
          code: mfaCode,
          mode: mfaMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Verification failed.');
        return;
      }
      if (data.status === 'limit_reached') {
        router.push('/device-limit');
        return;
      }
      if (data.lowRecoveryCodesWarning) {
        setLowCodesWarning({
          remainingCodes: typeof data.remainingCodes === 'number' ? data.remainingCodes : 0,
          redirectTo: data.redirectTo || '/dashboard',
        });
        return;
      }
      router.push(data.redirectTo || '/dashboard');
      router.refresh();
    } catch {
      setError('Network error during verification.');
    } finally {
      setLoading(false);
    }
  }

  if (lock) {
    const opensAt = lock.lockedUntil
      ? new Date(lock.lockedUntil).toLocaleString('en-IN', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: 'numeric',
          minute: '2-digit',
        })
      : '';
    return (
      <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
        <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">
          {lock.blocked ? 'Password login is turned off' : 'Password login is locked'}
        </h1>
        <div role="alert" className="mt-4 space-y-2 text-base leading-relaxed text-[#334e68]">
          <p>There were too many wrong passwords for this email.</p>
          {lock.blocked ? (
            <p>Reset your password by email to open password login again.</p>
          ) : (
            <p>
              Reset your password by email to log in now
              {opensAt ? (
                <>
                  , or try again after <strong>{opensAt}</strong>
                </>
              ) : null}
              .
            </p>
          )}
          <p>Devices that are already signed in still work.</p>
        </div>
        <Link href="/forgot-password" className="mnx-btn-primary mt-6 w-full text-base">
          Reset password by email
        </Link>
        <button
          type="button"
          onClick={() => {
            setLock(null);
            setError('');
          }}
          className="mt-4 w-full text-center text-sm font-semibold text-teal-800 hover:underline"
        >
          Use a different email
        </button>
        <p className="mt-6 text-center text-sm text-[#486581]">
          Medical emergency?{' '}
          <Link href="/emergency" className="font-semibold text-red-700 hover:underline">
            Open emergency numbers
          </Link>
        </p>
      </div>
    );
  }

  if (lowCodesWarning) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-white p-7 shadow-xs">
        <h1 className="text-xl font-bold text-amber-950">
          Low recovery codes ({lowCodesWarning.remainingCodes} remaining)
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">
          You signed in with a one-time recovery code and only{' '}
          <strong>{lowCodesWarning.remainingCodes}</strong> unused code
          {lowCodesWarning.remainingCodes === 1 ? '' : 's'} remain. If you lost your authenticator
          phone, you can safely remove it and set up a new one using our recovery flow (you will
          also want to generate fresh recovery codes in Settings).
        </p>
        <div className="mt-5 space-y-2.5">
          <Link
            href="/reset-password"
            className="block w-full rounded-xl bg-amber-700 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-amber-800"
          >
            Replace lost authenticator now
          </Link>
          <button
            type="button"
            onClick={() => {
              router.push(lowCodesWarning.redirectTo);
              router.refresh();
            }}
            className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            Continue to dashboard
          </button>
        </div>
      </div>
    );
  }

  if (mfaStep) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xs">
        <h1 className="text-2xl font-bold text-slate-900">
          {mfaMode === 'recovery' ? 'Use a recovery code' : 'Two-step verification'}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          {mfaMode === 'recovery'
            ? 'Enter one of your unused one-time recovery codes (e.g., A1B2C-D3E4F).'
            : 'Enter the 6-digit code from your authenticator app to complete login.'}
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={onVerifyMfa} className="mt-6 space-y-4">
          <div>
            <label htmlFor="mfa-code" className="block text-sm font-medium text-slate-800">
              {mfaMode === 'recovery' ? 'Recovery code' : 'Authenticator code'}
            </label>
            <input
              id="mfa-code"
              required
              autoFocus
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              placeholder={mfaMode === 'recovery' ? 'XXXXX-XXXXX' : '123456'}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-base"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-base font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {loading ? 'Verifying...' : 'Verify & continue'}
          </button>
        </form>

        <div className="mt-5 flex justify-between text-xs">
          <button
            type="button"
            onClick={() => {
              setMfaMode((m) => (m === 'login' ? 'recovery' : 'login'));
              setMfaCode('');
              setError('');
            }}
            className="font-semibold text-teal-800 hover:underline"
          >
            {mfaMode === 'login' ? 'Use a recovery code instead' : 'Use authenticator app'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMfaStep(false);
              setMfaCode('');
              setError('');
            }}
            className="text-slate-600 hover:underline"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">{t('auth.loginTitle')}</h1>
      <p className="mt-1.5 text-sm text-[#486581]">
        {t('auth.loginSubtitle')}
      </p>

      {notice && (
        <div className="mt-4 rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">
          {notice}
        </div>
      )}

      {(error || linkError) && (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
          {error || linkError}
        </div>
      )}

      {wrongLogin && (
        <div className="mt-3 rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm leading-relaxed text-[#243b53]">
          <p>
            <strong>First time here?</strong>{' '}
            <Link href="/signup" className="font-semibold text-teal-800 underline">
              Create an account
            </Link>{' '}
            first, then open the link we email you.
          </p>
          <p className="mt-1.5">
            <strong>Already have an account?</strong> Use the password you made for MediNexora, not your
            Gmail password. Or press Forgot password.
          </p>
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
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mnx-input mt-1.5"
          />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="mnx-label">
              {t('auth.passwordLabel')}
            </label>
            <Link href="/forgot-password" className="text-xs font-semibold text-teal-800 hover:underline">
              {t('auth.forgotPassword')}
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            wrapperClassName="mt-1.5"
            className="mnx-input"
          />
        </div>

        <TurnstileWidget onToken={handleToken} resetSignal={turnstileReset} />

        <button
          type="submit"
          disabled={loading}
          className="mnx-btn-primary w-full text-base"
        >
          {loading ? t('auth.signingIn') : t('nav.login')}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[#486581]">
        {t('auth.newHere')}{' '}
        <Link href="/signup" className="font-semibold text-teal-800 hover:underline">
          {t('nav.createAccount')}
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-sm text-slate-500">
          Loading login...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
