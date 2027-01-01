import 'server-only';
import type { LocaleCode } from '../locales';
import { ENTRY, ENTRY_ENGLISH } from './entry';

/** English sentence → translation, for one language only, so browsers never download the others. */
export function getPhrases(locale: LocaleCode): Record<string, string> {
  const entry = ENTRY[locale];
  if (!entry) return {};
  return Object.fromEntries(ENTRY_ENGLISH.map((english, i) => [english, entry[i] ?? english]));
}
