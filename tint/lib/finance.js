'use strict';
// Moliyaviy hisob-kitoblar. Toza funksiyalar: baza yoki vaqtga bog'liq emas.
// Pul — butun so'm (float yo'q). Plyonka — butun millimetr. Foiz — bazis punktlari (100% = 10000).

const MAX_MONEY = 10_000_000_000; // 10 mlrd so'm — kiritishdagi xato himoyasi
const MAX_MM = 1_000_000;         // 1000 metr bitta ishda — albatta xato

// Metr (o'nlik son) -> butun millimetr. Noto'g'ri qiymatda null.
function metersToMm(m) {
  const n = typeof m === 'string' ? Number(m.replace(',', '.')) : m;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000);
}
const mmToMeters = (mm) => mm / 1000;

// Foiz (masalan 40 yoki 37.5) -> bazis punktlari. 0..100 oralig'ida, 2 xonagacha.
function percentToBp(p) {
  const n = typeof p === 'string' ? Number(p.replace(',', '.')) : p;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100);
}

// Rulon narxi va uzunligidan 1 metr tannarxi.
function costPerMeter(rollPrice, rollLengthMm) {
  return rollPrice / (rollLengthMm / 1000);
}

// Bitta ish hisobi. Ulushlar FAQAT sof foydadan olinadi: sof foyda = tushum − plyonka tannarxi − boshqa xarajat.
//  - usta ulushi = sof foyda × usta foizi (butun so'mga yaxlitlanadi)
//  - egasi ulushi = sof foyda − usta ulushi (qoldiq: yig'indi doim aniq sof foydaga teng)
//  - sof foyda <= 0 bo'lsa: ustaga 0, zarar to'liq egasiga
// filmCost berilsa (bir nechta plyonka: har birining tannarxi yig'indisi) — shu ishlatiladi, aks holda filmMm × costPerM.
function calcJob({ revenue, filmMm, costPerM, otherExpenses, masterBp, filmCost: given }) {
  const filmCost = given !== undefined ? given : Math.round((filmMm * costPerM) / 1000);
  const netProfit = revenue - filmCost - otherExpenses;
  const masterShare = netProfit > 0 ? Math.floor((netProfit * masterBp + 5000) / 10000) : 0;
  const ownerShare = netProfit - masterShare;
  return { filmCost, netProfit, masterShare, ownerShare };
}

// Ishni bekor qilish (storno): barcha summalar teskari ishora bilan.
function negateJob(j) {
  return {
    ...j,
    film_mm: -j.film_mm, revenue: -j.revenue, other_expenses: -j.other_expenses,
    film_cost: -j.film_cost, net_profit: -j.net_profit,
    master_share: -j.master_share, owner_share: -j.owner_share,
  };
}

// Yangi kirimdan keyin o'rtacha tortilgan (weighted average) 1 metr tannarxi.
function weightedCostPerMeter(stockMm, oldCpm, addedMm, addedValue) {
  const oldValue = (stockMm / 1000) * oldCpm;
  const totalM = (stockMm + addedMm) / 1000;
  return totalM > 0 ? (oldValue + addedValue) / totalM : oldCpm;
}

module.exports = {
  MAX_MONEY, MAX_MM, metersToMm, mmToMeters, percentToBp,
  costPerMeter, calcJob, negateJob, weightedCostPerMeter,
};
