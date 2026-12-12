import { track } from '../analytics.js';
import { STORE } from '../config.js';
import { html, raw, setHTML, money } from '../utils.js';
import { icon } from '../ui/icons.js';
import { media, favButton, priceBlock, productGrid, BADGES } from '../ui/productCard.js';
import { cartControl } from '../ui/cartControl.js';
import { emptyState } from '../ui/states.js';

const stockInfo = (p) => {
  if (p.stock <= 0) return { cls: 'out', text: 'Нет в наличии' };
  if (p.stock <= STORE.lowStock) return { cls: 'low', text: `Осталось ${p.stock} шт.` };
  return { cls: 'in', text: `В наличии · ${p.stock} шт.` };
};

export function productView(el, ctx, id) {
  const p = ctx.byId[id];
  if (!p) {
    setHTML(el, emptyState({ icon: 'box', title: 'Товар не найден', text: 'Возможно, он больше не продаётся.', action: { act: 'go', href: '#/catalog', label: 'В каталог' } }));
    return;
  }
  track('product_view', { pid: p.id, title: p.title, sum: p.price });
  const cat = ctx.categories.find((c) => c.id === p.categoryId);
  const slides = p.images && p.images.length ? p.images.map((_, i) => i) : [0, 1, 2];
  const st = stockInfo(p);
  const similar = ctx.products.filter((x) => x.categoryId === p.categoryId && x.id !== p.id).slice(0, 4);

  setHTML(el, html`
  <div class="product">
    <div class="gallery-wrap">
      <div class="gallery" id="gallery" tabindex="0" aria-label="Галерея: ${slides.length} фото">
        ${slides.map((i) => html`<div class="slide tint-${p.tint || 'grey'}">${media(p, i)}</div>`)}
      </div>
      ${p.badge ? html`<span class="badge badge-${p.badge}">${BADGES[p.badge]}</span>` : ''}
      <div class="dots" id="dots" aria-hidden="true">${slides.map((_, i) => html`<i class="${i === 0 ? 'on' : ''}"></i>`)}</div>
    </div>
    ${p.images && p.images.length ? '' : html`<p class="photo-note">Иллюстрация-заглушка. Реальные фото добавляются в js/data/products.js.</p>`}

    <div class="product-main">
      <a class="eyebrow" href="#/catalog?cat=${p.categoryId}">${cat ? cat.title : ''}</a>${p.brand ? html` · <a class="eyebrow" href="#/catalog?brand=${encodeURIComponent(p.brand)}">${p.brand}</a>` : ''}
      <h1>${p.title}</h1>
      <div class="product-price">${priceBlock(p)}
        ${p.oldPrice ? html`<span class="save">−${Math.round((1 - p.price / p.oldPrice) * 100)}%</span>` : ''}</div>
      ${p.price == null ? html`<p class="price-note">Цена будет указана позже</p>` : STORE.pricesTemporary && !p.priceFinal ? html`<p class="price-note">Цена предварительная</p>` : ''}
      <div class="stock stock-${st.cls}"><i></i>${st.text}</div>
      <p class="lead">${p.description}</p>

      <h2>Характеристики</h2>
      <dl class="specs">${p.specs.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>

      <ul class="perks">
        <li>${raw(icon('truck'))}<div><b>Доставка</b><span>${STORE.delivery.note}</span></div></li>
      </ul>
      ${p.views > 0 ? html`<p class="views-line">Просмотров: ${p.views.toLocaleString('ru-RU')}</p>` : ''}
    </div>

    ${similar.length ? html`<section class="similar"><div class="sec-head"><h2>Похожие товары</h2></div>${productGrid(similar)}</section>` : ''}
  </div>

  <div class="buybar" role="region" aria-label="Покупка">
    ${favButton(p.id, 'fav-bar')}
    ${cartControl(p, 'bar')}
    <button class="btn btn-dark" data-act="buy-now" data-id="${p.id}" ${raw(p.stock <= 0 || p.price == null ? 'disabled' : '')}>Купить</button>
  </div>`);

  // индикатор слайдов
  const gal = el.querySelector('#gallery'), dots = el.querySelectorAll('#dots i');
  gal.addEventListener('scroll', () => {
    const i = Math.round(gal.scrollLeft / gal.clientWidth);
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
  }, { passive: true });
}
