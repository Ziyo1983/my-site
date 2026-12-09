'use strict';
// Ratsiya: qisqa ovozli xabarlar. DISKKA VA BAZAGA YOZILMAYDI — faqat server xotirasida MAX_AGE daqiqa turadi
// (tinglab ulgurish uchun), keyin o'chadi. Server qayta ishga tushsa — hammasi yo'qoladi. Bu ataylab.
const crypto = require('node:crypto');

const MAX_AGE = 10 * 60 * 1000;     // xabar umri
const MAX_ITEMS = 60;               // umumiy xabarlar soni
const MAX_BYTES = 24 * 1024 * 1024; // umumiy hajm (xotira)
const MAX_ONE = 1_500_000;          // bitta xabar (taxminan 60 soniya, eng og'ir format bilan)
const MAX_DUR = 61_000;             // ms
const MIN_DUR = 300;                // ms (tasodifiy bosish)
const RATE_N = 20; const RATE_MS = 60_000; // bir foydalanuvchi: daqiqada 20 tagacha

const states = new WeakMap();
const stateOf = (db) => { let s = states.get(db); if (!s) { s = { items: [], bytes: 0, sent: new Map() }; states.set(db, s); } return s; };

// Formatni mijoz aytgan sarlavhaga emas, fayl boshidagi belgiga qarab aniqlaymiz (boshqa narsa yuklab bo'lmasin)
function sniff(b) {
  if (b.length < 16) return null;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'audio/mp4';
  if (b.toString('latin1', 0, 4) === 'OggS') return 'audio/ogg';
  if (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'audio/wav';
  return null;
}

function prune(s, now = Date.now()) {
  while (s.items.length && (now - s.items[0].at > MAX_AGE || s.items.length > MAX_ITEMS || s.bytes > MAX_BYTES)) s.bytes -= s.items.shift().buf.length;
}

const allowed = (s, userId, now) => {
  const arr = (s.sent.get(userId) || []).filter((t) => now - t < RATE_MS);
  s.sent.set(userId, arr);
  if (arr.length >= RATE_N) return false;
  arr.push(now); return true;
};

// -> { ok, item } | { error: 'bad_audio' | 'busy' }
function add(db, user, buf, durMs) {
  const s = stateOf(db); const now = Date.now(); prune(s, now);
  const dur = Number(durMs);
  if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.length > MAX_ONE || !Number.isFinite(dur) || dur < MIN_DUR || dur > MAX_DUR) return { error: 'bad_audio' };
  const mime = sniff(buf); if (!mime) return { error: 'bad_audio' };
  if (!allowed(s, user.id, now)) return { error: 'busy' };
  const item = { id: crypto.randomBytes(8).toString('hex'), from_id: user.id, from_name: user.full_name, mime, buf, dur: Math.round(dur), at: now, heard: new Set([user.id]) };
  s.items.push(item); s.bytes += buf.length; prune(s, now);
  return { item };
}

const dto = (it, userId) => ({ id: it.id, from_id: it.from_id, from_name: it.from_name, dur: it.dur, at: it.at, mine: it.from_id === userId, heard: it.heard.has(userId) });
function list(db, userId) {
  const s = stateOf(db); prune(s);
  return s.items.map((it) => dto(it, userId));
}
const unheard = (db, userId) => { const s = stateOf(db); prune(s); return s.items.filter((it) => !it.heard.has(userId)).length; };
function take(db, id, userId) { // audio baytlari; ochgan odam "eshitdi" deb belgilanadi
  const s = stateOf(db); prune(s);
  const it = s.items.find((x) => x.id === id); if (!it) return null;
  it.heard.add(userId); return it;
}
const clear = (db) => { states.delete(db); };

module.exports = { add, list, unheard, take, clear, sniff, MAX_AGE, MAX_ONE, MAX_DUR };
