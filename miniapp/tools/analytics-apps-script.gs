// AUTOBOX — статистика магазина в Google Таблице.
// Вставьте этот код в новый проект на script.google.com (или в Apps Script готовой таблицы), см. ANALYTICS.md.
// Скрипт сам создаёт таблицу «AUTOBOX статистика» при первом запуске setup.

const TZ = 'Asia/Tashkent';
const IGNORE_IDS = []; // сюда можно вписать свои Telegram ID в кавычках, чтобы ваши заходы не считались: ['123456789']
const HEAD = ['Время', 'Событие', 'ID', 'Имя', 'Username', 'Товар ID', 'Товар', 'Кол-во', 'Сумма', 'Страница'];
const EVENTS = { app_open: 'Зашёл в магазин', product_view: 'Открыл товар', cart_add: 'В корзину', order: 'Заказ', link_click: 'Нажал ссылку' };

// Сюда приходят события из магазина
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const d = JSON.parse(e.postData.contents);
    if (!d || !d.e || !EVENTS[d.e]) return out_('skip');
    if (IGNORE_IDS.indexOf(String(d.uid)) !== -1) return out_('ignored');
    const sh = ss_().getSheetByName('События') || setup();
    const clean = (v, n) => String(v == null ? '' : v).replace(/^[=+\-@]/, "'$&").slice(0, n || 200); // защита от формул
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

// Открыв ссылку в браузере, можно проверить, что скрипт работает
function doGet() { return out_('AUTOBOX stats ok'); }

function out_(t) { return ContentService.createTextOutput(t); }

// Таблица статистики: своя (если скрипт внутри таблицы) или созданная скриптом и запомненная по ID
function ss_() {
  const a = SpreadsheetApp.getActive();
  if (a) return a;
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SHEET_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (err) { /* таблицу удалили — создадим новую */ } }
  const created = SpreadsheetApp.create('AUTOBOX статистика');
  props.setProperty('SHEET_ID', created.getId());
  return created;
}

// Запустите один раз вручную: создаёт листы «События», «Сводка», «Товары», «Люди»
function setup() {
  const ss = ss_();
  ss.setSpreadsheetTimeZone(TZ);
  ss.setSpreadsheetLocale('en_US'); // формулы ниже записаны в английском виде (запятые между аргументами)
  let ev = ss.getSheetByName('События');
  if (!ev) {
    ev = ss.getSheets()[0].getName() === 'Лист1' || ss.getSheets().length === 1 ? ss.getSheets()[0].setName('События') : ss.insertSheet('События');
    ev.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    ev.setFrozenRows(1);
    ev.getRange('A:A').setNumberFormat('dd.MM.yyyy HH:mm');
  }
  const sheet = (name) => ss.getSheetByName(name) || ss.insertSheet(name);

  const s = sheet('Сводка'); s.clear();
  const E = "'События'!";
  const rows = [
    ['Посетителей сегодня', `=IFERROR(COUNTUNIQUE(FILTER(${E}C2:C, INT(${E}A2:A)=TODAY())),0)`],
    ['Посетителей за 7 дней', `=IFERROR(COUNTUNIQUE(FILTER(${E}C2:C, ${E}A2:A>=NOW()-7)),0)`],
    ['Посетителей за всё время', `=IFERROR(COUNTUNIQUE(${E}C2:C),0)`],
    ['Заходов в магазин', `=COUNTIF(${E}B2:B,"Зашёл в магазин")`],
    ['Просмотров товаров', `=COUNTIF(${E}B2:B,"Открыл товар")`],
    ['Добавлений в корзину', `=COUNTIF(${E}B2:B,"В корзину")`],
    ['Заказов', `=COUNTIF(${E}B2:B,"Заказ")`],
    ['Сумма заказов, сум', `=SUMIF(${E}B2:B,"Заказ",${E}I2:I)`],
  ];
  s.getRange(1, 1, rows.length, 1).setValues(rows.map((r) => [r[0]])).setFontWeight('bold').setFontSize(12);
  s.getRange(1, 2, rows.length, 1).setFormulas(rows.map((r) => [r[1]])).setFontSize(12);
  s.getRange(1, 2, rows.length, 1).setNumberFormat('#,##0');
  s.setColumnWidth(1, 240); s.setColumnWidth(2, 140);

  const t = sheet('Товары'); t.clear();
  t.getRange(1, 1, 1, 4).setValues([['Товар', 'Людей посмотрело', 'Просмотров', 'В корзину (раз)']]).setFontWeight('bold');
  t.getRange('A2').setFormula(`=IFERROR(SORT(UNIQUE(FILTER(${E}G2:G, ${E}B2:B="Открыл товар", ${E}G2:G<>""))),"")`);
  t.getRange('B2').setFormula(`=IFERROR(MAP(A2:A, LAMBDA(x, IF(x="","",COUNTUNIQUE(FILTER(${E}C2:C, ${E}G2:G=x, ${E}B2:B="Открыл товар"))))),"")`);
  t.getRange('C2').setFormula(`=IFERROR(MAP(A2:A, LAMBDA(x, IF(x="","",COUNTIFS(${E}G2:G,x,${E}B2:B,"Открыл товар")))),"")`);
  t.getRange('D2').setFormula(`=IFERROR(MAP(A2:A, LAMBDA(x, IF(x="","",COUNTIFS(${E}G2:G,x,${E}B2:B,"В корзину")))),"")`);
  t.setColumnWidth(1, 360); t.setFrozenRows(1);

  const p = sheet('Люди'); p.clear();
  p.getRange(1, 1, 1, 6).setValues([['ID', 'Имя', 'Username', 'Событий', 'Последний заход', 'Просмотров товаров']]).setFontWeight('bold');
  p.getRange('A2').setFormula(`=IFERROR(QUERY(${E}A:J, "select C, D, E, count(A), max(A) where C is not null and C <> 'ID' group by C, D, E order by max(A) desc label count(A) '', max(A) ''", 0),"")`);
  p.getRange('F2').setFormula(`=IFERROR(MAP(A2:A, LAMBDA(x, IF(x="","",COUNTIFS(${E}C2:C,x,${E}B2:B,"Открыл товар")))),"")`);
  p.getRange('E:E').setNumberFormat('dd.MM.yyyy HH:mm'); p.setFrozenRows(1);

  Logger.log('Таблица статистики: ' + ss.getUrl());
  try { ss.setActiveSheet(s); } catch (err) { /* вне таблицы не нужно */ }
  return ev;
}
