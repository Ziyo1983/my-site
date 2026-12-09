import { STORE } from '../config.js';
import { html, raw, setHTML, plural } from '../utils.js';
import { icon } from '../ui/icons.js';
import { productGrid } from '../ui/productCard.js';
import { go } from '../router.js';

export const searchField = ({ id, value = '' }) => html`<label class="searchbar">
  <span class="searchbar-ico">${raw(icon('search'))}</span>
  <input id="${id}" type="search" name="q" value="${value}" placeholder="Найти аксессуар" autocomplete="off" enterkeyhint="search" aria-label="Найти аксессуар">
  <button type="button" class="searchbar-clear" data-clear-search aria-label="Очистить" ${raw(value ? '' : 'hidden')}>${raw(icon('close'))}</button>
</label>`;

export function homeView(el, ctx) {
  const { products, categories } = ctx;
  const popular = [...products].sort((a, b) => b.popularity - a.popularity).slice(0, 6);
  const count = (id) => products.filter((p) => p.categoryId === id).length;

  setHTML(el, html`
  <div class="home">
    <form class="home-search" id="home-search" role="search">${searchField({ id: 'home-q' })}</form>

    <section aria-label="Подборки">
      <div class="rail promo-rail">${STORE.promos.map((p) => html`
        <a class="promo promo-${p.tone}" href="${p.href}">
          <span class="promo-ico">${raw(icon(p.icon))}</span>
          <span class="promo-title">${p.title}</span>
          <span class="promo-text">${p.text}</span>
        </a>`)}
      </div>
    </section>

    <section class="cta">
      <div class="cta-body">
        <span class="cta-kicker">Каталог · ${products.length} ${plural(products.length, ['товар', 'товара', 'товаров'])}</span>
        <h2>Подбери аксессуары для своего авто</h2>
        <p>Микрофибра, перчатки, чехлы для ключей и другие мелочи для автомобиля.</p>
        <a class="btn btn-dark" href="#/catalog">Перейти в каталог ${raw(icon('chevron'))}</a>
      </div>
      <div class="cta-art" aria-hidden="true">${raw(icon('grid'))}</div>
    </section>

    <section class="custom" aria-labelledby="h-custom">
      <h2 id="h-custom">${STORE.custom.title}</h2>
      <p>${STORE.custom.text}</p>
      <a class="btn btn-soft" href="https://t.me/${STORE.contacts.telegram}?text=${encodeURIComponent(STORE.custom.message)}" data-tg target="_blank" rel="noopener">${raw(icon('telegram'))}${STORE.custom.button}</a>
    </section>

    <section aria-labelledby="h-cats">
      <div class="sec-head"><h2 id="h-cats">Категории</h2><a href="#/catalog">Все</a></div>
      <div class="rail cat-rail">${categories.map((c) => html`
        <a class="cat-card" href="#/catalog?cat=${c.id}">
          <span class="cat-ico">${raw(icon(c.icon))}</span>
          <span class="cat-title">${c.title}</span>
          <span class="cat-count">${count(c.id)} ${plural(count(c.id), ['товар', 'товара', 'товаров'])}</span>
        </a>`)}
      </div>
    </section>

    <section aria-labelledby="h-pop">
      <div class="sec-head"><h2 id="h-pop">Популярное</h2><a href="#/catalog?sort=popular">Смотреть все</a></div>
      ${productGrid(popular)}
    </section>

    ${STORE.pricesTemporary || STORE.orders.mode !== 'telegram' ? html`<p class="demo-note">${STORE.pricesTemporary ? 'Цены на часть товаров предварительные. ' : ''}${STORE.orders.mode !== 'telegram' ? 'Оформление заказа — демо-версия.' : ''}</p>` : ''}
  </div>`);

  const form = el.querySelector('#home-search'), input = el.querySelector('#home-q');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    go('#/catalog' + (q ? '?q=' + encodeURIComponent(q) : ''));
  });
  bindClear(el, input);
}

// кнопка очистки в поле поиска
export function bindClear(root, input, onClear) {
  const btn = root.querySelector('[data-clear-search]');
  if (!btn) return;
  input.addEventListener('input', () => { btn.hidden = !input.value; });
  btn.addEventListener('click', () => { input.value = ''; btn.hidden = true; input.focus(); if (onClear) onClear(); });
}
