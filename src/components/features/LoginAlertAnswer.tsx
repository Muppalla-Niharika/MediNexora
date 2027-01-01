'use client';

import { useState } from 'react';
import Link from 'next/link';

export function LoginAlertAnswer({
  token,
  deviceLabel,
  alreadyDisconnected,
  initialAnswer,
}: {
  token: string;
  deviceLabel: string;
  alreadyDisconnected: boolean;
  initialAnswer: 'yes' | 'no' | null;
}) {
  const [answer, setAnswer] = useState(initialAnswer);
  const [disconnected, setDisconnected] = useState(alreadyDisconnected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Opening the email link never disconnects anything by itself: mail apps open links to scan them.
  async function disconnect() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setDisconnected(true);
      else setError(data.error || 'Please try again.');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (answer === 'yes') {
    return (
      <>
        <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">Great, thank you</h1>
        <p className="mt-3 text-base leading-relaxed text-[#334e68]">
          That login on <strong>{deviceLabel}</strong> was you. Nothing else to do.
        </p>
        <Link href="/dashboard" className="mnx-btn-primary mt-6 w-full text-base">
          Open MediNexora
        </Link>
      </>
    );
  }

  if (disconnected) {
    return (
      <>
        <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">That device is disconnected</h1>
        <p className="mt-3 text-base leading-relaxed text-[#334e68]">
          <strong>{deviceLabel}</strong> can no longer open your account. If it was not you, someone may
          know your password, so change it now.
        </p>
        <Link href="/forgot-password" className="mnx-btn-primary mt-6 w-full text-base">
          Change my password
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">
        {answer === 'no' ? 'Disconnect this device?' : 'Was this you?'}
      </h1>
      <p className="mt-3 text-base leading-relaxed text-[#334e68]">
        Someone logged in to your account on <strong>{deviceLabel}</strong>.
      </p>
      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
          {error}
        </div>
      )}
      <div className="mt-6 space-y-3">
        <button
          type="button"
          onClick={disconnect}
          disabled={busy}
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[#b42318] px-4 text-base font-semibold text-white hover:bg-[#912018] disabled:opacity-60"
        >
          {busy ? 'Disconnecting…' : 'No, it’s not me. Disconnect it'}
        </button>
        <button type="button" onClick={() => setAnswer('yes')} disabled={busy} className="mnx-btn-secondary w-full text-base">
          Yes, it’s me
        </button>
      </div>
    </>
  );
}
