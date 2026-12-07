// Проверка уведомлений в Telegram на поддельном сервере Telegram (настоящий бот не нужен).
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const FAKE_PORT = 3931, APP_PORT = 3932;
const sent = [];
let sendMode = 'ok'; // 'ok' или 'fail'
let hasUpdates = false;

const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const m = req.url.match(/^\/bot([^/]+)\/(\w+)$/);
    const reply = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (!m || m[1] !== TOKEN) return reply(401, { ok: false, error_code: 401, description: 'Unauthorized' });
    const data = body ? JSON.parse(body) : {};
    if (m[2] === 'getMe') return reply(200, { ok: true, result: { id: 1, is_bot: true, username: 'sklad_test_bot' } });
    if (m[2] === 'getUpdates') return reply(200, { ok: true, result: hasUpdates ? [{ update_id: 1, message: { chat: { id: 555, first_name: 'Ziyobek', type: 'private' }, text: '/start' } }] : [] });
    if (m[2] === 'sendMessage') {
      if (sendMode === 'fail') return reply(500, { ok: false, description: 'Internal error' });
      sent.push(data); return reply(200, { ok: true, result: { message_id: sent.length } });
    }
    return reply(404, { ok: false, description: 'Not found' });
  });
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-tg-'));
let srv; let cookie = '';
const H = { 'X-Requested-With': 'stock', 'Content-Type': 'application/json' };
async function call(method, p, body) {
  const r = await fetch(`http://localhost:${APP_PORT}${p}`, { method, headers: { ...H, cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 4000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

fake.listen(FAKE_PORT, async () => {
  srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: APP_PORT, DATA_DIR: dir, TELEGRAM_API: `http://localhost:${FAKE_PORT}`, TELEGRAM_GAP_MS: '30' }, stdio: 'ignore' });
  await sleep(800);
  try {
    await call('POST', '/api/setup', { name: 'Owner', password: 'secret1' });
    let r = await call('GET', '/api/telegram'); ok(r.status === 200 && r.data.configured === false, 'telegram not configured at start');
    r = await call('PUT', '/api/telegram', { token: 'abc' }); ok(r.status === 400, 'malformed token rejected');
    r = await call('PUT', '/api/telegram', { token: '123456789:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB' }); ok(r.status === 400 && /не принял/.test(r.data.error), 'token refused by Telegram → clear error');
    r = await call('PUT', '/api/telegram', { token: TOKEN }); ok(r.status === 200 && r.data.bot_username === 'sklad_test_bot' && r.data.configured, 'valid token saved, bot username shown');
    ok(!JSON.stringify(r.data).includes(TOKEN), 'token is not returned by PUT');
    r = await call('GET', '/api/telegram'); ok(!JSON.stringify(r.data).includes('AAAAAAAA') && r.data.chat_id === null, 'token is not returned by GET; chat not connected yet');
    r = await call('POST', '/api/telegram/connect'); ok(r.status === 404, 'connect without /start → helpful 404');
    r = await call('POST', '/api/telegram/test'); ok(r.status === 400, 'test before chat is connected → 400');
    hasUpdates = true;
    r = await call('POST', '/api/telegram/connect'); ok(r.status === 200 && r.data.chat_id === 555 && r.data.chat_title === 'Ziyobek', 'chat found after /start');
    r = await call('POST', '/api/telegram/test'); ok(r.status === 200 && await waitFor(() => sent.length === 1) && /Склад подключён/.test(sent[0].text), 'test message delivered');
    ok(sent[0].chat_id === 555, 'message goes to the connected chat');

    // продажа → сообщение
    r = await call('PUT', '/api/settings', { base_currency: 'UZS', threshold: 5, currencies: [{ code: 'CNY', rate: 1811.36 }] });
    r = await call('POST', '/api/products', { name: 'Чехол <BYD> & Co', initial_qty: 8, buy_currency: 'UZS', buy_price: 25936.32, buy_rate: 1, sale_price: 60000 }); const pid = r.data.id;
    sent.length = 0;
    r = await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 2, unit_price: 60000 }); ok(r.status === 200, 'sale recorded');
    ok(await waitFor(() => sent.length === 1), 'sale → Telegram message sent');
    let t = (sent[0] || {}).text || '';
    ok(/Продажа/.test(t) && /2 шт × 60 000 = <b>120 000 UZS<\/b>/.test(t) && /Продавец: Owner/.test(t) && /Остаток: 6 шт/.test(t), 'message has product, qty × price = sum, seller, stock: ' + JSON.stringify(t));
    ok(t.includes('Чехол &lt;BYD&gt; &amp; Co') && !t.includes('<BYD>'), 'product name is HTML-escaped');
    ok(!/Прибыль/.test(t), 'profit hidden by default');
    ok(!/Заканчивается|закончился/.test(t), 'no low-stock warning while stock is fine');
    // падение в «мало»: 6 → 4 (порог 5)
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 2, unit_price: 60000 });
    await waitFor(() => sent.length === 1); t = (sent[0] || {}).text || '';
    ok(/Заканчивается: осталось 4 шт/.test(t), 'crossing the threshold → low-stock warning');
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    await waitFor(() => sent.length === 1); t = (sent[0] || {}).text || '';
    ok(!/Заканчивается/.test(t), 'no repeated warning on the next sale while already low');
    // закончился
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 3, unit_price: 60000 });
    await waitFor(() => sent.length === 1); t = (sent[0] || {}).text || '';
    ok(/Товар закончился/.test(t) && /Остаток: 0 шт/.test(t), 'out of stock → "Товар закончился"');

    // настройки: прибыль, отключение
    await call('POST', '/api/movements', { product_id: pid, type: 'in', qty: 10, currency: 'UZS', price: 25936.32, rate: 1 });
    r = await call('PUT', '/api/telegram', { show_profit: true }); ok(r.status === 200 && r.data.show_profit === true, 'profit option on');
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    await waitFor(() => sent.length === 1); t = (sent[0] || {}).text || '';
    ok(/Прибыль ≈ 34 064 UZS/.test(t), 'profit line: 60000 − 25936 = 34 064 → ' + JSON.stringify(t.split('\n').pop()));
    r = await call('PUT', '/api/telegram', { on_sale: false }); sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    await sleep(400); ok(sent.length === 0, 'on_sale = false → no message');
    r = await call('PUT', '/api/telegram', { on_sale: true });
    // не-продажи не шлют
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'writeoff', qty: 1 });
    await call('POST', '/api/movements', { product_id: pid, type: 'in', qty: 1, currency: 'UZS', price: 1, rate: 1 });
    await sleep(400); ok(sent.length === 0, 'writeoff / receipt do not send messages');

    // продавец: доступ к настройкам закрыт, но его продажа уведомляет
    await call('POST', '/api/users', { name: 'Ali', password: 'ali12345', role: 'staff' });
    const ownerCookie = cookie; cookie = ''; await call('POST', '/api/login', { name: 'ali', password: 'ali12345' });
    r = await call('GET', '/api/telegram'); ok(r.status === 403, 'seller cannot read telegram settings');
    r = await call('PUT', '/api/telegram', { token: TOKEN }); ok(r.status === 403, 'seller cannot change telegram settings');
    r = await call('POST', '/api/telegram/test'); ok(r.status === 403, 'seller cannot send test');
    sent.length = 0;
    r = await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 55000 });
    await waitFor(() => sent.length === 1); t = (sent[0] || {}).text || '';
    ok(r.status === 200 && /Продавец: Ali/.test(t) && /55 000/.test(t), 'seller sale notifies with seller name and real price');
    ok(!/Прибыль/.test(t) === false, 'owner chose to see profit → it is in the owner message');
    cookie = ownerCookie;

    // сбой Telegram не ломает продажу
    sendMode = 'fail'; sent.length = 0;
    r = await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    ok(r.status === 200, 'sale still succeeds when Telegram is down');
    await sleep(300); sendMode = 'ok';
    r = await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    ok(r.status === 200 && await waitFor(() => sent.length === 1), 'notifications resume after the outage');

    // отключение
    r = await call('DELETE', '/api/telegram'); ok(r.status === 200, 'telegram disconnected');
    r = await call('GET', '/api/telegram'); ok(r.data.configured === false, 'settings cleared');
    sent.length = 0;
    await call('POST', '/api/movements', { product_id: pid, type: 'sale', qty: 1, unit_price: 60000 });
    await sleep(400); ok(sent.length === 0, 'no messages after disconnect');
  } catch (e) { console.error(e); fail++; }
  srv.kill(); fake.close();
  console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
  process.exit(fail ? 1 : 0);
});
