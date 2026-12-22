'use strict';
// Mashinalar katalogi: huquqlar, tekshiruv, qo'shish/yangilash/o'chirish, ish bilan birga oynalar.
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
  const pid = (await call(owner, 'POST', '/api/users', { username: 'sherik1', full_name: 'Sherik', password: 'sherik-pass-1' })).json.user.id;
  db.prepare("UPDATE users SET role='partner' WHERE id=?").run(pid);
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
  await call(partner, 'POST', '/api/login', { username: 'sherik1', password: 'sherik-pass-1' });
  tintId = (await call(owner, 'GET', '/api/meta')).json.tint_types[0].id;
});
test.after(() => srv.close());

test('katalog: qo\'shish, takror nom rad etiladi, o\'lcham tekshiruvi', async () => {
  const r = await call(m1, 'POST', '/api/cars', { name: '  BYD  Yuan Up ', sizes: { rear_window: { w_cm: '120,5', h_cm: 45 } } });
  assert.equal(r.status, 200); assert.equal(r.json.car.name, 'BYD Yuan Up'); assert.deepEqual(r.json.car.sizes.rear_window, { w_cm: 120.5, h_cm: 45 });
  const dup = await call(owner, 'POST', '/api/cars', { name: 'byd yuan up' });
  assert.equal(dup.status, 409); assert.equal(dup.json.id, r.json.car.id);
  assert.equal((await call(owner, 'POST', '/api/cars', { name: 'X' })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/cars', { name: 'Kia K5', sizes: { wheel: { w_cm: 1, h_cm: 1 } } })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/cars', { name: 'Kia K5', sizes: { windshield: { w_cm: 0, h_cm: 50 } } })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/cars', { name: 'Kia K5', sizes: { windshield: { w_cm: 501, h_cm: 50 } } })).status, 400);
});

test('katalog huquqlari: sherik kira olmaydi; usta nomni o\'zgartira/o\'lchamni o\'chira olmaydi, egasi — oladi', async () => {
  assert.equal((await call(partner, 'GET', '/api/cars')).status, 403);
  assert.equal((await call(partner, 'POST', '/api/cars', { name: 'Chevrolet Onix' })).status, 403);
  const id = (await call(m1, 'GET', '/api/cars')).json.cars[0].id;
  assert.equal((await call(m1, 'PATCH', `/api/cars/${id}`, { name: 'Boshqa' })).status, 403);
  assert.equal((await call(m1, 'PATCH', `/api/cars/${id}`, { sizes: { rear_window: null } })).status, 403);
  assert.equal((await call(m1, 'POST', `/api/cars/${id}/delete`)).status, 403);
  // usta o'lcham qo'sha oladi (mavjudlari saqlanadi)
  const up = await call(m1, 'PATCH', `/api/cars/${id}`, { sizes: { windshield: { w_cm: 130, h_cm: 90 } } });
  assert.deepEqual(Object.keys(up.json.car.sizes).sort(), ['rear_window', 'windshield']);
  const own = await call(owner, 'PATCH', `/api/cars/${id}`, { name: 'BYD Yuan UP', sizes: { rear_window: null } });
  assert.equal(own.status, 200); assert.deepEqual(Object.keys(own.json.car.sizes), ['windshield']); assert.equal(own.json.car.name, 'BYD Yuan UP');
  assert.equal((await call(owner, 'PATCH', `/api/cars/${id}`, { name: 'bYD yuan up' })).status, 200); // o'z nomi — to'qnashuv emas
});

test('katalogdagi oynalar ish bilan birga saqlanadi; katalogni o\'chirish eski ishga ta\'sir qilmaydi', async () => {
  const id = (await call(owner, 'GET', '/api/cars')).json.cars[0].id;
  const car = (await call(owner, 'GET', '/api/cars')).json.cars[0];
  const j = await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, car: car.name, windows: [{ key: 'windshield', w_cm: 130, h_cm: 90 }] });
  assert.equal(j.status, 200); assert.equal(j.json.job.car, car.name); assert.deepEqual(j.json.job.windows, [{ key: 'windshield', w_cm: 130, h_cm: 90, vlt: null }]);
  assert.equal((await call(owner, 'POST', `/api/cars/${id}/delete`)).status, 200);
  assert.equal((await call(owner, 'GET', '/api/cars')).json.cars.length, 0);
  const again = await call(owner, 'GET', `/api/jobs?from=2020-01-01&to=${(await call(owner, 'GET', '/api/meta')).json.today}`);
  assert.equal(again.json.jobs[0].car, car.name);
});

test('yugurma satr matni: faqat egasi yozadi, hamma meta orqali ko\'radi', async () => {
  assert.equal((await call(owner, 'GET', '/api/meta')).json.ticker, '');
  assert.equal((await call(m1, 'PUT', '/api/settings', { ticker_text: 'x' })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { ticker_text: ' Birinchi \n\n Ikkinchi ' })).status, 200);
  assert.equal((await call(m1, 'GET', '/api/meta')).json.ticker, 'Birinchi\n\nIkkinchi'); // bo'sh qatorni mijoz tashlab yuboradi
  assert.equal((await call(owner, 'PUT', '/api/settings', { ticker_text: 'a'.repeat(1501) })).status, 400);
});

test('PPF detallari: katalogga yoziladi, ish yozuviga o\'tadi, noma\'lum detal rad etiladi', async () => {
  const r = await call(m1, 'POST', '/api/cars', { name: 'Tesla Model 3', sizes: { hood: { w_cm: '140', h_cm: 120 }, door_fl: { w_cm: 110, h_cm: 80 }, sills: { w_cm: 180, h_cm: 20 } } });
  assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.json.car.sizes).sort(), ['door_fl', 'hood', 'sills']);
  assert.ok((await call(m1, 'GET', '/api/cars')).json.parts.includes('bumper_front'));
  const j = await call(m1, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, car: 'Tesla Model 3', windows: [{ key: 'hood', w_cm: 140, h_cm: 120 }, { key: 'door_fl', w_cm: 110, h_cm: 80 }, { key: 'windshield', w_cm: 130, h_cm: 90 }] });
  assert.equal(j.status, 200); assert.deepEqual(j.json.job.windows.map((w) => w.key), ['hood', 'door_fl', 'windshield']);
  assert.equal((await call(m1, 'PATCH', `/api/cars/${r.json.car.id}`, { sizes: { wheel: { w_cm: 1, h_cm: 1 } } })).status, 400);
});

test('lenta: har kimga o\'z matni — ustalarga, sherikka alohida; egasi ismi meta\'da', async () => {
  await call(owner, 'PUT', '/api/settings', { ticker_text: '{name}, raqamni yoz', ticker_partner: '{owner}ning ulushi' });
  assert.equal((await call(m1, 'GET', '/api/meta')).json.ticker, '{name}, raqamni yoz');
  assert.equal((await call(partner, 'GET', '/api/meta')).json.ticker, '{owner}ning ulushi');
  const om = (await call(owner, 'GET', '/api/meta')).json; assert.equal(om.ticker, ''); assert.equal(om.owner_name, 'Owner');
  assert.equal((await call(partner, 'GET', '/api/meta')).json.owner_name, 'Owner');
  const s = (await call(owner, 'GET', '/api/settings')).json; assert.equal(s.ticker_partner, '{owner}ning ulushi'); assert.equal(s.ticker_text, '{name}, raqamni yoz');
  assert.equal((await call(m1, 'PUT', '/api/settings', { ticker_partner: 'x' })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { ticker_partner: 'a'.repeat(1501) })).status, 400);
});
