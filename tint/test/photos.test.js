'use strict';
// Mashina surati: faqat JPEG, ishga ulanadi, huquqlar, o'chirilganda yo'qoladi, Telegram'ga surat bilan ketadi.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const TG = require('../lib/telegram');

const TOKEN = '123456789:' + 'AbCdEfGhIj_KlMnOpQrStUvWxYz012345'; // soxta
const jpeg = (n = 3000) => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(n, 7), Buffer.from([0xFF, 0xD9])]);
let mock, calls = [], base, srv, db, filmId, tintId, m1Id, m2Id;
const mkc = () => ({ cookie: '' });
const owner = mkc(), m1 = mkc(), m2 = mkc(), partner = mkc();
async function call(who, method, p, body, raw) {
  const headers = { 'X-Requested-With': 'tint', ...(who.cookie ? { Cookie: who.cookie } : {}), ...(raw ? { 'Content-Type': 'image/jpeg' } : { 'Content-Type': 'application/json' }) };
  const res = await fetch(base + p, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { /* binar */ }
  return { status: res.status, json, buf, type: res.headers.get('content-type') };
}
const upload = (who, b = jpeg()) => call(who, 'POST', '/api/job-photos', b, true);
const job = (who, extra) => call(who, 'POST', '/api/jobs', { tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, ...extra });

test.before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      calls.push({ method: req.url.split('/').pop(), raw: Buffer.concat(chunks) });
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result: {} }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TELEGRAM_API = `http://127.0.0.1:${mock.address().port}`;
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
test.after(() => { srv.close(); mock.close(); delete process.env.TELEGRAM_API; });

test('yuklash: faqat JPEG; kirmagan rad etiladi, sherik yuklay oladi', async () => {
  assert.equal((await upload(mkc())).status, 401);
  assert.equal((await upload(partner)).status, 200);
  assert.equal((await upload(m1, Buffer.from('<html><script>alert(1)</script>' + 'x'.repeat(2000)))).json.error, 'bad_photo');
  assert.equal((await upload(m1, Buffer.from([0xFF, 0xD8, 0xFF]))).status, 400); // juda kichik
  assert.equal((await upload(m1, Buffer.alloc(0))).status, 400);
  const huge = await upload(m1, jpeg(3_100_000)).then((r) => r.status, () => 'reset');
  assert.ok(huge === 413 || huge === 'reset');
});

test('surat ishga ulanadi: ishda photo_id, suratni egasi va shu usta ko\'radi, boshqa usta va sherik ko\'rmaydi', async () => {
  const up = await upload(m1); assert.equal(up.status, 200);
  assert.equal((await call(m2, 'GET', `/api/job-photos/${up.json.id}`)).status, 404); // ulanmagan: faqat yuklagan
  const r = await job(m1, { photo_id: up.json.id }); assert.equal(r.status, 200);
  assert.equal(r.json.job.photo_id, up.json.id); assert.equal(r.json.job.car, '');
  const got = await call(m1, 'GET', `/api/job-photos/${up.json.id}`);
  assert.equal(got.status, 200); assert.equal(got.type, 'image/jpeg'); assert.deepEqual(got.buf, jpeg());
  assert.equal((await call(owner, 'GET', `/api/job-photos/${up.json.id}`)).status, 200);
  assert.equal((await call(m2, 'GET', `/api/job-photos/${up.json.id}`)).status, 404);
  assert.equal((await call(partner, 'GET', `/api/job-photos/${up.json.id}`)).status, 404);
  assert.equal((await call(partner, 'GET', '/api/jobs')).json.jobs[0].photo_id, null); // sherikka surat ko'rsatilmaydi
  assert.equal((await call(owner, 'GET', '/api/jobs')).json.jobs[0].photo_id, up.json.id);
});

test('begona yoki ishlatilgan suratni ulab bo\'lmaydi; surat bir ishga bir marta', async () => {
  const mine = (await upload(m1)).json.id; const theirs = (await upload(m2)).json.id;
  assert.equal((await job(m1, { photo_id: theirs })).json.error, 'invalid_field');
  assert.equal((await job(m1, { photo_id: 999999 })).json.error, 'invalid_field');
  assert.equal((await job(m1, { photo_id: 'x' })).status, 400);
  assert.equal((await job(m1, { photo_id: mine })).status, 200);
  assert.equal((await job(m1, { photo_id: mine })).json.error, 'invalid_field'); // ikkinchi marta emas
  assert.equal((await job(m1, {})).status, 200); // suratsiz ham saqlanadi (talab interfeysda)
});

test('ro\'yxat: photo=1 filtri faqat suratli ishlar; usta faqat o\'zinikini ko\'radi', async () => {
  const q = '/api/jobs?from=2024-01-01&to=2030-01-01&photo=1';
  const all = (await call(owner, 'GET', q)).json.jobs; assert.ok(all.length >= 2); assert.ok(all.every((j) => j.photo_id));
  assert.equal((await call(m2, 'GET', q)).json.jobs.length, 0);
  assert.ok((await call(owner, 'GET', '/api/jobs?from=2024-01-01&to=2030-01-01')).json.jobs.length > all.length);
});

test('ish o\'chirilsa surat ham o\'chadi; ulanmagan eski suratlar tozalanadi', async () => {
  const up = (await upload(m1)).json.id; const j = (await job(m1, { photo_id: up })).json.job;
  assert.equal((await call(owner, 'POST', `/api/jobs/${j.id}/delete`, { reason: 'sinov' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_photos WHERE id=?').get(up).c, 0);
  assert.equal((await call(owner, 'GET', `/api/job-photos/${up}`)).status, 404);
  const old = (await upload(m2)).json.id;
  db.prepare('UPDATE job_photos SET created_at=? WHERE id=?').run(new Date(Date.now() - 2 * 864e5).toISOString(), old);
  assert.equal((await upload(m2)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM job_photos WHERE created_at < ?').get(new Date(Date.now() - 864e5).toISOString()).c, 0); // eskisi o'chdi (id qayta ishlatilishi mumkin)
});

test('ulanmagan suratlar soni cheklangan (10)', async () => {
  const c = mkc(); await call(c, 'POST', '/api/login', { username: 'usta2', password: 'usta-pass-2' });
  db.prepare('DELETE FROM job_photos WHERE job_id IS NULL').run();
  let busy = 0; for (let i = 0; i < 13; i++) if ((await upload(c)).json?.error === 'photo_busy') busy++;
  assert.equal(busy, 3);
  db.prepare('DELETE FROM job_photos WHERE job_id IS NULL').run();
});

test('Telegram: suratli ish nusxasi surat sifatida, izohi bilan; suratsiz — matn', async () => {
  await call(owner, 'PUT', '/api/telegram', { token: TOKEN, chat_id: '-1001234567890', notify_jobs: true, daily_backup: false });
  const up = (await upload(m1)).json.id; calls = [];
  await job(m1, { photo_id: up }); await TG.flush(db);
  const ph = calls.filter((c) => c.method === 'sendPhoto'); assert.equal(ph.length, 1);
  assert.ok(ph[0].raw.includes(Buffer.from('name="caption"'))); assert.ok(ph[0].raw.includes(Buffer.from('filename="car.jpg"')));
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 0);
  calls = []; await job(m1, {}); await TG.flush(db);
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 1); assert.equal(calls.filter((c) => c.method === 'sendPhoto').length, 0);
});

test('nusxa (backup) suratlarni o\'z ichiga oladi', async () => {
  const { makeSnapshot } = require('../lib/snapshot');
  const zlib = require('node:zlib'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { DatabaseSync } = require('node:sqlite');
  const f = makeSnapshot(db); const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tint-ph-')), 'c.db');
  fs.writeFileSync(p, zlib.gunzipSync(f.body)); const c = new DatabaseSync(p);
  assert.ok(c.prepare('SELECT COUNT(*) n FROM job_photos WHERE job_id IS NOT NULL').get().n >= 2); c.close();
});

test('nusxa katta bo\'lsa Telegram\'ga suratsiz ketadi (ogohlantirish bilan); qo\'lda yuklash doim to\'liq', async () => {
  const crypto = require('node:crypto'); const SNAP = require('../lib/snapshot');
  db.prepare('INSERT INTO job_photos(user_id,size,data,created_at) VALUES(1,300000,?,?)').run(Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), crypto.randomBytes(300000)]), new Date().toISOString());
  const small = SNAP.makeSnapshot(db, new Date(), { photos: false }).size; const full = SNAP.makeSnapshot(db).size;
  assert.ok(full > small + 200000);
  const keep = SNAP.limits.max; SNAP.limits.max = small + 1000;
  try {
    calls = []; await TG.sendBackup(db, TG.config(db));
    const docs = calls.filter((c) => c.method === 'sendDocument'); assert.equal(docs.length, 1);
    assert.ok(docs[0].raw.length < full); assert.ok(docs[0].raw.includes(Buffer.from('⚠️'))); // izohda ogohlantirish
    SNAP.limits.max = 10; calls = []; await TG.sendBackup(db, TG.config(db)); // suratsiz ham sig'masa — faqat ogohlantirish matni
    assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0); assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 1);
  } finally { SNAP.limits.max = keep; }
  const dl = await call(owner, 'GET', '/api/backup'); assert.equal(dl.status, 200); assert.ok(dl.buf.length >= full - 2000); // qo'lda yuklash — suratlar bilan
});

test('sherik ham surat qo\'shib ish yozadi; ulanmagan suratni o\'zi ko\'radi, boshqalar ko\'rmaydi; ishga ulangach unga yopiladi', async () => {
  const up = await upload(partner); assert.equal(up.status, 200);
  assert.equal((await call(partner, 'GET', `/api/job-photos/${up.json.id}`)).status, 200); // ulanmagan, o'ziniki
  assert.equal((await call(m1, 'GET', `/api/job-photos/${up.json.id}`)).status, 404);
  assert.equal((await call(owner, 'GET', `/api/job-photos/${up.json.id}`)).status, 200);
  const r = await job(partner, { master_id: m1Id, photo_id: up.json.id }); assert.equal(r.status, 200);
  assert.equal((await call(owner, 'GET', '/api/jobs')).json.jobs[0].photo_id, up.json.id);
  assert.equal((await call(partner, 'GET', `/api/job-photos/${up.json.id}`)).status, 404); // ulangan surat — sherikka ko'rsatilmaydi
  assert.equal((await call(partner, 'GET', '/api/jobs')).json.jobs[0].photo_id, null);
});
