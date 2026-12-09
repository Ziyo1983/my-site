import { html, raw, setHTML, money, formatDate } from '../utils.js';
import { icon } from '../ui/icons.js';
import { emptyState } from '../ui/states.js';
import { store } from '../store.js';
import { orderText, telegramOrderUrl } from '../order-text.js';

// Копирование текста заказа (запасной путь, если чат не открылся)
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* запасной вариант ниже */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove(); return ok;
}

export function orderView(el, ctx, id) {
  const o = store.getOrder(id);
  if (!o) {
    setHTML(el, emptyState({ icon: 'box', title: 'Заказ не найден', action: { act: 'go', href: '#/profile', label: 'К моим заказам' } }));
    return;
  }
  const c = o.customer, live = o.channel === 'telegram';

  setHTML(el, html`
  <div class="done">
    <div class="done-mark">${raw(icon(live ? 'telegram' : 'check'))}</div>
    <h1>${live ? `Заказ ${o.id} создан` : `Заказ ${o.id} оформлен`}</h1>
    <p class="muted center">${live
      ? 'Остался один шаг: отправьте заказ нам в Telegram. Пока вы не нажали «Отправить» в чате, магазин заказ не получил. Оплата в приложении не проводится.'
      : 'Это демонстрация: заказ сохранён только на этом устройстве, магазину он не отправлен, оплата не проводилась.'}</p>
    ${live ? html`
      <a class="btn btn-primary btn-block btn-lg" id="send-tg" href="${telegramOrderUrl(o)}" data-tg target="_blank" rel="noopener">${raw(icon('telegram'))}Отправить заказ в Telegram</a>
      <button class="btn btn-soft btn-block" id="copy-order" type="button">Скопировать текст заказа</button>
      <p class="muted center small" id="send-note" ${raw(o.status === 'Чат открыт' ? '' : 'hidden')}>Чат открыт. Если сообщение не ушло, нажмите кнопку ещё раз или скопируйте текст и отправьте вручную.</p>` : ''}
    <section class="card">
      <div class="kv"><span>Номер</span><b>${o.id}</b></div>
      <div class="kv"><span>Дата</span><b>${formatDate(o.createdAt)}</b></div>
      <div class="kv"><span>Получатель</span><b>${c.name}, ${c.phone}</b></div>
      <div class="kv"><span>${c.method === 'pickup' ? 'Самовывоз' : 'Доставка'}</span><b>${c.method === 'pickup' ? c.pickup : c.city + ', ' + c.address}</b></div>
      ${c.comment ? html`<div class="kv"><span>Комментарий</span><b>${c.comment}</b></div>` : ''}
      <ul class="mini-lines">${o.items.map((i) => html`<li><span>${i.title}</span><em>${i.qty} × ${money(i.price)}</em></li>`)}</ul>
      <div class="sum-total"><span>Итого</span><b>${money(o.totals.total)}</b></div>
    </section>
    <a class="btn ${live ? 'btn-soft' : 'btn-primary'} btn-block ${live ? '' : 'btn-lg'}" href="#/catalog">Продолжить покупки</a>
    <a class="btn btn-soft btn-block" href="#/profile?open=orders">Мои заказы</a>
  </div>`);

  if (live) {
    el.querySelector('#send-tg').addEventListener('click', () => {
      store.updateOrder(o.id, { status: 'Чат открыт' });
      el.querySelector('#send-note').hidden = false;
    });
    el.querySelector('#copy-order').addEventListener('click', async () => {
      ctx.toast((await copyText(orderText(o))) ? 'Текст заказа скопирован' : 'Не удалось скопировать');
    });
  }
}
