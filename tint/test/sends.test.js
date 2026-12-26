'use strict';
// Mijozga talon/xabar yuborilgani belgisi: usta faqat o'z ishiga qo'yadi, sherik qo'ya olmaydi, ish kartochkasida ko'rinadi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, tintId;
const owner = { cookie: '' }, m1 = { cookie: '' }, m2 = { cookie: '' }, partner = { cookie: '' };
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
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2 })).json.film.id;
  await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(owner, 'POST', '/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2' });
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await call(m2, 'POST', '/api/login', { username: 'usta2', password: 'usta-pass-2' });
  await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());
const mkJob = (who) => call(who, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, client_phone: '901234567' }).then((r) => r.json.job);

test('belgi: yangi ish "talon yuborilmagan", yuborilgach ✓ va kim yuborgani ko\'rinadi', async () => {
  const j = await mkJob(m1);
  assert.equal(j.warranty_due, true); assert.equal(j.warranty_at, null);
  const r = await call(m1, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'warranty' });
  assert.equal(r.status, 200); assert.equal(r.json.job.warranty_due, false); assert.ok(r.json.job.warranty_at); assert.equal(r.json.job.warranty_by, 'Usta Bir'); assert.equal(r.json.job.message_at, null);
  assert.ok((await call(m1, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'message' })).json.job.message_at);
  const list = (await call(owner, 'GET', '/api/jobs')).json.jobs.find((x) => x.id === j.id);
  assert.ok(list.warranty_at); assert.ok(list.message_at); assert.equal(list.warranty_by, 'Usta Bir');
});

test('ruxsatlar: begona usta, sherik, noto\'g\'ri tur, mavjud bo\'lmagan ish', async () => {
  const j = await mkJob(m1);
  assert.equal((await call(m2, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'warranty' })).status, 403);
  assert.equal((await call(partner, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'warranty' })).status, 403);
  assert.equal((await call(m1, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'nope' })).status, 400);
  assert.equal((await call(m1, 'POST', '/api/jobs/99999/sent', { kind: 'warranty' })).status, 404);
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'warranty' })).status, 200); // egasi ham belgilay oladi
  const pj = (await call(partner, 'GET', '/api/jobs')).json.jobs.find((x) => x.id === j.id);
  assert.equal(pj.warranty_due, undefined); // sherik bu maydonlarni ko'rmaydi
});

test('eski ishlar bezovta qilinmaydi (sends_since dan oldingi); o\'chirilsa belgilar ham ketadi', async () => {
  const j = await mkJob(m1);
  db.prepare("UPDATE settings SET value='2999-01-01T00:00:00.000Z' WHERE key='sends_since'").run();
  assert.equal((await call(owner, 'GET', '/api/jobs')).json.jobs.find((x) => x.id === j.id).warranty_due, false);
  db.prepare("UPDATE settings SET value='2000-01-01T00:00:00.000Z' WHERE key='sends_since'").run();
  await call(m1, 'POST', `/api/jobs/${j.id}/sent`, { kind: 'warranty' });
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_sends WHERE job_id=?').get(j.id).c, 1);
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/delete`, { reason: 'test o\'chirish' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_sends WHERE job_id=?').get(j.id).c, 0);
});

test('sharh havolasi: faqat http(s), faqat egasi; meta orqali ustaga ko\'rinadi', async () => {
  assert.equal((await call(m1, 'PUT', '/api/settings', { review_url: 'https://g.page/r/abc' })).status, 403);
  for (const bad of ['javascript:alert(1)', 'g.page/abc', 'https://', 'ftp://x.example/a']) assert.equal((await call(owner, 'PUT', '/api/settings', { review_url: bad })).status, 400, bad);
  assert.equal((await call(owner, 'PUT', '/api/settings', { review_url: 'https://g.page/r/abc' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.review_url, 'https://g.page/r/abc');
  assert.equal((await call(owner, 'PUT', '/api/settings', { review_url: '' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.review_url, '');
});

test('studiya QR havolasi: faqat http(s), faqat egasi', async () => {
  assert.equal((await call(m1, 'PUT', '/api/settings', { studio_qr_url: 'https://t.me/Rebootauto' })).status, 403);
  for (const bad of ['javascript:alert(1)', 't.me/Rebootauto', 'ftp://x.example/a']) assert.equal((await call(owner, 'PUT', '/api/settings', { studio_qr_url: bad })).status, 400, bad);
  assert.equal((await call(owner, 'PUT', '/api/settings', { studio_qr_url: 'https://t.me/Rebootauto' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.studio_qr_url, 'https://t.me/Rebootauto');
  assert.equal((await call(owner, 'PUT', '/api/settings', { studio_qr_url: '' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.studio_qr_url, '');
});
