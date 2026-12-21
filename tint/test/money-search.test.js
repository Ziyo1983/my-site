'use strict';
// Qidiruv (mijoz bo'yicha, barcha sanalar), to'lov usuli, ustalarga to'lovlar.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, tintId, m1Id, m2Id;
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
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());

test('qidiruv: mijoz ismi, nik va telefon bo\'yicha, eski sanalar ham topiladi; sherik mijoz bo\'yicha qidira olmaydi', async () => {
  const a = (await job(m1, { car: 'BYD Yuan', client_phone: '90 123 45 67', client_name: 'Karim Aka', client_tg: 'karim_aka' })).json.job;
  await job(m2, { car: 'Kia K5', client_phone: '93 765 43 21', client_name: 'Dilshod' });
  db.prepare('UPDATE clients SET name=name').run(); // (o'zgarish yo'q — faqat jadval tegishi)
  const ids = async (who, q) => (await call(who, 'GET', `/api/jobs?from=2020-01-01&to=2020-01-02&q=${encodeURIComponent(q)}`)).json.jobs.map((j) => j.id); // sana oralig'i qidiruvda e'tiborga olinmaydi
  assert.deepEqual(await ids(owner, 'karim'), [a.id]); // ism
  assert.deepEqual(await ids(owner, 'karim_aka'), [a.id]); // nik
  assert.deepEqual(await ids(owner, '123 45'), [a.id]); // telefon bo'lagi (raqamlar bo'yicha)
  assert.deepEqual(await ids(owner, '1234567'), [a.id]);
  assert.deepEqual(await ids(m1, 'dilshod'), []); // usta faqat o'z ishlari ichidan
  assert.deepEqual(await ids(partner, 'karim'), []); // sherik mijoz bo'yicha topa olmaydi
  assert.deepEqual(await ids(partner, 'byd'), [a.id]); // avto bo'yicha — topadi
});

test('to\'lov usuli: standart naqd, noto\'g\'ri rad etiladi, bekor yozuvda saqlanadi, summaryda usullar bo\'yicha', async () => {
  assert.equal((await job(m1, { pay_method: 'cash' })).json.job.pay_method, 'cash');
  assert.equal((await job(m1, { pay_method: 'bitcoin' })).status, 400);
  const c = (await job(m1, { pay_method: 'card', revenue: 250000 })).json.job; assert.equal(c.pay_method, 'card');
  await job(m1, { pay_method: 'transfer', revenue: 50000 });
  const meta = (await call(owner, 'GET', '/api/meta')).json; const q = `from=${meta.today}&to=${meta.today}`;
  const by = (await call(owner, 'GET', `/api/summary?${q}`)).json.by_pay; const get = (k) => by.find((x) => x.method === k)?.revenue || 0;
  assert.equal(get('card'), 250000); assert.equal(get('transfer'), 50000);
  const rev = (await call(owner, 'POST', `/api/jobs/${c.id}/reverse`, { reason: 'xato kiritilgan' })).json.job; assert.equal(rev.pay_method, 'card');
  const by2 = (await call(owner, 'GET', `/api/summary?${q}`)).json.by_pay; assert.equal(by2.find((x) => x.method === 'card'), undefined); // 250000 − 250000 = 0 — ko'rsatilmaydi
});

test('ustalarga to\'lovlar: ishlab topgani − berilgani; faqat egasi yozadi; usta faqat o\'zinikini ko\'radi; sherik — yo\'q', async () => {
  const earnedM2 = (await call(m2, 'GET', '/api/payouts')).json; assert.ok(earnedM2.earned > 0); assert.equal(earnedM2.paid, 0); assert.equal(earnedM2.balance, earnedM2.earned);
  assert.equal((await call(partner, 'GET', '/api/payouts')).status, 403);
  assert.equal((await call(m2, 'POST', '/api/payouts', { master_id: m2Id, amount: 1000 })).status, 403);
  assert.equal((await call(owner, 'POST', '/api/payouts', { master_id: m2Id, amount: 0 })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/payouts', { master_id: m2Id, amount: 1000, paid_on: '2999-01-01' })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/payouts', { master_id: 99999, amount: 1000 })).status, 400);
  const r = await call(owner, 'POST', '/api/payouts', { master_id: m2Id, amount: 10000, note: 'avans' });
  assert.equal(r.status, 200); assert.equal(r.json.balance, earnedM2.earned - 10000);
  const mine = (await call(m2, 'GET', '/api/payouts')).json; assert.equal(mine.paid, 10000); assert.equal(mine.items.length, 1); assert.equal(mine.items[0].note, 'avans');
  assert.equal((await call(m1, 'GET', '/api/payouts')).json.items.length, 0); // boshqa ustaning to'lovi ko'rinmaydi
  const all = (await call(owner, 'GET', '/api/payouts')).json; assert.equal(all.masters.find((x) => x.id === m2Id).paid, 10000);
  assert.equal((await call(m2, 'POST', `/api/payouts/${r.json.payout.id}/delete`)).status, 403);
  assert.equal((await call(owner, 'POST', `/api/payouts/${r.json.payout.id}/delete`)).json.balance, earnedM2.earned);
  // to'lovi bor ustani o'chirib bo'lmaydi (yashiriladi), jadval buzilmaydi
  await call(owner, 'POST', '/api/payouts', { master_id: m1Id, amount: 500 });
  assert.equal((await call(owner, 'POST', `/api/users/${m1Id}/delete`)).json.removed, false);
});
