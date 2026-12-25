'use client';

import { use, useState } from 'react';
import { Download, Eye, FileText, Lock, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '@/components/ui/primitives';
import { formatBytes } from '@/lib/domain/quotas';

interface SharedFile {
  id: string;
  displayName: string;
  mimeType: string;
  sizeBytes: number;
  viewUrl: string;
  downloadUrl: string;
}

export default function PublicSharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [pin, setPin] = useState('');
  const [pinRequired, setPinRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [unlocked, setUnlocked] = useState<{
    label: string;
    expiresAt: string;
    remainingViews: number;
    files: SharedFile[];
  } | null>(null);

  async function unlockShare(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/shares/public/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.pinRequired) {
          setPinRequired(true);
        }
        setError(data.error || 'Could not open shared documents.');
        return;
      }
      setUnlocked(data);
    } catch {
      setError('Network error while unlocking documents.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
          <BrandLogo href="/" />
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800">
            <ShieldCheck className="h-4 w-4" />
            Private Temporary Share
          </span>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-3xl px-4 py-12">
        {!unlocked ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-2xl font-bold text-slate-900">
              View shared medical documents
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              For patient privacy, documents open only when you click the button below (preventing
              messaging link previews from consuming view limits).
            </p>

            <form onSubmit={unlockShare} className="mt-6 space-y-4">
              {pinRequired && (
                <div>
                  <label htmlFor="share-pin" className="block text-sm font-medium text-slate-800">
                    Enter access PIN
                  </label>
                  <input
                    id="share-pin"
                    type="password"
                    inputMode="numeric"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="4 to 8 digit PIN"
                    required
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-4 py-2.5 text-base"
                  />
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-teal-700 px-5 py-3 text-base font-semibold text-white hover:bg-teal-800 disabled:opacity-60 sm:w-auto"
              >
                {loading ? 'Unlocking...' : pinRequired ? 'Unlock with PIN' : 'Open shared documents'}
              </button>
            </form>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <h1 className="text-2xl font-bold text-slate-900">{unlocked.label}</h1>
              <p className="mt-1 text-sm text-slate-600">
                Expires: {new Date(unlocked.expiresAt).toLocaleString('en-IN')} (
                {Intl.DateTimeFormat().resolvedOptions().timeZone}) · Remaining views:{' '}
                {unlocked.remainingViews}
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Temporary download links expire after 3 minutes for security. Patient-entered records
                should be verified clinically.
              </p>
            </div>

            <div className="space-y-3">
              {unlocked.files.map((file) => (
                <div
                  key={file.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4"
                >
                  <div className="flex items-center gap-3">
                    <FileText className="h-6 w-6 text-teal-700" />
                    <div>
                      <p className="font-medium text-slate-900">{file.displayName}</p>
                      <p className="text-xs text-slate-500">
                        {file.mimeType} · {formatBytes(file.sizeBytes)}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <a
                      href={file.viewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Eye className="h-4 w-4" />
                      Preview
                    </a>
                    <a
                      href={file.downloadUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                    >
                      <Download className="h-4 w-4" />
                      Download
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
