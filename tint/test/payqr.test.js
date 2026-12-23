'use strict';
// To'lov QR: faqat egasi yuklaydi, kirgan hamma ko'ra oladi; noto'g'ri fayl va juda katta rasm rad etiladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv;
const owner = { cookie: '' }, m1 = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
});
test.after(() => srv.close());

test('QR va rekvizit: egasi saqlaydi, usta ko\'radi, usta o\'zgartira olmaydi', async () => {
  assert.deepEqual((await call(m1, 'GET', '/api/pay-info')).json, { qr: '', text: '' });
  assert.equal((await call(owner, 'GET', '/api/meta')).json.pay_has_qr, false);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.equal((await call(m1, 'PUT', '/api/settings', { pay_qr: png })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { pay_qr: png, pay_text: 'Karta: 8600 1111 2222 3333' })).status, 200);
  const i = (await call(m1, 'GET', '/api/pay-info')).json; assert.equal(i.qr, png); assert.equal(i.text, 'Karta: 8600 1111 2222 3333');
  const meta = (await call(m1, 'GET', '/api/meta')).json; assert.equal(meta.pay_has_qr, true); assert.equal(meta.pay_text, 'Karta: 8600 1111 2222 3333'); assert.equal(JSON.stringify(meta).includes('base64'), false); // meta rasmni ko'tarmaydi
});

test('noto\'g\'ri QR rad etiladi; bo\'sh qiymat o\'chiradi', async () => {
  for (const bad of ['data:text/html;base64,PHNjcmlwdD4=', 'javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(90000), 'https://x.example/qr.png']) {
    assert.equal((await call(owner, 'PUT', '/api/settings', { pay_qr: bad })).status, 400, bad.slice(0, 30));
  }
  assert.equal((await call(owner, 'PUT', '/api/settings', { pay_qr: '' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/pay-info')).json.qr, '');
});
