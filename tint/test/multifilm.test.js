'use strict';
// Bir ishda bir nechta plyonka: ombor har plyonkadan alohida yechiladi, tannarx yig'indisi, foyda/ulush jami bo'yicha,
// bekor qilish va o'chirish ikkala plyonkani qaytaradi, hisobotlar to'g'ri jamlanadi, himoya triggerlari saqlanadi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' });
  srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => srv.close());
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
let A, B, C, tintId; // plyonkalar: A (asosiy), B (qo'shimcha), C (narxsiz)
const stock = async (id) => (await owner.get('/api/films')).body.films.find((f) => f.id === id).stock_m;
const job = (m, extra = {}) => m.post('/api/jobs', { car: 'Malibu', tint_type_id: tintId, film_id: A, film_m: 3, revenue: 1_000_000, extra_films: [{ film_id: B, film_m: 2 }], ...extra });

test('tayyorgarlik', async () => {
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
  await owner.post('/api/films/import', { text: 'Armolan; 30; 45 kv.m\nAvtoglass; 20; 45 kv.m\nNarxsiz; 10; 45 kv.m' });
  const films = (await owner.get('/api/films')).body.films;
  [A, B, C] = ['Armolan', 'Avtoglass', 'Narxsiz'].map((n) => films.find((f) => f.name === n).id);
  assert.equal((await owner.patch(`/api/films/${A}`, { roll_price_usd: 100 })).status, 200);
  assert.equal((await owner.patch(`/api/films/${B}`, { roll_price_usd: 200 })).status, 200);
  tintId = (await master.get('/api/meta')).body.tint_types[0].id;
});

test('ikki plyonkali ish: ombor, tannarx jami, foyda va ulush jami bo\'yicha', async () => {
  const [a0, b0] = [await stock(A), await stock(B)];
  const costs = (await owner.get('/api/films')).body.films; const cpm = (id) => costs.find((f) => f.id === id).cost_per_m;
  const r = await job(master);
  assert.equal(r.status, 200);
  const j = r.body.job;
  assert.equal(j.film_m, 5); // jami
  assert.equal(await stock(A), a0 - 3); assert.equal(await stock(B), b0 - 2);
  const row = db.prepare('SELECT * FROM jobs WHERE id=?').get(j.id);
  assert.equal(row.film_mm, 5000); assert.equal(row.film_id, A);
  const extra = db.prepare('SELECT * FROM job_extra_films WHERE job_id=?').all(j.id);
  assert.equal(extra.length, 1); assert.equal(extra[0].film_id, B); assert.equal(extra[0].film_mm, 2000);
  const costA = Math.round(3 * (100 * 12100 / 45)); const costB = Math.round(2 * (200 * 12100 / 45)); // taxminiy tekshiruv (kurs 12100)
  assert.ok(Math.abs(row.film_cost - (costA + costB)) <= 5, `film_cost ${row.film_cost} ~ ${costA + costB}`);
  assert.equal(row.net_profit, row.revenue - row.film_cost - row.other_expenses);
  assert.equal(row.master_share + row.owner_share, row.net_profit);
  // egasi dto: qatorlar, ustaga narxsiz
  const o = (await owner.get('/api/jobs')).body.jobs.find((x) => x.id === j.id);
  assert.equal(o.films.length, 2); assert.equal(o.film_name, 'Armolan + Avtoglass');
  assert.deepEqual(o.films.map((f) => f.film_m), [3, 2]);
  assert.equal(o.films[0].film_cost + o.films[1].film_cost, o.film_cost);
  assert.equal(o.films[1].film_cost, extra[0].cost);
  assert.ok(Math.abs(cpm(A) - 100 * 12100 / 45) < 1);
  const mm = (await master.get('/api/jobs')).body.jobs.find((x) => x.id === j.id);
  assert.equal(mm.films.length, 2); assert.equal(mm.films[0].film_cost, undefined); assert.equal(mm.film_cost, undefined);
  // tozalash
  await owner.post(`/api/jobs/${j.id}/delete`, { reason: 'sinov ishi' });
});

test('tekshiruv: noto\'g\'ri qo\'shimcha plyonka rad etiladi, bir xil plyonka birlashadi', async () => {
  const [a0, b0] = [await stock(A), await stock(B)];
  assert.equal((await job(master, { extra_films: 'x' })).status, 400);
  assert.equal((await job(master, { extra_films: [1, 2, 3, 4, 5, 6].map(() => ({ film_id: B, film_m: 0.1 })) })).status, 400);
  assert.equal((await job(master, { extra_films: [{ film_id: 99999, film_m: 1 }] })).status, 400);
  assert.equal((await job(master, { extra_films: [{ film_id: B, film_m: 0 }] })).status, 400);
  assert.equal((await job(master, { extra_films: [{ film_id: B }] })).status, 400);
  assert.equal((await job(master, { extra_films: [{ film_id: C, film_m: 1 }] })).status, 409); // narxsiz
  assert.equal((await job(master, { extra_films: [{ film_id: B, film_m: 500 }] })).status, 409); // yetarli emas
  assert.equal(await stock(A), a0); assert.equal(await stock(B), b0); // hech narsa yechilmadi
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 0);
  // asosiy bilan bir xil plyonka — bitta qatorga qo'shiladi
  const r = await job(master, { extra_films: [{ film_id: A, film_m: 1 }, { film_id: B, film_m: 1 }, { film_id: B, film_m: 0.5 }] });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_extra_films').get().c, 1); // faqat B (1.5)
  assert.equal(db.prepare('SELECT film_mm FROM job_extra_films').get().film_mm, 1500);
  assert.equal(await stock(A), a0 - 4); assert.equal(await stock(B), b0 - 1.5);
  await owner.post(`/api/jobs/${r.body.job.id}/delete`, { reason: 'sinov ishi' });
});

test('ko\'rib chiqish (preview): jami sarf va yetishmayotgan plyonka nomi', async () => {
  const ok = await master.post('/api/jobs/preview', { car: 'X', tint_type_id: tintId, film_id: A, film_m: 3, revenue: 500000, extra_films: [{ film_id: B, film_m: 2 }] });
  assert.equal(ok.body.preview.film_m, 5); assert.equal(ok.body.preview.enough_stock, true);
  const low = await master.post('/api/jobs/preview', { car: 'X', tint_type_id: tintId, film_id: A, film_m: 3, revenue: 500000, extra_films: [{ film_id: B, film_m: 500 }] });
  assert.equal(low.body.preview.enough_stock, false); assert.equal(low.body.preview.short_film, 'Avtoglass');
  const one = await master.post('/api/jobs/preview', { car: 'X', tint_type_id: tintId, film_id: A, film_m: 3, revenue: 500000 });
  assert.equal(one.body.preview.short_film, undefined); // bitta plyonka — avvalgidek
});

test('bekor qilish: ikkala plyonka qaytadi, hisobotlar nolga tushadi; keyin o\'chirish ombonni o\'zgartirmaydi', async () => {
  const [a0, b0] = [await stock(A), await stock(B)];
  const rep0 = (await owner.get('/api/summary?preset=all')).body;
  const j = (await job(master)).body.job;
  assert.equal((await owner.post(`/api/jobs/${j.id}/reverse`, { reason: 'xato yozildi' })).status, 200);
  assert.equal(await stock(A), a0); assert.equal(await stock(B), b0);
  const rev = db.prepare('SELECT id FROM jobs WHERE reversal_of=?').get(j.id);
  const rx = db.prepare('SELECT * FROM job_extra_films WHERE job_id=?').all(rev.id);
  assert.equal(rx.length, 1); assert.equal(rx[0].film_mm, -2000); assert.ok(rx[0].cost < 0);
  const s = (await owner.get('/api/summary?preset=all')).body;
  assert.deepEqual(s.by_film.map((f) => [f.id, f.film_m, f.film_cost]), rep0.by_film.map((f) => [f.id, f.film_m, f.film_cost])); // sof 0
  assert.equal(s.totals.film_m, rep0.totals.film_m);
  // o'chirish (bekor qilingan juftlik): ombor o'zgarmaydi, qo'shimcha qatorlar yo'q
  const d = await owner.post(`/api/jobs/${rev.id}/delete`, { reason: 'juftligi bilan' });
  assert.equal(d.status, 200);
  assert.equal(await stock(A), a0); assert.equal(await stock(B), b0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_extra_films').get().c, 0);
});

test('o\'chirish (bekor qilinmagan): ikkala plyonka qaytadi, himoya triggerlari qayta yoqiladi', async () => {
  const [a0, b0] = [await stock(A), await stock(B)];
  const j = (await job(master)).body.job;
  assert.equal(await stock(A), a0 - 3);
  assert.equal((await owner.post(`/api/jobs/${j.id}/delete`, { reason: 'xato yozildi' })).status, 200);
  assert.equal(await stock(A), a0); assert.equal(await stock(B), b0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_extra_films').get().c, 0);
  const keep = (await job(master)).body.job;
  assert.throws(() => db.prepare('DELETE FROM job_extra_films').run(), /immutable/);
  assert.throws(() => db.prepare('UPDATE job_extra_films SET film_mm = 1').run(), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM jobs WHERE id=?').run(keep.id), /immutable/);
});

test('hisobot va tarix: har plyonka o\'z sarfi va tannarxi bilan; tarixda qo\'shimcha plyonka ham ko\'rinadi', async () => {
  const s = (await owner.get('/api/summary?preset=all')).body;
  const byId = Object.fromEntries(s.by_film.map((f) => [f.id, f]));
  assert.equal(byId[A].film_m, 3); assert.equal(byId[B].film_m, 2); // oxirgi ish (3 + 2)
  assert.equal(byId[A].film_cost + byId[B].film_cost, db.prepare('SELECT SUM(film_cost) s FROM jobs').get().s);
  assert.equal(s.totals.film_m, 5);
  const h = (await owner.get(`/api/films/${B}/history`)).body.history.filter((x) => x.src === 'job');
  assert.equal(h.length, 1); assert.equal(h[0].delta_m, -2);
  const hA = (await owner.get(`/api/films/${A}/history`)).body.history.filter((x) => x.src === 'job');
  assert.equal(hA[0].delta_m, -3);
});

test('Telegram nusxasi va Excel: har bir plyonka alohida qatorda, export ishlaydi', async () => {
  const TG = require('../lib/telegram');
  const j = (await job(master)).body.job;
  const txt = TG.jobText(db, j.id, 'create');
  assert.match(txt, /Плёнка: Armolan — 3 /); assert.match(txt, /Плёнка: Avtoglass — 2 /);
  assert.equal(txt.match(/Плёнка:/g).length, 2);
  const x = await fetch(base + '/api/export?from=2020-01-01&to=2099-01-01', { headers: { Cookie: '' } });
  assert.equal(x.status, 401); // kirmasdan — yo'q
  const rev = await owner.post(`/api/jobs/${j.id}/reverse`, { reason: 'xato yozildi' });
  const txt2 = TG.jobText(db, rev.body.job.id, 'reverse');
  assert.equal(txt2.match(/Плёнка:/g).length, 2);
});
