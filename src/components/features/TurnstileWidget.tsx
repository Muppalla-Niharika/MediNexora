'use client';

import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: { sitekey: string; callback: (token: string) => void; 'expired-callback'?: () => void },
      ) => string;
      reset: (id?: string) => void;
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
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '';

  useEffect(() => {
    if (!siteKey || !containerRef.current) return;

    const existing = document.querySelector('script[data-turnstile]');
    const renderWidget = () => {
      if (window.turnstile && containerRef.current && containerRef.current.childElementCount === 0) {
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          callback: onToken,
          'expired-callback': () => onToken(''),
        });
      }
    };

    if (existing) {
      renderWidget();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.setAttribute('data-turnstile', 'true');
    script.onload = renderWidget;
    document.head.appendChild(script);
  }, [siteKey, onToken]);

  useEffect(() => {
    if (resetSignal === 0 || !widgetIdRef.current) return;
    onToken('');
    window.turnstile?.reset(widgetIdRef.current);
  }, [resetSignal, onToken]);

  if (!siteKey) return null;
  return <div ref={containerRef} className="my-2" />;
}
