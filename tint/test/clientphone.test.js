'use strict';
// Ishga telefon keyin qo'shiladi: mijoz bazaga tushadi; ishning moliyaviy ustunlari o'zgarmas qoladi; Telegram nik.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { migrate } = require('../lib/db');
const { DatabaseSync } = require('node:sqlite');

let base, srv, db, filmId, tintId, m1Id, m2Id, RANGE;
const owner = { cookie: '' }, m1 = { cookie: '' }, m2 = { cookie: '' }, partner = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
const job = (who, extra) => call(who, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, ...extra });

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
  const meta = (await call(owner, 'GET', '/api/meta')).json; tintId = meta.tint_types[0].id;
  RANGE = `from=${new Date(Date.parse(meta.today) - 30 * 864e5).toISOString().slice(0, 10)}&to=${meta.today}`;
});
test.after(() => srv.close());

test('telefonsiz ish: "Без номера" ro\'yxatida; telefon qo\'shilsa mijoz bazaga tushadi (xizmat va Telegram bilan)', async () => {
  const j = (await job(m1, {})).json.job; assert.equal(j.client_phone, '');
  const np = (await call(owner, 'GET', `/api/jobs?${RANGE}&nophone=1`)).json;
  assert.deepEqual(np.jobs.map((x) => x.id), [j.id]);
  assert.equal((await call(owner, 'GET', '/api/clients')).json.nophone_count, 1);
  const r = await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 111 22 33', name: 'Karim', tg: 'https://t.me/Karim_Auto' });
  assert.equal(r.status, 200); assert.equal(r.json.client.phone, '+998901112233'); assert.equal(r.json.client.tg, 'Karim_Auto');
  const list = (await call(owner, 'GET', '/api/clients')).json;
  assert.equal(list.nophone_count, 0); assert.equal(list.clients[0].name, 'Karim'); assert.equal(list.clients[0].tg, 'Karim_Auto'); assert.equal(list.clients[0].last_tint.length > 0, true); assert.equal(list.clients[0].last_film, 'Carbon');
  const got = (await call(owner, 'GET', `/api/jobs?${RANGE}`)).json.jobs.find((x) => x.id === j.id);
  assert.equal(got.client_phone, '+998901112233'); assert.equal(got.client_tg, 'Karim_Auto');
  assert.equal((await call(owner, 'GET', '/api/clients?q=karim_a')).json.clients.length, 1); // nik bo'yicha qidiruv
});

test('bir marta: ikkinchi marta 409; mavjud mijozning bo\'sh maydonlari to\'ldiriladi, mavjudi o\'zgarmaydi', async () => {
  const j = (await job(m1, {})).json.job;
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '+998901112233', name: 'Boshqa', tg: 'other_nik1' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM clients').get().c, 1); // shu mijoz qayta ishlatildi
  const c = db.prepare('SELECT * FROM clients').get(); assert.equal(c.name, 'Karim'); assert.equal(c.tg, 'Karim_Auto');
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '+998909998877' })).status, 409);
});

test('huquqlar: usta faqat o\'z ishiga; sherik mumkin emas; bekor qilingan/yo\'q ish', async () => {
  const j = (await job(m1, {})).json.job;
  assert.equal((await call(m2, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 000 11 22' })).status, 404);
  assert.equal((await call(partner, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 000 11 22' })).status, 403);
  assert.equal((await call(m1, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 000 11 22' })).status, 200);
  assert.equal((await call(owner, 'POST', '/api/jobs/99999/client', { phone: '90 000 11 22' })).status, 404);
});

test('tekshiruv: telefon majburiy va to\'g\'ri; Telegram nik shakli', async () => {
  const j = (await job(m1, {})).json.job;
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/client`, {})).json.error, 'invalid_field');
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '123' })).json.error, 'invalid_field');
  const bad = await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 555 44 33', tg: 'a b' });
  assert.equal(bad.json.error, 'invalid_field'); assert.equal(bad.json.field, 'client_tg');
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/client`, { phone: '90 555 44 33', tg: '@good_nik' })).json.client.tg, 'good_nik');
});

test('ish yaratishda ham nik saqlanadi; mijozni tahrirlashda nik o\'zgaradi/o\'chadi', async () => {
  const r = await job(m1, { client_phone: '93 700 00 01', client_name: 'Dilshod', client_tg: '@Dilshod_77' }); assert.equal(r.json.job.client_tg, 'Dilshod_77');
  const id = db.prepare("SELECT id FROM clients WHERE phone='+998937000001'").get().id;
  assert.equal((await call(owner, 'PATCH', `/api/clients/${id}`, { tg: 'dilshod_new' })).json.client.tg, 'dilshod_new');
  assert.equal((await call(owner, 'PATCH', `/api/clients/${id}`, { tg: '' })).json.client.tg, '');
  assert.equal((await call(owner, 'PATCH', `/api/clients/${id}`, { tg: 'x' })).status, 400);
});

test('ish o\'zgarmasligi saqlanadi: moliyaviy ustunlarni o\'zgartirib bo\'lmaydi, client_id faqat bo\'shdan bir marta', () => {
  const j = db.prepare('SELECT id FROM jobs WHERE client_id IS NOT NULL LIMIT 1').get().id;
  for (const sql of ['UPDATE jobs SET revenue=1 WHERE id=?', "UPDATE jobs SET note='x' WHERE id=?", 'UPDATE jobs SET master_share=1 WHERE id=?', 'UPDATE jobs SET client_id=NULL WHERE id=?', 'UPDATE jobs SET client_id=1 WHERE id=?'])
    assert.throws(() => db.prepare(sql).run(j), /immutable/, sql);
  const free = db.prepare('SELECT id FROM jobs WHERE client_id IS NULL AND kind=\'work\' LIMIT 1').get();
  if (free) db.prepare('UPDATE jobs SET client_id=1 WHERE id=?').run(free.id);
});

test('migratsiya v14 → v15: Telegram ustuni, trigger yangilanadi, eski ma\'lumot saqlanadi', () => {
  const d = new DatabaseSync(':memory:'); migrate(d, 14);
  d.exec("INSERT INTO clients(phone,name,created_at) VALUES('+998900000000','A','2026-01-01')");
  migrate(d);
  assert.equal(d.prepare('PRAGMA user_version').get().user_version, 15);
  assert.equal(d.prepare('SELECT tg FROM clients').get().tg, '');
  assert.equal(d.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='trigger' AND name IN ('jobs_no_update','jobs_client_once')").get().c, 2);
  assert.equal(d.prepare('PRAGMA foreign_key_check').all().length, 0);
});
