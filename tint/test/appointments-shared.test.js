'use strict';
// "Hamma ustalar uchun" yozuv: migratsiya v12, hamma ustaga xabar, birinchi bosgan oladi, qolganlardan yo'qoladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');
const PUSH = require('../lib/push');
const { createServer } = require('../server');

test('migratsiya v11 → v12: yozuvlar saqlanadi, master_id NULL bo\'la oladi', () => {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  migrate(db, 11);
  const ins = db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES(?,?,?,'x','2026-01-01')");
  const o = Number(ins.run('own', 'Own', 'owner').lastInsertRowid); const m = Number(ins.run('usta', 'Usta', 'master').lastInsertRowid);
  db.prepare("INSERT INTO appointments(master_id,starts_at,car,service,created_by,created_at,arrived_at) VALUES(?,'2026-12-10T19:00','Toyota','Tint',?,'2026-12-09','2026-12-10T19:01')").run(m, o);
  assert.throws(() => db.prepare("INSERT INTO appointments(master_id,starts_at,car,service,created_by,created_at) VALUES(NULL,'2026-12-10T19:00','X','Y',?,'z')").run(o), /NOT NULL/);
  migrate(db, 12);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 12);
  const r = db.prepare('SELECT * FROM appointments').get(); assert.equal(r.car, 'Toyota'); assert.equal(r.arrived_at, '2026-12-10T19:01'); assert.equal(r.master_id, m);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.doesNotThrow(() => db.prepare("INSERT INTO appointments(master_id,starts_at,car,service,created_by,created_at) VALUES(NULL,'2026-12-10T20:00','X','Y',?,'z')").run(o));
});

function decrypt(body, ecdh, authSecret) {
  const salt = body.subarray(0, 16); const idlen = body[20]; const asPub = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen);
  const uaPub = ecdh.getPublicKey(); const secret = ecdh.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  return pt.subarray(0, pt.length - 1).toString('utf8');
}

let base, srv; const sent = [];
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  PUSH.setFetch(async (url, opts) => { sent.push({ url, opts }); return { status: 201 }; });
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
const tick = () => new Promise((r) => setTimeout(r, 60));
const newSub = (n) => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16); return { e, auth, sub: { endpoint: `https://fcm.googleapis.com/fcm/send/shared-${n}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } }; };

test('umumiy yozuv: hamma ustaga push, birinchi bosgan oladi, ikkinchisida yo\'qoladi', async () => {
  const owner = client(), m1 = client(), m2 = client(), m3 = client();
  await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' });
  for (const [u, n] of [['ust1', 'Usta Bir'], ['ust2', 'Usta Ikki'], ['ust3', 'Usta Uch']]) await owner.post('/api/users', { username: u, full_name: n, password: `${u}-pass-123` });
  await m1.post('/api/login', { username: 'ust1', password: 'ust1-pass-123' }); await m2.post('/api/login', { username: 'ust2', password: 'ust2-pass-123' }); await m3.post('/api/login', { username: 'ust3', password: 'ust3-pass-123' });
  const subs = [newSub(1), newSub(2), newSub(3)];
  for (const [c, s] of [[m1, subs[0]], [m2, subs[1]], [m3, subs[2]]]) assert.equal((await c.post('/api/push/subscribe', s.sub)).status, 200);
  const osub = newSub('owner'); await owner.post('/api/push/subscribe', osub.sub);
  const day = (await owner.get('/api/meta')).body.today;
  const body = { master_id: 'all', starts_at: `${day}T19:00`, car: 'Toyota Camry', service: 'Полусфера', price_usd: 50 };

  assert.equal((await m1.post('/api/appointments', body)).status, 403);
  sent.length = 0;
  const made = await owner.post('/api/appointments', body); assert.equal(made.status, 200);
  const ap = made.body.appointment; assert.equal(ap.shared, true); assert.equal(ap.master_id, null); assert.equal(ap.master_name, null);
  await tick();
  assert.equal(sent.length, 3); // uchala usta oladi, egasi emas
  assert.deepEqual(sent.map((s) => s.url).sort(), subs.map((s) => s.sub.endpoint).sort());
  assert.equal(JSON.parse(decrypt(sent.find((s) => s.url === subs[1].sub.endpoint).opts.body, subs[1].e, subs[1].auth)).title, 'Новая запись');

  // hamma ustada ko'rinadi, belgi bor
  for (const c of [m1, m2, m3]) { assert.equal((await c.get('/api/appointments')).body.upcoming.length, 1); assert.equal((await c.get('/api/appointments/badge')).body.count, 1); }
  await m2.post('/api/appointments/seen');
  assert.equal((await m2.get('/api/appointments/badge')).body.count, 0); assert.equal((await m1.get('/api/appointments/badge')).body.count, 1); // belgi har bir ustada alohida

  // egasi umumiy yozuvda "приехал" bosa olmaydi; ish yozish ham tayinlangunga qadar mumkin emas
  assert.equal((await owner.post(`/api/appointments/${ap.id}/arrived`)).status, 400);
  // ish yozish: tayinlanmagan yozuvga bog'lab bo'lmaydi
  const films = await owner.post('/api/films/import', { text: 'Armolan; 30; 45 kv.m' }); assert.equal(films.status, 200);
  const film = (await owner.get('/api/films')).body.films[0]; await owner.patch(`/api/films/${film.id}`, { roll_price_usd: 100 });
  const tint = (await m1.get('/api/meta')).body.tint_types[0].id;
  assert.equal((await m1.post('/api/jobs', { car: 'Toyota Camry', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 600000, appointment_id: ap.id })).status, 400);

  // usta 3 birinchi bosadi → yozuv unga o'tadi, egasiga push, qolgan ikkitasiga "взял"
  sent.length = 0;
  const arr = await m3.post(`/api/appointments/${ap.id}/arrived`);
  assert.equal(arr.status, 200); assert.equal(arr.body.appointment.shared, false); assert.equal(arr.body.appointment.master_name, 'Usta Uch'); assert.equal(arr.body.appointment.arrived, true);
  await tick();
  const to = (ep) => sent.filter((s) => s.url === ep);
  assert.equal(to(osub.sub.endpoint).length, 1);
  const ownerMsg = JSON.parse(decrypt(to(osub.sub.endpoint)[0].opts.body, osub.e, osub.auth)); assert.equal(ownerMsg.title, 'Клиент приехал'); assert.match(ownerMsg.body, /Usta Uch/);
  for (const i of [0, 1]) { const msgs = to(subs[i].sub.endpoint); assert.equal(msgs.length, 1); const m = JSON.parse(decrypt(msgs[0].opts.body, subs[i].e, subs[i].auth)); assert.match(m.title, /Запись взял\(а\) Usta Uch/); }
  assert.equal(to(subs[2].sub.endpoint).length, 0); // olgan ustaga "взял" yuborilmaydi

  // ikkinchi usta kech qoldi; boshqalarda yozuv yo'q
  assert.equal((await m1.post(`/api/appointments/${ap.id}/arrived`)).status, 404);
  assert.equal((await m1.get('/api/appointments')).body.upcoming.length, 0);
  assert.equal((await m2.get('/api/appointments')).body.upcoming.length, 0);
  assert.equal((await m3.get('/api/appointments')).body.upcoming.length, 1);

  // ish olgan ustaga yoziladi va yozuvni yopadi
  const j = await m3.post('/api/jobs', { car: 'Toyota Camry', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 600000, appointment_id: ap.id }); assert.equal(j.status, 200);
  assert.equal((await owner.get('/api/appointments')).body.past.find((x) => x.id === ap.id).status, 'done');

  // egasi tayinlangan yozuvni umumiyga aylantiradi: eski usta bo'lmagan hammaga "новая", o'ziga "изменена"
  const ap2 = (await owner.post('/api/appointments', { ...body, master_id: (await owner.get('/api/meta')).body.masters.find((x) => x.full_name === 'Usta Bir').id, starts_at: `${day}T21:00` })).body.appointment; await tick();
  sent.length = 0;
  const up = await owner.patch(`/api/appointments/${ap2.id}`, { master_id: 'all' }); assert.equal(up.status, 200); assert.equal(up.body.appointment.shared, true);
  await tick();
  assert.equal(sent.length, 3);
  const title = (i) => JSON.parse(decrypt(to(subs[i].sub.endpoint)[0].opts.body, subs[i].e, subs[i].auth)).title;
  assert.equal(title(0), 'Запись изменена'); assert.equal(title(1), 'Новая запись'); assert.equal(title(2), 'Новая запись');
  // umumiy → bitta ustaga: boshqalarga "отменена"
  sent.length = 0;
  await owner.patch(`/api/appointments/${ap2.id}`, { master_id: (await owner.get('/api/meta')).body.masters.find((x) => x.full_name === 'Usta Ikki').id }); await tick();
  assert.equal(title(0), 'Запись отменена'); assert.equal(title(1), 'Запись изменена'); assert.equal(title(2), 'Запись отменена');
  // bekor qilish: hammaga
  const ap3 = (await owner.post('/api/appointments', { ...body, starts_at: `${day}T22:00` })).body.appointment; await tick(); sent.length = 0;
  await owner.post(`/api/appointments/${ap3.id}/cancel`); await tick(); assert.equal(sent.length, 3);
});
