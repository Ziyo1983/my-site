import { STORE } from '../config.js';
import { html, raw, setHTML, money, formatDate } from '../utils.js';
import { icon } from '../ui/icons.js';
import { store } from '../store.js';
import { tg } from '../telegram.js';
import { analyticsOn } from '../analytics.js';
import { telegramOrderUrl } from '../order-text.js';

export function profileView(el, ctx) {
  const user = tg.user();
  const name = user ? user.name || user.username : 'Гость';
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || 'G';
  const c = STORE.contacts;
  const orders = store.orders();
  const open = ctx.query.get('open');

  setHTML(el, html`
  <section class="card profile-card">
    <div class="avatar">${user && user.photo ? html`<img src="${user.photo}" alt="">` : initials}</div>
    <div>
      <h1>${name}</h1>
      <p class="muted">${user && user.username ? '@' + user.username : tg.inTelegram ? 'Telegram' : 'Открыто в браузере'}${user && user.lang ? ' · ' + user.lang.toUpperCase() : ''}</p>
    </div>
  </section>
  ${tg.inTelegram ? '' : html`<p class="hint">Данные Telegram появятся, когда приложение откроется внутри Telegram.</p>`}

  <section id="orders" aria-labelledby="h-orders">
    <div class="sec-head"><h2 id="h-orders">Мои заказы</h2></div>
    ${orders.length ? '' : html`<p class="muted">Заказов пока нет.</p>`}
    <div class="orders">${orders.map((o) => html`
      <details class="order" ${raw(open === 'orders' && o === orders[0] ? 'open' : '')}>
        <summary>
          <div><b>${o.id}</b><span class="muted">${formatDate(o.createdAt)}</span></div>
          <div class="order-right"><span class="status status-demo">${o.status}</span><b>${money(o.totals.total)}</b></div>
        </summary>
        <ul class="mini-lines">${o.items.map((i) => html`<li><span>${i.title}</span><em>${i.qty} × ${money(i.price)}</em></li>`)}</ul>
        ${o.channel === 'telegram' ? html`<div class="order-actions"><a class="btn btn-primary btn-sm" href="${telegramOrderUrl(o)}" data-tg target="_blank" rel="noopener">${raw(icon('telegram'))}Отправить в Telegram</a></div>` : ''}
      </details>`)}
    </div>
  </section>

  <section aria-labelledby="h-contacts">
    <div class="sec-head"><h2 id="h-contacts">Контакты</h2></div>
    <div class="card contacts">
      <a class="contact" href="tel:${c.phoneHref}">${raw(icon('phone'))}<div><b>${c.phone}</b><span>Позвонить</span></div></a>
      <a class="contact" href="https://t.me/${c.telegram}" data-tg target="_blank" rel="noopener">${raw(icon('telegram'))}<div><b>@${c.telegram}</b><span>Написать в Telegram</span></div></a>
      <a class="contact" href="https://www.instagram.com/${c.instagram}/" data-ext target="_blank" rel="noopener">${raw(icon('instagram'))}<div><b>@${c.instagram}</b><span>Мы в Instagram</span></div></a>
      <div class="contact">${raw(icon('clock'))}<div><b>${c.hours}</b><span>Режим работы</span></div></div>
      <div class="contact">${raw(icon('pin'))}<div><b>${c.address}</b><span>Адрес</span></div></div>
    </div>
  </section>

  <section id="faq" aria-labelledby="h-faq">
    <div class="sec-head"><h2 id="h-faq">Частые вопросы</h2></div>
    <div class="faq">${STORE.faq.map((f, i) => html`
      <details ${raw((open === 'faq' && i === 0) || open === 'faq-' + i ? 'open' : '')}><summary>${f.q}${raw(icon('chevron'))}</summary><p>${f.a}</p></details>`)}
    </div>
  </section>

  <section class="reset">
    <button class="btn btn-soft btn-block" id="reset-demo">Очистить данные</button>
    <p class="muted center">Очистит корзину, избранное и историю заказов на этом устройстве.</p>
    ${analyticsOn() ? html`<p class="muted center">Магазин ведёт статистику посещений, чтобы улучшать ассортимент.</p>` : ''}
  </section>`);

  if (open === 'faq' || open === 'orders' || /^faq-\d+$/.test(open || '')) {
    requestAnimationFrame(() => el.querySelector('#' + (open === 'orders' ? 'orders' : 'faq')).scrollIntoView({ block: 'start' }));
  }
  const rb = el.querySelector('#reset-demo');
  rb.addEventListener('click', () => {
    if (rb.dataset.armed) { store.resetAll(); ctx.toast('Данные очищены'); profileView(el, ctx); return; }
    rb.dataset.armed = '1'; rb.textContent = 'Нажмите ещё раз для подтверждения';
    setTimeout(() => { if (rb.isConnected) { delete rb.dataset.armed; rb.textContent = 'Очистить данные'; } }, 4000);
  });
}
