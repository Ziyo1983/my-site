'use strict';
// Учёт товаров из Китая — сервер (без внешних зависимостей, нужен Node.js 22.5+).
// Хранение: SQLite (встроенный node:sqlite) + папка с фото. Всё лежит в DATA_DIR.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const TRUST_PROXY = process.env.TRUST_PROXY === '1'; // за nginx/Render/Fly — доверять X-Forwarded-*
const SESSION_DAYS = 90;

fs.mkdirSync(PHOTO_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'stock.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('owner','staff')),
  salt TEXT NOT NULL, hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  supplier TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  photo TEXT,
  sale_price REAL NOT NULL DEFAULT 0,
  threshold INTEGER,
  cost REAL NOT NULL DEFAULT 0,
  buy_currency TEXT NOT NULL DEFAULT 'CNY',
  buy_price REAL NOT NULL DEFAULT 0,
  buy_rate REAL NOT NULL DEFAULT 0,
  buy_shipping REAL NOT NULL DEFAULT 0,
  buy_customs REAL NOT NULL DEFAULT 0,
  buy_other REAL NOT NULL DEFAULT 0,
  buy_qty INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS products_code ON products(code) WHERE deleted = 0;
CREATE TABLE IF NOT EXISTS movements(
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type TEXT NOT NULL CHECK(type IN ('in','sale','writeoff','adjust')),
  qty INTEGER NOT NULL,              -- со знаком: приход +, продажа/списание −
  unit_price REAL NOT NULL DEFAULT 0, -- цена продажи за шт. (в валюте учёта)
  unit_cost REAL NOT NULL DEFAULT 0,  -- себестоимость за шт. на момент операции
  currency TEXT, fx_price REAL, fx_rate REAL,
  shipping REAL NOT NULL DEFAULT 0, customs REAL NOT NULL DEFAULT 0, other REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mv_product ON movements(product_id, occurred_at);
CREATE INDEX IF NOT EXISTS mv_time ON movements(occurred_at);
`);

/* ---------- утилиты ---------- */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const nowIso = () => new Date().toISOString();
const round2 = (n) => Math.round(n * 100) / 100;

let txDepth = 0;
function tx(fn) { // вложенный вызов выполняется в уже открытой транзакции
  if (txDepth > 0) return fn();
  txDepth++;
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  finally { txDepth--; }
}

function str(v, max, { req = false, name = 'Поле' } = {}) {
  v = v == null ? '' : String(v).trim();
  if (req && !v) throw new HttpError(400, `${name}: обязательное поле`);
  if (v.length > max) throw new HttpError(400, `${name}: слишком длинное значение`);
  return v;
}
function num(v, { min = 0, max = 1e12, name = 'Число', def } = {}) {
  if (v === '' || v == null) {
    if (def !== undefined) return def;
    throw new HttpError(400, `${name}: укажите число`);
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${name}: неверное значение`);
  return n;
}
function int(v, opts) {
  const n = num(v, opts);
  if (!Number.isInteger(n)) throw new HttpError(400, `${(opts && opts.name) || 'Число'}: нужно целое число`);
  return n;
}

/* ---------- настройки ---------- */

const DEFAULT_SETTINGS = {
  base_currency: 'UZS',
  // Курсы заранее не придуманы: 0 = «не задан», вводятся вручную
  currencies: [{ code: 'CNY', rate: 0 }, { code: 'USD', rate: 0 }],
  threshold: 5,
};
function getSettings() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'main'").get();
  return { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.value) : {}) };
}
function saveSettings(b) {
  const base = str(b.base_currency, 10, { req: true, name: 'Валюта учёта' }).toUpperCase();
  const threshold = int(b.threshold, { min: 0, max: 100000, name: 'Порог' });
  if (!Array.isArray(b.currencies) || b.currencies.length > 20) throw new HttpError(400, 'Список валют неверный');
  const seen = new Set([base]);
  const currencies = b.currencies.map((c) => {
    const code = str(c.code, 10, { req: true, name: 'Код валюты' }).toUpperCase();
    if (seen.has(code)) throw new HttpError(400, `Валюта ${code} повторяется`);
    seen.add(code);
    return { code, rate: num(c.rate, { min: 0, max: 1e9, name: `Курс ${code}`, def: 0 }) };
  });
  const value = { base_currency: base, currencies, threshold };
  db.prepare("INSERT INTO settings(key, value) VALUES('main', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(value));
  return getSettings();
}

/* ---------- пользователи и сессии ---------- */

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}
function checkPassword(user, password) {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function validPassword(p) {
  if (typeof p !== 'string' || p.length < 6) throw new HttpError(400, 'Пароль: минимум 6 символов');
  if (p.length > 200) throw new HttpError(400, 'Пароль слишком длинный');
  return p;
}
function createUser(name, password, role) {
  name = str(name, 40, { req: true, name: 'Имя' });
  validPassword(password);
  if (db.prepare('SELECT 1 FROM users WHERE name = ?').get(name)) throw new HttpError(409, 'Такое имя уже есть');
  const { salt, hash } = hashPassword(password);
  const r = db.prepare('INSERT INTO users(name, role, salt, hash, created_at) VALUES(?,?,?,?,?)')
    .run(name, role, salt, hash, nowIso());
  return Number(r.lastInsertRowid);
}
function startSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = SESSION_DAYS * 86400;
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions(token, user_id, expires_at) VALUES(?,?,?)').run(sha(token), userId, Date.now() + maxAge * 1000);
  const secure = isHttps(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`);
}
function isHttps(req) {
  return req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const row = db.prepare(`SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token = ? AND s.expires_at > ?`).get(sha(token), Date.now());
  return row ? { id: row.id, name: row.name, role: row.role } : null;
}
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

// ограничение попыток входа: 8 неудач за 10 минут с одного адреса
const fails = new Map();
function checkLoginRate(ip) {
  const f = fails.get(ip);
  if (f && f.until > Date.now() && f.n >= 8) throw new HttpError(429, 'Слишком много попыток. Подождите несколько минут.');
}
function noteLoginFail(ip) {
  const f = fails.get(ip);
  if (!f || f.until < Date.now()) fails.set(ip, { n: 1, until: Date.now() + 600000 });
  else f.n += 1;
}

/* ---------- товары ---------- */

const PRODUCT_SQL = `SELECT p.*, COALESCE((SELECT SUM(qty) FROM movements m WHERE m.product_id = p.id), 0) AS stock FROM products p`;

function shapeProduct(p, settings) {
  const th = p.threshold ?? settings.threshold;
  return {
    id: p.id, code: p.code, name: p.name, description: p.description, category: p.category,
    supplier: p.supplier, notes: p.notes, sale_price: p.sale_price, threshold: p.threshold,
    threshold_eff: th, stock: p.stock, cost: p.cost,
    buy: {
      currency: p.buy_currency, price: p.buy_price, rate: p.buy_rate, shipping: p.buy_shipping,
      customs: p.buy_customs, other: p.buy_other, qty: p.buy_qty,
    },
    out: p.stock <= 0, low: p.stock > 0 && p.stock <= th,
    photo_url: p.photo ? `/photos/${p.photo}` : null,
    created_at: p.created_at, updated_at: p.updated_at,
  };
}
function getProduct(id) {
  const p = db.prepare(`${PRODUCT_SQL} WHERE p.id = ? AND p.deleted = 0`).get(id);
  if (!p) throw new HttpError(404, 'Товар не найден');
  return p;
}

// себестоимость единицы партии: (цена × курс × кол-во + доставка + таможня + прочее) ÷ кол-во
function unitCost({ price, rate, qty, shipping, customs, other }) {
  return round2((price * rate * qty + shipping + customs + other) / qty);
}

function readBuyFields(b, settings, qty) {
  const currency = str(b.buy_currency ?? b.currency, 10, { name: 'Валюта' }).toUpperCase() || 'CNY';
  const known = currency === settings.base_currency || settings.currencies.some((c) => c.code === currency);
  if (!known) throw new HttpError(400, `Валюта ${currency} не добавлена в настройках`);
  const price = num(b.buy_price ?? b.price, { name: 'Закупочная цена', def: 0 });
  const rate = currency === settings.base_currency ? 1
    : num(b.buy_rate ?? b.rate, { min: 0, name: 'Курс', def: 0 });
  const shipping = num(b.buy_shipping ?? b.shipping, { name: 'Доставка', def: 0 });
  const customs = num(b.buy_customs ?? b.customs, { name: 'Таможня', def: 0 });
  const other = num(b.buy_other ?? b.other, { name: 'Прочие расходы', def: 0 });
  return { currency, price, rate, shipping, customs, other, qty: Math.max(qty, 1) };
}

function nextCode() {
  for (let i = 0; i < 1000; i++) {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'code_seq'").get();
    const n = (row ? Number(row.value) : 0) + 1;
    db.prepare("INSERT INTO settings(key, value) VALUES('code_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(n));
    const code = 'P-' + String(n).padStart(4, '0');
    if (!db.prepare('SELECT 1 FROM products WHERE code = ? AND deleted = 0').get(code)) return code;
  }
  throw new HttpError(500, 'Не удалось создать код');
}

function readCard(b) {
  const code = str(b.code, 64, { name: 'Код' });
  if (/\s/.test(code)) throw new HttpError(400, 'Код: без пробелов');
  return {
    code,
    name: str(b.name, 200, { req: true, name: 'Название' }),
    description: str(b.description, 2000, { name: 'Описание' }),
    category: str(b.category, 60, { name: 'Категория' }),
    supplier: str(b.supplier, 120, { name: 'Поставщик' }),
    notes: str(b.notes, 2000, { name: 'Заметки' }),
    sale_price: num(b.sale_price, { name: 'Цена продажи', def: 0 }),
    threshold: b.threshold === '' || b.threshold == null ? null : int(b.threshold, { min: 0, max: 100000, name: 'Порог' }),
  };
}
function assertCodeFree(code, exceptId = 0) {
  const row = db.prepare('SELECT id FROM products WHERE code = ? AND deleted = 0').get(code);
  if (row && row.id !== exceptId) throw new HttpError(409, `Код ${code} уже занят другим товаром`);
}

function insertProduct(card, f) {
  const planned = unitCost({ price: f.price, rate: f.rate, qty: f.qty, shipping: f.shipping, customs: f.customs, other: f.other });
  const t = nowIso();
  const r = db.prepare(`INSERT INTO products(code, name, description, category, supplier, notes, sale_price, threshold, cost,
      buy_currency, buy_price, buy_rate, buy_shipping, buy_customs, buy_other, buy_qty, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(card.code, card.name, card.description, card.category, card.supplier, card.notes, card.sale_price, card.threshold,
      planned, f.currency, f.price, f.rate, f.shipping, f.customs, f.other, f.qty, t, t);
  return Number(r.lastInsertRowid);
}

// Пересчёт по истории: проходим по всем операциям товара по порядку,
// считаем остаток и среднюю себестоимость. Продажа/списание фиксируют
// среднюю себестоимость на тот момент. Если остаток уходит в минус — ошибка.
function replay(productId) {
  const rows = db.prepare('SELECT * FROM movements WHERE product_id = ? ORDER BY occurred_at, id').all(productId);
  let qty = 0, avg = 0, lastIn = null;
  const upd = db.prepare('UPDATE movements SET unit_cost = ? WHERE id = ?');
  for (const m of rows) {
    if (m.type === 'in') {
      const total = qty + m.qty;
      avg = (qty * avg + m.qty * m.unit_cost) / total;
      qty = total;
      lastIn = m;
    } else {
      const c = round2(avg);
      if (m.unit_cost !== c) upd.run(c, m.id);
      qty += m.qty;
    }
    if (qty < 0) throw new HttpError(409, 'Недостаточно товара: остаток стал бы отрицательным на дату этой операции');
  }
  if (lastIn) {
    db.prepare(`UPDATE products SET cost = ?, buy_currency = ?, buy_price = ?, buy_rate = ?, buy_shipping = ?,
                buy_customs = ?, buy_other = ?, buy_qty = ?, updated_at = ? WHERE id = ?`)
      .run(round2(avg), lastIn.currency || 'CNY', lastIn.fx_price || 0, lastIn.fx_rate || 0, lastIn.shipping,
        lastIn.customs, lastIn.other, lastIn.qty, nowIso(), productId);
  }
  return qty;
}

function parseOccurred(v) {
  if (!v) return nowIso();
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) throw new HttpError(400, 'Неверная дата');
  if (t.getTime() > Date.now() + 5 * 60000) throw new HttpError(400, 'Дата не может быть в будущем');
  return t.toISOString();
}

function addMovement(user, b) {
  const settings = getSettings();
  const productId = int(b.product_id, { min: 1, name: 'Товар' });
  getProduct(productId);
  const type = b.type;
  if (!['in', 'sale', 'writeoff', 'adjust'].includes(type)) throw new HttpError(400, 'Неверный тип операции');
  const occurred = parseOccurred(b.occurred_at);
  const note = str(b.note, 500, { name: 'Заметка' });

  return tx(() => {
    const rec = { qty: 0, unit_price: 0, unit_cost: 0, currency: null, fx_price: null, fx_rate: null, shipping: 0, customs: 0, other: 0 };
    if (type === 'in') {
      rec.qty = int(b.qty, { min: 1, max: 10000000, name: 'Количество' });
      const f = readBuyFields(b, settings, rec.qty);
      if (f.currency !== settings.base_currency && !(f.rate > 0)) throw new HttpError(400, `Укажите курс ${f.currency}`);
      Object.assign(rec, { currency: f.currency, fx_price: f.price, fx_rate: f.rate, shipping: f.shipping, customs: f.customs, other: f.other });
      rec.unit_cost = unitCost({ price: f.price, rate: f.rate, qty: rec.qty, shipping: f.shipping, customs: f.customs, other: f.other });
    } else if (type === 'sale') {
      rec.qty = -int(b.qty, { min: 1, max: 10000000, name: 'Количество' });
      rec.unit_price = num(b.unit_price, { name: 'Цена продажи', def: getProduct(productId).sale_price });
    } else if (type === 'writeoff') {
      rec.qty = -int(b.qty, { min: 1, max: 10000000, name: 'Количество' });
    } else {
      const counted = int(b.counted, { min: 0, max: 10000000, name: 'Фактический остаток' });
      rec.qty = counted - getProduct(productId).stock;
      if (rec.qty === 0) throw new HttpError(400, 'Остаток не изменился');
    }
    const r = db.prepare(`INSERT INTO movements(product_id, type, qty, unit_price, unit_cost, currency, fx_price, fx_rate,
        shipping, customs, other, note, user_id, user_name, occurred_at, created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(productId, type, rec.qty, rec.unit_price, rec.unit_cost, rec.currency, rec.fx_price, rec.fx_rate,
        rec.shipping, rec.customs, rec.other, note, user.id, user.name, occurred, nowIso());
    replay(productId); // бросит ошибку и откатит операцию, если остаток уходит в минус
    return Number(r.lastInsertRowid);
  });
}

const isOwner = (u) => !!u && u.role === 'owner';
// Продавец (роль staff) не должен видеть себестоимость, закупку, поставщика и заметки
function redactProduct(p) { delete p.cost; delete p.buy; delete p.supplier; delete p.notes; return p; }
function redactMovement(m) {
  for (const k of ['unit_cost', 'currency', 'fx_price', 'fx_rate', 'shipping', 'customs', 'other']) delete m[k];
  return m;
}

function shapeMovement(m) {
  return {
    id: m.id, product_id: m.product_id, type: m.type, qty: m.qty, unit_price: m.unit_price, unit_cost: m.unit_cost,
    currency: m.currency, fx_price: m.fx_price, fx_rate: m.fx_rate, shipping: m.shipping, customs: m.customs,
    other: m.other, note: m.note, user_name: m.user_name, occurred_at: m.occurred_at,
    product_name: m.product_name, product_code: m.product_code, product_deleted: !!m.product_deleted,
  };
}
const MOVE_SQL = `SELECT m.*, p.name AS product_name, p.code AS product_code, p.deleted AS product_deleted
                  FROM movements m JOIN products p ON p.id = m.product_id`;

/* ---------- отчёты ---------- */

function report(fromIso, user) {
  const owner = isOwner(user);
  const settings = getSettings();
  const all = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0`).all().map((p) => shapeProduct(p, settings));
  const inventory = {
    products: all.length,
    in_stock: all.filter((p) => p.stock > 0).length,
    units: all.reduce((s, p) => s + Math.max(p.stock, 0), 0),
  };
  if (owner) inventory.value = round2(all.reduce((s, p) => s + Math.max(p.stock, 0) * p.cost, 0));
  // продавцу — только его собственные продажи
  const conds = []; const args = [];
  if (fromIso) { conds.push('occurred_at >= ?'); args.push(fromIso); }
  if (!owner) { conds.push("type = 'sale'", 'user_id = ?'); args.push(user.id); }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const rows = db.prepare(`SELECT type, qty, unit_price, unit_cost FROM movements ${where}`).all(...args);
  const period = { revenue: 0, cogs: 0, sold_units: 0, loss: 0, loss_units: 0, received_units: 0 };
  for (const m of rows) {
    if (m.type === 'sale') { period.revenue += -m.qty * m.unit_price; period.cogs += -m.qty * m.unit_cost; period.sold_units += -m.qty; }
    else if (m.type === 'in') period.received_units += m.qty;
    else if (m.qty < 0) { period.loss += -m.qty * m.unit_cost; period.loss_units += -m.qty; } // списание и недостача
  }
  period.revenue = round2(period.revenue); period.cogs = round2(period.cogs); period.loss = round2(period.loss);
  period.profit = round2(period.revenue - period.cogs);
  const low = all.filter((p) => p.out || p.low).sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name, 'ru'));
  if (!owner) {
    low.forEach(redactProduct);
    return { inventory, period: { sold_units: period.sold_units, revenue: period.revenue }, low };
  }
  return { inventory, period, low };
}

/* ---------- CSV ---------- */

function csvCell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // защита от формул в Excel
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(header, rows) {
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

/* ---------- HTTP ---------- */

const MAX_JSON = 200 * 1024;
const MAX_PHOTO = 5 * 1024 * 1024;

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Слишком большой запрос')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendDownload(res, filename, mime, body) {
  res.writeHead(200, {
    'Content-Type': mime, 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
  res.end(body);
}

const routes = [];
const route = (method, pattern, handler, opts = {}) =>
  routes.push({ method, re: new RegExp('^' + pattern + '$'), handler, auth: opts.auth !== false, owner: !!opts.owner, raw: !!opts.raw });

// --- вход / пользователи ---
route('GET', '/api/me', (c) => ({
  user: c.user, setup_needed: db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0,
}), { auth: false });

route('POST', '/api/setup', (c) => {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new HttpError(403, 'Владелец уже создан');
  const id = createUser(c.body.name, c.body.password, 'owner');
  startSession(c.res, c.req, id);
  return { ok: true };
}, { auth: false });

route('POST', '/api/login', (c) => {
  const ip = clientIp(c.req);
  checkLoginRate(ip);
  const u = db.prepare('SELECT * FROM users WHERE name = ?').get(str(c.body.name, 40));
  if (!u || typeof c.body.password !== 'string' || !checkPassword(u, c.body.password)) {
    noteLoginFail(ip);
    throw new HttpError(401, 'Неверное имя или пароль');
  }
  fails.delete(ip);
  startSession(c.res, c.req, u.id);
  return { ok: true };
}, { auth: false });

route('POST', '/api/logout', (c) => {
  const token = parseCookies(c.req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  c.res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  return { ok: true };
}, { auth: false });

route('POST', '/api/me/password', (c) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(c.user.id);
  if (!checkPassword(u, String(c.body.old_password || ''))) throw new HttpError(403, 'Старый пароль неверный');
  const { salt, hash } = hashPassword(validPassword(c.body.new_password));
  db.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').run(salt, hash, u.id);
  return { ok: true };
});

route('GET', '/api/users', () => db.prepare('SELECT id, name, role, created_at FROM users ORDER BY id').all(), { owner: true });
route('POST', '/api/users', (c) => {
  const role = c.body.role === 'owner' ? 'owner' : 'staff';
  return { id: createUser(c.body.name, c.body.password, role) };
}, { owner: true });
route('POST', '/api/users/(\\d+)/password', (c) => {
  const { salt, hash } = hashPassword(validPassword(c.body.password));
  const r = db.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').run(salt, hash, Number(c.m[1]));
  if (!r.changes) throw new HttpError(404, 'Пользователь не найден');
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(Number(c.m[1]));
  return { ok: true };
}, { owner: true });
route('DELETE', '/api/users/(\\d+)', (c) => {
  const id = Number(c.m[1]);
  if (id === c.user.id) throw new HttpError(400, 'Нельзя удалить себя');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return { ok: true };
}, { owner: true });

// --- Face ID / Touch ID: ключи доступа (WebAuthn, passkeys) ---
// Приватный ключ остаётся в iPhone, на сервере хранится только публичный. Проверка без внешних библиотек.
db.exec(`CREATE TABLE IF NOT EXISTS passkeys(
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  alg INTEGER NOT NULL,
  rp_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT
);`);

const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
const fromB64u = (v) => Buffer.from(String(v == null ? '' : v), 'base64url');
const toB64u = (buf) => Buffer.from(buf).toString('base64url');

// Минимальный разбор CBOR (нужен для ответа устройства при регистрации)
function cborDecode(buf, start = 0, depth = 0) {
  if (depth > 8 || start >= buf.length) throw new Error('cbor');
  let pos = start;
  const first = buf[pos++];
  const major = first >> 5, info = first & 31;
  const readLen = () => {
    if (info < 24) return info;
    if (info === 24) { const v = buf[pos]; pos += 1; return v; }
    if (info === 25) { const v = buf.readUInt16BE(pos); pos += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(pos); pos += 4; return v; }
    throw new Error('cbor');
  };
  if (major === 0) return [readLen(), pos];
  if (major === 1) return [-1 - readLen(), pos];
  if (major === 2 || major === 3) {
    const n = readLen();
    if (pos + n > buf.length) throw new Error('cbor');
    const part = buf.subarray(pos, pos + n);
    return [major === 2 ? part : part.toString('utf8'), pos + n];
  }
  if (major === 4) {
    const n = readLen(); const arr = [];
    if (n > 1000) throw new Error('cbor');
    for (let i = 0; i < n; i++) { const [v, p] = cborDecode(buf, pos, depth + 1); arr.push(v); pos = p; }
    return [arr, pos];
  }
  if (major === 5) {
    const n = readLen(); const map = new Map();
    if (n > 1000) throw new Error('cbor');
    for (let i = 0; i < n; i++) {
      const [k, p1] = cborDecode(buf, pos, depth + 1);
      const [v, p2] = cborDecode(buf, p1, depth + 1);
      map.set(k, v); pos = p2;
    }
    return [map, pos];
  }
  if (major === 7 && info >= 20 && info <= 22) return [info === 20 ? false : info === 21 ? true : null, pos];
  throw new Error('cbor');
}

function parseAuthData(ad) {
  if (ad.length < 37) throw new HttpError(400, 'Неверные данные устройства');
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], signCount: ad.readUInt32BE(33) };
  if (out.flags & 0x40) { // есть данные нового ключа
    if (ad.length < 55) throw new HttpError(400, 'Неверные данные устройства');
    const idLen = ad.readUInt16BE(53);
    if (idLen === 0 || idLen > 1023 || ad.length < 55 + idLen) throw new HttpError(400, 'Неверные данные устройства');
    out.credId = ad.subarray(55, 55 + idLen);
    try { out.cose = cborDecode(ad, 55 + idLen)[0]; } catch { throw new HttpError(400, 'Неверный ключ'); }
  }
  return out;
}

function coseToJwk(cose) {
  if (!(cose instanceof Map)) throw new HttpError(400, 'Неверный ключ');
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) {
    return { alg, jwk: { kty: 'EC', crv: 'P-256', x: toB64u(cose.get(-2)), y: toB64u(cose.get(-3)) } };
  }
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: toB64u(cose.get(-1)), e: toB64u(cose.get(-2)) } };
  throw new HttpError(400, 'Этот тип ключа не поддерживается');
}

function rpIdFromReq(req) {
  if (process.env.RP_ID) return process.env.RP_ID;
  const host = String((TRUST_PROXY && req.headers['x-forwarded-host']) || req.headers.host || '').split(',')[0].trim();
  return host.replace(/:\d+$/, '').toLowerCase();
}

function checkClientData(b64, type, rpId) {
  const cdBuf = fromB64u(b64);
  let cd, url;
  try { cd = JSON.parse(cdBuf.toString('utf8')); url = new URL(cd.origin); } catch { throw new HttpError(400, 'Неверные данные устройства'); }
  if (cd.type !== type || cd.crossOrigin === true) throw new HttpError(400, 'Неверные данные устройства');
  if (url.hostname !== rpId || (url.protocol !== 'https:' && url.hostname !== 'localhost')) throw new HttpError(400, 'Неверный адрес сайта');
  return { cd, cdBuf };
}

const challenges = new Map();
function newChallenge(kind, userId) {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k);
  if (challenges.size > 5000) throw new HttpError(429, 'Слишком много запросов');
  const c = crypto.randomBytes(32).toString('base64url');
  challenges.set(c, { kind, userId, exp: now + 5 * 60000 });
  return c;
}
function takeChallenge(c, kind, userId) {
  const v = challenges.get(c);
  challenges.delete(c); // одноразовый
  if (!v || v.kind !== kind || v.exp < Date.now() || (userId !== undefined && v.userId !== userId)) {
    throw new HttpError(400, 'Запрос устарел, попробуйте ещё раз');
  }
}

route('POST', '/api/passkey/register/options', (c) => {
  const existing = db.prepare('SELECT id FROM passkeys WHERE user_id = ?').all(c.user.id).map((r) => ({ id: r.id }));
  return {
    challenge: newChallenge('reg', c.user.id),
    rp: { name: 'Склад', id: rpIdFromReq(c.req) },
    user: { id: toB64u(Buffer.from('user-' + c.user.id)), name: c.user.name, displayName: c.user.name },
    excludeCredentials: existing,
  };
});
route('POST', '/api/passkey/register/verify', (c) => {
  const rpId = rpIdFromReq(c.req);
  const resp = c.body.response || {};
  const { cd } = checkClientData(resp.clientDataJSON, 'webauthn.create', rpId);
  takeChallenge(cd.challenge, 'reg', c.user.id);
  let ad;
  try { ad = cborDecode(fromB64u(resp.attestationObject))[0].get('authData'); } catch { throw new HttpError(400, 'Неверные данные устройства'); }
  if (!Buffer.isBuffer(ad)) throw new HttpError(400, 'Неверные данные устройства');
  const p = parseAuthData(ad);
  if (!p.rpIdHash.equals(sha256(rpId))) throw new HttpError(400, 'Ключ создан для другого сайта');
  if (!(p.flags & 0x01) || !(p.flags & 0x04) || !p.credId) throw new HttpError(400, 'Нужно подтверждение Face ID');
  const { alg, jwk } = coseToJwk(p.cose);
  const id = toB64u(p.credId);
  if (c.body.id && String(c.body.id) !== id) throw new HttpError(400, 'Неверные данные устройства');
  if (db.prepare('SELECT 1 FROM passkeys WHERE id = ?').get(id)) throw new HttpError(409, 'Этот ключ уже добавлен');
  db.prepare('INSERT INTO passkeys(id, user_id, public_key, alg, rp_id, label, created_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, c.user.id, JSON.stringify(jwk), alg, rpId, str(c.body.label, 40) || 'Устройство', nowIso());
  return { ok: true };
});
route('POST', '/api/passkey/login/options', (c) => ({
  challenge: newChallenge('auth'), rpId: rpIdFromReq(c.req),
}), { auth: false });
route('POST', '/api/passkey/login/verify', (c) => {
  const ip = clientIp(c.req);
  checkLoginRate(ip);
  const fail = (status, msg) => { noteLoginFail(ip); throw new HttpError(status, msg); };
  const resp = c.body.response || {};
  const pk = db.prepare('SELECT * FROM passkeys WHERE id = ?').get(String(c.body.id || ''));
  if (!pk) fail(401, 'Ключ не найден. Войдите по паролю.');
  const { cd, cdBuf } = checkClientData(resp.clientDataJSON, 'webauthn.get', pk.rp_id);
  takeChallenge(cd.challenge, 'auth');
  const ad = fromB64u(resp.authenticatorData);
  const p = parseAuthData(ad);
  if (!p.rpIdHash.equals(sha256(pk.rp_id)) || !(p.flags & 0x01) || !(p.flags & 0x04)) fail(401, 'Face ID не подтверждён');
  const key = crypto.createPublicKey({ key: JSON.parse(pk.public_key), format: 'jwk' });
  const data = Buffer.concat([ad, sha256(cdBuf)]);
  const sig = fromB64u(resp.signature);
  let good = false;
  try { good = pk.alg === -7 ? crypto.verify('sha256', data, { key, dsaEncoding: 'der' }, sig) : crypto.verify('sha256', data, key, sig); } catch { good = false; }
  if (!good) fail(401, 'Подпись не подошла. Войдите по паролю.');
  fails.delete(ip);
  db.prepare('UPDATE passkeys SET last_used_at = ? WHERE id = ?').run(nowIso(), pk.id);
  startSession(c.res, c.req, pk.user_id);
  return { ok: true };
}, { auth: false });
route('GET', '/api/passkey', (c) =>
  db.prepare('SELECT id, label, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at').all(c.user.id));
route('DELETE', '/api/passkey/([A-Za-z0-9_-]+)', (c) => {
  db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(c.m[1], c.user.id);
  return { ok: true };
});

// --- Telegram: уведомления владельцу о продажах ---
// Токен бота хранится только в базе на сервере (его вводит владелец в приложении) и никому не отдаётся.
const TG_API = (process.env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/$/, '');
const TG_GAP_MS = Number(process.env.TELEGRAM_GAP_MS) || 1100; // Telegram не любит чаще ~1 сообщения в секунду в один чат

function getTg() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'telegram'").get();
  return row ? JSON.parse(row.value) : null;
}
function saveTg(v) {
  if (!v) { db.prepare("DELETE FROM settings WHERE key = 'telegram'").run(); return; }
  db.prepare("INSERT INTO settings(key, value) VALUES('telegram', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
}
async function tgCall(token, method, body, timeoutMs = 10000) {
  let res;
  try {
    res = await fetch(`${TG_API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch { throw new Error('Нет связи с Telegram'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.description || `Telegram: ошибка ${res.status}`);
  return j.result;
}

// очередь: сообщения уходят по одному, сбой Telegram не мешает продаже
const tgQueue = [];
let tgBusy = false;
function tgEnqueue(text) {
  if (tgQueue.length < 50) tgQueue.push(text);
  if (!tgBusy) tgPump();
}
async function tgPump() {
  tgBusy = true;
  while (tgQueue.length) {
    const text = tgQueue.shift();
    const cfg = getTg();
    if (cfg && cfg.token && cfg.chat_id) {
      try { await tgCall(cfg.token, 'sendMessage', { chat_id: cfg.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }); }
      catch (e) { console.error('Telegram:', e.message); }
    }
    await new Promise((r) => setTimeout(r, TG_GAP_MS));
  }
  tgBusy = false;
}

const htmlEsc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money0 = (n) => Math.round(n).toLocaleString('ru-RU').replace(/[  ]/g, ' ');

function notifySale(movementId) {
  try {
    const cfg = getTg();
    if (!cfg || !cfg.token || !cfg.chat_id || cfg.on_sale === false) return;
    const m = db.prepare(`${MOVE_SQL} WHERE m.id = ?`).get(movementId);
    if (!m || m.type !== 'sale') return;
    const settings = getSettings();
    const p = shapeProduct(db.prepare(`${PRODUCT_SQL} WHERE p.id = ?`).get(m.product_id), settings);
    const qty = -m.qty, sum = qty * m.unit_price, cur = htmlEsc(settings.base_currency);
    let t = `💰 <b>Продажа</b>\n${htmlEsc(m.product_name)}\n${qty} шт × ${money0(m.unit_price)} = <b>${money0(sum)} ${cur}</b>\nПродавец: ${htmlEsc(m.user_name)}\nОстаток: ${p.stock} шт`;
    if (cfg.show_profit) t += `\nПрибыль ≈ ${money0(sum - qty * m.unit_cost)} ${cur}`;
    if (cfg.on_low !== false) {
      const before = p.stock + qty; // остаток до этой продажи: предупреждаем один раз, когда товар «упал» в «мало» или закончился
      if (p.out && before > 0) t += '\n❗ Товар закончился';
      else if (p.low && before > p.threshold_eff) t += `\n⚠️ Заканчивается: осталось ${p.stock} шт`;
    }
    tgEnqueue(t);
  } catch (e) { console.error('Telegram notify:', e.message); }
}

const publicTg = (cfg) => (cfg && cfg.token ? {
  configured: true, bot_username: cfg.bot_username || '', chat_id: cfg.chat_id || null, chat_title: cfg.chat_title || '',
  on_sale: cfg.on_sale !== false, on_low: cfg.on_low !== false, show_profit: !!cfg.show_profit,
} : { configured: false });

route('GET', '/api/telegram', () => publicTg(getTg()), { owner: true });
route('PUT', '/api/telegram', async (c) => {
  let cfg = getTg() || {};
  if (c.body.token !== undefined) {
    const token = String(c.body.token).trim();
    if (!/^\d{6,12}:[A-Za-z0-9_-]{30,}$/.test(token)) throw new HttpError(400, 'Токен выглядит неверно. Скопируйте его целиком из @BotFather.');
    let me;
    try { me = await tgCall(token, 'getMe'); } catch (e) { throw new HttpError(400, 'Telegram не принял токен: ' + e.message); }
    cfg = { token, bot_username: me.username || '', chat_id: null, chat_title: '', on_sale: true, on_low: true, show_profit: false };
  }
  if (!cfg.token) throw new HttpError(400, 'Сначала укажите токен бота');
  for (const k of ['on_sale', 'on_low', 'show_profit']) if (c.body[k] !== undefined) cfg[k] = !!c.body[k];
  saveTg(cfg);
  return publicTg(cfg);
}, { owner: true });
route('POST', '/api/telegram/connect', async () => {
  const cfg = getTg();
  if (!cfg || !cfg.token) throw new HttpError(400, 'Сначала укажите токен бота');
  let updates;
  try { updates = await tgCall(cfg.token, 'getUpdates', { limit: 100, timeout: 0 }); } catch (e) { throw new HttpError(400, e.message); }
  const chats = updates.map((u) => (u.message || u.my_chat_member || u.channel_post || {}).chat).filter(Boolean);
  const chat = chats[chats.length - 1];
  if (!chat) throw new HttpError(404, 'Сообщений боту пока нет. Откройте бота в Telegram и нажмите Start, потом повторите.');
  cfg.chat_id = chat.id;
  cfg.chat_title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
  saveTg(cfg);
  return publicTg(cfg);
}, { owner: true });
route('POST', '/api/telegram/test', async () => {
  const cfg = getTg();
  if (!cfg || !cfg.token || !cfg.chat_id) throw new HttpError(400, 'Сначала подключите чат');
  try { await tgCall(cfg.token, 'sendMessage', { chat_id: cfg.chat_id, text: '✅ Склад подключён. Сюда будут приходить уведомления о продажах.' }); }
  catch (e) { throw new HttpError(400, e.message); }
  return { ok: true };
}, { owner: true });
route('DELETE', '/api/telegram', () => { saveTg(null); return { ok: true }; }, { owner: true });

// --- ИИ-помощник (вопросы в Telegram и чтение фото накладных) ---
// Ключ хранится только в базе на сервере. ИИ видит данные склада через инструменты ТОЛЬКО для чтения,
// отвечает только владельцу (его личному чату в Telegram), продавцу недоступен.
const { AiError, MODELS: AI_MODELS, DEFAULT_MODEL: AI_DEFAULT_MODEL, checkKey, askWarehouse, readInvoice } = require('./ai');

const TZ_OFFSET_MIN = Number(process.env.TZ_OFFSET_MIN) || 300; // Ташкент: UTC+5
const localNow = () => new Date(Date.now() + TZ_OFFSET_MIN * 60000).toISOString().replace('T', ' ').slice(0, 16);
const toLocal = (iso) => new Date(new Date(iso).getTime() + TZ_OFFSET_MIN * 60000).toISOString().replace('T', ' ').slice(0, 16);
function dayStartIso(offsetDays = 0) {
  const local = Date.now() + TZ_OFFSET_MIN * 60000;
  const start = Math.floor(local / 86400000) * 86400000 - TZ_OFFSET_MIN * 60000;
  return new Date(start + offsetDays * 86400000).toISOString();
}

const AI_DEFAULTS = { model_qa: AI_DEFAULT_MODEL, model_invoice: AI_DEFAULT_MODEL, allow_cost: true, telegram_qa: true, daily_limit: 50 };
const INVOICE_DAILY_LIMIT = 30;
function getAi() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai'").get();
  return row ? { ...AI_DEFAULTS, ...JSON.parse(row.value) } : null;
}
function saveAi(v) {
  if (!v) { db.prepare("DELETE FROM settings WHERE key = 'ai'").run(); return; }
  db.prepare("INSERT INTO settings(key, value) VALUES('ai', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
}
function getAiUsage() {
  const day = localNow().slice(0, 10);
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai_usage'").get();
  const u = row ? JSON.parse(row.value) : null;
  return u && u.day === day ? u : { day, qa: 0, invoice: 0 };
}
function aiTake(kind, limit) { // считает использование за день; false, если лимит исчерпан
  const u = getAiUsage();
  if (u[kind] >= limit) return false;
  u[kind] += 1;
  db.prepare("INSERT INTO settings(key, value) VALUES('ai_usage', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(u));
  return true;
}
const publicAi = (cfg) => {
  const tg = getTg();
  const base = {
    models: Object.entries(AI_MODELS).map(([id, m]) => ({ id, label: m.label })),
    telegram_ready: !!(tg && tg.token && tg.chat_id), usage: getAiUsage(), invoice_daily_limit: INVOICE_DAILY_LIMIT,
  };
  if (!cfg || !cfg.api_key) return { configured: false, ...base };
  return {
    configured: true, ...base, model_qa: cfg.model_qa, model_invoice: cfg.model_invoice,
    allow_cost: cfg.allow_cost !== false, telegram_qa: cfg.telegram_qa !== false, daily_limit: cfg.daily_limit,
  };
};
const aiHttpError = (e) => (e instanceof AiError ? new HttpError(e.status === 401 ? 400 : e.status, e.message) : e);

// инструменты для чтения данных склада; себестоимость и прибыль отдаются, только если владелец разрешил
function aiTools(allowCost) {
  const settings = getSettings();
  const norm = (v) => String(v || '').trim().toLowerCase();
  const salesRows = (fromIso, toIso, q) => {
    const conds = ["m.type = 'sale'"]; const args = [];
    if (fromIso) { conds.push('m.occurred_at >= ?'); args.push(fromIso); }
    if (toIso) { conds.push('m.occurred_at < ?'); args.push(toIso); }
    const needle = norm(q);
    return db.prepare(`${MOVE_SQL} WHERE ${conds.join(' AND ')} ORDER BY m.occurred_at DESC, m.id DESC`).all(...args)
      .filter((m) => !needle || `${m.product_name} ${m.product_code}`.toLowerCase().includes(needle));
  };
  return {
    find_products: ({ query, low_only }) => {
      const needle = norm(query);
      const all = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0 ORDER BY p.name COLLATE NOCASE`).all().map((p) => shapeProduct(p, settings))
        .filter((p) => !low_only || p.out || p.low)
        .filter((p) => !needle || `${p.name} ${p.code} ${p.category}`.toLowerCase().includes(needle));
      return {
        total_matches: all.length,
        products: all.slice(0, 30).map((p) => ({
          name: p.name, code: p.code, category: p.category, stock: p.stock, sale_price: p.sale_price,
          status: p.out ? 'нет в наличии' : p.low ? 'мало' : 'в наличии', ...(allowCost ? { cost: p.cost } : {}),
        })),
      };
    },
    sales_summary: ({ period, product_query }) => {
      let from = null, to = null;
      if (period === 'today') from = dayStartIso(0);
      else if (period === 'yesterday') { from = dayStartIso(-1); to = dayStartIso(0); }
      else if (period === 'week') from = new Date(Date.now() - 7 * 86400000).toISOString();
      else if (period === 'month') from = new Date(Date.now() - 30 * 86400000).toISOString();
      const rows = salesRows(from, to, product_query);
      const byProduct = new Map(), bySeller = new Map();
      let units = 0, revenue = 0, profit = 0;
      for (const m of rows) {
        const q = -m.qty, rev = q * m.unit_price, pr = q * (m.unit_price - m.unit_cost);
        units += q; revenue += rev; profit += pr;
        const p = byProduct.get(m.product_name) || { name: m.product_name, units: 0, revenue: 0, profit: 0 };
        p.units += q; p.revenue += rev; p.profit += pr; byProduct.set(m.product_name, p);
        const sl = bySeller.get(m.user_name) || { name: m.user_name, units: 0, revenue: 0 };
        sl.units += q; sl.revenue += rev; bySeller.set(m.user_name, sl);
      }
      const cut = (o) => (allowCost ? { ...o, profit: round2(o.profit) } : (({ profit, ...rest }) => rest)(o));
      return {
        period, from: from ? toLocal(from) : null, sales_count: rows.length, sold_units: units, revenue: round2(revenue),
        ...(allowCost ? { profit: round2(profit) } : {}),
        top_products: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10).map((p) => cut({ ...p, revenue: round2(p.revenue) })),
        by_seller: [...bySeller.values()].map((x) => ({ ...x, revenue: round2(x.revenue) })),
      };
    },
    inventory_summary: () => {
      const all = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0`).all().map((p) => shapeProduct(p, settings));
      return {
        products: all.length, in_stock: all.filter((p) => p.stock > 0).length, units: all.reduce((sum, p) => sum + Math.max(p.stock, 0), 0),
        low_or_out: all.filter((p) => p.out || p.low).length,
        ...(allowCost ? { stock_value_at_cost: round2(all.reduce((sum, p) => sum + Math.max(p.stock, 0) * p.cost, 0)) } : {}),
      };
    },
    recent_sales: ({ limit }) => salesRows(null, null, '').slice(0, Math.min(Math.max(Number(limit) || 10, 1), 20)).map((m) => ({
      time: toLocal(m.occurred_at), product: m.product_name, qty: -m.qty, unit_price: m.unit_price, total: round2(-m.qty * m.unit_price), seller: m.user_name,
    })),
  };
}

// --- Telegram: вопросы владельца боту ---
const TG_IDLE_MS = Number(process.env.TG_IDLE_MS) || 5000;
const TG_POLL_GAP_MS = Number(process.env.TG_POLL_GAP_MS) || 200;
const TG_LONGPOLL_S = process.env.TG_LONGPOLL_S === undefined ? 25 : Number(process.env.TG_LONGPOLL_S);
const tgMemory = new Map(); // chat_id -> { turns: [{role, text}], at }
const TG_HELP = 'Спросите меня про склад обычными словами, например:\n• сколько осталось чехлов BYD?\n• что продали сегодня?\n• какая прибыль за неделю?\n• что заканчивается?\n/reset — начать разговор заново.';

async function handleTgMessage(tg, aiCfg, msg) {
  // отвечаем только владельцу: личный чат, тот самый, который подключён в приложении
  if (!msg || !msg.chat || msg.chat.type !== 'private' || msg.chat.id !== tg.chat_id) return;
  if (msg.from && msg.from.id !== tg.chat_id) return;
  const send = (text) => tgCall(tg.token, 'sendMessage', { chat_id: tg.chat_id, text: String(text).slice(0, 4000), disable_web_page_preview: true })
    .catch((e) => console.error('Telegram:', e.message));
  const text = String(msg.text || '').trim();
  if (!text) { await send('Пока понимаю только текстовые вопросы.'); return; }
  if (/^\/(start|help)\b/i.test(text)) { await send(TG_HELP); return; }
  if (/^\/reset\b/i.test(text)) { tgMemory.delete(tg.chat_id); await send('Начнём заново.'); return; }
  if (!aiTake('qa', aiCfg.daily_limit)) { await send(`Дневной лимит вопросов к ИИ исчерпан (${aiCfg.daily_limit}). Его можно изменить в приложении: «Ещё» → «ИИ-помощник».`); return; }
  tgCall(tg.token, 'sendChatAction', { chat_id: tg.chat_id, action: 'typing' }).catch(() => {});
  const mem = tgMemory.get(tg.chat_id);
  const turns = mem && Date.now() - mem.at < 15 * 60000 ? mem.turns : [];
  try {
    const answer = await askWarehouse({
      cfg: aiCfg, question: text.slice(0, 1000), history: turns.slice(-6), tools: aiTools(aiCfg.allow_cost !== false),
      now: localNow(), currency: getSettings().base_currency,
    });
    tgMemory.set(tg.chat_id, { turns: [...turns, { role: 'user', text: text.slice(0, 1000) }, { role: 'assistant', text: answer }].slice(-6), at: Date.now() });
    await send(answer);
  } catch (e) {
    console.error('AI:', e.message);
    await send('⚠️ ' + (e instanceof AiError ? e.message : 'Не получилось ответить, попробуйте позже.'));
  }
}

let tgLoopStarted = false;
async function tgPollLoop() {
  if (tgLoopStarted) return;
  tgLoopStarted = true;
  let offset = null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (;;) {
    const tg = getTg(), ai = getAi();
    if (!(tg && tg.token && tg.chat_id && ai && ai.api_key && ai.telegram_qa !== false)) { offset = null; await sleep(TG_IDLE_MS); continue; }
    try {
      if (offset === null) { // старые сообщения не разбираем: начинаем с самого свежего
        const last = await tgCall(tg.token, 'getUpdates', { offset: -1, limit: 1, timeout: 0 });
        offset = last.length ? last[last.length - 1].update_id + 1 : 0;
      }
      const updates = await tgCall(tg.token, 'getUpdates', { offset, timeout: TG_LONGPOLL_S, allowed_updates: ['message'] }, (TG_LONGPOLL_S + 10) * 1000);
      for (const u of updates) { offset = u.update_id + 1; await handleTgMessage(tg, getAi() || ai, u.message); }
      if (!updates.length) await sleep(TG_POLL_GAP_MS);
    } catch (e) {
      console.error('Telegram poll:', e.message);
      await sleep(5000);
    }
  }
}

route('GET', '/api/ai', () => publicAi(getAi()), { owner: true });
route('PUT', '/api/ai', async (c) => {
  let cfg = getAi() || {};
  if (c.body.api_key !== undefined) {
    const key = String(c.body.api_key).trim();
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new HttpError(400, 'Ключ выглядит неверно. Он начинается с sk-ant-. Скопируйте его целиком.');
    try { await checkKey(key); } catch (e) { throw aiHttpError(e); }
    cfg = { ...AI_DEFAULTS, ...cfg, api_key: key };
  }
  if (!cfg.api_key) throw new HttpError(400, 'Сначала укажите ключ');
  for (const k of ['model_qa', 'model_invoice']) {
    if (c.body[k] !== undefined) {
      if (!AI_MODELS[c.body[k]]) throw new HttpError(400, 'Неизвестная модель');
      cfg[k] = c.body[k];
    }
  }
  for (const k of ['allow_cost', 'telegram_qa']) if (c.body[k] !== undefined) cfg[k] = !!c.body[k];
  if (c.body.daily_limit !== undefined) cfg.daily_limit = int(c.body.daily_limit, { min: 1, max: 1000, name: 'Лимит вопросов в день' });
  saveAi(cfg);
  return publicAi(cfg);
}, { owner: true });
route('DELETE', '/api/ai', () => { saveAi(null); return { ok: true }; }, { owner: true });
route('POST', '/api/ai/invoice', async (c) => {
  const cfg = getAi();
  if (!cfg || !cfg.api_key) throw new HttpError(400, 'ИИ не подключён: «Ещё» → «ИИ-помощник».');
  const buf = c.raw;
  if (!buf || buf.length < 100 || !(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new HttpError(400, 'Нужен файл JPEG');
  if (!aiTake('invoice', INVOICE_DAILY_LIMIT)) throw new HttpError(429, `Дневной лимит чтения накладных исчерпан (${INVOICE_DAILY_LIMIT}).`);
  try { return await readInvoice({ cfg, image: buf }); } catch (e) { throw aiHttpError(e); }
}, { owner: true, raw: true });

// --- Подсказки на главном экране (полоска со сменой текста) ---
// Из ваших данных (остатки, продажи), общие советы и рыночные идеи. Продавцу: только остатки, свои продажи и советы по продаже.
const { SELLER_TIPS, OWNER_TIPS, MARKET_IDEAS } = require('./tips');

function getCustomTips() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'tips_custom'").get();
  return row ? JSON.parse(row.value) : [];
}

function buildTips(user) {
  const owner = isOwner(user);
  const settings = getSettings(), cur = settings.base_currency;
  const products = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0 ORDER BY p.name COLLATE NOCASE`).all().map((p) => shapeProduct(p, settings));
  const touched = new Set(db.prepare('SELECT DISTINCT product_id FROM movements').all().map((r) => r.product_id));
  const list = (arr, withStock) => {
    const shown = arr.slice(0, 3).map((p) => (withStock ? `${p.name} (${p.stock} шт)` : p.name)).join(', ');
    return shown + (arr.length > 3 ? ` и ещё ${arr.length - 3}` : '');
  };
  const data = [];
  const out = products.filter((p) => p.out && touched.has(p.id));
  const low = products.filter((p) => p.low).sort((a, b) => a.stock - b.stock);
  if (out.length) data.push({ kind: 'data', text: `❗ Нет в наличии: ${list(out, false)}.${owner ? ' Нужен новый заказ.' : ' Сообщите владельцу.'}` });
  if (low.length) data.push({ kind: 'data', text: `⚠️ Заканчивается: ${list(low, true)}.${owner ? ' Пора заказывать.' : ' Сообщите владельцу.'}` });

  const sinceDay = dayStartIso(0), since7 = new Date(Date.now() - 7 * 86400000).toISOString(), since30 = new Date(Date.now() - 30 * 86400000).toISOString();
  const sales30 = db.prepare(`${MOVE_SQL} WHERE m.type = 'sale' AND m.occurred_at >= ? ORDER BY m.occurred_at DESC`).all(since30)
    .filter((m) => owner || m.user_id === user.id);
  const today = sales30.filter((m) => m.occurred_at >= sinceDay);
  if (today.length) {
    const units = today.reduce((sum, m) => sum - m.qty, 0), rev = today.reduce((sum, m) => sum - m.qty * m.unit_price, 0);
    data.push({ kind: 'data', text: `${owner ? 'Сегодня продано' : 'Сегодня вы продали'} ${units} шт на ${money0(rev)} ${cur}.` });
  }
  if (owner) {
    const profitBy = new Map();
    for (const m of sales30) profitBy.set(m.product_name, (profitBy.get(m.product_name) || 0) - m.qty * (m.unit_price - m.unit_cost));
    const best = [...profitBy.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] > 0) data.push({ kind: 'data', text: `Лучший по прибыли за 30 дней: ${best[0]} (+${money0(best[1])} ${cur}).` });
    const below = sales30.find((m) => m.occurred_at >= since7 && m.unit_price < m.unit_cost - 0.5);
    if (below) data.push({ kind: 'data', text: `⚠️ Продано ниже себестоимости за неделю: ${below.product_name} по ${money0(below.unit_price)} (себестоимость ${money0(below.unit_cost)} ${cur}). Проверьте цену.` });
    const soldRecently = new Set(sales30.map((m) => m.product_id));
    const hasOldReceipt = new Set(db.prepare("SELECT DISTINCT product_id FROM movements WHERE type = 'in' AND occurred_at < ?").all(since30).map((r) => r.product_id));
    const stale = products.filter((p) => p.stock > 0 && hasOldReceipt.has(p.id) && !soldRecently.has(p.id));
    if (stale.length) data.push({ kind: 'data', text: `Не продаются 30 дней: ${list(stale, false)}. В остатках ${money0(stale.reduce((sum, p) => sum + p.stock * p.cost, 0))} ${cur}.` });
    const noPrice = products.filter((p) => p.stock > 0 && !(p.sale_price > 0));
    if (noPrice.length) data.push({ kind: 'data', text: `У ${noPrice.length} ${noPrice.length === 1 ? 'товара' : 'товаров'} не указана цена продажи: ${list(noPrice, false)}.` });
    const lowMargin = products.filter((p) => p.stock > 0 && p.sale_price > 0 && p.cost > 0 && (p.sale_price - p.cost) / p.sale_price < 0.2);
    if (lowMargin.length) {
      const p = lowMargin[0];
      data.push({ kind: 'data', text: `Низкая маржа (меньше 20%): ${p.name} (${Math.round(((p.sale_price - p.cost) / p.sale_price) * 100)}%)${lowMargin.length > 1 ? ` и ещё ${lowMargin.length - 1}` : ''}.` });
    }
  }

  // каждый день своя порция: сдвиг на столько, сколько подсказок показывается из этого списка за день
  const day = Math.floor(Date.now() / 86400000);
  const rot = (arr, step) => { const d = (day * step) % arr.length; return [...arr.slice(d), ...arr.slice(0, d)]; };
  if (!owner) return [...data, ...rot(SELLER_TIPS, 8).slice(0, 8).map((text) => ({ kind: 'tip', text }))];
  const custom = getCustomTips().map((text) => ({ kind: 'custom', text }));
  const lanes = [rot(OWNER_TIPS, 6).map((text) => ({ kind: 'tip', text })), rot(MARKET_IDEAS, 2).map((text) => ({ kind: 'idea', text })), rot(SELLER_TIPS, 4).map((text) => ({ kind: 'tip', text }))];
  const mixed = [];
  for (let i = 0; mixed.length < 14 && lanes.some((l) => i < l.length); i++) for (const l of lanes) if (i < l.length && mixed.length < 14) mixed.push(l[i]);
  return [...data, ...custom, ...mixed];
}

route('GET', '/api/tips', (c) => buildTips(c.user));
route('GET', '/api/tips/custom', () => getCustomTips(), { owner: true });
route('PUT', '/api/tips/custom', (c) => {
  const arr = Array.isArray(c.body.tips) ? c.body.tips : [];
  if (arr.length > 20) throw new HttpError(400, 'Не больше 20 своих подсказок');
  const clean = arr.map((t) => str(t, 200, { name: 'Подсказка' })).filter(Boolean);
  db.prepare("INSERT INTO settings(key, value) VALUES('tips_custom', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(clean));
  return clean;
}, { owner: true });

// --- настройки ---
route('GET', '/api/settings', () => getSettings());
route('PUT', '/api/settings', (c) => saveSettings(c.body), { owner: true });

// --- товары ---
route('GET', '/api/products', (c) => {
  const settings = getSettings();
  const q = (c.query.get('q') || '').trim().toLowerCase();
  const cat = (c.query.get('category') || '').toLowerCase();
  const lowOnly = c.query.get('low') === '1';
  // фильтр в JS: SQLite LIKE не различает регистр у кириллицы
  return db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0 ORDER BY p.name COLLATE NOCASE`).all()
    .map((p) => shapeProduct(p, settings))
    .filter((p) => !cat || p.category.toLowerCase() === cat)
    .filter((p) => !lowOnly || p.out || p.low)
    .filter((p) => !q || (isOwner(c.user) ? [p.name, p.code, p.category, p.supplier] : [p.name, p.code, p.category]).some((f) => f.toLowerCase().includes(q)))
    .map((p) => (isOwner(c.user) ? p : redactProduct(p)));
});
route('GET', '/api/categories', () =>
  db.prepare("SELECT DISTINCT category FROM products WHERE deleted = 0 AND category <> '' ORDER BY category COLLATE NOCASE").all().map((r) => r.category));
route('GET', '/api/products/by-code/(.+)', (c) => {
  const code = decodeURIComponent(c.m[1]).trim().toLowerCase();
  const settings = getSettings();
  const p = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0`).all().find((x) => x.code.toLowerCase() === code);
  if (!p) throw new HttpError(404, 'Товар с таким кодом не найден');
  return isOwner(c.user) ? shapeProduct(p, settings) : redactProduct(shapeProduct(p, settings));
});
route('GET', '/api/products/(\\d+)', (c) => {
  const owner = isOwner(c.user);
  const p = shapeProduct(getProduct(Number(c.m[1])), getSettings());
  p.movements = (owner
    ? db.prepare(`${MOVE_SQL} WHERE m.product_id = ? ORDER BY m.occurred_at DESC, m.id DESC LIMIT 10`).all(p.id)
    : db.prepare(`${MOVE_SQL} WHERE m.product_id = ? AND m.type = 'sale' AND m.user_id = ? ORDER BY m.occurred_at DESC, m.id DESC LIMIT 10`).all(p.id, c.user.id))
    .map(shapeMovement).map((m) => (owner ? m : redactMovement(m)));
  p.has_receipt = !!db.prepare("SELECT 1 FROM movements WHERE product_id = ? AND type = 'in'").get(p.id);
  return owner ? p : redactProduct(p);
});
route('POST', '/api/products', (c) => {
  const settings = getSettings();
  const card = readCard(c.body);
  const initialQty = int(c.body.initial_qty, { min: 0, max: 10000000, name: 'Количество', def: 0 });
  const f = readBuyFields(c.body, settings, initialQty);
  if (initialQty > 0 && f.currency !== settings.base_currency && !(f.rate > 0)) throw new HttpError(400, `Укажите курс ${f.currency}`);
  return tx(() => {
    card.code = card.code || nextCode();
    assertCodeFree(card.code);
    const id = insertProduct(card, f);
    if (initialQty > 0) {
      addMovement(c.user, {
        product_id: id, type: 'in', qty: initialQty, currency: f.currency, price: f.price, rate: f.rate,
        shipping: f.shipping, customs: f.customs, other: f.other, note: 'Начальный приход',
      });
    }
    return { id };
  });
});
route('PUT', '/api/products/(\\d+)', (c) => {
  const id = Number(c.m[1]);
  getProduct(id);
  const settings = getSettings();
  const card = readCard(c.body);
  if (!card.code) throw new HttpError(400, 'Код: обязательное поле');
  assertCodeFree(card.code, id);
  const hasIn = db.prepare("SELECT 1 FROM movements WHERE product_id = ? AND type = 'in'").get(id);
  tx(() => {
    db.prepare(`UPDATE products SET code=?, name=?, description=?, category=?, supplier=?, notes=?, sale_price=?, threshold=?, updated_at=? WHERE id=?`)
      .run(card.code, card.name, card.description, card.category, card.supplier, card.notes, card.sale_price, card.threshold, nowIso(), id);
    // пока не было ни одного прихода, закупочные данные карточки — это план; их можно править
    if (!hasIn && c.body.buy_price !== undefined) {
      const f = readBuyFields(c.body, settings, int(c.body.initial_qty, { min: 0, max: 10000000, name: 'Количество', def: 0 }));
      db.prepare(`UPDATE products SET cost=?, buy_currency=?, buy_price=?, buy_rate=?, buy_shipping=?, buy_customs=?, buy_other=?, buy_qty=? WHERE id=?`)
        .run(unitCost({ price: f.price, rate: f.rate, qty: f.qty, shipping: f.shipping, customs: f.customs, other: f.other }),
          f.currency, f.price, f.rate, f.shipping, f.customs, f.other, f.qty, id);
    }
  });
  return { id };
});
route('DELETE', '/api/products/(\\d+)', (c) => {
  const id = Number(c.m[1]);
  const p = getProduct(id);
  // мягкое удаление: история продаж остаётся в отчётах
  db.prepare('UPDATE products SET deleted = 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
  if (p.photo) fs.rm(path.join(PHOTO_DIR, p.photo), () => {});
  return { ok: true };
}, { owner: true });

route('POST', '/api/products/(\\d+)/photo', (c) => {
  const id = Number(c.m[1]);
  const p = getProduct(id);
  const buf = c.raw;
  if (!buf || buf.length < 100 || !(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new HttpError(400, 'Нужен файл JPEG');
  const file = `${id}-${Date.now()}.jpg`;
  fs.writeFileSync(path.join(PHOTO_DIR, file), buf);
  db.prepare('UPDATE products SET photo = ?, updated_at = ? WHERE id = ?').run(file, nowIso(), id);
  if (p.photo) fs.rm(path.join(PHOTO_DIR, p.photo), () => {});
  return { photo_url: `/photos/${file}` };
}, { raw: true });
route('DELETE', '/api/products/(\\d+)/photo', (c) => {
  const id = Number(c.m[1]);
  const p = getProduct(id);
  db.prepare('UPDATE products SET photo = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
  if (p.photo) fs.rm(path.join(PHOTO_DIR, p.photo), () => {});
  return { ok: true };
});

// --- импорт накладной ---
// Расходы на всю партию распределяются по строкам пропорционально их закупочной стоимости.
function planImport(b, settings) {
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) throw new HttpError(400, 'В таблице нет строк');
  if (items.length > 200) throw new HttpError(400, 'Слишком много строк (максимум 200)');
  const currency = str(b.currency, 10, { name: 'Валюта' }).toUpperCase() || 'CNY';
  if (currency !== settings.base_currency && !settings.currencies.some((c) => c.code === currency)) {
    throw new HttpError(400, `Валюта ${currency} не добавлена в настройках`);
  }
  const rate = currency === settings.base_currency ? 1 : num(b.rate, { min: 0.000001, max: 1e9, name: 'Курс' });
  const expenses = num(b.expenses, { name: 'Расходы на партию', def: 0 });
  const occurred = parseOccurred(b.occurred_at);
  const invoice = str(b.invoice, 60, { name: 'Номер накладной' });
  const supplier = str(b.supplier, 120, { name: 'Поставщик' });
  const lines = items.map((it, i) => {
    const n = i + 1;
    const code = str(it.code, 64, { name: `Строка ${n}: код` });
    if (/\s/.test(code)) throw new HttpError(400, `Строка ${n}: код без пробелов`);
    return {
      n, code,
      name: str(it.name, 200, { req: true, name: `Строка ${n}: название` }),
      description: str(it.description, 2000, { name: `Строка ${n}: описание` }),
      category: str(it.category, 60, { name: `Строка ${n}: категория` }),
      supplier: str(it.supplier, 120, { name: `Строка ${n}: поставщик` }) || supplier,
      sale_price: num(it.sale_price, { name: `Строка ${n}: цена продажи`, def: 0 }),
      qty: int(it.qty, { min: 1, max: 10000000, name: `Строка ${n}: количество` }),
      price: num(it.price, { name: `Строка ${n}: цена`, def: 0 }),
    };
  });
  const totalValue = lines.reduce((sum, l) => sum + l.price * rate * l.qty, 0);
  const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);
  let left = round2(expenses);
  lines.forEach((l, i) => {
    const w = totalValue > 0 ? (l.price * rate * l.qty) / totalValue : l.qty / totalQty;
    l.share = i === lines.length - 1 ? left : Math.min(round2(expenses * w), left);
    left = round2(left - l.share);
    l.unit_cost = unitCost({ price: l.price, rate, qty: l.qty, shipping: l.share, customs: 0, other: 0 });
    l.total_cost = round2(l.price * rate * l.qty + l.share);
    const ex = l.code && db.prepare('SELECT id FROM products WHERE code = ? AND deleted = 0').get(l.code);
    l.existing_id = ex ? ex.id : null;
  });
  return {
    currency, rate, expenses: round2(expenses), occurred, invoice,
    note: invoice ? `Накладная ${invoice}` : 'Импорт накладной',
    lines, total_cost: round2(lines.reduce((sum, l) => sum + l.total_cost, 0)),
  };
}
route('POST', '/api/import', (c) => {
  const settings = getSettings();
  const plan = planImport(c.body, settings);
  const preview = () => ({
    currency: plan.currency, rate: plan.rate, expenses: plan.expenses, total_cost: plan.total_cost, note: plan.note,
    lines: plan.lines.map((l) => ({ n: l.n, name: l.name, code: l.code, qty: l.qty, price: l.price, share: l.share,
      unit_cost: l.unit_cost, total_cost: l.total_cost, existing: !!l.existing_id })),
  });
  if (c.body.dry_run) return preview();
  return tx(() => {
    if (plan.invoice && !c.body.force && db.prepare("SELECT 1 FROM movements WHERE type = 'in' AND note = ?").get(plan.note)) {
      throw new HttpError(409, `Накладная ${plan.invoice} уже импортирована. Повторный импорт удвоит остатки.`);
    }
    const created = [];
    for (const l of plan.lines) {
      let id = l.existing_id;
      if (!id) {
        const card = { code: l.code || nextCode(), name: l.name, description: l.description, category: l.category,
          supplier: l.supplier, notes: '', sale_price: l.sale_price, threshold: null };
        assertCodeFree(card.code);
        id = insertProduct(card, { currency: plan.currency, price: l.price, rate: plan.rate, shipping: l.share, customs: 0, other: 0, qty: l.qty });
      }
      addMovement(c.user, { product_id: id, type: 'in', qty: l.qty, currency: plan.currency, price: l.price, rate: plan.rate,
        shipping: l.share, customs: 0, other: 0, note: plan.note, occurred_at: c.body.occurred_at || undefined });
      created.push(id);
    }
    return { ...preview(), products: created.length };
  });
}, { owner: true });

// --- движения ---
route('POST', '/api/movements', (c) => {
  if (!isOwner(c.user) && c.body.type !== 'sale') throw new HttpError(403, 'Продавцу доступна только продажа');
  const id = addMovement(c.user, c.body);
  if (c.body.type === 'sale') setImmediate(() => notifySale(id)); // уведомление уходит отдельно и не задерживает ответ
  return { id };
});
route('GET', '/api/movements', (c) => {
  const where = []; const args = [];
  const pid = Number(c.query.get('product_id'));
  if (pid) { where.push('m.product_id = ?'); args.push(pid); }
  const type = c.query.get('type');
  if (['in', 'sale', 'writeoff', 'adjust'].includes(type)) { where.push('m.type = ?'); args.push(type); }
  if (!isOwner(c.user)) { where.push("m.type = 'sale'", 'm.user_id = ?'); args.push(c.user.id); } // продавец видит только свои продажи
  const limit = Math.min(Math.max(Number(c.query.get('limit')) || 50, 1), 200);
  const offset = Math.max(Number(c.query.get('offset')) || 0, 0);
  const sql = `${MOVE_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`;
  const rows = db.prepare(sql).all(...args, limit + 1, offset).map(shapeMovement).map((m) => (isOwner(c.user) ? m : redactMovement(m)));
  return { items: rows.slice(0, limit), more: rows.length > limit };
});
route('DELETE', '/api/movements/(\\d+)', (c) => {
  const id = Number(c.m[1]);
  const m = db.prepare('SELECT * FROM movements WHERE id = ?').get(id);
  if (!m) throw new HttpError(404, 'Операция не найдена');
  tx(() => {
    db.prepare('DELETE FROM movements WHERE id = ?').run(id);
    replay(m.product_id); // проверит, что остаток нигде не станет отрицательным
  });
  return { ok: true };
}, { owner: true });

// --- отчёты и выгрузка ---
route('GET', '/api/reports', (c) => {
  let from = null;
  const f = c.query.get('from'); // «с даты» (например, начало сегодняшнего дня)
  if (f && !Number.isNaN(new Date(f).getTime())) from = new Date(f).toISOString();
  else {
    const days = Number(c.query.get('days'));
    if (days > 0) from = new Date(Date.now() - days * 86400000).toISOString();
  }
  return report(from, c.user);
});
route('GET', '/api/export/products.csv', (c) => {
  const settings = getSettings();
  const rows = db.prepare(`${PRODUCT_SQL} WHERE p.deleted = 0 ORDER BY p.name COLLATE NOCASE`).all().map((p) => shapeProduct(p, settings))
    .map((p) => [p.code, p.name, p.category, p.supplier, p.stock, p.cost, p.sale_price, round2(Math.max(p.stock, 0) * p.cost), p.description, p.notes]);
  sendDownload(c.res, 'tovary.csv', 'text/csv; charset=utf-8',
    toCsv(['Код', 'Название', 'Категория', 'Поставщик', 'Остаток', 'Себестоимость', 'Цена продажи', 'Стоимость остатка', 'Описание', 'Заметки'], rows));
  return undefined;
});
route('GET', '/api/export/movements.csv', (c) => {
  const labels = { in: 'Приход', sale: 'Продажа', writeoff: 'Списание', adjust: 'Корректировка' };
  const rows = db.prepare(`${MOVE_SQL} ORDER BY m.occurred_at, m.id`).all()
    .map((m) => [m.occurred_at, labels[m.type], m.product_code, m.product_name, m.qty, m.unit_price, m.unit_cost, m.user_name, m.note]);
  sendDownload(c.res, 'dvizhenie.csv', 'text/csv; charset=utf-8',
    toCsv(['Дата (UTC)', 'Тип', 'Код', 'Товар', 'Количество', 'Цена продажи', 'Себестоимость', 'Кто', 'Заметка'], rows));
  return undefined;
});

// Продавцу (роль staff) эти действия закрыты на сервере, а не только скрыты на экране
for (const [method, pattern] of [
  ['POST', '/api/products'], ['PUT', '/api/products/(\\d+)'], ['POST', '/api/products/(\\d+)/photo'], ['DELETE', '/api/products/(\\d+)/photo'],
  ['GET', '/api/export/products.csv'], ['GET', '/api/export/movements.csv'],
]) {
  const src = new RegExp('^' + pattern + '$').source;
  const r = routes.find((x) => x.method === method && x.re.source === src);
  if (!r) throw new Error('route not found: ' + method + ' ' + pattern);
  r.owner = true;
}

async function handleApi(req, res, url) {
  const route_ = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
  if (!route_) {
    if (routes.some((r) => r.re.test(url.pathname))) throw new HttpError(405, 'Метод не поддерживается');
    throw new HttpError(404, 'Не найдено');
  }
  // защита от CSRF: все изменяющие запросы должны нести свой заголовок
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'stock') throw new HttpError(403, 'Запрещено');
  const user = currentUser(req);
  if (route_.auth && !user) throw new HttpError(401, 'Нужно войти');
  if (route_.owner && user.role !== 'owner') throw new HttpError(403, 'Только для владельца');
  const ctx = { req, res, user, m: url.pathname.match(route_.re), query: url.searchParams, body: {}, raw: null };
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    if (route_.raw) ctx.raw = await readBody(req, MAX_PHOTO);
    else {
      const buf = await readBody(req, MAX_JSON);
      try { ctx.body = buf.length ? JSON.parse(buf.toString('utf8')) : {}; }
      catch { throw new HttpError(400, 'Неверный JSON'); }
      if (ctx.body === null || typeof ctx.body !== 'object') ctx.body = {};
    }
  }
  const result = await route_.handler(ctx);
  if (!res.writableEnded) sendJson(res, 200, result);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};
// Статика: читается в память один раз, сжимается gzip, отдаётся с ETag (повторно файл не пересылается).
const zlib = require('node:zlib');
const staticCache = new Map(); // файл → { mtime, size, raw, gz, etag }
function loadStatic(file) {
  const st = fs.statSync(file);
  const hit = staticCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  const raw = fs.readFileSync(file);
  const ext = path.extname(file);
  const gz = ['.html', '.js', '.css', '.svg', '.webmanifest', '.txt'].includes(ext) ? zlib.gzipSync(raw, { level: 9 }) : null;
  const etag = '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 20) + '"';
  const item = { mtime: st.mtimeMs, size: st.size, raw, gz, etag };
  staticCache.set(file, item);
  return item;
}
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Метод не поддерживается');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Не найдено');
  const f = loadStatic(file);
  const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'ETag': f.etag, 'Vary': 'Accept-Encoding' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); res.end(); return; }
  const useGz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const body = useGz ? f.gz : f.raw;
  if (useGz) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}
function servePhoto(req, res, url) {
  if (!currentUser(req)) throw new HttpError(401, 'Нужно войти');
  const name = path.basename(decodeURIComponent(url.pathname));
  if (!/^[0-9]+-[0-9]+\.jpg$/.test(name)) throw new HttpError(404, 'Не найдено');
  const file = path.join(PHOTO_DIR, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Не найдено');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (url.pathname.startsWith('/photos/')) servePhoto(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) { res.end(); return; }
    if (req.url.startsWith('/api/')) sendJson(res, status, { error: status === 500 ? 'Ошибка сервера' : e.message });
    else { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(status === 404 ? 'Не найдено' : e.message); }
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Склад запущен: http://localhost:${PORT}  (данные: ${DATA_DIR})`);
    tgPollLoop(); // отвечает на вопросы владельца в Telegram, если подключены Telegram и ИИ
  });
}
module.exports = { server };
