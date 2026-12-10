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
  const showcase = (STORE.featured ? STORE.featured.items : []).map((f) => ({ p: ctx.byId && ctx.byId[f.id], kicker: f.kicker, fit: f.fit })).filter((x) => x.p && x.p.images && x.p.images[0] && x.p.price != null);
  const tgUrl = `https://t.me/${STORE.contacts.telegram}?text=${encodeURIComponent(STORE.custom.message)}`;

  setHTML(el, html`
  <div class="home">
    <form class="home-search" id="home-search" role="search">${searchField({ id: 'home-q' })}</form>

    ${showcase.length ? html`<section class="showcase-wrap" aria-label="Витрина">
      <div class="rail showcase" id="showcase">${showcase.map(({ p, kicker, fit }) => html`
        <a class="feature ${fit === 'contain' ? 'feature-fit' : ''}" href="#/product/${p.id}">
          <img src="${p.images[0]}" alt="${p.title}" decoding="async">
          <span class="feature-body">
            <span class="feature-kicker">${kicker}</span>
            <b class="feature-title">${p.title}</b>
            <span class="feature-row"><b class="feature-price">${money(p.price)}</b><span class="btn btn-primary btn-sm">${STORE.featured.button}</span></span>
          </span>
        </a>`)}
      </div>
      <div class="dots" aria-hidden="true">${showcase.map((_, i) => html`<i class="${i === 0 ? 'on' : ''}"></i>`)}</div>
    </section>` : ''}

    <section aria-label="Подборки">
      <div class="rail story-rail">${STORE.stories.map((st) => html`
        <a class="story story-${st.tone}" href="${st.tg ? tgUrl : st.ext || st.href}" ${raw(st.tg ? 'data-tg target="_blank" rel="noopener"' : st.ext ? 'data-ext target="_blank" rel="noopener"' : '')}>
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

    <a class="cta" href="#/catalog"><b>Открыть каталог</b><span class="cta-go">${raw(icon('chevron'))}</span></a>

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

    <footer class="home-foot">
      <div class="home-foot-links">
        <a class="chip" href="https://www.instagram.com/${STORE.contacts.instagram}/" data-ext target="_blank" rel="noopener">${raw(icon('instagram'))}Мы в Instagram</a>
        <a class="chip" href="https://t.me/${STORE.contacts.telegram}" data-tg target="_blank" rel="noopener">${raw(icon('telegram'))}Reboot Autotuning</a>
      </div>
      <p class="home-foot-addr">${raw(icon('pin'))}${STORE.contacts.addressLine}</p>
    </footer>
  </div>`);

  // точки под витриной показывают, какая карточка сейчас по центру
  const sc = el.querySelector('#showcase');
  if (sc) {
    const dots = [...el.querySelectorAll('.dots i')];
    let raf = 0;
    sc.addEventListener('scroll', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const slides = [...sc.children];
        const mid = sc.scrollLeft + sc.clientWidth / 2;
        let best = 0;
        slides.forEach((c, i) => { if (Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(slides[best].offsetLeft + slides[best].offsetWidth / 2 - mid)) best = i; });
        dots.forEach((d, i) => d.classList.toggle('on', i === best));
      });
    }, { passive: true });
  }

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
