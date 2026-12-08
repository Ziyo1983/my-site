'use strict';
// Service worker: faqat ilova qobig'ini keshlaydi (tez ochilish). API HECH QACHON keshlanmaydi —
// moliyaviy ma'lumot doim serverdan keladi, offlayn yozish yo'q (ma'lumot to'qnashuvi bo'lmasligi uchun).
const CACHE = 'tint-shell-v3';
const SHELL = ['./', 'index.html', 'app.css', 'i18n.js', 'ui.js', 'app.js', 'views.js', 'views2.js', 'icon.svg', 'logo.jpg', 'manifest.webmanifest'];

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
