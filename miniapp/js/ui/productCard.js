import { html, raw, money } from '../utils.js';
import { icon } from './icons.js';
import { productArt } from './art.js';
import { cartControl } from './cartControl.js';
import { store } from '../store.js';

export const BADGES = { hit: 'Хит', new: 'Новинка', sale: 'Скидка' };

export const favButton = (id, cls = '') => {
  const on = store.isFav(id);
  return html`<button class="fav-btn ${cls} ${on ? 'is-on' : ''}" data-act="fav" data-id="${id}"
    aria-pressed="${on}" aria-label="${on ? 'Убрать из избранного' : 'В избранное'}">${raw(icon(on ? 'heartFill' : 'heart'))}</button>`;
};

export const hasPrice = (p) => p.price != null;

export const priceBlock = (p) => hasPrice(p)
  ? html`<div class="price"><b>${money(p.price)}</b>${p.oldPrice ? html`<s>${money(p.oldPrice)}</s>` : ''}</div>`
  : html`<div class="price"><b class="price-tbd">Цена уточняется</b></div>`;

// Картинка товара: фото, если есть images[], иначе SVG-заглушка
export function media(p, i = 0) {
  const img = p.images && p.images[i];
  return img ? html`<img src="${img}" alt="${p.title}" loading="lazy">` : raw(productArt(p.art, i));
}

export function productCard(p) {
  return html`<article class="pcard">
    <a class="pcard-media tint-${p.tint || 'grey'}" href="#/product/${p.id}" aria-label="${p.title}">
      ${media(p)}
      ${p.badge ? html`<span class="badge badge-${p.badge}">${BADGES[p.badge]}</span>` : ''}
    </a>
    ${favButton(p.id)}
    <div class="pcard-body">
      ${p.brand ? html`<span class="pcard-brand">${p.brand}</span>` : ''}
      <a class="pcard-title" href="#/product/${p.id}">${p.title}</a>
      <p class="pcard-short">${p.short}</p>
      <div class="pcard-price">${priceBlock(p)}</div>
      ${cartControl(p, 'card')}
    </div>
  </article>`;
}

export const productGrid = (list) => html`<div class="pgrid">${list.map(productCard)}</div>`;
