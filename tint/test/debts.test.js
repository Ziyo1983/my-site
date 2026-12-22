'use strict';
// Qarzlar: ish to'liq daromad bilan hisoblanadi, qolgani qarz; to'lov qabul qilish, kechirish, storno/o'chirish.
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
const job = (who, extra) => call(who, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 1000000, car: 'BYD', client_phone: '+998901112233', client_name: 'Aziz', ...extra });
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 1 })).json.film.id;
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

test('qisman to\'lov: daromad to\'liq, qolgani qarz; to\'liq to\'langan ishda qarz yo\'q', async () => {
  assert.equal((await job(m1, { paid_amount: 1500000 })).status, 400); // daromaddan ko'p
  assert.equal((await job(m1, { paid_amount: -5 })).status, 400);
  assert.equal((await job(m1, { paid_amount: 1000000 })).status, 200); // to'liq — qarz yo'q
  assert.equal((await call(owner, 'GET', '/api/debts')).json.items.length, 0);
  const r = await job(m1, { paid_amount: 400000 }); assert.equal(r.status, 200);
  assert.equal(r.json.job.revenue, 1000000);
  const d = (await call(owner, 'GET', '/api/debts')).json; assert.equal(d.items.length, 1);
  assert.equal(d.items[0].amount, 600000); assert.equal(d.items[0].left, 600000); assert.equal(d.items[0].client_name, 'Aziz'); assert.equal(d.total_left, 600000);
  assert.equal((await call(owner, 'GET', '/api/summary')).json.debts_left, 600000);
  assert.equal((await call(owner, 'GET', '/api/summary')).json.totals.revenue, 2000000); // daromad to'liq hisoblangan
});

test('ko\'rinish: usta faqat o\'zinikini, sherik mijoz ma\'lumotisiz', async () => {
  assert.equal((await call(m1, 'GET', '/api/debts')).json.items.length, 1);
  assert.equal((await call(m2, 'GET', '/api/debts')).json.items.length, 0);
  const p = (await call(partner, 'GET', '/api/debts')).json; assert.equal(p.items.length, 1); assert.equal(p.items[0].client_phone, ''); assert.equal(p.items[0].client_name, '');
  const id = p.items[0].id;
  assert.equal((await call(partner, 'POST', `/api/debts/${id}/pay`, { amount: 1000 })).status, 403);
  assert.equal((await call(m2, 'POST', `/api/debts/${id}/pay`, { amount: 1000 })).status, 404); // boshqa ustaning qarzi
  assert.equal((await call(m1, 'POST', `/api/debts/${id}/writeoff`)).status, 403);
});

test('to\'lov qabul qilish: bo\'lib-bo\'lib, qoldiqdan oshmaydi; kechirish; storno qarzni yashiradi; o\'chirish tozalaydi', async () => {
  const id = (await call(owner, 'GET', '/api/debts')).json.items[0].id;
  assert.equal((await call(m1, 'POST', `/api/debts/${id}/pay`, { amount: 700000 })).status, 400);
  assert.equal((await call(m1, 'POST', `/api/debts/${id}/pay`, { amount: 0 })).status, 400);
  assert.equal((await call(m1, 'POST', `/api/debts/${id}/pay`, { amount: 100000, pay_method: 'x' })).status, 400);
  const r = await call(m1, 'POST', `/api/debts/${id}/pay`, { amount: 250000, pay_method: 'card' }); assert.equal(r.status, 200);
  assert.equal(r.json.debt.left, 350000); assert.equal(r.json.total_left, 350000); assert.equal(r.json.debt.payments.length, 1);
  assert.equal((await call(owner, 'POST', `/api/debts/${id}/pay`, { amount: 100000 })).json.debt.left, 250000);
  // kechirish
  const w = await call(owner, 'POST', `/api/debts/${id}/writeoff`); assert.equal(w.status, 200); assert.equal(w.json.debt.left, 0); assert.equal(w.json.total_left, 0);
  assert.equal((await call(owner, 'POST', `/api/debts/${id}/writeoff`)).status, 409);
  // yangi qarz, storno -> ro'yxatdan chiqadi
  const j2 = (await job(m1, { paid_amount: 0 })).json.job;
  assert.equal((await call(owner, 'GET', '/api/debts')).json.total_left, 1000000);
  assert.equal((await call(owner, 'POST', `/api/jobs/${j2.id}/reverse`, { reason: 'xato' })).status, 200);
  assert.equal((await call(owner, 'GET', '/api/debts')).json.total_left, 0);
  // o'chirish: qarz va to'lovlar ham o'chadi
  const j3 = (await job(m1, { paid_amount: 100000 })).json.job;
  const d3 = (await call(owner, 'GET', '/api/debts')).json.items.find((x) => x.job_id === j3.id);
  await call(owner, 'POST', `/api/debts/${d3.id}/pay`, { amount: 1000 });
  assert.equal((await call(owner, 'POST', `/api/jobs/${j3.id}/delete`, { reason: 'test xato' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM debts WHERE job_id=?').get(j3.id).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM debt_payments WHERE debt_id=?').get(d3.id).c, 0);
});
