'use strict';
// Namuna (demo) ma'lumotlar: ilovaning ko'rinishini ko'rish uchun. HAQIQIY EMAS — barcha ism, narx va raqamlar o'ylab topilgan.
// Ishlatish (yangi, bo'sh bazada): DATA_DIR=/tmp/tint-demo node server.js   keyin boshqa terminalda:
//   node scripts/demo-seed.js http://127.0.0.1:3000
// Kirish: owner / demo-owner-1 (egasi), muhammad / demo-usta-1, abdurahim / demo-usta-2 (ustalar).
const base = process.argv[2] || 'http://127.0.0.1:3000';
let cookie = '';
async function api(method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${JSON.stringify(j)}`);
  return j;
}
const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
(async () => {
  await api('POST', '/api/setup', { username: 'owner', full_name: 'Ziyobek (namuna)', password: 'demo-owner-1', lang: 'ru' });
  const films = {};
  for (const [name, kind, w, price, rolls] of [['Carbon 35%', 'Carbon', 1520, 1800000, 2], ['Ceramic IR 50%', 'Ceramic', 1520, 3200000, 1], ['Atermal 70%', 'Atermal', 1520, 4100000, 1], ['PPF Clear', 'PPF', 1520, 9500000, 1]]) {
    films[name] = (await api('POST', '/api/films', { name, kind, width_mm: w, roll_length_m: 30, roll_price: price, rolls })).film.id;
  }
  const m1 = (await api('POST', '/api/users', { username: 'muhammad', full_name: 'Мухаммад', password: 'demo-usta-1' })).user.id;
  const m2 = (await api('POST', '/api/users', { username: 'abdurahim', full_name: 'Абдурахим', password: 'demo-usta-2' })).user.id;
  const tints = (await api('GET', '/api/meta')).tint_types;
  const T = (n) => tints.find((x) => x.name === n)?.id || tints[0].id;
  const cars = ['Chevrolet Malibu', 'BYD Han', 'Kia K5', 'Chevrolet Tracker', 'Hyundai Sonata', 'BYD Song Plus', 'Chevrolet Gentra', 'Tesla Model 3', 'Kia Sportage', 'Toyota Camry'];
  const jobs = [];
  for (let i = 0; i < 24; i++) {
    const f = ['Carbon 35%', 'Ceramic IR 50%', 'Atermal 70%', 'PPF Clear'][i % 4];
    jobs.push({ master_id: i % 3 ? m1 : m2, work_date: day(Math.floor(i * 1.2)), tint_type_id: T(i % 2 ? "To'liq tonirovka" : 'Old oyna'), film_id: films[f], film_m: f === 'PPF Clear' ? 4.5 : 3.2 + (i % 3) * 0.4,
      revenue: f === 'PPF Clear' ? 4500000 : 700000 + (i % 5) * 150000, car: cars[i % cars.length], pay_method: ['cash', 'card', 'transfer'][i % 3],
      ...(i === 3 ? { paid_amount: 400000, client_name: 'Aziz (namuna)', client_phone: '+998901112233' } : {}), ...(i === 7 ? { paid_amount: 0, client_name: 'Dilshod (namuna)', client_phone: '+998935556677' } : {}) });
  }
  for (const j of jobs) await api('POST', '/api/jobs', j);
  await api('POST', '/api/expenses', { spent_on: day(2), category: 'rent', amount: 3000000, note: 'Ijara (namuna)', repeat: true });
  await api('POST', '/api/expenses', { spent_on: day(5), category: 'ads', amount: 500000, note: 'Instagram reklama (namuna)' });
  await api('POST', '/api/expenses', { spent_on: day(9), category: 'supplies', amount: 220000, note: 'Maishiy buyumlar (namuna)' });
  // brak: ustadan
  const m1c = { cookie }; // egasi sessiyasi
  await api('POST', '/api/defects', { master_id: m1, film_id: films['Carbon 35%'], film_m: 0.6, w_cm: 60, h_cm: 45, car: 'BYD Han', reason: 'Burilib qoldi (namuna)' });
  void m1c;
  console.log('Namuna ma\'lumotlar tayyor. Egasi: owner / demo-owner-1');
})().catch((e) => { console.error(e.message); process.exit(1); });
