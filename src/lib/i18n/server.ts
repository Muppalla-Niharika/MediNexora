import 'server-only';
import { cookies } from 'next/headers';
import {
  DEFAULT_LOCALE,
  getLocaleMeta,
  LOCALE_COOKIE_NAME,
  normalizeLocale,
  type LocaleCode,
  type LocaleMeta,
} from './locales';
import { getMessages, translate, type MessageDictionary, type TranslationKey } from './messages';

export async function getRequestLocale(): Promise<LocaleCode> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
    return normalizeLocale(raw ?? DEFAULT_LOCALE);
  } catch {
    return DEFAULT_LOCALE;
  }
}

export async function getServerI18n(overrideLocale?: string | null): Promise<{
  locale: LocaleCode;
  meta: LocaleMeta;
  messages: MessageDictionary;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}> {
  const locale = overrideLocale ? normalizeLocale(overrideLocale) : await getRequestLocale();
  const meta = getLocaleMeta(locale);
  const messages = getMessages(locale);
  return {
    locale,
    meta,
    messages,
    t: (key, vars) => translate(messages, key, vars),
  };
}
