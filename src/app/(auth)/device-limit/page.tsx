'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Laptop, Smartphone } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

interface ActiveDevice {
  id: string;
  device_label: string;
  device_type: string;
  browser_family: string | null;
  os_family: string | null;
  last_active_at: string;
}

export default function DeviceLimitPage() {
  const router = useRouter();
  const { t, formatDateTime } = useI18n();
  const [devices, setDevices] = useState<ActiveDevice[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const [loading, setLoading] = useState(true);
  const [swappingId, setSwappingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/auth/swap-device')
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Swap request expired.');
        setDevices(data.devices ?? []);
        setNewLabel(data.newDeviceLabel ?? 'This device');
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleSwap(deviceId: string) {
    setSwappingId(deviceId);
    setError('');
    try {
      const res = await fetch('/api/auth/swap-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revokeDeviceId: deviceId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not disconnect the selected device.');
        return;
      }
      router.push(data.redirectTo || '/dashboard');
      router.refresh();
    } catch {
      setError('Network error while disconnecting device.');
    } finally {
      setSwappingId(null);
    }
  }

  return (
    <div className="w-full max-w-lg rounded-2xl border border-[#e4dfd5] bg-white p-7 shadow-[0_8px_28px_rgba(16,42,67,0.06)]">
      <h1 className="text-2xl font-bold tracking-tight text-[#102a43]">
        {t('auth.deviceLimitTitle')}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-[#486581]">
        Your MediNexora account allows any <strong>two active devices</strong> simultaneously (for
        example, a phone and laptop, two phones, or two computers). Choose one connected device to
        disconnect immediately so <strong>{newLabel}</strong> can sign in.
      </p>

      {error && (
        <div className="mt-4 rounded-xl border border-red-200 bg-[#fef3f2] p-4 text-sm text-[#b42318]">
          {error}{' '}
          <Link href="/login" className="font-semibold underline">
            Return to login
          </Link>
        </div>
      )}

      {loading ? (
        <p className="mt-6 text-sm text-[#627d98]">Loading connected devices...</p>
      ) : (
        <div className="mt-6 space-y-3">
          {devices.map((d) => {
            const isMobile = d.device_type === 'mobile' || d.device_type === 'tablet';
            return (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e4dfd5] bg-[#faf8f4] p-4"
              >
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#eefaf7] text-teal-800">
                    {isMobile ? <Smartphone className="h-5 w-5" /> : <Laptop className="h-5 w-5" />}
                  </span>
                  <div>
                    <p className="font-semibold text-[#102a43]">{d.device_label}</p>
                    <p className="text-xs text-[#486581]">
                      {t('common.active')} · {formatDateTime(d.last_active_at)} (
                      {Intl.DateTimeFormat().resolvedOptions().timeZone})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={swappingId !== null}
                  onClick={() => handleSwap(d.id)}
                  className="mnx-btn-danger text-xs sm:text-sm"
                >
                  {swappingId === d.id ? 'Disconnecting...' : 'Disconnect & sign in here'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-5 text-xs text-[#627d98]">
        Disconnecting a device revokes its session and notification subscription immediately on our
        servers. That device will need to log in again to access your account.
      </p>
    </div>
  );
}
