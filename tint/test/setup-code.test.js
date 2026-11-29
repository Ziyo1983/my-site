'use strict';
// SETUP_CODE: ochiq serverda kod bilmagan kishi egasi bo'la olmaydi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

test('SETUP_CODE o\'rnatilgan bo\'lsa — kodsiz yoki noto\'g\'ri kod bilan egasi yaratib bo\'lmaydi', async () => {
  process.env.SETUP_CODE = 'kod-1234-abcd-5678';
  const { server } = createServer({ dbFile: ':memory:' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (b) => fetch(base + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint' }, body: JSON.stringify({ username: 'owner', full_name: 'O', password: 'owner-pass-1', ...b }) });
  try {
    assert.equal((await (await fetch(base + '/api/status')).json()).setup_code_required, true);
    assert.equal((await post({})).status, 403);
    assert.equal((await post({ setup_code: 'xato' })).status, 403);
    assert.equal((await (await fetch(base + '/api/status')).json()).setup_needed, true, 'hali egasi yaratilmagan');
    assert.equal((await post({ setup_code: 'kod-1234-abcd-5678' })).status, 200);
    assert.equal((await post({ setup_code: 'kod-1234-abcd-5678', username: 'second' })).status, 409);
    // qayta-qayta taxmin qilish cheklanadi
    const { server: s2 } = createServer({ dbFile: ':memory:' }); await new Promise((r) => s2.listen(0, '127.0.0.1', r));
    const b2 = `http://127.0.0.1:${s2.address().port}`; let last;
    for (let i = 0; i < 7; i++) last = await fetch(b2 + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint' }, body: JSON.stringify({ username: 'owner', full_name: 'O', password: 'owner-pass-1', setup_code: 'x' + i }) });
    assert.equal(last.status, 429); s2.close();
  } finally { delete process.env.SETUP_CODE; server.close(); }
});
