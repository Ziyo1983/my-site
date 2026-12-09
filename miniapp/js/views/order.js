import { html, raw, setHTML, money, formatDate } from '../utils.js';
import { icon } from '../ui/icons.js';
import { emptyState } from '../ui/states.js';
import { store } from '../store.js';

export function orderView(el, ctx, id) {
  const o = store.getOrder(id);
  if (!o) {
    setHTML(el, emptyState({ icon: 'box', title: 'Заказ не найден', action: { act: 'go', href: '#/profile', label: 'К моим заказам' } }));
    return;
  }
  const c = o.customer;
  setHTML(el, html`
  <div class="done">
    <div class="done-mark">${raw(icon('check'))}</div>
    <h1>Заказ ${o.id} оформлен</h1>
    <p class="muted center">${o.demo
      ? 'Это демонстрация: заказ сохранён только на этом устройстве, магазину он не отправлен, оплата не проводилась.'
      : 'Мы получили заказ и свяжемся с вами для подтверждения.'}</p>
    <section class="card">
      <div class="kv"><span>Номер</span><b>${o.id}</b></div>
      <div class="kv"><span>Дата</span><b>${formatDate(o.createdAt)}</b></div>
      <div class="kv"><span>Получатель</span><b>${c.name}, ${c.phone}</b></div>
      <div class="kv"><span>${c.method === 'pickup' ? 'Самовывоз' : 'Доставка'}</span><b>${c.method === 'pickup' ? c.pickup : c.city + ', ' + c.address}</b></div>
      ${c.comment ? html`<div class="kv"><span>Комментарий</span><b>${c.comment}</b></div>` : ''}
      <ul class="mini-lines">${o.items.map((i) => html`<li><span>${i.title}</span><em>${i.qty} × ${money(i.price)}</em></li>`)}</ul>
      <div class="sum-total"><span>Итого</span><b>${money(o.totals.total)}</b></div>
    </section>
    <a class="btn btn-primary btn-block btn-lg" href="#/catalog">Продолжить покупки</a>
    <a class="btn btn-soft btn-block" href="#/profile?open=orders">Мои заказы</a>
  </div>`);
}
