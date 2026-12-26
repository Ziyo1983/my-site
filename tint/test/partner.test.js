'use strict';
// Sherik (partner): migratsiya v9, huquqlar (faqat ko'rish + ish yozish), egasi ulushini bo'lish.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../lib/db');
const { createServer } = require('../server');

test('migratsiya v8 → v9: ma\'lumotlar, FK va o\'zgarmaslik trigger\'lari saqlanadi, "partner" roli qo\'shiladi', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db, 8);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 8);
  const ins = db.prepare("INSERT INTO users(username,full_name,role,pass_hash,created_at) VALUES(?,?,?,'x','2026-01-01')");
  const o = Number(ins.run('own', 'Own', 'owner').lastInsertRowid); const mst = Number(ins.run('usta', 'Usta', 'master').lastInsertRowid);
  db.prepare("INSERT INTO films(name,width_mm,roll_length_mm,roll_price,cost_per_m,stock_mm,created_at) VALUES('F',1520,30000,100,3,30000,'2026-01-01')").run();
  db.prepare("INSERT INTO jobs(master_id,film_id,tint_name,car,film_mm,revenue,film_cost_per_m,film_cost,net_profit,master_bp,master_share,owner_share,work_date,created_by,created_at) VALUES(?,1,'T','Car',1000,1000,3,3,997,4000,399,598,'2026-01-02',?,'2026-01-02')").run(mst, o);
  db.prepare("INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES('h',?,1,2)").run(mst);
  assert.throws(() => ins.run('x', 'X', 'partner'), /CHECK/); // eski sxemada partner yo'q

  migrate(db, 9);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 9);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM users').get().c, 2);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM jobs').get().c, 1);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.doesNotThrow(() => ins.run('sherik', 'Sherik', 'partner'));
  assert.throws(() => db.prepare("UPDATE jobs SET revenue=5").run(), /immutable/); // trigger'lar joyida
  assert.throws(() => db.prepare('DELETE FROM users WHERE id=?').run(mst), /FOREIGN KEY/); // FK ishlaydi
  assert.throws(() => ins.run('own', 'dup', 'master'), /UNIQUE/);
});

let base, srv, db;
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.after(() => srv.close());
function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b) };
}

test('sherik: ulush bo\'linadi, huquqlar cheklangan, ish yozadi, Excel yo\'q', async () => {
  const owner = client(), master = client(), partner = client();
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);
  await owner.post('/api/users', { username: 'usta', full_name: 'Usta', password: 'usta-pass-1' });
  await master.post('/api/login', { username: 'usta', password: 'usta-pass-1' });
  await owner.post('/api/films/import', { text: 'Armolan; 30; 45 kv.m' });
  const film = (await owner.get('/api/films')).body.films[0];
  assert.equal((await owner.patch(`/api/films/${film.id}`, { roll_price_usd: 100 })).status, 200);
  const meta = (await master.get('/api/meta')).body; const tint = meta.tint_types[0].id;
  const mid = (await owner.get('/api/meta')).body.masters[0].id;

  // sheriksiz: eski xatti-harakat (other_share = 0, owner_share = to'liq)
  const j0 = await owner.post('/api/jobs', { master_id: mid, car: 'Old', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 1_000_000 });
  assert.equal(j0.status, 200); assert.equal(j0.body.job.other_share, 0);
  const own0 = j0.body.job.owner_share;
  assert.equal((await owner.get('/api/meta')).body.partner, undefined);

  // sherik yaratish (taklif) — faqat bitta
  const inv = await owner.post('/api/users/invite', { full_name: 'Sherik', role: 'partner' });
  assert.equal(inv.status, 200); assert.equal(inv.body.user.role, 'partner');
  assert.equal((await owner.post('/api/users/invite', { full_name: 'Yana', role: 'partner' })).status, 409);
  const poll = (await partner.post(`/api/join/${inv.body.invite.token}/request`, { label: 'iPhone' })).body.poll;
  const did = (await owner.get('/api/users')).body.pending[0].id;
  await owner.post(`/api/devices/${did}/approve`);
  assert.equal((await partner.post('/api/join/poll', { poll })).body.user.role, 'partner');

  // standart 50%: eski ish ham bo'linadi (orqaga qarab)
  assert.equal((await owner.get('/api/meta')).body.partner.pct, 50);
  const oj = (await owner.get('/api/jobs?from=2025-01-01&to=2028-12-31')).body.jobs.find((x) => x.id === j0.body.job.id);
  const pj = (await partner.get('/api/jobs?from=2025-01-01&to=2028-12-31')).body.jobs.find((x) => x.id === j0.body.job.id);
  // lentadagi qarz: j0 sherik bo'lishidan OLDIN yozilgan — sherik u pulni qo'lida ushlamagan, qarzga kirmaydi
  assert.equal((await partner.get('/api/meta')).body.owner_due, 0);
  assert.equal((await owner.get('/api/meta')).body.partner_debt, 0);
  assert.equal((await owner.get('/api/meta')).body.owner_due, undefined);
  assert.equal((await master.get('/api/meta')).body.owner_due, undefined);
  const half = Math.round(own0 / 2);
  assert.equal(pj.owner_share, half); assert.equal(pj.other_share, own0 - half); // sherik: "meniki" va egasi
  assert.equal(oj.owner_share, own0 - half); assert.equal(oj.other_share, half); // egasi: "meniki" va sherik
  assert.equal(oj.owner_share + oj.other_share, own0); // yig'indi o'zgarmaydi
  assert.ok(pj.film_cost !== undefined && pj.net_profit !== undefined); // sherik hamma raqamni ko'radi

  // yig'indilar ham mos (har ish bo'yicha yaxlitlash)
  const so = (await owner.get('/api/summary?from=2025-01-01&to=2028-12-31')).body.totals;
  const sp = (await partner.get('/api/summary?from=2025-01-01&to=2028-12-31')).body.totals;
  assert.equal(so.owner_share, oj.owner_share); assert.equal(so.other_share, oj.other_share);
  assert.equal(sp.owner_share, so.other_share); assert.equal(sp.other_share, so.owner_share);
  const ser = (await partner.get('/api/series?from=2025-01-01&to=2028-12-31&group=month')).body.series;
  assert.equal(ser.reduce((s, r) => s + r.owner_share, 0), sp.owner_share);

  // foizni o'zgartirish: faqat egasi, 0..100
  assert.equal((await partner.put('/api/settings', { partner_pct: 10 })).status, 403);
  assert.equal((await owner.put('/api/settings', { partner_pct: 101 })).status, 400);
  assert.equal((await owner.put('/api/settings', { partner_pct: 30 })).status, 200);
  const pj2 = (await partner.get('/api/jobs?from=2025-01-01&to=2028-12-31')).body.jobs[0];
  assert.equal(pj2.owner_share, Math.round(own0 * 0.3)); assert.equal(pj2.owner_share + pj2.other_share, own0);

  // sherik: ish yozadi (usta tanlab), oldindan ko'rish ham
  const pv = await partner.post('/api/jobs/preview', { master_id: mid, car: 'Prev', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 500_000 });
  assert.equal(pv.status, 200); assert.ok(pv.body.preview.other_share !== undefined);
  const mine = await partner.post('/api/jobs', { master_id: mid, car: 'Sherik yozdi', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 500_000 });
  assert.equal(mine.status, 200);

  // sherikka taqiqlangan: o'chirish, bekor qilish, ustalar, sozlamalar, jurnal, Telegram, Excel, ombor yozish
  const jid = mine.body.job.id;
  for (const [m, p, b] of [['post', `/api/jobs/${jid}/delete`, { reason: 'abc' }], ['post', `/api/jobs/${jid}/reverse`, { reason: 'abc' }],
    ['get', '/api/users'], ['post', '/api/users/invite', { full_name: 'X' }], ['get', '/api/settings'], ['put', '/api/settings', { film_waste_pct: 5 }], ['get', '/api/audit'],
    ['get', '/api/telegram'], ['get', '/api/export?from=2025-01-01&to=2028-12-31'], ['post', '/api/films', { name: 'Z' }], ['patch', `/api/films/${film.id}`, { name: 'Q' }],
    ['post', `/api/films/${film.id}/adjust`, { delta_m: 1, note: 'x' }], ['get', '/api/pending'], ['post', `/api/users/${mid}/delete`]]) {
    const r = await partner[m](p, b);
    assert.equal(r.status, 403, `${m} ${p} → ${r.status}`);
  }
  // ko'rish mumkin: ombor ro'yxati
  assert.equal((await partner.get('/api/films')).status, 200);
  assert.equal((await partner.get(`/api/films/${film.id}/history`)).status, 200);
  // usta sherikning ro'yxatini ko'ra olmaydi
  assert.equal((await master.get('/api/films')).status, 403);

  // egasining Excel'i: sherik ustuni bor (ikkala fayl ham yuklanadi)
  assert.equal((await owner.get('/api/export?from=2025-01-01&to=2028-12-31')).status, 200);

  // sherik bo'lgandan KEYIN yozilgan ish — qotirilgan % (shu payt 30%) bilan qarzga qo'shiladi: egasiga owner_share minus sherik ulushi
  const debt0 = (await owner.get('/api/meta')).body.partner_debt;
  const j1 = await owner.post('/api/jobs', { master_id: mid, car: 'New', tint_type_id: tint, film_id: film.id, film_m: 2, revenue: 1_000_000 });
  const own1 = j1.body.job.owner_share + j1.body.job.other_share; // egasining to'liq ulushi (bo'linishdan oldin)
  const added = own1 - Math.round(own1 * 0.3);
  assert.equal((await owner.get('/api/meta')).body.partner_debt, debt0 + added);
  assert.equal((await partner.get('/api/meta')).body.owner_due, debt0 + added);

  // sherik o'chiriladi → ulush yana egasida
  const pid = (await owner.get('/api/users')).body.users.find((u) => u.role === 'partner').id;
  assert.equal((await owner.post(`/api/users/${pid}/delete`)).status, 200);
  assert.equal((await partner.get('/api/meta')).status, 401);
  const after = (await owner.get('/api/jobs?from=2025-01-01&to=2028-12-31')).body.jobs.find((x) => x.id === j0.body.job.id);
  assert.equal(after.owner_share, own0); assert.equal(after.other_share, 0);
});
