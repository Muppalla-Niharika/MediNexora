function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const arr = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) arr[i] = rawData.charCodeAt(i);
  return arr;
}

/** Turns reminders on for this browser. Returns a message when it did not work, or null when it did. */
export async function turnOnReminders(): Promise<string | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return 'This browser cannot show reminders. On a phone, open MediNexora in Chrome (Android) or add it to your Home Screen from Safari (iPhone).';
  }
  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidKey) return 'Reminders are not set up on the server yet.';
  try {
    if ((await Notification.requestPermission()) !== 'granted') {
      return 'Notifications are blocked for this website. Tap the icon beside the web address, open Permissions, allow Notifications, then try again.';
    }
    const reg = await navigator.serviceWorker.ready;
    // Always start with a fresh registration: an old one can be dead without any error.
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    });
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    });
    return res.ok ? null : 'Could not save reminders for this device. Please try again.';
  } catch {
    return 'This browser could not connect to its notification service. Check your internet connection and try again.';
  }
}
