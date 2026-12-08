'use strict';
// Ishni o'chirish: faqat egasi; ish (va bekori) yo'qoladi, plyonka qaytadi, jurnalda iz qoladi, baza himoyasi qayta yoqiladi.
process.env.TELEGRAM_API = 'http://127.0.0.1:9'; // yetib bo'lmaydigan manzil: navbat "pending" bo'lib qoladi
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const { setSetting } = require('../lib/db');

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
let filmId, tintId;
const stock = async () => (await owner.get('/api/films')).body.films.find((f) => f.id === filmId).stock_m;
const newJob = (m, extra = {}) => m.post('/api/jobs', { car: 'Malibu', plate: '01 A 123 AA', tint_type_id: tintId, film_id: filmId, film_m: 1.5, revenue: 300000, windows: [{ key: 'windshield', w_cm: 140, h_cm: 90 }], ...extra });

test('tayyorgarlik', async () => {
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
  await owner.post('/api/films/import', { text: 'Qora antiblik; 30; 45 kv.m' });
  filmId = (await owner.get('/api/films')).body.films[0].id;
  assert.equal((await owner.patch(`/api/films/${filmId}`, { roll_price_usd: 50 })).status, 200);
  tintId = (await master.get('/api/meta')).body.tint_types[0].id;
  assert.equal(await stock(), 30);
});

test('o\'chirish: faqat egasi, sabab shart, noma\'lum ish — 404', async () => {
  const job = (await newJob(master)).body.job;
  assert.equal((await master.post(`/api/jobs/${job.id}/delete`, { reason: 'xato yozildi' })).status, 403);
  assert.equal((await owner.post(`/api/jobs/${job.id}/delete`, {})).status, 400);
  assert.equal((await owner.post(`/api/jobs/${job.id}/delete`, { reason: 'ab' })).status, 400);
  assert.equal((await owner.post('/api/jobs/99999/delete', { reason: 'xato yozildi' })).status, 404);
  assert.equal((await owner.get('/api/jobs')).body.jobs.length, 1); // hech narsa o'chmadi
  assert.equal(await stock(), 28.5);
  await owner.post(`/api/jobs/${job.id}/delete`, { reason: 'sinov ishi' }); // keyingi testga toza holat
});

test('bekor qilinmagan ishni o\'chirish: ish yo\'qoladi, plyonka qaytadi, jurnalda iz qoladi, himoya qayta yoqiladi', async () => {
  assert.equal(await stock(), 30);
  const job = (await newJob(master)).body.job;
  assert.equal(await stock(), 28.5);
  const r = await owner.post(`/api/jobs/${job.id}/delete`, { reason: 'xato yozildi' });
  assert.equal(r.status, 200); assert.deepEqual(r.body.deleted, [job.id]);
  assert.equal((await owner.get('/api/jobs')).body.jobs.length, 0);
  assert.equal(await stock(), 30);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 0);
  const a = db.prepare("SELECT * FROM audit_log WHERE action='job_delete' AND entity_id=?").all(job.id);
  assert.equal(a.length, 1); assert.equal(a[0].entity_id, job.id);
  const d = JSON.parse(a[0].details); assert.equal(d.car, 'Malibu'); assert.equal(d.revenue, 300000); assert.equal(d.reason, 'xato yozildi'); assert.equal(d.was_reversed, false);
  // baza himoyasi qayta yoqilgan: oddiy DELETE/UPDATE hamon man etiladi
  const again = (await newJob(master)).body.job;
  assert.throws(() => db.prepare('DELETE FROM jobs WHERE id=?').run(again.id), /immutable/);
  assert.throws(() => db.prepare('UPDATE jobs SET car=? WHERE id=?').run('X', again.id), /immutable/);
  assert.throws(() => db.prepare('DELETE FROM audit_log').run(), /immutable/);
  await owner.post(`/api/jobs/${again.id}/delete`, { reason: 'sinov ishi' });
});

test('bekor qilingan ishni o\'chirish (bekor yozuvi orqali ham): ikkalasi yo\'qoladi, ombor o\'zgarmaydi', async () => {
  const before = await stock();
  const job = (await newJob(master)).body.job;
  assert.equal((await owner.post(`/api/jobs/${job.id}/reverse`, { reason: 'xato yozildi' })).status, 200);
  assert.equal(await stock(), before); // bekor qilish plyonkani qaytardi
  const rev = db.prepare('SELECT id FROM jobs WHERE reversal_of=?').get(job.id);
  const r = await owner.post(`/api/jobs/${rev.id}/delete`, { reason: 'juftligi bilan' }); // bekor yozuvi ID si bilan
  assert.equal(r.status, 200); assert.deepEqual(r.body.deleted, [rev.id, job.id]);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 0);
  assert.equal(await stock(), before); // ikkinchi marta qaytmaydi
  const a = db.prepare("SELECT details FROM audit_log WHERE action='job_delete' ORDER BY id DESC").get();
  assert.equal(JSON.parse(a.details).was_reversed, true);
});

test('Telegram navbati: o\'chirilgan ishning kutayotgan xabari olib tashlanadi, egasiga "o\'chirildi" xabari qo\'yiladi', async () => {
  setSetting(db, 'tg_token', '123456789:' + 'AbCdEfGhIj_KlMnOpQrStUvWxYz012345'); setSetting(db, 'tg_chat', '1234567'); setSetting(db, 'tg_notify_jobs', '1');
  db.exec("DELETE FROM telegram_outbox");
  const job = (await newJob(master)).body.job;
  const pend = () => db.prepare("SELECT kind, payload FROM telegram_outbox WHERE status='pending'").all();
  assert.ok(pend().some((r) => r.kind === 'job' && JSON.parse(r.payload).job_id === job.id));
  await owner.post(`/api/jobs/${job.id}/delete`, { reason: 'xato yozildi' });
  const rows = pend();
  assert.ok(!rows.some((r) => r.kind === 'job' && JSON.parse(r.payload).job_id === job.id));
  const msg = rows.find((r) => r.kind === 'text'); assert.ok(msg);
  assert.match(JSON.parse(msg.payload).text, /Работа удалена #\d+\nMalibu · 01 A 123 AA\n/);
  assert.match(JSON.parse(msg.payload).text, /xato yozildi/);
});

test('ish raqami o\'chirilgandan keyin qayta ishlatilmaydi (jurnaldagi "#N" yagona ishga tegishli)', async () => {
  const a = (await newJob(master)).body.job;
  await owner.post(`/api/jobs/${a.id}/delete`, { reason: 'xato yozildi' });
  const b = (await newJob(master)).body.job;
  assert.ok(b.id > a.id);
  await owner.post(`/api/jobs/${b.id}/delete`, { reason: 'sinov ishi' });
});
