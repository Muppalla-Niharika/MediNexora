'use client';

import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { BellRing } from 'lucide-react';
import { turnOnReminders } from '@/lib/push/turn-on';

/**
 * Shown on every page while this phone or computer has reminders off. Each browser
 * must ask for permission itself, so logging in alone can never turn them on.
 */
export function ReminderPrompt({ remindersOn }: { remindersOn: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [hidden, setHidden] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  if (done) {
    return (
      <p role="status" className="no-print mb-5 rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm font-medium text-teal-950">
        Reminders are on for this device. A test alert is on its way.
      </p>
    );
  }
  if (remindersOn || hidden || pathname === '/notifications') return null;

  async function turnOn() {
    setBusy(true);
    setProblem('');
    const result = await turnOnReminders();
    if (result) setProblem(result);
    else {
      setDone(true);
      void fetch('/api/push/test', { method: 'POST' }).catch(() => {});
      router.refresh();
    }
    setBusy(false);
  }

  return (
    <section aria-label="Reminders are off" className="no-print mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 flex-1 basis-64 items-start gap-2.5 text-sm">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
          <span>
            <strong className="block">Reminders are off on this device.</strong>
            Turn them on to get medicine alerts here, even when the website is closed.
          </span>
        </p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={turnOn} className="mnx-btn-primary px-4 text-sm">
            Turn on reminders
          </button>
          <button type="button" onClick={() => setHidden(true)} className="mnx-btn-secondary px-4 text-sm">
            Not now
          </button>
        </div>
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-[#b42318]">{problem}</p>}
    </section>
  );
}
