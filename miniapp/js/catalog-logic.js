// Чистая логика каталога: поиск, фильтры, сортировка. Не зависит от DOM — легко тестировать
// и заменить серверной выдачей (те же параметры можно отправить в API).
import { STORE } from './config.js';

export const SORTS = [
  { id: 'popular', label: 'Популярные' },
  { id: 'price-asc', label: 'Сначала дешевле' },
  { id: 'price-desc', label: 'Сначала дороже' },
  { id: 'new', label: 'Новинки' },
];

export const PRICE_PRESETS = [
  { label: 'до 50 000', min: '', max: 50000 },
  { label: '50–100 тыс.', min: 50000, max: 100000 },
  { label: '100–200 тыс.', min: 100000, max: 200000 },
  { label: 'от 200 000', min: 200000, max: '' },
];

export const DEFAULT_FILTERS = { q: '', cat: '', brand: '', min: '', max: '', pop: false, new: false, tag: '', sort: 'popular' };

const norm = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
const num = (v) => { const n = parseInt(String(v).replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : ''; };

export function filtersFromQuery(qs) {
  const f = { ...DEFAULT_FILTERS };
  f.q = qs.get('q') || '';
  f.cat = qs.get('cat') || '';
  f.brand = qs.get('brand') || '';
  f.min = num(qs.get('min') || '');
  f.max = num(qs.get('max') || '');
  f.pop = qs.get('pop') === '1';
  f.new = qs.get('new') === '1';
  f.tag = qs.get('tag') || '';
  const s = qs.get('sort');
  f.sort = SORTS.some((x) => x.id === s) ? s : 'popular';
  return f;
}

export function filtersToQuery(f) {
  const qs = new URLSearchParams();
  if (f.q) qs.set('q', f.q);
  if (f.cat) qs.set('cat', f.cat);
  if (f.brand) qs.set('brand', f.brand);
  if (f.min !== '') qs.set('min', f.min);
  if (f.max !== '') qs.set('max', f.max);
  if (f.pop) qs.set('pop', '1');
  if (f.new) qs.set('new', '1');
  if (f.tag) qs.set('tag', f.tag);
  if (f.sort !== 'popular') qs.set('sort', f.sort);
  return qs.toString();
}

// Сколько «дополнительных» фильтров применено (для значка на кнопке) — без поиска и сортировки
export const activeCount = (f) =>
  (f.cat ? 1 : 0) + (f.brand ? 1 : 0) + (f.min !== '' || f.max !== '' ? 1 : 0) + (f.pop ? 1 : 0) + (f.new ? 1 : 0) + (f.tag ? 1 : 0);

export function applyFilters(products, categories, f) {
  const catTitle = Object.fromEntries(categories.map((c) => [c.id, c.title]));
  const words = norm(f.q).split(/\s+/).filter(Boolean);
  const list = products.filter((p) => {
    if (f.cat && p.categoryId !== f.cat) return false;
    if (f.brand && p.brand !== f.brand) return false;
    if ((f.min !== '' || f.max !== '') && p.price == null) return false; // без цены не попадает в ценовой фильтр
    if (f.min !== '' && p.price < f.min) return false;
    if (f.max !== '' && p.price > f.max) return false;
    if (f.pop && p.popularity < STORE.popularThreshold) return false;
    if (f.new && p.badge !== 'new') return false;
    if (f.tag && !(p.tags || []).includes(f.tag)) return false;
    if (words.length) { // поиск по названию и категории
      const hay = norm(p.title + ' ' + (p.brand || '') + ' ' + (catTitle[p.categoryId] || '') + ' ' + p.short);
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  const by = {
    popular: (a, b) => b.popularity - a.popularity,
    'price-asc': (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || 0,   // товары без цены — в конце
    'price-desc': (a, b) => (a.price == null) - (b.price == null) || b.price - a.price,
    new: (a, b) => (a.createdAt < b.createdAt ? 1 : -1),
  }[f.sort] || (() => 0);
  return list.sort(by);
}
