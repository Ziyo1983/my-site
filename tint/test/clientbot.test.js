'use strict';
// Mijozlar uchun Telegram-bot: egasining bildirishnoma botidan ALOHIDA soxta server orqali tekshiriladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const CB = require('../lib/clientbot');

const TOKEN = '987654321:' + 'ZyXwVuTsRqPoNmLkJiHgFeDcBa987654'; // soxta
let mock, mockUrl, calls = [], updates = [];
let base, srv, db;

test.before(async () => {
  mock = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const raw = Buffer.concat(chunks); const method = req.url.split('/').pop();
      const json = req.headers['content-type']?.includes('json') ? JSON.parse(raw.toString() || '{}') : null;
      calls.push({ method, json });
      const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (!req.url.startsWith(`/bot${TOKEN}/`)) return send(401, { ok: false, description: 'Unauthorized' });
      if (method === 'getMe') return send(200, { ok: true, result: { id: 1, is_bot: true, username: 'RebootClientTestBot' } });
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
let filmId, tintId;
const sentTexts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.json.text);
let uid = 1;
const push = (u) => { updates.push({ update_id: uid++, ...u }); };

test('tayyorgarlik: egasi, plyonka', async () => {
  await owner.post('/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  filmId = (await owner.post('/api/films', { name: 'Carbon', kind: 'Carbon', width_mm: 1520, roll_length_m: 30, roll_price: 1500000, rolls: 2 })).body.film.id;
  tintId = (await owner.get('/api/meta')).body.tint_types[0].id;
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
});

test('token saqlanadi, getMe orqali username olinadi', async () => {
  const r = await owner.put('/api/clientbot', { token: TOKEN });
  assert.equal(r.status, 200);
  assert.equal(r.body.configured, true);
  assert.equal(r.body.username, 'RebootClientTestBot');
  const g = await owner.get('/api/clientbot');
  assert.equal(g.body.has_token, true);
});

test('/start -> raqam so\'raladi; kontakt -> menyu', async () => {
  calls.length = 0;
  push({ message: { message_id: 1, chat: { id: 555 }, from: { id: 555 }, text: '/start' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /телефона/);

  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 2, chat: { id: 555 }, from: { id: 555 }, contact: { phone_number: '998901234567', user_id: 555 } } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Чем могу помочь/);
  const link = db.prepare('SELECT * FROM client_tg WHERE chat_id=?').get('555');
  assert.equal(link.phone, '+998901234567');
  assert.equal(link.client_id, null); // bazada bunday mijoz hali yo'q
});

test('yozilish oqimi: xizmat -> kun -> vaqt -> appointment yaratiladi', async () => {
  await owner.put('/api/settings', { studio_address: 'г. Ташкент, ул. Тестовая, 1', studio_phone: '+998334838383', studio_qr_url: 'https://t.me/Rebootauto' });

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb1', message: { chat: { id: 555 } }, data: 'menu:book' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Какая услуга/);

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb2', message: { chat: { id: 555 } }, data: 'svc:tint' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Выберите день/);

  const today = (await owner.get('/api/meta')).body.today || new Date().toISOString().slice(0, 10);
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb3', message: { chat: { id: 555 } }, data: `day:tint:${today}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Выберите время/);
  const timeButtons = calls.find((c) => c.method === 'sendMessage').json.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.deepEqual(timeButtons, ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00']);

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb4', message: { chat: { id: 555 } }, data: `time:tint:${today}:09:00` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Заявка принята/);
  assert.match(sentTexts()[1], /Тестовая, 1/);
  assert.match(sentTexts()[1], /\+998334838383/);
  assert.match(sentTexts()[1], /t\.me\/Rebootauto/);
  assert.equal((sentTexts()[1].match(/\+998334838383/g) || []).length, 1, 'telefon faqat bir marta chiqishi kerak');
  assert.match(sentTexts()[2], /пожелания/);

  const ap = db.prepare("SELECT * FROM appointments WHERE phone='+998901234567'").get();
  assert.ok(ap, 'appointment yaratilishi kerak');
  assert.equal(ap.starts_at, `${today}T09:00`);
  assert.equal(ap.status, 'new');
  assert.match(ap.note, /Telegram/);
  assert.equal(ap.phone, '+998901234567');
  const audit = db.prepare("SELECT * FROM audit_log WHERE entity='appointment' AND entity_id=?").get(ap.id);
  assert.ok(audit, 'audit yozuvi bo\'lishi kerak');

  const pending = db.prepare('SELECT pending_appointment_id FROM client_tg WHERE chat_id=?').get('555');
  assert.equal(pending.pending_appointment_id, ap.id);
});

test('yozilgandan keyin erkin matn bilan pozilama/izoh yoziladi va appointment.note ga qo\'shiladi', async () => {
  const ap = db.prepare("SELECT * FROM appointments WHERE phone='+998901234567'").get();
  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 30, chat: { id: 555 }, from: { id: 555 }, text: 'Можно пораньше, если получится' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Учтём|Записали/);
  const ap2 = db.prepare('SELECT note, status FROM appointments WHERE id=?').get(ap.id);
  assert.match(ap2.note, /Пожелание клиента: Можно пораньше/);
  const pending = db.prepare('SELECT pending_appointment_id FROM client_tg WHERE chat_id=?').get('555');
  assert.equal(pending.pending_appointment_id, null, 'izoh yozilgandan keyin kutish holati tozalanishi kerak');

  // Endi oddiy matn yuborsa - izoh sifatida emas, menyuga qaytaradi (kutish holati yo'q)
  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 31, chat: { id: 555 }, from: { id: 555 }, text: 'salom' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /меню/);
});

test('yozilgandan keyin "Пропустить" bosilsa - izohsiz, kutish holati tozalanadi', async () => {
  const today = (await owner.get('/api/meta')).body.today || new Date().toISOString().slice(0, 10);
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbn1', message: { chat: { id: 555 } }, data: `time:tint:${today}:10:00` } });
  await CB.tick(db);
  const apId = db.prepare('SELECT pending_appointment_id FROM client_tg WHERE chat_id=?').get('555').pending_appointment_id;
  assert.ok(apId);

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbn2', message: { chat: { id: 555 } }, data: `note:skip:${apId}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /без комментария/);
  const pending = db.prepare('SELECT pending_appointment_id FROM client_tg WHERE chat_id=?').get('555');
  assert.equal(pending.pending_appointment_id, null);
});

test('statuslar/tarix: faqat o\'z ishini ko\'radi, boshqa mijoznikini olmaydi', async () => {
  // Ikkita mijoz: 555 (hali job yo'q) va yangi 777 (jobi bor)
  const j1 = await master.post('/api/jobs', { car: 'Nexia 3', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 100000, client_phone: '998907654321' });
  assert.equal(j1.status, 200, JSON.stringify(j1.body));
  const j2 = await master.post('/api/jobs', { car: 'BYD Han', tint_type_id: tintId, film_id: filmId, film_m: 1, revenue: 200000, client_phone: '998901111111' });
  assert.equal(j2.status, 200, JSON.stringify(j2.body));

  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 3, chat: { id: 777 }, from: { id: 777 }, contact: { phone_number: '998907654321', user_id: 777 } } });
  await CB.tick(db);
  const link = db.prepare('SELECT * FROM client_tg WHERE chat_id=?').get('777');
  assert.ok(link.client_id, 'mijoz topilishi kerak');

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb5', message: { chat: { id: 777 } }, data: 'menu:status' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Ваши работы/);
  const row = db.prepare("SELECT id FROM jobs WHERE car='Nexia 3'").get();

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb6', message: { chat: { id: 777 } }, data: `warranty:${row.id}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Nexia 3/);
  assert.match(sentTexts()[0], /Reboot Autotuning уверены в качестве/); // standart garantiya matni (warranty_text bo'sh)

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb-contacts', message: { chat: { id: 777 } }, data: 'menu:contacts' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Тестовая, 1/);
  assert.match(sentTexts()[0], /\+998334838383/);
  assert.equal((sentTexts()[0].match(/\+998334838383/g) || []).length, 1, 'telefon faqat bir marta chiqishi kerak');

  // 555 mijoz hali client_id'ga bog'lanmagan -> status so'rasa, topilmadi deyiladi
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb7', message: { chat: { id: 555 } }, data: 'menu:status' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /ещё не нашли/);

  // Boshqa mijozning (BYD Han, boshqa telefon) ishini 777 orqali so'rasa - topilmaydi
  const other = db.prepare("SELECT id FROM jobs WHERE car='BYD Han'").get();
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb8', message: { chat: { id: 777 } }, data: `warranty:${other.id}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /не найдена/);
});

test('ikki marta band qilmaslik: band slot kunlik ro\'yxatdan tushadi, bekor qilinsa qayta ochiladi', async () => {
  // Oldingi testda 555 chat bugungi 09:00ga yozilgan edi (bitta ustada sig'im = 1 -> slot to'lgan)
  const today = (await owner.get('/api/meta')).body.today || new Date().toISOString().slice(0, 10);

  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 10, chat: { id: 888 }, from: { id: 888 }, contact: { phone_number: '998909999999', user_id: 888 } } });
  await CB.tick(db);

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx1', message: { chat: { id: 888 } }, data: `day:tint:${today}` } });
  await CB.tick(db);
  const freeNow = calls.find((c) => c.method === 'sendMessage').json.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!freeNow.includes('09:00'), '09:00 band bo\'lgani uchun ro\'yxatda bo\'lmasligi kerak');

  // Eski (stale) tugma bilan baribir urinib ko'rsa ham rad etiladi
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx2', message: { chat: { id: 888 } }, data: `time:tint:${today}:09:00` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /уже заняли/);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM appointments WHERE phone='+998909999999'").get().c, 0);

  // 555 o'z yozuvini bekor qiladi
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx3', message: { chat: { id: 555 } }, data: 'menu:myappts' } });
  await CB.tick(db);
  const apRow = calls.find((c) => c.method === 'sendMessage').json.reply_markup.inline_keyboard[0][0];
  const apId = Number(apRow.callback_data.split(':')[1]);

  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx4', message: { chat: { id: 555 } }, data: `cancel:${apId}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /отменена/);
  assert.equal(db.prepare('SELECT status FROM appointments WHERE id=?').get(apId).status, 'cancelled');

  // Begona chat shu yozuvni bekor qila olmaydi (boshqa telefon raqami)
  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 11, chat: { id: 999 }, from: { id: 999 }, contact: { phone_number: '998905555555', user_id: 999 } } });
  await CB.tick(db);
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx5', message: { chat: { id: 999 } }, data: `cancel:${apId}` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /не найдена/);

  // Endi 888 xuddi shu slotga yozilishi mumkin
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbx6', message: { chat: { id: 888 } }, data: `day:tint:${today}` } });
  await CB.tick(db);
  const freeAfter = calls.find((c) => c.method === 'sendMessage').json.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(freeAfter.includes('09:00'), 'bekor qilingandan keyin 09:00 yana bo\'sh bo\'lishi kerak');
});

test('2 usta bo\'lsa ham — bitta vaqt slotiga bitta yozuv (bot qaysi usta bo\'shligini bilmaydi)', async () => {
  await owner.post('/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta2-pass-1' });
  const today = (await owner.get('/api/meta')).body.today || new Date().toISOString().slice(0, 10);

  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 20, chat: { id: 770 }, from: { id: 770 }, contact: { phone_number: '998901010101', user_id: 770 } } });
  await CB.tick(db);
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb2m1', message: { chat: { id: 770 } }, data: `time:tint:${today}:14:00` } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /Заявка принята/);

  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 21, chat: { id: 771 }, from: { id: 771 }, contact: { phone_number: '998902020202', user_id: 771 } } });
  await CB.tick(db);
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cb2m2', message: { chat: { id: 771 } }, data: `day:tint:${today}` } });
  await CB.tick(db);
  const free = calls.find((c) => c.method === 'sendMessage').json.reply_markup.inline_keyboard.flat().map((b) => b.text);
  assert.ok(!free.includes('14:00'), '2 usta bo\'lsa ham 14:00 band bo\'lishi kerak (faqat 1 yozuv ruxsat)');
});

test('otzivlar/namunalar tugmasi', async () => {
  await owner.put('/api/settings', { review_url: 'https://g.page/reboot-test' });
  calls.length = 0; updates.length = 0;
  push({ callback_query: { id: 'cbr1', message: { chat: { id: 555 } }, data: 'menu:reviews' } });
  await CB.tick(db);
  assert.match(sentTexts()[0], /g\.page\/reboot-test/);
  assert.match(sentTexts()[0], /t\.me\/Rebootauto/);
});

test('ertangi yozuvga kechqurun eslatma yuboriladi, ikki marta yubormaydi', async () => {
  const evening = new Date('2026-06-15T14:00:00Z'); // Toshkent vaqtida (UTC+5) — 15 iyun, soat 19:00
  const tomorrow = '2026-06-16';
  const ownerId = db.prepare("SELECT id FROM users WHERE role='owner'").get().id;
  const apId = Number(db.prepare("INSERT INTO appointments(master_id,starts_at,car,plate,phone,service,price,note,status,created_by,created_at) VALUES(NULL,?,?,?,?,?,0,?,?,?,?)")
    .run(`${tomorrow}T10:00`, '', '', '+998907654321', 'Тонировка', '', 'new', ownerId, new Date().toISOString()).lastInsertRowid);

  calls.length = 0; updates.length = 0;
  await CB.tick(db, { now: evening });
  assert.match(sentTexts()[0], /Напоминаем/);
  assert.match(sentTexts()[0], /10:00/);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM cb_reminders WHERE appointment_id=?').get(apId).c, 1);

  calls.length = 0;
  await CB.tick(db, { now: evening });
  assert.equal(sentTexts().length, 0, 'ikkinchi marta eslatma yuborilmasligi kerak');
});

test('offset saqlanadi, takroriy tick eski yangilanishlarni qayta ishlamaydi', async () => {
  const before = db.prepare("SELECT value FROM settings WHERE key='cb_offset'").get().value;
  calls.length = 0; updates.length = 0; // yangi update yo'q
  await CB.tick(db);
  assert.equal(sentTexts().length, 0);
  const after = db.prepare("SELECT value FROM settings WHERE key='cb_offset'").get().value;
  assert.equal(before, after);
});

test('statistika: nechta kishi botdan foydalangani va bot orqali yozuvlar soni', async () => {
  const g = await owner.get('/api/clientbot');
  const chats = db.prepare('SELECT COUNT(DISTINCT chat_id) c FROM client_tg').get().c;
  const bookings = db.prepare("SELECT COUNT(*) c FROM appointments WHERE note LIKE '📲 Заявка из Telegram-бота:%'").get().c;
  assert.equal(g.body.chats, chats); assert.ok(chats >= 5);
  assert.equal(g.body.bookings, bookings); assert.ok(bookings >= 1);
});

test('rassılka: botga ulangan barcha chatlarga bitta matn yuboriladi', async () => {
  const chatCount = db.prepare('SELECT COUNT(DISTINCT chat_id) c FROM client_tg').get().c;
  assert.ok(chatCount >= 2, 'test davomida bir nechta chat ulangan bo\'lishi kerak');
  calls.length = 0;
  const r = await owner.post('/api/clientbot/broadcast', { text: 'У нас акция на тонировку в январе!' });
  assert.equal(r.status, 200);
  assert.equal(r.body.sent, chatCount);
  assert.equal(r.body.failed, 0);
  assert.equal(r.body.total, chatCount);
  const sends = calls.filter((c) => c.method === 'sendMessage');
  assert.equal(sends.length, chatCount);
  assert.ok(sends.every((c) => c.json.text === 'У нас акция на тонировку в январе!'));
  const audit = db.prepare("SELECT * FROM audit_log WHERE action='clientbot_broadcast'").get();
  assert.ok(audit);
});

test('rassılka: bo\'sh matn rad etiladi; token yo\'q bo\'lsa ham rad etiladi', async () => {
  assert.equal((await owner.post('/api/clientbot/broadcast', { text: '' })).status, 400);
  assert.equal((await master.post('/api/clientbot/broadcast', { text: 'hi' })).status, 403);
});

test('token tozalanadi', async () => {
  const r = await owner.put('/api/clientbot', { clear: true });
  assert.equal(r.body.configured, false);
  calls.length = 0; updates.length = 0;
  push({ message: { message_id: 9, chat: { id: 999 }, from: { id: 999 }, text: '/start' } });
  await CB.tick(db); // token yo'q -> hech narsa yubormaydi
  assert.equal(sentTexts().length, 0);
});
