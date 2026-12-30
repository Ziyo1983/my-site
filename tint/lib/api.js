'use strict';
// API: marshrutlar, huquqlar, javob shakllari (DTO).
// MUHIM: huquq serverda tekshiriladi. Usta uchun alohida DTO — egasining ulushi, sof foyda,
// foiz va umumiy ko'rsatkichlar javobga umuman kirmaydi.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const PUSH = require('./push');
const F = require('./finance');
const A = require('./auth');
const { tx, getSetting, setSetting, JOBS_NO_DELETE, EXTRA_NO_DELETE } = require('./db');
const { buildXlsx } = require('./xlsx');
const TG = require('./telegram');
const CB = require('./clientbot');
const SNAP = require('./snapshot');
const REM = require('./reminders');

class HttpError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
const { parseFilmList } = require('./import');
const bad = (field) => new HttpError(400, 'invalid_field', { field });
// Telefon: bo'sh bo'lishi mumkin; 9 raqam — O'zbekiston (+998), boshqasi xalqaro (10–15 raqam)
function normPhone(v, field = 'client_phone') {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 9) return '+998' + d;
  if (d.length >= 10 && d.length <= 15) return '+' + d;
  throw bad(field);
}

// Telegram nomi: "@nik", "nik" yoki t.me havolasi; 5–32 belgi (lotin, raqam, _). Bo'sh bo'lishi mumkin. Telefon bo'yicha nikni topib bo'lmaydi — egasi o'zi kiritadi.
function normTg(v) {
  let s = String(v ?? '').trim(); if (!s) return '';
  s = s.replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s)) throw bad('client_tg');
  return s;
}

// Instagram: "@nik", "nik" yoki instagram.com havolasi → faqat nik (1–30 belgi: lotin, raqam, nuqta, pastki chiziq). Bo'sh bo'lishi mumkin.
function normIg(v) {
  let s = String(v ?? '').trim(); if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?(instagram\.com|instagr\.am)\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  if (!/^[A-Za-z0-9._]{1,30}$/.test(s)) throw bad('instagram');
  return s;
}

// Oynalar ro'yxati (belgilanadigan). Tartib interfeysda ham shu.
// Mashina katalogi: oyna qismlari (hozircha faqat tonirovka). "other" katalogda yo'q.
const PAY_METHODS = ['cash', 'card', 'transfer']; // to'lov usullari: naqd, karta, o'tkazma
// Oyna + kuzov detallari (PPF). O'lchamlarni egasi/usta kiritadi
const CAR_PARTS = ['windshield', 'front_left', 'front_right', 'rear_left', 'rear_right', 'rear_window', 'sunroof',
  'hood', 'roof', 'trunk', 'bumper_front', 'bumper_rear', 'fender_left', 'fender_right', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'mirrors', 'headlights', 'sills'];
const WINDOW_KEYS = [...CAR_PARTS, 'other'];

/* ---------- Yordamchilar ---------- */
const now = () => new Date().toISOString();
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const addDays = (s, n) => new Date(new Date(s + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);

function today(db) {
  const tz = getSetting(db, 'timezone') || 'UTC';
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

function num(v, field, { min = -Infinity, max = Infinity, int = false } = {}) {
  let n = v;
  if (typeof v === 'string') { if (v.trim() === '') throw bad(field); n = Number(v.replace(/\s/g, '').replace(',', '.')); }
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw bad(field);
  return n;
}
function text(v, field, { min = 0, max = 100, multiline = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(field);
  // multiline: qator uzilishlari saqlanadi (ish tavsifi: oynalar, o'lchamlar...), ortiqcha bo'sh joylar yig'iladi
  const s = multiline
    ? v.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    : v.replace(/\s+/g, ' ').trim();
  if (s.length < min || s.length > max) throw bad(field);
  return s;
}
const needOwner = (ctx) => { if (ctx.user.role !== 'owner') throw new HttpError(403, 'forbidden'); };
const bpToPct = (bp) => bp / 100;

// Sherik: egasi ulushining (owner_share) bir qismi. Har bir ish bo'yicha butun so'mga yaxlitlanadi (SQL ROUND bilan bir xil: .5 noldan uzoqqa),
// bekor qilish (manfiy) aynan teskari bo'ladi. Egasida qolgani = owner_share − sherik ulushi, shuning uchun yig'indi hech qachon o'zgarmaydi.
const isStaff = (u) => u.role === 'owner' || u.role === 'partner';
const partnerUser = (db) => db.prepare("SELECT id, full_name FROM users WHERE role='partner' AND active=1 AND deleted_at IS NULL ORDER BY id LIMIT 1").get();
const partnerBpSetting = (db) => { const v = getSetting(db, 'partner_bp'); return v === undefined || v === null || v === '' ? 5000 : Number(v); };
const partnerBp = (ctx) => (ctx.pbp ??= (partnerUser(ctx.db) ? partnerBpSetting(ctx.db) : 0));
// Sherik qarzi kun bo'yicha: har kuni qancha o'tkazishi kerak (o'sha kundagi ishlarning qotirilgan %) va qancha bergani — mustaqil kunlar,
// biror kunda to'liq bermasa farq qarzga yoziladi va boshqa kunning ortig'i bilan yopilmaydi (egasi aynan shunday ko'rishni so'radi).
function partnerDays(db) {
  // sherik naqdni o'zida ushlaydi: egasiga o'tkazishi kerak qismi — owner_share MINUS sherikning o'z ulushi (owner_share * partner_bp).
  // partner_bp NULL (sherik hali bo'lmaganda yozilgan ish, yoki shu funksiyadan oldingi eski yozuv) — qarzga kirmaydi (sherik u pulni hech qachon qo'lida ushlamagan).
  // partner_debt_adjustments — egasi qo'lda qo'shgan qarz (masalan, eski/avvalgi qarz): har biri o'zining ALOHIDA
  // "kun"i sifatida qo'shiladi ('adj:<id>') — shu kungi ishning haqiqiy sanasi bilan ARALASHMASLIGI uchun (aks holda
  // o'sha kun uchun eskidan ortiqcha qabul qilingan summa bo'lsa, yangi qo'lda qo'shilgan qarzni "yutib" yuborardi).
  const owedRows = db.prepare(`SELECT d, COALESCE(SUM(owed),0) AS owed FROM (
    SELECT work_date AS d, CASE WHEN partner_bp IS NULL THEN 0 ELSE owner_share - CAST(ROUND(owner_share * partner_bp / 10000.0) AS INTEGER) END AS owed FROM jobs
    UNION ALL
    SELECT 'adj:' || id AS d, amount AS owed FROM partner_debt_adjustments
  ) GROUP BY d`).all();
  const recvRows = db.prepare('SELECT paid_on AS d, SUM(amount) AS s FROM partner_payouts GROUP BY paid_on').all();
  const days = new Map();
  for (const r of owedRows) days.set(r.d, { date: r.d, owed: Math.max(0, r.owed), received: 0 });
  for (const r of recvRows) { if (!days.has(r.d)) days.set(r.d, { date: r.d, owed: 0, received: 0 }); days.get(r.d).received = r.s; }
  return [...days.values()].map((x) => ({ ...x, debt: Math.max(0, x.owed - x.received) })).sort((a, b) => (a.date < b.date ? 1 : -1));
}
const partnerDebt = (db) => partnerDays(db).reduce((s, d) => s + d.debt, 0);
const splitOf = (ownerShare, bp) => { const r = Math.round((Math.abs(ownerShare) * bp) / 10000); return ownerShare < 0 ? -r : r; };
// Ko'ruvchi nuqtai nazari: owner_share = "mening ulushim", other_share = ikkinchi tomon (egasi uchun — sherik, sherik uchun — egasi)
function shareView(ctx, ownerShare, partnerShare) {
  const rest = ownerShare - partnerShare;
  return ctx.user.role === 'partner' ? { owner_share: partnerShare, other_share: rest } : { owner_share: rest, other_share: partnerShare };
}

function audit(ctx, action, entity = '', entityId = null, details = {}) {
  const u = ctx.user;
  ctx.db.prepare('INSERT INTO audit_log(ts,user_id,username,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?,?,?)')
    .run(now(), u?.id ?? null, u?.username ?? details.username ?? '', action, entity, entityId, JSON.stringify(details), ctx.ip || '');
}

// Oynalar: [{key, w_cm, h_cm, vlt}] — o'lcham (ikkalasi birga yoki hech biri) va qoraytirish foizi ixtiyoriy
function parseWindows(v) {
  if (v === undefined || v === null || v === '') return [];
  if (!Array.isArray(v) || v.length > WINDOW_KEYS.length) throw bad('windows');
  const seen = new Set();
  return v.map((w) => {
    if (!w || typeof w !== 'object' || !WINDOW_KEYS.includes(w.key) || seen.has(w.key)) throw bad('windows');
    seen.add(w.key);
    const opt = (x, max, int) => (x === undefined || x === null || x === '' ? null : num(x, 'windows', { min: 1, max, int }));
    const wc = opt(w.w_cm, 500), hc = opt(w.h_cm, 500), vlt = opt(w.vlt, 100, true);
    if ((wc === null) !== (hc === null)) throw bad('windows');
    return { key: w.key, w_cm: wc === null ? null : Math.round(wc * 10) / 10, h_cm: hc === null ? null : Math.round(hc * 10) / 10, vlt };
  });
}
const winOf = (j) => { try { return JSON.parse(j.windows || '[]'); } catch { return []; } };

function range(ctx, db) {
  const t = today(db);
  let from = ctx.query.from, to = ctx.query.to;
  if (from === undefined && to === undefined) { from = t.slice(0, 8) + '01'; to = t; }
  if (!isDate(from) || !isDate(to) || from > to || daysBetween(from, to) > 3700) throw new HttpError(400, 'bad_range');
  return { from, to };
}

/* ---------- DTO ---------- */
const m = (mm) => mm / 1000;

function filmOwner(f) {
  return {
    id: f.id, name: f.name, kind: f.kind, width_mm: f.width_mm, roll_length_m: m(f.roll_length_mm), roll_price: f.roll_price,
    roll_price_usd: f.roll_price_usd_cents === null || f.roll_price_usd_cents === undefined ? null : f.roll_price_usd_cents / 100,
    cost_per_m: Math.round(f.cost_per_m * 100) / 100, stock_m: m(f.stock_mm), rolls_equiv: Math.round((f.stock_mm / f.roll_length_mm) * 100) / 100,
    stock_value: Math.round((f.stock_mm / 1000) * f.cost_per_m), low_stock_m: m(f.low_stock_mm),
    low: f.stock_mm <= f.low_stock_mm, empty: f.stock_mm === 0, no_price: f.cost_per_m === 0, active: !!f.active,
  };
}
// Ustaga narx/tannarx ko'rsatilmaydi — faqat tanlash uchun kerakli narsalar
const filmMaster = (f) => ({ id: f.id, name: f.name, kind: f.kind, width_mm: f.width_mm, stock_m: m(f.stock_mm), low: f.stock_mm <= f.low_stock_mm, empty: f.stock_mm === 0, no_price: f.cost_per_m === 0 });

// Ishdagi plyonka qatorlari: birinchisi — asosiy (jobs.film_id), qolganlari — job_extra_films. jobs.film_mm / film_cost — JAMI.
function filmLines(j) {
  let ex = []; try { ex = JSON.parse(j.extras_json || '[]'); } catch { /* bo'sh */ }
  const exMm = ex.reduce((s, e) => s + e.film_mm, 0); const exCost = ex.reduce((s, e) => s + e.cost, 0);
  return [{ film_id: j.film_id, name: j.film_name, film_mm: j.film_mm - exMm, cost: j.film_cost - exCost }, ...ex];
}
const filmName = (lines) => lines.map((l) => l.name).join(' + ');

function jobOwner(j, v = { owner_share: j.owner_share, other_share: 0 }) {
  return {
    id: j.id, kind: j.kind, reversal_of: j.reversal_of, reversed: !!j.reversed_by, master_id: j.master_id, master_name: j.master_name,
    work_date: j.work_date, car: j.car, plate: j.plate, photo_id: j.photo_id || null, client_phone: j.client_phone || '', client_name: j.client_name || '', client_tg: j.client_tg || '', tint_name: j.tint_name, film_id: j.film_id, film_name: filmName(filmLines(j)),
    films: filmLines(j).length > 1 ? filmLines(j).map((l) => ({ name: l.name, film_m: m(l.film_mm), film_cost: l.cost })) : undefined,
    film_m: m(j.film_mm), revenue: j.revenue, other_expenses: j.other_expenses, film_cost_per_m: Math.round(j.film_cost_per_m * 100) / 100,
    film_cost: j.film_cost, net_profit: j.net_profit, master_percent: bpToPct(j.master_bp), master_share: j.master_share,
    owner_share: v.owner_share, other_share: v.other_share, pay_method: j.pay_method, note: j.note, windows: winOf(j), created_at: j.created_at,
  };
}
function jobMaster(j) {
  return {
    id: j.id, kind: j.kind, reversed: !!j.reversed_by, work_date: j.work_date, car: j.car, plate: j.plate, photo_id: j.photo_id || null, client_phone: j.client_phone || '', client_name: j.client_name || '', client_tg: j.client_tg || '',
    tint_name: j.tint_name, film_name: filmName(filmLines(j)), film_m: m(j.film_mm), revenue: j.revenue,
    films: filmLines(j).length > 1 ? filmLines(j).map((l) => ({ name: l.name, film_m: m(l.film_mm) })) : undefined,
    other_expenses: j.other_expenses, master_share: j.master_share,
    note: j.kind === 'work' ? j.note : '', windows: winOf(j), pay_method: j.pay_method, created_at: j.created_at,
  };
}
const jobDto = (ctx, j) => {
  const d = isStaff(ctx.user) ? jobOwner(j, shareView(ctx, j.owner_share, splitOf(j.owner_share, partnerBp(ctx)))) : jobMaster(j);
  if (ctx.user.role === 'partner') { d.photo_id = null; d.client_phone = ''; d.client_name = ''; d.client_tg = ''; return d; } // sherik mijoz suratlari va telefonlarini ko'rmaydi
  // Yuborilgan talon/xabar belgisi; "yuborilmagan" belgisi faqat ishlash boshlangandan (v26) keyingi ishlar uchun
  d.warranty_at = j.warranty_at || null; d.warranty_by = j.warranty_by || ''; d.message_at = j.message_at || null;
  ctx.sendsSince ??= getSetting(ctx.db, 'sends_since') || '';
  d.warranty_due = j.kind === 'work' && !j.reversed_by && !j.warranty_at && !!ctx.sendsSince && j.created_at >= ctx.sendsSince;
  return d;
};

// Ish raqami hech qachon qayta ishlatilmaydi (o'chirilgandan keyin ham): jurnal va Telegram'dagi "#12" yagona ishni bildirsin
const nextJobId = (db) => Math.max(db.prepare('SELECT COALESCE(MAX(id),0) m FROM jobs').get().m, Number(getSetting(db, 'job_id_floor') || 0)) + 1;
const JOB_SELECT = `SELECT j.*, u.full_name AS master_name, f.name AS film_name, r.id AS reversed_by, cl.phone AS client_phone, cl.name AS client_name, cl.tg AS client_tg, (SELECT p.id FROM job_photos p WHERE p.job_id = j.id) AS photo_id,
  (SELECT s.created_at FROM job_sends s WHERE s.job_id = j.id AND s.kind = 'warranty' ORDER BY s.id DESC LIMIT 1) AS warranty_at,
  (SELECT su.full_name FROM job_sends s JOIN users su ON su.id = s.user_id WHERE s.job_id = j.id AND s.kind = 'warranty' ORDER BY s.id DESC LIMIT 1) AS warranty_by,
  (SELECT s.created_at FROM job_sends s WHERE s.job_id = j.id AND s.kind = 'message' ORDER BY s.id DESC LIMIT 1) AS message_at,
  (SELECT json_group_array(json_object('film_id', x.film_id, 'name', x.name, 'film_mm', x.film_mm, 'cost', x.cost))
     FROM (SELECT e.film_id, ef.name, e.film_mm, e.cost FROM job_extra_films e JOIN films ef ON ef.id = e.film_id WHERE e.job_id = j.id ORDER BY e.id) x) AS extras_json
  FROM jobs j JOIN users u ON u.id = j.master_id JOIN films f ON f.id = j.film_id LEFT JOIN jobs r ON r.reversal_of = j.id LEFT JOIN clients cl ON cl.id = j.client_id`;

/* ---------- Ish yaratish va hisoblash ---------- */
function resolveBp(db, masterUser) {
  return masterUser.master_bp ?? Number(getSetting(db, 'master_bp'));
}

// Kiritishni tekshiradi va hisoblaydi (yozmaydi)
function prepareJob(ctx, b) {
  const { db, user } = ctx;
  let master = user;
  if (isStaff(user)) {
    master = db.prepare("SELECT * FROM users WHERE id=? AND role='master' AND active=1").get(num(b.master_id, 'master_id', { int: true, min: 1 }));
    if (!master) throw new HttpError(400, 'invalid_field', { field: 'master_id' });
  }
  const film = db.prepare('SELECT * FROM films WHERE id=?').get(num(b.film_id, 'film_id', { int: true, min: 1 }));
  if (!film) throw bad('film_id');
  if (!film.active) throw new HttpError(400, 'inactive_item', { field: 'film_id' });
  // Narxi kiritilmagan plyonka bilan ish yozilsa, tannarx 0 bo'lib qolib ketadi (ish o'zgarmas) — shuning uchun rad etamiz
  if (film.cost_per_m === 0) throw new HttpError(409, 'film_no_price');
  const tint = db.prepare('SELECT * FROM tint_types WHERE id=?').get(num(b.tint_type_id, 'tint_type_id', { int: true, min: 1 }));
  if (!tint) throw bad('tint_type_id');
  if (!tint.active) throw new HttpError(400, 'inactive_item', { field: 'tint_type_id' });
  const filmMm = F.metersToMm(b.film_m);
  if (!filmMm || filmMm > F.MAX_MM) throw bad('film_m');
  // Qo'shimcha plyonkalar: [{film_id, film_m}] (eng ko'pi 5). Bir xil plyonka bo'lsa — birlashtiriladi.
  const rawExtra = b.extra_films === undefined || b.extra_films === null ? [] : b.extra_films;
  if (!Array.isArray(rawExtra) || rawExtra.length > 5) throw bad('extra_films');
  const lines = [{ film, mm: filmMm }];
  for (const x of rawExtra) {
    if (!x || typeof x !== 'object') throw bad('extra_films');
    const f2 = db.prepare('SELECT * FROM films WHERE id=?').get(num(x.film_id, 'extra_films', { int: true, min: 1 }));
    if (!f2) throw bad('extra_films');
    if (!f2.active) throw new HttpError(400, 'inactive_item', { field: 'extra_films' });
    if (f2.cost_per_m === 0) throw new HttpError(409, 'film_no_price');
    const mm2 = F.metersToMm(x.film_m);
    if (!mm2 || mm2 > F.MAX_MM) throw bad('extra_films');
    const same = lines.find((l) => l.film.id === f2.id);
    if (same) same.mm += mm2; else lines.push({ film: f2, mm: mm2 });
  }
  for (const l of lines) l.cost = Math.round((l.mm * l.film.cost_per_m) / 1000);
  const totalMm = lines.reduce((s, l) => s + l.mm, 0);
  if (totalMm > F.MAX_MM) throw bad('film_m');
  const revenue = num(b.revenue, 'revenue', { int: true, min: 0, max: F.MAX_MONEY });
  const other = b.other_expenses === undefined || b.other_expenses === '' || b.other_expenses === null ? 0
    : num(b.other_expenses, 'other_expenses', { int: true, min: 0, max: F.MAX_MONEY });
  const t = today(db);
  let workDate = b.work_date === undefined || b.work_date === '' ? t : b.work_date;
  if (!isDate(workDate) || workDate > t) throw bad('work_date');
  if (user.role === 'master' && daysBetween(workDate, t) > 7) throw bad('work_date');
  const car = text(b.car, 'car', { max: 80 }); // endi ixtiyoriy: asosiy hujjat — mashina surati
  const phone = normPhone(b.client_phone);
  const clientName = text(b.client_name, 'client_name', { max: 60 });
  const clientTg = b.client_tg === undefined ? '' : normTg(b.client_tg);
  const photoId = b.photo_id === undefined || b.photo_id === null || b.photo_id === '' ? null : Number(b.photo_id);
  if (photoId !== null && !(Number.isInteger(photoId) && photoId > 0)) throw bad('photo_id');
  const plate = text(b.plate, 'plate', { max: 20 }).toUpperCase();
  const payMethod = b.pay_method === undefined || b.pay_method === '' || b.pay_method === null ? 'cash' : b.pay_method;
  if (!PAY_METHODS.includes(payMethod)) throw bad('pay_method');
  const note = text(b.note, 'note', { max: 1000, multiline: true });
  // Qisman to'lov: olingan summa; qolgani qarzga yoziladi (daromad to'liq hisoblanadi)
  let debt = 0;
  if (b.paid_amount !== undefined && b.paid_amount !== null && b.paid_amount !== '') {
    const paid = num(b.paid_amount, 'paid_amount', { int: true, min: 0, max: F.MAX_MONEY });
    if (paid > revenue) throw bad('paid_amount');
    debt = revenue - paid;
  }
  const windows = parseWindows(b.windows);
  const masterBp = resolveBp(db, master);
  const calc = F.calcJob({ revenue, filmMm: totalMm, costPerM: film.cost_per_m, otherExpenses: other, masterBp, filmCost: lines.reduce((s, l) => s + l.cost, 0) });
  let appointmentId = null;
  if (b.appointment_id !== undefined && b.appointment_id !== null && b.appointment_id !== '') {
    appointmentId = num(b.appointment_id, 'appointment_id', { int: true, min: 1 });
    const ap = db.prepare("SELECT master_id FROM appointments WHERE id=? AND status='new'").get(appointmentId);
    if (!ap || ap.master_id !== master.id) throw bad('appointment_id');
  }
  return { debt, master, film, tint, filmMm: totalMm, lines, revenue, other, workDate, car, plate, photoId, phone, clientName, clientTg, payMethod, note, windows, masterBp, calc, appointmentId, partnerBpVal: partnerUser(db) ? partnerBpSetting(db) : null };
}

function previewDto(ctx, p) {
  const base = { film_m: m(p.filmMm), revenue: p.revenue, other_expenses: p.other, master_share: p.calc.masterShare,
    enough_stock: !p.lines.some((l) => l.film.stock_mm < l.mm), stock_m: m((p.lines.find((l) => l.film.stock_mm < l.mm) || p.lines[0]).film.stock_mm),
    short_film: p.lines.length > 1 ? p.lines.find((l) => l.film.stock_mm < l.mm)?.film.name : undefined };
  if (!isStaff(ctx.user)) return base;
  const v = shareView(ctx, p.calc.ownerShare, splitOf(p.calc.ownerShare, partnerBp(ctx)));
  return { ...base, film_cost: p.calc.filmCost, net_profit: p.calc.netProfit, owner_share: v.owner_share, other_share: v.other_share, master_percent: bpToPct(p.masterBp), master_name: p.master.full_name };
}

/* ---------- Agregatlar ---------- */
const sumCols = (bp) => `COALESCE(SUM(CASE j.kind WHEN 'work' THEN 1 ELSE -1 END),0) AS cars,
  COALESCE(SUM(j.revenue),0) AS revenue, COALESCE(SUM(j.film_cost),0) AS film_cost, COALESCE(SUM(j.other_expenses),0) AS other_expenses,
  COALESCE(SUM(j.net_profit),0) AS net_profit, COALESCE(SUM(j.owner_share),0) AS owner_share, COALESCE(SUM(j.master_share),0) AS master_share,
  COALESCE(SUM(CAST(ROUND(j.owner_share * ${bp} / 10000.0) AS INTEGER)),0) AS partner_share,
  COALESCE(SUM(j.film_mm),0) AS film_mm`;

function totals(db, from, to, masterId, bp = 0) {
  const r = db.prepare(`SELECT ${sumCols(bp)} FROM jobs j WHERE j.work_date BETWEEN ? AND ? ${masterId ? 'AND j.master_id = ?' : ''}`)
    .get(...(masterId ? [from, to, masterId] : [from, to]));
  return { cars: r.cars, revenue: r.revenue, film_cost: r.film_cost, other_expenses: r.other_expenses, expenses: r.film_cost + r.other_expenses,
    net_profit: r.net_profit, owner_share: r.owner_share, partner_share: r.partner_share, master_share: r.master_share, film_m: m(r.film_mm) };
}
// Ustaga: faqat o'ziga tegishli maydonlar
const totalsMaster = (t) => ({ cars: t.cars, revenue: t.revenue, other_expenses: t.other_expenses, master_share: t.master_share, film_m: t.film_m });

const GROUP_SQL = { day: 'j.work_date', week: "date(j.work_date,'-6 days','weekday 1')", month: 'substr(j.work_date,1,7)' };

function series(db, from, to, group, masterId, bp = 0) {
  const rows = db.prepare(`SELECT ${GROUP_SQL[group]} AS period, ${sumCols(bp)} FROM jobs j
    WHERE j.work_date BETWEEN ? AND ? ${masterId ? 'AND j.master_id = ?' : ''} GROUP BY period ORDER BY period`)
    .all(...(masterId ? [from, to, masterId] : [from, to]));
  const map = new Map(rows.map((r) => [r.period, r]));
  let list = rows;
  if (group === 'day' && daysBetween(from, to) <= 92) { // bo'sh kunlarni to'ldirish
    list = [];
    for (let d = from; d <= to; d = addDays(d, 1)) list.push(map.get(d) || { period: d, cars: 0, revenue: 0, film_cost: 0, other_expenses: 0, net_profit: 0, owner_share: 0, partner_share: 0, master_share: 0, film_mm: 0 });
  }
  return list;
}
const seriesDto = (ctx, r) => (isStaff(ctx.user)
  ? { period: r.period, cars: r.cars, revenue: r.revenue, film_cost: r.film_cost, other_expenses: r.other_expenses, expenses: r.film_cost + r.other_expenses, net_profit: r.net_profit, ...shareView(ctx, r.owner_share, r.partner_share), master_share: r.master_share, film_m: m(r.film_mm) }
  : { period: r.period, cars: r.cars, revenue: r.revenue, other_expenses: r.other_expenses, master_share: r.master_share, film_m: m(r.film_mm) });

function listJobs(ctx, { from, to, masterId, q, photo, nophone, limit, offset }) {
  const where = ['j.work_date BETWEEN ? AND ?']; const args = [from, to];
  if (masterId) { where.push('j.master_id = ?'); args.push(masterId); }
  if (q) {
    const esc = (x) => `%${x.replace(/[\\%_]/g, '\\$&')}%`; const like = esc(q);
    const cols = ["j.car LIKE ? ESCAPE '\\'", "j.plate LIKE ? ESCAPE '\\'", "j.note LIKE ? ESCAPE '\\'"]; const a = [like, like, like];
    if (ctx.user.role !== 'partner') { // mijoz ismi/nik/telefoni bo'yicha ham (sherik mijoz ma'lumotini ko'rmaydi, shuning uchun u bo'yicha qidira olmaydi)
      cols.push("cl.name LIKE ? ESCAPE '\\'", "cl.tg LIKE ? ESCAPE '\\'"); a.push(like, like);
      const digits = q.replace(/\D/g, ''); if (digits.length >= 3) { cols.push("REPLACE(cl.phone,'+','') LIKE ? ESCAPE '\\'"); a.push(esc(digits)); }
    }
    where.push(`(${cols.join(' OR ')})`); args.push(...a);
  }
  if (photo) where.push('EXISTS (SELECT 1 FROM job_photos p WHERE p.job_id = j.id)');
  if (nophone) where.push("j.client_id IS NULL AND j.kind = 'work' AND r.id IS NULL"); // telefoni kiritilmagan, bekor qilinmagan ishlar
  return ctx.db.prepare(`${JOB_SELECT} WHERE ${where.join(' AND ')} ORDER BY j.work_date DESC, j.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
}

/* ---------- Excel matnlari ---------- */
const XL = {
  ru: { partner: 'Партнёр', summary: 'Итоги', jobs: 'Работы', stock: 'Склад', period: 'Период', cars: 'Авто', revenue: 'Выручка', film: 'Плёнка (себестоимость)', other: 'Другие расходы', net: 'Чистая прибыль', owner: 'Владельцу', master: 'Мастерам', myShare: 'Моя доля', total: 'Итого', rate: 'Курс, сум за $1', totalUsd: 'Итого в $ (по текущему курсу)', date: 'Дата', masterName: 'Мастер', car: 'Автомобиль', plate: 'Номер', type: 'Тип тонировки', filmName: 'Плёнка', m: 'Метры', kind: 'Запись', win: { windshield: 'Лобовое', front_left: 'Переднее левое', front_right: 'Переднее правое', rear_left: 'Заднее левое', rear_right: 'Заднее правое', rear_window: 'Заднее стекло', sunroof: 'Люк / крыша', other: 'Другое' }, windows: 'Окна', cm: 'см', work: 'Работа', reversal: 'Отмена', mShare: 'Доля мастера', oShare: 'Доля владельца', note: 'Заметка', done: 'Что сделано', fkind: 'Тип', width: 'Ширина, мм', stockM: 'Остаток, м', rolls: 'Рулонов', cpm: 'Себестоимость 1 м', value: 'Стоимость остатка', title: 'Отчёт' },
  uz: { partner: 'Sherik', summary: 'Jami', jobs: 'Ishlar', stock: 'Ombor', period: 'Davr', cars: 'Avto', revenue: 'Tushum', film: 'Plyonka (tannarx)', other: 'Boshqa xarajat', net: 'Sof foyda', owner: 'Egasiga', master: 'Ustalarga', myShare: 'Mening ulushim', total: 'Jami', rate: "Kurs, 1 $ = so'm", totalUsd: 'Jami $ da (joriy kurs bo\'yicha)', date: 'Sana', masterName: 'Usta', car: 'Avtomobil', plate: 'Raqam', type: 'Tonirovka turi', filmName: 'Plyonka', m: 'Metr', kind: 'Yozuv', win: { windshield: 'Old oyna', front_left: "Old chap", front_right: "Old o'ng", rear_left: 'Orqa chap', rear_right: "Orqa o'ng", rear_window: 'Orqa oyna', sunroof: 'Lyuk / tom', other: 'Boshqa' }, windows: 'Oynalar', cm: 'sm', work: 'Ish', reversal: 'Bekor', mShare: 'Usta ulushi', oShare: 'Egasi ulushi', note: 'Izoh', done: 'Nima qilindi', fkind: 'Turi', width: 'Eni, mm', stockM: 'Qoldiq, m', rolls: 'Rulon', cpm: '1 m tannarxi', value: 'Qoldiq qiymati', title: 'Hisobot' },
  en: { partner: 'Partner', summary: 'Summary', jobs: 'Jobs', stock: 'Stock', period: 'Period', cars: 'Cars', revenue: 'Revenue', film: 'Film (cost)', other: 'Other expenses', net: 'Net profit', owner: 'Owner', master: 'Masters', myShare: 'My share', total: 'Total', rate: 'Rate, UZS per $1', totalUsd: 'Total in $ (at current rate)', date: 'Date', masterName: 'Master', car: 'Car', plate: 'Plate', type: 'Tint type', filmName: 'Film', m: 'Meters', kind: 'Entry', win: { windshield: 'Windshield', front_left: 'Front left', front_right: 'Front right', rear_left: 'Rear left', rear_right: 'Rear right', rear_window: 'Rear window', sunroof: 'Sunroof / roof', other: 'Other' }, windows: 'Windows', cm: 'cm', work: 'Job', reversal: 'Reversal', mShare: 'Master share', oShare: 'Owner share', note: 'Note', done: 'Work done', fkind: 'Type', width: 'Width, mm', stockM: 'Stock, m', rolls: 'Rolls', cpm: 'Cost per m', value: 'Stock value', title: 'Report' },
};

function exportXlsx(ctx) {
  const { db, user } = ctx;
  if (user.role === 'partner') throw new HttpError(403, 'forbidden'); // sherikka Excel berilmaydi
  const { from, to } = range(ctx, db);
  const group = GROUP_SQL[ctx.query.group] ? ctx.query.group : 'day';
  const file = reportFile(db, user, from, to, group);
  audit(ctx, 'export', 'report', null, { from, to, group });
  return { raw: { status: 200, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: file.filename, body: file.body } };
}

// Hisobot fayli (Excel): foydalanuvchi huquqiga qarab (usta — faqat o'zi). Telegram ham shundan foydalanadi.
function reportFile(db, user, from, to, group = 'day') {
  const L = { ...(XL[user.lang] || XL.ru) };
  if (filmUnit(db) === 'm2') L.m = { ru: 'кв.м', uz: 'kv.m', en: 'sq m' }[user.lang] || 'кв.м';
  const owner = user.role === 'owner';
  const masterId = owner ? null : user.id;
  const H = (arr) => arr.map((v) => ({ v, s: 1 }));
  const pbp = owner && partnerUser(db) ? partnerBpSetting(db) : 0; const pOn = pbp > 0;
  const periods = series(db, from, to, group, masterId, pbp);

  const sumRows = [[{ v: `${L.title}: ${from} — ${to}`, s: 6 }], [], H(owner ? [L.period, L.cars, L.revenue, L.film, L.other, L.net, L.owner, ...(pOn ? [L.partner] : []), L.master] : [L.period, L.cars, L.revenue, L.other, L.myShare])];
  const tot = owner ? Array(pOn ? 8 : 7).fill(0) : [0, 0, 0, 0];
  for (const r of periods) {
    const vals = owner ? [r.cars, r.revenue, r.film_cost, r.other_expenses, r.net_profit, r.owner_share - r.partner_share, ...(pOn ? [r.partner_share] : []), r.master_share] : [r.cars, r.revenue, r.other_expenses, r.master_share];
    vals.forEach((v, i) => { tot[i] += v; });
    sumRows.push([r.period, ...vals.map((v) => ({ v, s: 2 }))]);
  }
  sumRows.push([{ v: L.total, s: 5 }, ...tot.map((v) => ({ v, s: 4 }))]);
  // Dollar: hisob so'mda; bu qator faqat ma'lumot uchun (joriy kurs bo'yicha)
  const rate = usdRate(db);
  sumRows.push([], [{ v: L.rate, s: 5 }, { v: rate, s: 3 }], [{ v: L.totalUsd, s: 5 }, '', ...tot.slice(1).map((v) => ({ v: Math.round((v / rate) * 100) / 100, s: 3 }))]);

  const jobs = db.prepare(`${JOB_SELECT} WHERE j.work_date BETWEEN ? AND ? ${masterId ? 'AND j.master_id = ?' : ''} ORDER BY j.work_date, j.id LIMIT 50000`)
    .all(...(masterId ? [from, to, masterId] : [from, to]));
  const winL = (j) => (j.kind === 'work' ? winOf(j).map((w) => `${L.win[w.key]}${w.w_cm ? ` ${w.w_cm}×${w.h_cm} ${L.cm}` : ''}${w.vlt ? ` ${w.vlt}%` : ''}`).join('; ') : '');
  const kindL = (j) => (j.kind === 'work' ? L.work : L.reversal);
  const jobRows = [H(owner
    ? [L.date, L.masterName, L.car, L.plate, L.type, L.filmName, L.m, L.revenue, L.film, L.other, L.net, L.mShare, L.oShare, ...(pOn ? [L.partner] : []), L.kind, L.note, L.windows]
    : [L.date, L.car, L.plate, L.type, L.filmName, L.m, L.revenue, L.other, L.myShare, L.kind, L.done, L.windows])];
  for (const j of jobs) {
    jobRows.push(owner
      ? [j.work_date, j.master_name, j.car, j.plate, j.tint_name, j.film_name, { v: m(j.film_mm), s: 3 }, { v: j.revenue, s: 2 }, { v: j.film_cost, s: 2 }, { v: j.other_expenses, s: 2 }, { v: j.net_profit, s: 2 }, { v: j.master_share, s: 2 }, { v: j.owner_share - splitOf(j.owner_share, pbp), s: 2 }, ...(pOn ? [{ v: splitOf(j.owner_share, pbp), s: 2 }] : []), kindL(j), j.note, winL(j)]
      : [j.work_date, j.car, j.plate, j.tint_name, j.film_name, { v: m(j.film_mm), s: 3 }, { v: j.revenue, s: 2 }, { v: j.other_expenses, s: 2 }, { v: j.master_share, s: 2 }, kindL(j), j.kind === 'work' ? j.note : '', winL(j)]);
  }

  const sheets = [
    { name: L.summary, rows: sumRows, widths: owner ? [14, 8, 16, 20, 16, 16, 16, ...(pOn ? [16] : []), 16] : [14, 8, 16, 16, 16] },
    { name: L.jobs, rows: jobRows, widths: owner ? [12, 18, 22, 12, 20, 22, 9, 14, 14, 14, 14, 14, 14, ...(pOn ? [14] : []), 10, 28, 46] : [12, 22, 12, 20, 22, 9, 14, 14, 14, 10, 40, 46] },
  ];
  if (owner) {
    const films = db.prepare("SELECT * FROM films WHERE kind <> 'service' ORDER BY active DESC, name").all().map(filmOwner);
    sheets.push({
      name: L.stock, widths: [26, 14, 12, 12, 10, 18, 18],
      rows: [H([L.filmName, L.fkind, L.width, L.stockM, L.rolls, L.cpm, L.value]),
        ...films.map((f) => [f.name, f.kind, { v: f.width_mm, s: 2 }, { v: f.stock_m, s: 3 }, { v: f.rolls_equiv, s: 3 }, { v: f.cost_per_m, s: 3 }, { v: f.stock_value, s: 2 }])],
    });
  }
  return { filename: `report_${from}_${to}.xlsx`, body: buildXlsx(sheets) };
}
// Telegram uchun: egasining to'liq hisoboti
const buildOwnerReport = (db, from, to) => reportFile(db, db.prepare("SELECT * FROM users WHERE role='owner' AND active=1 ORDER BY id LIMIT 1").get(), from, to, 'day');

/* ---------- Marshrutlar ---------- */
// public: true — kirish shart emas. owner: true — faqat egasi.
const routes = [];
const route = (method, path, opts, fn) => routes.push({ method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), opts: typeof opts === 'function' ? {} : opts, fn: typeof opts === 'function' ? opts : fn });

const userDto = (u) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, lang: u.lang, instagram: u.instagram || '' });

// Holat + joriy foydalanuvchi (kirmagan bo'lsa user: null) — bitta so'rov, brauzer konsolida 401 shovqini yo'q
route('GET', '/api/status', { public: true }, (ctx) => ({ setup_needed: ctx.db.prepare('SELECT COUNT(*) c FROM users').get().c === 0, setup_code_required: !!process.env.SETUP_CODE, user: ctx.user ? userDto(ctx.user) : null }));

route('POST', '/api/setup', { public: true }, (ctx) => {
  const b = ctx.body;
  // Ochiq serverda birinchi kirgan kishi egasi bo'lib qolmasligi uchun: SETUP_CODE o'rnatilgan bo'lsa, kod shart
  const need = process.env.SETUP_CODE;
  if (need) {
    const key = `setup|${ctx.ip}`; const lock = ctx.limiter.blocked(key);
    if (lock > 0) throw new HttpError(429, 'too_many_attempts', { retry_after: lock });
    const got = Buffer.from(String(b.setup_code ?? '')), want = Buffer.from(need);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) { ctx.limiter.fail(key); throw new HttpError(403, 'setup_code_wrong'); }
  }
  const username = text(b.username, 'username', { min: 3, max: 32 }).toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) throw bad('username');
  const full_name = text(b.full_name, 'full_name', { min: 1, max: 80 });
  if (!A.validatePassword(b.password)) throw new HttpError(400, 'weak_password');
  const lang = ['ru', 'uz', 'en'].includes(b.lang) ? b.lang : 'ru';
  const id = tx(ctx.db, () => {
    if (ctx.db.prepare('SELECT COUNT(*) c FROM users').get().c > 0) throw new HttpError(409, 'setup_done');
    return Number(ctx.db.prepare("INSERT INTO users(username,full_name,role,pass_hash,lang,created_at) VALUES(?,?,'owner',?,?,?)")
      .run(username, full_name, A.hashPassword(b.password), lang, now()).lastInsertRowid);
  });
  ctx.user = ctx.db.prepare('SELECT * FROM users WHERE id=?').get(id);
  audit(ctx, 'setup', 'user', id);
  const token = A.createSession(ctx.db, id);
  return { user: userDto(ctx.user), setCookie: token };
});

route('POST', '/api/login', { public: true }, (ctx) => {
  const username = String(ctx.body.username || '').trim().toLowerCase().slice(0, 64);
  const password = String(ctx.body.password || '').slice(0, 200);
  const keys = [`${ctx.ip}|${username}`, `ip|${ctx.ip}`];
  const lock = Math.max(...keys.map((k) => ctx.limiter.blocked(k)));
  if (lock > 0) throw new HttpError(429, 'too_many_attempts', { retry_after: lock });
  const u = ctx.db.prepare('SELECT * FROM users WHERE username=?').get(username);
  const ok = A.verifyPassword(password, u ? u.pass_hash : A.DUMMY_HASH) && u && u.active;
  if (!ok) {
    keys.forEach((k) => ctx.limiter.fail(k));
    audit(ctx, 'login_failed', 'user', u?.id ?? null, { username });
    throw new HttpError(401, 'login_failed');
  }
  ctx.limiter.reset(keys[0]);
  ctx.user = u;
  audit(ctx, 'login', 'user', u.id);
  return { user: userDto(u), setCookie: A.createSession(ctx.db, u.id) };
});

route('POST', '/api/logout', { public: true }, (ctx) => {
  if (ctx.token) { ctx.db.prepare('DELETE FROM push_subs WHERE session_hash=?').run(A.sha256(ctx.token)); A.destroySession(ctx.db, ctx.token); }
  if (ctx.user) audit(ctx, 'logout', 'user', ctx.user.id);
  return { ok: true, clearCookie: true };
});

route('GET', '/api/me', (ctx) => ({ user: userDto(ctx.user) }));
// Ko'rish rejimi (egasi): kimning ko'zi bilan ko'rish mumkin. Kirish jurnalga yoziladi (jurnalni faqat egasi ko'radi)
route('GET', '/api/view-as/targets', { owner: true }, (ctx) => ({
  targets: ctx.db.prepare("SELECT id, full_name, role, active FROM users WHERE role IN ('master','partner') AND deleted_at IS NULL ORDER BY role, active DESC, full_name").all()
    .map((u) => ({ id: u.id, name: u.full_name, role: u.role, active: !!u.active }))
}));
route('POST', '/api/view-as', { owner: true }, (ctx) => {
  const u = ctx.db.prepare("SELECT id, full_name, role FROM users WHERE id=? AND role IN ('master','partner') AND deleted_at IS NULL").get(Number(ctx.body.user_id));
  if (!u) throw new HttpError(404, 'not_found');
  audit(ctx, 'view_as', 'user', u.id, { name: u.full_name, role: u.role });
  return { ok: true, user: userDto(ctx.db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) };
});

route('PATCH', '/api/me', (ctx) => {
  const b = ctx.body; const sets = []; const args = []; const changed = {};
  if (b.lang !== undefined) { if (!['ru', 'uz', 'en'].includes(b.lang)) throw bad('lang'); sets.push('lang=?'); args.push(b.lang); changed.lang = b.lang; }
  if (b.full_name !== undefined) { const n = text(b.full_name, 'full_name', { min: 1, max: 80 }); sets.push('full_name=?'); args.push(n); changed.full_name = n; }
  if (b.instagram !== undefined) { const ig = normIg(b.instagram); sets.push('instagram=?'); args.push(ig); changed.instagram = ig; }
  if (sets.length) { ctx.db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...args, ctx.user.id); audit(ctx, 'profile_update', 'user', ctx.user.id, changed); }
  return { user: userDto(ctx.db.prepare('SELECT * FROM users WHERE id=?').get(ctx.user.id)) };
});

route('POST', '/api/me/password', (ctx) => {
  if (!A.verifyPassword(String(ctx.body.current || ''), ctx.user.pass_hash)) throw new HttpError(400, 'wrong_password');
  if (!A.validatePassword(ctx.body.next)) throw new HttpError(400, 'weak_password');
  ctx.db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(A.hashPassword(ctx.body.next), ctx.user.id);
  A.destroyUserSessions(ctx.db, ctx.user.id); // boshqa qurilmalardagi sessiyalar yopiladi
  audit(ctx, 'password_change', 'user', ctx.user.id);
  return { ok: true, setCookie: A.createSession(ctx.db, ctx.user.id) };
});

// Yuqori lenta matni rolga qarab: usta — 'ticker_text', sherik — 'ticker_partner', egasi — 'ticker_owner' (bo'lmasa — standart ro'yxat)
const tickerFor = (db, user) => (user.role === 'master' ? getSetting(db, 'ticker_text') : user.role === 'partner' ? getSetting(db, 'ticker_partner') : user.role === 'owner' ? getSetting(db, 'ticker_owner') : '') || '';
const ownerFirstName = (db) => String(db.prepare("SELECT full_name FROM users WHERE role='owner' AND deleted_at IS NULL ORDER BY id LIMIT 1").get()?.full_name || '').trim().split(/\s+/)[0] || '';
route('GET', '/api/meta', (ctx) => {
  const { db, user } = ctx; const owner = isStaff(user);
  const films = db.prepare('SELECT * FROM films WHERE active=1 ORDER BY name').all();
  const cars = db.prepare(`SELECT car FROM jobs WHERE kind='work' ${owner ? '' : 'AND master_id=?'} GROUP BY car ORDER BY MAX(id) DESC LIMIT 60`)
    .all(...(owner ? [] : [user.id])).map((r) => r.car);
  const out = {
    studio_qr_url: getSetting(db, 'studio_qr_url') || '', review_url: getSetting(db, 'review_url') || '', warranty_text: getSetting(db, 'warranty_text') || '', studio_address: getSetting(db, 'studio_address') || '', studio_phone: getSetting(db, 'studio_phone') || '', warranty_price: getSetting(db, 'warranty_price') === '1', pay_has_qr: !!getSetting(db, 'pay_qr'), pay_text: getSetting(db, 'pay_text') || '',
    ticker: tickerFor(db, user), owner_name: ownerFirstName(db), owner_due: user.role === 'partner' ? partnerDebt(db) : undefined, partner_debt: user.role === 'owner' ? partnerDebt(db) : undefined, partner_name: user.role === 'owner' ? (partnerUser(db)?.full_name || '') : undefined, thanks: getSetting(db, 'thanks_text') || '', today: today(db), currency: 'UZS', film_unit: filmUnit(db), film_waste_pct: wastePct(db), ...rateDto(db), cars,
    tint_types: db.prepare('SELECT id,name FROM tint_types WHERE active=1 ORDER BY sort,name').all(),
    films: films.map(owner ? filmOwner : filmMaster),
  };
  if (owner) {
    out.masters = db.prepare("SELECT id, full_name FROM users WHERE role='master' AND active=1 ORDER BY full_name").all();
    out.default_low_stock_m = Number(getSetting(db, 'low_stock_mm')) / 1000;
    const pu = partnerUser(db); if (pu) out.partner = { name: pu.full_name, pct: bpToPct(partnerBpSetting(db)) };
  }
  return out;
});

route('POST', '/api/jobs/preview', (ctx) => ({ preview: previewDto(ctx, prepareJob(ctx, ctx.body)) }));

route('POST', '/api/jobs', (ctx) => {
  const { db } = ctx;
  const out = tx(db, () => {
    const p = prepareJob(ctx, ctx.body);
    // Qoldiq tranzaksiya ichida qayta tekshiriladi (ikki ish bir vaqtda tushganda ham manfiyga ketmaydi)
    for (const l of p.lines) {
      const fresh = db.prepare('SELECT stock_mm FROM films WHERE id=?').get(l.film.id);
      if (fresh.stock_mm < l.mm) throw new HttpError(409, 'insufficient_stock', { available_m: m(fresh.stock_mm) });
    }
    for (const l of p.lines) db.prepare('UPDATE films SET stock_mm = stock_mm - ? WHERE id=?').run(l.mm, l.film.id);
    let clientId = null;
    if (p.phone) { // mijoz telefon bo'yicha topiladi yoki yaratiladi
      db.prepare('INSERT INTO clients(phone,name,tg,created_at) VALUES(?,?,?,?) ON CONFLICT(phone) DO NOTHING').run(p.phone, p.clientName, p.clientTg, now());
      const cl = db.prepare('SELECT id, name, tg FROM clients WHERE phone=?').get(p.phone); clientId = cl.id;
      if ((!cl.name && p.clientName) || (!cl.tg && p.clientTg)) db.prepare('UPDATE clients SET name=?, tg=? WHERE id=?').run(cl.name || p.clientName, cl.tg || p.clientTg, cl.id);
    }
    const id = Number(db.prepare(`INSERT INTO jobs(id,kind,master_id,film_id,tint_type_id,tint_name,car,plate,film_mm,revenue,other_expenses,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,note,windows,work_date,created_by,created_at,client_id,pay_method,partner_bp)
      VALUES(?,'work',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nextJobId(db), p.master.id, p.film.id, p.tint.id, p.tint.name, p.car, p.plate, p.filmMm, p.revenue, p.other, p.film.cost_per_m, p.calc.filmCost, p.calc.netProfit, p.masterBp, p.calc.masterShare, p.calc.ownerShare, p.note, JSON.stringify(p.windows), p.workDate, ctx.user.id, now(), clientId, p.payMethod, p.partnerBpVal).lastInsertRowid);
    for (const l of p.lines.slice(1)) db.prepare('INSERT INTO job_extra_films(job_id,film_id,film_mm,cost_per_m,cost) VALUES(?,?,?,?,?)').run(id, l.film.id, l.mm, l.film.cost_per_m, l.cost);
    if (p.debt > 0) db.prepare('INSERT INTO debts(job_id,amount,created_at) VALUES(?,?,?)').run(id, p.debt, now());
    if (p.appointmentId) db.prepare("UPDATE appointments SET status='done', job_id=? WHERE id=?").run(id, p.appointmentId);
    if (p.photoId) { // surat faqat o'zi yuklagan, hali bog'lanmagan bo'lsa ishga ulanadi
      const ph = db.prepare('SELECT user_id, job_id FROM job_photos WHERE id=?').get(p.photoId);
      if (!ph || ph.job_id !== null || ph.user_id !== ctx.user.id) throw bad('photo_id');
      db.prepare('UPDATE job_photos SET job_id=? WHERE id=?').run(id, p.photoId);
    }
    TG.enqueueJob(db, id, 'create');
    audit(ctx, 'job_create', 'job', id, { car: p.car, photo: !!p.photoId, client: !!clientId, master_id: p.master.id, film_id: p.film.id, films: p.lines.length, film_m: m(p.filmMm), windows: p.windows.length, revenue: p.revenue, net_profit: p.calc.netProfit, master_share: p.calc.masterShare, owner_share: p.calc.ownerShare });
    return { id, p };
  });
  ctx.kick?.(); // Telegram navbatini darhol yuborish (javobni kutdirmaydi)
  const job = ctx.db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(out.id);
  const res = { job: jobDto(ctx, job) };
  if (ctx.user.role === 'master') { // ustaga darhol: bugun va oy bo'yicha topgani
    const t = today(db);
    res.today = totalsMaster(totals(db, t, t, ctx.user.id)); res.month = totalsMaster(totals(db, t.slice(0, 8) + '01', t, ctx.user.id));
  }
  return res;
});

// Ishni butunlay o'chirish (faqat egasi). Yozuv (bekor qilingan bo'lsa — uning juftligi ham) ro'yxatdan, hisobotlardan va Excel'dan yo'qoladi,
// plyonka omborga qaytadi; jurnalda esa bitta "ish o'chirildi" yozuvi qoladi. Baza himoyasi faqat shu tranzaksiya ichida vaqtincha ochiladi.
route('POST', '/api/jobs/:id/delete', { owner: true }, (ctx) => {
  const reason = text(ctx.body.reason, 'reason', { min: 3, max: 300 });
  const { db } = ctx;
  const info = tx(db, () => {
    const j = db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(Number(ctx.params.id));
    if (!j) throw new HttpError(404, 'not_found');
    const work = j.kind === 'work' ? j : db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(j.reversal_of);
    const rev = db.prepare('SELECT id FROM jobs WHERE reversal_of=?').get(work.id);
    const ids = rev ? [rev.id, work.id] : [work.id]; // avval bekor yozuvi, keyin asl (reversal_of bog'lanishi)
    if (!rev) for (const l of filmLines(work)) db.prepare('UPDATE films SET stock_mm = stock_mm + ? WHERE id=?').run(l.film_mm, l.film_id); // bekor qilingan ishda plyonka allaqachon qaytgan
    for (const id of ids) db.prepare("DELETE FROM telegram_outbox WHERE status='pending' AND kind='job' AND json_extract(payload,'$.job_id')=?").run(id);
    setSetting(db, 'job_id_floor', nextJobId(db) - 1); // eng katta ishlatilgan raqamni saqlab qo'yamiz
    db.exec('DROP TRIGGER jobs_no_delete'); db.exec('DROP TRIGGER jobextras_no_delete');
    try {
      for (const id of ids) { db.prepare('DELETE FROM job_sends WHERE job_id=?').run(id); db.prepare('DELETE FROM debt_payments WHERE debt_id IN (SELECT id FROM debts WHERE job_id=?)').run(id); db.prepare('DELETE FROM debts WHERE job_id=?').run(id); db.prepare('DELETE FROM job_extra_films WHERE job_id=?').run(id); db.prepare('DELETE FROM job_photos WHERE job_id=?').run(id); db.prepare('DELETE FROM jobs WHERE id=?').run(id); }
    } finally { db.exec(JOBS_NO_DELETE); db.exec(EXTRA_NO_DELETE); }
    audit(ctx, 'job_delete', 'job', work.id, { car: work.car, plate: work.plate, master: work.master_name, work_date: work.work_date, film_m: m(work.film_mm), revenue: work.revenue, net_profit: work.net_profit, was_reversed: !!rev, reason });
    TG.enqueueDeleted(db, { id: work.id, car: work.car, plate: work.plate, master_name: work.master_name, work_date: work.work_date, revenue: work.revenue, reason });
    return { ids };
  });
  ctx.kick?.();
  return { deleted: info.ids };
});

// Usta/egasi mijozga talon yoki xabar yuborganini belgilaydi (usta — faqat o'z ishlari uchun). Takroran yuborish ham yoziladi.
route('POST', '/api/jobs/:id/sent', (ctx) => {
  const { db, user } = ctx;
  if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  const kind = ctx.body.kind;
  if (kind !== 'warranty' && kind !== 'message') throw bad('kind');
  const j = db.prepare('SELECT id, kind, master_id FROM jobs WHERE id=?').get(Number(ctx.params.id));
  if (!j || j.kind !== 'work') throw new HttpError(404, 'not_found');
  if (user.role === 'master' && j.master_id !== user.id) throw new HttpError(403, 'forbidden');
  db.prepare('INSERT INTO job_sends(job_id, kind, user_id, created_at) VALUES(?,?,?,?)').run(j.id, kind, user.id, now());
  return { job: jobDto(ctx, db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(j.id)) };
});

route('POST', '/api/jobs/:id/reverse', { owner: true }, (ctx) => {
  const reason = text(ctx.body.reason, 'reason', { min: 3, max: 300 });
  const { db } = ctx;
  const id = tx(db, () => {
    const j = db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(Number(ctx.params.id));
    if (!j) throw new HttpError(404, 'not_found');
    if (j.kind !== 'work') throw new HttpError(400, 'invalid_field', { field: 'id' });
    if (db.prepare('SELECT 1 FROM jobs WHERE reversal_of=?').get(j.id)) throw new HttpError(409, 'already_reversed');
    const n = F.negateJob(j);
    const rid = Number(db.prepare(`INSERT INTO jobs(id,kind,reversal_of,master_id,film_id,tint_type_id,tint_name,car,plate,film_mm,revenue,other_expenses,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,note,work_date,created_by,created_at,pay_method,partner_bp)
      VALUES(?,'reversal',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nextJobId(db), j.id, j.master_id, j.film_id, j.tint_type_id, j.tint_name, j.car, j.plate, n.film_mm, n.revenue, n.other_expenses, j.film_cost_per_m, n.film_cost, n.net_profit, j.master_bp, n.master_share, n.owner_share, reason, today(db), ctx.user.id, now(), j.pay_method, j.partner_bp).lastInsertRowid);
    for (const l of filmLines(j)) db.prepare('UPDATE films SET stock_mm = stock_mm + ? WHERE id=?').run(l.film_mm, l.film_id); // plyonka omborga qaytadi
    for (const e of db.prepare('SELECT * FROM job_extra_films WHERE job_id=?').all(j.id)) { // bekor yozuvida ham qo'shimcha plyonkalar teskari ishora bilan (hisobotlar to'g'ri jamlansin)
      db.prepare('INSERT INTO job_extra_films(job_id,film_id,film_mm,cost_per_m,cost) VALUES(?,?,?,?,?)').run(rid, e.film_id, -e.film_mm, e.cost_per_m, -e.cost);
    }
    TG.enqueueJob(db, rid, 'reverse');
    audit(ctx, 'job_reverse', 'job', j.id, { reversal_id: rid, reason, revenue: j.revenue, net_profit: j.net_profit });
    return rid;
  });
  ctx.kick?.();
  return { job: jobDto(ctx, db.prepare(`${JOB_SELECT} WHERE j.id=?`).get(id)) };
});

route('GET', '/api/jobs', (ctx) => {
  const { db, user } = ctx;
  const q = String(ctx.query.q || '').trim().slice(0, 40);
  const { from, to } = q.length >= 2 ? { from: '2015-01-01', to: today(db) } : range(ctx, db); // qidiruv — barcha sanalar bo'yicha
  const limit = Math.min(Math.max(parseInt(ctx.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(ctx.query.offset, 10) || 0, 0);
  let masterId = user.role === 'master' ? user.id : (ctx.query.master ? Number(ctx.query.master) : null);
  if (masterId !== null && !Number.isInteger(masterId)) throw bad('master');
  const rows = listJobs(ctx, { from, to, masterId, q: q.length >= 2 ? q : '', photo: ctx.query.photo === '1', nophone: ctx.query.nophone === '1', limit: limit + 1, offset });
  return { jobs: rows.slice(0, limit).map((r) => jobDto(ctx, r)), has_more: rows.length > limit };
});

/* ----- Mijozlar (faqat egasi): telefon bo'yicha jamlangan; eslatish ro'yxati ----- */
const clientDto = (r, due) => ({ id: r.id, phone: r.phone, name: r.name, tg: r.tg || '', last_tint: r.last_tint || '', last_film: r.last_film || '', note: r.note, visits: r.visits, last_visit: r.last_visit, last_photo: r.last_photo || null, reminded_at: r.reminded_at, due: !!due(r) });
route('GET', '/api/clients', { owner: true }, (ctx) => {
  const { db } = ctx; const t0 = today(db); const w = REM.dueWhere(db, t0);
  const limit = Math.min(Math.max(parseInt(ctx.query.limit, 10) || 30, 1), 100);
  const offset = Math.max(parseInt(ctx.query.offset, 10) || 0, 0);
  const where = ['x.visits > 0']; const args = [];
  const q = String(ctx.query.q || '').trim().slice(0, 40);
  if (q) { const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`; const dig = q.replace(/\D/g, ''); where.push("(x.name LIKE ? ESCAPE '\\' OR x.note LIKE ? ESCAPE '\\' OR x.tg LIKE ? ESCAPE '\\'" + (dig ? " OR x.phone LIKE ? ESCAPE '\\'" : '') + ')'); args.push(like, like, like); if (dig) args.push(`%${dig}%`); }
  if (ctx.query.due === '1') { where.push(`(${w.sql})`); args.push(...w.args); }
  const rows = db.prepare(`SELECT x.* ${REM.CLIENT_FROM} WHERE ${where.join(' AND ')} ORDER BY x.last_visit ${ctx.query.due === '1' ? 'ASC' : 'DESC'}, x.id DESC LIMIT ? OFFSET ?`).all(...args, limit + 1, offset);
  const n = REM.days(db); const limitDate = n ? REM.addDays(t0, -n) : null;
  const due = (r) => n && r.visits > 0 && r.last_visit <= limitDate && (!r.reminded_at || r.reminded_at.slice(0, 10) < r.last_visit);
  const due_count = n ? db.prepare(`SELECT COUNT(*) c ${REM.CLIENT_FROM} WHERE ${w.sql}`).get(...w.args).c : 0;
  const nophone_count = db.prepare("SELECT COUNT(*) c FROM jobs j WHERE j.client_id IS NULL AND j.kind='work' AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of = j.id)").get().c;
  return { clients: rows.slice(0, limit).map((r) => clientDto(r, due)), has_more: rows.length > limit, due_count, nophone_count, reminder_days: n };
});

route('GET', '/api/clients/:id', { owner: true }, (ctx) => {
  const { db } = ctx; const id = Number(ctx.params.id);
  const c = db.prepare('SELECT * FROM clients WHERE id=?').get(id);
  if (!c) throw new HttpError(404, 'not_found');
  const jobs = db.prepare(`${JOB_SELECT} WHERE j.client_id=? AND j.kind='work' ORDER BY j.work_date DESC, j.id DESC LIMIT 100`).all(id).map((r) => jobDto(ctx, r));
  return { client: { id: c.id, phone: c.phone, name: c.name, tg: c.tg, note: c.note, reminded_at: c.reminded_at, created_at: c.created_at }, jobs, reminder_text: getSetting(db, 'rem_text') || '' };
});

route('PATCH', '/api/clients/:id', { owner: true }, (ctx) => {
  const { db } = ctx; const c = db.prepare('SELECT * FROM clients WHERE id=?').get(Number(ctx.params.id));
  if (!c) throw new HttpError(404, 'not_found');
  const b = ctx.body; const out = {};
  if (b.name !== undefined) out.name = text(b.name, 'client_name', { max: 60 });
  if (b.note !== undefined) out.note = text(b.note, 'note', { max: 500, multiline: true });
  if (b.tg !== undefined) out.tg = normTg(b.tg);
  if (b.phone !== undefined) {
    const ph = normPhone(b.phone, 'client_phone'); if (!ph) throw bad('client_phone');
    if (ph !== c.phone && db.prepare('SELECT 1 FROM clients WHERE phone=? AND id<>?').get(ph, c.id)) throw new HttpError(409, 'phone_exists');
    out.phone = ph;
  }
  const keys = Object.keys(out).filter((k) => out[k] !== c[k]);
  if (keys.length) {
    db.prepare(`UPDATE clients SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...keys.map((k) => out[k]), c.id);
    audit(ctx, 'client_update', 'client', c.id, { changed: keys });
  }
  return { client: db.prepare('SELECT id, phone, name, tg, note, reminded_at FROM clients WHERE id=?').get(c.id) };
});

// Ishga telefon keyin qo'shiladi (mijoz bazasiga tushadi). Egasi — istalgan ish, usta — faqat o'zining ishi. Faqat bo'sh joyga, bir marta.
route('POST', '/api/jobs/:id/client', (ctx) => {
  const { db, user } = ctx;
  if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  const j = db.prepare('SELECT id, kind, master_id, client_id FROM jobs WHERE id=?').get(Number(ctx.params.id));
  if (!j || j.kind !== 'work' || (user.role === 'master' && j.master_id !== user.id)) throw new HttpError(404, 'not_found');
  if (j.client_id) throw new HttpError(409, 'client_set');
  const b = ctx.body || {};
  const ph = normPhone(b.phone, 'client_phone'); if (!ph) throw bad('client_phone');
  const name = b.name === undefined ? '' : text(b.name, 'client_name', { max: 60 });
  const tg = b.tg === undefined ? '' : normTg(b.tg);
  const c = tx(ctx.db, () => {
    db.prepare('INSERT INTO clients(phone, name, tg, created_at) VALUES(?,?,?,?) ON CONFLICT(phone) DO NOTHING').run(ph, name, tg, now());
    const cur = db.prepare('SELECT * FROM clients WHERE phone=?').get(ph);
    if ((name && !cur.name) || (tg && !cur.tg)) db.prepare('UPDATE clients SET name=?, tg=? WHERE id=?').run(cur.name || name, cur.tg || tg, cur.id); // mavjud mijozning bo'sh maydonlari to'ldiriladi
    db.prepare('UPDATE jobs SET client_id=? WHERE id=? AND client_id IS NULL').run(cur.id, j.id);
    audit(ctx, 'job_client', 'job', j.id, { client_id: cur.id });
    return db.prepare('SELECT id, phone, name, tg FROM clients WHERE id=?').get(cur.id);
  });
  return { client: c };
});

route('POST', '/api/clients/:id/reminded', { owner: true }, (ctx) => {
  const { db } = ctx; const c = db.prepare('SELECT id FROM clients WHERE id=?').get(Number(ctx.params.id));
  if (!c) throw new HttpError(404, 'not_found');
  db.prepare('UPDATE clients SET reminded_at=? WHERE id=?').run(now(), c.id);
  audit(ctx, 'client_reminded', 'client', c.id, {});
  return { ok: true };
});


/* ----- Mashinalar katalogi: model nomi + oyna o'lchamlari (sm). Egasi va usta o'qiydi/yozadi, sherik — yo'q. O'lchamlarni faqat egasi/usta kiritadi, dastur o'zi o'ylab topmaydi ----- */
const carKey = (n) => n.toLowerCase().replace(/\s+/g, ' ');
const carDto = (r) => { let sizes = {}; try { sizes = JSON.parse(r.sizes || '{}'); } catch { /* buzilgan JSON — bo'sh */ } return { id: r.id, name: r.name, sizes }; };
// {kalit: {w_cm,h_cm} | null} → tozalangan; null — o'chirish (faqat egasi)
function parseCarSizes(v, canDelete) {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('sizes');
  const out = {};
  for (const [k, w] of Object.entries(v)) {
    if (!CAR_PARTS.includes(k)) throw bad('sizes');
    if (w === null) { if (!canDelete) throw new HttpError(403, 'forbidden'); out[k] = null; continue; }
    if (!w || typeof w !== 'object') throw bad('sizes');
    const wc = num(w.w_cm, 'sizes', { min: 1, max: 500 }), hc = num(w.h_cm, 'sizes', { min: 1, max: 500 });
    out[k] = { w_cm: Math.round(wc * 10) / 10, h_cm: Math.round(hc * 10) / 10 };
  }
  return out;
}
const needCarUser = (ctx) => { if (ctx.user.role === 'partner') throw new HttpError(403, 'forbidden'); };
route('GET', '/api/cars', (ctx) => {
  needCarUser(ctx);
  return { cars: ctx.db.prepare('SELECT * FROM car_models ORDER BY name COLLATE NOCASE').all().map(carDto), parts: CAR_PARTS };
});
route('POST', '/api/cars', (ctx) => {
  needCarUser(ctx); const { db, user } = ctx;
  const name = text(ctx.body.name, 'name', { min: 2, max: 60 });
  const dup = db.prepare('SELECT id FROM car_models WHERE name_key=?').get(carKey(name));
  if (dup) throw new HttpError(409, 'exists', { id: dup.id });
  const sizes = parseCarSizes(ctx.body.sizes, false);
  const id = Number(db.prepare('INSERT INTO car_models(name,name_key,sizes,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(name, carKey(name), JSON.stringify(sizes), user.id, now(), now()).lastInsertRowid);
  audit(ctx, 'car_create', 'car', id, { name, parts: Object.keys(sizes).length });
  return { car: carDto(db.prepare('SELECT * FROM car_models WHERE id=?').get(id)) };
});
route('PATCH', '/api/cars/:id', (ctx) => {
  needCarUser(ctx); const { db, user } = ctx;
  const c = db.prepare('SELECT * FROM car_models WHERE id=?').get(Number(ctx.params.id));
  if (!c) throw new HttpError(404, 'not_found');
  const b = ctx.body; const cur = carDto(c).sizes; let name = c.name;
  if (b.name !== undefined) {
    if (user.role !== 'owner') throw new HttpError(403, 'forbidden');
    name = text(b.name, 'name', { min: 2, max: 60 });
    if (db.prepare('SELECT 1 FROM car_models WHERE name_key=? AND id<>?').get(carKey(name), c.id)) throw new HttpError(409, 'exists');
  }
  const upd = parseCarSizes(b.sizes, user.role === 'owner');
  for (const [k, w] of Object.entries(upd)) { if (w === null) delete cur[k]; else cur[k] = w; }
  db.prepare('UPDATE car_models SET name=?, name_key=?, sizes=?, updated_at=? WHERE id=?').run(name, carKey(name), JSON.stringify(cur), now(), c.id);
  audit(ctx, 'car_update', 'car', c.id, { name, changed: Object.keys(upd) });
  return { car: carDto(db.prepare('SELECT * FROM car_models WHERE id=?').get(c.id)) };
});
route('POST', '/api/cars/:id/delete', { owner: true }, (ctx) => {
  const c = ctx.db.prepare('SELECT id, name FROM car_models WHERE id=?').get(Number(ctx.params.id));
  if (!c) throw new HttpError(404, 'not_found');
  ctx.db.prepare('DELETE FROM car_models WHERE id=?').run(c.id);
  audit(ctx, 'car_delete', 'car', c.id, { name: c.name });
  return { ok: true };
});

/* ----- Ustalarga to'lovlar: ishlab topgani (barcha ishlardan usta ulushi) − berilgani = qoldiq. To'lovni faqat egasi yozadi; usta o'zinikini ko'radi ----- */
const earnedOf = (db, id) => db.prepare('SELECT COALESCE(SUM(master_share),0) s FROM jobs WHERE master_id=?').get(id).s;
const paidOf = (db, id) => db.prepare('SELECT COALESCE(SUM(amount),0) s FROM payouts WHERE master_id=?').get(id).s;
const deductedOf = (db, id) => db.prepare("SELECT COALESCE(SUM(deduct),0) s FROM defects WHERE master_id=? AND status='deduct'").get(id).s;
const balanceOf = (db, id) => earnedOf(db, id) - paidOf(db, id) - deductedOf(db, id);
const payoutDto = (r) => ({ id: r.id, master_id: r.master_id, master_name: r.master_name, amount: r.amount, paid_on: r.paid_on, note: r.note });
const PAYOUT_SELECT = 'SELECT p.*, u.full_name AS master_name FROM payouts p JOIN users u ON u.id = p.master_id';

const partnerPayoutDto = (r) => ({ id: r.id, amount: r.amount, paid_on: r.paid_on, note: r.note });
route('GET', '/api/partner-payouts', { owner: true }, (ctx) => {
  const { db } = ctx; const pu = partnerUser(db);
  const days = partnerDays(db).filter((d) => d.owed > 0 || d.received > 0);
  return { partner_name: pu ? pu.full_name : '', debt: days.reduce((s, d) => s + d.debt, 0), days, items: db.prepare('SELECT * FROM partner_payouts ORDER BY paid_on DESC, id DESC LIMIT 100').all().map(partnerPayoutDto) };
});
route('POST', '/api/partner-payouts', { owner: true }, (ctx) => {
  const { db } = ctx; const b = ctx.body;
  const amount = num(b.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const t = today(db); const paidOn = b.paid_on === undefined || b.paid_on === '' ? t : b.paid_on;
  if (!isDate(paidOn) || paidOn > t) throw bad('paid_on');
  const note = text(b.note, 'note', { max: 200 });
  const id = Number(db.prepare('INSERT INTO partner_payouts(amount,paid_on,note,created_by,created_at) VALUES(?,?,?,?,?)').run(amount, paidOn, note, ctx.user.id, now()).lastInsertRowid);
  audit(ctx, 'partner_payout_create', 'partner_payout', id, { amount, paid_on: paidOn });
  return { payout: partnerPayoutDto(db.prepare('SELECT * FROM partner_payouts WHERE id=?').get(id)), debt: partnerDebt(db) };
});
// Oddiy usul: egasi faqat "qancha oldim" deb yozadi — server o'zi eng eski ochiq kundan boshlab yopib chiqadi (kunlar mustaqil, lekin
// egasiga alohida kun tanlashni so'ramaymiz). Tugma "Получил деньги" shu yo'lni to'liq qarz summasi bilan chaqiradi.
route('POST', '/api/partner-payouts/receive', { owner: true }, (ctx) => {
  const { db } = ctx; const b = ctx.body;
  const reqAmount = num(b.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const note = text(b.note, 'note', { max: 200 });
  const days = partnerDays(db).filter((d) => d.debt > 0).sort((a, c) => (a.date < c.date ? -1 : 1));
  if (!days.length) throw new HttpError(409, 'no_debt');
  let amount = Math.min(reqAmount, days.reduce((s, d) => s + d.debt, 0));
  const t = now();
  for (const d of days) {
    if (amount <= 0) break;
    const take = Math.min(amount, d.debt);
    const id = Number(db.prepare('INSERT INTO partner_payouts(amount,paid_on,note,created_by,created_at) VALUES(?,?,?,?,?)').run(take, d.date, note, ctx.user.id, t).lastInsertRowid);
    audit(ctx, 'partner_payout_create', 'partner_payout', id, { amount: take, paid_on: d.date });
    amount -= take;
  }
  return { debt: partnerDebt(db) };
});
// Qo'lda qarz qo'shish (masalan, eski/avvalgi qarzni ham hisobga olish uchun) — xuddi ishdan kelgan qarz kabi, lentada ham ko'rinadi.
route('POST', '/api/partner-debt/add', { owner: true }, (ctx) => {
  const { db } = ctx; const b = ctx.body;
  const amount = num(b.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const note = text(b.note, 'note', { max: 200 });
  const id = Number(db.prepare('INSERT INTO partner_debt_adjustments(amount,note,created_by,created_at) VALUES(?,?,?,?)').run(amount, note, ctx.user.id, now()).lastInsertRowid);
  audit(ctx, 'partner_debt_add', 'partner_debt_adjustment', id, { amount, note });
  return { debt: partnerDebt(db) };
});
route('POST', '/api/partner-payouts/:id/delete', { owner: true }, (ctx) => {
  const { db } = ctx; const p = db.prepare('SELECT * FROM partner_payouts WHERE id=?').get(Number(ctx.params.id));
  if (!p) throw new HttpError(404, 'not_found');
  db.prepare('DELETE FROM partner_payouts WHERE id=?').run(p.id);
  audit(ctx, 'partner_payout_delete', 'partner_payout', p.id, { amount: p.amount, paid_on: p.paid_on });
  return { ok: true };
});
route('GET', '/api/payouts', (ctx) => {
  const { db, user } = ctx;
  if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  if (user.role === 'master') {
    const earned = earnedOf(db, user.id), paid = paidOf(db, user.id), deducted = deductedOf(db, user.id);
    return { earned, paid, deducted, balance: earned - paid - deducted, items: db.prepare(`${PAYOUT_SELECT} WHERE p.master_id=? ORDER BY p.paid_on DESC, p.id DESC LIMIT 100`).all(user.id).map(payoutDto) };
  }
  const masters = db.prepare("SELECT id, full_name FROM users WHERE role='master' AND deleted_at IS NULL ORDER BY active DESC, full_name").all().map((u) => {
    const earned = earnedOf(db, u.id), paid = paidOf(db, u.id), deducted = deductedOf(db, u.id); return { id: u.id, name: u.full_name, earned, paid, deducted, balance: earned - paid - deducted };
  });
  const mid = ctx.query.master ? Number(ctx.query.master) : null;
  const items = db.prepare(`${PAYOUT_SELECT} ${mid ? 'WHERE p.master_id=?' : ''} ORDER BY p.paid_on DESC, p.id DESC LIMIT 100`).all(...(mid ? [mid] : [])).map(payoutDto);
  return { masters, items };
});
route('POST', '/api/payouts', { owner: true }, (ctx) => {
  const { db } = ctx; const b = ctx.body;
  const u = db.prepare("SELECT id FROM users WHERE id=? AND role='master' AND deleted_at IS NULL").get(num(b.master_id, 'master_id', { int: true, min: 1 }));
  if (!u) throw bad('master_id');
  const amount = num(b.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const t = today(db); const paidOn = b.paid_on === undefined || b.paid_on === '' ? t : b.paid_on;
  if (!isDate(paidOn) || paidOn > t) throw bad('paid_on');
  const note = text(b.note, 'note', { max: 200 });
  const id = Number(db.prepare('INSERT INTO payouts(master_id,amount,paid_on,note,created_by,created_at) VALUES(?,?,?,?,?,?)').run(u.id, amount, paidOn, note, ctx.user.id, now()).lastInsertRowid);
  audit(ctx, 'payout_create', 'payout', id, { master_id: u.id, amount, paid_on: paidOn });
  return { payout: payoutDto(db.prepare(`${PAYOUT_SELECT} WHERE p.id=?`).get(id)), balance: balanceOf(db, u.id) };
});
route('POST', '/api/payouts/:id/delete', { owner: true }, (ctx) => {
  const p = ctx.db.prepare('SELECT * FROM payouts WHERE id=?').get(Number(ctx.params.id));
  if (!p) throw new HttpError(404, 'not_found');
  ctx.db.prepare('DELETE FROM payouts WHERE id=?').run(p.id);
  audit(ctx, 'payout_delete', 'payout', p.id, { master_id: p.master_id, amount: p.amount, paid_on: p.paid_on });
  return { ok: true, balance: balanceOf(ctx.db, p.master_id) };
});

/* ----- Studiya xarajatlari: ijara, kommunal, reklama, sarf materiallari... Faqat egasi yozadi; egasi va sherik ko'radi.
   Ustalarga to'lovlar bu yerga yozilmaydi — ular ish ulushida allaqachon hisobga olingan. Takrorlanuvchi xarajat har oyda o'zi qo'shiladi. ----- */
const EXPENSE_CATS = ['rent', 'utilities', 'ads', 'supplies', 'salary', 'tools', 'other'];
const ymNext = (ym) => { const [y, mo] = ym.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const ymPrev = (ym) => { const [y, mo] = ym.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };
// Muddati kelgan oylar uchun shablondan xarajat yaratadi (oyiga bir marta; "last_made" — oxirgi yaratilgan oy)
function runRecurring(db) {
  const t = today(db);
  const list = db.prepare('SELECT * FROM expense_templates WHERE active=1 AND last_made < ?').all(t.slice(0, 7));
  if (!list.length) return;
  tx(db, () => {
    for (const tp of list) {
      let ym = ymNext(tp.last_made); let last = tp.last_made; let guard = 0;
      while (ym <= t.slice(0, 7) && guard++ < 60) {
        const date = `${ym}-${String(tp.day).padStart(2, '0')}`; if (date > t) break;
        db.prepare('INSERT INTO expenses(spent_on,category,amount,pay_method,note,template_id,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
          .run(date, tp.category, tp.amount, tp.pay_method, tp.note, tp.id, tp.created_by, now());
        last = ym; ym = ymNext(ym);
      }
      if (last !== tp.last_made) db.prepare('UPDATE expense_templates SET last_made=? WHERE id=?').run(last, tp.id);
    }
  });
}
const expenseDto = (r) => ({ id: r.id, spent_on: r.spent_on, category: r.category, amount: r.amount, pay_method: r.pay_method, note: r.note, recurring: r.template_id !== null });
const templateDto = (r) => ({ id: r.id, category: r.category, amount: r.amount, day: r.day, note: r.note });
route('GET', '/api/expenses', { staff: true }, (ctx) => {
  const { db } = ctx; runRecurring(db); const { from, to } = range(ctx, db);
  const total = db.prepare('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE spent_on BETWEEN ? AND ?').get(from, to).s;
  return {
    from, to, total, categories: EXPENSE_CATS,
    items: db.prepare('SELECT * FROM expenses WHERE spent_on BETWEEN ? AND ? ORDER BY spent_on DESC, id DESC LIMIT 500').all(from, to).map(expenseDto),
    by_cat: db.prepare('SELECT category, SUM(amount) amount FROM expenses WHERE spent_on BETWEEN ? AND ? GROUP BY category ORDER BY amount DESC').all(from, to),
    templates: db.prepare('SELECT * FROM expense_templates WHERE active=1 ORDER BY day, id').all().map(templateDto),
  };
});
route('POST', '/api/expenses', { owner: true }, (ctx) => {
  const { db, user } = ctx; const b = ctx.body; const t = today(db);
  const category = String(b.category ?? ''); if (!EXPENSE_CATS.includes(category)) throw bad('category');
  const amount = num(b.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const spentOn = b.spent_on === undefined || b.spent_on === '' ? t : b.spent_on; if (!isDate(spentOn) || spentOn > t) throw bad('spent_on');
  const pay = b.pay_method === undefined || b.pay_method === '' ? 'cash' : String(b.pay_method); if (!PAY_METHODS.includes(pay)) throw bad('pay_method');
  const note = text(b.note, 'note', { max: 200 });
  const id = tx(db, () => {
    let tid = null;
    if (b.repeat === true || b.repeat === 'on' || b.repeat === 1) {
      tid = Number(db.prepare('INSERT INTO expense_templates(category,amount,day,pay_method,note,last_made,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(category, amount, Math.min(28, Number(spentOn.slice(8))), pay, note, spentOn.slice(0, 7), user.id, now()).lastInsertRowid);
    }
    return Number(db.prepare('INSERT INTO expenses(spent_on,category,amount,pay_method,note,template_id,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(spentOn, category, amount, pay, note, tid, user.id, now()).lastInsertRowid);
  });
  audit(ctx, 'expense_create', 'expense', id, { category, amount, spent_on: spentOn, repeat: !!b.repeat });
  return { expense: expenseDto(db.prepare('SELECT * FROM expenses WHERE id=?').get(id)) };
});
route('POST', '/api/expenses/:id/delete', { owner: true }, (ctx) => {
  const e = ctx.db.prepare('SELECT * FROM expenses WHERE id=?').get(Number(ctx.params.id));
  if (!e) throw new HttpError(404, 'not_found');
  ctx.db.prepare('DELETE FROM expenses WHERE id=?').run(e.id);
  audit(ctx, 'expense_delete', 'expense', e.id, { category: e.category, amount: e.amount, spent_on: e.spent_on });
  return { ok: true };
});
route('POST', '/api/expense-templates/:id/stop', { owner: true }, (ctx) => {
  const tp = ctx.db.prepare('SELECT * FROM expense_templates WHERE id=? AND active=1').get(Number(ctx.params.id));
  if (!tp) throw new HttpError(404, 'not_found');
  ctx.db.prepare('UPDATE expense_templates SET active=0 WHERE id=?').run(tp.id);
  audit(ctx, 'expense_stop', 'expense', tp.id, { category: tp.category, amount: tp.amount });
  return { ok: true };
});

/* ----- Mijoz qarzlari ----- */
// Bekor qilingan (storno) ishning qarzi hisobga olinmaydi
const DEBT_SELECT = `SELECT d.id, d.job_id, d.amount, d.created_at, j.car, j.plate, j.work_date, j.revenue, j.master_id, u.full_name AS master_name, j.tint_name,
    cl.name AS client_name, cl.phone AS client_phone, cl.tg AS client_tg,
    COALESCE((SELECT SUM(p.amount) FROM debt_payments p WHERE p.debt_id=d.id),0) AS settled
  FROM debts d JOIN jobs j ON j.id=d.job_id JOIN users u ON u.id=j.master_id LEFT JOIN clients cl ON cl.id=j.client_id
  WHERE NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of=j.id)`;
const debtDto = (ctx, r, pays) => {
  const d = { id: r.id, job_id: r.job_id, car: r.car, plate: r.plate, tint_name: r.tint_name, work_date: r.work_date, master_id: r.master_id, master_name: r.master_name,
    amount: r.amount, settled: r.settled, left: r.amount - r.settled, revenue: r.revenue,
    client_name: r.client_name || '', client_phone: r.client_phone || '', client_tg: r.client_tg || '' };
  if (ctx.user.role === 'partner') { d.client_name = ''; d.client_phone = ''; d.client_tg = ''; } // sherik mijoz ma'lumotlarini ko'rmaydi
  if (pays) d.payments = pays;
  return d;
};
const debtFull = (ctx, id) => debtDto(ctx, ctx.db.prepare(`SELECT * FROM (${DEBT_SELECT}) WHERE id=?`).get(id),
  ctx.db.prepare('SELECT kind, amount, pay_method, paid_on FROM debt_payments WHERE debt_id=? ORDER BY id').all(id));
const debtsLeft = (db) => db.prepare(`SELECT COALESCE(SUM(amount - settled),0) s FROM (${DEBT_SELECT})`).get().s;
route('GET', '/api/debts', (ctx) => {
  const { db, user } = ctx;
  const own = user.role === 'master';
  const rows = db.prepare(`SELECT * FROM (${DEBT_SELECT}) ${own ? 'WHERE master_id=?' : ''} ORDER BY work_date DESC, id DESC LIMIT 500`).all(...(own ? [user.id] : []));
  const pays = db.prepare('SELECT p.id, p.debt_id, p.kind, p.amount, p.pay_method, p.paid_on FROM debt_payments p ORDER BY p.id').all();
  const by = new Map(); for (const p of pays) { if (!by.has(p.debt_id)) by.set(p.debt_id, []); by.get(p.debt_id).push({ kind: p.kind, amount: p.amount, pay_method: p.pay_method, paid_on: p.paid_on }); }
  const items = rows.map((r) => debtDto(ctx, r, by.get(r.id) || []));
  return { items, total_left: items.reduce((s, d) => s + d.left, 0), open: items.filter((d) => d.left > 0).length };
});
// To'lov qabul qilish: egasi hammasini, usta faqat o'z ishlari bo'yicha. Qolgan qarzdan oshmaydi.
route('POST', '/api/debts/:id/pay', (ctx) => {
  const { db, user } = ctx; if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  const method = ctx.body.pay_method === undefined || ctx.body.pay_method === '' ? 'cash' : ctx.body.pay_method; if (!PAY_METHODS.includes(method)) throw bad('pay_method');
  const amount = num(ctx.body.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY });
  const out = tx(db, () => {
    const r = db.prepare(`SELECT * FROM (${DEBT_SELECT}) WHERE id=?`).get(Number(ctx.params.id));
    if (!r || (user.role === 'master' && r.master_id !== user.id)) throw new HttpError(404, 'not_found');
    if (amount > r.amount - r.settled) throw bad('amount');
    db.prepare("INSERT INTO debt_payments(debt_id,kind,amount,pay_method,paid_on,user_id,created_at) VALUES(?, 'pay', ?, ?, ?, ?, ?)").run(r.id, amount, method, today(db), user.id, now());
    return r;
  });
  audit(ctx, 'debt_pay', 'debt', out.id, { job_id: out.job_id, amount, pay_method: method, left: out.amount - out.settled - amount });
  return { debt: debtFull(ctx, out.id), total_left: debtsLeft(db) };
});
// Qolgan qarzni kechirish (hisobdan chiqarish) — faqat egasi
route('POST', '/api/debts/:id/writeoff', { owner: true }, (ctx) => {
  const { db } = ctx;
  const r = db.prepare(`SELECT * FROM (${DEBT_SELECT}) WHERE id=?`).get(Number(ctx.params.id));
  if (!r) throw new HttpError(404, 'not_found');
  const left = r.amount - r.settled; if (left <= 0) throw new HttpError(409, 'exists');
  db.prepare("INSERT INTO debt_payments(debt_id,kind,amount,pay_method,paid_on,user_id,created_at) VALUES(?, 'writeoff', ?, 'cash', ?, ?, ?)").run(r.id, left, today(db), ctx.user.id, now());
  audit(ctx, 'debt_writeoff', 'debt', r.id, { job_id: r.job_id, amount: left });
  return { debt: debtFull(ctx, r.id), total_left: debtsLeft(db) };
});

/* ----- Brak: usta o'zi yozadi (qaysi plyonka, qaysi o'lcham). Plyonka ombordan yechiladi, egasiga xabar boradi.
   Egasi qaror qiladi: "ushlab qolish" (usta balansidan ayiriladi) yoki "studiya hisobiga". Tannarx ustaga faqat ushlab qolinganda ko'rinadi. ----- */
const defectDto = (ctx, r) => {
  const owner = ctx.user.role === 'owner';
  const d = { id: r.id, master_id: r.master_id, master_name: r.master_name, film_name: r.film_name, film_m: m(r.film_mm), w_cm: r.w_cm, h_cm: r.h_cm, car: r.car, reason: r.reason, occurred_on: r.occurred_on, status: r.status };
  if (owner) { d.cost = r.cost; d.deduct = r.deduct; } else if (r.status === 'deduct') d.deduct = r.deduct;
  return d;
};
const DEFECT_SELECT = 'SELECT d.*, u.full_name AS master_name, f.name AS film_name FROM defects d JOIN users u ON u.id=d.master_id JOIN films f ON f.id=d.film_id';
const defectsNew = (db) => db.prepare("SELECT COUNT(*) c FROM defects WHERE status='new'").get().c;
route('GET', '/api/defects', (ctx) => {
  const { db, user } = ctx; if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  const own = user.role === 'master';
  const rows = db.prepare(`${DEFECT_SELECT} ${own ? 'WHERE d.master_id=?' : ''} ORDER BY (d.status='new') DESC, d.occurred_on DESC, d.id DESC LIMIT 300`).all(...(own ? [user.id] : []));
  return { items: rows.map((r) => defectDto(ctx, r)), new_count: own ? undefined : defectsNew(db) };
});
route('POST', '/api/defects', (ctx) => {
  const { db, user } = ctx; const b = ctx.body;
  if (user.role === 'partner') throw new HttpError(403, 'forbidden');
  let masterId = user.id;
  if (user.role === 'owner' && b.master_id !== undefined && b.master_id !== '') { // egasi ustaning o'rniga yozishi mumkin
    const mu = db.prepare("SELECT id FROM users WHERE id=? AND role='master' AND deleted_at IS NULL").get(num(b.master_id, 'master_id', { int: true, min: 1 }));
    if (!mu) throw bad('master_id'); masterId = mu.id;
  } else if (user.role === 'owner') throw bad('master_id');
  const filmId = num(b.film_id, 'film_id', { int: true, min: 1 });
  const mm = Math.round(num(b.film_m, 'film_m', { min: 0.01, max: 1000 }) * 1000);
  const wc = b.w_cm === undefined || b.w_cm === null || b.w_cm === '' ? null : Math.round(num(b.w_cm, 'w_cm', { min: 0.1, max: 2000 }) * 10) / 10;
  const hc = b.h_cm === undefined || b.h_cm === null || b.h_cm === '' ? null : Math.round(num(b.h_cm, 'h_cm', { min: 0.1, max: 2000 }) * 10) / 10;
  if ((wc === null) !== (hc === null)) throw bad('w_cm');
  const car = text(b.car, 'car', { max: 80 }); const reason = text(b.reason, 'reason', { max: 200 });
  const t = today(db); const on = b.occurred_on === undefined || b.occurred_on === '' ? t : b.occurred_on; if (!isDate(on) || on > t) throw bad('occurred_on');
  const out = tx(db, () => {
    const film = db.prepare('SELECT * FROM films WHERE id=?').get(filmId); if (!film) throw bad('film_id');
    if (film.stock_mm < mm) throw new HttpError(409, 'insufficient_stock', { available_m: m(film.stock_mm) });
    const cost = Math.round((mm * film.cost_per_m) / 1000);
    db.prepare('UPDATE films SET stock_mm = stock_mm - ? WHERE id=?').run(mm, film.id);
    const id = Number(db.prepare('INSERT INTO defects(master_id,film_id,film_mm,w_cm,h_cm,cost,car,reason,occurred_on,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(masterId, film.id, mm, wc, hc, cost, car, reason, on, user.id, now()).lastInsertRowid);
    db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at) VALUES(?, 'adjust', ?, NULL, 0, ?, ?, ?)")
      .run(film.id, -mm, `Defect #${id}`, user.id, now());
    return { id, film, cost };
  });
  const row = db.prepare(`${DEFECT_SELECT} WHERE d.id=?`).get(out.id);
  audit(ctx, 'defect_create', 'defect', out.id, { master_id: masterId, film_id: out.film.id, film_m: m(mm), cost: out.cost });
  // Egasiga xabar: Telegram (sozlangan bo'lsa) + telefonga push
  const size = wc !== null ? `${wc}×${hc} cm` : '';
  TG.enqueueDefect(db, { master: row.master_name, film: row.film_name, size, m: m(mm), car, loss: out.cost, reason });
  for (const o of db.prepare("SELECT id, lang FROM users WHERE role='owner' AND active=1").all()) {
    const T0 = { ru: ['Брак', 'потеря'], uz: ['Brak', 'zarar'], en: ['Defect', 'loss'] }[o.lang] || ['Брак', 'потеря'];
    PUSH.notifyUser(db, o.id, { title: `${T0[0]}: ${row.master_name}`, body: `${row.film_name}${size ? ', ' + size : ''} · ${T0[1]} ${String(out.cost).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`, url: '/#/defects', tag: `defect-${out.id}` }).catch(() => {});
  }
  return { defect: defectDto(ctx, row) };
});
// Egasi qarori: 'deduct' (ushlab qolish, summa tahrirlanadi) yoki 'studio' (studiya hisobiga)
route('POST', '/api/defects/:id/decide', { owner: true }, (ctx) => {
  const { db } = ctx; const d = db.prepare('SELECT * FROM defects WHERE id=?').get(Number(ctx.params.id));
  if (!d || d.status === 'cancelled') throw new HttpError(404, 'not_found');
  const dec = String(ctx.body.decision ?? ''); if (dec !== 'deduct' && dec !== 'studio') throw bad('decision');
  const deduct = dec === 'deduct' ? (ctx.body.amount === undefined || ctx.body.amount === '' ? d.cost : num(ctx.body.amount, 'amount', { int: true, min: 1, max: F.MAX_MONEY })) : 0;
  db.prepare('UPDATE defects SET status=?, deduct=?, decided_by=?, decided_at=? WHERE id=?').run(dec, deduct, ctx.user.id, now(), d.id);
  audit(ctx, 'defect_decide', 'defect', d.id, { master_id: d.master_id, decision: dec, deduct, cost: d.cost });
  return { defect: defectDto(ctx, db.prepare(`${DEFECT_SELECT} WHERE d.id=?`).get(d.id)), balance: balanceOf(db, d.master_id) };
});
// Xato yozilgan brak: bekor qilinadi, plyonka omborga qaytadi
route('POST', '/api/defects/:id/cancel', { owner: true }, (ctx) => {
  const { db } = ctx; const d = db.prepare('SELECT * FROM defects WHERE id=?').get(Number(ctx.params.id));
  if (!d || d.status === 'cancelled') throw new HttpError(404, 'not_found');
  tx(db, () => {
    db.prepare('UPDATE films SET stock_mm = stock_mm + ? WHERE id=?').run(d.film_mm, d.film_id);
    db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at) VALUES(?, 'adjust', ?, NULL, 0, ?, ?, ?)").run(d.film_id, d.film_mm, `Defect #${d.id} cancelled`, ctx.user.id, now());
    db.prepare("UPDATE defects SET status='cancelled', deduct=0, decided_by=?, decided_at=? WHERE id=?").run(ctx.user.id, now(), d.id);
  });
  audit(ctx, 'defect_cancel', 'defect', d.id, { master_id: d.master_id, film_m: m(d.film_mm) });
  return { ok: true };
});

/* ----- Mashina surati: old tomondan (mijozlar bazasi). Ish bilan birga bazada saqlanadi ----- */
const PHOTO_MAX = 3_000_000;
const isJpeg = (b) => b && b.length > 1000 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF; // JPEG imzosi; boshqa fayl turi qabul qilinmaydi
route('POST', '/api/job-photos', { rawBody: PHOTO_MAX }, (ctx) => {
  const { db, user } = ctx; // egasi, usta va sherik surat yuklay oladi (sherik ham ish yozadi)
  if (!isJpeg(ctx.rawBody)) throw new HttpError(400, 'bad_photo');
  db.prepare('DELETE FROM job_photos WHERE job_id IS NULL AND created_at < ?').run(new Date(Date.now() - 864e5).toISOString()); // ishga ulanmay qolganlar
  if (db.prepare('SELECT COUNT(*) c FROM job_photos WHERE job_id IS NULL AND user_id=?').get(user.id).c >= 10) throw new HttpError(429, 'photo_busy');
  const id = Number(db.prepare('INSERT INTO job_photos(user_id,mime,size,data,created_at) VALUES(?,?,?,?,?)').run(user.id, 'image/jpeg', ctx.rawBody.length, ctx.rawBody, now()).lastInsertRowid);
  return { id };
});
route('GET', '/api/job-photos/:id', (ctx) => {
  const row = ctx.db.prepare('SELECT p.id, p.user_id, p.job_id, p.mime, p.data, j.master_id FROM job_photos p LEFT JOIN jobs j ON j.id = p.job_id WHERE p.id=?').get(Number(ctx.params.id));
  const u = ctx.user;
  // egasi — hammasi; usta — o'z ishlari; yuklagan kishi (sherik ham) — hali ishga ulanmagan o'z surati (ko'rib chiqish uchun)
  const ok = row && (u.role === 'owner' || (row.job_id ? u.role === 'master' && row.master_id === u.id : row.user_id === u.id));
  if (!ok) throw new HttpError(404, 'not_found'); // mavjudligi ham oshkor bo'lmaydi
  return { raw: { status: 200, type: row.mime, inline: true, cache: 'private, max-age=86400', filename: `car-${row.id}.jpg`, body: row.data } };
});

/* ----- Ish natijasi suratlari (portfolio uchun, ixtiyoriy, bittadan ko'p bo'lishi mumkin) ----- */
const PORTFOLIO_MAX_PER_JOB = 6;
function portfolioJob(db, user, jobId) {
  const j = db.prepare('SELECT id, master_id FROM jobs WHERE id=?').get(jobId);
  if (!j) throw new HttpError(404, 'not_found');
  if (user.role === 'partner') throw new HttpError(404, 'not_found'); // sherik mijoz/ish suratlarini ko'rmaydi
  if (user.role === 'master' && j.master_id !== user.id) throw new HttpError(404, 'not_found');
  return j;
}
route('POST', '/api/jobs/:id/portfolio-photos', { rawBody: PHOTO_MAX }, (ctx) => {
  const { db, user } = ctx; const jobId = Number(ctx.params.id);
  const j = portfolioJob(db, user, jobId);
  if (!isJpeg(ctx.rawBody)) throw new HttpError(400, 'bad_photo');
  if (db.prepare('SELECT COUNT(*) c FROM job_portfolio_photos WHERE job_id=?').get(jobId).c >= PORTFOLIO_MAX_PER_JOB) throw new HttpError(429, 'photo_busy');
  const id = Number(db.prepare('INSERT INTO job_portfolio_photos(job_id,user_id,mime,size,data,created_at) VALUES(?,?,?,?,?,?)')
    .run(j.id, user.id, 'image/jpeg', ctx.rawBody.length, ctx.rawBody, now()).lastInsertRowid);
  return { id };
});
route('GET', '/api/jobs/:id/portfolio-photos', (ctx) => {
  const { db, user } = ctx; const jobId = Number(ctx.params.id);
  portfolioJob(db, user, jobId);
  return { photos: db.prepare('SELECT id FROM job_portfolio_photos WHERE job_id=? ORDER BY id').all(jobId).map((r) => r.id) };
});
route('GET', '/api/portfolio-photos/:id', (ctx) => {
  const row = ctx.db.prepare('SELECT p.id, p.mime, p.data, j.master_id FROM job_portfolio_photos p JOIN jobs j ON j.id = p.job_id WHERE p.id=?').get(Number(ctx.params.id));
  const u = ctx.user;
  const ok = row && (u.role === 'owner' || (u.role === 'master' && row.master_id === u.id));
  if (!ok) throw new HttpError(404, 'not_found');
  return { raw: { status: 200, type: row.mime, inline: true, cache: 'private, max-age=86400', filename: `job-${row.id}.jpg`, body: row.data } };
});
route('DELETE', '/api/portfolio-photos/:id', (ctx) => {
  const { db, user } = ctx;
  const row = db.prepare('SELECT p.id, p.job_id, j.master_id FROM job_portfolio_photos p JOIN jobs j ON j.id = p.job_id WHERE p.id=?').get(Number(ctx.params.id));
  const ok = row && (user.role === 'owner' || (user.role === 'master' && row.master_id === user.id));
  if (!ok) throw new HttpError(404, 'not_found');
  db.prepare('DELETE FROM job_portfolio_photos WHERE id=?').run(row.id);
  audit(ctx, 'portfolio_photo_delete', 'job', row.job_id, { photo_id: row.id });
  return { ok: true };
});

route('GET', '/api/summary', (ctx) => {
  const { db, user } = ctx; const { from, to } = range(ctx, db);
  if (user.role === 'master') {
    const t = today(db);
    return { from, to, totals: totalsMaster(totals(db, from, to, user.id)), today: totalsMaster(totals(db, t, t, user.id)), month: totalsMaster(totals(db, t.slice(0, 8) + '01', t, user.id)),
      films_low: db.prepare('SELECT * FROM films WHERE active=1 AND stock_mm <= low_stock_mm ORDER BY name').all().map(filmMaster) };
  }
  const masterId = ctx.query.master ? Number(ctx.query.master) : null;
  const films = db.prepare('SELECT * FROM films WHERE active=1').all().map(filmOwner);
  const pbp = partnerBp(ctx);
  const byMaster = db.prepare(`SELECT u.id, u.full_name, ${sumCols(pbp)} FROM jobs j JOIN users u ON u.id=j.master_id
    WHERE j.work_date BETWEEN ? AND ? ${masterId ? 'AND j.master_id=?' : ''} GROUP BY u.id ORDER BY revenue DESC`).all(...(masterId ? [from, to, masterId] : [from, to]));
  const mWhere = masterId ? 'AND j.master_id=?' : ''; const mArgs = masterId ? [from, to, masterId] : [from, to];
  const EX = '(SELECT COALESCE(SUM(e.%c),0) FROM job_extra_films e WHERE e.job_id=j.id)';
  const byFilm = db.prepare(`SELECT id, name, COALESCE(SUM(mm),0) film_mm, COALESCE(SUM(cost),0) film_cost FROM (
      SELECT f.id, f.name, j.film_mm - ${EX.replace('%c', 'film_mm')} AS mm, j.film_cost - ${EX.replace('%c', 'cost')} AS cost
        FROM jobs j JOIN films f ON f.id=j.film_id WHERE j.work_date BETWEEN ? AND ? ${mWhere}
      UNION ALL
      SELECT f.id, f.name, e.film_mm, e.cost FROM job_extra_films e JOIN jobs j ON j.id=e.job_id JOIN films f ON f.id=e.film_id
        WHERE j.work_date BETWEEN ? AND ? ${mWhere}
    ) GROUP BY id HAVING film_mm <> 0 ORDER BY film_mm DESC`).all(...mArgs, ...mArgs);
  runRecurring(db);
  const tot0 = totals(db, from, to, masterId, pbp);
  const studioExp = masterId ? null : db.prepare('SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE spent_on BETWEEN ? AND ?').get(from, to).s;
  return {
    from, to, debts_left: masterId ? null : debtsLeft(db), studio_exp: studioExp, after_exp: studioExp === null ? null : tot0.net_profit - tot0.master_share - studioExp,
    totals: (({ partner_share, ...t }) => ({ ...t, ...shareView(ctx, t.owner_share, partner_share) }))(tot0),
    stock: { total_m: films.reduce((s, f) => s + f.stock_m, 0), rolls: Math.round(films.reduce((s, f) => s + f.rolls_equiv, 0) * 100) / 100, value: films.reduce((s, f) => s + f.stock_value, 0), low: films.filter((f) => f.low) },
    by_master: byMaster.map((r) => ({ id: r.id, name: r.full_name, cars: r.cars, revenue: r.revenue, net_profit: r.net_profit, master_share: r.master_share, ...shareView(ctx, r.owner_share, r.partner_share) })),
    by_film: byFilm.map((r) => ({ id: r.id, name: r.name, film_m: m(r.film_mm), film_cost: r.film_cost })),
    by_pay: db.prepare(`SELECT j.pay_method AS method, COALESCE(SUM(j.revenue),0) revenue FROM jobs j WHERE j.work_date BETWEEN ? AND ? ${mWhere} GROUP BY j.pay_method`).all(...mArgs).filter((r) => r.revenue !== 0),
  };
});

route('GET', '/api/series', (ctx) => {
  const { from, to } = range(ctx, ctx.db);
  const group = GROUP_SQL[ctx.query.group] ? ctx.query.group : 'day';
  const masterId = ctx.user.role === 'master' ? ctx.user.id : (ctx.query.master ? Number(ctx.query.master) : null);
  return { group, series: series(ctx.db, from, to, group, masterId, isStaff(ctx.user) ? partnerBp(ctx) : 0).map((r) => seriesDto(ctx, r)) };
});

route('GET', '/api/export', exportXlsx);

/* ----- Faqat egasi: plyonka ----- */
const FILM_SELECT = "SELECT * FROM films WHERE kind <> 'service' ORDER BY active DESC, name";
route('GET', '/api/films', { staff: true }, (ctx) => ({ films: ctx.db.prepare(FILM_SELECT).all().map(filmOwner) }));

/* ----- Dollar kursi (1 $ = N so'm). Hisob so'mda; dollar faqat kiritish va ko'rsatish uchun ----- */
const filmUnit = (db) => (getSetting(db, 'film_unit') === 'm2' ? 'm2' : 'm');
// Plyonka zahirasi (kesish va chiqindi), %: o'lchamdan hisoblangan sarfga qo'shiladi (mijoz tomonda). Sozlanmagan bo'lsa — 10.
const wastePct = (db) => { const v = getSetting(db, 'film_waste_pct'); const n = v === undefined || v === '' ? 10 : Number(v); return Number.isFinite(n) ? n : 10; };
const usdRate = (db) => Number(getSetting(db, 'usd_rate')) || 12100;
const rateDto = (db) => ({ usd_rate: usdRate(db), usd_rate_at: getSetting(db, 'usd_rate_at') || '', usd_rate_src: getSetting(db, 'usd_rate_src') || 'default' });
const parseRate = (v) => { const r = Math.round(num(v, 'usd_rate', { min: 1000, max: 100000 }) * 100) / 100; return r; };
// Narx: yo'q bo'lsa so'mda (roll_price), $ berilsa — joriy kurs bo'yicha so'mga o'tkaziladi
function priceFrom(b, rate, fallbackSom) {
  const raw = b.roll_price_usd;
  if (raw !== undefined && raw !== null && raw !== '') {
    const cents = Math.round(num(raw, 'roll_price_usd', { min: 0, max: 1e7 }) * 100);
    const som = Math.round((cents / 100) * rate);
    if (som > F.MAX_MONEY) throw bad('roll_price_usd');
    return { roll_price: som, usd_cents: cents };
  }
  return { roll_price: num(b.roll_price ?? fallbackSom, 'roll_price', { int: true, min: 0, max: F.MAX_MONEY }), usd_cents: null };
}

function filmInput(b, rate) {
  const price = priceFrom(b, rate, undefined);
  return {
    name: text(b.name, 'name', { min: 1, max: 80 }), kind: text(b.kind, 'kind', { max: 40 }),
    width_mm: num(b.width_mm, 'width_mm', { int: true, min: 1, max: 5000 }),
    roll_length_mm: Math.round(num(b.roll_length_m, 'roll_length_m', { min: 0.1, max: 1000 }) * 1000),
    roll_price: price.roll_price, usd_cents: price.usd_cents,
    low_stock_mm: Math.round(num(b.low_stock_m ?? 10, 'low_stock_m', { min: 0, max: 100000 }) * 1000),
  };
}

// Ro'yxatni matndan qo'shish (narxsiz: narxni egasi keyin kiritadi). dry_run=true — faqat ko'rsatadi.
route('POST', '/api/films/import', { owner: true }, (ctx) => {
  const { items, rejected } = parseFilmList(ctx.body.text);
  if (!items.length) throw bad('list');
  const have = new Set(ctx.db.prepare('SELECT lower(name) n FROM films').all().map((r) => r.n));
  const toAdd = []; const skipped = [...rejected.map((n) => ({ name: n, why: 'invalid' }))];
  for (const it of items) {
    const key = it.name.toLowerCase();
    if (have.has(key)) { skipped.push({ name: it.name, why: 'exists' }); continue; }
    have.add(key); toAdd.push(it);
  }
  const area = toAdd.filter((i) => i.unit === 'm2').length;
  const unit = toAdd.length && area * 2 > toAdd.length ? 'm2' : filmUnit(ctx.db);
  if (ctx.body.dry_run) return { items: toAdd, skipped, film_unit: unit };
  const lowMm = Number(getSetting(ctx.db, 'low_stock_mm'));
  tx(ctx.db, () => {
    for (const it of toAdd) {
      const lenMm = Math.round(it.total * 1000); const stockMm = Math.round(it.stock * 1000);
      const width = it.unit === 'm2' ? 1000 : 1520; // kv.m da "eni" shartli 1 m: 1 m uzunlik = 1 kv.m, shu sababli narx 1 kv.m uchun to'g'ri chiqadi
      const fid = Number(ctx.db.prepare('INSERT INTO films(name,kind,width_mm,roll_length_mm,roll_price,roll_price_usd_cents,cost_per_m,stock_mm,low_stock_mm,created_at) VALUES(?,?,?,?,0,NULL,0,?,?,?)')
        .run(it.name, '', width, lenMm, stockMm, lowMm, now()).lastInsertRowid);
      ctx.db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at) VALUES(?, 'initial', ?, NULL, 0, ?, ?, ?)")
        .run(fid, stockMm, `import: total ${it.total}, used before ${it.used}`, ctx.user.id, now());
    }
    if (unit !== filmUnit(ctx.db)) setSetting(ctx.db, 'film_unit', unit);
    audit(ctx, 'film_import', 'film', null, { added: toAdd.map((i) => i.name), skipped: skipped.length, film_unit: unit });
  });
  return { added: toAdd.length, skipped, film_unit: unit };
});

route('POST', '/api/films', { owner: true }, (ctx) => {
  const rate = usdRate(ctx.db);
  const f = filmInput(ctx.body, rate);
  const rolls = num(ctx.body.rolls ?? 0, 'rolls', { int: true, min: 0, max: 100000 });
  const extraMm = Math.round(num(ctx.body.extra_m ?? 0, 'extra_m', { min: 0, max: 100000 }) * 1000);
  const stockMm = rolls * f.roll_length_mm + extraMm;
  const cpm = F.costPerMeter(f.roll_price, f.roll_length_mm);
  const id = tx(ctx.db, () => {
    const fid = Number(ctx.db.prepare('INSERT INTO films(name,kind,width_mm,roll_length_mm,roll_price,roll_price_usd_cents,cost_per_m,stock_mm,low_stock_mm,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(f.name, f.kind, f.width_mm, f.roll_length_mm, f.roll_price, f.usd_cents, cpm, stockMm, f.low_stock_mm, now()).lastInsertRowid);
    ctx.db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at,usd_cents,rate) VALUES(?, 'initial', ?, ?, ?, '', ?, ?, ?, ?)")
      .run(fid, stockMm, rolls, Math.round((stockMm * f.roll_price) / f.roll_length_mm), ctx.user.id, now(), f.usd_cents, f.usd_cents === null ? null : rate);
    audit(ctx, 'film_create', 'film', fid, { ...f, rolls, extra_m: extraMm / 1000 });
    return fid;
  });
  return { film: filmOwner(ctx.db.prepare('SELECT * FROM films WHERE id=?').get(id)) };
});

route('PATCH', '/api/films/:id', { owner: true }, (ctx) => {
  const old = ctx.db.prepare('SELECT * FROM films WHERE id=?').get(Number(ctx.params.id));
  if (!old) throw new HttpError(404, 'not_found');
  const rate = usdRate(ctx.db);
  const f = filmInput({ ...{ name: old.name, kind: old.kind, width_mm: old.width_mm, roll_length_m: old.roll_length_mm / 1000, roll_price: old.roll_price, low_stock_m: old.low_stock_mm / 1000 }, ...ctx.body }, rate);
  // $ qiymati o'zgarmagan bo'lsa (faqat boshqa maydon tahrirlangan) — kurs o'zgargani uchun tannarxni qayta hisoblamaymiz
  if (f.usd_cents !== null && f.usd_cents === old.roll_price_usd_cents) f.roll_price = old.roll_price;
  const usdKeep = f.usd_cents !== null ? f.usd_cents : (f.roll_price === old.roll_price ? old.roll_price_usd_cents : null);
  const active = ctx.body.active === undefined ? old.active : (ctx.body.active ? 1 : 0);
  // Narx yoki uzunlik o'zgarsa — 1 m tannarxi yangidan hisoblanadi (faqat kelgusi ishlarga ta'sir qiladi)
  const priceChanged = f.roll_price !== old.roll_price || f.roll_length_mm !== old.roll_length_mm;
  const cpm = priceChanged ? F.costPerMeter(f.roll_price, f.roll_length_mm) : old.cost_per_m;
  ctx.db.prepare('UPDATE films SET name=?,kind=?,width_mm=?,roll_length_mm=?,roll_price=?,roll_price_usd_cents=?,cost_per_m=?,low_stock_mm=?,active=? WHERE id=?')
    .run(f.name, f.kind, f.width_mm, f.roll_length_mm, f.roll_price, usdKeep, cpm, f.low_stock_mm, active, old.id);
  audit(ctx, 'film_update', 'film', old.id, { before: { name: old.name, roll_price: old.roll_price, roll_length_m: old.roll_length_mm / 1000, cost_per_m: old.cost_per_m, active: old.active }, after: { ...f, cost_per_m: cpm, active } });
  return { film: filmOwner(ctx.db.prepare('SELECT * FROM films WHERE id=?').get(old.id)) };
});

route('POST', '/api/films/:id/purchase', { owner: true }, (ctx) => {
  const film = ctx.db.prepare('SELECT * FROM films WHERE id=?').get(Number(ctx.params.id));
  if (!film) throw new HttpError(404, 'not_found');
  const rolls = num(ctx.body.rolls ?? 0, 'rolls', { int: true, min: 0, max: 100000 });
  const extraMm = Math.round(num(ctx.body.extra_m ?? 0, 'extra_m', { min: 0, max: 100000 }) * 1000);
  const rate = usdRate(ctx.db);
  const pr = priceFrom(ctx.body, rate, film.roll_price); const price = pr.roll_price;
  const addedMm = rolls * film.roll_length_mm + extraMm;
  if (addedMm <= 0) throw bad('rolls');
  const value = (addedMm * price) / film.roll_length_mm;
  tx(ctx.db, () => {
    const cur = ctx.db.prepare('SELECT * FROM films WHERE id=?').get(film.id);
    const cpm = F.weightedCostPerMeter(cur.stock_mm, cur.cost_per_m, addedMm, value);
    ctx.db.prepare('UPDATE films SET stock_mm = stock_mm + ?, cost_per_m=?, roll_price=?, roll_price_usd_cents=? WHERE id=?').run(addedMm, cpm, price, pr.usd_cents, film.id);
    ctx.db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at,usd_cents,rate) VALUES(?, 'purchase', ?, ?, ?, '', ?, ?, ?, ?)")
      .run(film.id, addedMm, rolls, Math.round(value), ctx.user.id, now(), pr.usd_cents, pr.usd_cents === null ? null : rate);
    audit(ctx, 'film_purchase', 'film', film.id, { rolls, extra_m: extraMm / 1000, roll_price: price, roll_price_usd: pr.usd_cents === null ? null : pr.usd_cents / 100, rate: pr.usd_cents === null ? null : rate, added_m: addedMm / 1000, new_cost_per_m: cpm });
  });
  return { film: filmOwner(ctx.db.prepare('SELECT * FROM films WHERE id=?').get(film.id)) };
});

route('POST', '/api/films/:id/adjust', { owner: true }, (ctx) => {
  const film = ctx.db.prepare('SELECT * FROM films WHERE id=?').get(Number(ctx.params.id));
  if (!film) throw new HttpError(404, 'not_found');
  // Ikki rejim: delta_m (± o'zgarish) yoki actual_m (inventarizatsiya: haqiqiy qoldiq — farq o'zi hisoblanadi)
  const counting = ctx.body.actual_m !== undefined && ctx.body.actual_m !== null && ctx.body.actual_m !== '';
  const actualMm = counting ? Math.round(num(ctx.body.actual_m, 'actual_m', { min: 0, max: 100000 }) * 1000) : null;
  let deltaMm = counting ? 0 : Math.round(num(ctx.body.delta_m, 'delta_m', { min: -100000, max: 100000 }) * 1000);
  let note = counting ? String(ctx.body.note || '').trim().slice(0, 120) || 'Инвентаризация' : text(ctx.body.note, 'note', { min: 3, max: 200 });
  if (!counting && deltaMm === 0) throw bad('delta_m');
  let unchanged = false;
  tx(ctx.db, () => {
    const cur = ctx.db.prepare('SELECT stock_mm FROM films WHERE id=?').get(film.id);
    if (counting) {
      deltaMm = actualMm - cur.stock_mm;
      if (deltaMm === 0) { unchanged = true; return; } // sanoq mos keldi — yozuv kerak emas
      note = `${note}: ${m(cur.stock_mm)} → ${m(actualMm)}`;
    }
    if (cur.stock_mm + deltaMm < 0) throw new HttpError(409, 'insufficient_stock', { available_m: m(cur.stock_mm) });
    ctx.db.prepare('UPDATE films SET stock_mm = stock_mm + ? WHERE id=?').run(deltaMm, film.id);
    ctx.db.prepare("INSERT INTO film_movements(film_id,kind,delta_mm,rolls,total_cost,note,user_id,created_at) VALUES(?, 'adjust', ?, NULL, 0, ?, ?, ?)")
      .run(film.id, deltaMm, note, ctx.user.id, now());
    audit(ctx, 'film_adjust', 'film', film.id, { delta_m: deltaMm / 1000, note });
  });
  return { film: filmOwner(ctx.db.prepare('SELECT * FROM films WHERE id=?').get(film.id)), delta_m: deltaMm / 1000, unchanged };
});

route('GET', '/api/films/:id/history', { staff: true }, (ctx) => {
  const id = Number(ctx.params.id);
  const rows = ctx.db.prepare(`SELECT * FROM (
      SELECT 'movement' AS src, mv.id AS id, mv.kind AS kind, mv.delta_mm AS delta_mm, mv.total_cost AS total_cost, mv.note AS note, mv.created_at AS created_at, u.full_name AS who
        FROM film_movements mv JOIN users u ON u.id = mv.user_id WHERE mv.film_id = ?
      UNION ALL
      SELECT 'job', j.id, j.kind, -(j.film_mm - (SELECT COALESCE(SUM(e.film_mm),0) FROM job_extra_films e WHERE e.job_id = j.id)), 0, j.car, j.created_at, u.full_name
        FROM jobs j JOIN users u ON u.id = j.master_id WHERE j.film_id = ?
      UNION ALL
      SELECT 'job', j.id, j.kind, -e.film_mm, 0, j.car, j.created_at, u.full_name
        FROM job_extra_films e JOIN jobs j ON j.id = e.job_id JOIN users u ON u.id = j.master_id WHERE e.film_id = ?
    ) ORDER BY created_at DESC, id DESC LIMIT 100`).all(id, id, id);
  return { history: rows.map((r) => ({ src: r.src, id: r.id, kind: r.kind, delta_m: m(r.delta_mm), total_cost: r.total_cost, note: r.note, created_at: r.created_at, who: r.who })) };
});

/* ----- Faqat egasi: ustalar ----- */
const masterRow = (u, def) => ({ id: u.id, username: u.username, full_name: u.full_name, role: u.role, active: !!u.active,
  master_percent: u.master_bp === null ? null : bpToPct(u.master_bp), effective_percent: bpToPct(u.master_bp ?? def), created_at: u.created_at });

// ----- Parolsiz kirish: taklif havolasi + egasining tasdig'i -----
const INVITE_HOURS = 24; const REQUEST_HOURS = 48; const DEVICE_DAYS = 180;
const pendingDevices = (db) => db.prepare(`SELECT d.id, d.user_id, d.label, d.created_at, u.full_name FROM devices d JOIN users u ON u.id = d.user_id
  WHERE d.status='pending' AND d.expires_at > ? AND u.active=1 AND u.deleted_at IS NULL ORDER BY d.id`).all(Date.now());
// Foydalanuvchining barcha sessiyalari yopiladi va telefonlari "o'chirilgan" deb belgilanadi
function killUser(db, id) {
  A.destroyUserSessions(db, id);
  db.prepare('DELETE FROM push_subs WHERE user_id=?').run(id);
  db.prepare("UPDATE devices SET status='revoked', decided_at=? WHERE user_id=? AND status IN ('approved','pending')").run(now(), id);
}
function makeInvite(db, userId) {
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO invites(user_id,token_hash,created_at,expires_at) VALUES(?,?,?,?)').run(userId, A.sha256(token), now(), Date.now() + INVITE_HOURS * 36e5);
  return { token, expires_in_h: INVITE_HOURS };
}
function openInvite(ctx, token) {
  const key = `join|${ctx.ip}`; const lock = ctx.limiter.blocked(key);
  if (lock > 0) throw new HttpError(429, 'too_many_attempts', { retry_after: lock });
  const inv = ctx.db.prepare(`SELECT i.*, u.full_name FROM invites i JOIN users u ON u.id=i.user_id
    WHERE i.token_hash=? AND i.used_at IS NULL AND i.expires_at > ? AND u.active=1 AND u.deleted_at IS NULL`).get(A.sha256(String(token || '').slice(0, 100)), Date.now());
  if (!inv) { ctx.limiter.fail(key); throw new HttpError(404, 'invite_invalid'); }
  return inv;
}

route('GET', '/api/join/:token', { public: true }, (ctx) => ({ full_name: openInvite(ctx, ctx.params.token).full_name }));

route('POST', '/api/join/:token/request', { public: true }, (ctx) => {
  const inv = openInvite(ctx, ctx.params.token);
  const label = String(ctx.body.label || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const poll = crypto.randomBytes(32).toString('base64url');
  tx(ctx.db, () => {
    ctx.db.prepare('UPDATE invites SET used_at=? WHERE id=?').run(now(), inv.id); // havola bir martalik
    ctx.db.prepare('INSERT INTO devices(user_id,poll_hash,label,created_at,expires_at) VALUES(?,?,?,?,?)').run(inv.user_id, A.sha256(poll), label, now(), Date.now() + REQUEST_HOURS * 36e5);
  });
  const u = ctx.db.prepare('SELECT username FROM users WHERE id=?').get(inv.user_id);
  audit(ctx, 'device_request', 'user', inv.user_id, { username: u.username, label });
  try { TG.enqueueDeviceRequest(ctx.db, inv.full_name, label); ctx.kick?.(); } catch { /* xabar ketmasa ham so'rov saqlanadi */ }
  return { poll };
});

// Usta telefoni har bir necha soniyada so'raydi: tasdiqlansa — sessiya shu yerda, bir marta beriladi
route('POST', '/api/join/poll', { public: true }, (ctx) => {
  const d = ctx.db.prepare('SELECT * FROM devices WHERE poll_hash=?').get(A.sha256(String(ctx.body.poll || '').slice(0, 100)));
  if (!d) throw new HttpError(404, 'invite_invalid');
  if (d.status === 'rejected') return { status: 'rejected' };
  if (d.status === 'revoked') return { status: 'revoked' };
  if (d.status === 'pending') return d.expires_at > Date.now() ? { status: 'pending' } : { status: 'expired' };
  if (d.claimed) return { status: 'expired' };
  const u = ctx.db.prepare('SELECT * FROM users WHERE id=? AND active=1 AND deleted_at IS NULL').get(d.user_id);
  if (!u) return { status: 'revoked' };
  const token = tx(ctx.db, () => {
    const claim = ctx.db.prepare('UPDATE devices SET claimed=1 WHERE id=? AND claimed=0').run(d.id);
    if (!Number(claim.changes)) return null;
    const tk = A.createSession(ctx.db, u.id, DEVICE_DAYS);
    ctx.db.prepare('UPDATE devices SET session_hash=? WHERE id=?').run(A.sha256(tk), d.id);
    return tk;
  });
  if (!token) return { status: 'expired' };
  ctx.user = u; audit(ctx, 'login', 'user', u.id, { device: d.label });
  return { status: 'approved', user: userDto(u), setCookie: token, cookieDays: DEVICE_DAYS };
});

route('GET', '/api/pending', { owner: true }, (ctx) => ({ count: pendingDevices(ctx.db).length, defects: defectsNew(ctx.db) }));

const deviceDecision = (ctx, status) => {
  const d = ctx.db.prepare('SELECT * FROM devices WHERE id=?').get(Number(ctx.params.id));
  if (!d || d.status !== 'pending' || d.expires_at <= Date.now()) throw new HttpError(404, 'not_found');
  ctx.db.prepare('UPDATE devices SET status=?, decided_at=? WHERE id=?').run(status, now(), d.id);
  audit(ctx, status === 'approved' ? 'device_approve' : 'device_reject', 'user', d.user_id, { label: d.label });
  return { ok: true };
};
route('POST', '/api/devices/:id/approve', { owner: true }, (ctx) => deviceDecision(ctx, 'approved'));
route('POST', '/api/devices/:id/reject', { owner: true }, (ctx) => deviceDecision(ctx, 'rejected'));
route('POST', '/api/devices/:id/revoke', { owner: true }, (ctx) => {
  const d = ctx.db.prepare("SELECT * FROM devices WHERE id=? AND status='approved'").get(Number(ctx.params.id));
  if (!d) throw new HttpError(404, 'not_found');
  tx(ctx.db, () => {
    if (d.session_hash) ctx.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(d.session_hash);
    ctx.db.prepare("UPDATE devices SET status='revoked', decided_at=? WHERE id=?").run(now(), d.id);
    audit(ctx, 'device_revoke', 'user', d.user_id, { label: d.label });
  });
  return { ok: true };
});

// Taklif bilan yangi usta (faqat ism) yoki mavjud ustaga yangi havola (yangi telefon)
route('POST', '/api/users/invite', { owner: true }, (ctx) => {
  const b = ctx.body;
  const full_name = text(b.full_name, 'full_name', { min: 1, max: 80 });
  const role = b.role === 'partner' ? 'partner' : 'master';
  if (role === 'partner' && partnerUser(ctx.db)) throw new HttpError(409, 'partner_exists'); // sherik bitta
  const bp = role === 'partner' || b.master_percent === undefined || b.master_percent === null || b.master_percent === '' ? null : F.percentToBp(b.master_percent);
  if (role === 'master' && b.master_percent !== undefined && b.master_percent !== null && b.master_percent !== '' && bp === null) throw bad('master_percent');
  let username; do { username = (role === 'partner' ? 'sherik-' : 'usta-') + crypto.randomBytes(3).toString('hex'); } while (ctx.db.prepare('SELECT 1 FROM users WHERE username=?').get(username));
  const out = tx(ctx.db, () => {
    const id = Number(ctx.db.prepare("INSERT INTO users(username,full_name,role,pass_hash,master_bp,lang,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(username, full_name, role, A.hashPassword(crypto.randomBytes(24).toString('base64url')), bp, ctx.user.lang, now()).lastInsertRowid); // parol tasodifiy — kirish faqat havola orqali
    return { id, invite: makeInvite(ctx.db, id) };
  });
  audit(ctx, 'user_create', 'user', out.id, { username, full_name, role, master_percent: bp === null ? null : bpToPct(bp), invite: true });
  return { user: masterRow(ctx.db.prepare('SELECT * FROM users WHERE id=?').get(out.id), Number(getSetting(ctx.db, 'master_bp'))), invite: out.invite };
});
route('POST', '/api/users/:id/invite', { owner: true }, (ctx) => {
  const u = ctx.db.prepare("SELECT * FROM users WHERE id=? AND role IN ('master','partner') AND active=1 AND deleted_at IS NULL").get(Number(ctx.params.id));
  if (!u) throw new HttpError(404, 'not_found');
  audit(ctx, 'invite_create', 'user', u.id, {});
  return { invite: makeInvite(ctx.db, u.id) };
});

route('GET', '/api/users', { owner: true }, (ctx) => {
  const def = Number(getSetting(ctx.db, 'master_bp'));
  const devs = ctx.db.prepare("SELECT id,user_id,label,status,created_at,decided_at FROM devices WHERE status='approved' ORDER BY id DESC").all();
  const users = ctx.db.prepare("SELECT * FROM users WHERE role IN ('master','partner') AND deleted_at IS NULL ORDER BY role DESC, active DESC, full_name").all()
    .map((u) => ({ ...masterRow(u, def), devices: devs.filter((d) => d.user_id === u.id).map(({ user_id, ...d }) => d) }));
  return { users, pending: pendingDevices(ctx.db) };
});

route('POST', '/api/users', { owner: true }, (ctx) => {
  const b = ctx.body;
  const username = text(b.username, 'username', { min: 3, max: 32 }).toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(username)) throw bad('username');
  const full_name = text(b.full_name, 'full_name', { min: 1, max: 80 });
  if (!A.validatePassword(b.password)) throw new HttpError(400, 'weak_password');
  const bp = b.master_percent === undefined || b.master_percent === null || b.master_percent === '' ? null : F.percentToBp(b.master_percent);
  if (bp === undefined || (b.master_percent !== undefined && b.master_percent !== null && b.master_percent !== '' && bp === null)) throw bad('master_percent');
  if (ctx.db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new HttpError(409, 'username_taken');
  const id = Number(ctx.db.prepare("INSERT INTO users(username,full_name,role,pass_hash,master_bp,lang,created_at) VALUES(?,?,'master',?,?,?,?)")
    .run(username, full_name, A.hashPassword(b.password), bp, ['ru', 'uz', 'en'].includes(b.lang) ? b.lang : ctx.user.lang, now()).lastInsertRowid);
  audit(ctx, 'user_create', 'user', id, { username, full_name, master_percent: bp === null ? null : bpToPct(bp) });
  return { user: masterRow(ctx.db.prepare('SELECT * FROM users WHERE id=?').get(id), Number(getSetting(ctx.db, 'master_bp'))) };
});

route('PATCH', '/api/users/:id', { owner: true }, (ctx) => {
  const u = ctx.db.prepare("SELECT * FROM users WHERE id=? AND role IN ('master','partner') AND deleted_at IS NULL").get(Number(ctx.params.id));
  if (!u) throw new HttpError(404, 'not_found');
  const b = ctx.body; const sets = []; const args = []; const ch = {}; let killSessions = false;
  if (b.full_name !== undefined) { const n = text(b.full_name, 'full_name', { min: 1, max: 80 }); sets.push('full_name=?'); args.push(n); ch.full_name = n; }
  if (b.active !== undefined) { sets.push('active=?'); args.push(b.active ? 1 : 0); ch.active = !!b.active; if (!b.active) killSessions = true; }
  if (b.master_percent !== undefined && u.role === 'master') {
    const bp = b.master_percent === null || b.master_percent === '' ? null : F.percentToBp(b.master_percent);
    if (bp === null && b.master_percent !== null && b.master_percent !== '') throw bad('master_percent');
    sets.push('master_bp=?'); args.push(bp); ch.master_percent = bp === null ? null : bpToPct(bp); // faqat kelgusi ishlarga
  }
  if (b.password !== undefined) {
    if (!A.validatePassword(b.password)) throw new HttpError(400, 'weak_password');
    sets.push('pass_hash=?'); args.push(A.hashPassword(b.password)); ch.password_reset = true; killSessions = true;
  }
  if (sets.length) {
    ctx.db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...args, u.id);
    if (killSessions) killUser(ctx.db, u.id);
    audit(ctx, 'user_update', 'user', u.id, ch);
  }
  return { user: masterRow(ctx.db.prepare('SELECT * FROM users WHERE id=?').get(u.id), Number(getSetting(ctx.db, 'master_bp'))) };
});

/* ----- Faqat egasi: sozlamalar, tonirovka turlari, jurnal ----- */
// Avtomatik nusxalar holati (DATA_DIR/backups, backup.js ni tizim taymeri har tun yaratadi)
const backupInfo = () => {
  try {
    const dir = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'backups');
    const list = fs.readdirSync(dir).filter((f) => /^app-.*\.db$/.test(f)).map((f) => ({ f, st: fs.statSync(path.join(dir, f)) })).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
    return { count: list.length, last_at: list[0] ? new Date(list[0].st.mtimeMs).toISOString() : null, last_bytes: list[0] ? list[0].st.size : 0 };
  } catch { return { count: 0, last_at: null, last_bytes: 0 }; }
};
const settingsDto = (db) => {
  const bp = Number(getSetting(db, 'master_bp'));
  return { backup: backupInfo(), master_percent: bpToPct(bp), owner_percent: bpToPct(10000 - bp), low_stock_m: Number(getSetting(db, 'low_stock_mm')) / 1000, film_unit: filmUnit(db), film_waste_pct: wastePct(db), weather_city: cityOf(db), weather_cities: Object.keys(CITIES), reminder_days: REM.days(db), reminder_text: getSetting(db, 'rem_text') || '', ticker_text: getSetting(db, 'ticker_text') || '', ticker_partner: getSetting(db, 'ticker_partner') || '', ticker_owner: getSetting(db, 'ticker_owner') || '', thanks_text: getSetting(db, 'thanks_text') || '', partner_pct: bpToPct(partnerBpSetting(db)), has_partner: !!partnerUser(db), ...rateDto(db),
    tint_types: db.prepare('SELECT id,name,active FROM tint_types ORDER BY active DESC, sort, name').all().map((t) => ({ ...t, active: !!t.active })) };
};
route('GET', '/api/settings', { owner: true }, (ctx) => settingsDto(ctx.db));
// To'lov QR rasmi: kirgan har kim (usta ham) ko'ra oladi — mijozga ko'rsatish uchun
route('GET', '/api/pay-info', (ctx) => ({ qr: getSetting(ctx.db, 'pay_qr') || '', text: getSetting(ctx.db, 'pay_text') || '' }));

route('PUT', '/api/settings', { owner: true }, (ctx) => {
  const before = settingsDto(ctx.db); const ch = {};
  if (ctx.body.master_percent !== undefined) {
    const bp = F.percentToBp(ctx.body.master_percent);
    if (bp === null) throw bad('master_percent');
    setSetting(ctx.db, 'master_bp', bp); ch.master_percent = { from: before.master_percent, to: bpToPct(bp) };
  }
  if (ctx.body.low_stock_m !== undefined) {
    const mm = Math.round(num(ctx.body.low_stock_m, 'low_stock_m', { min: 0, max: 100000 }) * 1000);
    setSetting(ctx.db, 'low_stock_mm', mm); ch.low_stock_m = { from: before.low_stock_m, to: mm / 1000 };
  }
  if (ctx.body.film_unit !== undefined) {
    if (ctx.body.film_unit !== 'm' && ctx.body.film_unit !== 'm2') throw bad('film_unit');
    if (ctx.body.film_unit !== filmUnit(ctx.db)) ch.film_unit = { from: filmUnit(ctx.db), to: ctx.body.film_unit };
    setSetting(ctx.db, 'film_unit', ctx.body.film_unit);
  }
  if (ctx.body.film_waste_pct !== undefined) {
    const p = Math.round(num(ctx.body.film_waste_pct, 'film_waste_pct', { min: 0, max: 50 }) * 10) / 10;
    if (p !== wastePct(ctx.db)) ch.film_waste_pct = { from: wastePct(ctx.db), to: p };
    setSetting(ctx.db, 'film_waste_pct', p);
  }
  if (ctx.body.reminder_days !== undefined) {
    const n = Math.round(num(ctx.body.reminder_days, 'reminder_days', { min: 0, max: 1000 }));
    if (n !== REM.days(ctx.db)) ch.reminder_days = { from: REM.days(ctx.db), to: n };
    setSetting(ctx.db, 'rem_days', n);
  }
  if (ctx.body.weather_city !== undefined) {
    if (!CITIES[ctx.body.weather_city]) throw bad('weather_city');
    if (ctx.body.weather_city !== cityOf(ctx.db)) ch.weather_city = { from: cityOf(ctx.db), to: ctx.body.weather_city };
    setSetting(ctx.db, 'weather_city', ctx.body.weather_city);
  }
  // To'lov uchun QR (Click/Payme va h.k.) va rekvizit matni: usta karta/o'tkazma tanlanganda mijozga ko'rsatadi
  if (ctx.body.pay_qr !== undefined) {
    const q = String(ctx.body.pay_qr);
    if (q !== '' && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(q)) throw bad('pay_qr');
    if (q.length > 85000) throw bad('pay_qr');
    if (q !== (getSetting(ctx.db, 'pay_qr') || '')) ch.pay_qr = true;
    setSetting(ctx.db, 'pay_qr', q);
  }
  if (ctx.body.pay_text !== undefined) {
    const pt = text(ctx.body.pay_text, 'pay_text', { max: 300, multiline: true });
    if (pt !== (getSetting(ctx.db, 'pay_text') || '')) ch.pay_text = true;
    setSetting(ctx.db, 'pay_text', pt);
  }
  if (ctx.body.studio_address !== undefined) {
    const ad = text(ctx.body.studio_address, 'studio_address', { max: 200, multiline: true });
    if (ad !== (getSetting(ctx.db, 'studio_address') || '')) ch.studio_address = true;
    setSetting(ctx.db, 'studio_address', ad);
  }
  if (ctx.body.studio_phone !== undefined) {
    const ph = text(ctx.body.studio_phone, 'studio_phone', { max: 40 });
    if (ph !== (getSetting(ctx.db, 'studio_phone') || '')) ch.studio_phone = true;
    setSetting(ctx.db, 'studio_phone', ph);
  }
  if (ctx.body.warranty_price !== undefined) {
    const on = ctx.body.warranty_price === true ? '1' : '0';
    if (on !== (getSetting(ctx.db, 'warranty_price') || '0')) ch.warranty_price = ctx.body.warranty_price === true;
    setSetting(ctx.db, 'warranty_price', on);
  }
  if (ctx.body.review_url !== undefined) { // mijozga xabarga qo'shiladigan sharh (otzyv) havolasi: bo'sh yoki http(s)
    const u = text(ctx.body.review_url, 'review_url', { max: 300 });
    if (u && !/^https?:\/\/[^\s<>"']{4,280}$/i.test(u)) throw bad('review_url');
    if (u !== (getSetting(ctx.db, 'review_url') || '')) ch.review_url = true;
    setSetting(ctx.db, 'review_url', u);
  }
  if (ctx.body.studio_qr_url !== undefined) { // studiya QR-kodi: Telegram/sayt havolasi (bo'sh yoki http(s), QR mijoz brauzerida chiziladi)
    const u = text(ctx.body.studio_qr_url, 'studio_qr_url', { max: 300 });
    if (u && !/^https?:\/\/[^\s<>"']{4,280}$/i.test(u)) throw bad('studio_qr_url');
    if (u !== (getSetting(ctx.db, 'studio_qr_url') || '')) ch.studio_qr_url = true;
    setSetting(ctx.db, 'studio_qr_url', u);
  }
  if (ctx.body.warranty_text !== undefined) {
    const w = text(ctx.body.warranty_text, 'warranty_text', { max: 600, multiline: true });
    if (w !== (getSetting(ctx.db, 'warranty_text') || '')) ch.warranty_text = true;
    setSetting(ctx.db, 'warranty_text', w);
  }
  if (ctx.body.thanks_text !== undefined) {
    const th = text(ctx.body.thanks_text, 'thanks_text', { max: 600, multiline: true });
    if (th !== (getSetting(ctx.db, 'thanks_text') || '')) ch.thanks_text = true;
    setSetting(ctx.db, 'thanks_text', th);
  }
  if (ctx.body.ticker_partner !== undefined) {
    const tp = text(ctx.body.ticker_partner, 'ticker_partner', { max: 1500, multiline: true });
    if (tp !== (getSetting(ctx.db, 'ticker_partner') || '')) ch.ticker_partner = true;
    setSetting(ctx.db, 'ticker_partner', tp);
  }
  if (ctx.body.ticker_text !== undefined) {
    const tk = text(ctx.body.ticker_text, 'ticker_text', { max: 1500, multiline: true });
    if (tk !== (getSetting(ctx.db, 'ticker_text') || '')) ch.ticker_text = true;
    setSetting(ctx.db, 'ticker_text', tk);
  }
  if (ctx.body.ticker_owner !== undefined) {
    const to = text(ctx.body.ticker_owner, 'ticker_owner', { max: 1500, multiline: true });
    if (to !== (getSetting(ctx.db, 'ticker_owner') || '')) ch.ticker_owner = true;
    setSetting(ctx.db, 'ticker_owner', to);
  }
  if (ctx.body.reminder_text !== undefined) {
    const tx0 = text(ctx.body.reminder_text, 'reminder_text', { max: 500, multiline: true });
    if (tx0 !== (getSetting(ctx.db, 'rem_text') || '')) ch.reminder_text = true;
    setSetting(ctx.db, 'rem_text', tx0);
  }
  if (ctx.body.partner_pct !== undefined) {
    const bp = F.percentToBp(ctx.body.partner_pct);
    if (bp === null) throw bad('partner_pct');
    if (bp !== partnerBpSetting(ctx.db)) ch.partner_pct = { from: before.partner_pct, to: bpToPct(bp) };
    setSetting(ctx.db, 'partner_bp', bp);
  }
  if (ctx.body.usd_rate !== undefined) {
    const r = parseRate(ctx.body.usd_rate);
    if (r !== usdRate(ctx.db)) ch.usd_rate = { from: usdRate(ctx.db), to: r, src: 'manual' };
    setSetting(ctx.db, 'usd_rate', r); setSetting(ctx.db, 'usd_rate_at', now()); setSetting(ctx.db, 'usd_rate_src', 'manual');
  }
  audit(ctx, 'settings_update', 'settings', null, ch);
  return settingsDto(ctx.db);
});

// Markaziy bank kursini serverning o'zi oladi (tashqi manzil — faqat egasi tugmani bosganda)
/* ----- Ob-havo (Open-Meteo, kalit kerak emas). Server so'raydi va 30 daqiqa eslab qoladi — telefon tashqi saytga bormaydi. Shahar — sozlamada (egasi). ----- */
const CITIES = { tashkent: [41.2995, 69.2401], samarkand: [39.654, 66.9597], bukhara: [39.7747, 64.4286], andijan: [40.7821, 72.3442], namangan: [40.9983, 71.6726], fergana: [40.3864, 71.7864], nukus: [42.4531, 59.6103], karshi: [38.8606, 65.789], termez: [37.2242, 67.2783], urgench: [41.5506, 60.6317], navoi: [40.0844, 65.3792], jizzakh: [40.1158, 67.8422], gulistan: [40.4897, 68.7842] };
const WEATHER_URL = () => process.env.WEATHER_URL || 'https://api.open-meteo.com/v1/forecast';
const weatherCache = new Map();
const cityOf = (db) => { const c = getSetting(db, 'weather_city'); return CITIES[c] ? c : 'tashkent'; };
route('GET', '/api/weather', async (ctx) => {
  const city = cityOf(ctx.db); const hit = weatherCache.get(city);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return { weather: hit.data };
  try {
    const [la, lo] = CITIES[city];
    const url = `${WEATHER_URL()}?latitude=${la}&longitude=${lo}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&wind_speed_unit=ms&timezone=auto&forecast_days=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('http ' + res.status);
    const j = await res.json(); const c = j.current || {}; const d = j.daily || {};
    const n = (x) => (Number.isFinite(Number(x)) && x !== null && x !== undefined ? Math.round(Number(x)) : null);
    if (n(c.temperature_2m) === null) throw new Error('bad data');
    const data = { city, temp: n(c.temperature_2m), code: n(c.weather_code) ?? 0, humidity: n(c.relative_humidity_2m), wind: n(c.wind_speed_10m), tmax: n(d.temperature_2m_max?.[0]), tmin: n(d.temperature_2m_min?.[0]) };
    weatherCache.set(city, { at: Date.now(), data });
    return { weather: data };
  } catch { return { weather: hit ? hit.data : null }; } // xizmat ishlamasa — eski ma'lumot yoki hech narsa (xato ko'rsatilmaydi)
});

const CBU_URL = () => process.env.CBU_URL || 'https://cbu.uz/ru/arkhiv-kursov-valyut/json/USD/';
route('POST', '/api/settings/rate/fetch', { owner: true }, async (ctx) => {
  let rate;
  try {
    const res = await fetch(CBU_URL(), { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('http ' + res.status);
    const data = await res.json();
    const row = Array.isArray(data) ? data.find((x) => x.Ccy === 'USD') || data[0] : data;
    rate = parseRate(String(row.Rate).replace(',', '.'));
  } catch { throw new HttpError(502, 'rate_fetch_failed'); }
  const from = usdRate(ctx.db);
  setSetting(ctx.db, 'usd_rate', rate); setSetting(ctx.db, 'usd_rate_at', now()); setSetting(ctx.db, 'usd_rate_src', 'cbu');
  audit(ctx, 'settings_update', 'settings', null, { usd_rate: { from, to: rate, src: 'cbu' } });
  return settingsDto(ctx.db);
});

route('POST', '/api/tint-types', { owner: true }, (ctx) => {
  const name = text(ctx.body.name, 'name', { min: 1, max: 60 });
  if (ctx.db.prepare('SELECT 1 FROM tint_types WHERE name=?').get(name)) throw new HttpError(409, 'exists');
  const sort = (ctx.db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM tint_types').get().s);
  const id = Number(ctx.db.prepare('INSERT INTO tint_types(name,sort) VALUES(?,?)').run(name, sort).lastInsertRowid);
  audit(ctx, 'tint_type_create', 'tint_type', id, { name });
  return settingsDto(ctx.db);
});

route('PATCH', '/api/tint-types/:id', { owner: true }, (ctx) => {
  const t = ctx.db.prepare('SELECT * FROM tint_types WHERE id=?').get(Number(ctx.params.id));
  if (!t) throw new HttpError(404, 'not_found');
  const name = ctx.body.name === undefined ? t.name : text(ctx.body.name, 'name', { min: 1, max: 60 });
  const active = ctx.body.active === undefined ? t.active : (ctx.body.active ? 1 : 0);
  const dup = ctx.db.prepare('SELECT 1 FROM tint_types WHERE name=? AND id<>?').get(name, t.id);
  if (dup) throw new HttpError(409, 'exists');
  ctx.db.prepare('UPDATE tint_types SET name=?, active=? WHERE id=?').run(name, active, t.id);
  audit(ctx, 'tint_type_update', 'tint_type', t.id, { name, active: !!active });
  return settingsDto(ctx.db);
});

route('GET', '/api/audit', { owner: true }, (ctx) => {
  const limit = Math.min(Math.max(parseInt(ctx.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(ctx.query.offset, 10) || 0, 0);
  const rows = ctx.db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?').all(limit + 1, offset);
  return { items: rows.slice(0, limit).map((r) => ({ id: r.id, ts: r.ts, username: r.username, action: r.action, entity: r.entity, entity_id: r.entity_id, details: JSON.parse(r.details || '{}'), ip: r.ip })), has_more: rows.length > limit };
});

/* ----- Faqat egasi: Telegram ----- */
const tgFail = (e) => { if (e instanceof TG.TgError) throw new HttpError(e.code === 'telegram_not_configured' ? 400 : 502, e.code); throw e; };
const tgCfg = (db, needChat = true) => { const c = TG.config(db); if (!c.token || (needChat && !c.chat)) throw new HttpError(400, 'telegram_not_configured'); return c; };

route('GET', '/api/telegram', { owner: true }, (ctx) => TG.publicConfig(ctx.db));

route('PUT', '/api/telegram', { owner: true }, (ctx) => {
  const b = ctx.body; const ch = [];
  if (b.clear === true) {
    for (const k of ['tg_token', 'tg_chat', 'tg_notify_jobs', 'tg_daily', 'tg_backup']) setSetting(ctx.db, k, '');
    audit(ctx, 'telegram_config', 'telegram', null, { cleared: true });
    return TG.publicConfig(ctx.db);
  }
  if (typeof b.token === 'string' && b.token.trim() !== '') {
    const tok = TG.parseToken(b.token); if (!tok) throw bad('tg_token');
    setSetting(ctx.db, 'tg_token', tok); ch.push('token');
  }
  if (b.chat_id !== undefined) {
    if (String(b.chat_id).trim() === '') setSetting(ctx.db, 'tg_chat', '');
    else { const c = TG.parseChat(b.chat_id); if (!c) throw bad('tg_chat'); setSetting(ctx.db, 'tg_chat', c); }
    ch.push('chat_id');
  }
  if (b.notify_jobs !== undefined) { setSetting(ctx.db, 'tg_notify_jobs', b.notify_jobs ? '1' : '0'); ch.push('notify_jobs'); }
  if (b.daily_excel !== undefined) { setSetting(ctx.db, 'tg_daily', b.daily_excel ? '1' : '0'); ch.push('daily_excel'); }
  if (b.daily_backup !== undefined) { setSetting(ctx.db, 'tg_backup', b.daily_backup ? '1' : '0'); ch.push('daily_backup'); }
  if (ch.length) ctx.db.prepare("UPDATE telegram_outbox SET next_try=0 WHERE status='pending'").run(); // sozlama tuzatilsa, kutayotganlar darhol yuboriladi
  const cfg = TG.config(ctx.db);
  audit(ctx, 'telegram_config', 'telegram', null, { changed: ch, chat_id: cfg.chat, notify_jobs: cfg.notifyJobs, daily_excel: cfg.daily, daily_backup: cfg.backup }); // token jurnalga TUSHMAYDI
  ctx.kick?.();
  return TG.publicConfig(ctx.db);
});

// Mijozlar uchun Telegram-bot: egasining bildirishnoma botidan ALOHIDA token
route('GET', '/api/clientbot', { owner: true }, (ctx) => CB.publicConfig(ctx.db));
route('PUT', '/api/clientbot', { owner: true }, async (ctx) => {
  const b = ctx.body;
  if (b.clear === true) {
    setSetting(ctx.db, 'cb_token', ''); setSetting(ctx.db, 'cb_username', ''); setSetting(ctx.db, 'cb_offset', '');
    audit(ctx, 'clientbot_config', 'clientbot', null, { cleared: true });
    return CB.publicConfig(ctx.db);
  }
  if (typeof b.token !== 'string' || b.token.trim() === '') throw bad('cb_token');
  const tok = TG.parseToken(b.token); if (!tok) throw bad('cb_token');
  let me; try { me = await TG.tgCall(tok, 'getMe', {}); } catch (e) { tgFail(e); }
  setSetting(ctx.db, 'cb_token', tok); setSetting(ctx.db, 'cb_username', me.username || ''); setSetting(ctx.db, 'cb_offset', '');
  audit(ctx, 'clientbot_config', 'clientbot', null, { username: me.username });
  return CB.publicConfig(ctx.db);
});
// Eski mijozlarga rassılka: botga ulangan barcha Telegram-chatlarga bitta matn yuboriladi
route('POST', '/api/clientbot/broadcast', { owner: true }, async (ctx) => {
  const msg = text(ctx.body.text, 'text', { min: 1, max: 2000, multiline: true });
  if (!CB.ready(CB.config(ctx.db))) throw bad('text');
  const r = await CB.broadcast(ctx.db, msg);
  audit(ctx, 'clientbot_broadcast', 'clientbot', null, { sent: r.sent, failed: r.failed, total: r.total, len: msg.length });
  return r;
});

// Ma'lumotlar nusxasi (sirlarsiz, gzip) — faqat egasi; qo'lda yuklab olish
route('GET', '/api/backup', { owner: true }, (ctx) => {
  const f = SNAP.makeSnapshot(ctx.db);
  audit(ctx, 'backup_download', 'backup', null, { bytes: f.size });
  return { raw: { status: 200, type: 'application/gzip', filename: f.filename, body: f.body } };
});

route('POST', '/api/telegram/test', { owner: true }, async (ctx) => {
  const c = tgCfg(ctx.db);
  try { await TG.sendText(c, (TG.MSG[ctx.user.lang] || TG.MSG.ru).test); } catch (e) { tgFail(e); }
  audit(ctx, 'telegram_test', 'telegram', null, {});
  return { ok: true };
});

route('POST', '/api/telegram/detect', { owner: true }, async (ctx) => {
  const c = tgCfg(ctx.db, false); let chat;
  try { chat = await TG.detectChat(c.token); } catch (e) { tgFail(e); }
  setSetting(ctx.db, 'tg_chat', chat.id);
  ctx.db.prepare("UPDATE telegram_outbox SET next_try=0 WHERE status='pending'").run();
  audit(ctx, 'telegram_detect', 'telegram', null, { chat_id: chat.id, title: chat.title });
  return { ...TG.publicConfig(ctx.db), chat_title: chat.title };
});

route('POST', '/api/telegram/report', { owner: true }, async (ctx) => {
  const c = tgCfg(ctx.db); const t = today(ctx.db);
  try { await TG.sendReport(ctx.db, c, t.slice(0, 8) + '01', t, buildOwnerReport); } catch (e) { tgFail(e); }
  audit(ctx, 'telegram_report', 'telegram', null, { from: t.slice(0, 8) + '01', to: t });
  return { ok: true };
});

function matchRoute(method, path) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const mt = r.re.exec(path);
    if (mt) return { r, params: { ...mt.groups } };
  }
  return null;
}

module.exports = { HttpError, matchRoute, today, isDate, WINDOW_KEYS, buildOwnerReport };

// Ustani o'chirish (svayp). Ishi/harakati yo'q bo'lsa — bazadan butunlay; bor bo'lsa — tarix (hisobot, Excel) buzilmasligi uchun
// faqat ro'yxatdan yashiriladi va kira olmaydi (ism hisobotlarda qoladi).
route('POST', '/api/users/:id/delete', { owner: true }, (ctx) => {
  const u = ctx.db.prepare("SELECT * FROM users WHERE id=? AND role IN ('master','partner') AND deleted_at IS NULL").get(Number(ctx.params.id));
  if (!u) throw new HttpError(404, 'not_found');
  const used = ctx.db.prepare('SELECT (SELECT COUNT(*) FROM jobs WHERE master_id=@i OR created_by=@i) + (SELECT COUNT(*) FROM payouts WHERE master_id=@i OR created_by=@i) + (SELECT COUNT(*) FROM film_movements WHERE user_id=@i) + (SELECT COUNT(*) FROM appointments WHERE master_id=@i OR created_by=@i) c').get({ i: u.id }).c > 0;
  tx(ctx.db, () => {
    killUser(ctx.db, u.id);
    if (used) ctx.db.prepare('UPDATE users SET active=0, deleted_at=?, username=? WHERE id=?').run(now(), `${u.username}~${u.id}`, u.id);
    else { ctx.db.prepare('DELETE FROM invites WHERE user_id=?').run(u.id); ctx.db.prepare('DELETE FROM devices WHERE user_id=?').run(u.id); ctx.db.prepare('DELETE FROM users WHERE id=?').run(u.id); }
    audit(ctx, 'user_delete', 'user', u.id, { username: u.username, full_name: u.full_name, hidden_only: used });
  });
  return { ok: true, removed: !used };
});

/* ----- Mijoz yozuvlari (qabul): egasi/sherik yozadi, tayinlangan usta ko'radi va push oladi ----- */
const AP_TEXT = {
  ru: { taken: 'Запись взял(а)', arrived: 'Клиент приехал', new: 'Новая запись', upd: 'Запись изменена', del: 'Запись отменена', today: 'сегодня', tomorrow: 'завтра', cur: 'сум' },
  uz: { taken: 'Yozuvni oldi', arrived: 'Mijoz keldi', new: 'Yangi yozuv', upd: "Yozuv o'zgartirildi", del: 'Yozuv bekor qilindi', today: 'bugun', tomorrow: 'ertaga', cur: "so'm" },
  en: { taken: 'Booking taken by', arrived: 'Client arrived', new: 'New appointment', upd: 'Appointment changed', del: 'Appointment cancelled', today: 'today', tomorrow: 'tomorrow', cur: 'UZS' },
};
const STARTS_RE = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const apDto = (r) => ({ id: r.id, master_id: r.master_id, master_name: r.master_name || null, shared: r.master_id === null, starts_at: r.starts_at, car: r.car, plate: r.plate, phone: r.phone || '', service: r.service,
  price: r.price, price_usd: r.price_usd_cents === null ? null : r.price_usd_cents / 100, note: r.note, status: r.status, job_id: r.job_id, seen: !!r.seen_at, arrived: !!r.arrived_at, arrived_at: r.arrived_at, created_at: r.created_at });
const AP_SELECT = 'SELECT a.*, u.full_name AS master_name FROM appointments a LEFT JOIN users u ON u.id = a.master_id';

// Yozuv kimlarga tegishli: tayinlangan usta yoki (master_id NULL) — barcha faol ustalar
const apTargets = (db, row) => (row.master_id === null
  ? db.prepare("SELECT id FROM users WHERE role='master' AND active=1 AND deleted_at IS NULL").all().map((x) => x.id)
  : [row.master_id]);

function apPush(ctx, row, kind, only) {
  const ids = only || apTargets(ctx.db, row);
  for (const id of ids) apPushOne(ctx, row, kind, id);
}
function apPushOne(ctx, row, kind, userId, extra = '') {
  const target = ctx.db.prepare('SELECT id, lang FROM users WHERE id=? AND active=1').get(userId);
  if (!target) return;
  const L = AP_TEXT[target.lang] || AP_TEXT.ru; const t0 = today(ctx.db);
  const day = row.starts_at.slice(0, 10);
  const dayL = day === t0 ? L.today : day === addDays(t0, 1) ? L.tomorrow : `${day.slice(8, 10)}.${day.slice(5, 7)}`;
  const price = row.price_usd_cents !== null ? `$${row.price_usd_cents / 100}` : row.price ? `${String(row.price).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${L.cur}` : '';
  const body = [`${row.car}${row.plate ? ' ' + row.plate : ''}`, `${dayL} ${row.starts_at.slice(11)}`, row.service, price].filter(Boolean).join(' · ');
  PUSH.notifyUser(ctx.db, target.id, { title: extra ? `${L[kind]} ${extra}` : L[kind], body, url: '/#/appointments', tag: `ap-${row.id}` }).catch(() => {});
}

// Usta "Клиент приехал" bosganda — egasiga push (o'z tilida)
function apArrivedPush(ctx, row) {
  const L0 = (lang) => AP_TEXT[lang] || AP_TEXT.ru;
  for (const o of ctx.db.prepare("SELECT id, lang FROM users WHERE role='owner' AND active=1").all()) {
    const body = [`${row.car}${row.plate ? ' ' + row.plate : ''}`, row.master_name, row.starts_at.slice(11), row.service].filter(Boolean).join(' · ');
    PUSH.notifyUser(ctx.db, o.id, { title: L0(o.lang).arrived, body, url: '/#/appointments', tag: `ap-arrived-${row.id}` }).catch(() => {});
  }
}

function apFields(ctx, b, cur = {}) {
  const db = ctx.db; const out = {};
  const pick = (k) => b[k] !== undefined;
  if (pick('master_id') || !cur.id) {
    if (b.master_id === null || b.master_id === 'all') out.master_id = null; // hamma ustalar uchun
    else {
    const mu = db.prepare("SELECT id FROM users WHERE id=? AND role='master' AND active=1 AND deleted_at IS NULL").get(num(b.master_id, 'master_id', { int: true, min: 1 }));
    if (!mu) throw bad('master_id');
    out.master_id = mu.id;
    }
  }
  if (pick('starts_at') || !cur.id) {
    const s = String(b.starts_at || '');
    if (!STARTS_RE.test(s) || !isDate(s.slice(0, 10))) throw bad('starts_at');
    out.starts_at = s;
  }
  if (pick('car') || !cur.id) out.car = text(b.car, 'car', { min: 1, max: 80 });
  if (pick('phone')) out.phone = normPhone(b.phone, 'phone'); else if (!cur.id) out.phone = '';
  if (pick('plate')) out.plate = text(b.plate, 'plate', { max: 20 }).toUpperCase(); else if (!cur.id) out.plate = '';
  if (pick('service') || !cur.id) out.service = text(b.service, 'service', { min: 1, max: 120 });
  if (pick('note')) out.note = text(b.note, 'note', { max: 500, multiline: true }); else if (!cur.id) out.note = '';
  if (pick('price') || pick('price_usd') || !cur.id) {
    if (b.price_usd !== undefined && b.price_usd !== null && b.price_usd !== '') {
      const usd = num(b.price_usd, 'price_usd', { min: 0, max: 1e7 });
      out.price_usd_cents = Math.round(usd * 100); out.price = Math.round(usd * usdRate(db));
      if (out.price > F.MAX_MONEY) throw bad('price_usd');
    } else {
      out.price = b.price === undefined || b.price === null || b.price === '' ? 0 : num(b.price, 'price', { int: true, min: 0, max: F.MAX_MONEY });
      out.price_usd_cents = null;
    }
  }
  return out;
}

route('GET', '/api/appointments', (ctx) => {
  const { db, user } = ctx; const t0 = today(db);
  const own = user.role === 'master'; const w = own ? 'AND (a.master_id = ? OR a.master_id IS NULL)' : ''; const args = own ? [user.id] : [];
  const upcoming = db.prepare(`${AP_SELECT} WHERE a.status='new' AND substr(a.starts_at,1,10) >= ? ${w} ORDER BY a.starts_at, a.id`).all(t0, ...args);
  const past = db.prepare(`${AP_SELECT} WHERE NOT (a.status='new' AND substr(a.starts_at,1,10) >= ?) ${w} ORDER BY a.starts_at DESC, a.id DESC LIMIT 60`).all(t0, ...args);
  return { upcoming: upcoming.map(apDto), past: past.map(apDto) };
});

// Belgi: usta uchun — yangi yozuvlar; egasi uchun — "mijoz keldi" bosilgan, hali ko'rilmaganlar
route('GET', '/api/appointments/badge', (ctx) => ({
  count: ctx.user.role === 'master'
    ? ctx.db.prepare("SELECT COUNT(*) c FROM appointments WHERE master_id=? AND status='new' AND seen_at IS NULL").get(ctx.user.id).c
      + ctx.db.prepare("SELECT COUNT(*) c FROM appointments a WHERE a.master_id IS NULL AND a.status='new' AND NOT EXISTS (SELECT 1 FROM appointment_seen s WHERE s.appointment_id=a.id AND s.user_id=?)").get(ctx.user.id).c
    : ctx.user.role === 'owner'
      ? ctx.db.prepare("SELECT COUNT(*) c FROM appointments WHERE status='new' AND arrived_at IS NOT NULL AND arrived_seen_at IS NULL").get().c : 0,
}));

route('POST', '/api/appointments/seen', (ctx) => {
  if (ctx.user.role === 'master') {
    ctx.db.prepare("UPDATE appointments SET seen_at=? WHERE master_id=? AND seen_at IS NULL").run(now(), ctx.user.id);
    ctx.db.prepare("INSERT OR IGNORE INTO appointment_seen(appointment_id,user_id) SELECT id, ? FROM appointments WHERE master_id IS NULL AND status='new'").run(ctx.user.id);
  } else if (ctx.user.role === 'owner') ctx.db.prepare("UPDATE appointments SET arrived_seen_at=? WHERE arrived_at IS NOT NULL AND arrived_seen_at IS NULL").run(now());
  return { ok: true };
});

// "Клиент приехал": usta (o'zining yozuvi) yoki egasi/sherik bosadi. Xabar egasiga faqat birinchi bosishda ketadi.
route('POST', '/api/appointments/:id/arrived', (ctx) => {
  const cur = ctx.db.prepare(`${AP_SELECT} WHERE a.id=?`).get(Number(ctx.params.id));
  if (!cur || (ctx.user.role === 'master' && cur.master_id !== null && cur.master_id !== ctx.user.id)) throw new HttpError(404, 'not_found');
  if (cur.status !== 'new') throw new HttpError(409, 'conflict');
  if (cur.master_id === null) { // umumiy yozuv: birinchi bosgan usta oladi; qolganlardan yo'qoladi
    if (ctx.user.role !== 'master') throw bad('master_id'); // egasi/sherik avval ustani tayinlaydi
    const r = ctx.db.prepare("UPDATE appointments SET master_id=?, seen_at=? WHERE id=? AND master_id IS NULL AND status='new'").run(ctx.user.id, now(), cur.id);
    if (!Number(r.changes)) throw new HttpError(409, 'conflict');
    audit(ctx, 'appointment_take', 'appointment', cur.id, { car: cur.car, master_id: ctx.user.id });
    const taken = ctx.db.prepare(`${AP_SELECT} WHERE a.id=?`).get(cur.id);
    for (const id of apTargets(ctx.db, { master_id: null }).filter((i) => i !== ctx.user.id)) apPushOne(ctx, taken, 'taken', id, ctx.user.full_name); // qolgan ustalarga: yozuvni falon usta oldi
    cur.master_id = ctx.user.id; cur.master_name = ctx.user.full_name;
  }
  if (!cur.arrived_at) {
    ctx.db.prepare('UPDATE appointments SET arrived_at=? WHERE id=?').run(now(), cur.id);
    audit(ctx, 'appointment_arrived', 'appointment', cur.id, { car: cur.car, master_id: cur.master_id });
    apArrivedPush(ctx, cur);
  }
  return { appointment: apDto(ctx.db.prepare(`${AP_SELECT} WHERE a.id=?`).get(cur.id)) };
});

route('POST', '/api/appointments', { staff: true }, (ctx) => {
  const f = apFields(ctx, ctx.body);
  const id = Number(ctx.db.prepare('INSERT INTO appointments(master_id,starts_at,car,plate,phone,service,price,price_usd_cents,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(f.master_id, f.starts_at, f.car, f.plate, f.phone, f.service, f.price, f.price_usd_cents, f.note, ctx.user.id, now()).lastInsertRowid);
  audit(ctx, 'appointment_create', 'appointment', id, { master_id: f.master_id, starts_at: f.starts_at, car: f.car, service: f.service, price: f.price });
  const row = ctx.db.prepare(`${AP_SELECT} WHERE a.id=?`).get(id);
  apPush(ctx, row, 'new');
  return { appointment: apDto(row) };
});

route('PATCH', '/api/appointments/:id', { staff: true }, (ctx) => {
  const cur = ctx.db.prepare('SELECT * FROM appointments WHERE id=?').get(Number(ctx.params.id));
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status !== 'new') throw new HttpError(409, 'conflict');
  const f = apFields(ctx, ctx.body, cur); const keys = Object.keys(f);
  if (keys.length) {
    ctx.db.prepare(`UPDATE appointments SET ${keys.map((k) => `${k}=?`).join(',')}, seen_at=NULL WHERE id=?`).run(...keys.map((k) => f[k]), cur.id);
    ctx.db.prepare('DELETE FROM appointment_seen WHERE appointment_id=?').run(cur.id);
    audit(ctx, 'appointment_update', 'appointment', cur.id, f);
  }
  const row = ctx.db.prepare(`${AP_SELECT} WHERE a.id=?`).get(cur.id);
  if (keys.length) { // kimdan olib tashlandi — "отменена", kimga qo'shildi — "новая", qolganlarga — "изменена"
    const before = apTargets(ctx.db, cur); const after = apTargets(ctx.db, row);
    apPush(ctx, cur, 'del', before.filter((i) => !after.includes(i)));
    apPush(ctx, row, 'new', after.filter((i) => !before.includes(i)));
    apPush(ctx, row, 'upd', after.filter((i) => before.includes(i)));
  }
  return { appointment: apDto(row) };
});

route('POST', '/api/appointments/:id/cancel', { staff: true }, (ctx) => {
  const cur = ctx.db.prepare('SELECT * FROM appointments WHERE id=?').get(Number(ctx.params.id));
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status !== 'new') throw new HttpError(409, 'conflict');
  ctx.db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(cur.id);
  audit(ctx, 'appointment_cancel', 'appointment', cur.id, { car: cur.car });
  apPush(ctx, cur, 'del');
  return { ok: true };
});

/* ----- Push obunalari (har bir foydalanuvchi o'zining telefoni uchun) ----- */
route('GET', '/api/push/key', (ctx) => ({ key: PUSH.vapidKeys(ctx.db).pub }));

route('POST', '/api/push/subscribe', (ctx) => {
  const b = ctx.body; const k = b.keys || {};
  if (!PUSH.isPushEndpoint(b.endpoint) || typeof k.p256dh !== 'string' || typeof k.auth !== 'string' || k.p256dh.length > 200 || k.auth.length > 100) throw new HttpError(400, 'invalid_field', { field: 'endpoint' });
  const cnt = ctx.db.prepare('SELECT COUNT(*) c FROM push_subs WHERE user_id=? AND endpoint<>?').get(ctx.user.id, b.endpoint).c;
  if (cnt >= 10) ctx.db.prepare('DELETE FROM push_subs WHERE id=(SELECT MIN(id) FROM push_subs WHERE user_id=?)').run(ctx.user.id);
  ctx.db.prepare(`INSERT INTO push_subs(user_id,endpoint,p256dh,auth,session_hash,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, session_hash=excluded.session_hash`)
    .run(ctx.user.id, b.endpoint, k.p256dh, k.auth, A.sha256(ctx.token), now());
  return { ok: true };
});

route('POST', '/api/push/unsubscribe', (ctx) => {
  ctx.db.prepare('DELETE FROM push_subs WHERE endpoint=? AND user_id=?').run(String(ctx.body.endpoint || ''), ctx.user.id);
  return { ok: true };
});
