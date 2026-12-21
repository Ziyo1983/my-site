'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

let base, srv, db;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' });
  srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => srv.close());

// Kichik mijoz: cookie saqlaydi, CSRF sarlavhasini qo'shadi
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()), headers: res.headers };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b), call };
}
const owner = client(), master = client(), master2 = client();
let filmId, tintId, jobId, masterId, master2Id;

test('birinchi ishga tushirish: egasi yaratiladi, ikkinchi marta mumkin emas', async () => {
  assert.equal((await owner.get('/api/status')).body.setup_needed, true);
  assert.equal((await owner.post('/api/setup', { username: 'Ziyobek', full_name: 'Ziyobek', password: 'short' })).status, 400); // zaif parol
  const r = await owner.post('/api/setup', { username: 'Ziyobek', full_name: 'Ziyobek', password: 'owner-pass-1' });
  assert.equal(r.status, 200); assert.equal(r.body.user.role, 'owner');
  assert.equal((await client().post('/api/setup', { username: 'hacker', full_name: 'x', password: 'hacker-pass-1' })).status, 409);
  assert.equal((await owner.get('/api/status')).body.setup_needed, false);
});

test('avtorizatsiya: kirishsiz API yopiq, CSRF sarlavhasiz yozish yopiq', async () => {
  assert.equal((await client().get('/api/me')).status, 401);
  assert.equal((await client().get('/api/summary')).status, 401);
  const res = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 403);
  const bad = await client().post('/api/login', { username: 'ziyobek', password: 'noto\'g\'ri' });
  assert.equal(bad.status, 401);
});

test('egasi plyonka va ustalar qo\'shadi', async () => {
  // Rulon 30 m = 1 500 000 so'm -> 50 000 so'm/m. Boshlang'ich: 2 rulon + 5 m = 65 m
  let r = await owner.post('/api/films', { name: 'Carbon 35%', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2, extra_m: 5, low_stock_m: 10 });
  assert.equal(r.status, 200); filmId = r.body.film.id;
  assert.equal(r.body.film.stock_m, 65); assert.equal(r.body.film.cost_per_m, 50000);
  r = await owner.post('/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  assert.equal(r.status, 200); masterId = r.body.user.id;
  r = await owner.post('/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2', master_percent: 50 });
  master2Id = r.body.user.id;
  assert.equal((await owner.post('/api/users', { username: 'USTA1', full_name: 'Dublikat', password: 'usta-pass-3' })).status, 409);
  assert.equal((await master.post('/api/login', { username: 'usta1', password: 'usta-pass-1' })).status, 200);
  assert.equal((await master2.post('/api/login', { username: 'usta2', password: 'usta-pass-2' })).status, 200);
  tintId = (await owner.get('/api/meta')).body.tint_types[0].id;
  assert.equal((await owner.put('/api/settings', { master_percent: 40 })).body.owner_percent, 60);
});

test('usta ishni qo\'shadi: hisob sof foydadan, plyonka avtomatik yechiladi', async () => {
  const body = { car: 'Chevrolet Malibu', plate: '01 A 123 AA', tint_type_id: tintId, film_id: filmId, film_m: 3, revenue: 500000, other_expenses: 20000 };
  const pv = await master.post('/api/jobs/preview', body);
  assert.equal(pv.body.preview.master_share, 132000);

  const r = await master.post('/api/jobs', body);
  assert.equal(r.status, 200); jobId = r.body.job.id;
  const j = r.body.job;
  assert.equal(j.film_m, 3); assert.equal(j.revenue, 500000); assert.equal(j.master_share, 132000);
  assert.equal(r.body.today.master_share, 132000); assert.equal(r.body.month.cars, 1);

  const films = (await owner.get('/api/films')).body.films;
  assert.equal(films.find((f) => f.id === filmId).stock_m, 62); // 65 − 3

  const oj = (await owner.get('/api/jobs')).body.jobs.find((x) => x.id === jobId);
  assert.equal(oj.film_cost, 150000); assert.equal(oj.net_profit, 330000); assert.equal(oj.owner_share, 198000); assert.equal(oj.master_share + oj.owner_share, oj.net_profit);
  assert.equal(oj.master_percent, 40);
});

test('usta egasining moliyaviy ma\'lumotlarini ko\'rmaydi (javoblarda kalitlar yo\'q)', async () => {
  const FORBIDDEN = ['owner_share', 'net_profit', 'master_percent', 'master_bp', 'owner_percent', 'expenses', 'cost_per_m', 'film_cost_per_m', 'film_cost', 'roll_price', 'stock_value', 'by_master', 'by_film', 'master_name', 'created_by'];
  const hasKey = (v, k) => v && typeof v === 'object' && (Array.isArray(v) ? v.some((x) => hasKey(x, k)) : (k in v || Object.values(v).some((x) => hasKey(x, k))));
  const payloads = {
    jobs: (await master.get('/api/jobs?from=2024-01-01&to=2030-01-01')).body,
    summary: (await master.get('/api/summary')).body,
    series: (await master.get('/api/series?group=day')).body,
    meta: (await master.get('/api/meta')).body,
    created: (await master.post('/api/jobs', { car: 'Nexia', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000 })).body,
    preview: (await master.post('/api/jobs/preview', { car: 'Nexia', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000 })).body,
  };
  for (const [name, p] of Object.entries(payloads)) for (const k of FORBIDDEN) assert.equal(hasKey(p, k), false, `${name}: "${k}" ustaga ko'rinib qolgan`);
  // Ustaga plyonka narxi ham ko'rinmaydi
  assert.deepEqual(Object.keys(payloads.meta.films[0]).sort(), ['empty', 'id', 'kind', 'low', 'name', 'no_price', 'stock_m', 'width_mm']);
});

test('usta egasi sahifalariga kira olmaydi (403)', async () => {
  for (const [m, p, b] of [['GET', '/api/films'], ['GET', '/api/users'], ['GET', '/api/audit'], ['GET', '/api/settings'], ['PUT', '/api/settings', { master_percent: 99 }],
    ['POST', '/api/films', { name: 'x' }], ['POST', `/api/films/${filmId}/adjust`, { delta_m: 100, note: 'xxx' }], ['POST', `/api/films/${filmId}/purchase`, { rolls: 5 }],
    ['POST', `/api/jobs/${jobId}/reverse`, { reason: 'xato qildim' }], ['POST', '/api/users', { username: 'x', password: 'xxxxxxxx' }], ['PATCH', `/api/users/${masterId}`, { master_percent: 100 }]]) {
    const r = await master.call(m, p, b);
    assert.equal(r.status, 403, `${m} ${p}`);
  }
});

test('usta tasdiqlangan operatsiyani o\'zgartira ham, o\'chira ham olmaydi', async () => {
  for (const method of ['PATCH', 'PUT', 'DELETE']) assert.equal((await master.call(method, `/api/jobs/${jobId}`, { revenue: 1 })).status, 404); // bunday marshrut yo'q
  // Baza darajasida ham: to'g'ridan-to'g'ri UPDATE/DELETE rad etiladi
  assert.throws(() => db.prepare('UPDATE jobs SET revenue=1 WHERE id=?').run(jobId), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM jobs WHERE id=?').run(jobId), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM audit_log').run(), /immutable/);
  assert.throws(() => db.prepare('UPDATE audit_log SET action=?').run('x'), /immutable/);
});

test('ustalar bir-birining ishini ko\'rmaydi', async () => {
  await master2.post('/api/jobs', { car: 'BYD Han', tint_type_id: tintId, film_id: filmId, film_m: 2, revenue: 400000 });
  const m1 = (await master.get('/api/jobs?from=2024-01-01&to=2030-01-01')).body.jobs;
  const m2 = (await master2.get('/api/jobs?from=2024-01-01&to=2030-01-01')).body.jobs;
  assert.ok(m1.every((j) => j.car !== 'BYD Han')); assert.equal(m2.length, 1); assert.equal(m2[0].car, 'BYD Han');
  // ?master=... parametri bilan chetlab o'tib bo'lmaydi
  const sneaky = (await master.get(`/api/jobs?from=2024-01-01&to=2030-01-01&master=${master2Id}`)).body.jobs;
  assert.ok(sneaky.every((j) => j.car !== 'BYD Han'));
  assert.ok(!(await master.get('/api/meta')).body.cars.includes('BYD Han'));
  // 2-ustaning shaxsiy foizi (50%) ishlaydi: 400 000 − 100 000 = 300 000 -> 150 000
  assert.equal(m2[0].master_share, 150000);
});

test('plyonka yetmasa — ish rad etiladi, qoldiq manfiy bo\'lmaydi', async () => {
  const stock = (await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m;
  const r = await master.post('/api/jobs', { car: 'Katta', tint_type_id: tintId, film_id: filmId, film_m: stock + 0.001, revenue: 1 });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'insufficient_stock');
  assert.equal((await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m, stock);
});

test('kiritish tekshiruvi', async () => {
  const ok = { car: 'X', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 1000 };
  for (const bad of [{ film_m: 0 }, { film_m: -1 }, { film_m: 'abc' }, { revenue: -5 }, { revenue: 1.5 }, { other_expenses: -1 }, { photo_id: 'x' }, { work_date: '2999-01-01' }, { work_date: '2000-01-01' }, { film_id: 9999 }, { tint_type_id: 9999 }]) {
    const r = await master.post('/api/jobs', { ...ok, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
});

test('zarar: ustaga 0, zarar egasiga', async () => {
  const r = await master.post('/api/jobs', { car: 'Arzon', tint_type_id: tintId, film_id: filmId, film_m: 2, revenue: 50000 }); // plyonka 100 000
  assert.equal(r.body.job.master_share, 0);
  const oj = (await owner.get('/api/jobs')).body.jobs.find((x) => x.car === 'Arzon');
  assert.equal(oj.net_profit, -50000); assert.equal(oj.owner_share, -50000);
});

test('narx/foiz o\'zgarsa, eski ishlar qayta hisoblanmaydi', async () => {
  const before = (await owner.get('/api/jobs')).body.jobs.find((x) => x.id === jobId);
  await owner.put('/api/settings', { master_percent: 70 });
  await owner.patch(`/api/films/${filmId}`, { roll_price: 3000000 }); // 100 000 so'm/m
  const after = (await owner.get('/api/jobs')).body.jobs.find((x) => x.id === jobId);
  assert.deepEqual(after, before);
  // yangi ish yangi narx va foiz bilan: 1 m = 100 000; (500 000 − 100 000) × 70% = 280 000
  const r = await master.post('/api/jobs', { car: 'Yangi narx', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 500000 });
  assert.equal(r.body.job.master_share, 280000);
  assert.equal((await owner.get('/api/jobs')).body.jobs.find((x) => x.car === 'Yangi narx').film_cost, 100000);
  await owner.put('/api/settings', { master_percent: 40 });
  await owner.patch(`/api/films/${filmId}`, { roll_price: 1500000 });
});

test('egasi ish qo\'shsa, usta tanlanishi shart', async () => {
  const body = { car: 'Egasi kiritdi', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 300000 };
  assert.equal((await owner.post('/api/jobs', body)).status, 400);
  const r = await owner.post('/api/jobs', { ...body, master_id: masterId });
  assert.equal(r.status, 200); assert.equal(r.body.job.master_name, 'Usta Bir');
});

test('panel yig\'indilari va ustalar bo\'yicha taqsimot to\'g\'ri', async () => {
  const s = (await owner.get('/api/summary?from=2024-01-01&to=2030-01-01')).body;
  const jobs = (await owner.get('/api/jobs?from=2024-01-01&to=2030-01-01&limit=200')).body.jobs;
  const sum = (k) => jobs.reduce((a, j) => a + j[k], 0);
  assert.equal(s.totals.revenue, sum('revenue')); assert.equal(s.totals.net_profit, sum('net_profit'));
  assert.equal(s.totals.master_share + s.totals.owner_share, s.totals.net_profit);
  assert.equal(s.totals.expenses, s.totals.film_cost + s.totals.other_expenses);
  assert.equal(s.totals.net_profit, s.totals.revenue - s.totals.expenses);
  assert.equal(s.totals.cars, jobs.length);
  assert.equal(s.by_master.reduce((a, r) => a + r.master_share, 0), s.totals.master_share);
  // Qoldiq: boshlang'ich 65 − ishlatilgan
  assert.equal(s.stock.total_m, 65 - s.totals.film_m);
});

test('ogohlantirish: plyonka tugayotganda belgi chiqadi (ustaga ham)', async () => {
  const f = (await owner.get('/api/films')).body.films.find((x) => x.id === filmId);
  await owner.post(`/api/films/${filmId}/adjust`, { delta_m: -(f.stock_m - 9), note: 'inventarizatsiya' });
  assert.equal((await owner.get('/api/summary')).body.stock.low.length, 1);
  assert.equal((await master.get('/api/summary')).body.films_low.length, 1);
  assert.equal((await master.get('/api/meta')).body.films[0].low, true);
  await owner.post(`/api/films/${filmId}/purchase`, { rolls: 1, roll_price: 1500000 });
  assert.equal((await owner.get('/api/summary')).body.stock.low.length, 0);
});

test('o\'rtacha tortilgan tannarx: yangi kirim boshqa narxda', async () => {
  const f0 = (await owner.get('/api/films')).body.films.find((x) => x.id === filmId);
  const r = await owner.post(`/api/films/${filmId}/purchase`, { rolls: 1, roll_price: 2400000 }); // 30 m @ 80 000
  const expected = (f0.stock_m * f0.cost_per_m + 30 * 80000) / (f0.stock_m + 30);
  assert.ok(Math.abs(r.body.film.cost_per_m - expected) < 0.01, `${r.body.film.cost_per_m} vs ${expected}`);
});

test('storno: ish bekor qilinadi, plyonka qaytadi, summalar nolga tushadi', async () => {
  const jr = await master.post('/api/jobs', { car: 'Xato kiritilgan', tint_type_id: tintId, film_id: filmId, film_m: 2, revenue: 600000 });
  const id = jr.body.job.id;
  const stockBefore = (await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m;
  assert.equal((await owner.post(`/api/jobs/${id}/reverse`, { reason: '' })).status, 400); // sabab shart
  const rv = await owner.post(`/api/jobs/${id}/reverse`, { reason: 'Noto\'g\'ri summa' });
  assert.equal(rv.status, 200); assert.equal(rv.body.job.kind, 'reversal'); assert.equal(rv.body.job.revenue, -600000);
  assert.equal((await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m, stockBefore + 2);
  assert.equal((await owner.post(`/api/jobs/${id}/reverse`, { reason: 'yana bir marta' })).status, 409); // ikki marta mumkin emas
  assert.equal((await owner.post(`/api/jobs/${rv.body.job.id}/reverse`, { reason: 'stornoni storno' })).status, 400);
  const mine = (await master.get('/api/jobs?from=2024-01-01&to=2030-01-01&limit=200')).body.jobs;
  assert.equal(mine.find((j) => j.id === id).reversed, true);
  const net = mine.filter((j) => j.id === id || j.reversal_of === undefined && j.car === 'Xato kiritilgan').reduce((a, j) => a + j.master_share, 0);
  assert.equal(net, 0);
});

test('jurnal: harakatlar yoziladi, faqat egasi ko\'radi', async () => {
  const a = (await owner.get('/api/audit?limit=200')).body.items;
  const actions = new Set(a.map((x) => x.action));
  for (const need of ['setup', 'login', 'login_failed', 'film_create', 'user_create', 'job_create', 'job_reverse', 'settings_update', 'film_adjust', 'film_purchase']) assert.ok(actions.has(need), need);
  assert.ok(a.some((x) => x.action === 'job_create' && x.username === 'usta1'));
});

test('Excel eksport: egasi to\'liq, usta faqat o\'zini oladi', async () => {
  const o = await owner.get('/api/export?from=2024-01-01&to=2030-01-01&group=month');
  assert.equal(o.status, 200); assert.equal(o.body.slice(0, 2).toString(), 'PK');
  assert.match(o.headers.get('content-disposition'), /report_.*\.xlsx/);
  const m = await master.get('/api/export?from=2024-01-01&to=2030-01-01&group=day');
  assert.equal(m.status, 200);
  // Usta faylida egasi ulushi sarlavhasi bo'lmasligi kerak (zip ichidagi matn siqilgan, shuning uchun unzip qilamiz)
  const zlib = require('node:zlib');
  const inflateAll = (buf) => { let s = ''; for (let p = 0; p + 30 < buf.length && buf.readUInt32LE(p) === 0x04034b50;) { const cs = buf.readUInt32LE(p + 18); const nl = buf.readUInt16LE(p + 26); const el = buf.readUInt16LE(p + 28); const d = p + 30 + nl + el; s += zlib.inflateRawSync(buf.subarray(d, d + cs)).toString(); p = d + cs; } return s; };
  const mx = inflateAll(m.body), ox = inflateAll(o.body);
  assert.ok(!/Владельцу|Доля владельца|Чистая прибыль|Мастерам|Себестоимость|Плёнка \(/.test(mx)); assert.ok(!mx.includes('BYD Han'));
  assert.ok(/Доля владельца/.test(ox) && ox.includes('BYD Han'));
});

test('parolni almashtirish: eski parol shart, eski sessiyalar yopiladi', async () => {
  const other = client(); await other.post('/api/login', { username: 'usta1', password: 'usta-pass-1' });
  assert.equal((await master.post('/api/me/password', { current: 'xato', next: 'yangi-parol-1' })).status, 400);
  assert.equal((await master.post('/api/me/password', { current: 'usta-pass-1', next: '123' })).status, 400);
  assert.equal((await master.post('/api/me/password', { current: 'usta-pass-1', next: 'yangi-parol-1' })).status, 200);
  assert.equal((await other.get('/api/me')).status, 401); // boshqa qurilma chiqarib yuborildi
  assert.equal((await master.get('/api/me')).status, 200); // joriy qurilma qoladi
});

test('usta o\'chirilsa, kirolmaydi; egasi o\'zini o\'chira olmaydi', async () => {
  await owner.patch(`/api/users/${master2Id}`, { active: false });
  assert.equal((await master2.get('/api/me')).status, 401);
  assert.equal((await client().post('/api/login', { username: 'usta2', password: 'usta-pass-2' })).status, 401);
  assert.equal((await owner.patch(`/api/users/${(await owner.get('/api/me')).body.user.id}`, { active: false })).status, 404);
});

test('kirish urinishlari cheklanadi (brute-force)', async () => {
  const c = client(); let last;
  for (let i = 0; i < 6; i++) last = await c.post('/api/login', { username: 'usta1', password: 'xato-' + i });
  assert.equal(last.status, 429);
  assert.equal((await c.post('/api/login', { username: 'usta1', password: 'yangi-parol-1' })).status, 429); // to'g'ri parol ham vaqtincha bloklanadi
});

test('statik fayllar va xavfsizlik sarlavhalari', async () => {
  const r = await fetch(base + '/../server.js'); assert.notEqual((await r.text()).includes('createServer'), true);
  assert.equal((await fetch(base + '/%2e%2e/server.js')).status, 404);
  const h = (await fetch(base + '/api/status')).headers;
  assert.equal(h.get('x-content-type-options'), 'nosniff'); assert.match(h.get('content-security-policy'), /default-src 'self'/);
});

test('plyonka tarixi: kirim, tuzatish va ishlar bitta ro\'yxatda', async () => {
  const r = await owner.get(`/api/films/${filmId}/history`);
  assert.equal(r.status, 200);
  const kinds = new Set(r.body.history.map((h) => `${h.src}:${h.kind}`));
  for (const k of ['movement:initial', 'movement:purchase', 'movement:adjust', 'job:work', 'job:reversal']) assert.ok(kinds.has(k), k);
  // Tarixdagi harakatlar yig'indisi = joriy qoldiq
  const sum = r.body.history.reduce((a, h) => a + h.delta_m, 0);
  const stock = (await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m;
  assert.ok(Math.abs(sum - stock) < 1e-9, `${sum} vs ${stock}`);
  assert.equal((await master.get(`/api/films/${filmId}/history`)).status, 403);
});

test('status: kirgan foydalanuvchini qaytaradi, kirmaganga null', async () => {
  assert.equal((await client().get('/api/status')).body.user, null);
  assert.equal((await owner.get('/api/status')).body.user.role, 'owner');
});

test('"Nima qilindi" tavsifi: qator uzilishlari saqlanadi, usta va egasi ko\'radi, Excel\'ga tushadi', async () => {
  const note = 'Old oyna 35%\n\n\n\nYon oynalar 1.2x0.6 m   (2 ta)\r\nMijoz: qoraytirish kuchliroq';
  const r = await master.post('/api/jobs', { car: 'Tavsif sinovi', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 300000, note });
  assert.equal(r.status, 200);
  assert.equal(r.body.job.note, 'Old oyna 35%\n\nYon oynalar 1.2x0.6 m (2 ta)\nMijoz: qoraytirish kuchliroq');
  const mine = (await master.get('/api/jobs?from=2024-01-01&to=2030-01-01&q=Tavsif')).body.jobs;
  assert.equal(mine[0].note, r.body.job.note);
  assert.equal((await owner.get('/api/jobs?from=2024-01-01&to=2030-01-01&q=Tavsif')).body.jobs[0].note, r.body.job.note);
  assert.equal((await master.post('/api/jobs', { car: 'Uzun', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 1, note: 'x'.repeat(1001) })).status, 400);
  const x = await master.get('/api/export?from=2024-01-01&to=2030-01-01&group=day');
  const zlib = require('node:zlib'); const b = x.body; let s = '';
  for (let p = 0; p + 30 < b.length && b.readUInt32LE(p) === 0x04034b50;) { const cs = b.readUInt32LE(p + 18); const d = p + 30 + b.readUInt16LE(p + 26) + b.readUInt16LE(p + 28); s += zlib.inflateRawSync(b.subarray(d, d + cs)).toString(); p = d + cs; }
  assert.ok(s.includes('Yon oynalar 1.2x0.6 m (2 ta)'));
});

test('oynalar: belgilangan oynalar o\'lcham va qoraytirish bilan saqlanadi, usta va egasi ko\'radi', async () => {
  const windows = [{ key: 'windshield', w_cm: 150, h_cm: 90.55, vlt: 70 }, { key: 'rear_left', w_cm: '60', h_cm: '45', vlt: null }, { key: 'sunroof' }];
  const base = { car: 'Oyna sinovi', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 200000 };
  const r = await master.post('/api/jobs', { ...base, windows });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.job.windows, [{ key: 'windshield', w_cm: 150, h_cm: 90.6, vlt: 70 }, { key: 'rear_left', w_cm: 60, h_cm: 45, vlt: null }, { key: 'sunroof', w_cm: null, h_cm: null, vlt: null }]);
  const o = (await owner.get('/api/jobs?from=2024-01-01&to=2030-01-01&q=Oyna')).body.jobs[0];
  assert.deepEqual(o.windows, r.body.job.windows);
  assert.deepEqual((await master.get('/api/jobs?from=2024-01-01&to=2030-01-01&q=Oyna')).body.jobs[0].windows, r.body.job.windows);
  assert.equal((await master.post('/api/jobs', base)).body.job.windows.length, 0); // oynasiz ham mumkin
  for (const bad of [[{ key: 'wheel' }], [{ key: 'windshield' }, { key: 'windshield' }], [{ key: 'windshield', w_cm: 100 }], [{ key: 'windshield', w_cm: 0, h_cm: 5 }], [{ key: 'windshield', vlt: 101 }], [{ key: 'windshield', vlt: 12.5 }], 'x', [null]]) {
    assert.equal((await master.post('/api/jobs', { ...base, windows: bad })).status, 400, JSON.stringify(bad));
  }
  const x = await owner.get('/api/export?from=2024-01-01&to=2030-01-01&group=day');
  const zlib = require('node:zlib'); const b = x.body; let s = '';
  for (let p = 0; p + 30 < b.length && b.readUInt32LE(p) === 0x04034b50;) { const cs = b.readUInt32LE(p + 18); const d = p + 30 + b.readUInt16LE(p + 26) + b.readUInt16LE(p + 28); s += zlib.inflateRawSync(b.subarray(d, d + cs)).toString(); p = d + cs; }
  assert.ok(s.includes('Лобовое 150×90.6 см 70%; Заднее левое 60×45 см; Люк / крыша'));
});
