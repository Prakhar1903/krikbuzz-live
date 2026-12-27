/* global files, version */
const prefix = 'kriqbuzz-static-';
const shell = prefix + version;
const allowed = new Set(files);

// A failed install leaves the previous worker and its complete shell in place.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shell);
    await Promise.all(files.map(async path => {
      const response = await fetch(path, { cache: 'reload', credentials: 'omit', redirect: 'error' });
      if (!response.ok || /no-store/i.test(response.headers.get('cache-control') || '') ||
          (path !== '/index.html' && response.headers.get('content-type')?.includes('text/html'))) {
        throw new Error('Unavailable shell asset ' + path);
      }
      await cache.put(path, response);
    }));
  })());
});

// Deliberately wait for existing tabs to close before retiring their bundles.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== shell) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function networkFirstShell(req, path) {
  try {
    const res = await fetch(req);
    if (res && res.ok) return res;
  } catch {
    // Offline or network error falls back to the cached shell below.
  }
  const hit = await caches.match(path, { cacheName: shell });
  return hit || fetch(req);
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || req.headers.has('authorization')) return;
  const path = req.mode === 'navigate' && url.pathname === '/' ? '/index.html' : url.pathname;
  if (!allowed.has(path) || (url.search && path !== '/index.html')) return;
  event.respondWith(
    path === '/index.html'
      ? networkFirstShell(req, path)
      : caches.match(path, { cacheName: shell }).then(hit => hit || fetch(req)),
  );
});

function sanitizeLocalRoute(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || rawUrl.startsWith('//')) {
    return '/?tab=live';
  }
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin !== self.location.origin) return '/?tab=live';
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return '/?tab=live';
  }
}

self.addEventListener('push', event => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (!payload || typeof payload !== 'object' || payload.type !== 'wicket') return;
  if (typeof payload.title !== 'string' || typeof payload.body !== 'string') return;
  const tag = typeof payload.tag === 'string' && payload.tag.length > 0
    ? payload.tag
    : `krikbuzz-wicket-${String(payload.matchId || 'demo')}-${String(payload.seq || '0')}`;
  const targetUrl = sanitizeLocalRoute(payload.url);

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    const hasFocusedMatchTab = windowClients.some(client => {
      if (!client || typeof client.url !== 'string') return false;
      try {
        const clientUrl = new URL(client.url);
        return clientUrl.origin === self.location.origin &&
          client.visibilityState === 'visible' &&
          client.focused === true;
      } catch {
        return false;
      }
    });
    if (hasFocusedMatchTab) return;

    await self.registration.showNotification(payload.title, {
      body: payload.body,
      tag,
      renotify: false,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: targetUrl },
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetPath = sanitizeLocalRoute(event.notification.data && event.notification.data.url);
  const fullTargetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of windowClients) {
      if (!client || typeof client.url !== 'string') continue;
      try {
        const clientUrl = new URL(client.url);
        if (clientUrl.origin === self.location.origin) {
          if (typeof client.focus === 'function') {
            await client.focus();
          }
          if (clientUrl.pathname !== '/' && typeof client.navigate === 'function') {
            await client.navigate(fullTargetUrl);
          }
          return;
        }
      } catch {
        // Ignore malformed client URLs
      }
    }
    if (typeof self.clients.openWindow === 'function') {
      await self.clients.openWindow(fullTargetUrl);
    }
  })());
});
