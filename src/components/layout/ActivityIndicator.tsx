'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';

const SHOW_AFTER_MS = 100;
const MIN_VISIBLE_MS = 300;
const CLICK_WINDOW_MS = 600;
const STUCK_AFTER_MS = 30_000;

function isPrefetch(input: RequestInfo | URL, init?: RequestInit): boolean {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  return headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch');
}

/**
 * Shows that something is happening: a spinner on the button that was pressed and a
 * loading circle at the top. It watches every request the page makes, so page changes,
 * saves, uploads and downloads are all covered without changing each button.
 */
export function ActivityIndicator() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const originalFetch = window.fetch;
    let running = 0;
    let shownAt = 0;
    let showTimer: number | undefined;
    let hideTimer: number | undefined;
    let clicked: { el: Element; at: number } | null = null;
    const busy = new Set<Element>();

    const clearBusy = () => {
      busy.forEach((el) => el.removeAttribute('data-busy'));
      busy.clear();
    };

    const start = () => {
      running += 1;
      if (clicked && Date.now() - clicked.at < CLICK_WINDOW_MS) {
        clicked.el.setAttribute('data-busy', '');
        busy.add(clicked.el);
        clicked = null;
      }
      window.clearTimeout(hideTimer);
      if (running === 1) {
        showTimer = window.setTimeout(() => {
          shownAt = shownAt || Date.now();
          setVisible(true);
        }, SHOW_AFTER_MS);
      }
    };

    const finish = () => {
      running = Math.max(0, running - 1);
      if (running > 0) return;
      window.clearTimeout(showTimer);
      const wait = shownAt ? Math.max(0, MIN_VISIBLE_MS - (Date.now() - shownAt)) : 0;
      hideTimer = window.setTimeout(() => {
        shownAt = 0;
        clearBusy();
        setVisible(false);
      }, wait);
    };

    const remember = (el: Element | null | undefined) => {
      if (el) clicked = { el, at: Date.now() };
    };
    const onClick = (e: MouseEvent) =>
      remember((e.target as Element | null)?.closest?.('button, a[href]'));
    const onSubmit = (e: SubmitEvent) => remember(e.submitter);

    const watchedFetch: typeof window.fetch = (input, init) => {
      if (isPrefetch(input, init)) return originalFetch(input, init);
      let done = false;
      const end = () => {
        if (done) return;
        done = true;
        window.clearTimeout(stuck);
        finish();
      };
      const stuck = window.setTimeout(end, STUCK_AFTER_MS);
      start();
      const request = originalFetch(input, init);
      request.then(end, end);
      return request;
    };

    window.fetch = watchedFetch;
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    return () => {
      if (window.fetch === watchedFetch) window.fetch = originalFetch;
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
      clearBusy();
    };
  }, []);

  return (
    <div role="status" aria-live="polite" className="no-print">
      {visible && (
        <>
          <div className="mnx-progress" aria-hidden="true" />
          <div className="mnx-loading-pill">
            <span className="mnx-spinner" aria-hidden="true" />
            {t('common.loading')}
          </div>
        </>
      )}
    </div>
  );
}
