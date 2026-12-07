const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-'));
const PORT = 3911;
const srv = spawn('node', [require('node:path').join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: 'inherit' });
let cookie = '';
const H = { 'X-Requested-With': 'stock', 'Content-Type': 'application/json' };
async function call(method, p, body, extra = {}) {
  const r = await fetch(`http://localhost:${PORT}${p}`, { method, headers: { ...H, cookie, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };
(async () => {
  await new Promise(r => setTimeout(r, 700));
  let r = await call('GET', '/api/me'); ok(r.data.setup_needed === true, 'setup_needed');
  r = await call('GET', '/api/products'); ok(r.status === 401, 'products requires login');
  r = await fetch(`http://localhost:${PORT}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"a","password":"123456"}' });
  ok(r.status === 403, 'CSRF header required');
  r = await call('POST', '/api/setup', { name: 'Owner', password: '12345' }); ok(r.status === 400, 'short password rejected');
  r = await call('POST', '/api/setup', { name: 'Owner', password: 'secret1' }); ok(r.status === 200, 'setup ok');
  r = await call('GET', '/api/me'); ok(r.data.user.role === 'owner', 'me owner');
  r = await call('PUT', '/api/settings', { base_currency: 'UZS', threshold: 5, currencies: [{ code: 'CNY', rate: 1750 }] }); ok(r.status === 200, 'settings');
  // товар: 10 шт по 20 CNY * 1750 = 35000 + расходы 50000 на партию → (20*1750*10+50000)/10 = 40000
  r = await call('POST', '/api/products', { name: 'Чехол', code: '', category: 'Чехлы', sale_price: 60000, initial_qty: 10, buy_currency: 'CNY', buy_price: 20, buy_rate: 1750, buy_shipping: 30000, buy_customs: 10000, buy_other: 10000 });
  ok(r.status === 200, 'create product'); const id = r.data.id;
  r = await call('GET', '/api/products/' + id); ok(r.data.stock === 10 && r.data.cost === 40000 && r.data.code === 'P-0001', `stock=10 cost=40000 code auto (${r.data.stock}, ${r.data.cost}, ${r.data.code})`);
  // второй приход: 10 шт по 25 CNY*1800 без расходов = 45000 → средняя (10*40000+10*45000)/20 = 42500
  r = await call('POST', '/api/movements', { product_id: id, type: 'in', qty: 10, currency: 'CNY', price: 25, rate: 1800 }); ok(r.status === 200, 'receipt 2');
  r = await call('GET', '/api/products/' + id); ok(r.data.stock === 20 && r.data.cost === 42500, `avg cost 42500 (${r.data.cost})`);
  r = await call('POST', '/api/movements', { product_id: id, type: 'sale', qty: 5, unit_price: 60000 }); ok(r.status === 200, 'sale');
  r = await call('POST', '/api/movements', { product_id: id, type: 'sale', qty: 100 }); ok(r.status === 409, 'oversell rejected: ' + r.data.error);
  r = await call('POST', '/api/movements', { product_id: id, type: 'writeoff', qty: 1, note: 'брак' }); ok(r.status === 200, 'writeoff');
  r = await call('GET', '/api/products/' + id); ok(r.data.stock === 14, 'stock 14 (' + r.data.stock + ')');
  r = await call('POST', '/api/movements', { product_id: id, type: 'adjust', counted: 3 }); ok(r.status === 200, 'adjust');
  r = await call('GET', '/api/products/' + id); ok(r.data.stock === 3 && r.data.low === true, 'stock 3 and low flag');
  r = await call('GET', '/api/reports?days=0'); const rp = r.data;
  ok(rp.period.revenue === 300000 && rp.period.cogs === 212500 && rp.period.profit === 87500, `profit 87500 (${JSON.stringify(rp.period)})`);
  ok(rp.inventory.units === 3 && rp.inventory.value === 127500 && rp.low.length === 1, 'inventory ' + JSON.stringify(rp.inventory));
  // фото
  r = await call('POST', '/api/products/' + id + '/photo', undefined); ok(r.status === 400, 'empty photo rejected');
  // поиск по кириллице без учёта регистра
  r = await call('GET', '/api/products?q=' + encodeURIComponent('ЧЕХ')); ok(r.data.length === 1, 'cyrillic search case-insens');
  r = await call('GET', '/api/products/by-code/p-0001'); ok(r.status === 200 && r.data.id === id, 'by-code case-insens');
  r = await call('GET', '/api/products/by-code/zzz'); ok(r.status === 404, 'by-code 404');
  // дубль кода
  r = await call('POST', '/api/products', { name: 'Другой', code: 'p-0001' }); ok(r.status === 409, 'duplicate code rejected');
  // удаление операции (владелец): удалить приход 1 нельзя, остаток станет <0
  r = await call('GET', '/api/movements?product_id=' + id); const mv = r.data.items;
  const firstIn = mv[mv.length - 1];
  r = await call('DELETE', '/api/movements/' + firstIn.id); ok(r.status === 409, 'cannot delete receipt making negative stock');
  // сотрудник
  r = await call('POST', '/api/users', { name: 'Ali', password: 'ali12345', role: 'staff' }); ok(r.status === 200, 'create staff');
  const ownerCookie = cookie; cookie = '';
  r = await call('POST', '/api/login', { name: 'ali', password: 'bad' }); ok(r.status === 401, 'bad login');
  r = await call('POST', '/api/login', { name: 'ali', password: 'ali12345' }); ok(r.status === 200, 'staff login');
  r = await call('DELETE', '/api/products/' + id); ok(r.status === 403, 'staff cannot delete product');
  r = await call('GET', '/api/users'); ok(r.status === 403, 'staff cannot list users');
  r = await call('POST', '/api/movements', { product_id: id, type: 'sale', qty: 1, unit_price: 70000 }); ok(r.status === 200, 'staff can sell');
  r = await call('GET', '/api/movements?product_id=' + id); ok(r.data.items[0].user_name === 'Ali', 'movement records user');
  cookie = ownerCookie;
  r = await call('GET', '/api/export/products.csv'); ok(typeof r.data === 'string' && r.data.includes('Чехол'), 'csv export');
  r = await call('DELETE', '/api/products/' + id); ok(r.status === 200, 'owner deletes product');
  r = await call('GET', '/api/reports?days=0'); ok(r.data.period.sold_units === 6, 'sales kept in report after delete (' + r.data.period.sold_units + ')');
  r = await call('POST', '/api/products', { name: 'Новый', code: 'P-0001' }); ok(r.status === 200, 'code reusable after soft delete');
  r = await fetch(`http://localhost:${PORT}/../etc/passwd`); ok(r.status === 404 || r.status === 200, 'traversal handled');
  r = await fetch(`http://localhost:${PORT}/%2e%2e/server.js`); ok(r.status === 404, 'static traversal blocked (' + r.status + ')');
  // --- импорт накладной ---
  const imp = { invoice: 'T-1', supplier: 'Test', currency: 'CNY', rate: 100, expenses: 1000,
    items: [{ name: 'Импорт A', qty: 10, price: 10, category: 'X' }, { name: 'Импорт B', qty: 10, price: 30 }] };
  r = await call('POST', '/api/import', { ...imp, dry_run: true });
  ok(r.status === 200 && r.data.lines[0].unit_cost === 1025 && r.data.lines[1].unit_cost === 3075, 'import preview: expenses split by value (1025 / 3075)');
  ok(r.data.total_cost === 41000, 'import preview total 41000');
  r = await call('GET', '/api/products?q=' + encodeURIComponent('Импорт')); ok(r.data.length === 0, 'dry run writes nothing');
  r = await call('POST', '/api/import', imp); ok(r.status === 200 && r.data.products === 2, 'import commit');
  r = await call('GET', '/api/products?q=' + encodeURIComponent('Импорт')); ok(r.data.length === 2 && r.data.every(p => p.stock === 10), 'imported products have stock 10');
  ok(r.data.find(p => p.name === 'Импорт B').cost === 3075, 'imported cost stored');
  r = await call('POST', '/api/import', imp); ok(r.status === 409, 'same invoice twice rejected');
  r = await call('POST', '/api/import', { ...imp, force: true }); ok(r.status === 200, 'force re-import allowed');
  r = await call('POST', '/api/import', { ...imp, invoice: 'T-2', items: [{ name: 'Плохой', qty: 0, price: 1 }] }); ok(r.status === 400, 'bad qty rejected');
  r = await call('POST', '/api/import', { ...imp, invoice: 'T-3', rate: 0 }); ok(r.status === 400, 'missing rate rejected');
  { const oc = cookie; cookie = ''; await call('POST', '/api/login', { name: 'ali', password: 'ali12345' });
    r = await call('POST', '/api/import', { ...imp, invoice: 'T-4' }); ok(r.status === 403, 'staff cannot import'); cookie = oc; }

  // --- Face ID (ключи доступа) ---
  r = await call('POST', '/api/passkey/register/options', {}); ok(r.status === 200 && r.data.challenge && r.data.rp.id === 'localhost', 'passkey register options (rp id = host)');
  r = await call('GET', '/api/passkey'); ok(r.status === 200 && r.data.length === 0, 'no passkeys yet');
  r = await call('POST', '/api/passkey/register/verify', { id: 'x', response: { clientDataJSON: 'e30', attestationObject: 'AA' } }); ok(r.status === 400, 'garbage registration rejected');
  { const oc = cookie; cookie = '';
    r = await call('POST', '/api/passkey/login/options', {}); ok(r.status === 200 && r.data.challenge && r.data.rpId === 'localhost', 'passkey login options without login');
    r = await call('POST', '/api/passkey/login/verify', { id: 'unknown', response: {} }); ok(r.status === 401, 'unknown passkey rejected');
    r = await call('POST', '/api/passkey/register/options', {}); ok(r.status === 401, 'register options need login');
    r = await call('GET', '/api/passkey'); ok(r.status === 401, 'passkey list needs login');
    cookie = oc; }

  // --- роль «Продавец» (staff): без себестоимости, только продажа ---
  {
    const oc = cookie;
    r = await call('GET', '/api/products?q=' + encodeURIComponent('Импорт')); const ownerView = r.data.find(p => p.name === 'Импорт B');
    ok(ownerView && ownerView.cost === 3075 && ownerView.buy, 'owner still sees cost and purchase data');
    cookie = ''; await call('POST', '/api/login', { name: 'ali', password: 'ali12345' });
    r = await call('GET', '/api/products'); const keys = JSON.stringify(r.data);
    ok(r.status === 200 && r.data.length > 0 && !/"cost"|"buy"|"supplier"|"notes"/.test(keys), 'seller: product list has no cost/buy/supplier/notes');
    ok(r.data.every(p => 'sale_price' in p && 'stock' in p), 'seller: still sees stock and sale price');
    const pid = r.data.find(p => p.name === 'Импорт B').id;
    r = await call('GET', '/api/products/' + pid); ok(r.status === 200 && !('cost' in r.data) && !('buy' in r.data), 'seller: product card has no cost');
    r = await call('GET', '/api/products/by-code/' + encodeURIComponent(r.data.code)); ok(r.status === 200 && !('cost' in r.data), 'seller: by-code has no cost');
    r = await call('POST', '/api/products', { name: 'Хак', initial_qty: 1 }); ok(r.status === 403, 'seller cannot create product');
    r = await call('PUT', '/api/products/' + pid, { name: 'Хак', sale_price: 1 }); ok(r.status === 403, 'seller cannot edit product');
    r = await call('POST', '/api/products/' + pid + '/photo', undefined); ok(r.status === 403, 'seller cannot upload photo');
    r = await call('GET', '/api/export/products.csv'); ok(r.status === 403, 'seller cannot export products (costs)');
    r = await call('GET', '/api/export/movements.csv'); ok(r.status === 403, 'seller cannot export movements');
    r = await call('POST', '/api/movements', { product_id: pid, type: 'in', qty: 5, currency: 'UZS', price: 1 }); ok(r.status === 403, 'seller cannot add stock (receipt)');
    r = await call('POST', '/api/movements', { product_id: pid, type: 'writeoff', qty: 1 }); ok(r.status === 403, 'seller cannot write off');
    r = await call('POST', '/api/movements', { product_id: pid, type: 'adjust', counted: 99 }); ok(r.status === 403, 'seller cannot adjust stock');
    r = await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 2, unit_price: 5000 }); ok(r.status === 200, 'seller can sell');
    r = await call('GET', '/api/movements'); ok(r.data.items.length > 0 && r.data.items.every(m => m.type === 'sale' && m.user_name === 'Ali') && !/unit_cost|shipping|fx_/.test(JSON.stringify(r.data)), 'seller sees only own sales, no cost fields');
    r = await call('GET', '/api/reports?days=0');
    ok(!('value' in r.data.inventory) && !('profit' in r.data.period) && !('cogs' in r.data.period) && !/"cost"/.test(JSON.stringify(r.data)), 'seller report: no stock value / profit / cogs / cost');
    ok(r.data.period.sold_units === 3 && r.data.period.revenue === 80000, 'seller report: only own sales (1 pc at 70000 earlier + 2 pcs at 5000 = 3 pcs, 80000)');
    r = await call('GET', '/api/users'); ok(r.status === 403, 'seller cannot list users');
    r = await call('POST', '/api/import', { currency: 'UZS', items: [{ name: 'x', qty: 1, price: 1 }] }); ok(r.status === 403, 'seller cannot import');
    cookie = oc;
    r = await call('GET', '/api/reports?days=0'); ok(r.data.period.cogs > 0 && 'value' in r.data.inventory, 'owner report still has cost, profit and value');
  }

  srv.kill(); console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
