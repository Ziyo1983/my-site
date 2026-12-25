'use strict';
// Narxnoma: faqat egasi yozadi, usta o'qiydi; noto'g'ri qiymatlar rad etiladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, tint, car;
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
  tint = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
  car = (await call(owner, 'POST', '/api/cars', { name: 'Chevrolet Malibu' })).json.car.id;
});
test.after(() => srv.close());

test('narx: egasi saqlaydi, usta o\'qiydi, usta yoza olmaydi', async () => {
  assert.deepEqual((await call(m1, 'GET', '/api/prices')).json.prices, {});
  assert.equal((await call(m1, 'PUT', '/api/prices', { car_id: 0, prices: { [tint]: 500000 } })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/prices', { car_id: 0, prices: { [tint]: 500000 } })).status, 200);
  assert.equal((await call(owner, 'PUT', '/api/prices', { car_id: car, prices: { [tint]: 650000 } })).status, 200);
  const p = (await call(m1, 'GET', '/api/prices')).json.prices;
  assert.equal(p[`0:${tint}`], 500000); assert.equal(p[`${car}:${tint}`], 650000);
});

test('narxni o\'chirish (null) va noto\'g\'ri qiymatlar', async () => {
  assert.equal((await call(owner, 'PUT', '/api/prices', { car_id: car, prices: { [tint]: null } })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/prices')).json.prices[`${car}:${tint}`], undefined);
  for (const bad of [{ car_id: 0, prices: { [tint]: -5 } }, { car_id: 0, prices: { [tint]: 'abc' } }, { car_id: 0, prices: { 99999: 100 } }, { car_id: 0, prices: [] }, { car_id: 0 }]) {
    assert.equal((await call(owner, 'PUT', '/api/prices', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call(owner, 'PUT', '/api/prices', { car_id: 99999, prices: { [tint]: 100 } })).status, 404);
  assert.equal((await call(owner, 'PUT', '/api/prices', { car_id: 0, prices: { [tint]: 500000 } })).status, 200); // qiymat saqlanib qoldi
});
