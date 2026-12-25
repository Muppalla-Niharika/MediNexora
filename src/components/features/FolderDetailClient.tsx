'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import JSZip from 'jszip';
import {
  Archive,
  ArrowLeft,
  Download,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  Mail,
  MessageCircle,
  Pencil,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatBytes } from '@/lib/domain/quotas';
import { prepareFileForUpload } from '@/lib/domain/image-compress';
import { createFolderAction, trashFolderAction } from '@/lib/actions/folders';
import { ConfirmDialog } from '@/components/ui/primitives';

export interface SubfolderItem {
  id: string;
  name: string;
  hospital_name: string | null;
  visit_date: string | null;
  notes: string | null;
  fileCount: number;
}

export interface FileItem {
  id: string;
  display_name: string;
  mime_type: string;
  size_bytes: number;
  notes: string | null;
  uploaded_at: string | null;
  created_at: string;
}

export function FolderDetailClient({
  profileId,
  profileName,
  folder,
  parentFolder,
  subfolders,
  files,
}: {
  profileId: string;
  profileName: string;
  folder: {
    id: string;
    name: string;
    depth: number;
    hospital_name: string | null;
    visit_date: string | null;
    notes: string | null;
  };
  parentFolder: { id: string; name: string } | null;
  subfolders: SubfolderItem[];
  files: FileItem[];
}) {
  const router = useRouter();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');
  const [zipBusy, setZipBusy] = useState(false);

  // Subfolder creation (only allowed at depth 1!)
  const [showSubForm, setShowSubForm] = useState(false);
  const [subName, setSubName] = useState('');
  const [subHospital, setSubHospital] = useState('');
  const [subVisitDate, setSubVisitDate] = useState('');
  const [subNotes, setSubNotes] = useState('');

  // Preview modal
  const [preview, setPreview] = useState<{ url: string; mimeType: string; name: string } | null>(null);

  // Edit file modal
  const [editFile, setEditFile] = useState<FileItem | null>(null);
  const [editFileName, setEditFileName] = useState('');
  const [editFileNotes, setEditFileNotes] = useState('');

  // Share modal
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareLabel, setShareLabel] = useState(`${folder.name} records`);
  const [sharePin, setSharePin] = useState('');
  const [shareHours, setShareHours] = useState(24);
  const [shareMaxViews, setShareMaxViews] = useState(10);
  const [createdShareUrl, setCreatedShareUrl] = useState('');
  const [shareBusy, setShareBusy] = useState(false);

  // Delete confirm
  const [trashFileTarget, setTrashFileTarget] = useState<FileItem | null>(null);
  const [trashSubTarget, setTrashSubTarget] = useState<SubfolderItem | null>(null);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleFileUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError('');
    const total = fileList.length;

    try {
      for (let i = 0; i < total; i++) {
        const rawFile = fileList[i];
        if (!rawFile) continue;
        setUploadStatus(`Preparing ${i + 1} of ${total}: ${rawFile.name}...`);
        const { file: readyFile, compressed } = await prepareFileForUpload(rawFile);

        setUploadStatus(
          `Uploading ${i + 1} of ${total}${compressed ? ' (compressed)' : ''}...`,
        );

        // 1. Reserve upload & get short-lived pre-signed PUT URL
        const initRes = await fetch('/api/files/upload-init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            patientProfileId: profileId,
            folderId: folder.id,
            fileName: readyFile.name,
            mimeType: readyFile.type,
            sizeBytes: readyFile.size,
          }),
        });
        const initData = await initRes.json();
        if (!initRes.ok) {
          throw new Error(initData.error || `Failed to prepare upload for ${rawFile.name}`);
        }

        // 2. Upload directly to private storage bucket (bypasses Vercel 4.5 MB body limit!)
        const putRes = await fetch(initData.signedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': readyFile.type },
          body: readyFile,
        });
        if (!putRes.ok) {
          throw new Error(`Upload transfer failed for ${rawFile.name}.`);
        }

        // 3. Server verifies magic bytes & marks file active
        setUploadStatus(`Verifying security signature for ${readyFile.name}...`);
        const confirmRes = await fetch('/api/files/upload-confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId: initData.fileId }),
        });
        const confirmData = await confirmRes.json();
        if (!confirmRes.ok) {
          throw new Error(confirmData.error || `Verification failed for ${rawFile.name}`);
        }
      }
      setUploadStatus(`Uploaded ${total} file${total === 1 ? '' : 's'} securely.`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
      setUploadStatus('');
    } finally {
      setUploading(false);
    }
  }

  async function handlePreview(file: FileItem) {
    setError('');
    const res = await fetch(`/api/files/${file.id}/url`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not open preview.');
      return;
    }
    setPreview({ url: data.url, mimeType: data.mimeType, name: data.displayName });
  }

  async function handleDownload(file: FileItem) {
    setError('');
    const res = await fetch(`/api/files/${file.id}/url?download=1`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Could not download file.');
      return;
    }
    window.open(data.url, '_blank', 'noopener,noreferrer');
  }

  async function handleDownloadZip(targetFiles: FileItem[]) {
    if (targetFiles.length === 0) return;
    setZipBusy(true);
    setError('');
    const missingFiles: string[] = [];
    const usedNames = new Map<string, number>();

    function uniqueEntryName(original: string): string {
      const count = usedNames.get(original) ?? 0;
      usedNames.set(original, count + 1);
      if (count === 0) return original;
      const dotIdx = original.lastIndexOf('.');
      if (dotIdx <= 0) return `${original} (${count + 1})`;
      return `${original.slice(0, dotIdx)} (${count + 1})${original.slice(dotIdx)}`;
    }

    try {
      const zip = new JSZip();
      let addedCount = 0;

      for (const f of targetFiles) {
        try {
          const res = await fetch(`/api/files/${f.id}/url`);
          const data = await res.json();
          if (!res.ok || !data?.url) {
            missingFiles.push(f.display_name);
            continue;
          }
          const blobRes = await fetch(data.url);
          if (!blobRes.ok) {
            missingFiles.push(f.display_name);
            continue;
          }
          const buf = await blobRes.arrayBuffer();
          zip.file(uniqueEntryName(f.display_name), buf);
          addedCount += 1;
        } catch {
          missingFiles.push(f.display_name);
        }
      }

      if (addedCount === 0) {
        setError('None of the selected files could be downloaded. Please try again.');
        return;
      }

      if (missingFiles.length > 0) {
        zip.file(
          '_MISSING_FILES.txt',
          `The following files could not be included in this archive:\n${missingFiles.map((n) => `- ${n}`).join('\n')}\n`,
        );
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${folder.name.replace(/[^a-z0-9-_]+/gi, '_')}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      if (missingFiles.length > 0) {
        setError(
          `ZIP created with ${addedCount} file(s), but ${missingFiles.length} file(s) could not be fetched: ${missingFiles.join(', ')}. See _MISSING_FILES.txt inside the archive.`,
        );
      }
    } catch {
      setError('Could not build ZIP file in browser.');
    } finally {
      setZipBusy(false);
    }
  }

  async function handleCreateSubfolder(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await createFolderAction(profileId, {
      name: subName,
      parentFolderId: folder.id,
      hospitalName: subHospital,
      visitDate: subVisitDate,
      notes: subNotes,
    });
    if (res.error) {
      setError(res.error);
      return;
    }
    setSubName('');
    setSubHospital('');
    setSubVisitDate('');
    setSubNotes('');
    setShowSubForm(false);
    router.refresh();
  }

  async function handleUpdateFile(e: React.FormEvent) {
    e.preventDefault();
    if (!editFile) return;
    const res = await fetch(`/api/files/${editFile.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update',
        displayName: editFileName,
        notes: editFileNotes,
      }),
    });
    if (!res.ok) {
      setError('Could not update file details.');
      return;
    }
    setEditFile(null);
    router.refresh();
  }

  async function handleTrashFile() {
    if (!trashFileTarget) return;
    await fetch(`/api/files/${trashFileTarget.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'trash' }),
    });
    setTrashFileTarget(null);
    setSelectedIds((prev) => prev.filter((id) => id !== trashFileTarget.id));
    router.refresh();
  }

  async function handleTrashSubfolder() {
    if (!trashSubTarget) return;
    await trashFolderAction(trashSubTarget.id);
    setTrashSubTarget(null);
    router.refresh();
  }

  async function handleCreateShareLink(e: React.FormEvent) {
    e.preventDefault();
    const ids = selectedIds.length > 0 ? selectedIds : files.map((f) => f.id);
    if (ids.length === 0) {
      setError('Select at least one file to share.');
      return;
    }
    setShareBusy(true);
    setError('');
    try {
      const res = await fetch('/api/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientProfileId: profileId,
          label: shareLabel,
          fileIds: ids,
          expiresInHours: shareHours,
          maxViews: shareMaxViews,
          pin: sharePin,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not create sharing link.');
        return;
      }
      setCreatedShareUrl(data.shareUrl);
    } finally {
      setShareBusy(false);
    }
  }

  const activeSelectionFiles = files.filter((f) => selectedIds.includes(f.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href={parentFolder ? `/folders/${parentFolder.id}` : '/folders'}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-800 hover:underline"
          >
            <ArrowLeft className="h-4 w-4" />
            {parentFolder ? `Back to ${parentFolder.name}` : 'All Medical Folders'}
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">{folder.name}</h1>
          <p className="text-sm text-slate-600">
            Profile: <strong>{profileName}</strong>
            {folder.hospital_name ? ` · ${folder.hospital_name}` : ''}
            {folder.visit_date ? ` · Visit: ${folder.visit_date}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {folder.depth === 1 && (
            <button
              type="button"
              onClick={() => setShowSubForm((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              <FolderPlus className="h-4 w-4" />
              Add Hospital / Visit
            </button>
          )}
          {files.length > 0 && (
            <>
              <button
                type="button"
                disabled={zipBusy}
                onClick={() => handleDownloadZip(activeSelectionFiles.length > 0 ? activeSelectionFiles : files)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
              >
                <Archive className="h-4 w-4" />
                {zipBusy
                  ? 'Creating ZIP...'
                  : activeSelectionFiles.length > 0
                    ? `Download ${activeSelectionFiles.length} ZIP`
                    : 'Download folder ZIP'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedShareUrl('');
                  setShowShareModal(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Share2 className="h-4 w-4" />
                Share securely
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {uploadStatus && (
        <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {uploadStatus}
        </div>
      )}

      {/* Subfolder form (Level 2 only) */}
      {showSubForm && folder.depth === 1 && (
        <form
          onSubmit={handleCreateSubfolder}
          className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/50 p-5"
        >
          <h2 className="text-base font-semibold text-slate-900">
            New Hospital / Visit Subfolder inside {folder.name}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="e.g., Apollo Hospital — Dec 2026"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
            <input
              value={subHospital}
              onChange={(e) => setSubHospital(e.target.value)}
              placeholder="Hospital name (optional)"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
            <input
              type="date"
              value={subVisitDate}
              onChange={(e) => setSubVisitDate(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
            <input
              value={subNotes}
              onChange={(e) => setSubNotes(e.target.value)}
              placeholder="Visit notes (optional)"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
              Create subfolder
            </button>
            <button type="button" onClick={() => setShowSubForm(false)} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Subfolders List */}
      {subfolders.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Hospital / Visit Subfolders</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {subfolders.map((sub) => (
              <div
                key={sub.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4"
              >
                <Link href={`/folders/${sub.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <Folder className="h-6 w-6 shrink-0 text-teal-700" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{sub.name}</p>
                    <p className="text-xs text-slate-500">
                      {sub.visit_date ? `${sub.visit_date} · ` : ''}
                      {sub.fileCount} file{sub.fileCount === 1 ? '' : 's'}
                    </p>
                  </div>
                </Link>
                <button
                  type="button"
                  aria-label={`Delete ${sub.name}`}
                  onClick={() => setTrashSubTarget(sub)}
                  className="rounded-lg p-2 text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Multi-file Upload Zone */}
      <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/40 p-6 text-center transition hover:bg-teal-50">
        <Upload className="h-8 w-8 text-teal-700" />
        <span className="mt-2 text-base font-semibold text-slate-900">
          {uploading ? 'Uploading securely...' : `Upload medical documents to ${folder.name}`}
        </span>
        <span className="mt-1 text-xs text-slate-600">
          Profile: <strong>{profileName}</strong> · PDF (max 10 MB), JPG/JPEG/PNG/WebP (auto-compressed, max 5 MB)
        </span>
        <input
          type="file"
          multiple
          disabled={uploading}
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          onChange={(e) => {
            handleFileUpload(e.target.files);
            e.target.value = '';
          }}
          className="sr-only"
        />
      </label>

      {/* Files List */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          Documents ({files.length})
        </h2>
        {files.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
            No files uploaded inside this folder yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {files.map((file) => {
              const checked = selectedIds.includes(file.id);
              return (
                <div
                  key={file.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-4 ${
                    checked ? 'border-teal-400 bg-teal-50/30' : 'border-slate-200'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(file.id)}
                      aria-label={`Select ${file.display_name}`}
                      className="h-4 w-4 rounded accent-teal-700"
                    />
                    <FileText className="h-5 w-5 shrink-0 text-teal-700" />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-900">{file.display_name}</p>
                      <p className="text-xs text-slate-500">
                        {formatBytes(file.size_bytes)} · Uploaded{' '}
                        {new Date(file.uploaded_at || file.created_at).toLocaleDateString('en-IN')}
                      </p>
                      {file.notes && <p className="mt-0.5 text-xs text-slate-600">{file.notes}</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handlePreview(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownload(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename ${file.display_name}`}
                      onClick={() => {
                        setEditFile(file);
                        setEditFileName(file.display_name);
                        setEditFileNotes(file.notes ?? '');
                      }}
                      className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${file.display_name}`}
                      onClick={() => setTrashFileTarget(file)}
                      className="rounded-lg p-1.5 text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Preview Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4">
          <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <p className="truncate font-semibold text-slate-900">{preview.name}</p>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg p-2 hover:bg-slate-100"
                aria-label="Close preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4">
              {preview.mimeType === 'application/pdf' ? (
                <iframe
                  src={preview.url}
                  title={preview.name}
                  className="h-full w-full rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={preview.url}
                  alt={preview.name}
                  className="mx-auto max-h-full rounded-lg object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Rename / Notes Modal */}
      {editFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleUpdateFile} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">Edit file details</h2>
            <div>
              <label className="block text-sm font-medium text-slate-800">File name</label>
              <input
                required
                value={editFileName}
                onChange={(e) => setEditFileName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Notes</label>
              <textarea
                rows={3}
                value={editFileNotes}
                onChange={(e) => setEditFileNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditFile(null)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Secure Share Modal */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Create private sharing link</h2>
              <button type="button" onClick={() => setShowShareModal(false)} className="rounded-lg p-1.5 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            {createdShareUrl ? (
              <div className="mt-4 space-y-4">
                <p className="text-sm text-slate-600">
                  Your private link is ready. It requires a click to unlock (so messaging link
                  previews cannot consume view limits) and can be revoked anytime.
                </p>
                <input
                  readOnly
                  value={createdShareUrl}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(createdShareUrl)}
                    className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Copy link
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(`Private medical records shared via Medinexora: ${createdShareUrl}`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-900"
                  >
                    <MessageCircle className="h-4 w-4" /> WhatsApp
                  </a>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(shareLabel)}&body=${encodeURIComponent(`Private medical documents link: ${createdShareUrl}`)}`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800"
                  >
                    <Mail className="h-4 w-4" /> Gmail / Email
                  </a>
                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                    <button
                      type="button"
                      onClick={() => navigator.share({ title: shareLabel, url: createdShareUrl }).catch(() => {})}
                      className="rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-800"
                    >
                      Device Share
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateShareLink} className="mt-4 space-y-4">
                <p className="text-xs text-slate-500">
                  Sharing{' '}
                  <strong>
                    {activeSelectionFiles.length > 0 ? activeSelectionFiles.length : files.length}
                  </strong>{' '}
                  file(s) from <strong>{profileName}</strong>.
                </p>
                <div>
                  <label className="block text-sm font-medium text-slate-800">Label</label>
                  <input
                    required
                    value={shareLabel}
                    onChange={(e) => setShareLabel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Expires in (hours)</label>
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={shareHours}
                      onChange={(e) => setShareHours(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Max views</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={shareMaxViews}
                      onChange={(e) => setShareMaxViews(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Optional PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      placeholder="4–8 digits"
                      value={sharePin}
                      onChange={(e) => setSharePin(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={shareBusy}
                  className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  {shareBusy ? 'Creating link...' : 'Generate private link'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(trashFileTarget)}
        title="Move file to Recycle Bin?"
        message={`"${trashFileTarget?.display_name}" will stay in your Recycle Bin for 30 days and can be restored or downloaded anytime.`}
        confirmLabel="Move to Recycle Bin"
        danger
        onCancel={() => setTrashFileTarget(null)}
        onConfirm={handleTrashFile}
      />

      <ConfirmDialog
        open={Boolean(trashSubTarget)}
        title="Move hospital/visit subfolder to Recycle Bin?"
        message={`"${trashSubTarget?.name}" and its files will remain recoverable for 30 days.`}
        confirmLabel="Move to Recycle Bin"
        danger
        onCancel={() => setTrashSubTarget(null)}
        onConfirm={handleTrashSubfolder}
      />
    </div>
  );
}
