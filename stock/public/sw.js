'use strict';
// Service worker: кэширует «оболочку» приложения (HTML/CSS/JS), чтобы оно открывалось сразу,
// не дожидаясь сервера. Данные (API) и фото всегда берутся с сервера.
// Схема «сразу из кэша + обновление в фоне»: этот запуск быстрый, свежая версия подхватывается
// в фоне и появится при следующем открытии.
const CACHE = 'stock-shell-v4';
const SHELL = ['./', 'app.css', 'app.js', 'vendor/jsQR.js', 'vendor/qrcode.js', 'icons/icon.svg', 'icons/logo.png', 'icons/logo-96.png', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/photos/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // страницу открывают с разными «#...», в кэше она лежит под './'
    const key = e.request.mode === 'navigate' ? './' : e.request;
    const cached = await cache.match(key, { ignoreSearch: true });
    const refresh = fetch(e.request).then((r) => { if (r.ok) cache.put(key, r.clone()); return r; });
    if (cached) { e.waitUntil(refresh.catch(() => {})); return cached; }
    return refresh.catch(() => cache.match('./'));
  })());
});
