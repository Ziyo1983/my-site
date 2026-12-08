'use strict';
// Parol xeshi (scrypt), sessiyalar, kirish urinishlarini cheklash.
const crypto = require('node:crypto');

const SESSION_DAYS = 14;
const SCRYPT = { N: 16384, r: 8, p: 1 };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(pw, stored) {
  try {
    const [alg, N, r, p, saltB, hashB] = stored.split('$');
    if (alg !== 'scrypt') return false;
    const expected = Buffer.from(hashB, 'base64');
    const got = crypto.scryptSync(pw, Buffer.from(saltB, 'base64'), expected.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(got, expected);
  } catch { return false; }
}

// Foydalanuvchi topilmasa ham xuddi shu vaqt sarflansin (login mavjudligini bilib bo'lmasin).
const DUMMY_HASH = hashPassword('dummy-password-for-timing');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(db, userId, days = SESSION_DAYS) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)')
    .run(sha256(token), userId, now, now + days * 864e5);
  return token;
}

function findSessionUser(db, token) {
  if (!token) return null;
  const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                          WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha256(token), Date.now());
  return row || null;
}
const destroySession = (db, token) => db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token));
const destroyUserSessions = (db, userId) => db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);

// Brute-force himoyasi: 5 ta xato urinishdan keyin 15 daqiqa blok (login + IP bo'yicha).
function createLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const map = new Map();
  const get = (k) => {
    const e = map.get(k);
    if (e && e.until && e.until <= Date.now()) { map.delete(k); return null; }
    return e || null;
  };
  return {
    blocked(key) { const e = get(key); return e && e.count >= max ? Math.ceil((e.until - Date.now()) / 1000) : 0; },
    fail(key) {
      const e = get(key) || { count: 0, until: Date.now() + windowMs };
      e.count++; if (e.count >= max) e.until = Date.now() + windowMs;
      map.set(key, e);
      if (map.size > 5000) for (const [k, v] of map) if (v.until <= Date.now()) map.delete(k);
    },
    reset(key) { map.delete(key); },
  };
}

function validatePassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 200;
}

module.exports = { sha256, hashPassword, verifyPassword, DUMMY_HASH, createSession, findSessionUser, destroySession, destroyUserSessions, createLimiter, validatePassword, SESSION_DAYS };
