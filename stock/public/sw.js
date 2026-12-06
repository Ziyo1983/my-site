'use strict';
// Простой service worker: кэширует только «оболочку» приложения (HTML/CSS/JS),
// чтобы приложение открывалось быстро. Данные (API) и фото всегда берутся с сервера.
const CACHE = 'stock-shell-v1';
const SHELL = ['./', 'app.css', 'app.js', 'vendor/jsQR.js', 'vendor/qrcode.js', 'icons/icon.svg', 'manifest.webmanifest'];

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
  // сначала сеть (чтобы обновления доходили), при её отсутствии — кэш
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('./'))));
});
