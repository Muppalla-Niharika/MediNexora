'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f6f2] px-4 text-[#102a43]">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-[#e4dfd5] bg-white p-7 text-center">
        <h1 className="text-xl font-bold tracking-tight">This page could not load</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#486581]">
          Something went wrong on our side. Please try again in a moment.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={reset} className="mnx-btn-primary">
            Try again
          </button>
          {/* A full page load clears whatever state caused the error. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/emergency" className="mnx-btn-secondary">
            Emergency numbers
          </a>
        </div>
      </div>
    </main>
  );
}
