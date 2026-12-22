'use strict';
// Mijozlarga eslatma: oxirgi tashrifdan N kun o'tgan mijozlar ro'yxati va egasiga kunlik xabar (push + Telegram).
// Mijozga xabarni inson yuboradi (qo'ng'iroq / SMS / Telegram havolasi) — avtomatik SMS-shlyuz ishlatilmaydi.
const { getSetting, setSetting } = require('./db');
const PUSH = require('./push');
const TG = require('./telegram');

const days = (db) => { const n = Number(getSetting(db, 'rem_days') || 0); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };

// Mijoz + oxirgi (bekor qilinmagan) ish sanasi, tashrif soni va oxirgi surat. Faqat telefoni bor mijozlar.
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const CLIENT_FROM = `FROM (
  SELECT c.id, c.phone, c.name, c.tg, c.note, c.reminded_at, c.created_at,
    (SELECT COUNT(*) FROM jobs j WHERE j.client_id = c.id AND j.kind = 'work' AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of = j.id)) AS visits,
    (SELECT MAX(j.work_date) FROM jobs j WHERE j.client_id = c.id AND j.kind = 'work' AND NOT EXISTS (SELECT 1 FROM jobs r WHERE r.reversal_of = j.id)) AS last_visit,
    (SELECT p.id FROM job_photos p JOIN jobs j ON j.id = p.job_id WHERE j.client_id = c.id ORDER BY j.work_date DESC, j.id DESC LIMIT 1) AS last_photo,
    (SELECT j.tint_name FROM jobs j WHERE j.client_id = c.id AND j.kind = 'work' ORDER BY j.work_date DESC, j.id DESC LIMIT 1) AS last_tint,
    (SELECT f.name FROM jobs j JOIN films f ON f.id = j.film_id WHERE j.client_id = c.id AND j.kind = 'work' AND f.system = 0 ORDER BY j.work_date DESC, j.id DESC LIMIT 1) AS last_film
  FROM clients c) x`;

// Eslatish vaqti kelganmi: oxirgi tashrifdan >= N kun va undan keyin hali eslatilmagan
function dueWhere(db, today) {
  const n = days(db);
  if (!n) return { sql: '0', args: [] };
  return { sql: "x.visits > 0 AND x.last_visit <= ? AND (x.reminded_at IS NULL OR substr(x.reminded_at, 1, 10) < x.last_visit)", args: [addDays(today, -n)] };
}

const MSG = {
  ru: { title: 'Пора напомнить клиентам', body: (n) => `Клиентов к напоминанию: ${n}. Откройте «Ещё → Клиенты».` },
  uz: { title: 'Mijozlarga eslatish vaqti', body: (n) => `Eslatiladigan mijozlar: ${n}. «Yana → Mijozlar» ni oching.` },
  en: { title: 'Time to remind clients', body: (n) => `Clients to remind: ${n}. Open “More → Clients”.` },
};

// Har daqiqada chaqiriladi: mahalliy 10:00 dan keyin kuniga bir marta
async function tick(db, { now = new Date() } = {}) {
  if (!days(db)) return 0;
  const { date, hour } = TG.localNow(db, now);
  if (hour < 10 || getSetting(db, 'rem_last') === date) return 0;
  setSetting(db, 'rem_last', date);
  const w = dueWhere(db, date);
  const n = db.prepare(`SELECT COUNT(*) c ${CLIENT_FROM} WHERE ${w.sql}`).get(...w.args).c;
  if (!n) return 0;
  const owners = db.prepare("SELECT id, lang FROM users WHERE role='owner' AND active=1 AND deleted_at IS NULL").all();
  for (const o of owners) { const L = MSG[o.lang] || MSG.ru; PUSH.notifyUser(db, o.id, { title: L.title, body: L.body(n), url: '/#/clients', tag: 'reminders' }).catch(() => {}); }
  const c = TG.config(db);
  if (TG.ready(c)) { const L = MSG[owners[0]?.lang] || MSG.ru; TG.enqueue(db, 'text', { text: `🔔 ${L.title}\n${L.body(n)}` }); }
  return n;
}

function start(db) {
  const t = setInterval(() => tick(db).catch((e) => console.error('reminders tick:', e.message)), 60000);
  t.unref();
  return { stop: () => clearInterval(t) };
}

module.exports = { days, addDays, CLIENT_FROM, dueWhere, tick, start };
