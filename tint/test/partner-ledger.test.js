'use strict';
// Sherik hisobi: har bir ishda % o'sha paytdagi holicha qotiriladi (keyin % o'zgarsa — eski ishlar o'zgarmaydi), faqat egasi yozadi va o'chiradi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, tintId;
const owner = { cookie: '' }, m1 = { cookie: '' }, partner = { cookie: '' };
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
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Kozim', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());
const mkJob = (revenue) => call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue }).then((r) => r.json.job);

test('sherik % o\'sha paytda qotiriladi: keyin % o\'zgarsa — eski ish o\'zgarmaydi, yangisi yangi % bilan', async () => {
  assert.equal((await call(owner, 'PUT', '/api/settings', { partner_pct: 50 })).status, 200);
  const j1 = await mkJob(1000000);
  const before = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(before.partner_name, 'Kozim'); const debt1 = before.debt;
  assert.equal((await call(owner, 'PUT', '/api/settings', { partner_pct: 20 })).status, 200);
  const after = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(after.debt, debt1); // j1 o'zgarmadi
  const j2 = await mkJob(1000000);
  const after2 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.ok(after2.debt > debt1); // j2 kichikroq %, lekin baribir qo'shildi
  // j1 ni bekor qilsak — uning qo'shgani to'liq qaytarilishi kerak (o'sha paytdagi % bilan, yangisi bilan emas)
  await call(owner, 'POST', `/api/jobs/${j1.id}/reverse`, { reason: 'test bekor' });
  const after3 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(after3.debt, after2.debt - debt1);
});

test('faqat egasi ko\'radi va yozadi; sherik va usta kira olmaydi', async () => {
  assert.equal((await call(m1, 'GET', '/api/partner-payouts')).status, 403);
  assert.equal((await call(partner, 'GET', '/api/partner-payouts')).status, 403);
  assert.equal((await call(partner, 'POST', '/api/partner-payouts', { amount: 1000 })).status, 403);
});

test('sdachani yozish/o\'chirish: qarz kun bo\'yicha to\'g\'ri kamayadi/qaytadi', async () => {
  const d0 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  const r = await call(owner, 'POST', '/api/partner-payouts', { amount: 100000, note: 'namuna' });
  assert.equal(r.status, 200); assert.equal(r.json.debt, d0.debt - 100000);
  const d1 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(d1.debt, d0.debt - 100000); assert.equal(d1.items[0].amount, 100000); assert.equal(d1.items[0].note, 'namuna');
  const today = d1.days.find((x) => x.received === 100000);
  assert.ok(today); assert.equal(today.debt, today.owed - 100000);
  await call(owner, 'POST', `/api/partner-payouts/${d1.items[0].id}/delete`);
  const d2 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(d2.debt, d0.debt);
});

test('notoʻgʻri summa yoki sana rad etiladi', async () => {
  assert.equal((await call(owner, 'POST', '/api/partner-payouts', { amount: 0 })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/partner-payouts', { amount: 1000, paid_on: '2999-01-01' })).status, 400);
});

test('"qancha oldim" (receive): eng eski ochiq kundan boshlab yopadi, ortig\'i yo\'qoladi, qarz yo\'q bo\'lsa xato', async () => {
  const d0 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  const j = await mkJob(1000000);
  const d1 = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.ok(d1.debt > d0.debt);
  // 1) qisman: faqat yangi ish qo'shgan summaning bir qismi
  const r1 = await call(owner, 'POST', '/api/partner-payouts/receive', { amount: 1000, note: 'qism' });
  assert.equal(r1.status, 200); assert.equal(r1.json.debt, d1.debt - 1000);
  // 2) qolganini + ortig'ini birga: faqat qarz miqdoricha hisobga olinadi, ortig'i yo'qoladi
  const r2 = await call(owner, 'POST', '/api/partner-payouts/receive', { amount: r1.json.debt + 999999 });
  assert.equal(r2.status, 200); assert.equal(r2.json.debt, 0);
  // 3) qarz yo'q bo'lsa — xato
  const r3 = await call(owner, 'POST', '/api/partner-payouts/receive', { amount: 100 });
  assert.equal(r3.status, 409);
  await call(owner, 'POST', `/api/jobs/${j.id}/reverse`, { reason: 'tozalash' });
});

test('egasining /api/meta sida sherik qarzi ko\'rinadi (lentada ogohlantirish uchun)', async () => {
  const m = (await call(owner, 'GET', '/api/meta')).json;
  const pp = (await call(owner, 'GET', '/api/partner-payouts')).json;
  assert.equal(m.partner_name, 'Kozim'); assert.equal(m.partner_debt, pp.debt);
  const mm = (await call(m1, 'GET', '/api/meta')).json;
  assert.equal(mm.partner_debt, undefined); // usta/sherikda bu maydon chiqmaydi
});
