'use strict';
// Inventarizatsiya: haqiqiy qoldiq kiritiladi — farq serverda hisoblanadi va tarixga yoziladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId;
const owner = { cookie: '' }, m1 = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 1 })).json.film.id; // 30 m
  await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
});
test.after(() => srv.close());

test('actual_m: kam chiqsa minus, ko\'p chiqsa plyus yoziladi; teng bo\'lsa yozuv yo\'q', async () => {
  let r = await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 27.5 });
  assert.equal(r.status, 200); assert.equal(r.json.delta_m, -2.5); assert.equal(r.json.film.stock_m, 27.5);
  const mv = db.prepare("SELECT delta_mm, note FROM film_movements WHERE film_id=? AND kind='adjust' ORDER BY id DESC LIMIT 1").get(filmId);
  assert.equal(mv.delta_mm, -2500); assert.match(mv.note, /Инвентаризация: 30 → 27\.5/);
  r = await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 28, note: 'ombor sanog\'i' });
  assert.equal(r.json.delta_m, 0.5); assert.equal(r.json.film.stock_m, 28);
  const before = db.prepare('SELECT COUNT(*) c FROM film_movements').get().c;
  r = await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 28 });
  assert.equal(r.status, 200); assert.equal(r.json.unchanged, true);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM film_movements').get().c, before);
});

test('actual_m: manfiy va ruxsatsiz rad etiladi; eski delta_m rejimi ishlaydi', async () => {
  assert.equal((await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: -1 })).status, 400);
  assert.equal((await call(m1, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 5 })).status, 403);
  const r = await call(owner, 'POST', `/api/films/${filmId}/adjust`, { delta_m: -1, note: 'brak' });
  assert.equal(r.status, 200); assert.equal(r.json.film.stock_m, 27);
  assert.equal((await call(owner, 'POST', `/api/films/${filmId}/adjust`, { delta_m: 0, note: 'brak' })).status, 400);
});
