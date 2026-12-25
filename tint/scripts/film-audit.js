'use strict';
// Faqat O'QISH. Plyonka sarfi noto'g'ri yozilgan (kamaytirilgan) ishlarni qidiradi.
// Ish yozuvida faqat mashina bazasidan tanlangan oynalar o'lchami saqlanadi (windows). Shu o'lchamlardan kutilgan sarf hisoblanadi:
//   kutilgan = Σ(eni × bo'yi) × (1 + zahira%) [kv.m rejimida]   yoki   / plyonka eni [metr rejimida]
// Yozilgan sarf kutilganning 90% idan kam bo'lsa — shubhali (ustama o'lchamlar sarfni faqat oshiradi, shuning uchun bu ishonchli belgi).
// Ishga tushirish: DATA_DIR=/var/lib/tint node --disable-warning=ExperimentalWarning scripts/film-audit.js
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const db = new DatabaseSync(path.join(dir, 'app.db'), { readOnly: true });
const get = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
const m2 = get('film_unit') === 'm2'; const waste = Number(get('film_waste_pct') ?? 10) || 0;
const fmt = (n) => Math.round(n).toLocaleString('ru-RU');
console.log(`Rejim: ${m2 ? 'kv.m' : 'metr'}; zahira: ${waste}%\n`);

console.log('Plyonkalar (eni mm):');
for (const f of db.prepare('SELECT id,name,width_mm,stock_mm,cost_per_m FROM films ORDER BY name').all()) {
  console.log(`  ${m2 && f.width_mm !== 1000 ? '!! ' : '   '}${f.name}: eni ${f.width_mm} mm, qoldiq ${(f.stock_mm / 1000).toFixed(2)}, narx ${fmt(f.cost_per_m)}`);
}

const jobs = db.prepare(`SELECT j.id, j.work_date, j.car, j.windows, j.film_mm, j.film_cost, j.film_cost_per_m, j.master_bp, j.master_share, j.net_profit, u.full_name AS mname, f.width_mm, f.name AS fname
  FROM jobs j JOIN users u ON u.id=j.master_id JOIN films f ON f.id=j.film_id
  WHERE j.kind='work' AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.kind='reversal' AND r.reversal_of=j.id) ORDER BY j.id`).all();
let checked = 0; const bad = []; const per = new Map();
for (const j of jobs) {
  let w = []; try { w = JSON.parse(j.windows || '[]'); } catch { /* bo'sh */ }
  const area = w.reduce((s, x) => s + (x.w_cm && x.h_cm ? (x.w_cm * x.h_cm) / 10000 : 0), 0);
  if (area <= 0) continue; checked += 1;
  const expected = (area * (1 + waste / 100)) / (m2 ? 1 : j.width_mm / 1000); const actual = j.film_mm / 1000;
  if (actual >= expected * 0.9) continue;
  const lackCost = (expected - actual) * j.film_cost_per_m; const lackShare = lackCost * (j.master_bp / 10000);
  bad.push({ ...j, expected, actual, lackCost, lackShare });
  const m = per.get(j.mname) || { n: 0, cost: 0, share: 0 }; m.n += 1; m.cost += lackCost; m.share += lackShare; per.set(j.mname, m);
}
console.log(`\nJami ishlar: ${jobs.length}; o'lchami saqlanganlari (tekshirildi): ${checked}; shubhali: ${bad.length}`);
for (const j of bad) console.log(`  #${j.id} ${j.work_date} ${j.mname} ${j.car || ''} [${j.fname}]: yozilgan ${j.actual.toFixed(2)}, kutilgan >= ${j.expected.toFixed(2)}, tannarx kam ~${fmt(j.lackCost)}, ustaga ortiqcha ~${fmt(j.lackShare)}`);
if (bad.length) {
  console.log('\nUstalar bo\'yicha (taxminiy, faqat tekshirilgan ishlar):');
  for (const [name, m] of per) console.log(`  ${name}: ishlar ${m.n}, tannarx kam ~${fmt(m.cost)}, ustaga ortiqcha ulush ~${fmt(m.share)}`);
}
// Eni 1000 mm bo'lmagan plyonkalar (kv.m rejimida eski kod sarfni eniga bo'lib kamaytirgan): yuqori chegara baho
if (m2) {
  const odd = jobs.filter((j) => j.width_mm !== 1000);
  if (odd.length) {
    console.log(`\nEni 1000 mm bo'lmagan plyonkalar bilan ishlar: ${odd.length}`);
    let lack = 0, share = 0;
    for (const j of odd) { const l = j.film_cost * (j.width_mm / 1000 - 1); const sh = l * (j.master_bp / 10000); lack += l; share += sh; console.log(`  #${j.id} ${j.work_date} ${j.mname} ${j.car || ''} [${j.fname}, eni ${j.width_mm}]: sarf ${(j.film_mm / 1000).toFixed(2)}, tannarx ${fmt(j.film_cost)}, kam bo'lishi mumkin ~${fmt(l)}, ustaga ortiqcha ~${fmt(sh)}`); }
    console.log(`  Jami (yuqori chegara): tannarx kam ~${fmt(lack)}, ustalarga ortiqcha ~${fmt(share)}`);
  }
}
// Hamma ishlar ro'yxati — ustalar bilan solishtirish uchun
console.log('\nBarcha ishlar (id sana usta mashina [plyonka] sarf tannarx daromad):');
for (const j of jobs) console.log(`  #${j.id} ${j.work_date} ${j.mname} ${j.car || ''} [${j.fname}] ${(j.film_mm / 1000).toFixed(2)} ${fmt(j.film_cost)} ${fmt(j.net_profit + j.film_cost)}`);
console.log(`\nEslatma: o'lchami saqlanmagan ishlar (${jobs.length - checked}) tekshirilmadi.`);
