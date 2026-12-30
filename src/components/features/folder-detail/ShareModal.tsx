'use client';

import { useState } from 'react';
import { Check, Mail, MessageCircle, X } from 'lucide-react';

export function ShareDocumentsModal({
  open,
  profileName,
  fileCount,
  shareLabel,
  shareHours,
  shareMaxViews,
  sharePin,
  createdShareUrl,
  shareBusy,
  onLabelChange,
  onHoursChange,
  onMaxViewsChange,
  onPinChange,
  onSubmit,
  onClose,
}: {
  open: boolean;
  profileName: string;
  fileCount: number;
  shareLabel: string;
  shareHours: number;
  shareMaxViews: number;
  sharePin: string;
  createdShareUrl: string;
  shareBusy: boolean;
  onLabelChange: (v: string) => void;
  onHoursChange: (v: number) => void;
  onMaxViewsChange: (v: number) => void;
  onPinChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1f33]/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="share-modal-title" className="text-lg font-semibold text-[#102a43]">
            Create private sharing link
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-lg p-1.5 text-[#486581] hover:bg-[#f1ede6]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {createdShareUrl ? (
          <div className="mt-4 space-y-4">
            <p className="text-sm leading-relaxed text-[#486581]">
              Your private link is ready. It requires a click to unlock (so messaging link previews
              cannot consume view limits) and can be revoked anytime in Settings.
            </p>
            <input
              readOnly
              value={createdShareUrl}
              aria-label="Generated private share link"
              className="w-full rounded-xl border border-[#d9d2c5] bg-[#faf8f4] px-3 py-2 font-mono text-xs text-[#102a43]"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(createdShareUrl).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#102a43] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1d3e5e]"
              >
                {copied && <Check className="h-4 w-4" aria-hidden="true" />}
                {copied ? 'Copied!' : 'Copy link'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Private medical records shared via MediNexora: ${createdShareUrl}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-900 hover:bg-emerald-100"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(shareLabel)}&body=${encodeURIComponent(`Private medical documents link: ${createdShareUrl}`)}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2 text-sm font-medium text-[#102a43] hover:bg-[#f8f6f2]"
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                Gmail / Email
              </a>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                <button
                  type="button"
                  onClick={() =>
                    navigator.share({ title: shareLabel, url: createdShareUrl }).catch(() => {})
                  }
                  className="rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2 text-sm font-medium text-[#102a43] hover:bg-[#f8f6f2]"
                >
                  Device Share
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <p className="text-xs text-[#486581]">
              Sharing <strong>{fileCount}</strong> file(s) from <strong>{profileName}</strong>.
            </p>
            <div>
              <label htmlFor="share-label" className="block text-sm font-medium text-[#334e68]">
                Label
              </label>
              <input
                id="share-label"
                required
                value={shareLabel}
                onChange={(e) => onLabelChange(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="share-hours" className="block text-xs font-medium text-[#334e68]">
                  Expires in (hours)
                </label>
                <input
                  id="share-hours"
                  type="number"
                  min={1}
                  max={168}
                  value={shareHours}
                  onChange={(e) => onHoursChange(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="share-views" className="block text-xs font-medium text-[#334e68]">
                  Max views
                </label>
                <input
                  id="share-views"
                  type="number"
                  min={1}
                  max={50}
                  value={shareMaxViews}
                  onChange={(e) => onMaxViewsChange(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="share-pin-input" className="block text-xs font-medium text-[#334e68]">
                  Optional PIN
                </label>
                <input
                  id="share-pin-input"
                  type="password"
                  inputMode="numeric"
                  placeholder="4–8 digits"
                  value={sharePin}
                  onChange={(e) => onPinChange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={shareBusy}
              className="w-full rounded-xl bg-[#102a43] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d3e5e] disabled:opacity-60"
            >
              {shareBusy ? 'Creating link...' : 'Generate private link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
