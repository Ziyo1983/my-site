// Оболочка приложения: шапка, нижнее меню, роутинг, глобальные действия (корзина, избранное).
import { STORE } from './config.js';
import { html, raw, setHTML } from './utils.js';
import { icon } from './ui/icons.js';
import { cartControlInner } from './ui/cartControl.js';
import { skeleton, errorState } from './ui/states.js';
import { getCatalog, peekCatalog } from './api.js';
import { store } from './store.js';
import { tg } from './telegram.js';
import { track, trackOpen } from './analytics.js';
import { startRouter, back, canGoBack, go } from './router.js';
import { homeView } from './views/home.js';
import { catalogView } from './views/catalog.js';
import { productView } from './views/product.js';
import { favoritesView } from './views/favorites.js';
import { cartView } from './views/cart.js';
import { checkoutView } from './views/checkout.js';
import { orderView } from './views/order.js';
import { profileView } from './views/profile.js';

const ROUTES = [
  { re: /^\/$/, view: homeView, tab: 'home' },
  { re: /^\/catalog$/, view: catalogView, tab: 'catalog' },
  { re: /^\/favorites$/, view: favoritesView, tab: 'favorites' },
  { re: /^\/cart$/, view: cartView, tab: 'cart' },
  { re: /^\/product\/([^/]+)$/, view: productView, title: 'Товар', sub: true, hideNav: true },
  { re: /^\/checkout$/, view: checkoutView, title: 'Оформление заказа', sub: true, hideNav: true },
  { re: /^\/order\/([^/]+)$/, view: orderView, title: 'Заказ', sub: true },
  { re: /^\/profile$/, view: profileView, title: 'Профиль', sub: true },
];

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const TABS = [
  { id: 'home', label: 'Главная', icon: 'home', href: '#/' },
  { id: 'catalog', label: 'Каталог', icon: 'grid', href: '#/catalog' },
  { id: 'favorites', label: 'Избранное', icon: 'heart', href: '#/favorites' },
  { id: 'cart', label: 'Корзина', icon: 'cart', href: '#/cart' },
];

let ctx = null;          // данные каталога + хелперы для экранов
let cleanup = null;      // отписка текущего экрана
let token = 0;           // защита от гонок при быстрой навигации
let current = null;      // текущий маршрут
const scrollMem = new Map();

// ---------- тема ----------
function applyTheme() {
  root.dataset.theme = tg.colorScheme();
  const cs = getComputedStyle(root);
  tg.paint({ header: cs.getPropertyValue('--bg').trim(), bg: cs.getPropertyValue('--bg').trim(), bottom: cs.getPropertyValue('--surface').trim() });
}

// ---------- тост ----------
function toast(text) {
  const box = $('#toasts'), t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = text;
  box.replaceChildren(t);
  setTimeout(() => t.classList.add('out'), 1800);
  setTimeout(() => t.remove(), 2200);
}

// ---------- шапка и меню ----------
function renderChrome(route, usesTgBack) {
  const left = route.sub
    ? html`${usesTgBack ? '' : html`<button class="icon-btn" data-act="back" aria-label="Назад">${raw(icon('back'))}</button>`}<span class="topbar-title">${route.title}</span>`
    : html`<a class="logo" href="#/" aria-label="${STORE.name} — на главную">${logoMarkup()}</a>`;
  setHTML($('#topbar'), html`<div class="topbar-in">${left}
    <a class="icon-btn ${route.title === 'Профиль' ? 'is-active' : ''}" href="#/profile" aria-label="Профиль">${raw(icon('user'))}</a></div>`);

  const nav = $('#nav');
  nav.hidden = !!route.hideNav;
  document.body.classList.toggle('no-nav', !!route.hideNav);
  setHTML(nav, html`${TABS.map((t) => html`<a href="${t.href}" class="tab ${route.tab === t.id ? 'is-active' : ''}" ${raw(route.tab === t.id ? 'aria-current="page"' : '')}>
    <span class="tab-ico">${raw(icon(t.id === 'favorites' && route.tab === 'favorites' ? 'heartFill' : t.icon))}${t.id === 'cart' ? html`<span class="badge-count" id="cart-badge" ${raw(store.cartCount() ? '' : 'hidden')}>${store.cartCount()}</span>` : ''}</span>
    <span>${t.label}</span></a>`)}`);
}
function logoMarkup() {
  const n = STORE.name, k = Math.ceil(n.length / 2); // «AUTO|BOX»
  return html`<span class="logo-a">${n.slice(0, k)}</span><span class="logo-b">${n.slice(k)}</span>`;
}

// ---------- обновление интерактивных элементов без перерисовки экрана ----------
function refresh() {
  const n = store.cartCount(), badge = $('#cart-badge');
  if (badge) { badge.textContent = n > 99 ? '99+' : n; badge.hidden = !n; }
  if (!ctx) return;
  document.querySelectorAll('[data-ctl]').forEach((w) => {
    const p = ctx.byId[w.dataset.id]; if (!p) return;
    const had = w.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    setHTML(w, cartControlInner(p, w.dataset.variant));
    if (had) { const b = w.querySelector(`[data-act="${had}"]`) || w.querySelector('button'); if (b) b.focus({ preventScroll: true }); }
  });
  document.querySelectorAll('[data-act="fav"]').forEach((b) => {
    const on = store.isFav(b.dataset.id);
    b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', on ? 'Убрать из избранного' : 'В избранное');
    b.innerHTML = icon(on ? 'heartFill' : 'heart');
  });
}
store.subscribe(refresh);

// ---------- действия ----------
function addOne(id, silent) {
  const p = ctx.byId[id]; if (!p) return;
  if (p.price == null) { toast('Цена пока не указана'); return false; }
  const max = Math.min(p.stock, STORE.maxQty), cur = store.qty(id);
  if (cur >= max) { toast(`В наличии только ${max} шт.`); tg.haptic('warning'); return false; }
  store.setQty(id, cur + 1, max);
  track('cart_add', { pid: p.id, title: p.title, qty: cur + 1, sum: p.price });
  tg.haptic('light');
  if (!silent && cur === 0) toast('Добавлено в корзину');
  return true;
}
document.addEventListener('click', (e) => {
  const extLink = e.target.closest('a[data-ext]');
  if (extLink && tg.openLink(extLink.href)) { e.preventDefault(); return; }
  const tgLink = e.target.closest('a[data-tg]');
  if (tgLink) track('link_click', { title: 'telegram' });
  if (extLink) track('link_click', { title: 'instagram' });
  if (tgLink && tg.openTelegramLink(tgLink.href)) { e.preventDefault(); return; }
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const { act, id } = t.dataset;
  switch (act) {
    case 'add': addOne(id); break;
    case 'inc': addOne(id, true); break;
    case 'dec': { const p = ctx.byId[id]; store.setQty(id, store.qty(id) - 1, p ? p.stock : undefined); tg.haptic('light'); break; }
    case 'remove': store.setQty(id, 0); toast('Товар удалён из корзины'); break;
    case 'fav': { const on = store.toggleFav(id); if (on && ctx.byId[id]) track('link_click', { pid: id, title: '♥ В избранное: ' + ctx.byId[id].title }); /* тип «Нажал ссылку» — чтобы не менять скрипт таблицы */ tg.haptic('select'); toast(on ? 'Добавлено в избранное' : 'Убрано из избранного'); break; }
    case 'buy-now': if (store.qty(id) === 0 && addOne(id, true) === false) break; go('#/checkout'); break;
    case 'back': back(); break;
    case 'go': go(t.dataset.href); break;
    case 'retry': render(current); break;
    default: break;
  }
});

// ---------- рендер маршрута ----------
async function render(r) {
  current = r;
  const my = ++token;
  const route = ROUTES.map((x) => ({ x, m: r.path.match(x.re) })).find((o) => o.m);
  if (!route) { go('#/'); return; }
  const { x, m } = route;
  if (cleanup) { cleanup(); cleanup = null; }
  closeSheetSafe();

  const usesTgBack = tg.backButton(!!x.sub, back);
  renderChrome(x, usesTgBack);
  const view = $('#view');
  view.dataset.route = x.tab || 'sub';

  if (!ctx) { // каталог ещё не загружен — скелетон
    setHTML(view, skeleton());
    try {
      const data = await getCatalog();
      if (my !== token) return;
      buildCtx(data);
    } catch (err) {
      if (my !== token) return;
      setHTML(view, errorState(err && err.message ? err.message + '. Проверьте соединение и повторите.' : ''));
      return;
    }
  }
  ctx.query = r.query;
  view.replaceChildren();
  cleanup = x.view(view, ctx, m[1] ? decodeURIComponent(m[1]) : undefined) || null;
  refresh();
}
function buildCtx(data) {
  store.pruneCart(new Set(data.products.filter((p) => p.price != null).map((p) => p.id)));
  ctx = {
    products: data.products, categories: data.categories,
    byId: Object.fromEntries(data.products.map((p) => [p.id, p])),
    query: new URLSearchParams(), toast,
  };
}
function closeSheetSafe() { document.getElementById('sheet-root').replaceChildren(); document.body.classList.remove('no-scroll'); }

// ---------- запуск ----------
tg.init();
trackOpen();
applyTheme();
tg.onThemeChange(applyTheme);
root.classList.toggle('in-telegram', tg.inTelegram);
if (peekCatalog()) buildCtx(peekCatalog());

let lastKey = null;
startRouter((r, nav) => {
  scrollMem.set(lastKey, window.scrollY);
  const key = r.path + '?' + r.query.toString();
  render(r).then(() => {
    const y = nav && nav.back ? scrollMem.get(key) : 0;
    window.scrollTo(0, y || 0);
    lastKey = key;
  });
  lastKey = key;
});
