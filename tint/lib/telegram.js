'use strict';
// Telegram: nusxalarni egasining chatiga yuborish (xabarlar + Excel hisobot).
// - Bot tokeni KODDA EMAS: egasi sozlamalarda kiritadi, bazada saqlanadi, javoblarda qaytmaydi (faqat oxirgi 4 belgi).
// - Yuborish navbat (telegram_outbox) orqali: Telegram vaqtincha ishlamasa, xabar yo'qolmaydi va qayta uriniladi.
// - Manzil faqat api.telegram.org (sinov uchun TELEGRAM_API muhit o'zgaruvchisi) — foydalanuvchi o'zi manzil bera olmaydi.
const { getSetting, setSetting } = require('./db');
const { makeSnapshot } = require('./snapshot');

const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const apiBase = () => process.env.TELEGRAM_API || 'https://api.telegram.org';
const ERROR_CODES = ['telegram_network', 'telegram_unauthorized', 'telegram_chat_not_found', 'telegram_forbidden', 'telegram_rate', 'telegram_error', 'telegram_not_configured', 'telegram_no_updates'];

class TgError extends Error { constructor(code, retryAfter = 0) { super(code); this.code = code; this.retryAfter = retryAfter; } }

// Token yoki "https://api.telegram.org/bot<TOKEN>/..." havolasidan tokenni ajratadi
function parseToken(input) {
  const s = String(input ?? '').trim();
  const m = s.match(/bot(\d{5,}:[A-Za-z0-9_-]{30,})/);
  const tok = m ? m[1] : s;
  return TOKEN_RE.test(tok) ? tok : null;
}
// Chat ID (-100123...), @kanal yoki https://t.me/kanal
function parseChat(input) {
  const s = String(input ?? '').trim();
  const link = s.match(/^https?:\/\/t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})\/?$/);
  const v = link ? '@' + link[1] : s;
  return /^(-?\d{3,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(v) ? v : null;
}

async function tgCall(token, method, payload) {
  const isForm = typeof FormData !== 'undefined' && payload instanceof FormData;
  let res;
  try {
    res = await fetch(`${apiBase()}/bot${token}/${method}`, {
      method: 'POST', headers: isForm ? undefined : { 'Content-Type': 'application/json' },
      body: isForm ? payload : JSON.stringify(payload || {}), signal: AbortSignal.timeout(20000),
    });
  } catch { throw new TgError('telegram_network'); } // xato matniga URL (token) tushmasligi uchun asl xato yashiriladi
  let j = {}; try { j = await res.json(); } catch { /* json emas */ }
  if (res.ok && j.ok) return j.result;
  const retry = j.parameters?.retry_after || 0;
  if (res.status === 401 || res.status === 404) throw new TgError('telegram_unauthorized');
  if (res.status === 400 && /chat not found|PEER_ID_INVALID|chat_id is empty/i.test(j.description || '')) throw new TgError('telegram_chat_not_found');
  if (res.status === 403) throw new TgError('telegram_forbidden');
  if (res.status === 429) throw new TgError('telegram_rate', retry);
  throw new TgError('telegram_error', retry);
}

/* ---------- Sozlamalar ---------- */
function config(db) {
  return { token: getSetting(db, 'tg_token') || '', chat: getSetting(db, 'tg_chat') || '', notifyJobs: getSetting(db, 'tg_notify_jobs') === '1', daily: getSetting(db, 'tg_daily') === '1', backup: getSetting(db, 'tg_backup') !== '0' };
}
const ready = (c) => !!(c.token && c.chat);

function publicConfig(db) {
  const c = config(db);
  const last = db.prepare("SELECT error FROM telegram_outbox WHERE status='pending' AND error<>'' ORDER BY id DESC LIMIT 1").get();
  return {
    configured: ready(c), has_token: !!c.token, token_hint: c.token ? '…' + c.token.slice(-4) : '', chat_id: c.chat, notify_jobs: c.notifyJobs, daily_excel: c.daily, daily_backup: c.backup, last_backup: getSetting(db, 'tg_backup_last') || '',
    pending: db.prepare("SELECT COUNT(*) c FROM telegram_outbox WHERE status='pending'").get().c,
    failed: db.prepare("SELECT COUNT(*) c FROM telegram_outbox WHERE status='failed'").get().c,
    last_error: last?.error || '', last_sent_at: db.prepare("SELECT MAX(sent_at) s FROM telegram_outbox WHERE status='sent'").get().s || null,
  };
}

/* ---------- Matnlar (egasining tilida) ---------- */
const WIN = {
  ru: { windshield: 'Лобовое', front_left: 'Переднее левое', front_right: 'Переднее правое', rear_left: 'Заднее левое', rear_right: 'Заднее правое', rear_window: 'Заднее стекло', sunroof: 'Люк / крыша', other: 'Другое' },
  uz: { windshield: 'Old oyna', front_left: 'Old chap', front_right: "Old o'ng", rear_left: 'Orqa chap', rear_right: "Orqa o'ng", rear_window: 'Orqa oyna', sunroof: 'Lyuk / tom', other: 'Boshqa' },
  en: { windshield: 'Windshield', front_left: 'Front left', front_right: 'Front right', rear_left: 'Rear left', rear_right: 'Rear right', rear_window: 'Rear window', sunroof: 'Sunroof / roof', other: 'Other' },
};
const MSG = {
  ru: { cur: 'сум', m: 'м', cm: 'см', created: 'Новая работа', deleted: 'Работа удалена', reversed: 'Работа отменена', date: 'Дата', master: 'Мастер', tint: 'Тип', film: 'Плёнка', windows: 'Окна', revenue: 'Выручка', filmCost: 'Себестоимость плёнки', other: 'Другие расходы', net: 'Чистая прибыль', mShare: 'Мастеру', oShare: 'Владельцу', note: 'Что сделано', reason: 'Причина', test: '✅ Reboot Tint подключён. Сюда будут приходить копии работ и отчёты.', report: 'Отчёт', of: 'за', backup: '💾 Резервная копия базы Reboot Tint', backupHint: 'Сохраните файл. Восстановление: deploy/DEPLOY.md', backupBig: '⚠️ Копия базы слишком большая для Telegram — скачайте её в приложении: Ещё → Настройки → «Скачать копию данных».', backupNoPhotos: '⚠️ Фото машин в этом файле нет (с ними он слишком большой для Telegram). Полную копию с фото скачайте в приложении: Ещё → Настройки → «Скачать копию данных».' },
  uz: { cur: "so'm", m: 'm', cm: 'sm', created: 'Yangi ish', deleted: "Ish o'chirildi", reversed: 'Ish bekor qilindi', date: 'Sana', master: 'Usta', tint: 'Turi', film: 'Plyonka', windows: 'Oynalar', revenue: 'Tushum', filmCost: 'Plyonka tannarxi', other: 'Boshqa xarajat', net: 'Sof foyda', mShare: 'Ustaga', oShare: 'Egasiga', note: 'Nima qilindi', reason: 'Sabab', test: "✅ Reboot Tint ulandi. Bu yerga ishlar nusxalari va hisobotlar keladi.", report: 'Hisobot', of: 'davr', backup: '💾 Reboot Tint bazasining zaxira nusxasi', backupHint: 'Faylni saqlab qo\'ying. Tiklash: deploy/DEPLOY.md', backupBig: "⚠️ Baza nusxasi Telegram uchun juda katta — ilovadan yuklab oling: Yana → Sozlamalar → «Ma'lumot nusxasini yuklab olish».", backupNoPhotos: "⚠️ Bu faylda mashina suratlari yo'q (ular bilan Telegram uchun juda katta). Suratlar bilan to'liq nusxani ilovadan yuklab oling: Yana → Sozlamalar → «Ma'lumot nusxasini yuklab olish»." },
  en: { cur: 'UZS', m: 'm', cm: 'cm', created: 'New job', deleted: 'Job deleted', reversed: 'Job reversed', date: 'Date', master: 'Master', tint: 'Type', film: 'Film', windows: 'Windows', revenue: 'Revenue', filmCost: 'Film cost', other: 'Other expenses', net: 'Net profit', mShare: 'Master', oShare: 'Owner', note: 'Work done', reason: 'Reason', test: '✅ Reboot Tint is connected. Job copies and reports will arrive here.', report: 'Report', of: 'for', backup: '💾 Reboot Tint database backup', backupHint: 'Keep this file. Restore steps: deploy/DEPLOY.md', backupBig: '⚠️ The database copy is too big for Telegram — download it in the app: More → Settings → “Download data copy”.', backupNoPhotos: '⚠️ This file has no car photos (with them it is too big for Telegram). Download the full copy with photos in the app: More → Settings → “Download data copy”.' },
};
const money = (n, L) => `${n < 0 ? '−' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${L.cur}`;
const ownerLang = (db) => db.prepare("SELECT lang FROM users WHERE role='owner' AND active=1 ORDER BY id LIMIT 1").get()?.lang || 'ru';

const SQM = { ru: 'кв.м', uz: 'kv.m', en: 'sq m' };
const filmUnitLabel = (db, lang, L) => (getSetting(db, 'film_unit') === 'm2' ? SQM[lang] || SQM.ru : L.m);

function jobText(db, jobId, event) {
  const j = db.prepare(`SELECT j.*, u.full_name AS master_name, f.name AS film_name FROM jobs j JOIN users u ON u.id=j.master_id JOIN films f ON f.id=j.film_id WHERE j.id=?`).get(jobId);
  if (!j) return null;
  const lang = ownerLang(db); const L = MSG[lang] || MSG.ru; const W = WIN[lang] || WIN.ru;
  const rev = event === 'reverse';
  const lines = [`${rev ? '↩️' : '🚗'} ${rev ? L.reversed : L.created} #${rev ? j.reversal_of : j.id}`, ...(j.car || j.plate ? [`${j.car}${j.car && j.plate ? ' · ' : ''}${j.plate}`] : []),
    `${L.master}: ${j.master_name} · ${j.work_date}`, `${L.tint}: ${j.tint_name}`];
  let wins = []; try { wins = JSON.parse(j.windows || '[]'); } catch { /* bo'sh */ }
  if (wins.length) lines.push(`${L.windows}: ` + wins.map((w) => `${W[w.key] || w.key}${w.w_cm ? ` ${w.w_cm}×${w.h_cm} ${L.cm}` : ''}${w.vlt ? ` ${w.vlt}%` : ''}`).join('; '));
  const ex = db.prepare('SELECT ef.name, e.film_mm FROM job_extra_films e JOIN films ef ON ef.id = e.film_id WHERE e.job_id = ? ORDER BY e.id').all(j.id);
  const unit = filmUnitLabel(db, lang, L); const exMm = ex.reduce((s, e) => s + e.film_mm, 0);
  lines.push(`${L.film}: ${j.film_name} — ${Math.abs(j.film_mm - exMm) / 1000} ${unit}`);
  for (const e of ex) lines.push(`${L.film}: ${e.name} — ${Math.abs(e.film_mm) / 1000} ${unit}`);
  lines.push('',
    `${L.revenue}: ${money(j.revenue, L)}`, `${L.filmCost}: ${money(j.film_cost, L)}`);
  if (j.other_expenses) lines.push(`${L.other}: ${money(j.other_expenses, L)}`);
  lines.push(`${L.net}: ${money(j.net_profit, L)}`, `${L.mShare} (${j.master_bp / 100}%): ${money(j.master_share, L)}`, `${L.oShare}: ${money(j.owner_share, L)}`);
  if (j.note) lines.push('', `${rev ? L.reason : L.note}: ${j.note}`);
  return lines.join('\n').slice(0, 4000);
}

/* ---------- Navbat ---------- */
const enqueue = (db, kind, payload) => db.prepare("INSERT INTO telegram_outbox(kind,payload,created_at) VALUES(?,?,?)").run(kind, JSON.stringify(payload), new Date().toISOString());
// Ish yozilganda (xuddi shu tranzaksiyada) chaqiriladi
function enqueueJob(db, jobId, event) {
  const c = config(db);
  if (ready(c) && c.notifyJobs) { enqueue(db, 'job', { job_id: jobId, event }); return true; }
  return false;
}

// Ish o'chirilganda egasiga qisqa xabar (ish nusxalari yoqilgan bo'lsa)
function enqueueDeleted(db, j) {
  const c = config(db);
  if (!(ready(c) && c.notifyJobs)) return false;
  const L = MSG[ownerLang(db)] || MSG.ru;
  const text = [`🗑 ${L.deleted} #${j.id}`, ...(j.car || j.plate ? [`${j.car}${j.car && j.plate ? ' · ' : ''}${j.plate}`] : []), `${L.master}: ${j.master_name} · ${j.work_date}`, `${L.revenue}: ${money(j.revenue, L)}`, `${L.reason}: ${j.reason}`].join('\n');
  enqueue(db, 'text', { text: text.slice(0, 4000) });
  return true;
}

// Usta yangi telefondan kirmoqchi — egasiga xabar (tasdiqlash ilovada)
const DEV_MSG = {
  ru: (n, l) => `🔔 ${n} хочет войти${l ? ` (${l})` : ''}.\nОткройте приложение: Ещё → Мастера → «Одобрить».`,
  uz: (n, l) => `🔔 ${n} kirmoqchi${l ? ` (${l})` : ''}.\nIlovani oching: Yana → Ustalar → «Ruxsat berish».`,
  en: (n, l) => `🔔 ${n} wants to sign in${l ? ` (${l})` : ''}.\nOpen the app: More → Masters → “Approve”.`,
};
function enqueueDeviceRequest(db, name, label) {
  const c = config(db);
  if (!ready(c)) return false;
  enqueue(db, 'text', { text: (DEV_MSG[ownerLang(db)] || DEV_MSG.ru)(name, label).slice(0, 1000) });
  return true;
}

// Usta brak yozdi — egasiga xabar (o'z tilida). d: {master, film, size, car, loss, reason}
const DEF_MSG = {
  ru: (d) => `⚠️ Брак: ${d.master}\nПлёнка: ${d.film}${d.size ? `, ${d.size}` : ''}, ${d.m} м${d.car ? `\nМашина: ${d.car}` : ''}\nПотеря: ${d.loss}${d.reason ? `\nПричина: ${d.reason}` : ''}\nРешить: Ещё → Брак.`,
  uz: (d) => `⚠️ Brak: ${d.master}\nPlyonka: ${d.film}${d.size ? `, ${d.size}` : ''}, ${d.m} m${d.car ? `\nMashina: ${d.car}` : ''}\nZarar: ${d.loss}${d.reason ? `\nSabab: ${d.reason}` : ''}\nHal qilish: Yana → Brak.`,
  en: (d) => `⚠️ Defect: ${d.master}\nFilm: ${d.film}${d.size ? `, ${d.size}` : ''}, ${d.m} m${d.car ? `\nCar: ${d.car}` : ''}\nLoss: ${d.loss}${d.reason ? `\nReason: ${d.reason}` : ''}\nDecide: More → Defects.`,
};
function enqueueDefect(db, d) {
  const c = config(db); if (!ready(c)) return false;
  const lang = ownerLang(db); const L = MSG[lang] || MSG.ru;
  enqueue(db, 'text', { text: (DEF_MSG[lang] || DEF_MSG.ru)({ ...d, loss: money(d.loss, L) }).slice(0, 1000) });
  return true;
}

const sendText = (c, text) => tgCall(c.token, 'sendMessage', { chat_id: c.chat, text, disable_web_page_preview: true });
function sendDocument(c, filename, body, caption, mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  const form = new FormData();
  form.append('chat_id', c.chat); if (caption) form.append('caption', caption.slice(0, 1000));
  form.append('document', new Blob([body], { type: mime }), filename);
  return tgCall(c.token, 'sendDocument', form);
}
async function sendBackup(db, c) {
  const L = MSG[ownerLang(db)] || MSG.ru; let f = makeSnapshot(db);
  let note = L.backupHint;
  if (f.tooBig) { // suratlar bilan juda katta — suratsiz yuboramiz va aytamiz
    f = makeSnapshot(db, new Date(), { photos: false }); note = L.backupNoPhotos;
    if (f.tooBig) return sendText(c, L.backupBig);
  }
  return sendDocument(c, f.filename, f.body, `${L.backup}\n${note}`, 'application/gzip');
}
// Mashina surati bilan ish nusxasi: matn suratning izohi (Telegram izohi 1024 belgigacha)
function sendPhoto(c, body, caption) {
  const form = new FormData();
  form.append('chat_id', c.chat); if (caption) form.append('caption', caption.slice(0, 1000));
  form.append('photo', new Blob([body], { type: 'image/jpeg' }), 'car.jpg');
  return tgCall(c.token, 'sendPhoto', form);
}
async function sendReport(db, c, from, to, buildReport) {
  const L = MSG[ownerLang(db)] || MSG.ru; const f = buildReport(db, from, to);
  return sendDocument(c, f.filename, f.body, `📊 ${L.report} ${L.of} ${from} — ${to}`);
}

let flushing = false;
async function flush(db, { buildReport } = {}) {
  if (flushing) return; flushing = true;
  try {
    const c = config(db); if (!ready(c)) return;
    const rows = db.prepare("SELECT * FROM telegram_outbox WHERE status='pending' ORDER BY id LIMIT 20").all();
    for (const r of rows) {
      if (r.next_try > Date.now()) break; // eng eskisi kutmoqda — keyingilari uni quvib o'tmaydi (tartib saqlanadi)
      try {
        const p = JSON.parse(r.payload);
        if (r.kind === 'job') {
          const text = jobText(db, p.job_id, p.event);
          const ph = p.event === 'create' ? db.prepare('SELECT data FROM job_photos WHERE job_id=?').get(p.job_id) : null;
          if (text && ph) await sendPhoto(c, ph.data, text); else if (text) await sendText(c, text);
        }
        else if (r.kind === 'report') await sendReport(db, c, p.from, p.to, buildReport);
        else if (r.kind === 'backup') await sendBackup(db, c);
        else if (r.kind === 'text') await sendText(c, p.text);
        db.prepare("UPDATE telegram_outbox SET status='sent', sent_at=?, error='' WHERE id=?").run(new Date().toISOString(), r.id);
      } catch (e) {
        const attempts = r.attempts + 1; const code = e.code || 'telegram_error';
        const wait = e.retryAfter ? e.retryAfter * 1000 : Math.min(10000 * 2 ** attempts, 3600000);
        db.prepare('UPDATE telegram_outbox SET attempts=?, next_try=?, error=?, status=? WHERE id=?').run(attempts, Date.now() + wait, code, attempts >= 30 ? 'failed' : 'pending', r.id);
        break; // tartib saqlansin va Telegram'ni bosmaylik
      }
    }
  } finally { flushing = false; }
}

// Mahalliy sana va soat (sozlamalardagi vaqt zonasi bo'yicha)
function localNow(db, now = new Date()) {
  const tz = getSetting(db, 'timezone') || 'UTC';
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return { date, hour };
}

/* ---------- Kun yakuni (matn) va plyonka tugayapti ogohlantirishi ---------- */
const DIG = {
  ru: { title: 'Итоги дня', jobs: 'Работ', revenue: 'Выручка', net: 'Чистая прибыль', masters: 'Мастерам', nocard: 'Без гарантийного талона', low: 'Плёнка на исходе', left: 'осталось' },
  uz: { title: 'Kun yakuni', jobs: 'Ishlar', revenue: 'Tushum', net: 'Sof foyda', masters: 'Ustalarga', nocard: 'Kafolat talonisiz', low: 'Plyonka tugayapti', left: 'qoldi' },
  en: { title: 'Day summary', jobs: 'Jobs', revenue: 'Revenue', net: 'Net profit', masters: 'Masters', nocard: 'No warranty card', low: 'Film running low', left: 'left' },
};
const stockText = (db, mm, lang, L) => `${Math.round(mm / 10) / 100} ${filmUnitLabel(db, lang, L)}`;
// Kun yakuni: ishlar soni, tushum, foyda, talonsiz ishlar (ustalar bo'yicha), tugayotgan plyonkalar. Ish bo'lmagan kunda — bo'sh matn.
function digestText(db, date) {
  const lang = ownerLang(db); const L = MSG[lang] || MSG.ru; const D = DIG[lang] || DIG.ru;
  const cnt = db.prepare("SELECT COUNT(*) c FROM jobs j WHERE j.kind='work' AND j.work_date=? AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of=j.id)").get(date).c;
  if (!cnt) return '';
  const r = db.prepare('SELECT COALESCE(SUM(revenue),0) rev, COALESCE(SUM(net_profit),0) net, COALESCE(SUM(master_share),0) ms FROM jobs WHERE work_date=?').get(date);
  const lines = [`📅 ${D.title} ${date}`, `${D.jobs}: ${cnt}`, `${D.revenue}: ${money(r.rev, L)}`, `${D.net}: ${money(r.net, L)}`, `${D.masters}: ${money(r.ms, L)}`];
  const since = getSetting(db, 'sends_since') || '';
  const nocard = since ? db.prepare(`SELECT u.full_name n, COUNT(*) c FROM jobs j JOIN users u ON u.id=j.master_id
    WHERE j.kind='work' AND j.work_date=? AND j.created_at >= ? AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of=j.id)
      AND NOT EXISTS (SELECT 1 FROM job_sends s WHERE s.job_id=j.id AND s.kind='warranty') GROUP BY u.id ORDER BY u.full_name`).all(date, since) : [];
  if (nocard.length) lines.push('', `📄 ${D.nocard}: ${nocard.reduce((a, x) => a + x.c, 0)}`, ...nocard.map((x) => `• ${x.n}: ${x.c}`));
  const low = db.prepare('SELECT name, stock_mm FROM films WHERE active=1 AND stock_mm <= low_stock_mm ORDER BY name').all();
  if (low.length) lines.push('', `⚠️ ${D.low}:`, ...low.map((f) => `• ${f.name} — ${D.left} ${stockText(db, f.stock_mm, lang, L)}`));
  return lines.join('\n').slice(0, 4000);
}
// Plyonka chegaradan pastga tushganda BIR marta xabar beradi (qayta to'ldirilsa — yana kuzatiladi). Ro'yxat sozlamada saqlanadi.
function lowAlert(db) {
  const c = config(db); if (!ready(c)) return false;
  const low = db.prepare('SELECT id, name, stock_mm FROM films WHERE active=1 AND stock_mm <= low_stock_mm ORDER BY name').all();
  let prev = []; try { prev = JSON.parse(getSetting(db, 'tg_low_notified') || '[]'); } catch { prev = []; }
  const fresh = low.filter((f) => !prev.includes(f.id));
  const ids = JSON.stringify(low.map((f) => f.id));
  if (ids !== JSON.stringify(prev)) setSetting(db, 'tg_low_notified', ids);
  if (!fresh.length) return false;
  const lang = ownerLang(db); const L = MSG[lang] || MSG.ru; const D = DIG[lang] || DIG.ru;
  enqueue(db, 'text', { text: [`⚠️ ${D.low}:`, ...fresh.map((f) => `• ${f.name} — ${D.left} ${stockText(db, f.stock_mm, lang, L)}`)].join('\n').slice(0, 1000) });
  return true;
}

// Har daqiqada: kunlik hisobot (mahalliy 21:00 dan keyin, kuniga bir marta), eski yozuvlarni tozalash, navbatni yuborish
async function tick(db, { now = new Date(), buildReport } = {}) {
  const c = config(db);
  if (ready(c) && c.daily) {
    const { date, hour } = localNow(db, now);
    if (hour >= 21 && getSetting(db, 'tg_daily_last') !== date) {
      const dg = digestText(db, date); if (dg) enqueue(db, 'text', { text: dg });
      enqueue(db, 'report', { from: date.slice(0, 8) + '01', to: date });
      setSetting(db, 'tg_daily_last', date);
    }
  }
  lowAlert(db);
  if (ready(c) && c.backup) {
    const { date, hour } = localNow(db, now);
    if (hour >= 3 && getSetting(db, 'tg_backup_last') !== date) { // kuniga bir marta, tunda
      enqueue(db, 'backup', {});
      setSetting(db, 'tg_backup_last', date);
    }
  }
  db.prepare("DELETE FROM telegram_outbox WHERE status='sent' AND sent_at < ?").run(new Date(now.getTime() - 30 * 864e5).toISOString());
  await flush(db, { buildReport });
}

function startWorker(db, { buildReport }) {
  const t = setInterval(() => tick(db, { buildReport }).catch((e) => console.error('telegram tick:', e.code || e.message)), 30000);
  t.unref();
  return { kick: () => setImmediate(() => flush(db, { buildReport }).catch(() => {})), stop: () => clearInterval(t) };
}

// Chatni aniqlash: bot'ga /start yozilgandan keyin oxirgi xabar chat'i
async function detectChat(token) {
  const updates = await tgCall(token, 'getUpdates', { limit: 50, timeout: 0 });
  for (let i = updates.length - 1; i >= 0; i--) {
    const u = updates[i]; const chat = (u.message || u.channel_post || u.edited_message || u.my_chat_member)?.chat;
    if (chat?.id) return { id: String(chat.id), title: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '' };
  }
  throw new TgError('telegram_no_updates');
}

module.exports = { digestText, lowAlert, ERROR_CODES, TgError, parseToken, parseChat, tgCall, config, ready, publicConfig, enqueueJob, enqueueDeleted, enqueueDeviceRequest, enqueueDefect, enqueue, sendText, sendDocument, sendReport, sendBackup, flush, tick, startWorker, detectChat, localNow, MSG, jobText };
