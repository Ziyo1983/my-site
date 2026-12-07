'use strict';
// Dollar: plyonka narxini $ da kiritish, kurs sozlamasi, CBU dan olish. Hisob so'mda qoladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');

let base, srv, db, cbu, cbuMode = 'ok';
test.before(async () => {
  cbu = http.createServer((req, res) => {
    if (cbuMode === 'down') { res.writeHead(500); return res.end('x'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{ id: 69, Ccy: 'USD', Rate: '12345.67', Date: '07.12.2026' }]));
  });
  await new Promise((r) => cbu.listen(0, '127.0.0.1', r));
  process.env.CBU_URL = `http://127.0.0.1:${cbu.address().port}/`;
  const c = createServer({ dbFile: ':memory:' });
  srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => { srv.close(); cbu.close(); delete process.env.CBU_URL; });

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b) };
}
const owner = client(), master = client();
let filmId, tintId;

test('boshlang\'ich: kurs standart (taxminiy), usta ham kursni ko\'radi, lekin o\'zgartira olmaydi', async () => {
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  assert.equal((await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' })).status, 200);
  const m = (await owner.get('/api/meta')).body;
  assert.equal(m.usd_rate, 12100); assert.equal(m.usd_rate_src, 'default'); assert.equal(m.usd_rate_at, '');
  assert.equal((await master.get('/api/meta')).body.usd_rate, 12100);
  assert.equal((await master.put('/api/settings', { usd_rate: 1 })).status, 403);
  assert.equal((await master.post('/api/settings/rate/fetch')).status, 403);
  tintId = m.tint_types[0].id;
});

test('kurs sozlamasi: tekshiruv, saqlash, jurnalga yozish', async () => {
  for (const bad of [0, 999, 1e6, 'abc', -5]) assert.equal((await owner.put('/api/settings', { usd_rate: bad })).status, 400, String(bad));
  const r = await owner.put('/api/settings', { usd_rate: 12500 });
  assert.equal(r.status, 200); assert.equal(r.body.usd_rate, 12500); assert.equal(r.body.usd_rate_src, 'manual'); assert.ok(r.body.usd_rate_at);
  assert.equal((await master.get('/api/meta')).body.usd_rate, 12500);
  const log = (await owner.get('/api/audit')).body;
  const rows = log.rows || log.audit || log.items || [];
  assert.ok(JSON.stringify(rows).includes('usd_rate'));
});

test('plyonka narxi $ da: so\'mga kurs bo\'yicha o\'tadi, asl $ va kurs saqlanadi', async () => {
  const r = await owner.post('/api/films', { name: 'Nexus 50', kind: 'Ceramic', width_mm: 1520, roll_length_m: 30, roll_price_usd: 150, rolls: 1, extra_m: 0, low_stock_m: 5 });
  assert.equal(r.status, 200); filmId = r.body.film.id;
  assert.equal(r.body.film.roll_price, 1875000); // 150 × 12 500
  assert.equal(r.body.film.roll_price_usd, 150);
  assert.equal(r.body.film.cost_per_m, 62500);
  const mv = db.prepare('SELECT usd_cents, rate FROM film_movements WHERE film_id=?').get(filmId);
  assert.equal(mv.usd_cents, 15000); assert.equal(mv.rate, 12500);
  // so'mda kiritilgan plyonkada $ yo'q
  const s = await owner.post('/api/films', { name: 'Som film', kind: 'x', width_mm: 1520, roll_length_m: 30, roll_price: 900000 });
  assert.equal(s.body.film.roll_price_usd, null);
  assert.equal((await owner.post('/api/films', { name: 'Bad', kind: 'x', width_mm: 1520, roll_length_m: 30, roll_price_usd: -1 })).status, 400);
});

test('kurs o\'zgarsa: eski plyonka tannarxi va eski ishlar o\'zgarmaydi', async () => {
  const job = await master.post('/api/jobs', { car: 'Test', plate: '01', tint_type_id: tintId, film_id: filmId, film_m: 2, revenue: 400000, other_expenses: 0 });
  assert.equal(job.status, 200);
  const before = (await owner.get('/api/jobs')).body.jobs[0];
  assert.equal(before.film_cost, 125000); // 2 m × 62 500

  await owner.put('/api/settings', { usd_rate: 13000 });
  const after = (await owner.get('/api/jobs')).body.jobs[0];
  assert.equal(after.film_cost, 125000); assert.equal(after.net_profit, before.net_profit);
  const f = (await owner.get('/api/films')).body.films.find((x) => x.id === filmId);
  assert.equal(f.cost_per_m, 62500); assert.equal(f.roll_price, 1875000);

  // faqat nom tahrirlansa ($ qiymat o'zgarmagan) — yangi kursga qayta hisoblanmaydi
  const p = await owner.patch(`/api/films/${filmId}`, { name: 'Nexus 50 (yangi)', roll_price_usd: 150 });
  assert.equal(p.status, 200); assert.equal(p.body.film.roll_price, 1875000); assert.equal(p.body.film.cost_per_m, 62500); assert.equal(p.body.film.roll_price_usd, 150);
  // so'mdagi narx o'zgarmagan bo'lsa $ qiymat saqlanadi
  const p2 = await owner.patch(`/api/films/${filmId}`, { low_stock_m: 4, roll_price: 1875000 });
  assert.equal(p2.body.film.roll_price_usd, 150);
  // $ narx haqiqatan o'zgarsa — yangi kurs bilan, kelgusi ishlar uchun
  const p3 = await owner.patch(`/api/films/${filmId}`, { roll_price_usd: 160 });
  assert.equal(p3.body.film.roll_price, 2080000); assert.equal(p3.body.film.cost_per_m, Math.round((2080000 / 30) * 100) / 100);
});

test('kirim $ da: o\'rtacha tortilgan tannarx so\'mda hisoblanadi, harakatda $ va kurs bor', async () => {
  const before = (await owner.get('/api/films')).body.films.find((x) => x.id === filmId);
  const r = await owner.post(`/api/films/${filmId}/purchase`, { rolls: 1, extra_m: 0, roll_price_usd: 170 });
  assert.equal(r.status, 200);
  const stockBefore = before.stock_m, cpmBefore = before.cost_per_m;
  const addedCpm = (170 * 13000) / 30;
  const want = (stockBefore * cpmBefore + 30 * addedCpm) / (stockBefore + 30);
  assert.ok(Math.abs(r.body.film.cost_per_m - want) < 0.01, `${r.body.film.cost_per_m} vs ${want}`);
  assert.equal(r.body.film.roll_price_usd, 170);
  const mv = db.prepare("SELECT usd_cents, rate, total_cost FROM film_movements WHERE film_id=? AND kind='purchase'").get(filmId);
  assert.equal(mv.usd_cents, 17000); assert.equal(mv.rate, 13000); assert.equal(mv.total_cost, 170 * 13000);
});

test('ustaga plyonka narxi $ da ham ko\'rinmaydi', async () => {
  const meta = JSON.stringify((await master.get('/api/meta')).body);
  assert.ok(!meta.includes('roll_price')); assert.ok(!meta.includes('cost_per_m'));
});

test('CBU dan kursni olish: muvaffaqiyat va xato', async () => {
  const r = await owner.post('/api/settings/rate/fetch');
  assert.equal(r.status, 200); assert.equal(r.body.usd_rate, 12345.67); assert.equal(r.body.usd_rate_src, 'cbu');
  cbuMode = 'down';
  cbu.removeAllListeners('request');
  cbu.on('request', (q, s) => { s.writeHead(500); s.end('x'); });
  const e = await owner.post('/api/settings/rate/fetch');
  assert.equal(e.status, 502); assert.equal(e.body.error, 'rate_fetch_failed');
  assert.equal((await owner.get('/api/meta')).body.usd_rate, 12345.67); // xatoda kurs o'zgarmaydi
});
