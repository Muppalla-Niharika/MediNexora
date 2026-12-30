'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  DEFAULT_LOCALE,
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleNumber,
  getLocaleMeta,
  normalizeLocale,
  type LocaleCode,
  type LocaleMeta,
} from '@/lib/i18n/locales';
import {
  getMessages,
  translate,
  type MessageDictionary,
  type TranslationKey,
} from '@/lib/i18n/messages';

interface I18nContextValue {
  locale: LocaleCode;
  meta: LocaleMeta;
  dir: 'ltr' | 'rtl';
  messages: MessageDictionary;
  switching: boolean;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  formatDate: (input: Date | string | number, timeZone?: string, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (input: Date | string | number, timeZone?: string) => string;
  formatNumber: (value: number) => string;
  setLocale: (next: LocaleCode) => Promise<{ ok: boolean; error?: string; warning?: string }>;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLocale,
  children,
}: {
  initialLocale?: string | null;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [locale, setLocaleState] = useState<LocaleCode>(normalizeLocale(initialLocale ?? DEFAULT_LOCALE));
  const [switching, setSwitching] = useState(false);

  const meta = useMemo(() => getLocaleMeta(locale), [locale]);
  const messages = useMemo(() => getMessages(locale), [locale]);

  useEffect(() => {
    const resolved = normalizeLocale(initialLocale ?? DEFAULT_LOCALE);
    setLocaleState(resolved);
  }, [initialLocale]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = meta.code;
      document.documentElement.dir = meta.dir;
      document.documentElement.setAttribute('data-locale', meta.code);
      document.documentElement.setAttribute('data-script', meta.script);
    }
  }, [meta]);

  const setLocale = useCallback(
    async (next: LocaleCode): Promise<{ ok: boolean; error?: string; warning?: string }> => {
      setSwitching(true);
      try {
        const res = await fetch('/api/preferences/language', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locale: next }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          return { ok: false, error: data?.error || translate(messages, 'language.saveFailed') };
        }
        setLocaleState(next);
        router.refresh();
        return {
          ok: true,
          ...(typeof data?.warning === 'string' ? { warning: data.warning } : {}),
        };
      } catch {
        return { ok: false, error: translate(messages, 'errors.network') };
      } finally {
        setSwitching(false);
      }
    },
    [messages, router],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      meta,
      dir: meta.dir,
      messages,
      switching,
      t: (key, vars) => translate(messages, key, vars),
      formatDate: (input, timeZone, options) => formatLocaleDate(input, locale, timeZone, options),
      formatDateTime: (input, timeZone) => formatLocaleDateTime(input, locale, timeZone),
      formatNumber: (v) => formatLocaleNumber(v, locale),
      setLocale,
    }),
    [locale, meta, messages, switching, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    const fallbackMeta = getLocaleMeta(DEFAULT_LOCALE);
    const fallbackMessages = getMessages(DEFAULT_LOCALE);
    return {
      locale: DEFAULT_LOCALE,
      meta: fallbackMeta,
      dir: 'ltr',
      messages: fallbackMessages,
      switching: false,
      t: (key, vars) => translate(fallbackMessages, key, vars),
      formatDate: (input, timeZone, options) =>
        formatLocaleDate(input, DEFAULT_LOCALE, timeZone, options),
      formatDateTime: (input, timeZone) => formatLocaleDateTime(input, DEFAULT_LOCALE, timeZone),
      formatNumber: (v) => formatLocaleNumber(v, DEFAULT_LOCALE),
      setLocale: async () => ({ ok: false, error: 'I18nProvider missing' }),
    };
  }
  return ctx;
}
