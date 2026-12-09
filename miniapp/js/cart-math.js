// Расчёт корзины. Цены берутся из каталога, а не из localStorage — чтобы не устаревали.
import { STORE } from './config.js';
import { store } from './store.js';

export function cartItems(products) {
  const cart = store.cart();
  return products.filter((p) => cart[p.id] > 0).map((p) => ({ p, qty: cart[p.id] }));
}

export function totals(items) {
  const count = items.reduce((s, i) => s + i.qty, 0);
  const subtotal = items.reduce((s, i) => s + i.p.price * i.qty, 0);
  const savings = items.reduce((s, i) => s + (i.p.oldPrice ? (i.p.oldPrice - i.p.price) * i.qty : 0), 0);
  const fee = STORE.delivery.fee; // null → стоимость уточняет оператор
  return { count, subtotal, savings, fee, total: subtotal + (fee || 0) };
}
