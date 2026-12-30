'use strict';
// SQLite bazasi: sxema, migratsiyalar, o'zgartirib bo'lmaydigan jadvallar.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_V1 = `
CREATE TABLE users (
  id          INTEGER PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name   TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('owner','master')),
  pass_hash   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  master_bp   INTEGER CHECK (master_bp IS NULL OR master_bp BETWEEN 0 AND 10000), -- shaxsiy foiz (NULL = umumiy)
  lang        TEXT NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru','uz','en')),
  created_at  TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE films (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT '',
  width_mm        INTEGER NOT NULL CHECK (width_mm > 0),
  roll_length_mm  INTEGER NOT NULL CHECK (roll_length_mm > 0),
  roll_price      INTEGER NOT NULL CHECK (roll_price >= 0),
  cost_per_m      REAL NOT NULL CHECK (cost_per_m >= 0),   -- joriy 1 metr tannarxi
  stock_mm        INTEGER NOT NULL DEFAULT 0 CHECK (stock_mm >= 0), -- manfiy qoldiq mumkin emas
  low_stock_mm    INTEGER NOT NULL DEFAULT 10000 CHECK (low_stock_mm >= 0),
  active          INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at      TEXT NOT NULL
);

CREATE TABLE film_movements (
  id          INTEGER PRIMARY KEY,
  film_id     INTEGER NOT NULL REFERENCES films(id),
  kind        TEXT NOT NULL CHECK (kind IN ('initial','purchase','adjust')),
  delta_mm    INTEGER NOT NULL,
  rolls       INTEGER,
  total_cost  INTEGER NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL
);

CREATE TABLE tint_types (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active  INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort    INTEGER NOT NULL DEFAULT 0
);

-- Ish. Yozuv o'zgarmas: tuzatish faqat teskari yozuv (storno) bilan.
-- Narx va foiz yozuvning o'ziga "muzlatiladi" — keyin narx o'zgarsa, eski ishlar qayta hisoblanmaydi.
CREATE TABLE jobs (
  id               INTEGER PRIMARY KEY,
  kind             TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work','reversal')),
  reversal_of      INTEGER UNIQUE REFERENCES jobs(id),
  master_id        INTEGER NOT NULL REFERENCES users(id),
  film_id          INTEGER NOT NULL REFERENCES films(id),
  tint_type_id     INTEGER REFERENCES tint_types(id),
  tint_name        TEXT NOT NULL,
  car              TEXT NOT NULL,
  plate            TEXT NOT NULL DEFAULT '',
  film_mm          INTEGER NOT NULL,
  revenue          INTEGER NOT NULL,
  other_expenses   INTEGER NOT NULL DEFAULT 0,
  film_cost_per_m  REAL NOT NULL,
  film_cost        INTEGER NOT NULL,
  net_profit       INTEGER NOT NULL,
  master_bp        INTEGER NOT NULL,
  master_share     INTEGER NOT NULL,
  owner_share      INTEGER NOT NULL,
  note             TEXT NOT NULL DEFAULT '',
  work_date        TEXT NOT NULL,
  created_by       INTEGER NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL,
  CHECK (net_profit = revenue - film_cost - other_expenses),
  CHECK (master_share + owner_share = net_profit),
  CHECK ((kind = 'work' AND reversal_of IS NULL AND film_mm > 0 AND revenue >= 0 AND other_expenses >= 0 AND master_share >= 0)
      OR (kind = 'reversal' AND reversal_of IS NOT NULL AND film_mm < 0 AND revenue <= 0 AND other_expenses <= 0 AND master_share <= 0))
);
CREATE INDEX jobs_date ON jobs(work_date);
CREATE INDEX jobs_master_date ON jobs(master_id, work_date);

CREATE TABLE audit_log (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  user_id    INTEGER,
  username   TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL DEFAULT '',
  entity_id  INTEGER,
  details    TEXT NOT NULL DEFAULT '{}',
  ip         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_ts ON audit_log(id DESC);

-- O'zgartirib/o'chirib bo'lmaydigan jadvallar (baza darajasida, kod xatosidan ham himoya)
CREATE TRIGGER jobs_no_update BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER jobs_no_delete BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER mov_no_update BEFORE UPDATE ON film_movements BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER mov_no_delete BEFORE DELETE ON film_movements BEGIN SELECT RAISE(ABORT, 'immutable'); END;
`;

const DEFAULT_SETTINGS = {
  master_bp: '4000',        // 40% ustaga, 60% egasiga
  low_stock_mm: '10000',    // yangi plyonka uchun standart ogohlantirish chegarasi (10 m)
  timezone: 'Asia/Tashkent',
};
const DEFAULT_TINT_TYPES = ['Old oyna', 'Orqa oyna', 'Old yon oynalar', 'Orqa yon oynalar', 'To\'liq tonirovka', 'Tom (panorama)', 'Atermal'];

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
  migrate(db);
  return db;
}

// v2: ish oynalari (JSON: [{key, w_cm, h_cm, vlt}]). ALTER trigger'larga to'sqinlik qilmaydi.
const SCHEMA_V2 = `ALTER TABLE jobs ADD COLUMN windows TEXT NOT NULL DEFAULT '[]';`;

// v3: Telegram yuborish navbati (outbox)
const SCHEMA_V3 = `
CREATE TABLE telegram_outbox (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, sent_at TEXT
);
CREATE INDEX tg_pending ON telegram_outbox(status, next_try);`;

// v4: dollar kursi va plyonka narxining asl (dollardagi) qiymati. Hisob-kitob so'mda qoladi (tannarx snapshot).
const SCHEMA_V4 = `
ALTER TABLE films ADD COLUMN roll_price_usd_cents INTEGER;
ALTER TABLE film_movements ADD COLUMN usd_cents INTEGER;
ALTER TABLE film_movements ADD COLUMN rate REAL;
INSERT OR IGNORE INTO settings(key,value) VALUES ('usd_rate','12100'), ('usd_rate_at',''), ('usd_rate_src','default');`;

// v5: plyonka hisobi birligi (m yoki kv.m) — faqat yozuv; raqamlar o'zgarmaydi
const SCHEMA_V5 = `INSERT OR IGNORE INTO settings(key,value) VALUES ('film_unit','m');`;

// v6: ishdagi QO'SHIMCHA plyonkalar (asosiy plyonka jobs.film_id da). jobs.film_mm va jobs.film_cost — hamma plyonkalar bo'yicha JAMI,
// shuning uchun foyda va usta ulushi doim jami tannarxdan hisoblanadi. Jadval ham o'zgarmas (jobs kabi).
const SCHEMA_V6 = `
CREATE TABLE job_extra_films (
  id          INTEGER PRIMARY KEY,
  job_id      INTEGER NOT NULL REFERENCES jobs(id),
  film_id     INTEGER NOT NULL REFERENCES films(id),
  film_mm     INTEGER NOT NULL,
  cost_per_m  REAL NOT NULL,
  cost        INTEGER NOT NULL
);
CREATE INDEX job_extra_films_job ON job_extra_films(job_id);
CREATE INDEX job_extra_films_film ON job_extra_films(film_id);
CREATE TRIGGER jobextras_no_update BEFORE UPDATE ON job_extra_films BEGIN SELECT RAISE(ABORT, 'immutable'); END;
CREATE TRIGGER jobextras_no_delete BEFORE DELETE ON job_extra_films BEGIN SELECT RAISE(ABORT, 'immutable'); END;`;

// v7: ustani "o'chirish" — tarixi bor ustani bazadan olib tashlab bo'lmaydi, shuning uchun ro'yxatdan yashiriladi
const SCHEMA_V7 = `ALTER TABLE users ADD COLUMN deleted_at TEXT;`;

// v8: parolsiz kirish — ustaga havola (taklif), uning telefoni egasi tasdiqlagach kiradi
const SCHEMA_V8 = `
CREATE TABLE invites (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    TEXT
);
CREATE TABLE devices (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  poll_hash    TEXT NOT NULL UNIQUE,
  label        TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  session_hash TEXT,
  claimed      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  decided_at   TEXT,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX devices_user ON devices(user_id);`;

// v10: mijoz yozuvlari (qabul) va push obunalari
const SCHEMA_V10 = `
CREATE TABLE appointments (
  id            INTEGER PRIMARY KEY,
  master_id     INTEGER NOT NULL REFERENCES users(id),
  starts_at     TEXT NOT NULL,            -- 'YYYY-MM-DDTHH:MM' (ustaxona vaqti)
  car           TEXT NOT NULL,
  plate         TEXT NOT NULL DEFAULT '',
  service       TEXT NOT NULL,
  price         INTEGER NOT NULL DEFAULT 0,
  price_usd_cents INTEGER,                -- $ da kiritilgan bo'lsa
  note          TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done','cancelled')),
  job_id        INTEGER REFERENCES jobs(id),
  seen_at       TEXT,                     -- usta ko'rgan vaqt (belgi uchun)
  created_by    INTEGER NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL
);
CREATE INDEX appointments_start ON appointments(starts_at);
CREATE INDEX appointments_master ON appointments(master_id);
CREATE TABLE push_subs (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  session_hash TEXT NOT NULL,              -- obuna qaysi sessiyaga tegishli (sessiya yopilsa — push to'xtaydi)
  created_at   TEXT NOT NULL
);
CREATE INDEX push_subs_user ON push_subs(user_id);`;

// v9: users.role ga 'partner' qo'shiladi. SQLite CHECK'ni o'zgartirib bo'lmaydi — jadval qayta quriladi (rasmiy tartib: foreign_keys o'chiq).
function migrateV9(db) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    try {
      db.exec(`
CREATE TABLE users_new (
  id          INTEGER PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name   TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('owner','master','partner')),
  pass_hash   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  master_bp   INTEGER CHECK (master_bp IS NULL OR master_bp BETWEEN 0 AND 10000),
  lang        TEXT NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru','uz','en')),
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
INSERT INTO users_new(id,username,full_name,role,pass_hash,active,master_bp,lang,created_at,deleted_at)
  SELECT id,username,full_name,role,pass_hash,active,master_bp,lang,created_at,deleted_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;`);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('foreign_key_check failed');
      db.exec('PRAGMA user_version = 9');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

// v11: usta "mijoz keldi" tugmasini bosgan vaqt (egasiga xabar uchun)
const SCHEMA_V11 = `
ALTER TABLE appointments ADD COLUMN arrived_at TEXT;
ALTER TABLE appointments ADD COLUMN arrived_seen_at TEXT;`;

// v12: "hamma ustalarga" yozuv — master_id NULL bo'lishi mumkin (NOT NULL olib tashlanadi: jadval qayta quriladi).
// appointment_seen: umumiy yozuvni qaysi usta ko'rgani (belgi uchun).
function migrateV12(db) {
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    try {
      db.exec(`
CREATE TABLE appointments_new (
  id            INTEGER PRIMARY KEY,
  master_id     INTEGER REFERENCES users(id),   -- NULL = hamma ustalar uchun (birinchi bosgan oladi)
  starts_at     TEXT NOT NULL,
  car           TEXT NOT NULL,
  plate         TEXT NOT NULL DEFAULT '',
  service       TEXT NOT NULL,
  price         INTEGER NOT NULL DEFAULT 0,
  price_usd_cents INTEGER,
  note          TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done','cancelled')),
  job_id        INTEGER REFERENCES jobs(id),
  seen_at       TEXT,
  created_by    INTEGER NOT NULL REFERENCES users(id),
  created_at    TEXT NOT NULL,
  arrived_at    TEXT,
  arrived_seen_at TEXT
);
INSERT INTO appointments_new(id,master_id,starts_at,car,plate,service,price,price_usd_cents,note,status,job_id,seen_at,created_by,created_at,arrived_at,arrived_seen_at)
  SELECT id,master_id,starts_at,car,plate,service,price,price_usd_cents,note,status,job_id,seen_at,created_by,created_at,arrived_at,arrived_seen_at FROM appointments;
DROP TABLE appointments;
ALTER TABLE appointments_new RENAME TO appointments;
CREATE INDEX appointments_start ON appointments(starts_at);
CREATE INDEX appointments_master ON appointments(master_id);
CREATE TABLE appointment_seen (
  appointment_id INTEGER NOT NULL REFERENCES appointments(id),
  user_id        INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (appointment_id, user_id)
);`);
      if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('foreign_key_check failed');
      db.exec('PRAGMA user_version = 12'); db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

// v13: mashinaning old tomondan surati (mijozlar bazasi). Ish bilan bog'lanadi; jobs jadvaliga tegilmaydi.
const SCHEMA_V13 = `
CREATE TABLE job_photos (
  id         INTEGER PRIMARY KEY,
  job_id     INTEGER REFERENCES jobs(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  mime       TEXT NOT NULL DEFAULT 'image/jpeg',
  size       INTEGER NOT NULL,
  data       BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX job_photos_job ON job_photos(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX job_photos_user ON job_photos(user_id);`;

// v14: mijozlar (telefon bo'yicha), ishlar va yozuvlarga telefon. Mijoz jadvali o'zgartiriladi, jobs'ga faqat client_id ustuni qo'shiladi.
const SCHEMA_V14 = `
CREATE TABLE clients (
  id          INTEGER PRIMARY KEY,
  phone       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  reminded_at TEXT,
  created_at  TEXT NOT NULL
);
ALTER TABLE jobs ADD COLUMN client_id INTEGER REFERENCES clients(id);
CREATE INDEX jobs_client ON jobs(client_id);
ALTER TABLE appointments ADD COLUMN phone TEXT NOT NULL DEFAULT '';`;

// v15: mijozga Telegram nomi. Ishlar o'zgarmas bo'lib qoladi, faqat bo'sh client_id'ni BIR MARTA to'ldirish mumkin
// (telefon keyin qo'shilganda). Boshqa barcha ustunlar uchun trigger avvalgidek to'sadi.
// v16: mashinalar katalogi — model nomi va oyna o'lchamlari (sm), JSON: {kalit: {w_cm, h_cm}}. O'zgartirish mumkin (ishlar emas, ma'lumotnoma).
const SCHEMA_V16 = `
CREATE TABLE car_models (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  sizes TEXT NOT NULL DEFAULT '{}',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`;

// v17: har bir foydalanuvchining Instagram nomi (yuqoridagi tugma o'z sahifasini ochadi)
const SCHEMA_V17 = "ALTER TABLE users ADD COLUMN instagram TEXT NOT NULL DEFAULT '';";

// v18: to'lov usuli (naqd/karta/o'tkazma) ishda, ustalarga to'lovlar jadvali. Yangi ustun ham o'zgarmaslik triggeriga qo'shiladi.
function migrateV18(db) {
  db.exec('BEGIN');
  try {
    db.exec("ALTER TABLE jobs ADD COLUMN pay_method TEXT NOT NULL DEFAULT 'cash'");
    const cols = db.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name).filter((n) => n !== 'client_id');
    db.exec('DROP TRIGGER jobs_no_update');
    db.exec(`CREATE TRIGGER jobs_no_update BEFORE UPDATE OF ${cols.map((n) => `"${n}"`).join(',')} ON jobs BEGIN SELECT RAISE(ABORT, 'immutable'); END;`);
    db.exec(`CREATE TABLE payouts (
      id INTEGER PRIMARY KEY,
      master_id INTEGER NOT NULL REFERENCES users(id),
      amount INTEGER NOT NULL CHECK (amount > 0),
      paid_on TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    ); CREATE INDEX payouts_master ON payouts(master_id, paid_on);`);
    db.exec('PRAGMA user_version = 18'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v19: studiya xarajatlari (ijara, kommunal, reklama...) va takrorlanuvchi xarajat shablonlari
function migrateV19(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE expense_templates (
      id INTEGER PRIMARY KEY,
      category TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 28),
      pay_method TEXT NOT NULL DEFAULT 'cash',
      note TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
      last_made TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY,
      spent_on TEXT NOT NULL,
      category TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      pay_method TEXT NOT NULL DEFAULT 'cash',
      note TEXT NOT NULL DEFAULT '',
      template_id INTEGER REFERENCES expense_templates(id),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    ); CREATE INDEX expenses_date ON expenses(spent_on);`);
    db.exec('PRAGMA user_version = 19'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v20: usta brak yozadi (plyonka ombordan yechiladi); egasi qaror qiladi: ustaning to'lovidan ushlab qolish yoki studiya hisobiga
function migrateV20(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE defects (
      id INTEGER PRIMARY KEY,
      master_id INTEGER NOT NULL REFERENCES users(id),
      film_id INTEGER NOT NULL REFERENCES films(id),
      film_mm INTEGER NOT NULL CHECK (film_mm > 0),
      w_cm REAL, h_cm REAL,
      cost INTEGER NOT NULL CHECK (cost >= 0),
      car TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      occurred_on TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','deduct','studio','cancelled')),
      deduct INTEGER NOT NULL DEFAULT 0 CHECK (deduct >= 0),
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    ); CREATE INDEX defects_master ON defects(master_id, occurred_on); CREATE INDEX defects_status ON defects(status);`);
    db.exec('PRAGMA user_version = 20'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v21: bo'sh (ilgari bu yerda plyonkasiz xizmatlar bor edi; ular olib tashlandi, lekin raqam serverlardagi bazalarda band bo'lishi mumkin)
function migrateV21(db) { db.exec('PRAGMA user_version = 21'); }

// v22: mijoz qarzlari. Ish o'zgarmas va to'liq daromadi bilan hisoblanadi; qarz alohida yoziladi: ish yozilganda qancha olingan bo'lsa,
// qolgani qarz. Keyingi to'lovlar (yoki "kechirildi") debt_payments'ga yoziladi.
function migrateV22(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY,
      job_id INTEGER NOT NULL UNIQUE REFERENCES jobs(id),
      amount INTEGER NOT NULL CHECK (amount > 0),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS debt_payments (
      id INTEGER PRIMARY KEY,
      debt_id INTEGER NOT NULL REFERENCES debts(id),
      kind TEXT NOT NULL DEFAULT 'pay' CHECK (kind IN ('pay','writeoff')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      pay_method TEXT NOT NULL DEFAULT 'cash' CHECK (pay_method IN ('cash','card','transfer')),
      paid_on TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS debt_payments_debt ON debt_payments(debt_id);`);
    db.exec('PRAGMA user_version = 22'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v23: olib tashlangan "plyonkasiz xizmatlar" (Polirovka/Keramika/Ximchistka) qoldiqlarini tozalash. Faqat v21 ilgari qo'llangan bazalarda ish qiladi.
// Ishlarda ishlatilgan bo'lsa tur o'chirilmaydi, faqat nofaol qilinadi (tarix saqlanadi).
function migrateV23(db) {
  db.exec('BEGIN');
  try {
    const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    if (cols('tint_types').includes('no_film')) {
      for (const t of db.prepare('SELECT id FROM tint_types WHERE no_film=1').all()) {
        if (db.prepare('SELECT 1 FROM jobs WHERE tint_type_id=? LIMIT 1').get(t.id)) db.prepare('UPDATE tint_types SET active=0 WHERE id=?').run(t.id);
        else db.prepare('DELETE FROM tint_types WHERE id=?').run(t.id);
      }
    }
    if (cols('films').includes('system')) {
      for (const f of db.prepare('SELECT id FROM films WHERE system=1').all()) {
        const used = db.prepare('SELECT (SELECT COUNT(*) FROM jobs WHERE film_id=?) + (SELECT COUNT(*) FROM job_extra_films WHERE film_id=?) + (SELECT COUNT(*) FROM film_movements WHERE film_id=?) + (SELECT COUNT(*) FROM defects WHERE film_id=?) AS c').get(f.id, f.id, f.id, f.id).c;
        if (!used) db.prepare('DELETE FROM films WHERE id=?').run(f.id);
      }
    }
    db.exec('PRAGMA user_version = 23'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v24: yangi ish turlari (old/orqa yarim sfera). Nomi bor bo'lsa tegilmaydi; egasi ularni sozlamalarda yashirishi/o'zgartirishi mumkin.
// (Dastlab bu yerda "To'liq oklejka" turlari ham bor edi — v25 ularni olib tashlaydi.)
const V24_TINT_TYPES = ['Old yarim sfera (лобовое + 2 боковых)', 'Orqa yarim sfera (заднее + 2 боковых)'];
function migrateV24(db) {
  db.exec('BEGIN');
  try {
    const top = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM tint_types').get().m;
    const ins = db.prepare('INSERT OR IGNORE INTO tint_types(name, sort) VALUES(?,?)');
    V24_TINT_TYPES.forEach((n, i) => ins.run(n, top + 1 + i));
    db.exec('PRAGMA user_version = 24'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v25: "To'liq oklejka" turlari olib tashlandi (serverlarda v24 ularni qo'shgan bo'lishi mumkin). Ishda ishlatilgan bo'lsa — faqat nofaol (tarix saqlanadi).
function migrateV25(db) {
  db.exec('BEGIN');
  try {
    for (const t of db.prepare("SELECT id FROM tint_types WHERE name LIKE 'To''liq oklejka%'").all()) {
      if (db.prepare('SELECT 1 FROM jobs WHERE tint_type_id=? LIMIT 1').get(t.id)) db.prepare('UPDATE tint_types SET active=0 WHERE id=?').run(t.id);
      else db.prepare('DELETE FROM tint_types WHERE id=?').run(t.id);
    }
    db.exec('PRAGMA user_version = 25'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v26: mijozga yuborilgan garantiya taloni / xabar belgisi. Ish yozuvi o'zgarmas, shuning uchun alohida jadval (har yuborish — bitta qator).
function migrateV26(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS job_sends (
      id         INTEGER PRIMARY KEY,
      job_id     INTEGER NOT NULL REFERENCES jobs(id),
      kind       TEXT NOT NULL CHECK (kind IN ('warranty','message')),
      user_id    INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS job_sends_job ON job_sends(job_id, kind);`);
    // "Talon yuborilmagan" belgisi faqat shundan keyingi ishlar uchun (eski ishlarni bezovta qilmaymiz)
    db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES('sends_since', ?)").run(new Date().toISOString());
    db.exec('PRAGMA user_version = 26'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v27: sherik hisobi. jobs.partner_bp — sherik ulushi % ish yaratilgan paytda qotiriladi (keyin % o'zgarsa ham eski ishlar o'zgarmaydi,
// xuddi master_bp kabi). partner_payouts — sherik egasiga naqd topshirgan summalar tarixi (egasi kiritadi).
// Sherik allaqachon bor bo'lsa — BUGUNGI ishlardan hali belgilanmaganlariga (partner_bp NULL) joriy foizni qo'yamiz
// (bu naqd hali sherikning qo'lida, hali hisob-kitob qilinmagan). Eski kunlarga tegilmaydi — allaqachon yopilgan
// savdoni endi qarzga aylantirib yubormaslik uchun. Har server ishga tushganda ham qayta ishga tushiriladi (quyida,
// migrate() oxirida): agar ish sherik qo'shilishidan OLDIN yozilgan bo'lsa-yu, kейin o'sha kuniyoq sherik qo'shilsa,
// keyingi serverni qayta ishga tushirishda shu ish ham to'g'rilanadi.
function backfillTodayPartnerBp(db) {
  const partner = db.prepare("SELECT 1 FROM users WHERE role='partner' AND active=1 AND deleted_at IS NULL LIMIT 1").get();
  if (!partner) return;
  const bp = Number(getSetting(db, 'partner_bp') ?? 5000);
  const tz = getSetting(db, 'timezone') || 'UTC';
  let t; try { t = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { t = new Date().toISOString().slice(0, 10); }
  db.prepare('UPDATE jobs SET partner_bp=? WHERE work_date=? AND partner_bp IS NULL').run(bp, t);
}
function migrateV27(db) {
  db.exec('BEGIN');
  try {
    db.exec("ALTER TABLE jobs ADD COLUMN partner_bp INTEGER");
    db.exec(`CREATE TABLE partner_payouts (
      id         INTEGER PRIMARY KEY,
      amount     INTEGER NOT NULL CHECK (amount > 0),
      paid_on    TEXT NOT NULL,
      note       TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );`);
    backfillTodayPartnerBp(db);
    db.exec('PRAGMA user_version = 27'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v28: v27 migratsiyasi bugungi belgilashsiz joylashtirilgan bo'lsa (joriy serverda shunday bo'lgan) — bir martalik tuzatish.
function migrateV28(db) {
  db.exec('BEGIN');
  try {
    backfillTodayPartnerBp(db);
    db.exec('PRAGMA user_version = 28'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v29: egasi qo'lda sherik qarziga summa qo'sha oladi (masalan, eski/oldin hisoblanmagan qarz).
function migrateV29(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE partner_debt_adjustments (
      id         INTEGER PRIMARY KEY,
      amount     INTEGER NOT NULL CHECK (amount > 0),
      note       TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );`);
    db.exec('PRAGMA user_version = 29'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v30: mijozlar uchun Telegram-bot — chat_id mijoz telefon raqamiga bog'lanadi (topilsa — client_id bilan).
function migrateV30(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE client_tg (
      chat_id    TEXT PRIMARY KEY,
      client_id  INTEGER REFERENCES clients(id),
      phone      TEXT NOT NULL,
      created_at TEXT NOT NULL
    );`);
    db.exec('PRAGMA user_version = 30'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v31: mijozlar uchun botning kun oldidan eslatmasi — qaysi yozuvga allaqachon yuborilgani (ikki marta yubormaslik uchun).
function migrateV31(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE cb_reminders (
      appointment_id INTEGER PRIMARY KEY REFERENCES appointments(id),
      sent_at        TEXT NOT NULL
    );`);
    db.exec('PRAGMA user_version = 31'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v32: yozilgandan keyin mijoz botga erkin matn bilan pozilama/izoh yozishi mumkin — qaysi yozuvga kutilayotgani
function migrateV32(db) {
  db.exec('BEGIN');
  try {
    db.exec('ALTER TABLE client_tg ADD COLUMN pending_appointment_id INTEGER REFERENCES appointments(id)');
    db.exec('PRAGMA user_version = 32'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// v33: ish natijasining ixtiyoriy suratlari (portfolio uchun) — mashina old tomoni surati (job_photos)dan ALOHIDA, bittadan ko'p bo'lishi mumkin
function migrateV33(db) {
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE job_portfolio_photos (
      id         INTEGER PRIMARY KEY,
      job_id     INTEGER NOT NULL REFERENCES jobs(id),
      user_id    INTEGER NOT NULL REFERENCES users(id),
      mime       TEXT NOT NULL DEFAULT 'image/jpeg',
      size       INTEGER NOT NULL,
      data       BLOB NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX job_portfolio_photos_job ON job_portfolio_photos(job_id);`);
    db.exec('PRAGMA user_version = 33'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function migrateV15(db) {
  db.exec('BEGIN');
  try {
    db.exec("ALTER TABLE clients ADD COLUMN tg TEXT NOT NULL DEFAULT ''");
    const cols = db.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name).filter((n) => n !== 'client_id');
    db.exec('DROP TRIGGER jobs_no_update');
    db.exec(`CREATE TRIGGER jobs_no_update BEFORE UPDATE OF ${cols.map((n) => `"${n}"`).join(',')} ON jobs BEGIN SELECT RAISE(ABORT, 'immutable'); END;`);
    db.exec("CREATE TRIGGER jobs_client_once BEFORE UPDATE OF client_id ON jobs WHEN OLD.client_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'immutable'); END;");
    db.exec('PRAGMA user_version = 15'); db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function migrate(db, maxVersion = 99) {
  let v = db.prepare('PRAGMA user_version').get().user_version;
  if (v < 1) { migrateV1(db); v = 1; }
  for (const [ver, sql] of [[2, SCHEMA_V2], [3, SCHEMA_V3], [4, SCHEMA_V4], [5, SCHEMA_V5], [6, SCHEMA_V6], [7, SCHEMA_V7], [8, SCHEMA_V8]]) {
    if (v >= ver || ver > maxVersion) continue;
    db.exec('BEGIN');
    try { db.exec(sql); db.exec(`PRAGMA user_version = ${ver}`); db.exec('COMMIT'); v = ver; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 9 && maxVersion >= 9) { migrateV9(db); v = 9; }
  if (v < 10 && maxVersion >= 10) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V10); db.exec('PRAGMA user_version = 10'); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 11 && maxVersion >= 11) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V11); db.exec('PRAGMA user_version = 11'); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    v = 11;
  }
  if (v < 12 && maxVersion >= 12) { migrateV12(db); v = 12; }
  if (v < 13 && maxVersion >= 13) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V13); db.exec('PRAGMA user_version = 13'); db.exec('COMMIT'); v = 13; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 14 && maxVersion >= 14) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V14); db.exec('PRAGMA user_version = 14'); db.exec('COMMIT'); v = 14; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 15 && maxVersion >= 15) { migrateV15(db); v = 15; }
  if (v < 16 && maxVersion >= 16) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V16); db.exec('PRAGMA user_version = 16'); db.exec('COMMIT'); v = 16; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 17 && maxVersion >= 17) {
    db.exec('BEGIN');
    try { db.exec(SCHEMA_V17); db.exec('PRAGMA user_version = 17'); db.exec('COMMIT'); v = 17; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (v < 18 && maxVersion >= 18) { migrateV18(db); v = 18; }
  if (v < 19 && maxVersion >= 19) { migrateV19(db); v = 19; }
  if (v < 20 && maxVersion >= 20) { migrateV20(db); v = 20; }
  if (v < 21 && maxVersion >= 21) { migrateV21(db); v = 21; }
  if (v < 22 && maxVersion >= 22) { migrateV22(db); v = 22; }
  if (v < 23 && maxVersion >= 23) { migrateV23(db); v = 23; }
  if (v < 24 && maxVersion >= 24) { migrateV24(db); v = 24; }
  if (v < 25 && maxVersion >= 25) { migrateV25(db); v = 25; }
  if (v < 26 && maxVersion >= 26) { migrateV26(db); v = 26; }
  if (v < 27 && maxVersion >= 27) { migrateV27(db); v = 27; }
  if (v < 28 && maxVersion >= 28) { migrateV28(db); v = 28; }
  if (v < 29 && maxVersion >= 29) { migrateV29(db); v = 29; }
  if (v < 30 && maxVersion >= 30) { migrateV30(db); v = 30; }
  if (v < 31 && maxVersion >= 31) { migrateV31(db); v = 31; }
  if (v < 32 && maxVersion >= 32) { migrateV32(db); v = 32; }
  if (v < 33 && maxVersion >= 33) { migrateV33(db); v = 33; }
  if (v >= 27 && maxVersion >= 27) backfillTodayPartnerBp(db); // har ishga tushishda: o'sha kuniyoq sherik keyinroq qo'shilgan bo'lsa ham to'g'rilanadi
}

function migrateV1(db) {
  db.exec('BEGIN');
  try {
    db.exec(SCHEMA_V1);
    const ins = db.prepare('INSERT INTO settings(key,value) VALUES(?,?)');
    for (const [k, val] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, val);
    const tt = db.prepare('INSERT INTO tint_types(name, sort) VALUES(?,?)');
    DEFAULT_TINT_TYPES.forEach((n, i) => tt.run(n, i));
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Tranzaksiya: xato bo'lsa hammasi bekor (masalan, ish yozildi-yu plyonka yechilmay qolishi mumkin emas).
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

const getSetting = (db, key) => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
const setSetting = (db, key, value) =>
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));

// Ishni o'chirish (faqat egasi, tranzaksiya ichida) shu triggerni vaqtincha olib tashlaydi va darhol qaytaradi
const JOBS_NO_DELETE = "CREATE TRIGGER jobs_no_delete BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'immutable'); END;";

const EXTRA_NO_DELETE = "CREATE TRIGGER jobextras_no_delete BEFORE DELETE ON job_extra_films BEGIN SELECT RAISE(ABORT, 'immutable'); END;";

module.exports = { migrate, openDb, tx, getSetting, setSetting, JOBS_NO_DELETE, EXTRA_NO_DELETE };
