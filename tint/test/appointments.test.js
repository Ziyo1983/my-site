'use strict';
// Mijoz yozuvlari + Web Push: shifrlash (RFC 8291), huquqlar, tayinlangan ustaga xabar, ish bilan bog'lash.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const PUSH = require('../lib/push');
const { createServer } = require('../server');

const unb = (s) => Buffer.from(s, 'base64url');

test('RFC 8291 Ilova A: standart test vektori bilan bir xil shifrlangan matn', () => {
  const body = PUSH.encrypt('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(body.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

// Qabul qiluvchi tomoni (brauzer qiladigan ish) — shifrni ochib ko'rish uchun
function decrypt(body, ecdh, authSecret) {
  const salt = body.subarray(0, 16); const idlen = body[20]; const asPub = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen);
  const uaPub = ecdh.getPublicKey(); const secret = ecdh.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(pt[pt.length - 1], 2);
  return pt.subarray(0, pt.length - 1).toString('utf8');
}

test('push: shifrlash/ochish aylanishi, VAPID imzosi, ruxsat etilgan manzillar', () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const msg = JSON.stringify({ title: 'Новая запись', body: 'Toyota · 19:00 · полусфера · $50' });
  const body = PUSH.encrypt(msg, ua.getPublicKey().toString('base64url'), auth.toString('base64url'));
  assert.equal(decrypt(body, ua, auth), msg);
  assert.ok(PUSH.isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(PUSH.isPushEndpoint('https://web.push.apple.com/Qxyz'));
  assert.ok(PUSH.isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://127.0.0.1/x', 'https://user:p@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'x', '']) assert.equal(PUSH.isPushEndpoint(bad), false, bad);
  // VAPID: imzo haqiqiy (ES256) va kalit shu juftlikniki
  const { createServer: cs } = require('../server'); const c = cs({ dbFile: ':memory:' });
  const keys = PUSH.vapidKeys(c.db); assert.deepEqual(PUSH.vapidKeys(c.db), keys); // barqaror
  const hdr = PUSH.vapidAuth('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://example.test');
  const [, jwt, k] = /^vapid t=(\S+), k=(\S+)$/.exec(hdr); assert.equal(k, keys.pub);
  const [h, p, s] = jwt.split('.');
  const claims = JSON.parse(unb(p).toString()); assert.equal(claims.aud, 'https://fcm.googleapis.com'); assert.ok(claims.exp > Date.now() / 1000);
  const jwk = { kty: 'EC', crv: 'P-256', x: unb(keys.pub).subarray(1, 33).toString('base64url'), y: unb(keys.pub).subarray(33).toString('base64url') };
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, unb(s)));
  c.server.close(); c.db.close?.();
});

let base, srv, db; const sent = [];
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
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

test('yozuvlar: faqat tayinlangan usta ko\'radi, push keladi, ish bilan bog\'lanadi', async () => {
  const owner = client(), m1 = client(), m2 = client(), partner = client();
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await owner.post('/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2' });
  await m1.post('/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await m2.post('/api/login', { username: 'usta2', password: 'usta-pass-2' });
  const masters = (await owner.get('/api/meta')).body.masters; const id1 = masters.find((x) => x.full_name === 'Usta Bir').id; const id2 = masters.find((x) => x.full_name === 'Usta Ikki').id;
  await owner.post('/api/films/import', { text: 'Armolan; 30; 45 kv.m' });
  const film = (await owner.get('/api/films')).body.films[0];
  await owner.patch(`/api/films/${film.id}`, { roll_price_usd: 100 });
  const tint = (await m1.get('/api/meta')).body.tint_types[0].id;
  const day = (await owner.get('/api/meta')).body.today;

  // usta1 push'ga obuna bo'ladi
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint-1', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  assert.equal((await m1.post('/api/push/subscribe', { endpoint: 'https://evil.example/x', keys: sub.keys })).status, 400); // SSRF yo'q
  assert.equal((await m1.post('/api/push/subscribe', sub)).status, 200);
  assert.equal((await m1.get('/api/push/key')).status, 200);

  // yaratish: faqat egasi/sherik; usta emas
  const body = { master_id: id1, starts_at: `${day}T19:00`, car: 'Toyota Camry', plate: '01a123aa', service: 'Тонировка полусфера', price_usd: 50, note: 'Позвонит перед приездом' };
  assert.equal((await m1.post('/api/appointments', body)).status, 403);
  assert.equal((await owner.post('/api/appointments', { ...body, starts_at: 'ertaga 7' })).status, 400);
  assert.equal((await owner.post('/api/appointments', { ...body, master_id: 9999 })).status, 400);
  const made = await owner.post('/api/appointments', body);
  assert.equal(made.status, 200); const ap = made.body.appointment;
  assert.equal(ap.price_usd, 50); assert.ok(ap.price > 0); assert.equal(ap.plate, '01A123AA'); assert.equal(ap.master_name, 'Usta Bir');
  await tick();

  // push yuborildi va shifrni ochsa mazmuni to'g'ri
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, sub.endpoint); assert.equal(sent[0].opts.headers['Content-Encoding'], 'aes128gcm'); assert.match(sent[0].opts.headers.Authorization, /^vapid t=/);
  const note = JSON.parse(decrypt(sent[0].opts.body, ua, auth));
  assert.equal(note.title, 'Новая запись'); assert.match(note.body, /Toyota Camry 01A123AA · сегодня 19:00 · Тонировка полусфера · \$50/); assert.equal(note.url, '/#/appointments');

  // ko'rinish: usta1 — o'ziniki; usta2 — hech narsa; egasi — hammasi
  assert.equal((await m1.get('/api/appointments')).body.upcoming.length, 1);
  assert.equal((await m2.get('/api/appointments')).body.upcoming.length, 0);
  assert.equal((await owner.get('/api/appointments')).body.upcoming.length, 1);
  assert.equal((await m1.get('/api/appointments/badge')).body.count, 1);
  assert.equal((await m2.get('/api/appointments/badge')).body.count, 0);
  await m1.post('/api/appointments/seen');
  assert.equal((await m1.get('/api/appointments/badge')).body.count, 0);

  // usta o'zgartira/bekor qila olmaydi
  assert.equal((await m1.patch(`/api/appointments/${ap.id}`, { service: 'x' })).status, 403);
  assert.equal((await m1.post(`/api/appointments/${ap.id}/cancel`)).status, 403);

  // o'zgartirish → usta yana ko'radi (belgi) va push "изменена"
  sent.length = 0;
  const upd = await owner.patch(`/api/appointments/${ap.id}`, { starts_at: `${day}T20:30`, price: 600000 });
  assert.equal(upd.status, 200); assert.equal(upd.body.appointment.price_usd, null); assert.equal(upd.body.appointment.price, 600000);
  await tick(); assert.equal(sent.length, 1); assert.equal(JSON.parse(decrypt(sent[0].opts.body, ua, auth)).title, 'Запись изменена');
  assert.equal((await m1.get('/api/appointments/badge')).body.count, 1);

  // boshqa ustaga ko'chirish: eskisiga "bekor", yangisiga "yangi"
  sent.length = 0;
  await owner.patch(`/api/appointments/${ap.id}`, { master_id: id2 });
  await tick(); assert.equal(sent.length, 1); assert.equal(JSON.parse(decrypt(sent[0].opts.body, ua, auth)).title, 'Запись отменена'); // m2 obuna bo'lmagan
  assert.equal((await m1.get('/api/appointments')).body.upcoming.length, 0);
  assert.equal((await m2.get('/api/appointments')).body.upcoming.length, 1);

  // ish yozish yozuvni yopadi; begona ustaning yozuvi bilan emas
  const jobBody = { car: 'Toyota Camry', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 600000 };
  assert.equal((await m1.post('/api/jobs', { ...jobBody, appointment_id: ap.id })).status, 400); // bu yozuv usta2 niki
  const j = await m2.post('/api/jobs', { ...jobBody, appointment_id: ap.id });
  assert.equal(j.status, 200);
  const done = (await owner.get('/api/appointments')).body.past.find((x) => x.id === ap.id);
  assert.equal(done.status, 'done'); assert.equal(done.job_id, j.body.job.id);
  assert.equal((await m2.post('/api/jobs', { ...jobBody, appointment_id: ap.id })).status, 400); // ikkinchi marta emas
  assert.equal((await owner.post(`/api/appointments/${ap.id}/cancel`)).status, 409);

  // "Клиент приехал": faqat o'z yozuvi bo'yicha usta bosadi; egasiga bir marta push + belgi
  const apA = (await owner.post('/api/appointments', { ...body, master_id: id2, starts_at: `${day}T18:00` })).body.appointment; await tick();
  const oua = crypto.createECDH('prime256v1'); oua.generateKeys(); const oauth = crypto.randomBytes(16);
  assert.equal((await owner.post('/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/owner-ep', keys: { p256dh: oua.getPublicKey().toString('base64url'), auth: oauth.toString('base64url') } })).status, 200);
  assert.equal((await owner.get('/api/appointments/badge')).body.count, 0);
  sent.length = 0;
  assert.equal((await m1.post(`/api/appointments/${apA.id}/arrived`)).status, 404); // begona ustaning yozuvi
  assert.equal((await m2.post('/api/appointments/99999/arrived')).status, 404);
  const arr = await m2.post(`/api/appointments/${apA.id}/arrived`);
  assert.equal(arr.status, 200); assert.equal(arr.body.appointment.arrived, true);
  await tick(); assert.equal(sent.length, 1); assert.equal(sent[0].url, 'https://fcm.googleapis.com/fcm/send/owner-ep');
  const an = JSON.parse(decrypt(sent[0].opts.body, oua, oauth)); assert.equal(an.title, 'Клиент приехал'); assert.match(an.body, /Toyota Camry 01A123AA · Usta Ikki · 18:00/);
  await m2.post(`/api/appointments/${apA.id}/arrived`); await tick(); assert.equal(sent.length, 1); // qayta bosilsa xabar takrorlanmaydi
  assert.equal((await owner.get('/api/appointments/badge')).body.count, 1);
  assert.equal((await m2.get('/api/appointments/badge')).body.count, 1); // ustaning belgisi alohida (yangi yozuv)
  await owner.post('/api/appointments/seen');
  assert.equal((await owner.get('/api/appointments/badge')).body.count, 0);
  assert.equal((await owner.get('/api/appointments')).body.upcoming.find((x) => x.id === apA.id).arrived, true);
  await owner.post(`/api/appointments/${apA.id}/cancel`); await tick();
  assert.equal((await m2.post(`/api/appointments/${apA.id}/arrived`)).status, 409); // bekor qilingan yozuvga emas

  // bekor qilish
  const ap2 = (await owner.post('/api/appointments', { ...body, master_id: id1, starts_at: `${day}T21:00` })).body.appointment; await tick(); sent.length = 0;
  assert.equal((await owner.post(`/api/appointments/${ap2.id}/cancel`)).status, 200);
  await tick(); assert.equal(sent.length, 1); assert.equal(JSON.parse(decrypt(sent[0].opts.body, ua, auth)).title, 'Запись отменена');
  assert.equal((await m1.get('/api/appointments')).body.past.find((x) => x.id === ap2.id).status, 'cancelled');

  // chiqqan usta push olmaydi (sessiya yopiq → obuna o'chadi)
  const ap3 = (await owner.post('/api/appointments', { ...body, master_id: id1, starts_at: `${day}T22:00` })).body.appointment; await tick(); sent.length = 0;
  await m1.post('/api/logout');
  await owner.post('/api/appointments', { ...body, master_id: id1, starts_at: `${day}T23:00` }); await tick();
  assert.equal(sent.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM push_subs WHERE user_id=?').get(id1).c, 0);

  // yozuvi bor ustani o'chirish — yashiriladi (FK buzilmaydi)
  const r = await owner.post(`/api/users/${id1}/delete`); assert.equal(r.status, 200); assert.equal(r.body.removed, false);
  assert.ok(ap3.id);
});
