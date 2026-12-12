// Локальное состояние: корзина, избранное, заказы, черновик формы. Хранится в localStorage.
// Если localStorage недоступен (приватный режим), работает в памяти.
import { STORE } from './config.js';

const PFX = STORE.storagePrefix;
const mem = {};
const read = (key, fallback) => {
  try {
    const v = localStorage.getItem(PFX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return key in mem ? mem[key] : fallback; }
};
const write = (key, val) => {
  mem[key] = val;
  try { localStorage.setItem(PFX + key, JSON.stringify(val)); } catch { /* память */ }
};
const has = (key) => { try { return localStorage.getItem(PFX + key) !== null; } catch { return key in mem; } };

// Избранное на первом запуске пустое
const SEED_FAVS = [];

let cart = read('cart', {});         // { productId: qty }
let favs = has('favs') ? read('favs', []) : SEED_FAVS;
let orders = read('orders', []);     // созданные в демо заказы
let draft = read('draft', {});       // черновик формы оформления
if (!has('favs')) write('favs', favs);

const listeners = new Set();
const emit = (what) => listeners.forEach((fn) => fn(what));

export const store = {
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  // корзина
  cart: () => cart,
  qty: (id) => cart[id] || 0,
  cartCount: () => Object.values(cart).reduce((s, q) => s + q, 0),
  setQty(id, qty, max = STORE.maxQty) {
    qty = Math.max(0, Math.min(qty, max, STORE.maxQty));
    if (qty === 0) delete cart[id]; else cart[id] = qty;
    write('cart', cart); emit('cart');
    return qty;
  },
  clearCart() { cart = {}; write('cart', cart); emit('cart'); },
  pruneCart(validIds) { // убрать из корзины товары, которых больше нет в каталоге
    let changed = false;
    Object.keys(cart).forEach((id) => { if (!validIds.has(id) || !(cart[id] > 0)) { delete cart[id]; changed = true; } });
    if (changed) { write('cart', cart); emit('cart'); }
  },

  // избранное
  favs: () => favs,
  isFav: (id) => favs.includes(id),
  toggleFav(id) {
    favs = favs.includes(id) ? favs.filter((x) => x !== id) : [id, ...favs];
    write('favs', favs); emit('favs');
    return favs.includes(id);
  },

  // заказы
  orders: () => orders,
  getOrder: (id) => orders.find((o) => o.id === id),
  // Номер заказа уникален среди всех клиентов: «AB-МММДД-ххх» (месяц-день + 3 случайные цифры).
  // Раньше счётчик шёл на каждом телефоне с 1001, и у разных клиентов номера совпадали.
  nextOrderId() {
    const d = new Date();
    const md = String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const rnd = String(Math.floor(Math.random() * 900) + 100);
    return 'AB-' + md + '-' + rnd;
  },
  updateOrder(id, patch) { orders = orders.map((o) => (o.id === id ? { ...o, ...patch } : o)); write('orders', orders); emit('orders'); },
  addOrder(order) { orders = [order, ...orders]; write('orders', orders); emit('orders'); },

  // черновик формы
  draft: () => draft,
  saveDraft(patch) { draft = { ...draft, ...patch }; write('draft', draft); },

  // сброс всех демо-данных
  resetAll() {
    cart = {}; favs = SEED_FAVS.slice(); orders = []; draft = {};
    write('cart', cart); write('favs', favs); write('orders', orders); write('draft', draft); write('orderSeq', 1000);
    emit('cart'); emit('favs'); emit('orders');
  },
};
