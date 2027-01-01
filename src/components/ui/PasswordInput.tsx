'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

/** A password box with an eye button inside it to show or hide what was typed. */
export function PasswordInput({
  className = '',
  wrapperClassName = '',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { wrapperClassName?: string }) {
  const [visible, setVisible] = useState(false);
  const { tx } = useI18n();
  const Icon = visible ? Eye : EyeOff;
  return (
    <div className={`relative ${wrapperClassName}`}>
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={className}
        style={{ paddingRight: '3rem' }}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={tx(visible ? 'Hide password' : 'Show password')}
        aria-pressed={visible}
        className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-[#486581] hover:text-[#102a43]"
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
