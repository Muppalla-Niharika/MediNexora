'use client';

import { Printer } from 'lucide-react';

export function SummaryPrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="no-print inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
    >
      <Printer className="h-4 w-4" />
      Download / Print PDF
    </button>
  );
}
