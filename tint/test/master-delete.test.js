'use strict';
// Ustani o'chirish: ishi yo'q — butunlay; ishi bor — ro'yxatdan yashiriladi, tarix saqlanadi; faqat egasi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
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
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b) };
}

test('o\'chirish: bo\'sh usta — butunlay, ishli usta — yashiriladi, tarix buzilmaydi', async () => {
  const owner = client(), m1 = client(), m2 = client();
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  const u1 = (await owner.post('/api/users', { username: 'bosh', full_name: 'Bosh', password: 'usta-pass-1' })).body.user;
  const u2 = (await owner.post('/api/users', { username: 'ishli', full_name: 'Ishli', password: 'usta-pass-2' })).body.user;
  await m1.post('/api/login', { username: 'bosh', password: 'usta-pass-1' });
  await m2.post('/api/login', { username: 'ishli', password: 'usta-pass-2' });

  // plyonka + ish (ishli usta)
  await owner.post('/api/films/import', { text: 'Armolan; 30; 45 kv.m' });
  const fid = (await owner.get('/api/films')).body.films[0].id;
  assert.equal((await owner.patch(`/api/films/${fid}`, { roll_price_usd: 100 })).status, 200);
  const tint = (await m2.get('/api/meta')).body.tint_types[0].id;
  const job = await m2.post('/api/jobs', { revenue: 500000, car: 'Nexia', film_id: fid, film_m: 2, tint_type_id: tint });
  assert.equal(job.status, 200, JSON.stringify(job.body));

  assert.equal((await m1.post(`/api/users/${u2.id}/delete`)).status, 403); // usta o'chira olmaydi
  assert.equal((await owner.post('/api/users/999/delete')).status, 404);

  const r1 = await owner.post(`/api/users/${u1.id}/delete`);
  assert.equal(r1.status, 200); assert.equal(r1.body.removed, true);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM users WHERE id=?').get(u1.id).c, 0);
  assert.equal((await m1.get('/api/meta')).status, 401); // sessiya yopildi

  const r2 = await owner.post(`/api/users/${u2.id}/delete`);
  assert.equal(r2.status, 200); assert.equal(r2.body.removed, false);
  const row = db.prepare('SELECT active, deleted_at, username FROM users WHERE id=?').get(u2.id);
  assert.equal(row.active, 0); assert.ok(row.deleted_at); assert.notEqual(row.username, 'ishli');
  assert.equal((await m2.get('/api/meta')).status, 401);
  assert.equal((await m2.post('/api/login', { username: 'ishli', password: 'usta-pass-2' })).status, 401);

  const list = (await owner.get('/api/users')).body.users; assert.equal(list.length, 0);
  assert.ok(!(await owner.get('/api/meta')).body.masters.some((x) => x.id === u2.id));
  const jobs = (await owner.get('/api/jobs')).body.jobs; assert.equal(jobs.length, 1); // tarix saqlandi
  assert.equal((await owner.post(`/api/users/${u2.id}/delete`)).status, 404); // qayta o'chirib bo'lmaydi

  // ism qayta ishlatilishi mumkin
  assert.equal((await owner.post('/api/users', { username: 'ishli', full_name: 'Yangi', password: 'usta-pass-3' })).status, 200);
  const a = db.prepare("SELECT details FROM audit_log WHERE action='user_delete' ORDER BY id DESC").get();
  assert.equal(JSON.parse(a.details).hidden_only, true);
});
