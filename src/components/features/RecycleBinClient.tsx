'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, FileText, Folder, RotateCcw, Trash2 } from 'lucide-react';
import { formatBytes, getDaysRemaining } from '@/lib/domain/quotas';
import { permanentlyDeleteFolderAction, restoreFolderAction } from '@/lib/actions/folders';
import { ConfirmDialog, PageHeader, StorageMeter } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';

export interface TrashedFolder {
  id: string;
  name: string;
  purge_after: string | null;
  trashed_at: string | null;
}

export interface TrashedFile {
  id: string;
  display_name: string;
  size_bytes: number;
  mime_type: string;
  purge_after: string | null;
  trashed_at: string | null;
}

export function RecycleBinClient({
  folders,
  files,
  usedBytes,
  quotaBytes,
}: {
  folders: TrashedFolder[];
  files: TrashedFile[];
  usedBytes: number;
  quotaBytes: number;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [permTarget, setPermTarget] = useState<{ kind: 'file' | 'folder'; id: string; name: string } | null>(null);
  const [error, setError] = useState('');

  async function downloadFile(fileId: string) {
    setError('');
    const res = await fetch(`/api/files/${fileId}/url?download=1`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not download file.');
      return;
    }
    window.open(data.url, '_blank', 'noopener,noreferrer');
  }

  async function restoreFile(fileId: string) {
    setBusyId(fileId);
    const res = await fetch(`/api/files/${fileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'restore' }),
    });
    setBusyId(null);
    if (!res.ok) setError('Could not restore file.');
    router.refresh();
  }

  async function restoreFolder(folderId: string) {
    setBusyId(folderId);
    await restoreFolderAction(folderId);
    setBusyId(null);
    router.refresh();
  }

  async function handlePermanentDelete() {
    if (!permTarget) return;
    setBusyId(permTarget.id);
    if (permTarget.kind === 'file') {
      await fetch(`/api/files/${permTarget.id}`, { method: 'DELETE' });
    } else {
      await permanentlyDeleteFolderAction(permTarget.id);
    }
    setBusyId(null);
    setPermTarget(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('recycleBin.eyebrow')}
        title={t('recycleBin.title')}
        description="Deleted files and folders remain here for 30 days before automatic permanent deletion. You can restore or download them anytime during that window."
      />

      <div className="rounded-2xl border border-[#e4dfd5] bg-white p-5">
        <StorageMeter usedBytes={usedBytes} quotaBytes={quotaBytes} />
        <p className="mt-2 text-xs text-[#486581]">
          Items in the Recycle Bin still count toward your 50 MB shared account quota until
          permanently deleted.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">
          {error}
        </div>
      )}

      {folders.length === 0 && files.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#d9d2c5] bg-white p-10 text-center">
          <Trash2 className="mx-auto h-10 w-10 text-[#829ab1]" />
          <p className="mt-3 text-base font-medium text-[#102a43]">{t('recycleBin.empty')}</p>
          <p className="mt-1 text-sm text-[#486581]">Deleted files and folders appear here for 30 days so you can restore them anytime.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {folders.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-[#102a43]">Deleted Folders</h2>
              {folders.map((folder) => {
                const daysLeft = getDaysRemaining(folder.purge_after);
                return (
                  <div
                    key={folder.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4dfd5] bg-white p-4"
                  >
                    <div className="flex items-center gap-3">
                      <Folder className="h-6 w-6 text-[#486581]" />
                      <div>
                        <p className="font-semibold text-[#102a43]">{folder.name}</p>
                        <p className="text-xs font-medium text-amber-800">
                          {daysLeft} day{daysLeft === 1 ? '' : 's'} left before permanent deletion
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === folder.id}
                        onClick={() => restoreFolder(folder.id)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-teal-300 bg-[#eefaf7] px-3.5 py-2 text-sm font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <RotateCcw className="h-4 w-4" /> {t('common.restore')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === folder.id}
                        onClick={() => setPermTarget({ kind: 'folder', id: folder.id, name: folder.name })}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3.5 py-2 text-sm font-medium text-[#b42318] hover:bg-red-100"
                      >
                        <Trash2 className="h-4 w-4" /> {t('recycleBin.deleteForever')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}

          {files.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-[#102a43]">Deleted Files</h2>
              {files.map((file) => {
                const daysLeft = getDaysRemaining(file.purge_after);
                return (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4dfd5] bg-white p-4"
                  >
                    <div className="flex items-center gap-3">
                      <FileText className="h-6 w-6 text-[#486581]" />
                      <div>
                        <p className="font-semibold text-[#102a43]">{file.display_name}</p>
                        <p className="text-xs text-[#486581]">
                          {formatBytes(file.size_bytes)} ·{' '}
                          <span className="font-medium text-amber-800">
                            {daysLeft} day{daysLeft === 1 ? '' : 's'} remaining
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => downloadFile(file.id)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-3.5 py-2 text-sm font-medium text-[#102a43] hover:bg-[#f1ede6]"
                      >
                        <Download className="h-4 w-4" /> Download
                      </button>
                      <button
                        type="button"
                        disabled={busyId === file.id}
                        onClick={() => restoreFile(file.id)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-teal-300 bg-[#eefaf7] px-3.5 py-2 text-sm font-medium text-teal-900 hover:bg-teal-100"
                      >
                        <RotateCcw className="h-4 w-4" /> {t('common.restore')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === file.id}
                        onClick={() => setPermTarget({ kind: 'file', id: file.id, name: file.display_name })}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-[#fef3f2] px-3.5 py-2 text-sm font-medium text-[#b42318] hover:bg-red-100"
                      >
                        <Trash2 className="h-4 w-4" /> {t('recycleBin.deleteForever')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(permTarget)}
        title="Permanently delete item?"
        message={`"${permTarget?.name}" will be permanently deleted from storage and cannot be recovered.`}
        confirmLabel="Delete permanently"
        danger
        busy={Boolean(busyId)}
        onCancel={() => setPermTarget(null)}
        onConfirm={handlePermanentDelete}
      />
    </div>
  );
}
