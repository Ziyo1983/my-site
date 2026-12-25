'use strict';
// Bazaning "tashqi" nusxasi: serverdan tashqariga (Telegram / yuklab olish) chiqariladigan fayl.
// - VACUUM INTO bilan ishlayotgan bazaga xalaqit bermaydi.
// - Sirlar nusxaga TUSHMAYDI: sessiyalar, qurilmalar, taklif havolalari, push obunalari, Telegram navbati,
//   bot tokeni va VAPID kalitlari. Tiklangandan keyin ustalar qayta kiradi, token qayta kiritiladi.
// - Natija gzip: odatda bir necha yuz KB.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const WIPE_TABLES = ['sessions', 'devices', 'invites', 'push_subs', 'telegram_outbox'];
const WIPE_SETTINGS = ['tg_token', 'vapid_private', 'vapid_public', 'tg_daily_last', 'tg_backup_last', 'tg_low_notified'];
const limits = { max: 45 * 1024 * 1024 }; // Telegram bot hujjat chegarasi 50 MB (testda o'zgartiriladi)

// photos=false: mashina suratlarisiz (Telegram uchun, to'liq nusxa juda katta bo'lsa). Qo'lda yuklab olish — doim to'liq.
function makeSnapshot(db, now = new Date(), { photos = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tint-snap-'));
  const tmp = path.join(dir, 'copy.db');
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const c = new DatabaseSync(tmp);
    try {
      for (const t of WIPE_TABLES) c.exec(`DELETE FROM ${t}`);
      if (!photos) c.exec('DELETE FROM job_photos');
      const del = c.prepare('DELETE FROM settings WHERE key = ?');
      for (const k of WIPE_SETTINGS) del.run(k);
      c.exec('VACUUM');
    } finally { c.close(); }
    const body = zlib.gzipSync(fs.readFileSync(tmp), { level: 9 });
    const stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 19);
    return { filename: `reboot-tint-${stamp}.db.gz`, body, size: body.length, tooBig: body.length > limits.max, photos };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { makeSnapshot, limits, WIPE_TABLES, WIPE_SETTINGS };
