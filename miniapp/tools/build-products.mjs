// Собирает js/data/products.js из накладной (private/costs.csv) и описаний (tools/items.json).
// Себестоимость и наценка читаются ТОЛЬКО локально (папка private/ вне git) и в результат не попадают.
//
//   node tools/build-products.mjs
//
// Цена = себестоимость × (1 + markup), округление до roundTo (см. private/pricing.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const pricing = JSON.parse(readFileSync(here('../private/pricing.json'), 'utf8'));
const items = JSON.parse(readFileSync(here('items.json'), 'utf8'));
const rows = readFileSync(here('../private/costs.csv'), 'utf8').trim().split(/\r?\n/).slice(1)
  .map((l) => { const [name, qty, cost] = l.split(';').map((s) => s.trim()); return { name, qty: +qty, cost: +cost }; });

const today = new Date().toISOString().slice(0, 10);
const out = [], table = [];
for (const r of rows) {
  const meta = items.find((i) => i.source === r.name);
  if (!meta) { console.warn(`! пропущено (нет описания в items.json): «${r.name}»`); continue; }
  // Если в items.json задана своя цена продажи (price) — она главнее наценки.
  const calc = Math.max(pricing.roundTo, Math.round((r.cost * (1 + pricing.markup)) / pricing.roundTo) * pricing.roundTo);
  const price = Number.isFinite(meta.price) ? meta.price : calc;
  // Популярность временно считается по объёму закупки; замените реальными продажами.
  const popularity = Math.min(95, 40 + r.qty);
  const { source, ...p } = meta;
  out.push({ ...p, price, oldPrice: null, badge: null, popularity, createdAt: today, stock: r.qty, tags: [] });
  table.push({ товар: p.id, 'себест.': r.cost, цена: price, 'маржа %': Math.round((price / r.cost - 1) * 100) });
}

// Товары без строки в накладной: цена и остаток задаются прямо в items.json (price: число или null = «цена уточняется»)
for (const meta of items.filter((i) => !i.source)) {
  const { price = null, stock = 0, popularity = 40, ...p } = meta;
  out.push({ ...p, price, oldPrice: null, badge: null, popularity, createdAt: today, stock, tags: [] });
  table.push({ товар: p.id, 'себест.': '—', цена: price ?? 'не задана', 'маржа %': '—' });
}

const body = `// Каталог. СГЕНЕРИРОВАНО из накладной: node tools/build-products.mjs — вручную не правьте.
// Цены временные (см. STORE.pricesTemporary в config.js). Себестоимость в файл не попадает.
export const PRODUCTS = ${JSON.stringify(out, null, 2)};
`;
// страховка: ни одно значение себестоимости не должно оказаться в публичном файле
for (const r of rows) if (body.includes(String(r.cost))) throw new Error('В результате найдена себестоимость ' + r.cost + ' — отмена');
writeFileSync(here('../js/data/products.js'), body);
console.table(table);
console.log(`Готово: ${out.length} товаров → js/data/products.js (наценка ${Math.round(pricing.markup * 100)}%, округление ${pricing.roundTo})`);
