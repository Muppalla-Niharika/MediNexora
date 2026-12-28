export type LocaleCode =
  | 'en-IN'
  | 'en-US'
  | 'en-GB'
  | 'en-AU'
  | 'en-CA'
  | 'as'
  | 'bn'
  | 'brx'
  | 'doi'
  | 'gu'
  | 'hi'
  | 'kn'
  | 'ks'
  | 'kok'
  | 'mai'
  | 'ml'
  | 'mni'
  | 'mr'
  | 'ne'
  | 'or'
  | 'pa'
  | 'sat'
  | 'sd'
  | 'ta'
  | 'te'
  | 'ur'
  | 'bho';

export type LocaleScript =
  | 'latin'
  | 'devanagari'
  | 'bengali'
  | 'gujarati'
  | 'gurmukhi'
  | 'kannada'
  | 'malayalam'
  | 'odia'
  | 'tamil'
  | 'telugu'
  | 'arabic'
  | 'ol-chiki'
  | 'meetei-mayek';

export interface LocaleMeta {
  code: LocaleCode;
  englishName: string;
  nativeName: string;
  group: 'english' | 'indian';
  script: LocaleScript;
  dir: 'ltr' | 'rtl';
  dateLocale: string;
  reviewStatus: 'canonical' | 'regional_variant' | 'needs_native_review';
  searchTerms: string;
}

export const DEFAULT_LOCALE: LocaleCode = 'en-IN';
export const LOCALE_COOKIE_NAME = 'mnx_locale';

/**
 * 5 English regional variants + 22 actively spoken Indian languages (Sanskrit excluded).
 */
export const SUPPORTED_LOCALES: readonly LocaleMeta[] = [
  // 5 English Regional Variants
  {
    code: 'en-IN',
    englishName: 'English (India)',
    nativeName: 'English (India)',
    group: 'english',
    script: 'latin',
    dir: 'ltr',
    dateLocale: 'en-IN',
    reviewStatus: 'canonical',
    searchTerms: 'english india in en-in',
  },
  {
    code: 'en-US',
    englishName: 'English (United States)',
    nativeName: 'English (United States)',
    group: 'english',
    script: 'latin',
    dir: 'ltr',
    dateLocale: 'en-US',
    reviewStatus: 'regional_variant',
    searchTerms: 'english united states usa america us en-us',
  },
  {
    code: 'en-GB',
    englishName: 'English (United Kingdom)',
    nativeName: 'English (United Kingdom)',
    group: 'english',
    script: 'latin',
    dir: 'ltr',
    dateLocale: 'en-GB',
    reviewStatus: 'regional_variant',
    searchTerms: 'english united kingdom uk british gb en-gb',
  },
  {
    code: 'en-AU',
    englishName: 'English (Australia)',
    nativeName: 'English (Australia)',
    group: 'english',
    script: 'latin',
    dir: 'ltr',
    dateLocale: 'en-AU',
    reviewStatus: 'regional_variant',
    searchTerms: 'english australia au en-au',
  },
  {
    code: 'en-CA',
    englishName: 'English (Canada)',
    nativeName: 'English (Canada)',
    group: 'english',
    script: 'latin',
    dir: 'ltr',
    dateLocale: 'en-CA',
    reviewStatus: 'regional_variant',
    searchTerms: 'english canada ca en-ca',
  },

  // 22 Indian Languages (no Sanskrit)
  {
    code: 'as',
    englishName: 'Assamese',
    nativeName: 'অসমীয়া',
    group: 'indian',
    script: 'bengali',
    dir: 'ltr',
    dateLocale: 'as-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'assamese oxomiya asamiya assam',
  },
  {
    code: 'bn',
    englishName: 'Bengali',
    nativeName: 'বাংলা',
    group: 'indian',
    script: 'bengali',
    dir: 'ltr',
    dateLocale: 'bn-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'bengali bangla west bengal kolkata',
  },
  {
    code: 'bho',
    englishName: 'Bhojpuri',
    nativeName: 'भोजपुरी',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'hi-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'bhojpuri bihari bihar purvanchal',
  },
  {
    code: 'brx',
    englishName: 'Bodo',
    nativeName: 'बर’',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'hi-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'bodo boro assam bodoland',
  },
  {
    code: 'doi',
    englishName: 'Dogri',
    nativeName: 'डोगरी',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'hi-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'dogri jammu',
  },
  {
    code: 'gu',
    englishName: 'Gujarati',
    nativeName: 'ગુજરાતી',
    group: 'indian',
    script: 'gujarati',
    dir: 'ltr',
    dateLocale: 'gu-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'gujarati gujarat ahmedabad',
  },
  {
    code: 'hi',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'hi-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'hindi hindustani devanagari',
  },
  {
    code: 'kn',
    englishName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    group: 'indian',
    script: 'kannada',
    dir: 'ltr',
    dateLocale: 'kn-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'kannada karnataka bengaluru bangalore',
  },
  {
    code: 'ks',
    englishName: 'Kashmiri',
    nativeName: 'کٲشُر',
    group: 'indian',
    script: 'arabic',
    dir: 'rtl',
    dateLocale: 'ur-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'kashmiri kashmir koshur',
  },
  {
    code: 'kok',
    englishName: 'Konkani',
    nativeName: 'कोंकणी',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'kok-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'konkani goa',
  },
  {
    code: 'mai',
    englishName: 'Maithili',
    nativeName: 'मैथिली',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'hi-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'maithili bihar mithila',
  },
  {
    code: 'ml',
    englishName: 'Malayalam',
    nativeName: 'മലയാളം',
    group: 'indian',
    script: 'malayalam',
    dir: 'ltr',
    dateLocale: 'ml-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'malayalam kerala',
  },
  {
    code: 'mni',
    englishName: 'Manipuri (Meitei)',
    nativeName: 'ꯃꯩꯇꯩꯂꯣꯟ',
    group: 'indian',
    script: 'meetei-mayek',
    dir: 'ltr',
    dateLocale: 'en-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'manipuri meitei meiteilon manipur',
  },
  {
    code: 'mr',
    englishName: 'Marathi',
    nativeName: 'मराठी',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'mr-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'marathi maharashtra mumbai pune',
  },
  {
    code: 'ne',
    englishName: 'Nepali',
    nativeName: 'नेपाली',
    group: 'indian',
    script: 'devanagari',
    dir: 'ltr',
    dateLocale: 'ne-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'nepali sikkim darjeeling',
  },
  {
    code: 'or',
    englishName: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    group: 'indian',
    script: 'odia',
    dir: 'ltr',
    dateLocale: 'or-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'odia oriya odisha',
  },
  {
    code: 'pa',
    englishName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    group: 'indian',
    script: 'gurmukhi',
    dir: 'ltr',
    dateLocale: 'pa-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'punjabi panjabi gurmukhi punjab',
  },
  {
    code: 'sat',
    englishName: 'Santali',
    nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ',
    group: 'indian',
    script: 'ol-chiki',
    dir: 'ltr',
    dateLocale: 'en-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'santali santhali ol chiki jharkhand',
  },
  {
    code: 'sd',
    englishName: 'Sindhi',
    nativeName: 'سنڌي',
    group: 'indian',
    script: 'arabic',
    dir: 'rtl',
    dateLocale: 'sd-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'sindhi',
  },
  {
    code: 'ta',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    group: 'indian',
    script: 'tamil',
    dir: 'ltr',
    dateLocale: 'ta-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'tamil tamil nadu chennai',
  },
  {
    code: 'te',
    englishName: 'Telugu',
    nativeName: 'తెలుగు',
    group: 'indian',
    script: 'telugu',
    dir: 'ltr',
    dateLocale: 'te-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'telugu andhra pradesh telangana hyderabad',
  },
  {
    code: 'ur',
    englishName: 'Urdu',
    nativeName: 'اردو',
    group: 'indian',
    script: 'arabic',
    dir: 'rtl',
    dateLocale: 'ur-IN',
    reviewStatus: 'needs_native_review',
    searchTerms: 'urdu nastaliq rtl',
  },
] as const;

export const LOCALE_MAP: Record<LocaleCode, LocaleMeta> = SUPPORTED_LOCALES.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<LocaleCode, LocaleMeta>,
);

export const VALID_LOCALE_CODES = new Set<string>(SUPPORTED_LOCALES.map((l) => l.code));

export function isValidLocale(value: unknown): value is LocaleCode {
  return typeof value === 'string' && VALID_LOCALE_CODES.has(value);
}

export function normalizeLocale(value: unknown): LocaleCode {
  return isValidLocale(value) ? value : DEFAULT_LOCALE;
}

export function getLocaleMeta(code: LocaleCode | string | null | undefined): LocaleMeta {
  return LOCALE_MAP[normalizeLocale(code)];
}

export function formatLocaleDate(
  input: Date | string | number,
  locale: LocaleCode,
  timeZone?: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const meta = getLocaleMeta(locale);
  const dt = input instanceof Date ? input : new Date(input);
  try {
    return new Intl.DateTimeFormat(meta.dateLocale, {
      timeZone,
      dateStyle: 'medium',
      ...options,
    }).format(dt);
  } catch {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      dateStyle: 'medium',
      ...options,
    }).format(dt);
  }
}

export function formatLocaleDateTime(
  input: Date | string | number,
  locale: LocaleCode,
  timeZone?: string,
): string {
  const meta = getLocaleMeta(locale);
  const dt = input instanceof Date ? input : new Date(input);
  try {
    return new Intl.DateTimeFormat(meta.dateLocale, {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(dt);
  } catch {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(dt);
  }
}

export function formatLocaleNumber(value: number, locale: LocaleCode): string {
  const meta = getLocaleMeta(locale);
  try {
    return new Intl.NumberFormat(meta.dateLocale).format(value);
  } catch {
    return String(value);
  }
}
