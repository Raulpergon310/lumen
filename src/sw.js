// Web version: shows the notices (new titles, requests, recommendations; js/push.js, social/push.js) and opens the
// title when one is pressed. It doesn't touch the page's requests or keep copies of anything.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Lumen', {
    body: d.body || 'Hay algo nuevo',
    icon: 'icon.png',
    tag: d.tag,
    lang: 'es',
    data: { url: d.url },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = String(e.notification.data?.url || '');
  const hash = /^#\/(home|requests|item\/[0-9a-f]+)$/i.test(url) ? url : '#/home';
  e.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((c) => c.url.startsWith(self.registration.scope));
    if (!page) return self.clients.openWindow(self.registration.scope + hash);
    page.postMessage({ lumenOpen: hash });
    return page.focus();
  })());
});
