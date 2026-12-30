'use strict';
// Mijozlar uchun Telegram-bot: egasining bildirishnoma boti (lib/telegram.js)dan ALOHIDA, o'z tokeni bilan.
// Mijoz botga yozadi -> telefonini ulashadi -> ro'yxatga yozilishi yoki o'z ishlari/garantiyasini ko'rishi mumkin.
// Yozishmalar holatsiz: har bosilgan tugma o'zining to'liq ma'lumotini callback_data ichida olib yuradi.
const { getSetting, setSetting } = require('./db');
const { tgCall, TgError, localNow } = require('./telegram');
const PUSH = require('./push');

const SERVICES = [
  { key: 'tint', ru: '🚗 Тонировка', uz: '🚗 Tonirovka' },
  { key: 'ppf', ru: '🛡 Бронеплёнка (PPF)', uz: '🛡 Bronplyonka (PPF)' },
  { key: 'polish', ru: '✨ Полировка', uz: '✨ Polirovka' },
  { key: 'ceramic', ru: '💎 Керамика', uz: '💎 Keramika' },
  { key: 'dryclean', ru: '🧼 Химчистка', uz: '🧼 Ximchistka' },
];
const SLOTS = Array.from({ length: 12 }, (_, i) => String(9 + i).padStart(2, '0') + ':00'); // 09:00 dan 20:00 gacha, har soatda
const WEEKDAYS = { ru: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], uz: ['yak', 'dush', 'sesh', 'chor', 'pay', 'juma', 'shan'] };
const MONTHS = { ru: ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'], uz: ['yan', 'fev', 'mar', 'apr', 'may', 'iyun', 'iyul', 'avg', 'sen', 'okt', 'noy', 'dek'] };
const bi = (ru, uz) => `${ru}\n${uz}`;

function config(db) { return { token: getSetting(db, 'cb_token') || '' }; }
const ready = (c) => !!c.token;
function publicConfig(db) {
  const c = config(db);
  const chats = db.prepare('SELECT COUNT(DISTINCT chat_id) c FROM client_tg').get().c;
  const bookings = db.prepare("SELECT COUNT(*) c FROM appointments WHERE note LIKE '📲 Заявка из Telegram-бота:%'").get().c;
  return { configured: ready(c), has_token: !!c.token, token_hint: c.token ? '…' + c.token.slice(-4) : '', username: getSetting(db, 'cb_username') || '', chats, bookings };
}

// Telefon: Telegram contact.phone_number odatda "+" siz keladi; clients.phone bazada "+<raqamlar>" shaklida
function normPhone(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length >= 9 && d.length <= 15) return '+' + (d.length === 9 ? '998' + d : d);
  return '';
}
function addDays(dateStr, n) { const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function dayLabel(dateStr, today, lang) {
  if (dateStr === today) return lang === 'uz' ? 'Bugun' : 'Сегодня';
  if (dateStr === addDays(today, 1)) return lang === 'uz' ? 'Ertaga' : 'Завтра';
  const d = new Date(dateStr + 'T00:00:00Z');
  return `${WEEKDAYS[lang][d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[lang][d.getUTCMonth()]}`;
}

async function sendMessage(token, chatId, text, reply_markup) {
  try { await tgCall(token, 'sendMessage', { chat_id: chatId, text, reply_markup, parse_mode: undefined }); }
  catch (e) { if (!(e instanceof TgError)) throw e; } // mijozga yetib bormasa ham server tik turadi
}
async function answerCb(token, id, text) {
  try { await tgCall(token, 'answerCallbackQuery', { callback_query_id: id, text }); } catch { /* muhim emas */ }
}

function linkRow(db, chatId) { return db.prepare('SELECT * FROM client_tg WHERE chat_id=?').get(chatId); }
function clientByPhone(db, phone) { return db.prepare('SELECT * FROM clients WHERE phone=?').get(phone); }

function askContactKeyboard(lang) {
  const btn = lang === 'uz' ? '📱 Raqamni yuborish' : '📱 Отправить номер';
  return { keyboard: [[{ text: btn, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true };
}
function mainMenu(hasClient) {
  const rows = [[{ text: '📅 Записаться / Yozilish', callback_data: 'menu:book' }]];
  rows.push([{ text: '🗓 Мои записи / Yozuvlarim', callback_data: 'menu:myappts' }]);
  if (hasClient) rows.push([{ text: '📋 Мои работы / Ishlarim', callback_data: 'menu:status' }]);
  rows.push([{ text: '⭐ Отзывы / Fikrlar', callback_data: 'menu:reviews' }]);
  rows.push([{ text: '📍 Контакты / Kontaktlar', callback_data: 'menu:contacts' }]);
  return { inline_keyboard: rows };
}
// Bitta vaqt slotiga nechta ish parallel bo'lishi mumkin — faol ustalar soniga qarab (kamida 1)
// Bitta vaqt slotiga — bitta yozuv (bot qaysi usta bo'shligini bilmaydi, shuning uchun ortiqcha band qilmasligi kerak)
function freeSlots(db, date) {
  const taken = db.prepare("SELECT DISTINCT substr(starts_at,12) t FROM appointments WHERE substr(starts_at,1,10)=? AND status!='cancelled'").all(date).map((r) => r.t);
  return SLOTS.filter((t) => !taken.includes(t));
}
function contactsText(db) {
  const addr = (getSetting(db, 'studio_address') || '').trim();
  const phone = (getSetting(db, 'studio_phone') || '').trim();
  const tg = (getSetting(db, 'studio_qr_url') || '').trim();
  const lines = [bi('📍 Reboot Autotuning', '')];
  if (addr) lines.push(addr);
  if (phone) lines.push(`☎️ ${phone}`);
  if (tg) lines.push(`✈️ ${tg}`);
  if (!addr && !phone && !tg) lines.push(bi('Контакты уточняются — скоро добавим.', 'Kontaktlar hali kiritilmagan.'));
  return lines.filter(Boolean).join('\n');
}

async function handleMessage(db, token, msg) {
  const chatId = String(msg.chat.id);
  if (msg.contact) {
    if (String(msg.contact.user_id || '') && String(msg.from.id) !== String(msg.contact.user_id)) return; // boshqa odamning kontaktini yubormasin
    const phone = normPhone(msg.contact.phone_number);
    if (!phone) return sendMessage(token, chatId, bi('Не получилось распознать номер. Попробуйте ещё раз.', "Raqamni aniqlab bo'lmadi. Qayta urinib ko'ring."));
    const cl = clientByPhone(db, phone);
    db.prepare('INSERT INTO client_tg(chat_id,client_id,phone,created_at) VALUES(?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET client_id=excluded.client_id, phone=excluded.phone')
      .run(chatId, cl?.id ?? null, phone, new Date().toISOString());
    return sendMessage(token, chatId, bi('Спасибо! Чем могу помочь?', 'Rahmat! Nima bilan yordam bera olaman?'), mainMenu(!!cl));
  }
  if (msg.text === '/start' || !linkRow(db, chatId)) {
    return sendMessage(token, chatId,
      bi('Здравствуйте! Это бот студии Reboot Autotuning. Чтобы продолжить, поделитесь номером телефона.',
        "Assalomu alaykum! Bu Reboot Autotuning studiyasi boti. Davom etish uchun telefon raqamingizni ulashing."),
      askContactKeyboard('ru'));
  }
  const link = linkRow(db, chatId);
  if (link?.pending_appointment_id && msg.text) {
    const apId = link.pending_appointment_id;
    const ap = db.prepare("SELECT * FROM appointments WHERE id=? AND phone=? AND status='new'").get(apId, link.phone);
    db.prepare('UPDATE client_tg SET pending_appointment_id=NULL WHERE chat_id=?').run(chatId);
    if (!ap) return sendMessage(token, chatId, bi('Эта запись уже не актуальна.', 'Bu yozuv endi dolzarb emas.'), mainMenu(!!link.client_id));
    const note = `${ap.note || ''}${ap.note ? ' | ' : ''}Пожелание клиента: ${msg.text}`.slice(0, 500);
    db.prepare('UPDATE appointments SET note=? WHERE id=?').run(note, apId);
    notifyStaff(db, { ...ap, note }, false, true);
    return sendMessage(token, chatId, bi('Записали, спасибо! Учтём.', "Yozib oldik, rahmat! Hisobga olamiz."), mainMenu(!!link.client_id));
  }
  // boshqa matnli xabarlar: menyuga qaytaramiz
  return sendMessage(token, chatId, bi('Выберите в меню:', 'Menyudan tanlang:'), mainMenu(!!link?.client_id));
}

// Yangi bron / bekor qilish / izoh qo'shilishi: egasi va barcha faol ustalarga push ("umumiy" yozuv — kim ko'rsa, o'zi oladi)
function notifyStaff(db, ap, cancelled = false, noted = false) {
  const ids = db.prepare("SELECT id FROM users WHERE role IN ('owner','master') AND active=1 AND deleted_at IS NULL").all().map((x) => x.id);
  const body = [ap.car, `${ap.starts_at.slice(0, 10)} ${ap.starts_at.slice(11)}`, ap.service, ap.phone, noted ? ap.note : ''].filter(Boolean).join(' · ');
  const title = cancelled ? '❌ Клиент отменил запись (бот)' : noted ? '💬 Клиент добавил пожелание (бот)' : '📲 Запись из Telegram-бота';
  for (const id of ids) PUSH.notifyUser(db, id, { title, body, url: '/#/appointments', tag: 'cb-new' }).catch(() => {});
}
function jobsForClient(db, clientId, limit = 5) {
  return db.prepare('SELECT id, work_date, car, tint_name, windows FROM jobs WHERE client_id=? AND kind=\'work\' ORDER BY work_date DESC, id DESC LIMIT ?').all(clientId, limit);
}
function warrantyText(db, job) {
  let windows = []; try { windows = JSON.parse(job.windows || '[]'); } catch { /* bo'sh */ }
  const winNames = { front: 'Лобовое / Old oyna', rear: 'Заднее / Orqa oyna', front_side: 'Передние боковые / Old yon', rear_side: 'Задние боковые / Orqa yon', full: "Полная / To'liq", roof: 'Крыша / Tom', atermal: 'Атермал' };
  const list = windows.map((w) => winNames[w.key] || w.key).join(', ') || job.tint_name || '—';
  const terms = getSetting(db, 'warranty_text') || '';
  return [
    bi(`🚗 ${job.car}`, ''), '',
    bi(`Дата работы: ${job.work_date}`, `Ish sanasi: ${job.work_date}`),
    bi(`Выполнено: ${list}`, `Bajarildi: ${list}`), '',
    terms || bi('Мы в Reboot Autotuning уверены в качестве своей работы: используем только проверенные материалы и всё делаем аккуратно, руками мастера с опытом 5+ лет. Если по работе возникнут вопросы — просто напишите нам, разберёмся и поможем.',
      "Biz Reboot Autotuning'da o'z ishimizga ishonamiz: faqat sinovdan o'tgan materiallar bilan, 5 yildan ortiq tajribaga ega usta qo'li bilan ishlaymiz. Ish bo'yicha savol tug'ilsa — bizga yozing, albatta yordam beramiz."),
  ].filter(Boolean).join('\n');
}

async function handleCallback(db, token, cb) {
  const chatId = String(cb.message.chat.id); const data = cb.data || '';
  await answerCb(token, cb.id);
  const link = linkRow(db, chatId);
  const [kind, ...rest] = data.split(':');
  if (kind === 'menu' && rest[0] === 'book') {
    const rows = SERVICES.map((s) => [{ text: s.ru, callback_data: `svc:${s.key}` }]);
    return sendMessage(token, chatId, bi('Какая услуга?', 'Qaysi xizmat?'), { inline_keyboard: rows });
  }
  if (kind === 'menu' && rest[0] === 'contacts') {
    return sendMessage(token, chatId, contactsText(db));
  }
  if (kind === 'menu' && rest[0] === 'reviews') {
    const url = (getSetting(db, 'review_url') || '').trim();
    const tg = (getSetting(db, 'studio_qr_url') || '').trim();
    const lines = [];
    if (url) lines.push(bi('⭐ Отзывы о нас:', 'Biz haqimizda fikrlar:'), url);
    if (tg) lines.push(bi('📷 Примеры наших работ:', 'Ishlarimiz namunalari:'), tg);
    if (!lines.length) lines.push(bi('Скоро добавим.', "Tez orada qo'shamiz."));
    return sendMessage(token, chatId, lines.join('\n'));
  }
  if (kind === 'menu' && rest[0] === 'myappts') {
    if (!link?.phone) return sendMessage(token, chatId, bi('Сначала поделитесь номером телефона (/start).', "Avval telefon raqamingizni ulashing (/start)."));
    const list = db.prepare("SELECT * FROM appointments WHERE phone=? AND status='new' ORDER BY starts_at").all(link.phone);
    if (!list.length) return sendMessage(token, chatId, bi('У вас нет предстоящих записей.', "Sizda kelayotgan yozuvlar yo'q."));
    const rows = list.map((a) => [{ text: `❌ ${a.starts_at.slice(0, 10)} ${a.starts_at.slice(11)} · ${a.service}`, callback_data: `cancel:${a.id}` }]);
    return sendMessage(token, chatId, bi('Ваши записи. Нажмите, чтобы отменить:', 'Yozuvlaringiz. Bekor qilish uchun bosing:'), { inline_keyboard: rows });
  }
  if (kind === 'cancel') {
    const apId = Number(rest[0]);
    const ap = link?.phone ? db.prepare("SELECT * FROM appointments WHERE id=? AND phone=? AND status='new'").get(apId, link.phone) : null;
    if (!ap) return sendMessage(token, chatId, bi('Запись не найдена или уже не актуальна.', "Yozuv topilmadi yoki allaqachon o'zgargan."));
    db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(apId);
    db.prepare('INSERT INTO audit_log(ts,user_id,username,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?,?,?)')
      .run(new Date().toISOString(), null, 'Telegram-бот', 'appointment_cancel', 'appointment', apId, JSON.stringify({ starts_at: ap.starts_at, service: ap.service, phone: ap.phone }), '');
    notifyStaff(db, ap, true);
    return sendMessage(token, chatId, bi('Запись отменена.', 'Yozuv bekor qilindi.'));
  }
  if (kind === 'menu' && rest[0] === 'status') {
    if (!link?.client_id) return sendMessage(token, chatId, bi('Мы вас ещё не нашли в нашей базе. Запишитесь на первую работу — после неё здесь появится история.', "Sizni bazamizdan hali topmadik. Birinchi ishga yoziling — shundan keyin bu yerda tarix paydo bo'ladi."));
    const jobs = jobsForClient(db, link.client_id);
    if (!jobs.length) return sendMessage(token, chatId, bi('Пока нет завершённых работ.', "Hali tugallangan ish yo'q."));
    const rows = jobs.map((j) => [{ text: `${j.work_date} · ${j.car}`, callback_data: `warranty:${j.id}` }]);
    return sendMessage(token, chatId, bi('Ваши работы:', 'Sizning ishlaringiz:'), { inline_keyboard: rows });
  }
  if (kind === 'warranty') {
    const jobId = Number(rest[0]);
    const job = link?.client_id ? db.prepare('SELECT * FROM jobs WHERE id=? AND client_id=?').get(jobId, link.client_id) : null;
    if (!job) return sendMessage(token, chatId, bi('Работа не найдена.', 'Ish topilmadi.'));
    return sendMessage(token, chatId, warrantyText(db, job));
  }
  if (kind === 'svc') {
    const svcKey = rest[0]; const { date: today } = localNow(db);
    const rows = []; for (let i = 0; i < 7; i++) { const d = addDays(today, i); rows.push([{ text: `${dayLabel(d, today, 'ru')} (${dayLabel(d, today, 'uz')})`, callback_data: `day:${svcKey}:${d}` }]); }
    return sendMessage(token, chatId, bi('Выберите день:', 'Kunni tanlang:'), { inline_keyboard: rows });
  }
  if (kind === 'day') {
    const [svcKey, date] = rest;
    const free = freeSlots(db, date);
    if (!free.length) return sendMessage(token, chatId, bi('На этот день свободных мест нет. Выберите другой день.', "Bu kunga bo'sh joy yo'q. Boshqa kunni tanlang."));
    const rows = []; for (let i = 0; i < free.length; i += 3) rows.push(free.slice(i, i + 3).map((t) => ({ text: t, callback_data: `time:${svcKey}:${date}:${t}` })));
    return sendMessage(token, chatId, bi('Выберите время:', 'Vaqtni tanlang:'), { inline_keyboard: rows });
  }
  if (kind === 'time') {
    const [svcKey, date, ...timeParts] = rest; const time = timeParts.join(':'); // vaqt o'zi ":" bilan yoziladi (masalan 09:00)
    if (!freeSlots(db, date).includes(time)) return sendMessage(token, chatId, bi('Это время уже заняли, пока вы выбирали. Выберите другое.', "Bu vaqtni siz tanlayotganda band qilishdi. Boshqasini tanlang."));
    const svc = SERVICES.find((s) => s.key === svcKey);
    const phone = link?.phone || '';
    const ownerId = db.prepare("SELECT id FROM users WHERE role='owner' AND deleted_at IS NULL ORDER BY id LIMIT 1").get()?.id;
    if (!ownerId) return;
    const note = `📲 Заявка из Telegram-бота: ${svc ? svc.ru : svcKey}`;
    const startsAt = `${date}T${time}`;
    const serviceLabel = svc ? svc.ru : svcKey;
    const id = Number(db.prepare('INSERT INTO appointments(master_id,starts_at,car,plate,phone,service,price,note,created_by,created_at) VALUES(NULL,?,?,?,?,?,0,?,?,?)')
      .run(startsAt, '', '', phone, serviceLabel, note, ownerId, new Date().toISOString()).lastInsertRowid);
    db.prepare('INSERT INTO audit_log(ts,user_id,username,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?,?,?)')
      .run(new Date().toISOString(), null, 'Telegram-бот', 'appointment_create', 'appointment', id, JSON.stringify({ starts_at: startsAt, service: serviceLabel, phone }), '');
    notifyStaff(db, { starts_at: startsAt, service: serviceLabel, phone });
    db.prepare('UPDATE client_tg SET pending_appointment_id=? WHERE chat_id=?').run(id, chatId);
    await sendMessage(token, chatId, bi(`Заявка принята на ${dayLabel(date, localNow(db).date, 'ru')}, ${time}. Мы позвоним и подтвердим запись.`, `${dayLabel(date, localNow(db).date, 'uz')}, ${time}ga arizangiz qabul qilindi. Qo'ng'iroq qilib, yozuvni tasdiqlaymiz.`));
    await sendMessage(token, chatId, `${bi('Если возникнут вопросы:', "Savollar bo'lsa:")}\n${contactsText(db)}`);
    return sendMessage(token, chatId,
      bi('Есть пожелания по времени или комментарий для мастера? Напишите сообщением — передадим. Или нажмите «Пропустить».',
        "Vaqt bo'yicha istak yoki usta uchun izoh bormi? Xabar yozing — yetkazamiz. Yoki «O'tkazib yuborish»ni bosing."),
      { inline_keyboard: [[{ text: 'Пропустить / Oʻtkazib yuborish', callback_data: `note:skip:${id}` }]] });
  }
  if (kind === 'note' && rest[0] === 'skip') {
    db.prepare('UPDATE client_tg SET pending_appointment_id=NULL WHERE chat_id=? AND pending_appointment_id=?').run(chatId, Number(rest[1]));
    return sendMessage(token, chatId, bi('Хорошо, без комментария.', 'Yaxshi, izohsiz.'));
  }
}

// Ertangi tasdiqlangan yozuvlarga kechqurundan (mahalliy 18:00) boshlab bir martagina eslatma yuboriladi
async function sendDayBeforeReminders(db, token, now = new Date()) {
  const { date, hour } = localNow(db, now);
  if (hour < 18) return;
  const tomorrow = addDays(date, 1);
  const due = db.prepare(`SELECT a.* FROM appointments a WHERE substr(a.starts_at,1,10)=? AND a.status='new'
    AND NOT EXISTS (SELECT 1 FROM cb_reminders r WHERE r.appointment_id = a.id)`).all(tomorrow);
  for (const ap of due) {
    const link = ap.phone ? db.prepare('SELECT chat_id FROM client_tg WHERE phone=?').get(ap.phone) : null;
    if (link) await sendMessage(token, link.chat_id, bi(`Напоминаем: завтра, ${ap.starts_at.slice(11)}, ждём вас в Reboot Autotuning (${ap.service}).`, `Eslatma: ertaga, soat ${ap.starts_at.slice(11)}, Reboot Autotuning'da sizni kutamiz (${ap.service}).`));
    db.prepare('INSERT INTO cb_reminders(appointment_id, sent_at) VALUES(?,?)').run(ap.id, new Date().toISOString());
  }
}

async function tick(db, { now = new Date() } = {}) {
  const c = config(db); if (!ready(c)) return;
  let offset = Number(getSetting(db, 'cb_offset') || 0);
  let updates;
  try { updates = await tgCall(c.token, 'getUpdates', { offset: offset || undefined, limit: 50, timeout: 0, allowed_updates: ['message', 'callback_query'] }); }
  catch (e) { if (e instanceof TgError) return; throw e; }
  for (const u of updates) {
    try {
      if (u.callback_query) await handleCallback(db, c.token, u.callback_query);
      else if (u.message) await handleMessage(db, c.token, u.message);
    } catch (e) { console.error('clientbot update:', e.message); }
    offset = u.update_id + 1;
  }
  if (updates.length) setSetting(db, 'cb_offset', String(offset));
  try { await sendDayBeforeReminders(db, c.token, now); } catch (e) { console.error('clientbot reminders:', e.message); }
}

function startWorker(db) {
  const t = setInterval(() => tick(db).catch((e) => console.error('clientbot tick:', e.code || e.message)), 3000);
  t.unref();
  return { stop: () => clearInterval(t) };
}

// Eski mijozlarga rassılka: botga ulangan barcha chatlarga bitta matn. Telegram cheklovidan qochish uchun xabarlar orasida kichik kutish.
async function broadcast(db, text, { delayMs = 60 } = {}) {
  const c = config(db); if (!ready(c)) return { sent: 0, failed: 0, total: 0 };
  const rows = db.prepare('SELECT DISTINCT chat_id FROM client_tg').all();
  let sent = 0, failed = 0;
  for (const { chat_id } of rows) {
    try { await tgCall(c.token, 'sendMessage', { chat_id, text, reply_markup: undefined, parse_mode: undefined }); sent++; }
    catch (e) { if (e instanceof TgError) failed++; else throw e; }
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { sent, failed, total: rows.length };
}

module.exports = { config, ready, publicConfig, normPhone, tick, startWorker, broadcast, SERVICES };
