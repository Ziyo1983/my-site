'use strict';
// v24: yarim sfera turlari qo'shiladi; v25: olib tashlangan "To'liq oklejka" turlari tozalanadi. Mavjud turlar takrorlanmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');

test('yangi baza: eski 7 tur + 2 yarim sfera, oklejka yo\'q', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  const rows = db.prepare('SELECT name, active FROM tint_types ORDER BY sort').all();
  assert.equal(rows.length, 9);
  assert.ok(rows.every((r) => r.active === 1));
  assert.ok(rows.some((r) => r.name.startsWith('Old yarim sfera')) && rows.some((r) => r.name.startsWith('Orqa yarim sfera')));
  assert.equal(rows.filter((r) => r.name.startsWith("To'liq oklejka")).length, 0);
});

test('serverdagi baza (v24, oklejka bor): oklejka o\'chadi, ishda ishlatilgani nofaol bo\'ladi, qolganlari saqlanadi', () => {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); migrate(db, 24);
  db.prepare("INSERT INTO tint_types(name, sort) VALUES(?,?)").run("To'liq oklejka (без лобового)", 20);
  db.prepare("INSERT INTO tint_types(name, sort) VALUES(?,?)").run("To'liq oklejka (с лобовым)", 21);
  db.prepare("UPDATE tint_types SET active=0 WHERE name='Atermal'").run(); // egasi yashirgan
  const uid = Number(db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES('m','M','master','x','2026-01-01')").run().lastInsertRowid);
  const film = Number(db.prepare("INSERT INTO films(name,kind,width_mm,roll_length_mm,roll_price,cost_per_m,stock_mm,low_stock_mm,created_at) VALUES('F','Carbon',1520,30000,1500000,50000,30000,0,'2026-01-01')").run().lastInsertRowid);
  const used = db.prepare("SELECT id, name FROM tint_types WHERE name LIKE 'To''liq oklejka (с%'").get();
  db.prepare("INSERT INTO jobs(master_id,film_id,tint_type_id,tint_name,car,film_mm,revenue,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,work_date,created_by,created_at) VALUES(?,?,?,?,'X',1,100,0,0,100,4000,40,60,'2026-01-02',?, '2026-01-02')").run(uid, film, used.id, used.name, uid);
  migrate(db); migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 26);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM tint_types WHERE name LIKE 'To''liq oklejka (без%'").get().c, 0);
  assert.equal(db.prepare('SELECT active FROM tint_types WHERE id=?').get(used.id).active, 0);
  assert.equal(db.prepare("SELECT active FROM tint_types WHERE name='Atermal'").get().active, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 1);
});
