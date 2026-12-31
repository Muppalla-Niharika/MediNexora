'use client';

import { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';

interface AlertMessage {
  title: string;
  body: string;
}

/**
 * Shows an arriving alert inside the open website as well as in the system
 * notification area, so a reminder is seen even if the device hides pop-ups.
 */
export function AlertPopup() {
  const [alert, setAlert] = useState<AlertMessage | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; title?: unknown; body?: unknown } | null;
      if (data?.type !== 'mnx-alert' || typeof data.title !== 'string' || typeof data.body !== 'string') return;
      setAlert({ title: data.title, body: data.body });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setAlert(null), 15000);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    navigator.serviceWorker.startMessages();
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <div role="status" aria-live="assertive" className="no-print fixed bottom-24 end-4 z-[70] max-w-[calc(100vw-2rem)] lg:bottom-6">
      {alert && (
        <div className="mnx-alert-pop flex w-80 max-w-full items-start gap-3 rounded-2xl border border-teal-200 bg-white p-4 shadow-xl">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" aria-hidden="true" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-slate-900">{alert.title}</p>
            <p className="mt-0.5 text-slate-700">{alert.body}</p>
          </div>
          <button type="button" onClick={() => setAlert(null)} aria-label="Close" className="rounded-lg p-1 text-slate-600 hover:bg-slate-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
