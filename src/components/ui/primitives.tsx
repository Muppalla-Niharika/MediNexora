'use client';

import Link from 'next/link';
import { useState } from 'react';
import { type LucideIcon } from 'lucide-react';

export function BrandLogo({
  href = '/',
  compact = false,
  showTagline = false,
  inverted = false,
  size = 'default',
  variant = 'inline',
}: {
  href?: string;
  compact?: boolean;
  showTagline?: boolean;
  inverted?: boolean;
  size?: 'default' | 'lg';
  variant?: 'inline' | 'full';
}) {
  if (variant === 'full') {
    return (
      <Link
        href={href}
        aria-label="Medinexora Health Vault — Home"
        className={`inline-flex shrink-0 items-center transition hover:opacity-90 ${
          inverted ? 'rounded-xl bg-white px-2.5 py-1.5 shadow-xs' : ''
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static local PNG avoids image optimizer quota */}
        <img
          src="/images/medinexora-logo.png"
          alt="Medinexora Health Vault"
          width={977}
          height={662}
          className={size === 'lg' ? 'h-16 w-auto object-contain' : 'h-12 w-auto object-contain'}
        />
      </Link>
    );
  }

  const isLarge = size === 'lg';

  return (
    <Link
      href={href}
      aria-label="Medinexora — Home"
      className={`inline-flex shrink-0 items-center transition hover:opacity-90 ${
        isLarge ? 'gap-2 sm:gap-3' : 'gap-2.5'
      } ${inverted ? 'text-white' : 'text-[#102a43]'}`}
    >
      <span
        className={`inline-flex shrink-0 items-center justify-center ${
          inverted ? 'rounded-xl bg-white px-1.5 py-1 shadow-xs' : ''
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- static local PNG avoids image optimizer quota */}
        <img
          src="/images/medinexora-emblem.png"
          alt=""
          width={325}
          height={460}
          className={`w-auto object-contain ${isLarge ? 'h-9 sm:h-11' : 'h-8'}`}
        />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={`font-bold tracking-tight ${
              isLarge ? 'text-[1.18rem] sm:text-[26px]' : 'text-lg'
            } ${inverted ? 'text-white' : 'text-[#0b2e59]'}`}
          >
            MediNexora
          </span>
          {showTagline && (
            <span
              className={`mt-1 text-[11px] font-medium ${
                inverted ? 'text-slate-300' : 'text-[#486581]'
              }`}
            >
              Never lose a report. Never miss a dose.
            </span>
          )}
        </span>
      )}
    </Link>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#e4dfd5] pb-5">
      <div className="min-w-0 max-w-2xl">
        {eyebrow && (
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-800">{eyebrow}</p>
        )}
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#102a43] sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-sm leading-relaxed text-[#486581]">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  action,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-[#e4dfd5] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,67,0.04)] sm:p-6 ${className}`}
    >
      {(title || description || action) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-base font-semibold text-[#102a43]">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-[#486581]">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

const BADGE_STYLES: Record<string, string> = {
  teal: 'bg-[#eefaf7] text-teal-900 border-teal-200',
  navy: 'bg-[#e6eef5] text-[#102a43] border-[#c6d6e6]',
  amber: 'bg-amber-50 text-amber-900 border-amber-200',
  danger: 'bg-[#fef3f2] text-[#b42318] border-red-200',
  neutral: 'bg-[#f1ede6] text-[#334e68] border-[#e4dfd5]',
};

export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: 'teal' | 'navy' | 'amber' | 'danger' | 'neutral';
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        BADGE_STYLES[tone] ?? BADGE_STYLES.neutral
      }`}
    >
      {children}
    </span>
  );
}

export function StatCard({
  href,
  label,
  value,
  hint,
  icon: Icon,
  toneClass = 'bg-[#eefaf7] text-teal-800',
}: {
  href: string;
  label: string;
  value: string;
  hint?: string;
  icon: LucideIcon;
  toneClass?: string;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col justify-between rounded-2xl border border-[#e4dfd5] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,67,0.04)] transition hover:-translate-y-0.5 hover:border-teal-600/40 hover:shadow-[0_6px_18px_rgba(16,42,67,0.07)]"
    >
      <div className="flex items-start justify-between gap-3">
        <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="text-xs font-semibold text-[#486581] opacity-0 transition group-hover:text-teal-800 group-hover:opacity-100">
          Open →
        </span>
      </div>
      <div className="mt-4">
        <h2 className="text-sm font-medium text-[#486581]">{label}</h2>
        <p className="mt-1 text-lg font-bold tracking-tight text-[#102a43] group-hover:text-teal-900">
          {value}
        </p>
        {hint && <p className="mt-1 text-xs text-[#627d98]">{hint}</p>}
      </div>
    </Link>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[#d9d2c5] bg-[#faf8f4] px-6 py-8 text-center">
      <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f1ede6] text-[#486581]">
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="mt-3 text-sm font-semibold text-[#102a43]">{title}</p>
      {description && <p className="mx-auto mt-1 max-w-sm text-xs text-[#486581]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

const NOTICE_STYLES: Record<string, string> = {
  info: 'border-[#c6d6e6] bg-[#f2f6fa] text-[#102a43]',
  success: 'border-teal-200 bg-[#eefaf7] text-teal-950',
  warning: 'border-amber-200 bg-amber-50 text-amber-950',
  danger: 'border-red-200 bg-[#fef3f2] text-[#b42318]',
};

export function NoticeBanner({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${
        NOTICE_STYLES[tone] ?? NOTICE_STYLES.info
      }`}
    >
      {title && <p className="font-semibold">{title}</p>}
      <div className={title ? 'mt-0.5 text-xs sm:text-sm' : ''}>{children}</div>
    </div>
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
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-[#334e68]">Shared storage pool</span>
        <span
          className={
            isFull
              ? 'font-semibold text-[#b42318]'
              : isHigh
                ? 'font-semibold text-amber-800'
                : 'font-medium text-[#486581]'
          }
        >
          {usedMb} MB / {quotaMb} MB ({pct}%)
        </span>
      </div>
      <div
        className="h-2.5 w-full overflow-hidden rounded-full bg-[#e4dfd5]"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full transition-all ${
            isFull ? 'bg-[#b42318]' : isHigh ? 'bg-amber-500' : 'bg-teal-700'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {showWarning && isFull && (
        <p className="text-xs font-medium text-[#b42318]">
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1f33]/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-2xl">
        <h2 id="confirm-title" className="text-lg font-semibold text-[#102a43]">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[#486581]">{message}</p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-[#d9d2c5] bg-white px-4 py-2.5 text-sm font-medium text-[#334e68] hover:bg-[#f8f6f2]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 ${
              danger ? 'bg-[#b42318] hover:bg-[#912018]' : 'bg-[#102a43] hover:bg-[#1d3e5e]'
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
