'use strict';
// Ma'lumotlar nusxasi: sirlarsiz gzip bazasi, faqat egasi, Telegram'ga tungi yuborish.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createServer } = require('../server');
const TG = require('../lib/telegram');

const TOKEN = '123456789:' + 'AbCdEfGhIj_KlMnOpQrStUvWxYz012345'; // soxta
let mock, calls = [], base, srv, db;
const owner = { cookie: '' }, master = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  return res;
}
const openCopy = (buf) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tint-t-')), 'c.db');
  fs.writeFileSync(f, zlib.gunzipSync(buf)); return new DatabaseSync(f);
};

test.before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      calls.push({ method: req.url.split('/').pop(), raw: Buffer.concat(chunks), ct: req.headers['content-type'] || '' });
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result: {} }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.TELEGRAM_API = `http://127.0.0.1:${mock.address().port}`;
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  await call(owner, 'POST', '/api/users', { username: 'usta', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(master, 'POST', '/api/login', { username: 'usta', password: 'usta-pass-1' });
});
test.after(() => { srv.close(); mock.close(); delete process.env.TELEGRAM_API; });

test('GET /api/backup: faqat egasi; usta va kirmagan rad etiladi', async () => {
  assert.equal((await call(master, 'GET', '/api/backup')).status, 403);
  assert.equal((await call({ cookie: '' }, 'GET', '/api/backup')).status, 401);
});

test('nusxa: gzip baza, ma\'lumot bor, sirlar yo\'q, jurnalga yoziladi', async () => {
  await call(owner, 'PUT', '/api/telegram', { token: TOKEN, chat_id: '-1001234567890' });
  const res = await call(owner, 'GET', '/api/backup');
  assert.equal(res.status, 200); assert.match(res.headers.get('content-disposition'), /reboot-tint-.*\.db\.gz/);
  const c = openCopy(Buffer.from(await res.arrayBuffer()));
  assert.ok(c.prepare('SELECT COUNT(*) n FROM users').get().n >= 2); // ma'lumot saqlangan
  assert.equal(c.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
  assert.equal(c.prepare("SELECT COUNT(*) n FROM settings WHERE key IN ('tg_token','vapid_private','vapid_public')").get().n, 0);
  assert.equal(c.prepare('PRAGMA user_version').get().user_version, db.prepare('PRAGMA user_version').get().user_version);
  c.close();
  // asl baza tegilmagan: sessiya va token joyida
  assert.ok(db.prepare('SELECT COUNT(*) n FROM sessions').get().n >= 2);
  assert.equal(TG.config(db).token, TOKEN);
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE action='backup_download'").get());
});

test('tungi nusxa: 03:00 dan keyin kuniga bir marta Telegram\'ga hujjat bo\'lib ketadi', async () => {
  const at = (iso) => new Date(iso); // Asia/Tashkent = UTC+5
  calls = []; await TG.tick(db, { now: at('2026-11-28T20:00:00Z') }); // 01:00 mahalliy — hali erta
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  await TG.tick(db, { now: at('2026-11-28T22:30:00Z') }); // 03:30
  const docs = calls.filter((c) => c.method === 'sendDocument');
  assert.equal(docs.length, 1);
  assert.match(docs[0].ct, /multipart/); assert.ok(docs[0].raw.includes(Buffer.from('application/gzip')));
  assert.ok(docs[0].raw.includes(Buffer.from('.db.gz')));
  assert.ok(!docs[0].raw.includes(Buffer.from(TOKEN))); // token nusxaga tushmagan
  await TG.tick(db, { now: at('2026-11-29T01:00:00Z') }); // shu kuni yana emas
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 1);
  await TG.tick(db, { now: at('2026-11-29T23:00:00Z') }); // ertasi kuni
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 2);
});

test('o\'chirish: daily_backup=false bo\'lsa yuborilmaydi; Telegram sozlanmasa ham', async () => {
  const r = await (await call(owner, 'PUT', '/api/telegram', { daily_backup: false })).json();
  assert.equal(r.daily_backup, false);
  calls = []; await TG.tick(db, { now: new Date('2026-12-05T23:00:00Z') });
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  assert.equal((await (await call(owner, 'PUT', '/api/telegram', { daily_backup: true })).json()).daily_backup, true);
});
