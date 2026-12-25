'use strict';
// v24: yangi ish turlari (yarim sfera, to'liq oklejka) qo'shiladi; mavjud turlar va nomlar takrorlanmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');

test('yangi baza: eski 7 tur + 4 yangi, hammasi faol', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  const rows = db.prepare('SELECT name, active FROM tint_types ORDER BY sort').all();
  assert.equal(rows.length, 11);
  assert.ok(rows.every((r) => r.active === 1));
  assert.ok(rows.some((r) => r.name.startsWith('Old yarim sfera')) && rows.some((r) => r.name.startsWith('Orqa yarim sfera')));
  assert.equal(rows.filter((r) => r.name.startsWith("To'liq oklejka")).length, 2);
});

test('serverdagi baza (v23): eski turlar va ishlar saqlanadi, yangilari qo\'shiladi; qayta ishga tushirish takrorlamaydi', () => {
  const db = new DatabaseSync(':memory:'); migrate(db, 23);
  db.prepare("UPDATE tint_types SET active=0 WHERE name='Atermal'").run(); // egasi yashirgan
  migrate(db); migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 24);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tint_types').get().c, 11);
  assert.equal(db.prepare("SELECT active FROM tint_types WHERE name='Atermal'").get().active, 0);
});
