'use strict';
// Bazaning nusxasi: node backup.js  ->  data/backups/app-YYYY-MM-DD-HHMMSS.db
// Ishlayotgan serverga xalaqit bermaydi (SQLite VACUUM INTO).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const src = path.join(dataDir, 'app.db');
if (!fs.existsSync(src)) { console.error('Baza topilmadi:', src); process.exit(1); }
const dir = path.join(dataDir, 'backups'); fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const out = path.join(dir, `app-${stamp}.db`);
const db = new DatabaseSync(src); db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); db.close();
console.log('Nusxa tayyor:', out);
// Eski nusxalarni tozalash (KEEP_DAYS, standart 30 kun)
const keep = Number(process.env.KEEP_DAYS || 30);
for (const f of fs.readdirSync(dir)) {
  const p = path.join(dir, f);
  if (/^app-.*\.db$/.test(f) && f !== path.basename(out) && Date.now() - fs.statSync(p).mtimeMs > keep * 864e5) { fs.unlinkSync(p); console.log('Eskisi o\'chirildi:', f); }
}
