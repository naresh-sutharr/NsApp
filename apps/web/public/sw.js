const SHELL = 'nsapp-shell-v1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/icon-192.png', '/icon.svg'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('nsapp-shell') && n !== SHELL).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { // every route is the same app shell
    e.respondWith(fetch(e.request).then((r) => { if (r.ok && u.pathname === '/') { const c = r.clone(); caches.open(SHELL).then((s) => s.put('/', c)); } return r; }).catch(() => caches.match('/')));
  } else if (u.pathname.startsWith('/_next/static/') || /\.(png|svg|webmanifest)$/.test(u.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then((s) => s.put(e.request, c)); } return r; })));
  }
});
self.addEventListener('push', (e) => {
  const d = e.data?.json() ?? {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((w) => {
    if (w.some((c) => c.visibilityState === 'visible' && c.focused)) return;
    return self.registration.showNotification(d.title ?? 'NsApp', { body: d.body, icon: '/icon-192.png', badge: '/icon-192.png', tag: d.tag, renotify: true, requireInteraction: !!d.call, data: { url: d.url ?? '/' } });
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = e.notification.data?.url ?? '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((w) => { const c = w[0]; if (!c) return self.clients.openWindow(url); c.postMessage({ go: url }); return c.focus(); }));
});
