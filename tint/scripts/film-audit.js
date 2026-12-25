'use strict';
// Faqat O'QISH: kv.m rejimida plyonka eni 1 m (1000 mm) bo'lmagan plyonkalar va ular bo'yicha ishlar.
// Ishga tushirish: DATA_DIR=/var/lib/tint node scripts/film-audit.js
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const db = new DatabaseSync(path.join(dir, 'app.db'), { readOnly: true });
const get = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
const unit = get('film_unit') === 'm2' ? 'kv.m' : 'metr';
console.log(`Rejim: ${unit}; zahira: ${get('film_waste_pct') ?? '10'}%\n`);
const fmt = (n) => Math.round(n).toLocaleString('ru-RU');
let totalCost = 0, totalGap = 0; const perMaster = new Map();
for (const f of db.prepare('SELECT id,name,width_mm,stock_mm,cost_per_m FROM films ORDER BY name').all()) {
  const jobs = db.prepare("SELECT j.id, j.master_id, u.full_name AS mname, j.film_mm, j.film_cost, j.master_bp FROM jobs j JOIN users u ON u.id=j.master_id WHERE j.film_id=? AND j.kind='work' AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.kind='reversal' AND r.reversal_of=j.id)").all(f.id)
    .map((j) => ({ ...j, extra: 0 }));
  const extras = db.prepare("SELECT e.film_mm, e.cost, j.master_id, u.full_name AS mname, j.master_bp FROM job_extra_films e JOIN jobs j ON j.id=e.job_id JOIN users u ON u.id=j.master_id WHERE e.film_id=? AND j.kind='work'").all(f.id);
  const n = jobs.length + extras.length; const mm = jobs.reduce((s, j) => s + j.film_mm, 0) + extras.reduce((s, j) => s + j.film_mm, 0);
  const cost = jobs.reduce((s, j) => s + j.film_cost, 0) + extras.reduce((s, j) => s + j.cost, 0);
  const odd = f.width_mm !== 1000;
  console.log(`${odd && unit === 'kv.m' ? '!! ' : '   '}${f.name}: eni ${f.width_mm} mm, qoldiq ${(f.stock_mm / 1000).toFixed(2)}, narx/birlik ${fmt(f.cost_per_m)}, ishlar ${n}, sarf ${(mm / 1000).toFixed(2)}, tannarx ${fmt(cost)}`);
  if (odd && unit === 'kv.m' && n) {
    // Agar har bir sarf avtomatik (yuza / eni) hisoblangan bo'lsa — haqiqiy sarf = yozilgan × eni(m). Bu YUQORI CHEGARA.
    const k = f.width_mm / 1000; const gap = cost * (k - 1); totalCost += cost; totalGap += gap;
    for (const j of [...jobs, ...extras]) { const g = (j.film_cost ?? j.cost) * (k - 1); const m = perMaster.get(j.mname) || { gap: 0, share: 0, n: 0 }; m.gap += g; m.share += g * (j.master_bp / 10000); m.n += 1; perMaster.set(j.mname, m); }
  }
}
if (totalGap) {
  console.log(`\nTannarx kam yozilgan bo'lishi mumkin (yuqori chegara): ${fmt(totalGap)} so'm`);
  for (const [name, m] of perMaster) console.log(`  ${name}: ishlar ${m.n}, ortiqcha foyda ~${fmt(m.gap)}, ustaga ortiqcha ulush ~${fmt(m.share)}`);
} else console.log('\nMuammoli plyonka topilmadi.');
