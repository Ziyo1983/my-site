import { STORE } from '../config.js';
import { html, raw, setHTML, money, plural, debounce } from '../utils.js';
import { icon } from '../ui/icons.js';
import { productGrid } from '../ui/productCard.js';
import { emptyState } from '../ui/states.js';
import { openSheet } from '../ui/sheet.js';
import { searchField, bindClear } from './home.js';
import { replaceQuery } from '../router.js';
import {
  SORTS, PRICE_PRESETS, DEFAULT_FILTERS, filtersFromQuery, filtersToQuery, activeCount, applyFilters,
} from '../catalog-logic.js';

const priceLabel = (f) => (f.min !== '' && f.max !== '' ? `${money(f.min)} – ${money(f.max)}`
  : f.max !== '' ? 'до ' + money(f.max) : 'от ' + money(f.min));

export function catalogView(el, ctx) {
  const { products, categories } = ctx;
  let f = filtersFromQuery(ctx.query);
  const hasNew = products.some((p) => p.badge === 'new'), hasTrip = products.some((p) => (p.tags || []).includes('trip'));

  setHTML(el, html`
  <div class="catalog">
    <div class="toolbar">
      ${searchField({ id: 'cat-q', value: f.q })}
      <button class="icon-btn filter-btn" id="open-filters" aria-label="Фильтры">${raw(icon('filter'))}<span class="filter-dot" id="f-count" hidden></span></button>
    </div>
    <div class="chips" id="cat-chips" role="group" aria-label="Категории"></div>
    <div class="result-meta">
      <span id="count" aria-live="polite"></span>
      <label class="sort"><span class="sr-only">Сортировка</span>
        <select id="sort">${SORTS.map((s) => html`<option value="${s.id}" ${raw(s.id === f.sort ? 'selected' : '')}>${s.label}</option>`)}</select>
      </label>
    </div>
    <div class="active-filters" id="active"></div>
    <div id="results"></div>
  </div>`);

  const $ = (s) => el.querySelector(s);
  const input = $('#cat-q');

  function paint() {
    const list = applyFilters(products, categories, f);
    $('#cat-chips').hidden = categories.length < 2;
    $('#cat-chips').innerHTML = html`<button class="chip" data-cat="" aria-pressed="${!f.cat}">Все</button>${
      categories.map((c) => html`<button class="chip" data-cat="${c.id}" aria-pressed="${f.cat === c.id}">${c.short}</button>`)}`.s;
    $('#count').textContent = `${list.length} ${plural(list.length, ['товар', 'товара', 'товаров'])}`;
    $('#sort').value = f.sort;

    const n = activeCount(f), dot = $('#f-count');
    dot.hidden = !n; dot.textContent = n;

    const tags = [];
    if (f.brand) tags.push(['brand', f.brand]);
    if (f.tag) tags.push(['tag', STORE.tags[f.tag] || f.tag]);
    if (f.new) tags.push(['new', 'Новинки']);
    if (f.pop) tags.push(['pop', 'Популярные']);
    if (f.min !== '' || f.max !== '') tags.push(['price', priceLabel(f)]);
    $('#active').innerHTML = tags.map(([k, label]) => html`<button class="chip chip-active" data-clear="${k}">${label}${raw(icon('close'))}</button>`).join('');

    setHTML($('#results'), list.length ? productGrid(list) : emptyState({
      icon: 'search', title: 'Ничего не найдено',
      text: f.q ? `По запросу «${f.q}» нет подходящих товаров. Попробуйте изменить запрос или сбросить фильтры.` : 'С такими фильтрами товаров нет. Сбросьте фильтры, чтобы увидеть весь каталог.',
      action: { act: 'reset-filters', label: 'Сбросить фильтры' },
    }));
  }
  function sync() { replaceQuery('/catalog', filtersToQuery(f)); paint(); }
  const reset = () => { f = { ...DEFAULT_FILTERS }; input.value = ''; el.querySelector('[data-clear-search]').hidden = true; sync(); };

  input.addEventListener('input', debounce(() => { f.q = input.value.trim(); sync(); }, 150));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  bindClear(el, input, () => { f.q = ''; sync(); });
  $('#sort').addEventListener('change', (e) => { f.sort = e.target.value; sync(); });
  $('#open-filters').addEventListener('click', openFilters);

  el.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (chip) { f.cat = chip.dataset.cat; sync(); return; }
    const clr = e.target.closest('[data-clear]');
    if (clr) {
      const k = clr.dataset.clear;
      if (k === 'price') { f.min = ''; f.max = ''; } else f[k] = k === 'tag' || k === 'brand' ? '' : false;
      sync(); return;
    }
    if (e.target.closest('[data-act="reset-filters"]')) reset();
  });

  // ---------- шторка фильтров ----------
  function openFilters() {
    let d = { ...f }; // работаем с копией, применяем по кнопке
    const sheet = openSheet({
      title: 'Фильтры',
      body(body) {
        setHTML(body, html`
          <section><h3>Категория</h3><div class="chips chips-wrap" id="s-cats"></div></section>
          <section><h3>Цена, сум</h3>
            <div class="price-inputs">
              <label>От<input id="s-min" inputmode="numeric" placeholder="0" value="${d.min}"></label>
              <label>До<input id="s-max" inputmode="numeric" placeholder="любая" value="${d.max}"></label>
            </div>
            <div class="chips chips-wrap" id="s-presets"></div>
          </section>
          <section><h3>Популярность</h3>
            <label class="switch"><input type="checkbox" id="s-pop" ${raw(d.pop ? 'checked' : '')}><span>Только популярные</span></label>
            ${hasNew ? html`<label class="switch"><input type="checkbox" id="s-new" ${raw(d.new ? 'checked' : '')}><span>Только новинки</span></label>` : ''}
            ${hasTrip ? html`<label class="switch"><input type="checkbox" id="s-tag" ${raw(d.tag ? 'checked' : '')}><span>${STORE.tags.trip}</span></label>` : ''}
          </section>`);
      },
      footer(foot) { setHTML(foot, html`<button class="btn btn-soft" id="s-reset">Сбросить</button><button class="btn btn-primary" id="s-apply"></button>`); },
    });
    const b = sheet.bodyEl, ft = sheet.footEl;
    const q = (s) => (b.querySelector(s) || ft.querySelector(s));

    function paintSheet() {
      q('#s-cats').innerHTML = html`<button class="chip" data-v="" aria-pressed="${!d.cat}">Все</button>${
        categories.map((c) => html`<button class="chip" data-v="${c.id}" aria-pressed="${d.cat === c.id}">${c.short}</button>`)}`.s;
      q('#s-presets').innerHTML = PRICE_PRESETS.map((p, i) =>
        html`<button class="chip" data-p="${i}" aria-pressed="${d.min === p.min && d.max === p.max}">${p.label}</button>`).join('');
      const n = applyFilters(products, categories, d).length;
      q('#s-apply').textContent = `Показать ${n} ${plural(n, ['товар', 'товара', 'товаров'])}`;
    }
    const readPrice = () => {
      const g = (id) => { const n = parseInt(q(id).value.replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : ''; };
      d.min = g('#s-min'); d.max = g('#s-max');
    };
    b.addEventListener('click', (e) => {
      const c = e.target.closest('[data-v]');
      if (c) { d.cat = c.dataset.v; paintSheet(); return; }
      const p = e.target.closest('[data-p]');
      if (p) {
        const pr = PRICE_PRESETS[+p.dataset.p], on = d.min === pr.min && d.max === pr.max;
        d.min = on ? '' : pr.min; d.max = on ? '' : pr.max;
        q('#s-min').value = d.min; q('#s-max').value = d.max; paintSheet();
      }
    });
    b.addEventListener('input', (e) => {
      if (e.target.id === 's-min' || e.target.id === 's-max') { readPrice(); paintSheet(); }
    });
    b.addEventListener('change', (e) => {
      if (e.target.id === 's-pop') d.pop = e.target.checked;
      if (e.target.id === 's-new') d.new = e.target.checked;
      if (e.target.id === 's-tag') d.tag = e.target.checked ? 'trip' : '';
      paintSheet();
    });
    q('#s-reset').addEventListener('click', () => {
      d = { ...DEFAULT_FILTERS, q: d.q, sort: d.sort };
      q('#s-min').value = ''; q('#s-max').value = ''; ['#s-pop', '#s-new', '#s-tag'].forEach((s) => { if (q(s)) q(s).checked = false; });
      paintSheet();
    });
    q('#s-apply').addEventListener('click', () => {
      readPrice();
      if (d.min !== '' && d.max !== '' && d.min > d.max) [d.min, d.max] = [d.max, d.min];
      f = { ...d, q: f.q, sort: f.sort }; sheet.close(); sync();
    });
    paintSheet();
  }

  paint();
}
