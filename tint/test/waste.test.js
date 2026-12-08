'use strict';
// Plyonka zahirasi (%): standart 10, faqat egasi o'zgartiradi, 0..50 oralig'i, jurnalda iz qoladi.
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
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b) };
}
const owner = client(), master = client();

test('standart 10%, egasi o\'zgartiradi, ustalar o\'zgartira olmaydi, noto\'g\'ri qiymat rad etiladi', async () => {
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });

  assert.equal((await owner.get('/api/meta')).body.film_waste_pct, 10); // sozlanmagan — 10
  assert.equal((await master.get('/api/meta')).body.film_waste_pct, 10); // usta ham ko'radi (hisob uchun)
  assert.equal((await owner.get('/api/settings')).body.film_waste_pct, 10);

  assert.equal((await master.put('/api/settings', { film_waste_pct: 0 })).status, 403);
  assert.equal((await owner.put('/api/settings', { film_waste_pct: 99 })).status, 400);
  assert.equal((await owner.put('/api/settings', { film_waste_pct: -1 })).status, 400);
  assert.equal((await owner.put('/api/settings', { film_waste_pct: 'abc' })).status, 400);
  assert.equal((await owner.get('/api/meta')).body.film_waste_pct, 10); // hech narsa o'zgarmadi

  const r = await owner.put('/api/settings', { film_waste_pct: 12.54 });
  assert.equal(r.status, 200); assert.equal(r.body.film_waste_pct, 12.5);
  assert.equal((await master.get('/api/meta')).body.film_waste_pct, 12.5);
  const a = db.prepare("SELECT details FROM audit_log WHERE action='settings_update' ORDER BY id DESC").get();
  assert.deepEqual(JSON.parse(a.details).film_waste_pct, { from: 10, to: 12.5 });

  assert.equal((await owner.put('/api/settings', { film_waste_pct: 0 })).status, 200); // 0 — ruxsat (zahirasiz)
  assert.equal((await owner.get('/api/meta')).body.film_waste_pct, 0);
});
