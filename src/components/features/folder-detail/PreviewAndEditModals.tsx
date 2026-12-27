'use client';

import { X } from 'lucide-react';
import type { FileItem } from './types';

export function DocumentPreviewModal({
  preview,
  onClose,
}: {
  preview: { url: string; mimeType: string; name: string } | null;
  onClose: () => void;
}) {
  if (!preview) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1f33]/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${preview.name}`}
    >
      <div className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#e4dfd5] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#e4dfd5] bg-[#faf8f4] px-5 py-3">
          <p className="truncate font-semibold text-[#102a43]">{preview.name}</p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#486581] hover:bg-[#f1ede6] hover:text-[#102a43]"
            aria-label="Close preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-auto bg-[#f1ede6] p-4">
          {preview.mimeType === 'application/pdf' ? (
            <iframe
              src={preview.url}
              title={preview.name}
              className="h-full w-full rounded-xl border border-[#d9d2c5] bg-white"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview.url}
              alt={preview.name}
              className="mx-auto max-h-full rounded-xl object-contain"
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function EditFileModal({
  file,
  name,
  notes,
  onNameChange,
  onNotesChange,
  onSubmit,
  onClose,
}: {
  file: FileItem | null;
  name: string;
  notes: string;
  onNameChange: (val: string) => void;
  onNotesChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  if (!file) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1f33]/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-file-title"
    >
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6 shadow-2xl"
      >
        <h2 id="edit-file-title" className="text-lg font-semibold text-[#102a43]">
          Edit file details
        </h2>
        <div>
          <label htmlFor="edit-file-name" className="block text-sm font-medium text-[#334e68]">
            File name
          </label>
          <input
            id="edit-file-name"
            required
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5 text-sm"
          />
        </div>
        <div>
          <label htmlFor="edit-file-notes" className="block text-sm font-medium text-[#334e68]">
            Notes
          </label>
          <textarea
            id="edit-file-notes"
            rows={3}
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            className="mt-1 w-full rounded-xl border border-[#d9d2c5] px-3.5 py-2.5 text-sm"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#d9d2c5] bg-white px-4 py-2 text-sm font-medium text-[#334e68] hover:bg-[#f8f6f2]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-[#102a43] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1d3e5e]"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
