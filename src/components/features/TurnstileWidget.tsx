'use client';

import { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset: (id?: string) => void;
      remove?: (id: string) => void;
    };
  }
}

export function TurnstileWidget({
  onToken,
  resetSignal = 0,
}: {
  onToken: (token: string) => void;
  /** Increase after a failed submit: Turnstile tokens are single-use. */
  resetSignal?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadError, setLoadError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !containerRef.current) return;
    let cancelled = false;
    setLoadError('');

    const renderWidget = () => {
      if (cancelled || !window.turnstile || !containerRef.current) return;
      if (widgetIdRef.current !== null || containerRef.current.childElementCount > 0) return;
      try {
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: (token) => {
            if (cancelled) return;
            setLoadError('');
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            if (!cancelled) onTokenRef.current('');
          },
          'error-callback': () => {
            if (cancelled) return;
            onTokenRef.current('');
            setLoadError('Security check could not complete. Please retry.');
          },
        });
      } catch {
        if (!cancelled) {
          onTokenRef.current('');
          setLoadError('Security check could not start. Please retry.');
        }
      }
    };

    const handleScriptLoad = () => {
      scriptEl.dataset.turnstileStatus = 'loaded';
      renderWidget();
    };

    const handleScriptError = () => {
      scriptEl.dataset.turnstileStatus = 'error';
      if (cancelled) return;
      onTokenRef.current('');
      setLoadError('Security check failed to load. Please check your connection and retry.');
    };

    const existing = document.querySelector('script[data-turnstile]') as HTMLScriptElement | null;
    let scriptEl: HTMLScriptElement;
    if (existing) {
      scriptEl = existing;
      if (window.turnstile) {
        scriptEl.dataset.turnstileStatus = 'loaded';
        renderWidget();
      } else if (scriptEl.dataset.turnstileStatus === 'error') {
        handleScriptError();
      } else {
        scriptEl.addEventListener('load', handleScriptLoad);
        scriptEl.addEventListener('error', handleScriptError);
      }
    } else {
      scriptEl = document.createElement('script');
      scriptEl.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      scriptEl.async = true;
      scriptEl.defer = true;
      scriptEl.setAttribute('data-turnstile', 'true');
      scriptEl.dataset.turnstileStatus = 'loading';
      scriptEl.addEventListener('load', handleScriptLoad);
      scriptEl.addEventListener('error', handleScriptError);
      document.head.appendChild(scriptEl);
    }

    return () => {
      cancelled = true;
      scriptEl.removeEventListener('load', handleScriptLoad);
      scriptEl.removeEventListener('error', handleScriptError);
      if (widgetIdRef.current !== null) {
        try {
          window.turnstile?.remove?.(widgetIdRef.current);
        } catch {
          // ignore cleanup errors if script already unloaded
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, retryTick]);

  useEffect(() => {
    if (resetSignal === 0 || !widgetIdRef.current) return;
    onTokenRef.current('');
    try {
      window.turnstile?.reset(widgetIdRef.current);
    } catch {
      setRetryTick((n) => n + 1);
    }
  }, [resetSignal]);

  if (!siteKey) return null;
  return (
    <div className="my-2">
      <div ref={containerRef} />
      {loadError && (
        <div role="alert" className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              if (widgetIdRef.current !== null) {
                try {
                  window.turnstile?.remove?.(widgetIdRef.current);
                } catch {
                  // ignore
                }
                widgetIdRef.current = null;
              }
              const stale = document.querySelector('script[data-turnstile]');
              if (stale && !window.turnstile) stale.remove();
              setRetryTick((n) => n + 1);
            }}
            className="shrink-0 font-semibold underline hover:text-red-950"
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
