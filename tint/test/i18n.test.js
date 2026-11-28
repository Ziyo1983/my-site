'use strict';
// Tarjimalar to'liqligi: kodda ishlatilgan har bir kalit uchala tilda bor va {parametrlar} mos keladi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = {};
require('../public/i18n.js');
const I = global.window.I18N;
const pub = (f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8');
const code = ['app.js', 'views.js', 'views2.js', 'ui.js'].map(pub).join('\n');
const api = fs.readFileSync(path.join(__dirname, '../lib/api.js'), 'utf8');

test('uchala tilda kalitlar bir xil', () => {
  const ru = Object.keys(I.ru).sort();
  assert.deepEqual(Object.keys(I.uz).sort(), ru); assert.deepEqual(Object.keys(I.en).sort(), ru);
});

test('{parametrlar} barcha tillarda mos', () => {
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  for (const k of Object.keys(I.ru)) for (const l of ['uz', 'en']) assert.equal(ph(I[l][k]), ph(I.ru[k]), `${l}:${k}`);
});

test('kodda ishlatilgan har bir t(\'kalit\') mavjud', () => {
  const used = new Set([...code.matchAll(/\bt\('([a-z_]+(?:\.[a-z_]+)*)'/g)].map((m) => m[1]));
  for (const k of ['add.no_tint', 'add.no_film', 'master.default', 'master.personal']) used.add(k); // ternary ichida
  for (const k of used) assert.ok(k in I.ru, `yo'q kalit: ${k}`);
});

test('dinamik kalit oilalari to\'liq', () => {
  for (const id of ['home', 'jobs', 'add', 'stock', 'reports', 'more', 'masters', 'settings', 'audit', 'profile']) assert.ok(I.ru['nav.' + id], 'nav.' + id);
  for (const p of ['today', 'week', 'month', 'all', 'custom']) assert.ok(I.ru['range.' + p], p);
  for (const g of ['day', 'week', 'month']) assert.ok(I.ru['g.' + g]);
  for (const x of ['auto', 'light', 'dark']) assert.ok(I.ru['theme.' + x]); for (const r of ['owner', 'master']) assert.ok(I.ru['role.' + r]);
});

test('serverning barcha xato kodlari va maydonlari tarjima qilingan', () => {
  const codes = new Set([...api.matchAll(/HttpError\(\d+, '([a-z_]+)'/g)].map((m) => m[1]));
  ['bad_json', 'too_large', 'csrf', 'unauthorized', 'server_error', 'conflict', 'network', 'session_expired'].forEach((c) => codes.add(c));
  for (const c of codes) assert.ok(I.ru['err.' + c], `err.${c}`);
  const fields = new Set([...api.matchAll(/(?:bad\(|num\([^,]+, |text\([^,]+, )'([a-z_]+)'/g)].map((m) => m[1]));
  for (const f of fields) assert.ok(I.ru['f.' + f], `f.${f}`);
});

test('oynalar ro\'yxati: server kalitlari tarjima qilingan va interfeysdagi ro\'yxat bilan bir xil', () => {
  const { WINDOW_KEYS } = require('../lib/api');
  for (const k of WINDOW_KEYS) assert.ok(I.ru['win.' + k], `win.${k}`);
  const ui = pub('views.js').match(/const WIN_KEYS = \[([^\]]+)\]/)[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(ui, WINDOW_KEYS);
});

test('jurnal harakatlari tarjima qilingan', () => {
  const actions = new Set([...api.matchAll(/audit\(ctx, '([a-z_]+)'/g)].map((m) => m[1]));
  for (const a of actions) assert.ok(I.ru['a.' + a], `a.${a}`);
});
