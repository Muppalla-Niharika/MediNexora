'use client';

import { useMemo, useState } from 'react';
import { Check, Globe, Search } from 'lucide-react';
import { SUPPORTED_LOCALES, type LocaleCode } from '@/lib/i18n/locales';
import { useI18n } from '@/components/i18n/I18nProvider';

export function LanguageSelectorCard() {
  const { locale, meta, switching, t, setLocale } = useI18n();
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const q = query.trim().toLowerCase();
  const filteredIndian = useMemo(
    () =>
      SUPPORTED_LOCALES.filter(
        (l) =>
          l.group === 'indian' &&
          (!q ||
            l.englishName.toLowerCase().includes(q) ||
            l.nativeName.toLowerCase().includes(q) ||
            l.code.toLowerCase().includes(q) ||
            l.searchTerms.includes(q)),
      ),
    [q],
  );
  const filteredEnglish = useMemo(
    () =>
      SUPPORTED_LOCALES.filter(
        (l) =>
          l.group === 'english' &&
          (!q ||
            l.englishName.toLowerCase().includes(q) ||
            l.nativeName.toLowerCase().includes(q) ||
            l.code.toLowerCase().includes(q) ||
            l.searchTerms.includes(q)),
      ),
    [q],
  );

  async function select(code: LocaleCode) {
    setMsg('');
    setErr('');
    const res = await setLocale(code);
    if (!res.ok) setErr(res.error || t('language.saveFailed'));
    else if (res.warning) setErr(res.warning);
    else setMsg(t('language.saved'));
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[#e4dfd5] bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-[#102a43]">
            <Globe className="h-5 w-5 text-teal-800" aria-hidden="true" />
            {t('language.title')}
          </h2>
          <p className="mt-1 text-sm text-[#486581]">{t('language.description')}</p>
        </div>
        <span className="rounded-full border border-teal-200 bg-[#eefaf7] px-3 py-1 text-xs font-semibold text-teal-900">
          {t('language.currentLabel')}: {meta.nativeName}
        </span>
      </div>

      {msg && (
        <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-2.5 text-sm text-teal-950">
          {msg}
        </div>
      )}
      {err && (
        <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-2.5 text-sm text-[#b42318]">
          {err}
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute top-3.5 left-3.5 h-4.5 w-4.5 text-[#486581]" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('language.searchPlaceholder')}
          aria-label={t('language.searchPlaceholder')}
          className="mnx-input pl-10 text-sm"
        />
      </div>

      {filteredEnglish.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#486581]">
            {t('language.groupEnglish')}
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredEnglish.map((item) => {
              const active = item.code === locale;
              return (
                <button
                  key={item.code}
                  type="button"
                  disabled={switching}
                  onClick={() => select(item.code)}
                  className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-start text-sm transition ${
                    active
                      ? 'border-teal-600 bg-[#eefaf7] font-semibold text-[#102a43]'
                      : 'border-[#e4dfd5] bg-[#faf8f4] text-[#334e68] hover:border-[#bfb7a7]'
                  }`}
                >
                  <span>{item.nativeName}</span>
                  {active && <Check className="h-4 w-4 shrink-0 text-teal-800" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {filteredIndian.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#486581]">
            {t('language.groupIndian')}
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredIndian.map((item) => {
              const active = item.code === locale;
              return (
                <button
                  key={item.code}
                  type="button"
                  disabled={switching}
                  onClick={() => select(item.code)}
                  className={`flex min-h-[54px] items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-start transition ${
                    active
                      ? 'border-teal-600 bg-[#eefaf7] text-[#102a43]'
                      : 'border-[#e4dfd5] bg-[#faf8f4] text-[#334e68] hover:border-[#bfb7a7]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#102a43]" lang={item.code} dir={item.dir}>
                      {item.nativeName}
                    </p>
                    <p className="text-[11px] text-[#486581]">
                      {item.englishName}
                      {item.dir === 'rtl' ? ' · RTL' : ''}
                    </p>
                  </div>
                  {active && <Check className="h-4 w-4 shrink-0 text-teal-800" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <p className="rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3 text-xs leading-relaxed text-[#486581]">
        {t('language.fallbackNote')} {t('language.reviewNote')}
      </p>
    </section>
  );
}

export function LanguageSwitcherCompact() {
  const { locale, switching, setLocale } = useI18n();

  return (
    <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#d9d2c5] bg-white px-2.5 py-1.5">
      <Globe className="h-3.5 w-3.5 shrink-0 text-teal-800" aria-hidden="true" />
      <label htmlFor="compact-locale-select" className="sr-only">
        Select language
      </label>
      <select
        id="compact-locale-select"
        value={locale}
        disabled={switching}
        onChange={(e) => {
          void setLocale(e.target.value as LocaleCode);
        }}
        className="max-w-[140px] bg-transparent text-xs font-semibold text-[#102a43] focus:outline-none sm:max-w-[175px]"
      >
        <optgroup label="English Variants (5)">
          {SUPPORTED_LOCALES.filter((l) => l.group === 'english').map((l) => (
            <option key={l.code} value={l.code}>
              {l.nativeName}
            </option>
          ))}
        </optgroup>
        <optgroup label="Indian Languages (22)">
          {SUPPORTED_LOCALES.filter((l) => l.group === 'indian').map((l) => (
            <option key={l.code} value={l.code}>
              {l.nativeName} ({l.englishName})
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  );
}
