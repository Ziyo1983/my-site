'use strict';
// Service worker: faqat ilova qobig'ini keshlaydi (tez ochilish). API HECH QACHON keshlanmaydi —
// moliyaviy ma'lumot doim serverdan keladi, offlayn yozish yo'q (ma'lumot to'qnashuvi bo'lmasligi uchun).
const CACHE = 'tint-shell-v67';
const SHELL = ['./', 'index.html', 'app.css', 'i18n.js', 'ui.js', 'drafts.js', 'app.js', 'views.js', 'views2.js', 'views3.js', 'cars.js', 'books.js', 'warranty.js', 'qr.js', 'qrcard.js', 'icon.svg', 'logo.jpg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Avval tarmoq (yangi versiya), tarmoq bo'lmasa — kesh
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

// Telefonga bildirishnoma (Web Push): xabar ilova yopiq bo'lsa ham ko'rsatiladi
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(String(d.title || 'Reboot Tint'), { body: String(d.body || ''), icon: 'logo-192.png', badge: 'logo-32.png', tag: d.tag ? String(d.tag) : undefined, renotify: !!d.tag, data: { url: typeof d.url === 'string' ? d.url : '/#/appointments' } }),
    self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'push' }))),
  ]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // faqat o'z saytimiz ichidagi manzil
  let url = new URL('/#/appointments', self.location.origin);
  try { const u = new URL((e.notification.data && e.notification.data.url) || '/#/appointments', self.location.origin); if (u.origin === self.location.origin) url = u; } catch { /* standart */ }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (cs) => {
    const c = cs.find((x) => new URL(x.url).origin === self.location.origin);
    if (c) { await c.focus(); try { await c.navigate(url.href); return; } catch { /* yangi oyna */ } }
    await self.clients.openWindow(url.href);
  }));
});
