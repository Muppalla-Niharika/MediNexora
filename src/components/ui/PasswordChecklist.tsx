'use client';

import { Check, X } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { PASSWORD_RULES } from '@/lib/domain/password-rules';

/** Live ticks and crosses for the password rules. */
export function PasswordChecklist({ password, confirm }: { password: string; confirm: string }) {
  const { t, tx } = useI18n();
  const rules = [
    ...PASSWORD_RULES.map((r) => ({ label: r.label, ok: r.test(password) })),
    { label: 'Both passwords match', ok: password.length > 0 && password === confirm },
  ];
  return (
    <ul aria-label={t('auth.passwordLabel')} className="space-y-1.5 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-3.5 text-sm">
      {rules.map(({ label, ok }) => {
        const Icon = ok ? Check : X;
        return (
          <li key={label} className={`flex items-center gap-2 ${ok ? 'text-teal-800' : 'text-[#b42318]'}`}>
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {tx(label)}
              <span className="sr-only">{ok ? ': done' : ': not yet'}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
