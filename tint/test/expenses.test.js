'use strict';
// Studiya xarajatlari: huquqlar, tekshiruv, takrorlanuvchi xarajat, hisobotda sof foyda.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db, filmId, tintId, today;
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
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  const meta = (await call(owner, 'GET', '/api/meta')).json; tintId = meta.tint_types[0].id; today = meta.today;
});
test.after(() => srv.close());

test('xarajat: faqat egasi yozadi, tekshiruv, ro\'yxat jami va toifa bo\'yicha', async () => {
  assert.equal((await call(m1, 'POST', '/api/expenses', { category: 'rent', amount: 1000 })).status, 403);
  assert.equal((await call(partner, 'POST', '/api/expenses', { category: 'rent', amount: 1000 })).status, 403);
  assert.equal((await call(m1, 'GET', '/api/expenses')).status, 403);
  for (const bad of [{ category: 'x', amount: 5 }, { category: 'rent', amount: 0 }, { category: 'rent', amount: 'a' }, { category: 'rent', amount: 5, spent_on: '2999-01-01' }, { category: 'rent', amount: 5, pay_method: 'bitcoin' }]) {
    assert.equal((await call(owner, 'POST', '/api/expenses', bad)).status, 400, JSON.stringify(bad));
  }
  const a = await call(owner, 'POST', '/api/expenses', { category: 'rent', amount: 3000000, note: ' Dekabr ' });
  assert.equal(a.status, 200); assert.equal(a.json.expense.note, 'Dekabr'); assert.equal(a.json.expense.spent_on, today);
  await call(owner, 'POST', '/api/expenses', { category: 'ads', amount: 500000, pay_method: 'card' });
  const l = (await call(partner, 'GET', '/api/expenses')).json; // sherik ko'radi
  assert.equal(l.total, 3500000); assert.deepEqual(l.by_cat.map((x) => x.category), ['rent', 'ads']);
  const del = await call(owner, 'POST', `/api/expenses/${a.json.expense.id}/delete`);
  assert.equal(del.status, 200); assert.equal((await call(owner, 'GET', '/api/expenses')).json.total, 500000);
  assert.equal((await call(owner, 'POST', `/api/expenses/${a.json.expense.id}/delete`)).status, 404);
});

test('takrorlanuvchi xarajat: har oyda bir marta o\'zi qo\'shiladi, to\'xtatish mumkin', async () => {
  const r = await call(owner, 'POST', '/api/expenses', { category: 'utilities', amount: 200000, spent_on: today, repeat: true });
  assert.equal(r.status, 200); assert.equal(r.json.expense.recurring, true);
  const tp = db.prepare('SELECT * FROM expense_templates').get(); assert.equal(tp.last_made, today.slice(0, 7));
  assert.equal((await call(owner, 'GET', '/api/expenses')).json.items.filter((x) => x.category === 'utilities').length, 1); // shu oyga qayta qo'shilmaydi
  // 3 oy orqada qolgan shablon: o'tgan oylar to'ldiriladi (bugungi kundan oshmaganlari)
  const [y, mo] = today.split('-').map(Number); const back = new Date(Date.UTC(y, mo - 1 - 3, 1)).toISOString().slice(0, 7);
  db.prepare('UPDATE expense_templates SET last_made=?, day=1 WHERE id=?').run(back, tp.id);
  const l = await call(owner, 'GET', `/api/expenses?from=${back}-01&to=${today}`);
  const u = l.json.items.filter((x) => x.category === 'utilities');
  assert.equal(u.length, 4); // 1 (qo'lda) + 3 oy
  assert.equal(db.prepare('SELECT last_made FROM expense_templates').get().last_made, today.slice(0, 7));
  await call(owner, 'GET', '/api/expenses'); // qayta ochilsa — takror qo'shilmaydi
  assert.equal(db.prepare("SELECT COUNT(*) c FROM expenses WHERE category='utilities'").get().c, 4);
  assert.equal((await call(owner, 'POST', `/api/expense-templates/${tp.id}/stop`)).status, 200);
  assert.equal((await call(owner, 'GET', '/api/expenses')).json.templates.length, 0);
  assert.equal((await call(m1, 'POST', `/api/expense-templates/${tp.id}/stop`)).status, 403);
});

test('hisobot: sof foyda xarajatlardan keyin (egasi va sherik ko\'radi, usta ko\'rmaydi)', async () => {
  db.exec('DELETE FROM expenses'); db.exec('DELETE FROM expense_templates');
  const j = await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 1000000, car: 'Test' });
  assert.equal(j.status, 200);
  await call(owner, 'POST', '/api/expenses', { category: 'rent', amount: 100000 });
  const s = (await call(owner, 'GET', `/api/summary?from=${today}&to=${today}`)).json;
  assert.equal(s.studio_exp, 100000);
  const t = db.prepare('SELECT SUM(net_profit) np, SUM(master_share) ms FROM jobs').get();
  assert.equal(s.after_exp, t.np - t.ms - 100000);
  assert.equal((await call(partner, 'GET', `/api/summary?from=${today}&to=${today}`)).json.studio_exp, 100000);
  const ms = (await call(m1, 'GET', `/api/summary?from=${today}&to=${today}`)).json;
  assert.equal(ms.studio_exp, undefined); assert.equal(ms.after_exp, undefined);
});
