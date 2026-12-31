// Medinexora Service Worker
// 1. iOS Safari requirement: every push event MUST immediately call showNotification().
// 2. Offline Emergency Assistance: caches ONLY the public /emergency page & icons.
//    NEVER caches private authenticated routes (/dashboard, /folders, /api/*, /card/*).

const EMERGENCY_CACHE = 'mnx-emergency-v1';
const PUBLIC_OFFLINE_ASSETS = ['/emergency', '/manifest.json', '/icons/icon-192.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(EMERGENCY_CACHE)
      .then((cache) => cache.addAll(PUBLIC_OFFLINE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('mnx-emergency-') && k !== EMERGENCY_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Strictly limit offline caching to the public /emergency route & manifest/icon
  if (url.pathname === '/emergency') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(EMERGENCY_CACHE).then((cache) => cache.put('/emergency', clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/emergency').then((cached) => cached || new Response('Offline — please dial your local emergency number directly (112, 911, 999, or 000).', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))),
    );
    return;
  }

  if (url.pathname === '/manifest.json' || url.pathname === '/icons/icon-192.svg') {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req)),
    );
  }
});

// Browsers drop tabs and newlines and read "\" as "/", which could turn a path into another website.
const UNSAFE_URL_CHARS = /[\u0000-\u001f\\]/;

self.addEventListener('push', (event) => {
  let payload = {
    title: 'MediNexora Reminder',
    body: 'Open MediNexora to check your scheduled reminder.',
    tag: 'medinexora-reminder',
    url: '/dashboard',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : payload.title,
        body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body : payload.body,
        tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag : payload.tag,
        url:
          typeof parsed.url === 'string' &&
          parsed.url.startsWith('/') &&
          !parsed.url.startsWith('//') &&
          !parsed.url.startsWith('/\\') &&
          !UNSAFE_URL_CHARS.test(parsed.url)
            ? parsed.url
            : '/dashboard',
      };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text.slice(0, 240);
    }
  }

  // Also tell open MediNexora pages, so the alert is seen inside the website too.
  const tellOpenPages = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((pages) =>
      pages.forEach((page) => page.postMessage({ type: 'mnx-alert', title: payload.title, body: payload.body, tag: payload.tag })),
    )
    .catch(() => {});

  event.waitUntil(
    Promise.all([tellOpenPages, self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      renotify: true,
      data: { url: payload.url },
    })]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data && event.notification.data.url;
  const targetUrl =
    typeof rawUrl === 'string' &&
    rawUrl.startsWith('/') &&
    !rawUrl.startsWith('//') &&
    !rawUrl.startsWith('/\\') &&
    !UNSAFE_URL_CHARS.test(rawUrl)
      ? rawUrl
      : '/dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
