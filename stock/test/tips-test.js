// Проверка подсказок на главном экране: из данных склада, общие, рыночные; продавцу только безопасные.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const PORT = 3961;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-tips-'));
const srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: 'ignore' });
let cookie = '';
const H = { 'X-Requested-With': 'stock', 'Content-Type': 'application/json' };
async function call(method, p, body) {
  const r = await fetch(`http://localhost:${PORT}${p}`, { method, headers: { ...H, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await sleep(900);
  try {
    await call('POST', '/api/setup', { name: 'Owner', password: 'secret1' });
    await call('PUT', '/api/settings', { base_currency: 'UZS', threshold: 5, currencies: [{ code: 'CNY', rate: 1811.36 }] });
    const mk = async (name, qty, cost, price, extra = {}) => (await call('POST', '/api/products', { name, initial_qty: qty, buy_currency: 'UZS', buy_price: cost, buy_rate: 1, sale_price: price, ...extra })).data.id;
    const A = await mk('Чехол BYD', 3, 25936.32, 60000);
    const B = await mk('Чехол ZEEKR', 2, 25936.32, 60000);
    const C = await mk('Без цены', 10, 5000, 0);
    const D = await mk('Залежалый', 0, 10000, 20000);
    const E = await mk('Дешёвый', 20, 30000, 32000);
    const F = await mk('Лучший', 50, 10000, 30000);
    const old = new Date(Date.now() - 60 * 86400000).toISOString();
    await call('POST', '/api/movements', { product_id: D, type: 'in', qty: 5, currency: 'UZS', price: 10000, rate: 1, occurred_at: old });
    await call('POST', '/api/movements', { product_id: B, type: 'sale', qty: 2, unit_price: 60000 });
    await call('POST', '/api/movements', { product_id: E, type: 'sale', qty: 1, unit_price: 20000 }); // ниже себестоимости
    await call('POST', '/api/movements', { product_id: F, type: 'sale', qty: 10, unit_price: 30000 });

    let r = await call('GET', '/api/tips'); const owner = r.data; const texts = owner.map((t) => t.text);
    const find = (re) => texts.find((t) => re.test(t)) || '';
    ok(r.status === 200 && Array.isArray(owner) && owner.length > 8, 'owner gets a list of tips (' + owner.length + ')');
    ok(/Нет в наличии: Чехол ZEEKR/.test(find(/Нет в наличии/)), 'data: out of stock named');
    ok(/Заканчивается: Чехол BYD \(3 шт\)/.test(find(/Заканчивается/)) && /Пора заказывать/.test(find(/Заканчивается/)), 'data: low stock with quantity and advice');
    ok(/Сегодня продано 13 шт на 440 000 UZS/.test(find(/Сегодня продано/)), 'data: today (2+1+10 = 13 pcs; 120000+20000+300000 = 440 000): ' + find(/Сегодня продано/));
    ok(/Лучший по прибыли за 30 дней: Лучший \(\+200 000 UZS\)/.test(find(/Лучший по прибыли/)), 'data: best profit product');
    ok(/Продано ниже себестоимости.*Дешёвый по 20 000 \(себестоимость 30 000/.test(find(/ниже себестоимости/)), 'data: sale below cost is flagged');
    ok(/Не продаются 30 дней: Залежалый\. В остатках 50 000 UZS/.test(find(/Не продаются/)), 'data: stale stock with frozen money');
    ok(/не указана цена продажи: Без цены/.test(find(/не указана цена/)), 'data: product without sale price');
    ok(/Низкая маржа.*Дешёвый \(6%\)/.test(find(/Низкая маржа/)), 'data: low margin');
    ok(owner.slice(0, 8).every((t) => t.kind === 'data'), 'data tips come first');
    ok(owner.some((t) => t.kind === 'idea' && /Идея/.test(t.text)) && owner.some((t) => t.kind === 'tip'), 'owner also gets market ideas and general tips');
    ok(owner.filter((t) => t.kind === 'idea').every((t) => /дек\. 2026|Идея:/.test(t.text)), 'market ideas are labeled as ideas (dated)');
    ok(owner.every((t) => t.text.length > 10 && t.text.length < 400), 'tips are short enough for the strip');

    // свои подсказки
    r = await call('PUT', '/api/tips/custom', { tips: ['Позвонить поставщику в пятницу', '  ', 'Проверить цену BYD'] });
    ok(r.status === 200 && r.data.length === 2, 'custom tips saved (empty lines dropped)');
    r = await call('GET', '/api/tips'); ok(r.data.filter((t) => t.kind === 'custom').map((t) => t.text).join('|') === 'Позвонить поставщику в пятницу|Проверить цену BYD', 'custom tips appear for the owner');
    r = await call('PUT', '/api/tips/custom', { tips: Array.from({ length: 21 }, (_, i) => 'x' + i) }); ok(r.status === 400, 'more than 20 custom tips rejected');
    r = await call('PUT', '/api/tips/custom', { tips: ['x'.repeat(201)] }); ok(r.status === 400, 'too long custom tip rejected');

    // продавец
    await call('POST', '/api/users', { name: 'Ali', password: 'ali12345', role: 'staff' });
    const ownerCookie = cookie; cookie = ''; await call('POST', '/api/login', { name: 'ali', password: 'ali12345' });
    await call('POST', '/api/movements', { product_id: C, type: 'sale', qty: 2, unit_price: 9000 });
    r = await call('GET', '/api/tips'); const seller = r.data; const st = seller.map((t) => t.text).join(' || ');
    ok(r.status === 200 && seller.length >= 6, 'seller gets tips (' + seller.length + ')');
    ok(/Сегодня вы продали 2 шт на 18 000 UZS/.test(st), 'seller: only own sales today (2 pcs, 18 000), not the owner\'s 13');
    ok(/Заканчивается: Чехол BYD \(3 шт\)(, [^.]+)?\. Сообщите владельцу/.test(st) && /Нет в наличии: Чехол ZEEKR\. Сообщите владельцу/.test(st), 'seller: low / out of stock with "tell the owner"');
    ok(!/себестоим|маржа|прибыл|наценк|В остатках|Лучший по|не указана цена|Не продаются/i.test(st.replace(/Предложите/g, '')), 'seller: no cost, margin, profit or owner-only analytics');
    ok(!seller.some((t) => t.kind === 'idea' || t.kind === 'custom'), 'seller: no market ideas or the owner\'s notes');
    ok(!/Позвонить поставщику/.test(st), 'seller does not see custom tips');
    r = await call('PUT', '/api/tips/custom', { tips: ['hack'] }); ok(r.status === 403, 'seller cannot edit custom tips');
    r = await call('GET', '/api/tips/custom'); ok(r.status === 403, 'seller cannot read custom tips list');
    cookie = ''; r = await call('GET', '/api/tips'); ok(r.status === 401, 'tips need login');
    cookie = ownerCookie;
  } catch (e) { console.error(e); fail++; }
  srv.kill();
  console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
  process.exit(fail ? 1 : 0);
})();
