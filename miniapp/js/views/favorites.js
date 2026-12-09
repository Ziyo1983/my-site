import { html, setHTML, plural } from '../utils.js';
import { productGrid } from '../ui/productCard.js';
import { emptyState } from '../ui/states.js';
import { store } from '../store.js';

export function favoritesView(el, ctx) {
  function paint() {
    const list = store.favs().map((id) => ctx.byId[id]).filter(Boolean);
    setHTML(el, list.length ? html`
      <div class="page-head"><h1>Избранное</h1><span class="muted">${list.length} ${plural(list.length, ['товар', 'товара', 'товаров'])}</span></div>
      ${productGrid(list)}` : html`
      <div class="page-head"><h1>Избранное</h1></div>
      ${emptyState({ icon: 'heart', title: 'Пока пусто', text: 'Нажмите на сердечко у товара, чтобы сохранить его здесь.', action: { act: 'go', href: '#/catalog', label: 'Перейти в каталог' } })}`);
  }
  paint();
  return store.subscribe((what) => { if (what === 'favs') paint(); });
}
