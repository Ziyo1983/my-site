'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/finance');

test('ulushlar sof foydadan olinadi, tushumdan emas', () => {
  // Rulon 30 m = 1 500 000 so'm -> 50 000 so'm/m. 3 m ishlatildi -> 150 000.
  const r = F.calcJob({ revenue: 500_000, filmMm: 3000, costPerM: F.costPerMeter(1_500_000, 30_000), otherExpenses: 20_000, masterBp: 4000 });
  assert.equal(r.filmCost, 150_000);
  assert.equal(r.netProfit, 330_000);          // 500 000 − 150 000 − 20 000
  assert.equal(r.masterShare, 132_000);        // 40% × 330 000 (tushumdan bo'lsa 200 000 bo'lardi)
  assert.equal(r.ownerShare, 198_000);
  assert.equal(r.masterShare + r.ownerShare, r.netProfit);
});

test('yaxlitlashda pul yo\'qolmaydi: usta + egasi = sof foyda', () => {
  for (let net = 1; net < 400; net++) {
    for (const bp of [0, 1, 3333, 3750, 4000, 5000, 6667, 10000]) {
      const r = F.calcJob({ revenue: net, filmMm: 0, costPerM: 0, otherExpenses: 0, masterBp: bp });
      assert.equal(r.masterShare + r.ownerShare, r.netProfit);
      assert.ok(r.masterShare >= 0 && r.ownerShare >= 0);
    }
  }
});

test('zarar: ustaga 0, zarar egasiga', () => {
  const r = F.calcJob({ revenue: 100_000, filmMm: 3000, costPerM: 50_000, otherExpenses: 0, masterBp: 4000 });
  assert.equal(r.netProfit, -50_000);
  assert.equal(r.masterShare, 0);
  assert.equal(r.ownerShare, -50_000);
});

test('tannarx kasr qismli metrda to\'g\'ri yaxlitlanadi', () => {
  const cpm = F.costPerMeter(1_000_000, 30_000); // 33 333.33...
  assert.equal(F.calcJob({ revenue: 0, filmMm: 1500, costPerM: cpm, otherExpenses: 0, masterBp: 0 }).filmCost, 50_000);
});

test('storno barcha summalarni teskari qiladi va yig\'indi saqlanadi', () => {
  const r = F.calcJob({ revenue: 500_000, filmMm: 3000, costPerM: 50_000, otherExpenses: 20_000, masterBp: 4000 });
  const j = { film_mm: 3000, revenue: 500_000, other_expenses: 20_000, film_cost: r.filmCost, net_profit: r.netProfit, master_share: r.masterShare, owner_share: r.ownerShare };
  const n = F.negateJob(j);
  for (const k of Object.keys(j)) assert.equal(n[k] + j[k], 0);
});

test('kirish tekshiruvi', () => {
  assert.equal(F.metersToMm('2,5'), 2500);
  assert.equal(F.metersToMm(1.005), 1005);
  assert.equal(F.metersToMm(-1), null);
  assert.equal(F.metersToMm('abc'), null);
  assert.equal(F.percentToBp('37.5'), 3750);
  assert.equal(F.percentToBp(101), null);
});

test('o\'rtacha tortilgan tannarx', () => {
  // 10 m @ 50 000 bor, 10 m @ 60 000 qo'shildi -> 55 000
  assert.equal(F.weightedCostPerMeter(10_000, 50_000, 10_000, 10 * 60_000), 55_000);
  // bo'sh ombor — yangi narx
  assert.equal(F.weightedCostPerMeter(0, 99, 30_000, 1_500_000), 50_000);
});
