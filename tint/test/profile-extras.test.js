'use strict';
// Instagram nomi (har kim o'ziniki) va ob-havo (server orqali, keshlanadi, shahar sozlamada).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');

let base, srv, wx, hits = 0, mode = 'ok';
const owner = { cookie: '' }, m1 = { cookie: '' };
async function call(who, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'tint', 'Content-Type': 'application/json', ...(who.cookie ? { Cookie: who.cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) who.cookie = sc.split(';')[0];
  let json = null; try { json = await res.json(); } catch { /* bo'sh */ }
  return { status: res.status, json };
}
test.before(async () => {
  wx = http.createServer((req, res) => {
    hits++; if (mode === 'down') { res.statusCode = 500; return res.end('x'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ current: { temperature_2m: 18.4, relative_humidity_2m: 41, weather_code: 3, wind_speed_10m: 2.6 }, daily: { temperature_2m_max: [24.2], temperature_2m_min: [9.6] }, q: req.url }));
  });
  await new Promise((r) => wx.listen(0, '127.0.0.1', r)); process.env.WEATHER_URL = `http://127.0.0.1:${wx.address().port}/forecast`;
  const c = createServer({ dbFile: ':memory:' }); srv = c.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${srv.address().port}`;
  await call(owner, 'POST', '/api/setup', { username: 'owner', full_name: 'Owner', password: 'owner-pass-1', lang: 'ru' });
  await call(owner, 'POST', '/api/users', { username: 'usta1', full_name: 'Usta Bir', password: 'usta-pass-1' });
  await call(m1, 'POST', '/api/login', { username: 'usta1', password: 'usta-pass-1' });
});
test.after(() => { srv.close(); wx.close(); delete process.env.WEATHER_URL; });

test('Instagram: har kim o\'ziniki; havola/@/nik normallashadi; noto\'g\'ri rad etiladi', async () => {
  assert.equal((await call(owner, 'GET', '/api/me')).json.user.instagram, '');
  const r = await call(m1, 'PATCH', '/api/me', { instagram: 'https://www.instagram.com/reboot.auto_/?hl=ru' });
  assert.equal(r.json.user.instagram, 'reboot.auto_');
  assert.equal((await call(owner, 'PATCH', '/api/me', { instagram: '@ziyo_tint' })).json.user.instagram, 'ziyo_tint');
  assert.equal((await call(m1, 'GET', '/api/me')).json.user.instagram, 'reboot.auto_'); // ustaniki o'zgarmadi
  assert.equal((await call(m1, 'PATCH', '/api/me', { instagram: 'bad nick!' })).status, 400);
  assert.equal((await call(m1, 'PATCH', '/api/me', { instagram: '' })).json.user.instagram, '');
});

test('ob-havo: serverdan olinadi, 30 daqiqa keshlanadi, shahar o\'zgarsa yangilanadi, xizmat yiqilsa xato bermaydi', async () => {
  const a = (await call(m1, 'GET', '/api/weather')).json.weather;
  assert.deepEqual(a, { city: 'tashkent', temp: 18, code: 3, humidity: 41, wind: 3, tmax: 24, tmin: 10 });
  await call(m1, 'GET', '/api/weather'); assert.equal(hits, 1); // kesh
  assert.equal((await call(m1, 'PUT', '/api/settings', { weather_city: 'samarkand' })).status, 403);
  assert.equal((await call(owner, 'PUT', '/api/settings', { weather_city: 'london' })).status, 400);
  assert.equal((await call(owner, 'PUT', '/api/settings', { weather_city: 'samarkand' })).json.weather_city, 'samarkand');
  assert.equal((await call(m1, 'GET', '/api/weather')).json.weather.city, 'samarkand'); assert.equal(hits, 2);
  await call(owner, 'PUT', '/api/settings', { weather_city: 'bukhara' }); mode = 'down';
  const down = await call(m1, 'GET', '/api/weather'); assert.equal(down.status, 200); assert.equal(down.json.weather, null);
});
