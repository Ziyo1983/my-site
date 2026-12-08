'use strict';
// Plyonka ro'yxatini matndan qo'shish (haqiqiy ro'yxat bilan) va narxsiz plyonka bilan ish yozishni rad etish.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { parseFilmList } = require('../lib/import');

// Egasi yuborgan haqiqiy ro'yxat (oxirgi blok orasida tasodifiy izoh qatori bilan)
const REAL = `35 Lumar
kv.m
✅ Normal
Ishlatilgan: 14.98 kv.m
Qoldi: 25.62 / 40.60 kv.m
63% qoldi
Car laminat
m
🔴 Juda kam
Ishlatilgan: 37.02 m
Qoldi: 3.30 / 40.32 m
8% qoldi
Avtoglass qora
kv.m
✅ Normal
Ishlatilgan: 44.61 kv.m
Qoldi: 45.39 / 90.00 kv.m
50% qoldi
Nano king 150
kv.m
⚠️ Kam
Ishlatilgan: 21.61 kv.m
Qoldi: 8.39 / 30.00 kv.m
28% qoldi
Qora antiblik
kv.m
✅ Normal
Ishlatilgan: 9.80 kv.m
Qoldi: 35.20 / 45.00 kv.m
Вот это реальный список , цену пока оставь я потом сам добавлю
78% qoldi`;

test('parser: haqiqiy ro\'yxat bloklari to\'g\'ri o\'qiladi, tasodifiy izoh nom bo\'lib qolmaydi', () => {
  const { items, rejected } = parseFilmList(REAL);
  assert.deepEqual(items.map((i) => i.name), ['35 Lumar', 'Car laminat', 'Avtoglass qora', 'Nano king 150', 'Qora antiblik']);
  assert.deepEqual(rejected, []);
  assert.deepEqual(items[0], { name: '35 Lumar', unit: 'm2', used: 14.98, stock: 25.62, total: 40.6 });
  assert.deepEqual(items[1], { name: 'Car laminat', unit: 'm', used: 37.02, stock: 3.3, total: 40.32 });
  assert.equal(items[4].stock, 35.2);
});

test('parser: oddiy qatorlar, vergul, noto\'g\'ri qiymatlar, qoldiq jamidan oshsa', () => {
  const { items, rejected } = parseFilmList('Nexus 70; 25,7; 30\nBad; abc; 10\nZero; 5; 0\nOver; 12; 10 kv.m\n\nMeters; 3; 20; m');
  assert.deepEqual(items.map((i) => [i.name, i.stock, i.total, i.unit]), [['Nexus 70', 25.7, 30, 'm2'], ['Over', 12, 12, 'm2'], ['Meters', 3, 20, 'm']]);
  assert.deepEqual(rejected, ['Zero']);
  assert.deepEqual(parseFilmList('').items, []);
  assert.deepEqual(parseFilmList('hech narsa tushunarli emas').items, []);
});

let base, srv, db;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' });
  srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => srv.close());
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b), patch: (p, b) => call('PATCH', p, b) };
}
const owner = client(), master = client();

test('import: ko\'rib chiqish, qo\'shish, takrorlar o\'tkazib yuboriladi, birlik kv.m ga o\'tadi', async () => {
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
  assert.equal((await owner.get('/api/meta')).body.film_unit, 'm');

  // usta import qila olmaydi
  assert.equal((await master.post('/api/films/import', { text: REAL })).status, 403);
  assert.equal((await owner.post('/api/films/import', { text: 'tushunarsiz' })).status, 400);

  const dry = await owner.post('/api/films/import', { text: REAL, dry_run: true });
  assert.equal(dry.status, 200); assert.equal(dry.body.items.length, 5); assert.equal(dry.body.film_unit, 'm2');
  assert.equal((await owner.get('/api/films')).body.films.length, 0); // ko'rish hech narsa yozmaydi

  const r = await owner.post('/api/films/import', { text: REAL });
  assert.equal(r.status, 200); assert.equal(r.body.added, 5); assert.equal(r.body.film_unit, 'm2');
  const films = (await owner.get('/api/films')).body.films;
  const lumar = films.find((f) => f.name === '35 Lumar');
  assert.equal(lumar.stock_m, 25.62); assert.equal(lumar.roll_length_m, 40.6); assert.equal(lumar.roll_price, 0);
  assert.equal(lumar.cost_per_m, 0); assert.equal(lumar.no_price, true); assert.equal(lumar.low_stock_m, 10);
  assert.equal(films.find((f) => f.name === 'Nano king 150').low, true); // 8.39 ≤ 10
  assert.equal((await owner.get('/api/meta')).body.film_unit, 'm2');
  assert.equal((await master.get('/api/meta')).body.film_unit, 'm2');
  const mv = db.prepare("SELECT kind, delta_mm, note FROM film_movements WHERE film_id=?").get(lumar.id);
  assert.equal(mv.kind, 'initial'); assert.equal(mv.delta_mm, 25620); assert.match(mv.note, /used before 14.98/);

  // qayta yuborilsa — hammasi "allaqachon bor"
  const again = await owner.post('/api/films/import', { text: REAL });
  assert.equal(again.body.added, 0); assert.equal(again.body.skipped.length, 5); assert.ok(again.body.skipped.every((s) => s.why === 'exists'));
  assert.equal((await owner.get('/api/films')).body.films.length, 5);
});

test('narxsiz plyonka bilan ish yozib bo\'lmaydi; narx kiritilgach — bo\'ladi (tannarx 0 bo\'lib qotib qolmaydi)', async () => {
  const meta = (await master.get('/api/meta')).body;
  const f = meta.films.find((x) => x.name === '35 Lumar');
  assert.equal(f.no_price, true);
  assert.ok(!JSON.stringify(meta).includes('cost_per_m'));
  const body = { car: 'Nexia', plate: '01', tint_type_id: meta.tint_types[0].id, film_id: f.id, film_m: 1.5, revenue: 300000 };
  const bad = await master.post('/api/jobs', body);
  assert.equal(bad.status, 409); assert.equal(bad.body.error, 'film_no_price');
  assert.equal((await master.post('/api/jobs/preview', body)).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 0);

  // egasi narxni $ da kiritadi: rulon 40.6 kv.m = $60.9 -> 1 kv.m ≈ $1.5
  const id = (await owner.get('/api/films')).body.films.find((x) => x.name === '35 Lumar').id;
  const p = await owner.patch(`/api/films/${id}`, { roll_price_usd: 60.9 });
  assert.equal(p.status, 200); assert.equal(p.body.film.no_price, false);
  assert.equal(p.body.film.cost_per_m, Math.round((Math.round(60.9 * 12100) / 40.6) * 100) / 100);
  const ok = await master.post('/api/jobs', body);
  assert.equal(ok.status, 200);
  const oj = (await owner.get('/api/jobs')).body.jobs[0];
  assert.equal(oj.film_cost, Math.round((1.5 * p.body.film.cost_per_m)));
  assert.equal((await owner.get('/api/films')).body.films.find((x) => x.id === id).stock_m, 24.12); // 25.62 − 1.5
});

test('birlik sozlamasi: faqat egasi, faqat m / m2; raqamlar o\'zgarmaydi', async () => {
  assert.equal((await master.put('/api/settings', { film_unit: 'm' })).status, 403);
  assert.equal((await owner.put('/api/settings', { film_unit: 'km' })).status, 400);
  const before = (await owner.get('/api/films')).body.films.map((f) => f.stock_m);
  assert.equal((await owner.put('/api/settings', { film_unit: 'm' })).body.film_unit, 'm');
  assert.deepEqual((await owner.get('/api/films')).body.films.map((f) => f.stock_m), before);
  await owner.put('/api/settings', { film_unit: 'm2' });
});
