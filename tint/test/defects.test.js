'use strict';
// Brak: usta yozadi, plyonka yechiladi, egasi qaror qiladi, balansdan ushlab qolinadi, bekor qilinsa plyonka qaytadi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, tintId, masterId;
const owner = { cookie: '' }, m1 = { cookie: '' }, m2 = { cookie: '' }, partner = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
const stock = () => db.prepare('SELECT stock_mm FROM films WHERE id=?').get(filmId).stock_mm;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  // 1 rulon 30 m = 1 500 000 so'm → 50 000 so'm/m
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 1 })).json.film.id;
  masterId = (await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' })).json.user.id;
  await call(owner, 'POST', '/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2' });
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await call(m2, 'POST', '/api/login', { username: 'usta2', password: 'usta-pass-2' });
  await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());

test('brak: usta yozadi, plyonka yechiladi, tannarx ustaga ko\'rinmaydi, egasi hamma narsani ko\'radi', async () => {
  const before = stock();
  assert.equal((await call(partner, 'POST', '/api/defects', { film_id: filmId, film_m: 1 })).status, 403);
  for (const bad of [{ film_id: filmId, film_m: 0 }, { film_id: 999, film_m: 1 }, { film_id: filmId, film_m: 1, w_cm: 50 }, { film_id: filmId, film_m: 1, occurred_on: '2999-01-01' }, { film_id: filmId, film_m: 500 }]) {
    assert.ok([400, 409].includes((await call(m1, 'POST', '/api/defects', bad)).status), JSON.stringify(bad));
  }
  assert.equal(stock(), before);
  const r = await call(m1, 'POST', '/api/defects', { film_id: filmId, film_m: 0.5, w_cm: 60, h_cm: 45, car: 'BYD Yuan', reason: 'Qirilib ketdi', master_id: 999 }); // master_id ustada e'tiborga olinmaydi
  assert.equal(r.status, 200); assert.equal(r.json.defect.master_id, masterId); assert.equal(r.json.defect.status, 'new');
  assert.equal(r.json.defect.cost, undefined); // tannarx ustaga ko'rinmaydi
  assert.equal(stock(), before - 500);
  assert.equal(db.prepare('SELECT cost FROM defects').get().cost, 25000); // 0,5 m × 50 000
  const mov = db.prepare("SELECT kind, delta_mm FROM film_movements ORDER BY id DESC LIMIT 1").get(); assert.deepEqual({ ...mov }, { kind: 'adjust', delta_mm: -500 });
  const ol = (await call(owner, 'GET', '/api/defects')).json; assert.equal(ol.items.length, 1); assert.equal(ol.items[0].cost, 25000); assert.equal(ol.new_count, 1);
  assert.equal((await call(m2, 'GET', '/api/defects')).json.items.length, 0); // boshqa usta ko'rmaydi
  assert.equal((await call(m1, 'GET', '/api/defects')).json.items.length, 1);
  assert.equal((await call(partner, 'GET', '/api/defects')).status, 403);
  assert.equal((await call(owner, 'GET', '/api/pending')).json.defects, 1);
  // egasi ustaning o'rniga yozsa master_id majburiy
  assert.equal((await call(owner, 'POST', '/api/defects', { film_id: filmId, film_m: 0.1 })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/defects', { film_id: filmId, film_m: 0.1, master_id: masterId })).status, 200);
});

test('qaror: ushlab qolish ustaning balansidan ayiriladi; studiya hisobiga — ayirilmaydi; bekor qilinsa plyonka qaytadi', async () => {
  // ish: usta daromadi (master_share) hosil bo'lsin
  const j = await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 1000000, car: 'Test' }); assert.equal(j.status, 200);
  const earned = (await call(m1, 'GET', '/api/payouts')).json.earned; assert.ok(earned > 0);
  const [d1, d2] = db.prepare('SELECT id, cost FROM defects ORDER BY id').all();
  assert.equal((await call(m1, 'POST', `/api/defects/${d1.id}/decide`, { decision: 'deduct' })).status, 403);
  assert.equal((await call(owner, 'POST', `/api/defects/${d1.id}/decide`, { decision: 'x' })).status, 400);
  const r = await call(owner, 'POST', `/api/defects/${d1.id}/decide`, { decision: 'deduct' }); // summa — tannarx
  assert.equal(r.status, 200); assert.equal(r.json.defect.deduct, d1.cost); assert.equal(r.json.balance, earned - d1.cost);
  const mp = (await call(m1, 'GET', '/api/payouts')).json; assert.equal(mp.deducted, d1.cost); assert.equal(mp.balance, earned - d1.cost);
  const md = (await call(m1, 'GET', '/api/defects')).json.items.find((x) => x.id === d1.id); assert.equal(md.status, 'deduct'); assert.equal(md.deduct, d1.cost); // ustaga ushlab qolingan summa ko'rinadi
  // summani tahrirlash
  assert.equal((await call(owner, 'POST', `/api/defects/${d1.id}/decide`, { decision: 'deduct', amount: 10000 })).json.balance, earned - 10000);
  // studiya hisobiga
  const s = await call(owner, 'POST', `/api/defects/${d2.id}/decide`, { decision: 'studio' }); assert.equal(s.json.defect.deduct, 0);
  assert.equal((await call(owner, 'GET', '/api/payouts')).json.masters.find((x) => x.id === masterId).balance, earned - 10000);
  assert.equal((await call(owner, 'GET', '/api/pending')).json.defects, 0);
  // bekor qilish: plyonka qaytadi, ushlab qolish yo'qoladi
  const before = stock();
  assert.equal((await call(owner, 'POST', `/api/defects/${d1.id}/cancel`)).status, 200);
  assert.equal(stock(), before + 500); assert.equal((await call(m1, 'GET', '/api/payouts')).json.deducted, 0);
  assert.equal((await call(owner, 'POST', `/api/defects/${d1.id}/cancel`)).status, 404);
  assert.equal((await call(owner, 'POST', `/api/defects/${d1.id}/decide`, { decision: 'studio' })).status, 404);
});
