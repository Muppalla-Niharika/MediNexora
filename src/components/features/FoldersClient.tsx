'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileText, Folder, FolderPlus, Pencil, Search, Trash2 } from 'lucide-react';
import { createFolderAction, trashFolderAction, updateFolderAction } from '@/lib/actions/folders';
import { ConfirmDialog, PageHeader } from '@/components/ui/primitives';

export interface FolderSummary {
  id: string;
  name: string;
  notes: string | null;
  created_at: string;
  subfolderCount: number;
  fileCount: number;
}

export interface FileSearchHit {
  id: string;
  folder_id: string;
  display_name: string;
  notes: string | null;
  folder_name: string;
}

export function FoldersClient({
  profileId,
  profileName,
  folders,
  searchableFiles,
}: {
  profileId: string;
  profileName: string;
  folders: FolderSummary[];
  searchableFiles: FileSearchHit[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [editing, setEditing] = useState<FolderSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [trashTarget, setTrashTarget] = useState<FolderSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const q = query.trim().toLowerCase();
  const filteredFolders = useMemo(
    () =>
      q
        ? folders.filter(
            (f) => f.name.toLowerCase().includes(q) || (f.notes ?? '').toLowerCase().includes(q),
          )
        : folders,
    [folders, q],
  );

  const fileHits = useMemo(
    () =>
      q
        ? searchableFiles.filter(
            (f) =>
              f.display_name.toLowerCase().includes(q) ||
              (f.notes ?? '').toLowerCase().includes(q) ||
              f.folder_name.toLowerCase().includes(q),
          )
        : [],
    [searchableFiles, q],
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const res = await createFolderAction(profileId, { name: newName, notes: newNotes });
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setNewName('');
    setNewNotes('');
    setCreating(false);
    router.refresh();
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setError('');
    const res = await updateFolderAction(editing.id, { name: editName, notes: editNotes });
    setBusy(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setEditing(null);
    router.refresh();
  }

  async function handleTrash() {
    if (!trashTarget) return;
    setBusy(true);
    await trashFolderAction(trashTarget.id);
    setBusy(false);
    setTrashTarget(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Medical Locker"
        title="Medical Folders"
        description={
          <>
            Organizing records for <strong>{profileName}</strong> · Up to 2 levels: Health Issue →
            Hospital / Visit
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-[#102a43] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d3e5e]"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            New health folder
          </button>
        }
      />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {creating && (
        <form
          onSubmit={handleCreate}
          className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/50 p-5"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Create Health Issue Folder for {profileName}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g., Migraine, Fever, Dental Treatment"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
            <input
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="Optional short note"
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Creating...' : 'Create folder'}
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Search across folders and files */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-3 left-3.5 h-5 w-5 text-slate-400" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search health folders, hospital subfolders, or medical files..."
          className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-4 pl-11 text-base"
        />
      </div>

      {q && fileHits.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-800">Matching files ({fileHits.length})</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {fileHits.slice(0, 12).map((hit) => (
              <li key={hit.id} className="flex items-center justify-between py-2.5 text-sm">
                <div className="flex items-center gap-2.5">
                  <FileText className="h-4 w-4 text-teal-700" />
                  <span className="font-medium text-slate-900">{hit.display_name}</span>
                  <span className="text-xs text-slate-500">in {hit.folder_name}</span>
                </div>
                <Link href={`/folders/${hit.folder_id}`} className="text-xs font-semibold text-teal-800 hover:underline">
                  Open folder
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {filteredFolders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Folder className="mx-auto h-10 w-10 text-slate-400" />
          <p className="mt-3 text-base font-medium text-slate-800">
            {q ? 'No folders matched your search.' : 'No medical folders yet.'}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Create folders such as Migraine, Fever, Dental Treatment, or Skin Allergy.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFolders.map((folder) => (
            <div
              key={folder.id}
              className="flex flex-col justify-between rounded-2xl border border-[#e4dfd5] bg-white p-5 shadow-[0_1px_2px_rgba(16,42,67,0.04)] transition hover:border-teal-600/40"
            >
              <Link href={`/folders/${folder.id}`} className="group flex-1">
                <div className="flex items-start gap-3">
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                    <Folder className="h-6 w-6" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold text-slate-900 group-hover:text-teal-800">
                      {folder.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      {folder.subfolderCount} hospital/visit subfolders · {folder.fileCount} files
                    </p>
                    {folder.notes && (
                      <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">{folder.notes}</p>
                    )}
                  </div>
                </div>
              </Link>
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                <Link
                  href={`/folders/${folder.id}`}
                  className="text-sm font-semibold text-teal-800 hover:underline"
                >
                  Open folder
                </Link>
                <div className="flex gap-1">
                  <button
                    type="button"
                    aria-label={`Rename ${folder.name}`}
                    onClick={() => {
                      setEditing(folder);
                      setEditName(folder.name);
                      setEditNotes(folder.notes ?? '');
                    }}
                    className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${folder.name}`}
                    onClick={() => setTrashTarget(folder)}
                    className="rounded-lg p-2 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleUpdate}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-semibold text-slate-900">Edit folder</h2>
            <div>
              <label className="block text-sm font-medium text-slate-800">Folder name</label>
              <input
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800">Notes</label>
              <textarea
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white"
              >
                Save changes
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(trashTarget)}
        title="Move folder to Recycle Bin?"
        message={`"${trashTarget?.name}" and its contents will move to the Recycle Bin for 30 days. You can restore or download them during that time before permanent deletion.`}
        confirmLabel="Move to Recycle Bin"
        danger
        busy={busy}
        onCancel={() => setTrashTarget(null)}
        onConfirm={handleTrash}
      />
    </div>
  );
}
