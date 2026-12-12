// Слой доступа к данным. Сейчас — локальные демо-данные; для подключения бэкенда
// задайте STORE.api.baseUrl в config.js (контракт описан там же) — остальной код менять не нужно.
import { STORE } from './config.js';
import { CATEGORIES } from './data/categories.js';
import { PRODUCTS } from './data/products.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const demoError = new URLSearchParams(location.search).get('demo_error'); // catalog | order — проверка состояния ошибки
let failedOnce = { catalog: false, order: false };

let cache = null;
export const peekCatalog = () => cache; // синхронный доступ после загрузки

const LS_KEY = (STORE.storagePrefix || '') + 'catalog';
const ICONS = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.icon]));

// Приводим ответ таблицы к форме, которую ждёт магазин; кривые строки отбрасываем.
function normalize(raw) {
  if (!raw || !Array.isArray(raw.products) || !Array.isArray(raw.categories)) return null;
  const categories = raw.categories.filter((c) => c && c.id && c.title)
    .map((c) => ({ id: String(c.id), title: String(c.title), short: String(c.short || c.title), icon: ICONS[c.id] || 'spark', cover: c.cover || '' }));
  const ids = new Set(categories.map((c) => c.id));
  const products = raw.products.filter((p) => p && p.id && p.title && ids.has(p.categoryId)).map((p) => ({
    art: 'organizer', tint: 'grey', short: '', description: '', specs: [], images: [], oldPrice: null, badge: null, popularity: 40,
    createdAt: '2026-01-01', stock: 0, tags: [], priceFinal: true, ...p,
    price: typeof p.price === 'number' && p.price >= 0 ? p.price : null,
    views: (raw.views && Number(raw.views[p.id])) || 0, // сколько людей смотрели товар (из статистики таблицы)
  }));
  if (!products.length || !categories.length) return null; // пустая таблица — не затираем магазин
  return { products, categories, featured: Array.isArray(raw.featured) ? raw.featured : null, settings: raw.settings || {} };
}

// Контакты, города, доставка и витрина из таблицы поверх значений из config.js
function applySettings(d) {
  const s = d.settings || {};
  if (s.contacts) Object.assign(STORE.contacts, s.contacts);
  if (s.cities && s.cities.length) STORE.cities = s.cities;
  if (s.pickupPoints && s.pickupPoints.length) STORE.pickupPoints = s.pickupPoints;
  if (s.delivery) STORE.delivery = { ...STORE.delivery, ...s.delivery };
  if (d.featured && STORE.featured) STORE.featured.items = d.featured;
}

const readSaved = () => { try { return normalize(JSON.parse(localStorage.getItem(LS_KEY))); } catch { return null; } };
const save = (raw) => { try { localStorage.setItem(LS_KEY, JSON.stringify(raw)); } catch { /* не критично */ } };

// Запрос к таблице. Если ответ не успел за timeoutMs — магазин открывается без ожидания,
// а сам запрос не обрывается: доедет в фоне и сохранится, и со следующего открытия каталог свежий.
function fromSheet(timeoutMs) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const hardStop = ctl && setTimeout(() => ctl.abort(), 30000); // совсем зависший запрос всё же обрываем
  const request = (async () => {
    try {
      const res = await fetch(STORE.admin.url + '?action=catalog', { signal: ctl ? ctl.signal : undefined, redirect: 'follow' });
      if (!res.ok) return null;
      const raw = await res.json();
      const data = normalize(raw);
      if (data) save(raw);
      return data;
    } catch { return null; } finally { if (hardStop) clearTimeout(hardStop); }
  })();
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  return Promise.race([request, late]).finally(() => clearTimeout(timer));
}

export async function getCatalog() {
  if (cache) return cache;
  const local = { products: PRODUCTS, categories: CATEGORIES };
  if (STORE.admin && STORE.admin.url && !demoError) {
    const saved = readSaved();
    // есть сохранённый каталог — ждём таблицу недолго, иначе открываем сразу с сохранённым; нет — ждём дольше
    const fresh = await fromSheet(saved ? STORE.admin.refreshMs : STORE.admin.timeoutMs);
    const data = fresh || saved;
    if (data) { applySettings(data); cache = { products: data.products, categories: data.categories }; return cache; }
    cache = local;
    return cache;
  }
  if (STORE.api.baseUrl) {
    const res = await fetch(STORE.api.baseUrl + '/catalog');
    if (!res.ok) throw new Error('Каталог недоступен (' + res.status + ')');
    cache = await res.json();
    return cache;
  }
  await wait(STORE.api.latencyMs);
  if (demoError === 'catalog' && !failedOnce.catalog) { failedOnce.catalog = true; throw new Error('Не удалось загрузить каталог'); }
  cache = local;
  return cache;
}

// Отправка заказа. Без baseUrl — ДЕМО: ничего никуда не отправляется, оплата не проводится.
export async function submitOrder(order) {
  if (STORE.api.baseUrl) {
    const res = await fetch(STORE.api.baseUrl + '/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(order),
    });
    if (!res.ok) throw new Error('Заказ не принят (' + res.status + ')');
    return { demo: false, ...(await res.json()) };
  }
  await wait(STORE.orders.mode === 'telegram' ? 400 : 900);
  if (demoError === 'order' && !failedOnce.order) { failedOnce.order = true; throw new Error('Не удалось оформить заказ'); }
  // режим 'telegram': заказ уходит сообщением из чата Telegram (см. order-text.js), сервер не нужен
  return { demo: STORE.orders.mode !== 'telegram' };
}
