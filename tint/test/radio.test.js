'use strict';
// Ratsiya: ovozli xabarlar faqat xotirada, hammaga ko'rinadi, push boshqalarga ketadi, noto'g'ri fayl/ko'p yuborish rad etiladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const PUSH = require('../lib/push');
const RADIO = require('../lib/radio');
const { createServer } = require('../server');

const mp4 = (n = 2000) => { const b = Buffer.alloc(n, 7); b.writeUInt32BE(24, 0); b.write('ftypM4A ', 4, 'latin1'); return b; };
const webm = (n = 2000) => { const b = Buffer.alloc(n, 3); Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(b, 0); return b; };

test('sniff: format fayl boshidagi belgiga qarab aniqlanadi', () => {
  assert.equal(RADIO.sniff(mp4()), 'audio/mp4'); assert.equal(RADIO.sniff(webm()), 'audio/webm');
  assert.equal(RADIO.sniff(Buffer.from('<html><script>alert(1)</script>........')), null);
  assert.equal(RADIO.sniff(Buffer.from('MZ' + 'x'.repeat(40))), null);
  assert.equal(RADIO.sniff(Buffer.alloc(8)), null);
});

let base, srv, db; const sent = [];
test.before(async () => {
  const c = createServer({ dbFile: ':memory:' }); srv = c.server; db = c.db;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  PUSH.setFetch(async (url, opts) => { sent.push({ url, opts }); return { status: 201 }; });
});
test.after(() => srv.close());
function client() {
  let cookie = '';
  const call = async (method, path, body, raw) => {
    const headers = { 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) };
    if (!raw) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, type: ct, headers: res.headers, body: ct.includes('json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b || {}), raw: (p, b) => call('POST', p, b, true), noAuth: () => call };
}
const tick = () => new Promise((r) => setTimeout(r, 60));

test('ratsiya: yuborish, hammaga ko\'rinish, eshitish, push, cheklovlar', async () => {
  const owner = client(), m1 = client(), m2 = client(), anon = client();
  await owner.post('/api/setup', { username: 'own', full_name: 'Own', password: 'owner-pass-1' });
  await owner.post('/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await owner.post('/api/users', { username: 'usta2', full_name: 'Usta Ikki', password: 'usta-pass-2' });
  await m1.post('/api/login', { username: 'usta1', password: 'usta-pass-1' }); await m2.post('/api/login', { username: 'usta2', password: 'usta-pass-2' });

  // kirmagan odam ham yubora olmaydi, ham eshita olmaydi
  assert.equal((await anon.raw('/api/radio?dur=2000', mp4())).status, 401);
  assert.equal((await anon.get('/api/radio')).status, 401);

  // push obunalari: egasi va usta2
  const mk = (n) => { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/radio-${n}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }; };
  const so = mk('o'), s1 = mk('1'), s2 = mk('2');
  await owner.post('/api/push/subscribe', so); await m1.post('/api/push/subscribe', s1); await m2.post('/api/push/subscribe', s2);

  // noto'g'ri fayl / davomiylik
  assert.equal((await m1.raw('/api/radio?dur=2000', Buffer.from('<script>alert(1)</script>'.padEnd(200, ' ')))).status, 400);
  assert.equal((await m1.raw('/api/radio?dur=100', mp4())).status, 400);        // juda qisqa
  assert.equal((await m1.raw('/api/radio?dur=99999', mp4())).status, 400);      // juda uzun
  assert.equal((await m1.raw('/api/radio', mp4())).status, 400);                 // dur yo'q
  assert.equal((await m1.raw('/api/radio?dur=2000', Buffer.alloc(0))).status, 400);
  const huge = await m1.raw('/api/radio?dur=2000', mp4(2_000_000)).then((r) => r.status, () => 'reset'); // juda katta: 413 yoki ulanish uziladi
  assert.ok(huge === 413 || huge === 'reset', String(huge));

  // yuborish
  sent.length = 0;
  const r1 = await m1.raw('/api/radio?dur=3400', mp4()); assert.equal(r1.status, 200); assert.match(r1.body.id, /^[0-9a-f]{16}$/);
  await tick();
  assert.deepEqual(sent.map((s) => s.url).sort(), [so.endpoint, s2.endpoint].sort()); // yuboruvchiga push yo'q
  assert.equal(sent[0].opts.headers.TTL, '1800'); // xabar 30 daqiqada o'ladi — push ham undan keyin keraksiz

  // ko'rinish va "eshitilmagan" hisobi
  const l2 = (await m2.get('/api/radio')).body; assert.equal(l2.messages.length, 1);
  assert.equal(l2.messages[0].from_name, 'Usta Bir'); assert.equal(l2.messages[0].heard, false); assert.equal(l2.messages[0].mine, false); assert.equal(l2.messages[0].dur, 3400);
  assert.equal((await m2.get('/api/radio/badge')).body.count, 1); assert.equal((await owner.get('/api/radio/badge')).body.count, 1);
  assert.equal((await m1.get('/api/radio/badge')).body.count, 0); assert.equal((await m1.get('/api/radio')).body.messages[0].mine, true);

  // eshitish: bayt-bayt bir xil, to'g'ri turi, saqlanmaydi
  const got = await m2.get(`/api/radio/${r1.body.id}`); assert.equal(got.status, 200); assert.equal(got.type, 'audio/mp4'); assert.ok(got.body.equals(mp4()));
  assert.equal(got.headers.get('cache-control'), 'no-store'); assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await m2.get('/api/radio/badge')).body.count, 0); assert.equal((await owner.get('/api/radio/badge')).body.count, 1); // belgi har kimda alohida
  assert.equal((await m1.get('/api/radio/zzzz')).status, 404);

  // bazaga hech narsa yozilmaydi
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name);
  assert.ok(!tables.some((n) => /radio|voice/i.test(n)));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action LIKE '%radio%'").get().c, 0);

  // 29 daqiqadan keyin hali bor, 31 daqiqadan keyin o'chgan
  const realNow = Date.now;
  Date.now = () => realNow() + 29 * 60 * 1000;
  try { assert.equal((await m2.get('/api/radio')).body.messages.length, 1); } finally { Date.now = realNow; }
  Date.now = () => realNow() + 31 * 60 * 1000;
  try {
    assert.equal((await m2.get('/api/radio')).body.messages.length, 0);
    assert.equal((await m2.get(`/api/radio/${r1.body.id}`)).status, 404);
  } finally { Date.now = realNow; }
});

test('ratsiya: tez-tez yuborish cheklanadi (daqiqada 20)', async () => {
  const c = client(); const o = client();
  await o.post('/api/setup', { username: 'own2', full_name: 'Own', password: 'owner-pass-1' }).catch(() => {});
  // bu ikkinchi testda egasi allaqachon bor — mavjud egasi bilan kiramiz
  assert.equal((await c.post('/api/login', { username: 'own', password: 'owner-pass-1' })).status, 200);
  let busy = 0; for (let i = 0; i < 25; i++) { const r = await c.raw('/api/radio?dur=1000', webm()); if (r.status === 429) busy++; }
  assert.ok(busy >= 4, `429 soni: ${busy}`);
  assert.equal((await c.raw('/api/radio?dur=1000', webm())).body.error, 'radio_busy');
});
