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

export async function getCatalog() {
  if (cache) return cache;
  if (STORE.api.baseUrl) {
    const res = await fetch(STORE.api.baseUrl + '/catalog');
    if (!res.ok) throw new Error('Каталог недоступен (' + res.status + ')');
    cache = await res.json();
    return cache;
  }
  await wait(STORE.api.latencyMs);
  if (demoError === 'catalog' && !failedOnce.catalog) { failedOnce.catalog = true; throw new Error('Не удалось загрузить каталог'); }
  cache = { products: PRODUCTS, categories: CATEGORIES };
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
