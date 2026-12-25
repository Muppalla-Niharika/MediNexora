'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ShieldPlus } from 'lucide-react';

export function BrandLogo({ href = '/', compact = false }: { href?: string; compact?: boolean }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-2.5 font-semibold tracking-tight text-slate-900 transition hover:opacity-90"
    >
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
        <ShieldPlus className="h-5 w-5" aria-hidden="true" />
      </span>
      {!compact && <span className="text-lg font-bold text-slate-900">Medinexora</span>}
    </Link>
  );
}

export function StorageMeter({
  usedBytes,
  quotaBytes,
  showWarning = true,
}: {
  usedBytes: number;
  quotaBytes: number;
  showWarning?: boolean;
}) {
  const safeQuota = Math.max(quotaBytes, 1);
  const pct = Math.min(100, Math.round((usedBytes / safeQuota) * 100));
  const usedMb = (usedBytes / (1024 * 1024)).toFixed(2);
  const quotaMb = Math.round(safeQuota / (1024 * 1024));
  const isHigh = pct >= 80 && pct < 100;
  const isFull = pct >= 100;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-slate-700">Shared storage pool</span>
        <span className={isFull ? 'font-semibold text-red-700' : isHigh ? 'font-semibold text-amber-700' : 'text-slate-600'}>
          {usedMb} MB / {quotaMb} MB ({pct}%)
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={`h-full rounded-full transition-all ${
            isFull ? 'bg-red-600' : isHigh ? 'bg-amber-500' : 'bg-teal-600'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {showWarning && isFull && (
        <p className="text-xs font-medium text-red-700">
          Your 50 MB shared pool is full. Permanently remove unused items in Recycle Bin to free space.
        </p>
      )}
      {showWarning && isHigh && !isFull && (
        <p className="text-xs font-medium text-amber-800">
          Approaching your 50 MB limit. Items inside the 30-day Recycle Bin also count toward storage.
        </p>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 id="confirm-title" className="text-lg font-semibold text-slate-900">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{message}</p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 ${
              danger ? 'bg-red-700 hover:bg-red-800' : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ServiceWorkerRegistrar() {
  useState(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }
    return null;
  });
  return null;
}
