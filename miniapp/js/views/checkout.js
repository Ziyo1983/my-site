import { STORE } from '../config.js';
import { html, raw, setHTML } from '../utils.js';
import { icon } from '../ui/icons.js';
import { emptyState } from '../ui/states.js';
import { store } from '../store.js';
import { tg } from '../telegram.js';
import { track, logOrder } from '../analytics.js';
import { submitOrder } from '../api.js';
import { go } from '../router.js';
import { cartItems, totals } from '../cart-math.js';
import { summaryRows } from './cart.js';

export function formatPhone(value) {
  let d = value.replace(/\D/g, '');
  if (value.trim().startsWith('+998') || (d.length > 9 && d.startsWith('998'))) d = d.slice(3);
  d = d.slice(0, 9);
  if (!d) return '';
  return '+998 ' + [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean).join(' ');
}
const phoneOk = (v) => v.replace(/\D/g, '').length === 12;

export function checkoutView(el, ctx) {
  const items = cartItems(ctx.products);
  if (!items.length) {
    setHTML(el, emptyState({ icon: 'cart', title: 'Корзина пуста', text: 'Чтобы оформить заказ, добавьте хотя бы один товар.', action: { act: 'go', href: '#/catalog', label: 'Перейти в каталог' } }));
    return;
  }
  const t = totals(items);
  const user = tg.user();
  const d = { method: 'delivery', city: STORE.cities[0], ...store.draft() };
  if (!d.name && user) d.name = user.name;

  const field = (name, label, control, hint) => html`<div class="field" data-field="${name}">
    <label for="f-${name}">${label}</label>${control}<p class="field-error" id="e-${name}" role="alert" hidden></p>${hint ? html`<p class="field-hint">${hint}</p>` : ''}</div>`;

  setHTML(el, html`
  <form class="checkout" id="checkout" novalidate>
    <h1 class="sr-only">Оформление заказа</h1>
    <section class="card">
      <h2>Контакты</h2>
      ${field('name', 'Имя', html`<input id="f-name" name="name" type="text" autocomplete="name" placeholder="Как к вам обращаться" value="${d.name || ''}" required>`)}
      ${field('phone', 'Телефон', html`<input id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123 45 67" value="${d.phone || ''}" required>`)}
    </section>

    <section class="card">
      <h2>Получение</h2>
      <div class="segmented" role="radiogroup" aria-label="Способ получения">
        <label><input type="radio" name="method" value="delivery" ${raw(d.method === 'delivery' ? 'checked' : '')}><span>${raw(icon('truck'))}Доставка</span></label>
        <label><input type="radio" name="method" value="pickup" ${raw(d.method === 'pickup' ? 'checked' : '')}><span>${raw(icon('pin'))}Самовывоз</span></label>
      </div>
      ${field('city', 'Город', html`<select id="f-city" name="city">${STORE.cities.map((c) => html`<option ${raw(c === d.city ? 'selected' : '')}>${c}</option>`)}</select>`)}
      <div id="by-delivery">
        ${field('address', 'Адрес доставки', html`<textarea id="f-address" name="address" rows="2" placeholder="Улица, дом, квартира, ориентир">${d.address || ''}</textarea>`)}
      </div>
      <div id="by-pickup" hidden>
        ${field('pickup', 'Пункт самовывоза', html`<select id="f-pickup" name="pickup"><option value="">Выберите пункт</option>${STORE.pickupPoints.map((p) => html`<option ${raw(p === d.pickup ? 'selected' : '')}>${p}</option>`)}</select>`)}
      </div>
      ${field('comment', 'Комментарий (необязательно)', html`<textarea id="f-comment" name="comment" rows="2" placeholder="Удобное время, пожелания">${d.comment || ''}</textarea>`)}
    </section>

    <section class="card summary"><h2>Ваш заказ</h2>
      <ul class="mini-lines">${items.map(({ p, qty }) => html`<li><span>${p.title}</span><em>× ${qty}</em></li>`)}</ul>
      ${summaryRows(t)}
    </section>

    <p class="demo-banner">${raw(icon('alert'))}<span>${STORE.orders.mode === 'telegram'
      ? html`<b>Как это работает.</b> После нажатия откроется чат с магазином в Telegram с готовым текстом заказа: нажмите «Отправить». Оплата в приложении не проводится.`
      : html`<b>Демо-режим.</b> Заказ не отправляется в магазин, оплата не проводится и деньги не списываются.`}${STORE.pricesTemporary ? ' Цены в каталоге предварительные.' : ''}</span></p>
    <p class="form-error" id="form-error" role="alert" hidden></p>
    <button class="btn btn-primary btn-block btn-lg" id="submit" type="submit">Оформить заказ</button>
  </form>`);

  const form = el.querySelector('#checkout');
  const $ = (s) => form.querySelector(s);
  const byDelivery = $('#by-delivery'), byPickup = $('#by-pickup'), city = $('#f-city').closest('.field');

  function applyMethod() {
    const pickup = form.method.value === 'pickup';
    byDelivery.hidden = pickup; byPickup.hidden = !pickup; city.hidden = pickup;
  }
  applyMethod();

  const setErr = (name, msg) => {
    const e = $('#e-' + name), inp = $('#f-' + name);
    if (!e) return; // у поля нет блока ошибки (например, радиокнопки способа получения)
    e.hidden = !msg; e.textContent = msg || '';
    if (inp) inp.setAttribute('aria-invalid', msg ? 'true' : 'false');
  };
  const values = () => ({
    name: form.name.value.trim(), phone: form.phone.value.trim(), method: form.method.value,
    city: form.city.value, address: form.address.value.trim(), pickup: form.pickup.value, comment: form.comment.value.trim(),
  });
  const save = () => { const v = values(); store.saveDraft(v); };

  form.addEventListener('input', (e) => {
    if (e.target.name === 'phone') e.target.value = formatPhone(e.target.value);
    if (e.target.name) setErr(e.target.name, '');
    save();
  });
  form.addEventListener('change', (e) => { if (e.target.name === 'method') { applyMethod(); setErr('address', ''); setErr('pickup', ''); } save(); });

  function validate(v) {
    const errs = {};
    if (v.name.length < 2) errs.name = 'Введите имя';
    if (!phoneOk(v.phone)) errs.phone = 'Введите номер в формате +998 90 123 45 67';
    if (v.method === 'delivery' && v.address.length < 5) errs.address = 'Укажите адрес доставки';
    if (v.method === 'pickup' && !v.pickup) errs.pickup = 'Выберите пункт самовывоза';
    return errs;
  }

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const v = values(), errs = validate(v);
    ['name', 'phone', 'address', 'pickup'].forEach((k) => setErr(k, errs[k]));
    const first = Object.keys(errs)[0];
    if (first) { tg.haptic('error'); const t = $('#f-' + first); t.focus(); t.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }

    const btn = $('#submit'), err = $('#form-error');
    busy = true; err.hidden = true; btn.disabled = true; btn.classList.add('is-loading'); btn.textContent = 'Оформляем…';
    try {
      const order = {
        id: store.nextOrderId(), createdAt: new Date().toISOString(), demo: STORE.orders.mode !== 'telegram',
        channel: STORE.orders.mode === 'telegram' ? 'telegram' : 'demo',
        status: STORE.orders.mode === 'telegram' ? 'Ждёт отправки' : 'Демо-заказ',
        items: items.map(({ p, qty }) => ({ id: p.id, title: p.title, price: p.price, qty })),
        totals: t, customer: v,
      };
      const res = await submitOrder(order);
      order.demo = res.demo !== false;
      store.addOrder(order);
      logOrder(order);
      track('order', { pid: order.items.map((i) => i.id).join(','), title: order.items.map((i) => `${i.title} ×${i.qty}`).join('; '), qty: order.items.reduce((s, i) => s + i.qty, 0), sum: t.total });
      store.clearCart();
      store.saveDraft({ comment: '' });
      tg.haptic('success');
      go('#/order/' + order.id);
    } catch (ex) {
      err.textContent = (ex && ex.message ? ex.message : 'Не удалось оформить заказ') + '. Корзина сохранена — попробуйте ещё раз.';
      err.hidden = false; tg.haptic('error');
      btn.disabled = false; btn.classList.remove('is-loading'); btn.textContent = 'Оформить заказ';
      busy = false;
    }
  });
}
