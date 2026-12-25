'use strict';
// Kun yakuni matni va "plyonka tugayapti" ogohlantirishi (Telegram navbatiga yoziladi; tarmoqqa chiqmaydi).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { setSetting } = require('../lib/db');
const TG = require('../lib/telegram');

let base, srv, db, filmId, tintId, masterId;
const owner = { cookie: '' }, m1 = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
const outbox = () => db.prepare("SELECT kind, payload FROM telegram_outbox ORDER BY id").all().map((r) => ({ kind: r.kind, ...JSON.parse(r.payload) }));
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await call(owner, 'POST', '/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 1, low_stock_m: 10 })).json.film.id;
  masterId = (await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' })).json.user.id;
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
  setSetting(db, 'tg_token', '123456:' + 'A'.repeat(35)); setSetting(db, 'tg_chat', '-1001234567890');
});
test.after(() => srv.close());

test('kun yakuni: bo\'sh kunda matn yo\'q; ishlardan keyin raqamlar, talonsiz ishlar va tugayotgan plyonka', async () => {
  const date = db.prepare("SELECT date('now') d").get().d;
  assert.equal(TG.digestText(db, date), '');
  const mk = () => call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 200000 }).then((r) => r.json.job);
  const a = await mk(); await mk();
  await call(m1, 'POST', `/api/jobs/${a.id}/sent`, { kind: 'warranty' });
  const wd = db.prepare('SELECT work_date d FROM jobs WHERE id=?').get(a.id).d;
  const txt = TG.digestText(db, wd);
  assert.match(txt, /Итоги дня/); assert.match(txt, /Работ: 2/); assert.match(txt, /400 000/);
  assert.match(txt, /Без гарантийного талона: 1/); assert.match(txt, /Usta Bir: 1/);
  assert.doesNotMatch(txt, /Плёнка на исходе/); // 28 м > порога 10
});

test('plyonka chegaradan pastga tushsa — bir marta xabar; qayta to\'lsa — yana kuzatiladi', async () => {
  assert.equal(TG.lowAlert(db), false); const n0 = outbox().length;
  await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 4 });
  assert.equal(TG.lowAlert(db), true);
  const msg = outbox().slice(n0).find((x) => x.kind === 'text'); assert.match(msg.text, /Плёнка на исходе/); assert.match(msg.text, /Carbon — осталось 4 м/);
  assert.equal(TG.lowAlert(db), false); assert.equal(outbox().length, n0 + 1); // takror yuborilmaydi
  await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 30 });
  assert.equal(TG.lowAlert(db), false);
  await call(owner, 'POST', `/api/films/${filmId}/adjust`, { actual_m: 3 });
  assert.equal(TG.lowAlert(db), true); // yana pastga tushdi — yana xabar
  assert.match(TG.digestText(db, db.prepare("SELECT work_date d FROM jobs LIMIT 1").get().d), /Плёнка на исходе:\n• Carbon/);
});

test('Telegram ulanmagan bo\'lsa — ogohlantirish yo\'q', async () => {
  setSetting(db, 'tg_token', ''); setSetting(db, 'tg_low_notified', '[]');
  const n = outbox().length; assert.equal(TG.lowAlert(db), false); assert.equal(outbox().length, n);
});
