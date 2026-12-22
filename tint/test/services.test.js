'use strict';
// Plyonkasiz xizmatlar (Polirovka/Keramika/Ximchistka): plyonka kerak emas, ombor va metr hisobotlariga tegmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, svcId, tintId;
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
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 1 })).json.film.id;
  await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  const meta = (await call(owner, 'GET', '/api/meta')).json;
  svcId = meta.tint_types.find((x) => x.name === 'Полировка').id;
  tintId = meta.tint_types.find((x) => !x.no_film).id;
});
test.after(() => srv.close());

test('xizmatlar migratsiyada qo\'shiladi, tizim plyonkasi ko\'rinmaydi', async () => {
  const meta = (await call(owner, 'GET', '/api/meta')).json;
  assert.deepEqual(meta.tint_types.filter((x) => x.no_film).map((x) => x.name).sort(), ['Керамика', 'Полировка', 'Химчистка']);
  assert.equal(meta.films.length, 1); // faqat Carbon
  assert.equal((await call(owner, 'GET', '/api/films')).json.films.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM films WHERE system=1').get().c, 1);
});

test('plyonkasiz xizmat: film_id/film_m so\'ralmaydi, tannarx 0, usta ulushi hisoblanadi', async () => {
  const sys = db.prepare('SELECT stock_mm FROM films WHERE system=1').get().stock_mm;
  const pv = await call(m1, 'POST', '/api/jobs/preview', { tint_type_id: svcId, revenue: 500000 });
  assert.equal(pv.status, 200); assert.equal(pv.json.preview.film_m, 0); assert.equal(pv.json.preview.no_film, true);
  const r = await call(m1, 'POST', '/api/jobs', { tint_type_id: svcId, revenue: 500000, car: 'BYD Han', other_expenses: 50000 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const j = r.json.job; assert.equal(j.no_film, true); assert.equal(j.film_m, 0); assert.equal(j.film_name, ''); assert.equal(j.tint_name, 'Полировка'); assert.equal(j.revenue, 500000);
  const row = db.prepare('SELECT film_mm, film_cost, net_profit, master_share FROM jobs WHERE id=?').get(j.id);
  assert.equal(row.film_mm, 1); assert.equal(row.film_cost, 0); assert.equal(row.net_profit, 450000); assert.ok(row.master_share > 0);
  assert.equal(db.prepare('SELECT stock_mm FROM films WHERE id=?').get(filmId).stock_mm, 30000); // Carbon tegilmadi
  // egasi ro'yxatda ko'radi
  const list = (await call(owner, 'GET', '/api/jobs?limit=5')).json.jobs.find((x) => x.id === j.id); assert.equal(list.no_film, true); assert.equal(list.film_name, '');
  // hisobot: metr 0, by_film bo'sh, plyonka tannarxi 0; daromad va foyda hisobga kiradi
  const sm = (await call(owner, 'GET', '/api/summary')).json;
  assert.equal(sm.totals.film_m, 0); assert.deepEqual(sm.by_film, []); assert.equal(sm.totals.revenue, 500000); assert.equal(sm.totals.cars, 1);
  assert.equal((await call(owner, 'GET', '/api/summary')).json.stock.total_m, 30);
  // bekor qilish ham ishlaydi
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/reverse`, { reason: 'test' })).status, 200);
  assert.equal((await call(owner, 'GET', '/api/summary')).json.totals.cars, 0);
  void sys;
});

test('oddiy (tonirovka) ish plyonka talab qilishda davom etadi; xizmat turi bilan film_id e\'tiborga olinmaydi', async () => {
  assert.equal((await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, revenue: 300000, car: 'X' })).status, 400); // film_id yo'q
  assert.equal((await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1.2, revenue: 300000, car: 'X' })).status, 200);
  assert.equal(db.prepare('SELECT stock_mm FROM films WHERE id=?').get(filmId).stock_mm, 28800);
  const r = await call(m1, 'POST', '/api/jobs', { tint_type_id: svcId, film_id: filmId, film_m: 5, revenue: 100000, car: 'Y' }); // plyonka berilsa ham yechilmaydi
  assert.equal(r.status, 200); assert.equal(db.prepare('SELECT stock_mm FROM films WHERE id=?').get(filmId).stock_mm, 28800);
  const sm = (await call(owner, 'GET', '/api/summary')).json; assert.equal(sm.totals.film_m, 1.2); assert.equal(sm.by_film.length, 1);
});

test('egasi xizmat turini yaratadi va o\'zgartiradi', async () => {
  const c = await call(owner, 'POST', '/api/tint-types', { name: 'Антигравий', no_film: true });
  assert.equal(c.json.tint_types.find((x) => x.name === 'Антигравий').no_film, true);
  const id = c.json.tint_types.find((x) => x.name === 'Антигравий').id;
  const p = await call(owner, 'PATCH', `/api/tint-types/${id}`, { no_film: false });
  assert.equal(p.json.tint_types.find((x) => x.id === id).no_film, false);
});
