// AUTOBOX — админ-панель магазина в Google Таблице: товары, категории, настройки, заказы и статистика.
// Вставьте код в Apps Script ЭТОЙ таблицы (Расширения → Apps Script), запустите setup, затем «Развернуть → Веб-приложение». См. ADMIN.md.
// Токены и пароли здесь не нужны.

const TZ = 'Asia/Tashkent';
const IGNORE_IDS = ['299865609']; // Telegram ID в кавычках, чьи заходы не считать (ни в «События», ни в счётчике просмотров): ['123456789']
const OWNER_CHAT_ID = '299865609'; // кому слать уведомления о заказах (ваш Telegram ID — не секрет). Токен бота хранится в «Свойствах скрипта» (BOT_TOKEN), не в коде
const CACHE_SEC = 60;  // каталог кэшируется на минуту: правка в таблице видна в магазине через ~1 минуту

const P_HEAD = ['ID', 'Название', 'Категория', 'Цена', 'Остаток', 'Краткое', 'Описание', 'Характеристики', 'Фото', 'Бренд',
  'Витрина', 'Подпись витрины', 'Фото целиком', 'Показывать', 'Старая цена', 'Метка', 'Вид', 'Цвет', 'Популярность'];
const C_HEAD = ['ID', 'Название', 'Обложка', 'Порядок'];
const S_HEAD = ['Ключ', 'Значение'];
const O_HEAD = ['Номер', 'Время', 'Статус', 'Имя', 'Телефон', 'Способ', 'Город', 'Адрес / пункт', 'Комментарий', 'Состав', 'Сумма', 'Канал', 'Telegram'];
const E_HEAD = ['Время', 'Событие', 'ID', 'Имя', 'Username', 'Товар ID', 'Товар', 'Кол-во', 'Сумма', 'Страница'];
const STATUSES = ['новый', 'подтверждён', 'выдан', 'отменён'];
const EVENTS = { app_open: 'Зашёл в магазин', product_view: 'Открыл товар', cart_add: 'В корзину', order: 'Заказ', link_click: 'Нажал ссылку' };
const BADGES = { 'хит': 'hit', 'новинка': 'new', 'скидка': 'sale' };

// ---------- чистая логика: строки таблицы → каталог (проверяется тестом в Node) ----------
const yes_ = (v) => /^(да|yes|y|true|1|\+|✓)$/i.test(String(v == null ? '' : v).trim());
const no_ = (v) => /^(нет|no|n|false|0|-|—)$/i.test(String(v == null ? '' : v).trim());
const str_ = (v) => String(v == null ? '' : v).trim();
function num_(v) { // "150 000", "150000 сум", 150000 → число; пусто/мусор → null
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = str_(v).replace(/[\s ]/g, '').replace(/сум$/i, '').replace(',', '.');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
function photo_(u) { // ссылка Google Диска → прямая картинка; остальное как есть
  u = str_(u);
  const m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/);
  return m ? 'https://lh3.googleusercontent.com/d/' + m[1] : u;
}
function specs_(v) { // "Размер: 40 × 40 см | Назначение: салон" → [["Размер","40 × 40 см"],…]
  return str_(v).split('|').map((x) => x.trim()).filter(Boolean).map((x) => {
    const i = x.indexOf(':');
    return i < 0 ? null : [x.slice(0, i).trim(), x.slice(i + 1).trim()];
  }).filter((x) => x && x[0] && x[1]);
}
// rows — массив массивов (первая строка — заголовки). Порядок колонок не важен: ищем по названию.
function objects_(rows) {
  if (!rows || !rows.length) return [];
  const head = rows[0].map(str_);
  return rows.slice(1).map((r) => { const o = {}; head.forEach((h, i) => { if (h) o[h] = r[i]; }); return o; });
}
function rowsToCatalog_(t) {
  const categories = objects_(t.categories).filter((r) => str_(r['ID']) && str_(r['Название']))
    .map((r, i) => ({ id: str_(r['ID']), title: str_(r['Название']), short: str_(r['Название']), cover: str_(r['Обложка']), ord: num_(r['Порядок']) == null ? 1000 + i : num_(r['Порядок']) }))
    .sort((a, b) => a.ord - b.ord).map(({ ord, ...c }) => c);
  const catIds = new Set(categories.map((c) => c.id));
  const catNames = {}; categories.forEach((c) => { catNames[c.title.toLowerCase()] = c.id; });
  const seen = new Set();
  const products = [];
  objects_(t.products).forEach((r, idx) => {
    const id = str_(r['ID']), title = str_(r['Название']);
    if (!id || !title || seen.has(id)) return;
    if (no_(r['Показывать'])) return;
    const cat = str_(r['Категория']);
    const categoryId = catIds.has(cat) ? cat : catNames[cat.toLowerCase()];
    if (!categoryId) return; // товар без существующей категории не показываем
    seen.add(id);
    const price = num_(r['Цена']);
    const stock = num_(r['Остаток']);
    const images = str_(r['Фото']).split(/[,\n;]/).map(photo_).filter(Boolean);
    const badge = BADGES[str_(r['Метка']).toLowerCase()] || null;
    const old = num_(r['Старая цена']);
    const brand = str_(r['Бренд']);
    // createdAt: чем ниже строка в таблице, тем новее товар
    const p = {
      id, title, categoryId,
      art: str_(r['Вид']) || 'organizer', tint: str_(r['Цвет']) || 'grey',
      short: str_(r['Краткое']), description: str_(r['Описание']), specs: specs_(r['Характеристики']),
      images, price: price == null ? null : price, oldPrice: old && price != null && old > price ? old : null,
      badge, popularity: num_(r['Популярность']) == null ? 40 : num_(r['Популярность']),
      createdAt: new Date(Date.UTC(2026, 0, 1) + idx * 60000).toISOString(), stock: stock == null ? 0 : Math.max(0, stock), tags: [], priceFinal: true,
    };
    if (brand) p.brand = brand;
    const sv = str_(r['Витрина']);
    products.push({ p, show: yes_(sv) || num_(sv) != null, pos: num_(sv) == null ? 1e6 + idx : num_(sv), kicker: str_(r['Подпись витрины']), fit: yes_(r['Фото целиком']) });
  });
  // «Витрина»: число = место на витрине (1, 2, 3…), «да» = в конце по порядку таблицы
  const featured = products.filter((x) => x.show).sort((a, b) => a.pos - b.pos).map((x) => { const f = { id: x.p.id, kicker: x.kicker }; if (x.fit) f.fit = 'contain'; return f; });
  // иконки категорий берём по умолчанию из магазина (поле icon задаётся в коде)
  return { products: products.map((x) => x.p), categories, featured, settings: settings_(t.settings) };
}
function settings_(rows) {
  const s = {};
  (rows || []).slice(1).forEach((r) => { const k = str_(r[0]); if (k) s[k] = str_(r[1]); });
  const out = {};
  const c = {}; ['phone', 'phoneHref', 'telegram', 'addressLine', 'instagram', 'hours', 'address'].forEach((k) => { if (s[k]) c[k] = s[k]; });
  if (Object.keys(c).length) out.contacts = c;
  if (s.cities) out.cities = s.cities.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  if (s.pickupPoints) out.pickupPoints = s.pickupPoints.split(/\n|;/).map((x) => x.trim()).filter(Boolean);
  if (s.deliveryNote || s.deliveryFee) out.delivery = { fee: num_(s.deliveryFee), note: s.deliveryNote || '' };
  return out;
}

// Сколько всего было просмотров у каждого товара за всё время: { 'id-товара': число }. rows — данные листа «События» с заголовками.
// Заходы из ignore (свои) не считаются. Один человек, открывший товар несколько раз, даёт несколько просмотров.
function viewsFromEvents_(rows, ignore) {
  const out = {};
  objects_(rows).forEach((r) => {
    if (str_(r['Событие']) !== 'Открыл товар') return;
    const pid = str_(r['Товар ID']), uid = str_(r['ID']);
    if (!pid || (ignore || []).indexOf(uid) !== -1) return;
    out[pid] = (out[pid] || 0) + 1;
  });
  return out;
}

// ---------- веб-приложение ----------
function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'catalog') return json_(catalog_());
  return out_('AUTOBOX admin ok');
}

function catalog_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('catalog');
  if (hit) { try { return JSON.parse(hit); } catch (err) { /* пересоберём */ } }
  const ss = ss_();
  const get = (name) => { const sh = ss.getSheetByName(name); return sh && sh.getLastRow() ? sh.getDataRange().getValues() : []; };
  const data = rowsToCatalog_({ products: get('Товары'), categories: get('Категории'), settings: get('Настройки') });
  data.views = viewsFromEvents_(get('События'), IGNORE_IDS); // счётчик «глаз» на карточках
  try { const s = JSON.stringify(data); if (s.length < 90000) cache.put('catalog', s, CACHE_SEC); } catch (err) { /* кэш не обязателен */ }
  return data;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const d = JSON.parse(e.postData.contents);
    if (!d || !d.e) return out_('skip');
    const clean = (v, n) => String(v == null ? '' : v).replace(/^[=+\-@]/, "'$&").slice(0, n || 200); // защита от формул
    const ss = ss_();
    if (d.e === 'order_new') { // новый заказ в лист «Заказы» (заказы пишем всегда, фильтр IGNORE_IDS — только для статистики)
      const sh = ss.getSheetByName('Заказы') || setup().orders;
      const id = clean(d.id, 30);
      if (id && sh.getLastRow() > 1 && sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().some((r) => r[0] === id)) return out_('dup');
      sh.appendRow([id, new Date(), 'новый', clean(d.name, 100), clean(d.phone, 40), clean(d.method, 20), clean(d.city, 60), clean(d.address, 300),
        clean(d.comment, 500), clean(d.items, 1000), Number(d.sum) || '', clean(d.channel, 20),
        (d.user ? '@' + clean(d.user, 60) : '') + (d.uid ? (d.user ? ' · ' : '') + 'id ' + clean(d.uid, 40) : '')]);
      notifyOrder_(d);
      return out_('ok');
    }
    if (IGNORE_IDS.indexOf(String(d.uid)) !== -1) return out_('ignored');
    if (!EVENTS[d.e]) return out_('skip');
    const sh = ss.getSheetByName('События') || setup().events;
    sh.appendRow([
      new Date(), EVENTS[d.e], clean(d.uid, 40), clean(d.name, 100), d.user ? '@' + clean(d.user, 60) : '',
      d.e === 'order' ? '' : clean(d.pid, 80), d.e === 'app_open' ? '' : clean(d.title, 300),
      Number(d.qty) || '', Number(d.sum) || '', d.e === 'app_open' ? clean(d.title, 100) : '',
    ]);
    return out_('ok');
  } catch (err) {
    return out_('error');
  } finally {
    lock.releaseLock();
  }
}

// ---------- уведомление владельцу в Telegram о новом заказе ----------
// Чистая функция: текст сообщения (проверяется тестом в Node)
function orderText_(d) {
  const t = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || 200);
  const where = [t(d.method, 20), t(d.city, 60), t(d.address, 300)].filter(Boolean).join(', ');
  const who = [d.user ? '@' + t(d.user, 60) : '', d.uid ? 'id ' + t(d.uid, 40) : ''].filter(Boolean).join(' · ');
  const sum = Number(d.sum);
  const lines = ['🛒 Новый заказ ' + t(d.id, 30), ''];
  if (t(d.name)) lines.push('Имя: ' + t(d.name, 100));
  if (t(d.phone)) lines.push('Телефон: ' + t(d.phone, 40));
  if (where) lines.push('Получение: ' + where);
  if (t(d.comment)) lines.push('Комментарий: ' + t(d.comment, 500));
  if (who) lines.push('Telegram: ' + who);
  lines.push('', 'Состав: ' + (t(d.items, 1000) || '—'));
  if (sum) lines.push('Сумма: ' + String(Math.round(sum)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' сум');
  lines.push('', 'Заказ записан в лист «Заказы».');
  return lines.join('\n');
}

// Отправка в Telegram. Токен бота — только в «Свойствах скрипта» (BOT_TOKEN); нет токена или сбой — заказ всё равно записан.
function notifyOrder_(d) {
  try {
    const token = PropertiesService.getScriptProperties().getProperty('BOT_TOKEN');
    if (!token) return false;
    const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ chat_id: OWNER_CHAT_ID, text: orderText_(d), disable_web_page_preview: true }),
    });
    return res.getResponseCode() === 200;
  } catch (err) { return false; }
}

// Ручная проверка: выберите testNotify и нажмите «Выполнить». Первый запуск попросит разрешение на внешние запросы.
function testNotify() {
  if (!PropertiesService.getScriptProperties().getProperty('BOT_TOKEN')) {
    Logger.log('Нет BOT_TOKEN: Настройки проекта → Свойства скрипта → добавить BOT_TOKEN (токен бота из BotFather).');
    return;
  }
  const ok = notifyOrder_({ id: 'AB-ТЕСТ', name: 'Тест', phone: '+998 90 000 00 00', method: 'самовывоз', items: 'Проверка уведомления ×1 — 0', sum: 0, uid: OWNER_CHAT_ID });
  Logger.log(ok ? 'Отправлено: проверьте Telegram.' : 'Не отправилось: проверьте токен и что вы нажали /start у бота.');
}

function out_(t) { return ContentService.createTextOutput(t); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// Таблица: своя (скрипт внутри таблицы) или созданная скриптом и запомненная по ID
function ss_() {
  const a = SpreadsheetApp.getActive();
  if (a) return a;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (err) { /* таблицу удалили */ } }
  const created = SpreadsheetApp.create('AUTOBOX магазин');
  props.setProperty('SHEET_ID', created.getId());
  return created;
}

// Запустите один раз вручную. Создаёт недостающие листы; существующие данные НЕ трогает.
function setup() {
  const ss = ss_();
  ss.setSpreadsheetTimeZone(TZ);
  const make = (name, head, widths) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, head.length).setValues([head]);
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#f1f3f5');
    sh.setFrozenRows(1);
    (widths || []).forEach((w, i) => sh.setColumnWidth(i + 1, w));
    return sh;
  };
  const products = make('Товары', P_HEAD, [190, 260, 110, 90, 70, 220, 300, 260, 300, 110, 70, 130, 90, 90, 90, 80, 90, 80, 100]);
  const categories = make('Категории', C_HEAD, [110, 200, 220, 80]);
  const settings = make('Настройки', S_HEAD, [160, 520]);
  settings.getRange('B:B').setNumberFormat('@'); // значения настроек — всегда текст (чтобы телефон не стал числом)
  const orders = make('Заказы', O_HEAD, [90, 140, 120, 150, 140, 100, 110, 260, 220, 380, 100, 90, 180]);
  orders.getRange('B:B').setNumberFormat('dd.MM.yyyy HH:mm');
  orders.getRange('K:K').setNumberFormat('#,##0');
  orders.getRange('C2:C1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).setAllowInvalid(true).build());
  products.getRange('D:D').setNumberFormat('#,##0'); products.getRange('O:O').setNumberFormat('#,##0');
  const yn = SpreadsheetApp.newDataValidation().requireValueInList(['да', 'нет'], true).setAllowInvalid(true).build();
  ['M2:M1000', 'N2:N1000'].forEach((a) => products.getRange(a).setDataValidation(yn));
  products.getRange('P2:P1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['хит', 'новинка', 'скидка'], true).setAllowInvalid(true).build());
  const events = make('События', E_HEAD, [140, 140, 110, 150, 130, 160, 300, 70, 90, 140]);
  events.getRange('A:A').setNumberFormat('dd.MM.yyyy HH:mm');
  CacheService.getScriptCache().remove('catalog');
  Logger.log('Таблица: ' + ss.getUrl());
  return { products, categories, settings, orders, events };
}
