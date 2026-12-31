'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, BellOff, Check, Sparkles } from 'lucide-react';
import {
  markNotificationReadAction,
  saveNotificationPreferencesAction,
} from '@/lib/actions/notifications';
import { LIFESTYLE_CATEGORIES } from '@/lib/domain/lifestyle-messages';
import { PageHeader } from '@/components/ui/primitives';
import { useI18n } from '@/components/i18n/I18nProvider';
import { formLabel, type FormLabelKey } from '@/lib/i18n/form-labels';

interface Prefs {
  push_enabled: boolean;
  medicine_reminders_enabled: boolean;
  appointment_reminders_enabled: boolean;
  refill_alerts_enabled: boolean;
  caregiver_alerts_enabled: boolean;
  show_sensitive_details: boolean;
  lifestyle_enabled: boolean;
  lifestyle_delivery_mode: 'in_app' | 'push';
  funny_enabled: boolean;
  morning_enabled: boolean;
  afternoon_enabled: boolean;
  evening_enabled: boolean;
  night_enabled: boolean;
  water_enabled: boolean;
  water_interval_minutes: number;
  walking_enabled: boolean;
  walking_time: string;
  wake_time: string;
  bedtime: string;
  max_lifestyle_per_day: number;
}

interface InboxItem {
  id: string;
  category: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const arr = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) arr[i] = rawData.charCodeAt(i);
  return arr;
}

interface JobHealth {
  job_name: string;
  status: string;
  lastRunAt: string | null;
}

export function NotificationsClient({
  initialPrefs,
  inbox,
  hasActivePushSub,
  jobHealth = [],
  timeZone = 'Asia/Kolkata',
}: {
  initialPrefs: Prefs;
  inbox: InboxItem[];
  hasActivePushSub: boolean;
  jobHealth?: JobHealth[];
  timeZone?: string;
}) {
  const router = useRouter();
  const { t, locale } = useI18n();
  const label = (key: FormLabelKey) => formLabel(locale, key);
  const [p, setP] = useState<Prefs>(initialPrefs);
  const [savedPrefs, setSavedPrefs] = useState<Prefs>(initialPrefs);
  const unsaved = (Object.keys(p) as (keyof Prefs)[]).some((key) => p[key] !== savedPrefs[key]);
  const [pushSubscribed, setPushSubscribed] = useState(hasActivePushSub);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function enablePush() {
    setErr('');
    setMsg('');
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      setErr('This browser does not support Web Push notifications.');
      return;
    }
    const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!vapidKey) {
      setErr('Web Push VAPID public key is not configured on the server yet.');
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      setErr('Notification permission was denied. You can allow it anytime in your browser settings.');
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    // Always start with a fresh registration: an old one can be dead without any error.
    let sub: PushSubscription;
    try {
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
    } catch {
      setErr('This browser could not connect to its notification service. Check your internet connection and try again.');
      return;
    }
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });
    if (!res.ok) {
      setErr('Could not save push subscription.');
      return;
    }
    setPushSubscribed(true);
    setMsg('Web Push notifications enabled on this device.');
    router.refresh();
  }

  async function disablePush() {
    await fetch('/api/push/unsubscribe', { method: 'POST' });
    setPushSubscribed(false);
    setMsg('Web Push disabled on this device.');
    router.refresh();
  }

  async function sendTestPush() {
    setErr('');
    setMsg('');
    let arrived = () => {};
    const received = new Promise<boolean>((resolve) => {
      arrived = () => resolve(true);
      setTimeout(() => resolve(false), 20000);
    });
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'mnx-alert' && event.data?.tag === 'medinexora-test') arrived();
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data.error || 'Could not send test notification.');
        return;
      }
      setMsg('Test alert sent. Waiting for it to arrive on this device…');
      if (await received) {
        setMsg('The test alert arrived on this device. If no pop-up appeared in the corner of your screen, allow notifications for this browser in your device settings.');
      } else {
        setMsg('');
        setErr('The alert was sent but has not arrived on this device. Turn notifications off and on again on this page, then send another test.');
      }
    } catch {
      setErr('Could not send test notification. Check your internet connection and try again.');
    } finally {
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    }
  }

  async function savePrefs(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    const res = await saveNotificationPreferencesAction({
      medicineRemindersEnabled: p.medicine_reminders_enabled,
      appointmentRemindersEnabled: p.appointment_reminders_enabled,
      refillAlertsEnabled: p.refill_alerts_enabled,
      caregiverAlertsEnabled: p.caregiver_alerts_enabled,
      showSensitiveDetails: p.show_sensitive_details,
      lifestyleEnabled: p.lifestyle_enabled,
      lifestyleDeliveryMode: p.lifestyle_delivery_mode,
      funnyEnabled: p.funny_enabled,
      morningEnabled: p.morning_enabled,
      afternoonEnabled: p.afternoon_enabled,
      eveningEnabled: p.evening_enabled,
      nightEnabled: p.night_enabled,
      waterEnabled: p.water_enabled,
      waterIntervalMinutes: p.water_interval_minutes,
      walkingEnabled: p.walking_enabled,
      walkingTime: p.walking_time,
      wakeTime: p.wake_time,
      bedtime: p.bedtime,
      maxLifestylePerDay: p.max_lifestyle_per_day,
    }).catch(() => ({ error: 'Not saved. Check your internet connection and try again.' }) as { error: string });
    setBusy(false);
    if (res.error) setErr(res.error);
    else {
      setSavedPrefs(p);
      setMsg('Notification preferences saved.');
      router.refresh();
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t('notifications.eyebrow')}
        title={t('notifications.title')}
        description="Manage Web Push alerts for medicine and appointment reminders separately from optional lifestyle and friendly messages."
      />

      {msg && <div className="rounded-xl border border-teal-200 bg-[#eefaf7] px-4 py-3 text-sm text-teal-950">{msg}</div>}
      {err && <div className="rounded-xl border border-red-200 bg-[#fef3f2] px-4 py-3 text-sm text-[#b42318]">{err}</div>}

      {/* G2: Scheduled Job Health Monitoring */}
      {jobHealth.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Reminder &amp; Cleanup Job Health</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {jobHealth.map((j) => (
              <div key={j.job_name} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <p className="font-semibold text-slate-900">{j.job_name.replace(/_/g, ' ')}</p>
                <p className="mt-0.5 text-slate-600">
                  Status: <strong className={j.status === 'succeeded' ? 'text-teal-800' : j.status === 'failed' ? 'text-red-700' : 'text-amber-800'}>{j.status}</strong>
                </p>
                <p className="mt-0.5 text-slate-500">
                  {j.lastRunAt
                    ? `${new Date(j.lastRunAt).toLocaleString('en-IN', { timeZone })} (${timeZone})`
                    : 'Not yet triggered (enable pg_cron)'}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Device Web Push Control */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">This Device’s Web Push Status</h2>
            <p className="text-sm text-slate-600">
              {pushSubscribed
                ? 'Active. This device can receive background alerts even when the site is closed.'
                : 'Not enabled on this device yet.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {pushSubscribed ? (
              <>
                <button type="button" onClick={sendTestPush} className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                  <Bell className="h-4 w-4" /> {label('sendTest')}
                </button>
                <button type="button" onClick={disablePush} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium">
                  <BellOff className="h-4 w-4" /> {t('notifications.disablePush')}
                </button>
              </>
            ) : (
              <button type="button" onClick={enablePush} className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white">
                <Bell className="h-4 w-4" /> {t('notifications.enablePush')}
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 sm:grid-cols-2">
          <div>
            <strong>iPhone / iPad users (iOS 16.4+):</strong> Web Push works <em>only</em> after you
            tap <strong>Share → Add to Home Screen</strong> in Safari and open MediNexora from your
            Home Screen icon.
          </div>
          <div>
            <strong>Android &amp; reliability note:</strong> Some phones (Xiaomi, Oppo, Vivo, Realme,
            Samsung) pause background browsers to save battery. Always keep a phone alarm as your
            primary backup for critical medicines.
          </div>
        </div>
      </section>

      <form onSubmit={savePrefs} className="space-y-6">
        {/* Category 1 & 2: Medical Alerts */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">1. Medical &amp; Appointment Alerts</h2>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-sm">
            <span><strong>Medicine reminders</strong> (based on your prescribed schedules)</span>
            <input type="checkbox" checked={p.medicine_reminders_enabled} onChange={(e) => setP({ ...p, medicine_reminders_enabled: e.target.checked })} className="h-5 w-5 accent-teal-700" />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-sm">
            <span><strong>Appointment reminders</strong> (separate from medicines)</span>
            <input type="checkbox" checked={p.appointment_reminders_enabled} onChange={(e) => setP({ ...p, appointment_reminders_enabled: e.target.checked })} className="h-5 w-5 accent-teal-700" />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-sm">
            <span><strong>Medicine refill alerts</strong> (in-app low-supply notifications)</span>
            <input type="checkbox" checked={p.refill_alerts_enabled} onChange={(e) => setP({ ...p, refill_alerts_enabled: e.target.checked })} className="h-5 w-5 accent-teal-700" />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-sm">
            <span><strong>Caregiver alerts</strong> (saved in your account only, no email or SMS yet)</span>
            <input type="checkbox" checked={p.caregiver_alerts_enabled} onChange={(e) => setP({ ...p, caregiver_alerts_enabled: e.target.checked })} className="h-5 w-5 accent-teal-700" />
          </label>
          <p className="text-xs text-[#486581]">
            Time zone: <strong>{timeZone}</strong> · Quiet hours for lifestyle nudges: <strong>{p.bedtime} → {p.wake_time}</strong>. Critical medicine reminders follow your prescribed schedule.
          </p>
          <label className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-sm">
            <span>
              <strong>Show medicine &amp; hospital names on lock screen</strong>
              <br />
              <span className="text-xs text-slate-600">
                Recommended OFF for privacy. When off, lock-screen alerts display generic text only.
              </span>
            </span>
            <input type="checkbox" checked={p.show_sensitive_details} onChange={(e) => setP({ ...p, show_sensitive_details: e.target.checked })} className="mt-1 h-5 w-5 accent-amber-700" />
          </label>
        </section>

        {/* Category 3 & 4: Optional Lifestyle & Funny Notifications */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-start gap-2">
            <Sparkles className="mt-0.5 h-5 w-5 text-indigo-600" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                2. Lifestyle &amp; Funny Notifications (Optional, off by default)
              </h2>
              <p className="text-xs text-slate-600">
                Kept completely separate from serious medical alerts. Never claim to treat or cure
                any condition. Tip: Keeping these in-app prevents accidental browser muting of your
                medicine reminders.
              </p>
            </div>
          </div>

          <label className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 text-sm font-medium">
            <span>Enable friendly lifestyle reminders</span>
            <input type="checkbox" checked={p.lifestyle_enabled} onChange={(e) => setP({ ...p, lifestyle_enabled: e.target.checked })} className="h-5 w-5 accent-indigo-700" />
          </label>

          {p.lifestyle_enabled && (
            <div className="space-y-4 pt-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Delivery mode</label>
                  <select
                    value={p.lifestyle_delivery_mode}
                    onChange={(e) => setP({ ...p, lifestyle_delivery_mode: e.target.value as 'in_app' | 'push' })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="in_app">In-app inbox only (safest for medicine permissions)</option>
                    <option value="push">Web Push + In-app</option>
                  </select>
                </div>
                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2 text-sm">
                  <span>Use funny tone (vs. simple)</span>
                  <input type="checkbox" checked={p.funny_enabled} onChange={(e) => setP({ ...p, funny_enabled: e.target.checked })} className="h-4 w-4 accent-indigo-700" />
                </label>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 text-sm">
                {[
                  { key: 'morning_enabled', label: 'Morning check-in' },
                  { key: 'afternoon_enabled', label: 'Afternoon check-in' },
                  { key: 'evening_enabled', label: 'Evening check-in' },
                  { key: 'night_enabled', label: 'Night wind-down' },
                  { key: 'water_enabled', label: 'Water reminders' },
                  { key: 'walking_enabled', label: 'Walking reminder (optional)' },
                ].map(({ key, label }) => (
                  <label key={key} className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(p[key as keyof Prefs])}
                      onChange={(e) => setP({ ...p, [key]: e.target.checked })}
                      className="h-4 w-4 accent-indigo-700"
                    />
                  </label>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-sm">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Wake-up time</label>
                  <input type="time" value={p.wake_time} onChange={(e) => setP({ ...p, wake_time: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Bedtime (quiet starts)</label>
                  <input type="time" value={p.bedtime} onChange={(e) => setP({ ...p, bedtime: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Walking time</label>
                  <input type="time" value={p.walking_time} onChange={(e) => setP({ ...p, walking_time: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Water interval (min)</label>
                  <input type="number" min={30} max={480} step={15} value={p.water_interval_minutes} onChange={(e) => setP({ ...p, water_interval_minutes: Number(e.target.value) })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Max per day</label>
                  <input type="number" min={1} max={8} value={p.max_lifestyle_per_day} onChange={(e) => setP({ ...p, max_lifestyle_per_day: Number(e.target.value) })} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                <p className="font-semibold text-slate-800">Sample messages ({p.funny_enabled ? 'Funny' : 'Simple'} style):</p>
                <ul className="mt-2 space-y-1">
                  {LIFESTYLE_CATEGORIES.map((c) => (
                    <li key={c.key}>
                      <strong>{c.label}:</strong>{' '}
                      {p.funny_enabled ? c.funnyExamples[0] : c.simpleExamples[0]}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>

        {/* "Saved" until something is edited; then the save button comes back. */}
        <div className="flex flex-wrap items-center gap-3" aria-live="polite">
          {unsaved || busy ? (
            <>
              <button type="submit" disabled={busy} className="mnx-btn-primary px-6">
                {busy ? t('common.working') : t('notifications.savePrefs')}
              </button>
              {!busy && <span className="text-sm font-medium text-amber-900">{label('unsaved')}</span>}
            </>
          ) : (
            <span className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-300 bg-[#eefaf7] px-6 text-sm font-semibold text-teal-900">
              <Check className="h-4 w-4" aria-hidden="true" /> {label('saved')}
            </span>
          )}
        </div>
      </form>

      {/* In-App Notification Inbox */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">{t('notifications.recentHeading')}</h2>
        {inbox.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No notifications yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {inbox.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-slate-700">
                      {item.category}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">{item.title}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{item.body}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {new Date(item.created_at).toLocaleString('en-IN', { timeZone })} ({timeZone})
                  </p>
                </div>
                {!item.read_at && (
                  <button
                    type="button"
                    onClick={async () => {
                      await markNotificationReadAction(item.id);
                      router.refresh();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700"
                  >
                    <Check className="h-3.5 w-3.5" /> {t('notifications.markRead')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
