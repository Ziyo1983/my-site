// Статистика посещений: события уходят в Google Таблицу владельца через Apps Script (см. tools/ANALYTICS.md).
// Пока STORE.analytics.url пуст, ничего не отправляется. Пароли и токены здесь не нужны.
import { STORE } from './config.js';
import { tg } from './telegram.js';

const url = () => (STORE.analytics && STORE.analytics.url) || '';
export const analyticsOn = () => !!url();

// Постоянный номер посетителя: Telegram ID, а вне Telegram — случайный, сохранённый на устройстве.
function visitorId() {
  const u = tg.user();
  if (u && u.id) return String(u.id);
  try {
    let a = localStorage.getItem('autobox:aid');
    if (!a) { a = 'web-' + Math.random().toString(36).slice(2, 10); localStorage.setItem('autobox:aid', a); }
    return a;
  } catch { return 'web-anon'; }
}

// Заход в магазин: один раз за открытие. Из адреса берём только маршрут (#/…), без служебных данных Telegram.
export function trackOpen() {
  try { if (sessionStorage.getItem('autobox:opened')) return; sessionStorage.setItem('autobox:opened', '1'); } catch { /* без sessionStorage считаем как есть */ }
  track('app_open', { title: /^#\//.test(location.hash) ? location.hash : '#/' });
}

const lastSent = new Map(); // защита от дублей: тот же товар не чаще раза в минуту

export function track(event, data = {}) {
  const endpoint = url();
  if (!endpoint) return;
  if (!tg.inTelegram && !STORE.analytics.web) return; // с обычных сайтов статистику не пишем
  if ((STORE.analytics.ignoreIds || []).includes(visitorId())) return; // свои заходы не считаем
  if (event === 'product_view') {
    const prev = lastSent.get(data.pid);
    if (prev && Date.now() - prev < 60000) return;
    lastSent.set(data.pid, Date.now());
  }
  const u = tg.user() || {};
  const body = JSON.stringify({ e: event, uid: visitorId(), name: u.name || '', user: u.username || '', ...data });
  try {
    // text/plain — «простой» запрос без предварительной проверки; ответ нам не нужен
    fetch(endpoint, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }).catch(() => {});
  } catch { /* статистика никогда не должна ломать магазин */ }
}
