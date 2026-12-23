'use strict';
// Olib tashlangan "plyonkasiz xizmatlar" qoldiqlari: v21 qo'llangan (va v22 qarzlar bilan) serverdagi baza toza holatga keladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');

function legacy(version) {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  migrate(db, 20);
  // eski v21 (xizmatlar) ni qo'lda qo'llaymiz
  db.exec('ALTER TABLE tint_types ADD COLUMN no_film INTEGER NOT NULL DEFAULT 0'); db.exec('ALTER TABLE films ADD COLUMN system INTEGER NOT NULL DEFAULT 0');
  db.prepare("INSERT INTO films(name,kind,width_mm,roll_length_mm,roll_price,cost_per_m,stock_mm,low_stock_mm,active,system,created_at) VALUES('(xizmat)','service',1000,1000,0,0,1000000000,0,0,1,'2026-01-01')").run();
  for (const n of ['Полировка', 'Керамика', 'Химчистка']) db.prepare('INSERT INTO tint_types(name,sort,no_film) VALUES(?,?,1)').run(n, 50);
  db.exec(`PRAGMA user_version = ${version}`);
  return db;
}

test('v21 holatidan: tozalanadi, qarzlar jadvali yaratiladi', () => {
  const db = legacy(21); migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 23);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tint_types WHERE no_film=1').get().c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM films WHERE system=1').get().c, 0);
  assert.doesNotThrow(() => db.prepare('SELECT COUNT(*) FROM debts').get());
  assert.doesNotThrow(() => db.prepare('SELECT COUNT(*) FROM debt_payments').get());
});

test('v22 holatidan (qarzlar bor edi): ma\'lumot saqlanadi, tozalanadi; ishda ishlatilgan tur nofaol bo\'ladi', () => {
  const db = legacy(21); migrate(db, 22); // eski ketma-ketlik: qarzlar jadvali bor
  const uid = Number(db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES('m','M','master','x','2026-01-01')").run().lastInsertRowid);
  const sys = db.prepare('SELECT id FROM films WHERE system=1').get().id;
  const used = db.prepare("SELECT id, name FROM tint_types WHERE name='Керамика'").get();
  db.prepare("INSERT INTO jobs(master_id,film_id,tint_type_id,tint_name,car,film_mm,revenue,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,work_date,created_by,created_at) VALUES(?,?,?,?,'X',1,100,0,0,100,4000,40,60,'2026-01-02',?, '2026-01-02')").run(uid, sys, used.id, used.name, uid);
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 23);
  assert.equal(db.prepare("SELECT active FROM tint_types WHERE name='Керамика'").get().active, 0); // tarix saqlanadi
  assert.equal(db.prepare("SELECT COUNT(*) c FROM tint_types WHERE name IN ('Полировка','Химчистка')").get().c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM films WHERE system=1').get().c, 1); // ishda ishlatilgan — o'chirilmaydi
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('toza bazada: hech narsa o\'zgarmaydi', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 23);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM tint_types WHERE name IN ('Полировка','Керамика','Химчистка')").get().c, 0);
});
