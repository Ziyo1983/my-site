'use strict';
// Mijozlar: telefon bo'yicha jamlanadi, tarix, eslatish ro'yxati, huquqlar, kunlik xabar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const REM = require('../lib/reminders');
const PUSH = require('../lib/push');
const { migrate } = require('../lib/db');
const { DatabaseSync } = require('node:sqlite');

let base, srv, db, filmId, tintId, m1Id;
const mkc = () => ({ cookie: '' });
const owner = mkc(), m1 = mkc(), partner = mkc();
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
const addDays = REM.addDays;
const job = (who, extra) => call(who, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, ...extra });

test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2 })).json.film.id;
  m1Id = (await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' })).json.user.id;
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' }); await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());

test('telefon: 9 raqam → +998, boshqa formatlar tozalanadi, noto\'g\'ri rad etiladi', async () => {
  const r1 = await job(m1, { client_phone: '90 123-45-67', client_name: 'Aziz' }); assert.equal(r1.status, 200);
  assert.equal(r1.json.job.client_phone, '+998901234567'); assert.equal(r1.json.job.client_name, 'Aziz');
  const r2 = await job(m1, { client_phone: '+998 (90) 123 45 67' }); assert.equal(r2.json.job.client_phone, '+998901234567');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM clients').get().c, 1); // bitta mijoz
  assert.equal((await job(m1, { client_phone: '12345' })).json.error, 'invalid_field');
  assert.equal((await job(m1, { client_phone: 'abc' })).status, 200); // raqam yo'q — telefonsiz
  assert.equal((await job(m1, {})).json.job.client_phone, '');
});

test('mijozlar ro\'yxati: tashriflar soni, oxirgi tashrif; bekor qilingan ish hisobga olinmaydi; faqat egasi', async () => {
  assert.equal((await call(m1, 'GET', '/api/clients')).status, 403);
  assert.equal((await call(partner, 'GET', '/api/clients')).status, 403);
  const list = (await call(owner, 'GET', '/api/clients')).json;
  assert.equal(list.clients.length, 1); assert.equal(list.clients[0].visits, 2); assert.equal(list.clients[0].name, 'Aziz');
  const extra = (await job(owner, { master_id: m1Id, client_phone: '+998901234567' })).json.job;
  assert.equal((await call(owner, 'GET', '/api/clients')).json.clients[0].visits, 3);
  await call(owner, 'POST', `/api/jobs/${extra.id}/reverse`, { reason: 'xato' });
  assert.equal((await call(owner, 'GET', '/api/clients')).json.clients[0].visits, 2);
  const card = (await call(owner, 'GET', `/api/clients/${list.clients[0].id}`)).json;
  assert.equal(card.jobs.length, 3); // tarixda bekor qilingan ish ham ko'rinadi (reversed belgisi bilan)
  assert.ok(card.jobs.some((j) => j.reversed));
  assert.equal((await call(owner, 'GET', '/api/clients?q=123-45')).json.clients.length, 1);
  assert.equal((await call(owner, 'GET', '/api/clients?q=aziz')).json.clients.length, 1);
  assert.equal((await call(owner, 'GET', '/api/clients?q=zzz')).json.clients.length, 0);
});

test('sherik ishda telefon va ismni ko\'rmaydi; usta o\'z ishida ko\'radi', async () => {
  const p = (await call(partner, 'GET', '/api/jobs?from=2020-01-01&to=2030-01-01')).json.jobs; assert.ok(p.length);
  assert.ok(p.every((j) => j.client_phone === '' && j.client_name === ''));
  assert.ok((await call(m1, 'GET', '/api/jobs?from=2020-01-01&to=2030-01-01')).json.jobs.some((j) => j.client_phone === '+998901234567'));
});

test('tahrirlash: ism, izoh, telefon; band telefon 409; eslatildi belgisi; jurnal', async () => {
  const id = (await call(owner, 'GET', '/api/clients')).json.clients[0].id;
  const r = await call(owner, 'PATCH', `/api/clients/${id}`, { name: 'Aziz A.', note: 'doim kechikadi' }); assert.equal(r.json.client.name, 'Aziz A.');
  await job(m1, { client_phone: '931112233' });
  const other = db.prepare("SELECT id FROM clients WHERE phone='+998931112233'").get().id;
  assert.equal((await call(owner, 'PATCH', `/api/clients/${other}`, { phone: '90 123 45 67' })).json.error, 'phone_exists');
  assert.equal((await call(owner, 'PATCH', `/api/clients/${other}`, { phone: '' })).status, 400);
  assert.equal((await call(owner, 'PATCH', `/api/clients/${other}`, { phone: '939998877' })).json.client.phone, '+998939998877');
  assert.equal((await call(m1, 'PATCH', `/api/clients/${id}`, { name: 'x' })).status, 403);
  assert.equal((await call(owner, 'POST', '/api/clients/99999/reminded')).status, 404);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action='client_update'").get());
});

test('eslatish ro\'yxati: o\'chiq (0) bo\'lsa bo\'sh; N kundan keyin paydo bo\'ladi; "tayyor" dan keyin yo\'qoladi; yangi tashrifdan keyin yana', async () => {
  const t0 = (await call(owner, 'GET', '/api/meta')).json.today;
  const old = (await job(owner, { master_id: m1Id, client_phone: '905550000', work_date: addDays(t0, -100) })).json.job;
  assert.equal(old.client_phone, '+998905550000');
  assert.equal((await call(owner, 'GET', '/api/clients?due=1')).json.clients.length, 0); // o'chiq
  assert.equal((await call(owner, 'PUT', '/api/settings', { reminder_days: 90, reminder_text: 'Salom, vaqt bo\'ldi' })).json.reminder_days, 90);
  assert.equal((await call(owner, 'PUT', '/api/settings', { reminder_days: -1 })).status, 400);
  let due = (await call(owner, 'GET', '/api/clients?due=1')).json; assert.equal(due.clients.length, 1); assert.equal(due.due_count, 1); assert.equal(due.clients[0].phone, '+998905550000'); assert.equal(due.clients[0].due, true);
  assert.equal((await call(owner, 'GET', '/api/clients')).json.clients.find((c) => c.phone === '+998905550000').due, true);
  const card = (await call(owner, 'GET', `/api/clients/${due.clients[0].id}`)).json; assert.equal(card.reminder_text, 'Salom, vaqt bo\'ldi');
  assert.equal((await call(owner, 'POST', `/api/clients/${due.clients[0].id}/reminded`)).status, 200);
  due = (await call(owner, 'GET', '/api/clients?due=1')).json; assert.equal(due.clients.length, 0);
  await job(owner, { master_id: m1Id, client_phone: '905550000', work_date: addDays(t0, -95) }); // eslatilgandan keyingi emas — baribir "tayyor" sanasi kechroq
  assert.equal((await call(owner, 'GET', '/api/clients?due=1')).json.clients.length, 0);
  db.prepare("UPDATE clients SET reminded_at=? WHERE phone='+998905550000'").run(new Date(Date.now() - 200 * 864e5).toISOString()); // eskirgan eslatma
  assert.equal((await call(owner, 'GET', '/api/clients?due=1')).json.clients.length, 1);
  assert.equal((await call(owner, 'GET', '/api/clients?q=905550')).json.clients.length, 1);
});

test('kunlik xabar: mahalliy 10:00 dan keyin kuniga bir marta, egasiga push; kerak bo\'lmasa jim', async () => {
  const sent = []; PUSH.setFetch?.(async (u) => { sent.push(u); return { status: 201, ok: true, text: async () => '' }; });
  const crypto = require('node:crypto'); const e = crypto.createECDH('prime256v1'); e.generateKeys();
  const ownerId = db.prepare("SELECT id FROM users WHERE role='owner'").get().id;
  await call(owner, 'POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });
  assert.ok(db.prepare('SELECT COUNT(*) c FROM push_subs WHERE user_id=?').get(ownerId).c >= 1);
  const t0 = (await call(owner, 'GET', '/api/meta')).json.today; const at = (d, h) => new Date(`${d}T${h}:00:00Z`); // Asia/Tashkent = UTC+5
  assert.equal(await REM.tick(db, { now: at(t0, '03') }), 0); // 08:00 — erta
  const n = await REM.tick(db, { now: at(t0, '06') }); // 11:00
  assert.ok(n >= 1); await new Promise((r) => setTimeout(r, 100)); assert.ok(sent.length >= 1, 'egasiga push ketdi');
  assert.equal(await REM.tick(db, { now: at(t0, '09') }), 0); // shu kuni yana emas
  await call(owner, 'PUT', '/api/settings', { reminder_days: 0 });
  assert.equal(await REM.tick(db, { now: at(REM.addDays(t0, 1), '06') }), 0); // o'chiq
  PUSH.setFetch?.(null);
});

test('yozuvlar (appointments): telefon saqlanadi va "keldi" dan keyin ishga ko\'chadi', async () => {
  const t0 = (await call(owner, 'GET', '/api/meta')).json.today;
  const r = await call(owner, 'POST', '/api/appointments', { master_id: m1Id, starts_at: `${t0}T19:00`, car: 'Toyota', service: 'Tonirovka', phone: '90 777 66 55' });
  assert.equal(r.status, 200); assert.equal(r.json.appointment.phone, '+998907776655');
  assert.equal((await call(owner, 'POST', '/api/appointments', { master_id: m1Id, starts_at: `${t0}T19:00`, car: 'Toyota', service: 'x', phone: '12' })).status, 400);
  const arr = await call(m1, 'POST', `/api/appointments/${r.json.appointment.id}/arrived`); assert.equal(arr.json.appointment.phone, '+998907776655');
});

test('migratsiya v13 → v14: ma\'lumotlar saqlanadi, ustunlar qo\'shiladi', () => {
  const d = new DatabaseSync(':memory:'); migrate(d, 13);
  d.exec("INSERT INTO users(id,username,full_name,pass_hash,role,created_at) VALUES(1,'o','O','x','owner','2026-01-01')");
  d.exec("INSERT INTO appointments(master_id,starts_at,car,service,created_by,created_at) VALUES(1,'2026-01-01T10:00','K','S',1,'2026-01-01')");
  migrate(d);
  assert.equal(d.prepare('PRAGMA user_version').get().user_version, 14);
  assert.equal(d.prepare('SELECT phone FROM appointments').get().phone, '');
  assert.ok(d.prepare("SELECT 1 FROM pragma_table_info('jobs') WHERE name='client_id'").get());
  assert.equal(d.prepare('PRAGMA foreign_key_check').all().length, 0);
});
