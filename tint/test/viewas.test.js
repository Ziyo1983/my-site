'use strict';
// Ko'rish rejimi: egasi usta/sherik ko'zi bilan faqat o'qiydi; boshqalar bu sarlavhadan foydalana olmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, masterId, partnerId;
const owner = { cookie: '' }, m1 = { cookie: '' };
async function call(who, method, p, body, extra = {}) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  masterId = (await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Muhammad Karimov', password: 'usta-pass-1' })).json.user.id;
  partnerId = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Kozim', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(partnerId);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
});
test.after(() => srv.close());

test('egasi X-View-As bilan usta/sherik ko\'zi bilan o\'qiydi, o\'zgartira olmaydi', async () => {
  const me = await call(owner, 'GET', '/api/me', null, { 'X-View-As': String(masterId) });
  assert.equal(me.json.user.id, masterId); assert.equal(me.json.user.role, 'master');
  assert.equal((await call(owner, 'GET', '/api/me', null, { 'X-View-As': String(partnerId) })).json.user.role, 'partner');
  // usta egasi marshrutlarini ko'rmaydi (haqiqiy usta kabi)
  assert.equal((await call(owner, 'GET', '/api/users', null, { 'X-View-As': String(masterId) })).status, 403);
  // yozish taqiqlangan
  const w = await call(owner, 'PATCH', '/api/me', { lang: 'uz' }, { 'X-View-As': String(masterId) });
  assert.equal(w.status, 403); assert.equal(w.json.error, 'view_only');
  assert.equal(db.prepare('SELECT lang FROM users WHERE id=?').get(masterId).lang, 'ru');
  // yo'q odam / egasining o'zi
  assert.equal((await call(owner, 'GET', '/api/me', null, { 'X-View-As': '9999' })).status, 404);
  const ownerId = db.prepare("SELECT id FROM users WHERE role='owner'").get().id;
  assert.equal((await call(owner, 'GET', '/api/me', null, { 'X-View-As': String(ownerId) })).status, 404);
  // sarlavhasiz — o'zining profili
  assert.equal((await call(owner, 'GET', '/api/me')).json.user.role, 'owner');
});

test('usta sarlavha yuborsa ham o\'zinikini ko\'radi; ro\'yxat va jurnal faqat egasiga', async () => {
  const me = await call(m1, 'GET', '/api/me', null, { 'X-View-As': String(partnerId) });
  assert.equal(me.json.user.id, masterId);
  assert.equal((await call(m1, 'GET', '/api/view-as/targets')).status, 403);
  assert.equal((await call(m1, 'POST', '/api/view-as', { user_id: partnerId })).status, 403);
  const t = (await call(owner, 'GET', '/api/view-as/targets')).json.targets;
  assert.deepEqual(t.map((x) => x.role).sort(), ['master', 'partner']);
  const r = await call(owner, 'POST', '/api/view-as', { user_id: masterId }, { 'X-View-As': String(partnerId) }); // sarlavha bu yo'llarda e'tiborga olinmaydi
  assert.equal(r.status, 200); assert.equal(r.json.user.id, masterId);
  const log = db.prepare("SELECT username, action, entity_id FROM audit_log WHERE action='view_as'").all();
  assert.equal(log.length, 1); assert.equal(log[0].username, 'owner'); assert.equal(log[0].entity_id, masterId);
  assert.equal((await call(owner, 'POST', '/api/view-as', { user_id: 9999 })).status, 404);
  // ustaning sessiyasi saqlanib qoladi
  assert.equal((await call(m1, 'GET', '/api/me')).status, 200);
});
