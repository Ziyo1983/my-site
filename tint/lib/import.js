'use strict';
// Plyonka ro'yxatini matndan o'qish. Qo'llab-quvvatlanadigan ikki ko'rinish:
//  1) "Ombor" ilovasi bloklari:  Nom / birlik (kv.m yoki m) / holat / Ishlatilgan: X / Qoldi: A / B kv.m / N% qoldi
//  2) Oddiy qatorlar:  Nom; qoldiq; jami [; birlik]
// Faqat tahlil qiladi (bazaga yozmaydi) — shuning uchun sinash oson.

const toNum = (s) => Number(String(s).replace(/\s/g, '').replace(',', '.'));
const UNIT_LINE = /^(kv\.?\s*m|sq\.?\s*m|m2|m²|кв\.?\s*м|м2|m|м)$/i;
const isArea = (u) => /^(kv|sq|кв|m2|m²|м2)/i.test(u.trim());
const STATUS_LINE = /^(✅|⚠|🔴|🟢|🟡|🟠)|^(normal|kam|juda kam)\b/i;
const USED_LINE = /^ishlatilgan:\s*([\d\s.,]+)/i;
const LEFT_LINE = /^qoldi:\s*([\d.,]+)\s*\/\s*([\d.,]+)/i;
const PERCENT_LINE = /^\d+([.,]\d+)?\s*%/;
const PLAIN_LINE = /^(.+?)\s*[;|\t]\s*([\d.,]+)\s*[;/|\t]\s*([\d.,]+)(?:\s*[;|\t]?\s*(kv\.?\s*m|sq\.?\s*m|m2|m²|кв\.?\s*м|м2|m|м))?\s*$/i;

function parseFilmList(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/ /g, ' ').trim()).filter(Boolean);
  const raw = [];
  let lastText = null; let cur = null;
  for (const line of lines) {
    let m;
    if (UNIT_LINE.test(line)) { if (lastText) { cur = { name: lastText, unit: isArea(line) ? 'm2' : 'm', used: 0 }; lastText = null; } continue; }
    if (STATUS_LINE.test(line) || PERCENT_LINE.test(line)) continue;
    if ((m = line.match(USED_LINE))) { if (cur) cur.used = toNum(m[1]); continue; }
    if ((m = line.match(LEFT_LINE))) { if (cur) { cur.stock = toNum(m[1]); cur.total = toNum(m[2]); raw.push(cur); cur = null; } continue; }
    if ((m = line.match(PLAIN_LINE))) { raw.push({ name: m[1], unit: m[4] ? (isArea(m[4]) ? 'm2' : 'm') : 'm2', used: 0, stock: toNum(m[2]), total: toNum(m[3]) }); lastText = null; continue; }
    lastText = line; // keyingi qatorda birlik chiqsa — bu nom
  }
  const items = []; const rejected = [];
  for (const r of raw) {
    const name = r.name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name || !Number.isFinite(r.stock) || !Number.isFinite(r.total) || r.stock < 0 || r.total <= 0) { rejected.push(name || '?'); continue; }
    const total = Math.max(r.total, r.stock); // qoldiq jamidan oshmasin
    items.push({ name, unit: r.unit, used: Number.isFinite(r.used) ? r.used : 0, stock: Math.round(r.stock * 1000) / 1000, total: Math.round(total * 1000) / 1000 });
  }
  return { items, rejected };
}

module.exports = { parseFilmList };
