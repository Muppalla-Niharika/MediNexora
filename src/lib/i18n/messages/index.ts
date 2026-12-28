import { DEFAULT_LOCALE, normalizeLocale, type LocaleCode } from '../locales';
import { enIN, type MessageDictionary, type TranslationKey } from './en-IN';
import { enUS } from './en-US';
import { enGB } from './en-GB';
import { enAU } from './en-AU';
import { enCA } from './en-CA';
import { asMsg } from './as';
import { bnMsg } from './bn';
import { bhoMsg } from './bho';
import { brxMsg } from './brx';
import { doiMsg } from './doi';
import { guMsg } from './gu';
import { hiMsg } from './hi';
import { knMsg } from './kn';
import { ksMsg } from './ks';
import { kokMsg } from './kok';
import { maiMsg } from './mai';
import { mlMsg } from './ml';
import { mniMsg } from './mni';
import { mrMsg } from './mr';
import { neMsg } from './ne';
import { orMsg } from './or';
import { paMsg } from './pa';
import { satMsg } from './sat';
import { sdMsg } from './sd';
import { taMsg } from './ta';
import { teMsg } from './te';
import { urMsg } from './ur';

export const MESSAGE_CATALOGS: Record<LocaleCode, MessageDictionary> = {
  'en-IN': enIN,
  'en-US': enUS,
  'en-GB': enGB,
  'en-AU': enAU,
  'en-CA': enCA,
  as: asMsg,
  bn: bnMsg,
  bho: bhoMsg,
  brx: brxMsg,
  doi: doiMsg,
  gu: guMsg,
  hi: hiMsg,
  kn: knMsg,
  ks: ksMsg,
  kok: kokMsg,
  mai: maiMsg,
  ml: mlMsg,
  mni: mniMsg,
  mr: mrMsg,
  ne: neMsg,
  or: orMsg,
  pa: paMsg,
  sat: satMsg,
  sd: sdMsg,
  ta: taMsg,
  te: teMsg,
  ur: urMsg,
};

export function getMessages(locale?: string | null): MessageDictionary {
  const code = normalizeLocale(locale ?? DEFAULT_LOCALE);
  return MESSAGE_CATALOGS[code] ?? enIN;
}

export function translate(
  messages: Partial<MessageDictionary>,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  let template = messages[key] ?? enIN[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export type { MessageDictionary, TranslationKey };
export { enIN };
