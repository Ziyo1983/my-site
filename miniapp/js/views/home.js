import { STORE } from '../config.js';
import { html, raw, setHTML, plural, money } from '../utils.js';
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
  // «Популярное»: по очереди из каждого раздела, чтобы на главной был микс, а не один раздел
  const byCat = categories.map((c) => products.filter((p) => p.categoryId === c.id).sort((a, b) => b.popularity - a.popularity));
  const popular = [];
  for (let i = 0; popular.length < 6 && byCat.some((l) => l[i]); i++) byCat.forEach((l) => { if (l[i] && popular.length < 6) popular.push(l[i]); });
  const count = (id) => products.filter((p) => p.categoryId === id).length;
  const brands = [...new Set(products.map((p) => p.brand).filter(Boolean))];
  const count2 = (br) => products.filter((p) => p.brand === br).length;
  const feat = ctx.byId && STORE.featured ? ctx.byId[STORE.featured.id] : null;
  const tgUrl = `https://t.me/${STORE.contacts.telegram}?text=${encodeURIComponent(STORE.custom.message)}`;

  setHTML(el, html`
  <div class="home">
    <form class="home-search" id="home-search" role="search">${searchField({ id: 'home-q' })}</form>

    ${feat ? html`<a class="feature" href="#/product/${feat.id}">
      <img src="${feat.images[0]}" alt="${feat.title}" decoding="async">
      <span class="feature-body">
        <span class="feature-kicker">${STORE.featured.kicker}</span>
        <b class="feature-title">${feat.title}</b>
        <span class="feature-sub">${feat.short}</span>
        <span class="feature-row"><b class="feature-price">${money(feat.price)}</b><span class="btn btn-primary btn-sm">${STORE.featured.button}</span></span>
      </span>
    </a>` : ''}

    <section aria-label="Подборки">
      <div class="rail story-rail">${STORE.stories.map((st) => html`
        <a class="story story-${st.tone}" href="${st.tg ? tgUrl : st.href}" ${raw(st.tg ? 'data-tg target="_blank" rel="noopener"' : '')}>
          <span class="story-ico">${raw(icon(st.icon))}</span>
          <span class="story-title">${st.title}</span>
        </a>`)}
      </div>
    </section>

    <a class="banner" href="${tgUrl}" data-tg target="_blank" rel="noopener">
      <span class="banner-kicker">${STORE.custom.kicker}</span>
      <h2>${STORE.custom.title}</h2>
      <p>${STORE.custom.text}</p>
      <span class="btn btn-dark btn-sm">${STORE.custom.button}</span>
      <span class="banner-art" aria-hidden="true">${raw(icon('truck'))}</span>
    </a>

    <section class="bento" aria-label="Быстрые действия">
      <a class="bento-card" href="#/profile">
        <span class="bento-ico">${raw(icon('pin'))}</span>
        <b>Самовывоз</b><span>${STORE.pickupPoints[0].replace(/^[^—]+—\s*/, '')}</span>
      </a>
      <a class="bento-card" href="tel:${STORE.contacts.phoneHref}">
        <span class="bento-ico">${raw(icon('phone'))}</span>
        <b>Позвонить</b><span>${STORE.contacts.hours.replace(/^Ежедневно,\s*/, 'Ежедневно ')}</span>
      </a>
      <a class="bento-big" href="#/catalog">
        <h2>Выбрать и заказать</h2>
        <span class="bento-go">${raw(icon('chevron'))}</span>
      </a>
    </section>

    ${brands.length > 1 ? html`<section aria-labelledby="h-brands">
      <div class="sec-head"><h2 id="h-brands">Бренды</h2></div>
      <div class="rail">${brands.map((br) => html`
        <a class="brand-tile" href="#/catalog?brand=${encodeURIComponent(br)}">
          <b>${br}</b><span>${count2(br)} ${plural(count2(br), ['товар', 'товара', 'товаров'])}</span>
        </a>`)}
      </div>
    </section>` : ''}

    <section aria-labelledby="h-cats">
      <div class="sec-head"><h2 id="h-cats">Категории</h2><a href="#/catalog">Все</a></div>
      <div class="cat-pills">${categories.map((c) => {
        const ph = products.find((p) => p.id === c.cover && p.images && p.images[0]) || products.find((p) => p.categoryId === c.id && p.images && p.images[0]);
        return html`<a class="cat-pill" href="#/catalog?cat=${c.id}">
          <span class="cat-thumb">${ph ? html`<img src="${ph.images[0]}" alt="" loading="lazy">` : raw(icon(c.icon))}</span>
          <span class="cat-name">${c.title}<small>${count(c.id)} ${plural(count(c.id), ['товар', 'товара', 'товаров'])}</small></span>
        </a>`; })}
      </div>
    </section>

    <section aria-labelledby="h-pop">
      <div class="sec-head"><h2 id="h-pop">Популярное</h2><a href="#/catalog?sort=popular">Смотреть все</a></div>
      ${productGrid(popular)}
    </section>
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
