'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Laptop, LogOut, Pencil, Smartphone } from 'lucide-react';
import {
  disconnectAllDevicesAction,
  disconnectDeviceAction,
  renameDeviceAction,
} from '@/lib/actions/notifications';
import { ConfirmDialog, PageHeader } from '@/components/ui/primitives';

interface DeviceRow {
  id: string;
  device_label: string;
  device_type: string;
  browser_family: string | null;
  os_family: string | null;
  last_active_at: string;
  expires_at: string;
}

export function DevicesClient({
  devices,
  currentDeviceId,
  timeZone = 'Asia/Kolkata',
}: {
  devices: DeviceRow[];
  currentDeviceId: string;
  timeZone?: string;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAllOpen, setConfirmAllOpen] = useState(false);

  async function handleDisconnect(id: string) {
    setBusyId(id);
    const res = await disconnectDeviceAction(id);
    setBusyId(null);
    if (res.disconnectedCurrent) {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login?reason=device_revoked');
      return;
    }
    router.refresh();
  }

  async function handleDisconnectAll() {
    setBusyId('all');
    await disconnectAllDevicesAction();
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login?reason=device_revoked');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Account Security"
        title="Device Management"
        description={
          <>
            Active devices: <strong>{devices.length} / 2</strong>. Any two devices (for example a
            phone and laptop, two phones, or two computers) can stay signed in at once.
          </>
        }
        actions={
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => setConfirmAllOpen(true)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-red-300 bg-[#fef3f2] px-4 py-2 text-sm font-semibold text-[#b42318] hover:bg-red-100"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Disconnect all devices
          </button>
        }
      />

      <div className="space-y-3">
        {devices.map((d) => {
          const isCurrent = d.id === currentDeviceId;
          const isMobile = d.device_type === 'mobile' || d.device_type === 'tablet';
          return (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#e4dfd5] bg-white p-5"
            >
              <div className="flex items-center gap-3.5">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[#eefaf7] text-teal-800">
                  {isMobile ? <Smartphone className="h-6 w-6" /> : <Laptop className="h-6 w-6" />}
                </span>
                <div>
                  {editingId === d.id ? (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await renameDeviceAction(d.id, labelInput);
                        setEditingId(null);
                        router.refresh();
                      }}
                    >
                      <input
                        autoFocus
                        value={labelInput}
                        onChange={(e) => setLabelInput(e.target.value)}
                        className="rounded-lg border border-[#d9d2c5] px-2.5 py-1.5 text-sm"
                      />
                      <button type="submit" className="rounded-lg bg-[#102a43] px-3 py-1.5 text-xs font-semibold text-white">
                        Save
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-[#102a43]">{d.device_label}</p>
                      {isCurrent && (
                        <span className="rounded-full bg-[#eefaf7] px-2.5 py-0.5 text-xs font-semibold text-teal-900 ring-1 ring-teal-200">
                          This device
                        </span>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-[#486581]">
                    Active · Last active{' '}
                    {new Date(d.last_active_at).toLocaleString('en-IN', { timeZone })} ({timeZone})
                  </p>
                  <p className="text-[11px] text-[#627d98]">
                    Auto-expires after 30 days of inactivity ({new Date(d.expires_at).toLocaleDateString('en-IN', { timeZone })} {timeZone})
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(d.id);
                    setLabelInput(d.device_label);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#d9d2c5] bg-white px-3 py-2 text-xs font-semibold text-[#102a43] hover:bg-[#f1ede6]"
                >
                  <Pencil className="h-3.5 w-3.5" /> Rename
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleDisconnect(d.id)}
                  className="min-h-[40px] rounded-xl border border-red-200 bg-[#fef3f2] px-3 py-2 text-xs font-semibold text-[#b42318] hover:bg-red-100"
                >
                  {busyId === d.id ? 'Disconnecting...' : 'Disconnect'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-[#e4dfd5] bg-[#faf8f4] p-5 text-xs leading-relaxed text-[#486581]">
        <strong>Good to know:</strong> Two different browsers on the same computer (e.g., Chrome and
        Edge) count as two separate sessions. Disconnecting a device revokes its access and push
        notification subscription immediately on the server.
      </div>

      <ConfirmDialog
        open={confirmAllOpen}
        title="Disconnect all devices?"
        message="This will immediately sign out every device connected to your MediNexora account, including this one, and stop push notifications until you log in again."
        confirmLabel="Disconnect all"
        danger
        busy={busyId === 'all'}
        onCancel={() => setConfirmAllOpen(false)}
        onConfirm={handleDisconnectAll}
      />
    </div>
  );
}
