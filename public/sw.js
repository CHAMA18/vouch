// Vouch service worker: offline shell support plus browser alerts for live Vouch
// notifications while the app is open in a background tab.
const SHELL_CACHE = 'vouch-shell-v1';
const SHELL_ASSETS = ['/', '/index.html', '/site.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

const OFFLINE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vouch is offline</title><style>body{font-family:system-ui,sans-serif;background:#f6f3ec;color:#14140f;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}h1{font-size:24px;letter-spacing:-.03em}p{max-width:380px;color:#5e5e52}</style></head><body><main><h1>You are offline</h1><p>Vouch needs a connection to load fresh deals. Your saved pages stay on this device. Reconnect and try again.</p><p><button onclick="location.reload()" style="padding:10px 18px;border-radius:999px;border:0;background:#14140f;color:#fff;font-weight:700">Try again</button></p></main></body></html>';

// Never cache API responses, auth, or cross-origin requests.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/.well-known')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || new Response(OFFLINE_HTML, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        })
    );
    return;
  }

  // Static build assets and icons: serve from cache first, then fill the cache.
  const isAsset = url.pathname.startsWith('/assets/') || /\.(?:js|css|png|jpg|jpeg|webp|svg|woff2?|ico|webmanifest)$/i.test(url.pathname);
  if (!isAsset) return;
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      });
    })
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'skip-waiting') {
    event.waitUntil(self.skipWaiting());
    return;
  }
  if (data.type !== 'notify' || !data.title) return;
  event.waitUntil(
    self.registration.showNotification(String(data.title), {
      body: String(data.body || ''),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag ? String(data.tag) : undefined,
      data: { url: data.url || '/' },
    }).catch(() => {})
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(url).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
