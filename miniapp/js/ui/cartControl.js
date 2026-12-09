// Кнопка «В корзину» / степпер количества. Перерисовывается централизованно (см. app.js → refreshControls).
import { html, raw } from '../utils.js';
import { icon } from './icons.js';
import { store } from '../store.js';

export function cartControlInner(p, variant = 'card') {
  const q = store.qty(p.id);
  if (p.price == null) return html`<button class="btn btn-soft btn-block ${variant === 'card' ? 'btn-sm' : ''}" disabled>Пока недоступно</button>`;
  if (p.stock <= 0) return html`<button class="btn btn-soft btn-block" disabled>Нет в наличии</button>`;
  if (q === 0) {
    return html`<button class="btn btn-primary btn-block ${variant === 'card' ? 'btn-sm' : ''}" data-act="add" data-id="${p.id}">
      ${raw(icon('cart'))}<span>В корзину</span></button>`;
  }
  return html`<div class="stepper ${variant === 'card' ? 'stepper-sm' : ''}" role="group" aria-label="Количество">
    <button data-act="dec" data-id="${p.id}" aria-label="Уменьшить количество">${raw(icon('minus'))}</button>
    <span aria-live="polite">${q}</span>
    <button data-act="inc" data-id="${p.id}" aria-label="Увеличить количество">${raw(icon('plus'))}</button>
  </div>`;
}

export const cartControl = (p, variant = 'card') =>
  html`<div class="cart-ctl" data-ctl data-id="${p.id}" data-variant="${variant}">${cartControlInner(p, variant)}</div>`;
