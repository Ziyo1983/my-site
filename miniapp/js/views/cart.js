import { STORE } from '../config.js';
import { html, raw, setHTML, money, plural } from '../utils.js';
import { icon } from '../ui/icons.js';
import { productArt } from '../ui/art.js';
import { emptyState } from '../ui/states.js';
import { store } from '../store.js';
import { cartItems, totals } from '../cart-math.js';

export const summaryRows = (t) => html`
  <div class="sum-row"><span>Товары (${t.count} ${plural(t.count, ['шт.', 'шт.', 'шт.'])})</span><b>${money(t.subtotal)}</b></div>
  ${t.savings ? html`<div class="sum-row sum-save"><span>Ваша экономия</span><b>−${money(t.savings)}</b></div>` : ''}
  <div class="sum-row"><span>Доставка</span><b>${t.fee == null ? 'уточнит оператор' : t.fee === 0 ? 'бесплатно' : money(t.fee)}</b></div>
  <div class="sum-total"><span>Итого</span><b>${money(t.total)}</b></div>`;

export function cartView(el, ctx) {
  function paint() {
    const items = cartItems(ctx.products);
    if (!items.length) {
      setHTML(el, html`<div class="page-head"><h1>Корзина</h1></div>${emptyState({ icon: 'cart', title: 'Корзина пуста', text: 'Добавьте товары из каталога — они появятся здесь.', action: { act: 'go', href: '#/catalog', label: 'Перейти в каталог' } })}`);
      return;
    }
    const t = totals(items);
    setHTML(el, html`
      <div class="page-head"><h1>Корзина</h1><span class="muted">${t.count} шт.</span></div>
      <ul class="lines">${items.map(({ p, qty }) => html`
        <li class="line">
          <a class="line-img tint-${p.tint || 'grey'}" href="#/product/${p.id}" aria-label="${p.title}">${p.images && p.images[0] ? html`<img src="${p.images[0]}" alt="">` : raw(productArt(p.art))}</a>
          <div class="line-body">
            <a class="line-title" href="#/product/${p.id}">${p.title}</a>
            <div class="line-price"><b>${money(p.price * qty)}</b>${qty > 1 ? html`<span class="muted">${money(p.price)} × ${qty}</span>` : ''}</div>
            <div class="line-ctl">
              <div class="stepper stepper-sm" role="group" aria-label="Количество">
                <button data-act="dec" data-id="${p.id}" aria-label="Уменьшить количество">${raw(icon('minus'))}</button>
                <span>${qty}</span>
                <button data-act="inc" data-id="${p.id}" aria-label="Увеличить количество" ${raw(qty >= Math.min(p.stock, STORE.maxQty) ? 'disabled' : '')}>${raw(icon('plus'))}</button>
              </div>
              <button class="icon-btn icon-btn-plain" data-act="remove" data-id="${p.id}" aria-label="Удалить ${p.title}">${raw(icon('trash'))}</button>
            </div>
          </div>
        </li>`)}
      </ul>
      <section class="summary" aria-label="Итого">${summaryRows(t)}</section>
      <a class="btn btn-primary btn-block btn-lg" href="#/checkout">Перейти к оформлению</a>
      <a class="link-center" href="#/catalog">Продолжить покупки</a>`);
  }
  paint();
  return store.subscribe((what) => { if (what === 'cart') paint(); });
}
