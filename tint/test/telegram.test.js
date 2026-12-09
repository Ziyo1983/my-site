'use strict';
// Telegram integratsiyasi: haqiqiy Telegram o'rniga mahalliy soxta server (TELEGRAM_API).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const TG = require('../lib/telegram');
const { buildOwnerReport } = require('../lib/api');

const TOKEN = '123456789:' + 'AbCdEfGhIj_KlMnOpQrStUvWxYz012345'; // soxta
let mock, mockUrl, calls = [], mode = 'ok', updates = [];
let base, srv, db;

test.before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const raw = Buffer.concat(chunks); const method = req.url.split('/').pop();
      const json = req.headers['content-type']?.includes('json') ? JSON.parse(raw.toString() || '{}') : null;
      calls.push({ url: req.url, method, json, raw, ct: req.headers['content-type'] || '' });
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (!req.url.startsWith(`/bot${TOKEN}/`)) return send(401, { ok: false, description: 'Unauthorized' });
      if (mode === 'down') return send(500, { ok: false, description: 'Internal' });
      if (mode === 'nochat' && method !== 'getUpdates') return send(400, { ok: false, description: 'Bad Request: chat not found' });
      if (mode === 'rate') return send(429, { ok: false, parameters: { retry_after: 7 } });
      if (method === 'getUpdates') return send(200, { ok: true, result: updates });
      send(200, { ok: true, result: { message_id: 1 } });
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  mockUrl = `http://127.0.0.1:${mock.address().port}`; process.env.TELEGRAM_API = mockUrl;
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => { srv.close(); mock.close(); delete process.env.TELEGRAM_API; });

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await res.text(); let b; try { b = JSON.parse(text); } catch { b = text; }
    return { status: res.status, body: b, text };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), put: (p, b) => call('PUT', p, b) };
}
const owner = client(), master = client();
let filmId, tintId, masterId;
const sent = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.json.text);

test('tayyorgarlik: egasi, usta, plyonka', async () => {
  await owner.post('/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await owner.post('/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2 })).body.film.id;
  masterId = (await owner.post('/api/users', { username: 'usta', full_name: 'Usta Bir', password: 'usta-pass-1' })).body.user.id;
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
  tintId = (await owner.get('/api/meta')).body.tint_types[0].id;
});

test('faqat egasi: usta Telegram sozlamalariga kira olmaydi', async () => {
  for (const [m, p] of [['get', '/api/telegram'], ['put', '/api/telegram'], ['post', '/api/telegram/test'], ['post', '/api/telegram/detect'], ['post', '/api/telegram/report']]) assert.equal((await master[m](p, {})).status, 403, p);
});

test('tokenni tekshirish va havoladan ajratish; noto\'g\'ri qiymatlar rad etiladi', () => {
  assert.equal(TG.parseToken(TOKEN), TOKEN);
  assert.equal(TG.parseToken(`https://api.telegram.org/bot${TOKEN}/sendMessage?chat_id=1`), TOKEN);
  for (const bad of ['', 'abc', '123:short', 'https://t.me/Rebootauto_bot', 'bot', null]) assert.equal(TG.parseToken(bad), null, String(bad));
  assert.equal(TG.parseChat('-1001234567890'), '-1001234567890'); assert.equal(TG.parseChat('@rebootauto'), '@rebootauto'); assert.equal(TG.parseChat('https://t.me/rebootauto'), '@rebootauto');
  for (const bad of ['', 'x', 'https://t.me/+AbCdEf', '@a', 'drop table']) assert.equal(TG.parseChat(bad), null, bad);
});

test('sozlash: token saqlanadi, lekin hech qachon qaytarilmaydi va jurnalga tushmaydi', async () => {
  assert.equal((await owner.put('/api/telegram', { token: 'noto\'g\'ri' })).status, 400);
  assert.equal((await owner.put('/api/telegram', { chat_id: 'x' })).status, 400);
  const r = await owner.put('/api/telegram', { token: `https://api.telegram.org/bot${TOKEN}/getMe`, chat_id: '-1001234567890', notify_jobs: true, daily_excel: false });
  assert.equal(r.status, 200); assert.equal(r.body.configured, true); assert.equal(r.body.token_hint, '…2345'); assert.equal(r.body.notify_jobs, true);
  const everything = [r.text, (await owner.get('/api/telegram')).text, (await owner.get('/api/settings')).text, (await owner.get('/api/meta')).text, (await owner.get('/api/audit?limit=200')).text].join('\n');
  assert.ok(!everything.includes(TOKEN) && !everything.includes('AbCdEfGhIj'), 'token javoblarda yoki jurnalda ko\'rindi');
  assert.ok(!JSON.stringify(db.prepare('SELECT details FROM audit_log').all()).includes('AbCdEfGhIj'));
  assert.ok(!JSON.stringify((await master.get('/api/meta')).body).includes('AbCdEfGhIj'));
});

test('sinov xabari yuboriladi; xato kodlari aniq', async () => {
  calls = []; assert.equal((await owner.post('/api/telegram/test')).status, 200);
  assert.match(sent()[0], /Reboot Tint/); assert.equal(calls[0].json.chat_id, '-1001234567890');
  mode = 'nochat'; assert.equal((await owner.post('/api/telegram/test')).body.error, 'telegram_chat_not_found');
  mode = 'ok';
});

test('ish yozilganda navbatga tushadi va egasi uchun to\'liq xabar yuboriladi', async () => {
  calls = [];
  const win = [{ key: 'windshield', w_cm: 150, h_cm: 90, vlt: 70 }];
  const r = await master.post('/api/jobs', { car: 'Kia K5', plate: '01A123AA', tint_type_id: tintId, film_id: filmId, film_m: 3, revenue: 500000, other_expenses: 20000, note: 'Lobovoe 70%', windows: win });
  assert.equal(r.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM telegram_outbox WHERE status='pending'").get().c, 1);
  assert.equal(calls.length, 0, 'ish saqlanishi Telegram\'ni kutmasligi kerak');
  await TG.flush(db, { buildReport: buildOwnerReport });
  const msg = sent()[0];
  for (const part of ['Новая работа', 'Kia K5', 'Usta Bir', 'Лобовое 150×90 см 70%', '500 000 сум', '150 000 сум', '330 000 сум', '132 000 сум', '198 000 сум', 'Lobovoe 70%']) assert.ok(msg.includes(part), part + '\n' + msg);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM telegram_outbox WHERE status='sent'").get().c, 1);
  calls = []; await TG.flush(db, { buildReport: buildOwnerReport }); assert.equal(calls.length, 0, 'ikki marta yuborilmasin');
});

test('Telegram ishlamasa: ish saqlanadi, xabar navbatda qoladi va keyin yetkaziladi (tartib saqlanadi)', async () => {
  mode = 'down'; calls = [];
  for (const car of ['Birinchi', 'Ikkinchi']) assert.equal((await master.post('/api/jobs', { car, tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 300000 })).status, 200);
  await TG.flush(db, { buildReport: buildOwnerReport });
  let rows = db.prepare("SELECT status, attempts, error, next_try FROM telegram_outbox WHERE status='pending' ORDER BY id").all();
  assert.equal(rows.length, 2); assert.equal(rows[0].attempts, 1); assert.equal(rows[1].attempts, 0); assert.equal(rows[0].error, 'telegram_error'); assert.ok(rows[0].next_try > Date.now());
  assert.equal(calls.length, 1, 'xatodan keyin Telegram\'ni bosmaymiz');
  await TG.flush(db, { buildReport: buildOwnerReport }); assert.equal(calls.length, 1, 'kutish vaqti tugamaguncha qayta urinilmaydi');
  assert.match((await owner.get('/api/telegram')).body.last_error, /telegram_error/);
  mode = 'ok'; calls = [];
  await owner.put('/api/telegram', { notify_jobs: true }); // sozlama tuzatilsa, kutish bekor
  await TG.flush(db, { buildReport: buildOwnerReport });
  const texts = sent(); assert.equal(texts.length, 2); assert.ok(texts[0].includes('Birinchi') && texts[1].includes('Ikkinchi'));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM telegram_outbox WHERE status='pending'").get().c, 0);
});

test('429: Telegram bergan kutish vaqti hisobga olinadi', async () => {
  mode = 'rate'; await master.post('/api/jobs', { car: 'Rate', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 300000 });
  const before = Date.now(); await TG.flush(db, { buildReport: buildOwnerReport });
  const r = db.prepare("SELECT next_try, error FROM telegram_outbox WHERE status='pending'").get();
  assert.equal(r.error, 'telegram_rate'); assert.ok(r.next_try >= before + 7000 - 50);
  mode = 'ok'; db.prepare('UPDATE telegram_outbox SET next_try=0').run(); await TG.flush(db, { buildReport: buildOwnerReport });
});

test('bekor qilish (storno) xabari', async () => {
  const id = (await master.post('/api/jobs', { car: 'Xato', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 400000 })).body.job.id;
  await TG.flush(db, { buildReport: buildOwnerReport }); calls = [];
  assert.equal((await owner.post(`/api/jobs/${id}/reverse`, { reason: 'Noto\'g\'ri summa' })).status, 200);
  await TG.flush(db, { buildReport: buildOwnerReport });
  assert.match(sent()[0], /↩️ Работа отменена #\d+[\s\S]*Xato[\s\S]*Причина: Noto'g'ri summa/); assert.ok(sent()[0].includes('−'), 'manfiy summalar');
});

test('bildirishnoma o\'chiq bo\'lsa — navbatga tushmaydi', async () => {
  await owner.put('/api/telegram', { notify_jobs: false }); const n = db.prepare('SELECT COUNT(*) c FROM telegram_outbox').get().c; calls = [];
  await master.post('/api/jobs', { car: 'Jim', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 300000 });
  assert.equal(db.prepare('SELECT COUNT(*) c FROM telegram_outbox').get().c, n);
  await owner.put('/api/telegram', { notify_jobs: true });
});

test('chatni aniqlash: bot\'ga yozilgan oxirgi xabardan', async () => {
  await owner.put('/api/telegram', { chat_id: '' });
  updates = []; assert.equal((await owner.post('/api/telegram/detect')).body.error, 'telegram_no_updates');
  updates = [{ update_id: 1, message: { chat: { id: 111, first_name: 'Eski' } } }, { update_id: 2, message: { chat: { id: 987654321, first_name: 'Ziyobek', last_name: 'X' } } }];
  const r = await owner.post('/api/telegram/detect'); assert.equal(r.status, 200); assert.equal(r.body.chat_id, '987654321'); assert.equal(r.body.chat_title, 'Ziyobek X');
  updates = [{ update_id: 3, channel_post: { chat: { id: -1009998887776, title: 'Reboot kanal' } } }]; assert.equal((await owner.post('/api/telegram/detect')).body.chat_id, '-1009998887776');
});

test('Excel hisobot: hujjat sifatida yuboriladi, to\'liq (egasi) hisobot', async () => {
  calls = []; assert.equal((await owner.post('/api/telegram/report')).status, 200);
  const c = calls.find((x) => x.method === 'sendDocument'); assert.ok(c, 'sendDocument chaqirilmadi');
  assert.match(c.ct, /multipart\/form-data/); const body = c.raw.toString('latin1');
  assert.match(body, /name="chat_id"[\s\S]*-1009998887776/); assert.match(body, /filename="report_\d{4}-\d{2}-01_\d{4}-\d{2}-\d{2}\.xlsx"/); assert.ok(body.includes('PK'), 'xlsx (zip) mazmuni yo\'q');
});

test('kunlik hisobot: mahalliy 21:00 dan keyin, kuniga bir marta', async () => {
  await owner.put('/api/telegram', { daily_excel: true, daily_backup: false, chat_id: '-1001234567890' }); // nusxa alohida testda (backup.test.js)
  const at = (iso) => new Date(iso); // Asia/Tashkent = UTC+5
  calls = []; await TG.tick(db, { now: at('2026-11-28T14:00:00Z'), buildReport: buildOwnerReport }); // 19:00 mahalliy
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 0);
  await TG.tick(db, { now: at('2026-11-28T16:30:00Z'), buildReport: buildOwnerReport }); // 21:30
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 1);
  await TG.tick(db, { now: at('2026-11-28T18:00:00Z'), buildReport: buildOwnerReport }); // 23:00 — yana emas
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 1);
  await TG.tick(db, { now: at('2026-11-29T17:00:00Z'), buildReport: buildOwnerReport }); // ertasi kuni
  assert.equal(calls.filter((c) => c.method === 'sendDocument').length, 2);
});

test('noto\'g\'ri token: aniq xato; o\'chirish hamma narsani tozalaydi', async () => {
  const keep = TG.config(db).token;
  db.prepare("UPDATE settings SET value=? WHERE key='tg_token'").run('999999999:' + 'Z'.repeat(35));
  assert.equal((await owner.post('/api/telegram/test')).body.error, 'telegram_unauthorized');
  db.prepare("UPDATE settings SET value=? WHERE key='tg_token'").run(keep);
  const r = await owner.put('/api/telegram', { clear: true });
  assert.equal(r.body.configured, false); assert.equal(r.body.has_token, false); assert.equal((await owner.post('/api/telegram/test')).body.error, 'telegram_not_configured');
});

test('barcha Telegram xato kodlari tarjima qilingan', () => {
  global.window = {}; delete require.cache[require.resolve('../public/i18n.js')]; require('../public/i18n.js');
  for (const c of TG.ERROR_CODES) for (const l of ['ru', 'uz', 'en']) assert.ok(global.window.I18N[l]['err.' + c], `${l}:err.${c}`);
});
