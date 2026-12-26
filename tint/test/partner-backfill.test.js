'use strict';
// v28: v27 bitta martalik tuzatish — agar u sherik bor paytda backfillsiz ishga tushgan bo'lsa (joriy serverda shunday bo'lgan),
// bugungi hali belgilanmagan ishlarni joriy foiz bilan belgilaydi; eski kunlarga tegilmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, 27); // "eski server" holati: v27 allaqachon (backfillsiz) ishga tushgan
  const ins = db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES(?,?,?,'x','2026-01-01')");
  const own = Number(ins.run('own', 'Own', 'owner').lastInsertRowid);
  const mst = Number(ins.run('usta', 'Usta', 'master').lastInsertRowid);
  db.prepare("INSERT INTO films(name,width_mm,roll_length_mm,roll_price,cost_per_m,stock_mm,created_at) VALUES('F',1520,30000,100,3,30000,'2026-01-01')").run();
  const jobIns = db.prepare(`INSERT INTO jobs(master_id,film_id,tint_name,car,film_mm,revenue,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,work_date,created_by,created_at)
    VALUES(?,1,'T','C',1000,100000,3,3000,97000,5000,48500,48500,?,?,'2026-01-01')`);
  const today = new Date().toISOString().slice(0, 10);
  const todayJob = Number(jobIns.run(mst, today, own).lastInsertRowid);
  const oldJob = Number(jobIns.run(mst, '2026-01-01', own).lastInsertRowid);
  return { db, own, mst, today, todayJob, oldJob };
}

test('v28: sherik bor bo\'lsa — faqat BUGUNGI (NULL) ishlarga joriy foiz qo\'yiladi, eski kun tegilmaydi', () => {
  const { db, today, todayJob, oldJob } = setup();
  const pid = Number(db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES('sherik','Sherik','partner','x','2026-01-01')").run().lastInsertRowid);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, null);
  migrate(db, 28);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 28);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, 5000); // standart 50%
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(oldJob).partner_bp, null); // eski kun — tegilmagan
  void pid;
});

test('v28: joriy foiz sozlamasi o\'zgargan bo\'lsa — shu qiymat bilan belgilaydi', () => {
  const { db, todayJob } = setup();
  db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES('sherik','Sherik','partner','x','2026-01-01')").run();
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('partner_bp','3000')").run();
  migrate(db, 28);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, 3000);
});

test('v28: sherik umuman yo\'q bo\'lsa — hech narsa o\'zgarmaydi', () => {
  const { db, todayJob, oldJob } = setup();
  migrate(db, 28);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, null);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(oldJob).partner_bp, null);
});

test('server har ishga tushganda ham tuzatadi: ish sherik qo\'shilishidan OLDIN yozilgan, keyin sherik QO\'SHILGAN, keyingi qayta ishga tushirishda to\'g\'rilanadi', () => {
  const { db, todayJob, oldJob } = setup();
  migrate(db, 28); // bu bosqichda hali sherik yo'q — todayJob hamon NULL
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, null);
  db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES('sherik','Sherik','partner','x','2026-01-01')").run();
  migrate(db, 28); // "server qayta ishga tushdi": endi sherik bor — bugungi ish to'g'rilanadi, eskisi tegilmaydi
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(todayJob).partner_bp, 5000);
  assert.equal(db.prepare('SELECT partner_bp FROM jobs WHERE id=?').get(oldJob).partner_bp, null);
});
