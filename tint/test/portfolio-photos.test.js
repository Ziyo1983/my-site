'use strict';
// Ish natijasi suratlari (portfolio, ixtiyoriy): mashina old tomoni suratidan (job_photos) ALOHEDA, bittadan ko'p bo'lishi mumkin.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

const jpeg = (n = 3000) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(n, 7), Buffer.from([0xFF, 0xD9])]);
let base, srv, db, filmId, tintId, m1Id, m2Id, jobId;
const mkc = () => ({ cookie: '' });
const owner = mkc(), m1 = mkc(), m2 = mkc(), partner = mkc();
async function call(who, method, p, body, raw) {
  const headers = { 'X-Requested-With': 'tint', ...(who.cookie ? { Cookie: who.cookie } : {}), ...(raw ? { 'Content-Type': 'image/jpeg' } : { 'Content-Type': 'application/json' }) };
  const res = await fetch(base + p, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { /* binar */ }
  return { status: res.status, json, buf, type: res.headers.get('content-type') };
}
const upload = (who, id, b = jpeg()) => call(who, 'POST', `/api/jobs/${id}/portfolio-photos`, b, true);

test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2 })).json.film.id;
  m1Id = (await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' })).json.user.id;
  m2Id = (await call(owner, 'POST', '/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2' })).json.user.id;
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  for (const [w, u, p] of [[m1, 'usta1', 'usta-pass-1'], [m2, 'usta2', 'usta-pass-2'], [partner, 'sherik1', 'sherik-pass-1']]) await call(w, 'POST', '/api/login', { username: u, password: p });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
  const up = await call(m1, 'POST', '/api/job-photos', jpeg(), true);
  jobId = (await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, photo_id: up.json.id })).json.job.id;
});
test.after(() => srv.close());

test('yuklash: faqat JPEG, kirmagan rad etiladi, o\'zga usta ishiga qo\'sha olmaydi', async () => {
  assert.equal((await upload(mkc(), jobId)).status, 401);
  assert.equal((await upload(m2, jobId)).status, 404); // boshqa ustaning ishi
  assert.equal((await upload(partner, jobId)).status, 404); // sherik umuman ko'rmaydi/qo'sha olmaydi
  assert.equal((await upload(m1, 999999)).status, 404); // bunday ish yo'q
  assert.equal((await upload(m1, jobId, Buffer.from('not a photo' + 'x'.repeat(2000)))).json.error, 'bad_photo');
  const r = await upload(m1, jobId); assert.equal(r.status, 200); assert.ok(r.json.id);
});

test('ro\'yxat va ko\'rish: egasi va shu usta ko\'radi, boshqa usta va sherik ko\'rmaydi', async () => {
  const list = await call(m1, 'GET', `/api/jobs/${jobId}/portfolio-photos`);
  assert.equal(list.status, 200); assert.equal(list.json.photos.length, 1);
  const id = list.json.photos[0];
  const got = await call(m1, 'GET', `/api/portfolio-photos/${id}`);
  assert.equal(got.status, 200); assert.equal(got.type, 'image/jpeg'); assert.deepEqual(got.buf, jpeg());
  assert.equal((await call(owner, 'GET', `/api/portfolio-photos/${id}`)).status, 200);
  assert.equal((await call(m2, 'GET', `/api/portfolio-photos/${id}`)).status, 404);
  assert.equal((await call(partner, 'GET', `/api/portfolio-photos/${id}`)).status, 404);
  assert.equal((await call(m2, 'GET', `/api/jobs/${jobId}/portfolio-photos`)).status, 404);
  assert.equal((await call(partner, 'GET', `/api/jobs/${jobId}/portfolio-photos`)).status, 404);
});

test('cheklov: ishga ko\'pi bilan 6 ta surat', async () => {
  for (let i = 0; i < 10; i++) await upload(m1, jobId); // birinchisi + bu yerda qo'shilganlar
  const list = await call(owner, 'GET', `/api/jobs/${jobId}/portfolio-photos`);
  assert.equal(list.json.photos.length, 6);
  const last = await upload(m1, jobId);
  assert.equal(last.json.error, 'photo_busy');
});

test('o\'chirish: egasi va shu usta o\'chira oladi, boshqa usta yo\'q; audit yoziladi', async () => {
  const list = await call(owner, 'GET', `/api/jobs/${jobId}/portfolio-photos`);
  const id = list.json.photos[0];
  assert.equal((await call(m2, 'DELETE', `/api/portfolio-photos/${id}`)).status, 404);
  const del = await call(m1, 'DELETE', `/api/portfolio-photos/${id}`);
  assert.equal(del.status, 200);
  assert.equal((await call(owner, 'GET', `/api/portfolio-photos/${id}`)).status, 404);
  const audit = db.prepare("SELECT * FROM audit_log WHERE action='portfolio_photo_delete' AND entity_id=?").get(jobId);
  assert.ok(audit, 'audit yozuvi bo\'lishi kerak');
  const list2 = await call(owner, 'GET', `/api/jobs/${jobId}/portfolio-photos`);
  assert.equal(list2.json.photos.length, 5);
});
