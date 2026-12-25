'use strict';
// Garantiya taloni shartlari (faqat egasi yozadi, hamma ko'radi) va avtonusxa holati (faqat egasiga).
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

test('warranty_text: egasi saqlaydi, usta meta orqali ko\'radi, o\'zgartira olmaydi', async () => {
  assert.equal((await call(m1, 'GET', '/api/meta')).json.warranty_text, '');
  assert.equal((await call(m1, 'PUT', '/api/settings', { warranty_text: 'x' })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { warranty_text: 'Kafolat 12 oy\nTel: 33 483 83 83' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.warranty_text, 'Kafolat 12 oy\nTel: 33 483 83 83');
  assert.equal((await call(owner, 'PUT', '/api/settings', { warranty_text: 'a'.repeat(601) })).status, 400);
});

test('manzil va summa ko\'rsatish: faqat egasi, meta orqali hamma ko\'radi', async () => {
  assert.deepEqual([(await call(m1, 'GET', '/api/meta')).json.studio_address, (await call(m1, 'GET', '/api/meta')).json.warranty_price], ['', false]);
  assert.equal((await call(m1, 'PUT', '/api/settings', { studio_address: 'x' })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { studio_address: 'Toshkent, Namuna 1', warranty_price: true })).status, 200);
  const m = (await call(m1, 'GET', '/api/meta')).json; assert.equal(m.studio_address, 'Toshkent, Namuna 1'); assert.equal(m.warranty_price, true);
  await call(owner, 'PUT', '/api/settings', { warranty_price: false });
  assert.equal((await call(m1, 'GET', '/api/meta')).json.warranty_price, false);
});

test('sozlamalarda backup holati bor (papka yo\'q bo\'lsa — bo\'sh)', async () => {
  const s = (await call(owner, 'GET', '/api/settings')).json;
  assert.equal(typeof s.backup.count, 'number');
  assert.ok('last_at' in s.backup);
  assert.equal((await call(m1, 'GET', '/api/settings')).status, 403);
});
