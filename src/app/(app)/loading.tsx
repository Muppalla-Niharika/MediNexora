import { getServerI18n } from '@/lib/i18n/server';

/** Appears the moment a page is opened, while its records are being read. */
export default async function Loading() {
  const { t } = await getServerI18n();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-sm font-medium text-[#486581]">
      <span className="mnx-spinner mnx-spinner-lg" aria-hidden="true" />
      {t('common.loading')}
    </div>
  );
}
