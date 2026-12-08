'use strict';
// Parolsiz kirish: taklif havolasi → usta so'raydi → egasi tasdiqlaydi → usta kiradi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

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
    return { status: res.status, body: await res.json().catch(() => null), setCookie: sc };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), patch: (p, b) => call('PATCH', p, b) };
}

test('havola → so\'rov → tasdiq → kirish; rad etish; bir martalik; o\'chirish', async () => {
  const owner = client(), phone = client(), phone2 = client(), stranger = client();
  assert.equal((await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' })).status, 200);

  // faqat egasi taklif yaratadi
  const made = await owner.post('/api/users/invite', { full_name: 'Sardor' });
  assert.equal(made.status, 200); const { token } = made.body.invite; const uid = made.body.user.id;
  assert.equal((await stranger.post('/api/users/invite', { full_name: 'X' })).status, 401);

  // havola ochiladi; noto'g'ri havola — 404
  assert.equal((await stranger.get(`/api/join/${token}`)).body.full_name, 'Sardor');
  assert.equal((await stranger.get('/api/join/yoq-bunaqa-havola-1234')).status, 404);

  // so'rov → kutilmoqda; havola endi ishlamaydi (bir martalik)
  const req = await phone.post(`/api/join/${token}/request`, { label: 'iPhone · Safari' });
  assert.equal(req.status, 200); const poll = req.body.poll;
  assert.equal((await stranger.get(`/api/join/${token}`)).status, 404);
  assert.equal((await phone.post('/api/join/poll', { poll })).body.status, 'pending');
  assert.equal((await phone.get('/api/meta')).status, 401); // tasdiqsiz kira olmaydi

  // egasi ko'radi
  assert.equal((await owner.get('/api/pending')).body.count, 1);
  const list = (await owner.get('/api/users')).body;
  assert.equal(list.pending.length, 1); assert.equal(list.pending[0].full_name, 'Sardor'); assert.equal(list.pending[0].label, 'iPhone · Safari');
  const did = list.pending[0].id;
  assert.equal((await phone.post(`/api/devices/${did}/approve`)).status, 401); // usta o'zini tasdiqlay olmaydi

  // tasdiq → bir martalik sessiya (uzoq muddatli cookie)
  assert.equal((await owner.post(`/api/devices/${did}/approve`)).status, 200);
  assert.equal((await owner.post(`/api/devices/${did}/approve`)).status, 404); // ikkinchi marta emas
  const ok = await phone.post('/api/join/poll', { poll });
  assert.equal(ok.body.status, 'approved'); assert.equal(ok.body.user.role, 'master');
  assert.match(ok.setCookie, /Max-Age=15552000/); // 180 kun
  assert.equal((await phone.get('/api/meta')).status, 200);
  assert.equal((await stranger.post('/api/join/poll', { poll })).body.status, 'expired'); // so'rov kaliti qayta ishlatilmaydi
  assert.equal((await owner.get('/api/pending')).body.count, 0);

  // parol bilan kirish imkonsiz (tasodifiy parol), telefon ro'yxatda
  const u = (await owner.get('/api/users')).body.users[0];
  assert.equal(u.devices.length, 1); assert.equal(u.devices[0].label, 'iPhone · Safari');

  // telefonni o'chirish → sessiya yopiladi
  assert.equal((await owner.post(`/api/devices/${u.devices[0].id}/revoke`)).status, 200);
  assert.equal((await phone.get('/api/meta')).status, 401);
  assert.equal((await owner.get('/api/users')).body.users[0].devices.length, 0);

  // yangi havola (yangi telefon) → rad etish
  const inv2 = (await owner.post(`/api/users/${uid}/invite`)).body.invite;
  const poll2 = (await phone2.post(`/api/join/${inv2.token}/request`, { label: 'Android' })).body.poll;
  const did2 = (await owner.get('/api/users')).body.pending[0].id;
  assert.equal((await owner.post(`/api/devices/${did2}/reject`)).status, 200);
  assert.equal((await phone2.post('/api/join/poll', { poll: poll2 })).body.status, 'rejected');
  assert.equal((await phone2.get('/api/meta')).status, 401);

  // muddati o'tgan havola
  const inv3 = (await owner.post(`/api/users/${uid}/invite`)).body.invite;
  db.prepare('UPDATE invites SET expires_at=? WHERE used_at IS NULL').run(Date.now() - 1000);
  assert.equal((await stranger.get(`/api/join/${inv3.token}`)).status, 404);

  // faol bo'lmagan ustaga kirish yo'q; jurnalda izlar bor
  const inv4 = (await owner.post(`/api/users/${uid}/invite`)).body.invite;
  await owner.patch(`/api/users/${uid}`, { active: false });
  assert.equal((await stranger.get(`/api/join/${inv4.token}`)).status, 404);
  const acts = db.prepare("SELECT action FROM audit_log WHERE action LIKE 'device_%' OR action='invite_create'").all().map((r) => r.action);
  for (const a of ['device_request', 'device_approve', 'device_reject', 'device_revoke', 'invite_create']) assert.ok(acts.includes(a), a);

  // ustani o'chirish — taklif/telefon yozuvlari bilan ham ishlaydi (ishi yo'q — butunlay)
  assert.equal((await owner.post(`/api/users/${uid}/delete`)).body.removed, true);
});

test('taklif havolasi so\'rov chegarasi: ko\'p noto\'g\'ri urinishdan keyin blok', async () => {
  const c = client(); let last;
  for (let i = 0; i < 6; i++) last = await c.get('/api/join/noto-gri-havola-xx' + i);
  assert.equal(last.status, 429);
});
