'use strict';
// Склад — интерфейс. Обычный JS без фреймворков. Маршруты через #/…
(() => {
  const state = { user: null, settings: null, scanStop: null, renderId: 0 };
  const app = document.getElementById('app');

  /* ---------- утилиты ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 2) => Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: d });
  const base = () => (state.settings && state.settings.base_currency) || 'UZS';
  const money = (n) => `${fmt(n, 0)} ${esc(base())}`;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const numVal = (el) => { const s = String(el.value || '').replace(/\s/g, '').replace(',', '.'); return s === '' ? 0 : Number(s); };
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const fmtDay = (iso) => {
    const d = new Date(iso), t = new Date();
    const same = (a, b) => a.toDateString() === b.toDateString();
    const y = new Date(); y.setDate(t.getDate() - 1);
    if (same(d, t)) return 'Сегодня';
    if (same(d, y)) return 'Вчера';
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
  };
  const TYPE = { in: 'Приход', sale: 'Продажа', writeoff: 'Списание', adjust: 'Корректировка' };

  const I = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8M5 10v10h14V10"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M4 12h16"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  };

  let toastTimer;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, err ? 4000 : 2200);
  }

  async function api(path, { method = 'GET', body, raw } = {}) {
    const opt = { method, headers: { 'X-Requested-With': 'stock' }, credentials: 'same-origin' };
    if (raw) { opt.body = raw; opt.headers['Content-Type'] = 'image/jpeg'; }
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch('/api' + path, opt); } catch { throw new Error('Нет связи с сервером'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== '/login' && path !== '/me' && path !== '/setup') {
      state.user = null; renderAuth(false); throw new Error('Войдите заново');
    }
    if (!r.ok) throw new Error(j.error || `Ошибка ${r.status}`);
    return j;
  }
  // обёртка для кнопок/форм: показывает ошибку и блокирует кнопку на время запроса
  async function run(btn, fn) {
    if (btn) btn.disabled = true;
    try { return await fn(); } catch (e) { toast(e.message, true); } finally { if (btn) btn.disabled = false; }
  }

  // расчёт себестоимости единицы партии (как на сервере)
  const calcUnit = ({ price, rate, qty, shipping, customs, other }) =>
    qty > 0 ? Math.round(((price * rate * qty + shipping + customs + other) / qty) * 100) / 100 : 0;

  /* ---------- оболочка ---------- */
  function buildShell() {
    app.className = '';
    app.innerHTML = `
      <header class="top">
        <button class="icon-btn" id="back" hidden aria-label="Назад">${I.back}</button>
        <h1 id="title"></h1><div class="acts" id="acts"></div>
      </header>
      <main id="view"></main>
      <nav class="tabs" aria-label="Разделы">
        <a href="#/" data-tab="home">${I.home}<span>Главная</span></a>
        <a href="#/products" data-tab="products">${I.box}<span>Товары</span></a>
        <a href="#/scan" data-tab="scan" class="scan"><span class="fab">${I.scan}</span></a>
        <a href="#/history" data-tab="history">${I.clock}<span>История</span></a>
        <a href="#/reports" data-tab="reports">${I.chart}<span>Отчёты</span></a>
      </nav>`;
    $('#back').addEventListener('click', () => { const b = $('#back').dataset.to; if (b) location.hash = b; else history.back(); });
  }
  function setHead(title, { back = '', acts = '', tab = '' } = {}) {
    $('#title').textContent = title;
    const b = $('#back'); b.hidden = !back; b.dataset.to = back === true ? '' : back;
    $('#acts').innerHTML = acts;
    $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    window.scrollTo(0, 0);
  }
  const gearBtn = `<a class="icon-btn" href="#/settings" aria-label="Настройки">${I.gear}</a>`;
  const view = () => $('#view');
  const loading = () => { view().innerHTML = '<div class="spin">Загрузка…</div>'; };

  /* ---------- вход ---------- */
  function renderAuth(setup) {
    stopScan();
    app.className = 'noshell';
    app.innerHTML = `
      <main><div class="center-card">
        <h1>Склад</h1>
        <p>${setup ? 'Первый запуск. Создайте аккаунт владельца: он сможет добавлять сотрудников.' : 'Войдите, чтобы продолжить.'}</p>
        <form id="auth" autocomplete="on">
          <label class="f"><span>Имя</span><input name="name" autocomplete="username" required maxlength="40" autocapitalize="none"></label>
          <label class="f"><span>Пароль${setup ? ' (минимум 6 символов)' : ''}</span><input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="6"></label>
          <button class="btn primary" type="submit">${setup ? 'Создать и войти' : 'Войти'}</button>
        </form>
      </div></main>`;
    $('#auth').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      run($('button', f), async () => {
        await api(setup ? '/setup' : '/login', { method: 'POST', body: { name: f.name.value, password: f.password.value } });
        await boot();
      });
    });
  }

  /* ---------- роутер ---------- */
  async function route() {
    stopScan();
    if (!state.user) return;
    const h = (location.hash || '#/').slice(1);
    const [pathPart, qs] = h.split('?');
    const q = new URLSearchParams(qs || '');
    const seg = pathPart.split('/').filter(Boolean);
    const id = ++state.renderId;
    try {
      if (!seg.length) await vHome();
      else if (seg[0] === 'products') await vProducts(q);
      else if (seg[0] === 'product' && seg[1] === 'new') await vProductForm(null, q);
      else if (seg[0] === 'product' && seg[2] === 'edit') await vProductForm(Number(seg[1]), q);
      else if (seg[0] === 'product') await vProduct(Number(seg[1]));
      else if (seg[0] === 'move') await vMove(Number(seg[1]), seg[2]);
      else if (seg[0] === 'scan') await vScan();
      else if (seg[0] === 'history') await vHistory(q);
      else if (seg[0] === 'reports') await vReports();
      else if (seg[0] === 'settings') await vSettings();
      else if (seg[0] === 'import') await vImport();
      else location.hash = '#/';
    } catch (e) {
      if (id !== state.renderId) return;
      setHead('Ошибка', { back: '#/' });
      view().innerHTML = `<div class="empty">${esc(e.message)}<br><br><button class="btn" data-reload>Обновить</button></div>`;
    }
  }
  const stale = (id) => id !== state.renderId;

  /* ---------- главная ---------- */
  async function vHome() {
    const id = state.renderId;
    setHead('Склад', { tab: 'home', acts: gearBtn });
    loading();
    const [rep, mv] = await Promise.all([api('/reports?days=30'), api('/movements?limit=5')]);
    if (stale(id)) return;
    const inv = rep.inventory;
    view().innerHTML = `
      <div class="row" style="margin-bottom:10px">
        <a class="btn primary" href="#/scan">${I.scan} Сканировать</a>
        <a class="btn" href="#/product/new">${I.plus} Товар</a>
      </div>
      <div class="grid2">
        <div class="stat"><div class="v">${fmt(inv.in_stock, 0)} <small>из ${fmt(inv.products, 0)}</small></div><div class="l">позиций в наличии</div></div>
        <div class="stat"><div class="v">${fmt(inv.units, 0)} <small>шт</small></div><div class="l">единиц на складе</div></div>
        <div class="stat wide"><div class="v">${money(inv.value)}</div><div class="l">стоимость остатков по себестоимости</div></div>
      </div>
      <h2>Заканчивается</h2>
      ${rep.low.length ? `<div class="list">${rep.low.slice(0, 5).map(productItem).join('')}</div>
        ${rep.low.length > 5 ? `<p style="text-align:center"><a class="muted" href="#/products?low=1">Все (${rep.low.length})</a></p>` : ''}`
        : '<div class="card muted">Всё в порядке: ничего не заканчивается.</div>'}
      <h2>Последние операции</h2>
      ${mv.items.length ? mv.items.map(mvRow).join('') : '<div class="card muted">Операций пока нет. Откройте товар и нажмите «Приход».</div>'}
      ${mv.items.length ? '<p style="text-align:center"><a class="muted" href="#/history">Вся история</a></p>' : ''}`;
  }

  function stockBadge(p) {
    if (p.out) return '<span class="badge out">Нет в наличии</span>';
    return `<span class="badge ${p.low ? 'low' : ''}">${fmt(p.stock, 0)} шт${p.low ? ' · мало' : ''}</span>`;
  }
  function thumb(p) {
    return `<div class="thumb">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="" loading="lazy">` : I.box}</div>`;
  }
  function productItem(p) {
    return `<a class="item" href="#/product/${p.id}">${thumb(p)}
      <div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.code)}${p.category ? ' · ' + esc(p.category) : ''}</div></div>
      <div class="right">${stockBadge(p)}<div class="sub num">${p.sale_price ? money(p.sale_price) : ''}</div></div></a>`;
  }
  function mvRow(m, showProduct = true) {
    const cls = m.type === 'in' ? 'plus' : m.type === 'adjust' ? 'adj' : 'minus';
    const sign = m.qty > 0 ? '+' : '';
    const bits = [TYPE[m.type], fmtTime(m.occurred_at), m.user_name].filter(Boolean).map(esc).join(' · ');
    const price = m.type === 'sale' ? ` · ${money(m.unit_price)}/шт` : '';
    return `<div class="mv" data-mv="${m.id}"><div class="qty ${cls}">${sign}${fmt(m.qty, 0)}</div>
      <div class="grow">${showProduct ? `<a class="name" style="display:block" href="#/product/${m.product_id}">${esc(m.product_name)}</a>` : ''}
      <div class="sub">${bits}${price}</div>${m.note ? `<div class="sub">${esc(m.note)}</div>` : ''}</div>
      ${state.user.role === 'owner' ? `<button class="icon-btn" data-del-mv="${m.id}" aria-label="Удалить операцию" style="color:var(--muted)">✕</button>` : ''}</div>`;
  }
  function bindMvDelete(root, after) {
    $$('[data-del-mv]', root).forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Удалить операцию? Остаток и себестоимость пересчитаются.')) return;
      run(b, async () => { await api('/movements/' + b.dataset.delMv, { method: 'DELETE' }); toast('Операция удалена'); after(); });
    }));
  }

  /* ---------- товары ---------- */
  async function vProducts(q) {
    const id = state.renderId;
    setHead('Товары', { tab: 'products', acts: `<a class="icon-btn" href="#/product/new" aria-label="Добавить товар">${I.plus}</a>${gearBtn}` });
    const cats = await api('/categories');
    if (stale(id)) return;
    view().innerHTML = `
      <div class="search">${I.search}<input type="search" id="q" placeholder="Название, код или категория" value="${esc(q.get('q') || '')}" enterkeyhint="search"></div>
      <div class="filters">
        <select id="cat"><option value="">Все категории</option>${cats.map((c) => `<option ${q.get('category') === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="low" ${q.get('low') === '1' ? 'checked' : ''}> заканчиваются</label>
      </div>
      <div id="plist" class="list"></div>`;
    let timer, seq = 0;
    const load = async () => {
      const my = ++seq;
      const params = new URLSearchParams({ q: $('#q').value, category: $('#cat').value, low: $('#low').checked ? '1' : '' });
      try {
        const list = await api('/products?' + params);
        if (my !== seq || !$('#plist')) return;
        $('#plist').innerHTML = list.length ? list.map(productItem).join('')
          : `<div class="empty">Ничего не найдено.<br><br><a class="btn" href="#/product/new">Добавить товар</a></div>`;
      } catch (e) { toast(e.message, true); }
    };
    $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 180); });
    $('#cat').addEventListener('change', load);
    $('#low').addEventListener('change', load);
    load();
  }

  /* ---------- карточка товара ---------- */
  function qrSvg(text) {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  async function vProduct(pid) {
    const id = state.renderId;
    setHead('Товар', { back: '#/products', tab: 'products' });
    loading();
    const p = await api('/products/' + pid);
    if (stale(id)) return;
    setHead(p.name, { back: '#/products', tab: 'products', acts: `<a class="icon-btn" href="#/product/${p.id}/edit" aria-label="Изменить">${I.edit}</a>` });
    const margin = p.sale_price > 0 && p.cost > 0 ? Math.round(((p.sale_price - p.cost) / p.sale_price) * 100) : null;
    const b = p.buy;
    const buyBlock = p.has_receipt || b.price > 0 ? `
      <h2>${p.has_receipt ? 'Последняя закупка' : 'План закупки'}</h2>
      <div class="card"><dl class="kv">
        <dt>Цена за шт.</dt><dd>${fmt(b.price)} ${esc(b.currency)}</dd>
        ${b.currency !== base() ? `<dt>Курс</dt><dd>${fmt(b.rate, 4)}</dd>` : ''}
        <dt>Доставка (на партию)</dt><dd>${money(b.shipping)}</dd>
        <dt>Таможня (на партию)</dt><dd>${money(b.customs)}</dd>
        <dt>Прочее (на партию)</dt><dd>${money(b.other)}</dd>
        <dt>Размер партии</dt><dd>${fmt(b.qty, 0)} шт</dd>
      </dl></div>` : '';
    view().innerHTML = `
      ${p.out ? '<div class="warn out"><b>Нет в наличии.</b> Нужен новый приход.</div>'
        : p.low ? `<div class="warn"><b>Товар заканчивается:</b> осталось ${fmt(p.stock, 0)} шт (порог ${fmt(p.threshold_eff, 0)}).</div>` : ''}
      <div class="hero">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="${esc(p.name)}">` : I.box}</div>
      <h3 style="margin:14px 4px 0;font-size:20px;line-height:1.25;overflow-wrap:anywhere">${esc(p.name)}</h3>
      <div class="card" style="margin-top:10px">
        <div class="row" style="align-items:center">
          <div><div class="muted" style="font-size:13px">Остаток</div><div style="font-size:34px;font-weight:700;line-height:1.1" class="num">${fmt(p.stock, 0)} <small style="font-size:16px;font-weight:500" class="muted">шт</small></div></div>
          <div style="text-align:right;flex:none">${stockBadge(p)}<div class="sub" style="margin-top:6px">${esc(p.code)}</div></div>
        </div>
      </div>
      <div class="actions4">
        <a class="btn primary" href="#/move/${p.id}/in">Приход</a>
        <a class="btn" href="#/move/${p.id}/sale">Продажа</a>
        <a class="btn" href="#/move/${p.id}/writeoff">Списание</a>
        <a class="btn" href="#/move/${p.id}/adjust">Пересчёт</a>
      </div>
      <div class="grid2">
        <div class="stat"><div class="v">${p.sale_price ? money(p.sale_price) : '—'}</div><div class="l">цена продажи</div></div>
        <div class="stat"><div class="v">${p.cost ? money(p.cost) : '—'}</div><div class="l">себестоимость${p.has_receipt ? ' (средняя)' : ''}</div></div>
        <div class="stat"><div class="v">${margin === null ? '—' : margin + '%'}</div><div class="l">маржа</div></div>
        <div class="stat"><div class="v">${money(Math.max(p.stock, 0) * p.cost)}</div><div class="l">стоимость остатка</div></div>
      </div>
      ${buyBlock}
      <h2>О товаре</h2>
      <div class="card"><dl class="kv">
        <dt>Категория</dt><dd>${esc(p.category) || '—'}</dd>
        <dt>Поставщик</dt><dd>${esc(p.supplier) || '—'}</dd>
        <dt>Порог «мало»</dt><dd>${fmt(p.threshold_eff, 0)} шт${p.threshold === null ? ' (общий)' : ''}</dd>
      </dl>
      ${p.description ? `<p style="margin:14px 0 0;white-space:pre-wrap">${esc(p.description)}</p>` : ''}
      ${p.notes ? `<p class="muted" style="margin:10px 0 0;white-space:pre-wrap"><b>Заметки:</b> ${esc(p.notes)}</p>` : ''}</div>
      <h2>QR-код для сканера</h2>
      <div class="card qrbox"><div class="qr">${qrSvg(p.code)}</div>
        <div class="grow"><div class="name">${esc(p.code)}</div><p class="sub" style="white-space:normal;margin:4px 0 10px">Распечатайте и наклейте на товар или коробку.</p>
        <button class="btn small" id="print">Печать этикетки</button></div></div>
      <h2>Последние операции</h2>
      ${p.movements.length ? p.movements.map((m) => mvRow(m, false)).join('') : '<div class="card muted">Операций пока нет.</div>'}
      ${p.movements.length ? `<p style="text-align:center"><a class="muted" href="#/history?p=${p.id}">Вся история товара</a></p>` : ''}
      ${state.user.role === 'owner' ? '<div style="margin-top:24px"><button class="btn danger" id="del">Удалить товар</button></div>' : ''}`;
    $('#print').addEventListener('click', () => {
      $('#print-label').innerHTML = `<div class="label"><div class="lqr">${qrSvg(p.code)}</div><div class="lcode">${esc(p.code)}</div><div class="lname">${esc(p.name)}</div></div>`;
      window.print();
    });
    bindMvDelete(view(), () => vProduct(pid));
    const del = $('#del');
    if (del) del.addEventListener('click', () => {
      if (!confirm(`Удалить «${p.name}»? История продаж сохранится в отчётах.`)) return;
      run(del, async () => { await api('/products/' + pid, { method: 'DELETE' }); toast('Товар удалён'); location.hash = '#/products'; });
    });
  }

  /* ---------- форма товара ---------- */
  function compressImage(file, max = 900) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Не удалось обработать фото'))), 'image/jpeg', 0.82);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось открыть фото')); };
      img.src = url;
    });
  }
  const currencyOptions = (sel) => [base(), ...state.settings.currencies.map((c) => c.code)]
    .map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const rateFor = (code) => { const c = state.settings.currencies.find((x) => x.code === code); return c ? c.rate : 0; };

  async function vProductForm(pid, q) {
    const id = state.renderId;
    setHead(pid ? 'Изменить товар' : 'Новый товар', { back: pid ? `#/product/${pid}` : '#/products', tab: 'products' });
    loading();
    const [p, cats] = await Promise.all([pid ? api('/products/' + pid) : Promise.resolve(null), api('/categories')]);
    if (stale(id)) return;
    const isNew = !p;
    const planEditable = isNew || (!p.has_receipt);
    const b = p ? p.buy : { currency: 'CNY', price: '', rate: '', shipping: '', customs: '', other: '', qty: 1 };
    const cur = b.currency || 'CNY';
    const val = (v) => (v === 0 || v === '' || v == null ? '' : v);
    view().innerHTML = `
      <form id="pf" novalidate>
        <div class="photo-edit">
          <div class="thumb" id="pthumb">${p && p.photo_url ? `<img src="${esc(p.photo_url)}" alt="">` : I.box}</div>
          <div class="grow stack">
            <label class="btn small" style="cursor:pointer">Сделать фото / выбрать<input type="file" id="photo" accept="image/*" hidden></label>
            ${p && p.photo_url ? '<button type="button" class="btn small danger" id="rmphoto">Убрать фото</button>' : ''}
          </div>
        </div>
        <label class="f"><span>Название *</span><input id="name" required maxlength="200" value="${esc(p ? p.name : '')}" autocomplete="off"></label>
        <label class="f"><span>Артикул / код</span><input id="code" maxlength="64" autocapitalize="characters" autocomplete="off" value="${esc(p ? p.code : (q.get('code') || ''))}" placeholder="${isNew ? 'Оставьте пустым — присвоится автоматически' : ''}">
          ${!isNew ? '<small>Если сменить код, ранее напечатанные QR-этикетки перестанут находить товар.</small>' : '<small>Этот код будет зашит в QR-этикетку. Без пробелов.</small>'}</label>
        <label class="f"><span>Категория</span><input id="category" list="cats" maxlength="60" value="${esc(p ? p.category : '')}" autocomplete="off"><datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="f"><span>Поставщик</span><input id="supplier" maxlength="120" value="${esc(p ? p.supplier : '')}" autocomplete="off"></label>
        <label class="f"><span>Описание</span><textarea id="description" maxlength="2000">${esc(p ? p.description : '')}</textarea></label>
        <div class="row">
          <label class="f"><span>Цена продажи, ${esc(base())}</span><input id="sale_price" inputmode="decimal" value="${val(p ? p.sale_price : '')}"></label>
          <label class="f"><span>Порог «мало», шт</span><input id="threshold" inputmode="numeric" placeholder="${state.settings.threshold}" value="${p && p.threshold !== null ? p.threshold : ''}"></label>
        </div>
        ${planEditable ? `
        <h2>${isNew ? 'Закупка и начальный остаток' : 'План закупки'}</h2>
        <label class="f"><span>${isNew ? 'Количество на складе, шт' : 'Размер партии, шт (для расчёта расходов)'}</span><input id="initial_qty" inputmode="numeric" value="${isNew ? '' : val(b.qty)}" placeholder="0"></label>
        <div class="row">
          <label class="f"><span>Валюта закупки</span><select id="buy_currency">${currencyOptions(cur)}</select></label>
          <label class="f"><span>Цена за шт.</span><input id="buy_price" inputmode="decimal" value="${val(b.price)}"></label>
        </div>
        <label class="f" id="ratebox"><span>Курс (1 <span id="curname">${esc(cur)}</span> = ? ${esc(base())})</span><input id="buy_rate" inputmode="decimal" value="${val(b.rate) || val(rateFor(cur))}"></label>
        <div class="row">
          <label class="f"><span>Доставка</span><input id="buy_shipping" inputmode="decimal" value="${val(b.shipping)}"></label>
          <label class="f"><span>Таможня</span><input id="buy_customs" inputmode="decimal" value="${val(b.customs)}"></label>
        </div>
        <label class="f"><span>Прочие расходы</span><input id="buy_other" inputmode="decimal" value="${val(b.other)}"><small>Доставка, таможня и прочее — на всю партию, в ${esc(base())}.</small></label>
        <div class="calc" id="calc"></div>` : `
        <div class="card muted" style="margin-bottom:14px">Закупочные данные меняются через «Приход»: так сохраняется история и пересчитывается средняя себестоимость.</div>`}
        <label class="f"><span>Заметки</span><textarea id="notes" maxlength="2000">${esc(p ? p.notes : '')}</textarea></label>
        <button class="btn primary" type="submit">${isNew ? 'Добавить товар' : 'Сохранить'}</button>
      </form>`;

    let photoBlob = null;
    $('#photo').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        photoBlob = await compressImage(f);
        $('#pthumb').innerHTML = `<img src="${URL.createObjectURL(photoBlob)}" alt="">`;
      } catch (err) { toast(err.message, true); }
    });
    const rm = $('#rmphoto');
    if (rm) rm.addEventListener('click', () => run(rm, async () => {
      await api(`/products/${pid}/photo`, { method: 'DELETE' }); toast('Фото убрано'); vProductForm(pid, q);
    }));

    const readBuy = () => ({
      qty: Math.max(numVal($('#initial_qty')), 1), price: numVal($('#buy_price')),
      currency: $('#buy_currency').value, rate: $('#buy_currency').value === base() ? 1 : numVal($('#buy_rate')),
      shipping: numVal($('#buy_shipping')), customs: numVal($('#buy_customs')), other: numVal($('#buy_other')),
    });
    if (planEditable) {
      const upd = () => {
        const f = readBuy();
        $('#ratebox').hidden = f.currency === base();
        $('#curname').textContent = f.currency;
        const unit = calcUnit(f);
        const qty = numVal($('#initial_qty'));
        $('#calc').innerHTML = `Себестоимость за 1 шт: <b>${money(unit)}</b>` +
          (qty > 0 ? `<div class="muted">Вся партия: ${money(unit * qty)}</div>` : '<div class="muted">Количество 0 — расходы считаются на 1 шт.</div>');
      };
      $('#buy_currency').addEventListener('change', () => { $('#buy_rate').value = rateFor($('#buy_currency').value) || ''; upd(); });
      $$('#pf input').forEach((i) => i.addEventListener('input', upd));
      upd();
    }

    $('#pf').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!$('#name').value.trim()) { toast('Укажите название', true); $('#name').focus(); return; }
      const body = {
        name: $('#name').value, code: $('#code').value.trim(), category: $('#category').value, supplier: $('#supplier').value,
        description: $('#description').value, notes: $('#notes').value,
        sale_price: numVal($('#sale_price')), threshold: $('#threshold').value.trim() === '' ? null : numVal($('#threshold')),
      };
      if (planEditable) {
        const f = readBuy();
        Object.assign(body, { initial_qty: numVal($('#initial_qty')), buy_currency: f.currency, buy_price: f.price, buy_rate: f.rate, buy_shipping: f.shipping, buy_customs: f.customs, buy_other: f.other });
      }
      run($('button[type=submit]'), async () => {
        const r = await api(isNew ? '/products' : '/products/' + pid, { method: isNew ? 'POST' : 'PUT', body });
        if (photoBlob) await api(`/products/${r.id}/photo`, { method: 'POST', raw: photoBlob });
        toast(isNew ? 'Товар добавлен' : 'Сохранено');
        location.hash = '#/product/' + r.id;
      });
    });
  }

  /* ---------- операция (приход / продажа / списание / пересчёт) ---------- */
  async function vMove(pid, type) {
    const id = state.renderId;
    if (!TYPE[type]) { location.hash = '#/product/' + pid; return; }
    setHead(TYPE[type], { back: '#/product/' + pid, tab: 'products' });
    loading();
    const p = await api('/products/' + pid);
    if (stale(id)) return;
    const b = p.buy;
    const val = (v) => (v ? v : '');
    const head = `<div class="item" style="margin-bottom:14px">${thumb(p)}<div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.code)}</div></div><div class="right">${stockBadge(p)}</div></div>`;
    let fields = '';
    if (type === 'in') {
      const cur = b.currency || 'CNY';
      fields = `
        <label class="f"><span>Количество, шт *</span><input id="qty" inputmode="numeric" autofocus></label>
        <div class="row">
          <label class="f"><span>Валюта</span><select id="currency">${currencyOptions(cur)}</select></label>
          <label class="f"><span>Цена за шт.</span><input id="price" inputmode="decimal" value="${val(b.price)}"></label>
        </div>
        <label class="f" id="ratebox"><span>Курс (1 <span id="curname">${esc(cur)}</span> = ? ${esc(base())})</span><input id="rate" inputmode="decimal" value="${val(rateFor(cur))}"></label>
        <div class="row">
          <label class="f"><span>Доставка</span><input id="shipping" inputmode="decimal"></label>
          <label class="f"><span>Таможня</span><input id="customs" inputmode="decimal"></label>
        </div>
        <label class="f"><span>Прочие расходы</span><input id="other" inputmode="decimal"><small>Расходы — на всю партию, в ${esc(base())}.</small></label>
        <div class="calc" id="calc"></div>`;
    } else if (type === 'sale') {
      fields = `
        <label class="f"><span>Количество, шт *</span><input id="qty" inputmode="numeric" value="1" autofocus><small>Доступно: ${fmt(p.stock, 0)} шт</small></label>
        <label class="f"><span>Цена за шт., ${esc(base())}</span><input id="price" inputmode="decimal" value="${val(p.sale_price)}"></label>
        <div class="calc" id="calc"></div>`;
    } else if (type === 'writeoff') {
      fields = `<label class="f"><span>Количество, шт *</span><input id="qty" inputmode="numeric" autofocus><small>Доступно: ${fmt(p.stock, 0)} шт</small></label>`;
    } else {
      fields = `<label class="f"><span>Фактический остаток, шт *</span><input id="counted" inputmode="numeric" value="${p.stock}" autofocus><small>Сейчас в системе: ${fmt(p.stock, 0)} шт. Введите, сколько реально лежит на складе.</small></label>
        <div class="calc" id="calc"></div>`;
    }
    view().innerHTML = `${head}<form id="mf" novalidate>${fields}
      <label class="f"><span>Дата</span><input id="date" type="date" value="${todayStr()}" max="${todayStr()}"></label>
      <label class="f"><span>${type === 'writeoff' ? 'Причина' : 'Заметка'}</span><input id="note" maxlength="500" autocomplete="off"></label>
      <button class="btn primary" type="submit">Записать</button></form>`;

    const upd = () => {
      const calc = $('#calc'); if (!calc) return;
      if (type === 'in') {
        const cur = $('#currency').value;
        $('#ratebox').hidden = cur === base(); $('#curname').textContent = cur;
        const qty = numVal($('#qty'));
        const unit = calcUnit({ price: numVal($('#price')), rate: cur === base() ? 1 : numVal($('#rate')), qty, shipping: numVal($('#shipping')), customs: numVal($('#customs')), other: numVal($('#other')) });
        const newAvg = qty > 0 ? (Math.max(p.stock, 0) * p.cost + qty * unit) / (Math.max(p.stock, 0) + qty) : p.cost;
        calc.innerHTML = `Себестоимость партии за 1 шт: <b>${money(unit)}</b>
          <div class="muted">Новая средняя себестоимость товара: ${money(newAvg)}${p.cost ? ` (сейчас ${money(p.cost)})` : ''}</div>
          <div class="muted">Остаток после прихода: ${fmt(p.stock + qty, 0)} шт</div>`;
      } else if (type === 'sale') {
        const qty = numVal($('#qty')), price = numVal($('#price'));
        calc.innerHTML = `Сумма: <b>${money(qty * price)}</b><div class="muted">Прибыль ≈ ${money(qty * (price - p.cost))} (себестоимость ${money(p.cost)}/шт)</div>`;
      } else if (type === 'adjust') {
        const d = numVal($('#counted')) - p.stock;
        calc.innerHTML = d === 0 ? 'Остаток не изменится' : `Изменение: <b>${d > 0 ? '+' : ''}${fmt(d, 0)} шт</b>`;
      }
    };
    $$('#mf input, #mf select').forEach((i) => { i.addEventListener('input', upd); i.addEventListener('change', upd); });
    const cs = $('#currency');
    if (cs) cs.addEventListener('change', () => { $('#rate').value = rateFor(cs.value) || ''; upd(); });
    upd();

    $('#mf').addEventListener('submit', (e) => {
      e.preventDefault();
      const body = { product_id: pid, type, note: $('#note').value };
      const d = $('#date').value;
      if (d && d !== todayStr()) body.occurred_at = new Date(d + 'T12:00:00').toISOString();
      if (type === 'adjust') body.counted = numVal($('#counted'));
      else {
        body.qty = numVal($('#qty'));
        if (!(body.qty > 0)) { toast('Укажите количество', true); return; }
      }
      if (type === 'in') {
        Object.assign(body, { currency: $('#currency').value, price: numVal($('#price')), rate: numVal($('#rate')), shipping: numVal($('#shipping')), customs: numVal($('#customs')), other: numVal($('#other')) });
      }
      if (type === 'sale') body.unit_price = numVal($('#price'));
      run($('button[type=submit]'), async () => {
        await api('/movements', { method: 'POST', body });
        toast('Записано');
        location.hash = '#/product/' + pid;
      });
    });
  }

  /* ---------- сканер ---------- */
  function stopScan() { if (state.scanStop) { state.scanStop(); state.scanStop = null; } }

  async function vScan() {
    setHead('Сканер', { tab: 'scan' });
    view().innerHTML = `
      <div class="scanner" id="scanner"><div class="ph" id="ph">Наведите камеру на QR-код на товаре.<br>Камера включается по кнопке ниже.</div></div>
      <div id="scan-msg"></div>
      <div class="stack" style="margin-top:12px"><button class="btn primary" id="cam">Включить камеру</button></div>
      <h2>Ввести код вручную</h2>
      <form id="manual" class="row"><input id="mcode" placeholder="Например P-0001" autocapitalize="characters" autocomplete="off" style="flex:2"><button class="btn" style="flex:1" type="submit">Найти</button></form>
      <p class="muted" style="font-size:13px">Если камера не открывается, проверьте, что сайт открыт по HTTPS и доступ к камере разрешён: Настройки → Safari → Камера.</p>`;

    const handle = async (raw) => {
      const code = String(raw).trim();
      if (!code) return;
      stopScan();
      $('#scanner').innerHTML = '<div class="ph">Ищу…</div>';
      try {
        const p = await api('/products/by-code/' + encodeURIComponent(code));
        if (navigator.vibrate) navigator.vibrate(60);
        location.hash = '#/product/' + p.id;
      } catch (e) {
        $('#scanner').innerHTML = '<div class="ph">Готово</div>';
        $('#scan-msg').innerHTML = `<div class="card" style="margin-top:12px"><b>Код «${esc(code.slice(0, 80))}» не найден.</b>
          <div class="row" style="margin-top:10px"><a class="btn primary" href="#/product/new?code=${encodeURIComponent(code.slice(0, 64))}">Создать товар</a><button class="btn" id="again">Сканировать снова</button></div></div>`;
        $('#again').addEventListener('click', () => { $('#scan-msg').innerHTML = ''; $('#cam').click(); });
        if (e.message !== 'Товар с таким кодом не найден') toast(e.message, true);
      }
    };
    $('#manual').addEventListener('submit', (e) => { e.preventDefault(); handle($('#mcode').value); });

    $('#cam').addEventListener('click', async () => {
      stopScan();
      $('#scan-msg').innerHTML = '';
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        $('#scan-msg').innerHTML = '<div class="warn" style="margin-top:12px">Камера недоступна: откройте сайт по адресу с HTTPS.</div>'; return;
      }
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      } catch (e) {
        const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        $('#scan-msg').innerHTML = `<div class="warn" style="margin-top:12px">${denied ? 'Доступ к камере запрещён. Разрешите его: Настройки → Safari → Камера (или значок «аА» в адресной строке → Настройки веб-сайта).' : 'Не удалось открыть камеру: ' + esc(e.message || e.name)}</div>`;
        return;
      }
      const box = $('#scanner');
      if (!box) { stream.getTracks().forEach((t) => t.stop()); return; }
      box.innerHTML = '<video playsinline muted autoplay></video><div class="frame"></div><div class="hint">Наведите на QR-код</div>';
      const video = $('video', box);
      video.srcObject = stream;
      try { await video.play(); } catch { /* автозапуск мог уже сработать */ }
      let det = null;
      if ('BarcodeDetector' in window) { try { det = new BarcodeDetector({ formats: ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'] }); } catch { det = null; } }
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let alive = true, last = 0;
      state.scanStop = () => { alive = false; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
      const tick = async (t) => {
        if (!alive) return;
        if (t - last > 130 && video.readyState >= 2 && video.videoWidth) {
          last = t;
          let text = null;
          try {
            if (det) { const r = await det.detect(video); if (r[0]) text = r[0].rawValue; }
            else {
              const w = Math.min(video.videoWidth, 720), h = Math.round((video.videoHeight * w) / video.videoWidth);
              canvas.width = w; canvas.height = h; ctx.drawImage(video, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              const r = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
              if (r) text = r.data;
            }
          } catch { /* пропускаем кадр */ }
          if (text && alive) { handle(text); return; }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ---------- история ---------- */
  async function vHistory(q) {
    const id = state.renderId;
    const pid = Number(q.get('p')) || 0;
    setHead('История', { tab: 'history', back: pid ? '#/product/' + pid : '', acts: pid ? '' : gearBtn });
    view().innerHTML = `
      <div class="filters"><select id="type"><option value="">Все операции</option>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${q.get('type') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div id="hl"></div><div id="more" style="margin-top:12px"></div>`;
    let offset = 0, lastDay = '';
    const load = async (reset) => {
      if (reset) { offset = 0; lastDay = ''; $('#hl').innerHTML = ''; }
      const params = new URLSearchParams({ limit: 50, offset });
      if (pid) params.set('product_id', pid);
      if ($('#type').value) params.set('type', $('#type').value);
      let r;
      try { r = await api('/movements?' + params); } catch (e) { toast(e.message, true); return; }
      if (stale(id) || !$('#hl')) return;
      let html = '';
      for (const m of r.items) {
        const day = fmtDay(m.occurred_at);
        if (day !== lastDay) { html += `<div class="day">${esc(day)}</div>`; lastDay = day; }
        html += mvRow(m, true);
      }
      if (reset && !r.items.length) html = '<div class="empty">Операций нет.</div>';
      $('#hl').insertAdjacentHTML('beforeend', html);
      offset += r.items.length;
      $('#more').innerHTML = r.more ? '<button class="btn" id="morebtn">Показать ещё</button>' : '';
      const mb = $('#morebtn'); if (mb) mb.addEventListener('click', () => load(false));
      bindMvDelete($('#hl'), () => load(true));
    };
    $('#type').addEventListener('change', () => load(true));
    await load(true);
  }

  /* ---------- отчёты ---------- */
  async function vReports() {
    const id = state.renderId;
    setHead('Отчёты', { tab: 'reports', acts: gearBtn });
    view().innerHTML = `
      <div class="grid2" id="inv"></div>
      <h2>Продажи и прибыль</h2>
      <div class="filters"><select id="days"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option><option value="0">За всё время</option></select></div>
      <div class="grid2" id="per"></div>
      <p class="muted" style="font-size:13px">Суммы примерные: считаются по записанным операциям. Прибыль = цена продажи − себестоимость на момент продажи.</p>
      <h2>Заканчивается</h2><div class="list" id="low"></div>`;
    const load = async () => {
      let r;
      try { r = await api('/reports?days=' + $('#days').value); } catch (e) { toast(e.message, true); return; }
      if (stale(id) || !$('#inv')) return;
      const i = r.inventory, p = r.period;
      $('#inv').innerHTML = `
        <div class="stat"><div class="v">${fmt(i.products, 0)}</div><div class="l">товаров в каталоге</div></div>
        <div class="stat"><div class="v">${fmt(i.in_stock, 0)}</div><div class="l">позиций в наличии</div></div>
        <div class="stat"><div class="v">${fmt(i.units, 0)} <small>шт</small></div><div class="l">единиц на складе</div></div>
        <div class="stat"><div class="v">${money(i.value)}</div><div class="l">остатки по себестоимости</div></div>`;
      $('#per').innerHTML = `
        <div class="stat"><div class="v">${fmt(p.sold_units, 0)} <small>шт</small></div><div class="l">продано</div></div>
        <div class="stat"><div class="v">${money(p.revenue)}</div><div class="l">выручка ≈</div></div>
        <div class="stat"><div class="v">${money(p.cogs)}</div><div class="l">себестоимость проданного</div></div>
        <div class="stat"><div class="v" style="color:${p.profit < 0 ? 'var(--bad)' : 'var(--ok)'}">${money(p.profit)}</div><div class="l">прибыль ≈</div></div>
        <div class="stat"><div class="v">${fmt(p.received_units, 0)} <small>шт</small></div><div class="l">поступило</div></div>
        <div class="stat"><div class="v">${money(p.loss)}</div><div class="l">списания и недостача (${fmt(p.loss_units, 0)} шт)</div></div>`;
      $('#low').innerHTML = r.low.length ? r.low.map(productItem).join('') : '<div class="card muted">Ничего не заканчивается.</div>';
    };
    $('#days').addEventListener('change', load);
    await load();
  }

  /* ---------- настройки ---------- */
  async function vSettings() {
    const id = state.renderId;
    setHead('Настройки', { back: '#/', tab: '' });
    loading();
    const owner = state.user.role === 'owner';
    const [s, users] = await Promise.all([api('/settings'), owner ? api('/users') : Promise.resolve([])]);
    if (stale(id)) return;
    state.settings = s;
    const rows = s.currencies.map((c) => ({ ...c }));
    const ro = owner ? '' : 'disabled';
    view().innerHTML = `
      <div class="card muted" style="margin-bottom:10px">Вы вошли как <b style="color:var(--text)">${esc(state.user.name)}</b> (${owner ? 'владелец' : 'сотрудник'})</div>
      <h2>Валюты и порог</h2>
      <div class="card">
        <label class="f"><span>Валюта учёта (цены продажи и себестоимость)</span><input id="base" maxlength="10" value="${esc(s.base_currency)}" ${ro}></label>
        <div id="cur"></div>
        ${owner ? '<button class="btn small" id="addcur" type="button">+ Валюта</button>' : ''}
        <label class="f" style="margin-top:14px"><span>Общий порог «мало», шт</span><input id="th" inputmode="numeric" value="${s.threshold}" ${ro}></label>
        ${owner ? '<button class="btn primary" id="savecfg">Сохранить</button>' : '<p class="muted" style="font-size:13px;margin:0">Менять настройки может только владелец.</p>'}
      </div>
      ${owner ? `<h2>Сотрудники</h2><div class="card"><div id="ulist"></div>
        <form id="uf" style="margin-top:12px"><div class="row"><label class="f"><span>Имя</span><input id="un" maxlength="40" required autocapitalize="none"></label>
        <label class="f"><span>Пароль</span><input id="up" type="text" minlength="6" required autocomplete="off"></label></div>
        <label class="check"><input type="checkbox" id="ur"> владелец (полный доступ)</label>
        <button class="btn" type="submit" style="margin-top:8px">Добавить сотрудника</button></form></div>` : ''}
      <h2>Мой пароль</h2>
      <form class="card" id="pw"><label class="f"><span>Старый пароль</span><input type="password" id="po" autocomplete="current-password" required></label>
        <label class="f"><span>Новый пароль (минимум 6 символов)</span><input type="password" id="pn" autocomplete="new-password" minlength="6" required></label>
        <button class="btn" type="submit">Сменить пароль</button></form>
      ${owner ? '<h2>Импорт</h2><div class="card stack"><a class="btn" href="#/import">Добавить накладную поставщика</a></div>' : ''}
      <h2>Резервная копия</h2>
      <div class="card stack"><a class="btn" href="/api/export/products.csv" download>Скачать товары (CSV)</a>
        <a class="btn" href="/api/export/movements.csv" download>Скачать историю операций (CSV)</a></div>
      <div style="margin-top:24px"><button class="btn" id="logout">Выйти</button></div>`;

    const drawCur = () => {
      $('#cur').innerHTML = rows.map((c, i) => `<div class="row" style="align-items:flex-end">
        <label class="f" style="flex:1"><span>Код валюты</span><input data-k="code" data-i="${i}" value="${esc(c.code)}" maxlength="10" ${ro}></label>
        <label class="f" style="flex:2"><span>Курс к ${esc($('#base').value || s.base_currency)}</span><input data-k="rate" data-i="${i}" inputmode="decimal" value="${c.rate || ''}" placeholder="не задан" ${ro}></label>
        ${owner ? `<button type="button" class="icon-btn" data-rm="${i}" style="flex:none;margin-bottom:14px" aria-label="Удалить">✕</button>` : ''}</div>`).join('');
      $$('#cur input').forEach((inp) => inp.addEventListener('input', () => { const r = rows[Number(inp.dataset.i)]; r[inp.dataset.k] = inp.dataset.k === 'rate' ? numVal(inp) : inp.value; }));
      $$('[data-rm]').forEach((b) => b.addEventListener('click', () => { rows.splice(Number(b.dataset.rm), 1); drawCur(); }));
    };
    drawCur();
    const ac = $('#addcur'); if (ac) ac.addEventListener('click', () => { rows.push({ code: '', rate: 0 }); drawCur(); });
    const bs = $('#base'); if (bs) bs.addEventListener('input', () => { $$('#cur .f span').forEach((sp) => { if (sp.textContent.startsWith('Курс к')) sp.textContent = 'Курс к ' + bs.value; }); });
    const sv = $('#savecfg');
    if (sv) sv.addEventListener('click', () => run(sv, async () => {
      state.settings = await api('/settings', { method: 'PUT', body: { base_currency: $('#base').value, threshold: numVal($('#th')), currencies: rows } });
      toast('Сохранено'); vSettings();
    }));

    const drawUsers = (list) => {
      $('#ulist').innerHTML = list.map((u) => `<div class="mv" style="margin-top:8px"><div class="grow"><div class="name">${esc(u.name)}</div><div class="sub">${u.role === 'owner' ? 'владелец' : 'сотрудник'}</div></div>
        <button class="btn small" data-reset="${u.id}" data-name="${esc(u.name)}">Пароль</button>
        ${u.id !== state.user.id ? `<button class="btn small danger" data-deluser="${u.id}" data-name="${esc(u.name)}">Удалить</button>` : ''}</div>`).join('');
      $$('[data-reset]').forEach((b) => b.addEventListener('click', () => {
        const pw = prompt(`Новый пароль для «${b.dataset.name}» (минимум 6 символов):`);
        if (pw) run(b, async () => { await api(`/users/${b.dataset.reset}/password`, { method: 'POST', body: { password: pw } }); toast('Пароль изменён'); });
      }));
      $$('[data-deluser]').forEach((b) => b.addEventListener('click', () => {
        if (!confirm(`Удалить пользователя «${b.dataset.name}»? Его операции в истории сохранятся.`)) return;
        run(b, async () => { await api('/users/' + b.dataset.deluser, { method: 'DELETE' }); drawUsers(await api('/users')); });
      }));
    };
    if (owner) {
      drawUsers(users);
      $('#uf').addEventListener('submit', (e) => {
        e.preventDefault();
        run($('#uf button'), async () => {
          await api('/users', { method: 'POST', body: { name: $('#un').value, password: $('#up').value, role: $('#ur').checked ? 'owner' : 'staff' } });
          toast('Сотрудник добавлен'); $('#un').value = ''; $('#up').value = ''; drawUsers(await api('/users'));
        });
      });
    }
    $('#pw').addEventListener('submit', (e) => {
      e.preventDefault();
      run($('#pw button'), async () => { await api('/me/password', { method: 'POST', body: { old_password: $('#po').value, new_password: $('#pn').value } }); toast('Пароль изменён'); $('#pw').reset(); });
    });
    $('#logout').addEventListener('click', () => run($('#logout'), async () => { await api('/logout', { method: 'POST' }); state.user = null; location.hash = '#/'; renderAuth(false); }));
  }


  /* ---------- импорт накладной ---------- */
  const ALIAS = {
    name: ['название', 'товар', 'наименование', 'name'],
    qty: ['количество', 'кол-во', 'колво', 'qty'],
    price: ['цена', 'цена закупки', 'цена за шт', 'цена за шт.', 'price'],
    sale_price: ['цена продажи', 'продажа', 'sale_price'],
    category: ['категория', 'category'],
    description: ['описание', 'description'],
    code: ['код', 'артикул', 'code'],
    supplier: ['поставщик', 'supplier'],
  };
  function parseDelimited(text) {
    text = text.replace(/^﻿/, '').trim();
    if (!text) return [];
    const first = text.split(/\r?\n/)[0];
    const count = (ch) => first.split(ch).length - 1;
    const delim = count('\t') ? '\t' : (count(';') && count(';') >= count(',') ? ';' : ',');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }
  function tableToItems(rows) {
    if (rows.length < 2) throw new Error('Нужна строка заголовков и хотя бы одна строка товаров');
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const idx = {};
    for (const [k, names] of Object.entries(ALIAS)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) idx[k] = i; }
    for (const k of ['name', 'qty', 'price']) {
      if (idx[k] === undefined) throw new Error(`Нет столбца «${ALIAS[k][0]}». Первая строка должна быть заголовками.`);
    }
    const toNum = (v) => { const s = String(v ?? '').replace(/\s/g, '').replace(',', '.'); return s === '' ? '' : Number(s); };
    return rows.slice(1).map((r) => {
      const get = (k) => (idx[k] === undefined ? '' : String(r[idx[k]] ?? '').trim());
      return { name: get('name'), qty: toNum(get('qty')), price: toNum(get('price')), sale_price: toNum(get('sale_price')),
        category: get('category'), description: get('description'), code: get('code'), supplier: get('supplier') };
    });
  }

  async function vImport() {
    setHead('Накладная', { back: '#/settings', tab: '' });
    if (state.user.role !== 'owner') { view().innerHTML = '<div class="empty">Импорт доступен только владельцу.</div>'; return; }
    loading();
    const cats = await api('/categories');
    const cur0 = state.settings.currencies[0] ? state.settings.currencies[0].code : base();
    const lines = [{ name: '', qty: '', price: '', category: '', sale_price: '' }];
    const num = (v) => { const s = String(v ?? '').replace(/\s/g, '').replace(',', '.'); return s === '' ? 0 : Number(s); };
    view().innerHTML = `
      <p class="muted" style="margin:0 4px 6px">Внесите товары из накладной поставщика. Они запишутся на склад приходом, а себестоимость посчитается сама.</p>
      <form id="imf" novalidate>
        <h2>О накладной</h2>
        <div class="card">
          <div class="row">
            <label class="f"><span>Номер накладной</span><input id="invoice" maxlength="60" autocomplete="off" placeholder="не обязательно"></label>
            <label class="f"><span>Дата покупки</span><input id="idate" type="date" value="${todayStr()}" max="${todayStr()}"></label>
          </div>
          <label class="f" style="margin-bottom:0"><span>Поставщик</span><input id="isup" maxlength="120" autocomplete="off" placeholder="не обязательно"></label>
        </div>
        <h2>Деньги</h2>
        <div class="card">
          <div class="row">
            <label class="f"><span>В какой валюте закупка</span><select id="icur">${currencyOptions(cur0)}</select></label>
            <label class="f" id="irbox"><span>Курс: сколько ${esc(base())} за 1 <span id="icn">${esc(cur0)}</span></span><input id="irate" inputmode="decimal" value="${rateFor(cur0) || ''}" placeholder="например 1811"></label>
          </div>
          <label class="f" style="margin-bottom:0"><span>Доставка и другие расходы на всю партию, ${esc(base())}</span>
            <input id="iexp" inputmode="decimal" placeholder="0">
            <small>Всё, что вы заплатили сверх цены товара. Если доставка была в долларах, умножьте на курс: например 198 × 12 000 = 2 376 000. Расходы приложение распределит по товарам само.</small></label>
        </div>
        <h2>Товары</h2>
        <div id="ilines"></div>
        <button type="button" class="btn" id="addline">+ Добавить товар</button>
        <div class="calc" id="isum" style="margin-top:12px"></div>
        <details class="card" style="margin-bottom:14px">
          <summary style="cursor:pointer;font-weight:600">Или вставить готовую таблицу</summary>
          <div style="margin-top:12px">
            <textarea id="itext" rows="6" spellcheck="false" placeholder="Название;Количество;Цена;Категория;Описание"></textarea>
            <small class="muted">Первая строка: заголовки. Обязательные: Название, Количество, Цена. Можно вставить из Excel.</small>
            <div class="row" style="margin-top:10px">
              <label class="btn small" style="cursor:pointer">Выбрать файл<input type="file" id="ifile" accept=".csv,text/csv,text/plain" hidden></label>
              <button type="button" class="btn small" id="fill">Разложить по строкам</button>
            </div>
          </div>
        </details>
        <datalist id="icats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
        <button class="btn primary" type="submit">Дальше: проверить</button>
      </form>
      <div id="ipreview"></div>`;

    const curCode = () => $('#icur').value;
    const updSum = () => {
      const sumC = lines.reduce((s, l) => s + (num(l.qty) || 0) * (num(l.price) || 0), 0);
      const rate = curCode() === base() ? 1 : num($('#irate').value);
      const exp = num($('#iexp').value) || 0;
      const goods = sumC * (rate || 0);
      $('#isum').innerHTML = `Сумма товаров по накладной: <b>${fmt(sumC)} ${esc(curCode())}</b>
        <div class="muted">Сверьте с итогом на бумаге.</div>` +
        (rate > 0 ? `<div class="muted">В ${esc(base())}: товары ${money(goods)} + расходы ${money(exp)} = <b style="color:var(--text)">${money(goods + exp)}</b></div>` : '');
    };
    const drawLines = () => {
      const cc = esc(curCode());
      $('#ilines').innerHTML = lines.map((l, i) => `
        <div class="card" style="margin-bottom:10px">
          <div style="display:flex;gap:6px;align-items:flex-start">
            <label class="f" style="flex:1;margin-bottom:10px"><span>Товар ${i + 1}</span>
              <input data-k="name" data-i="${i}" value="${esc(l.name)}" placeholder="Например: Полотенце 40×40" autocomplete="off"></label>
            ${lines.length > 1 ? `<button type="button" class="icon-btn" data-rm="${i}" aria-label="Убрать товар" style="margin-top:20px;color:var(--muted)">✕</button>` : ''}
          </div>
          <div class="row">
            <label class="f"><span>Сколько, шт</span><input data-k="qty" data-i="${i}" inputmode="numeric" value="${esc(l.qty)}"></label>
            <label class="f"><span>Цена за 1 шт, ${cc}</span><input data-k="price" data-i="${i}" inputmode="decimal" value="${esc(l.price)}"></label>
          </div>
          <div class="row">
            <label class="f" style="margin-bottom:0"><span>Категория</span><input data-k="category" data-i="${i}" list="icats" value="${esc(l.category)}" autocomplete="off" placeholder="не обязательно"></label>
            <label class="f" style="margin-bottom:0"><span>Цена продажи, ${esc(base())}</span><input data-k="sale_price" data-i="${i}" inputmode="decimal" value="${esc(l.sale_price)}" placeholder="не обязательно"></label>
          </div>
        </div>`).join('');
      updSum();
    };
    $('#ilines').addEventListener('input', (e) => {
      const t = e.target; if (!t.dataset.k) return;
      lines[Number(t.dataset.i)][t.dataset.k] = t.value; updSum();
    });
    $('#ilines').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]'); if (!b) return;
      lines.splice(Number(b.dataset.rm), 1); drawLines();
    });
    $('#addline').addEventListener('click', () => {
      lines.push({ name: '', qty: '', price: '', category: '', sale_price: '' }); drawLines();
      const all = $$('#ilines [data-k=name]'); all[all.length - 1].focus();
    });
    const syncCur = () => { $('#irbox').hidden = curCode() === base(); $('#icn').textContent = curCode(); };
    $('#icur').addEventListener('change', () => { $('#irate').value = rateFor(curCode()) || ''; syncCur(); drawLines(); });
    $('#irate').addEventListener('input', updSum);
    $('#iexp').addEventListener('input', updSum);
    $('#ifile').addEventListener('change', async (e) => { const f = e.target.files[0]; if (f) $('#itext').value = await f.text(); });
    $('#fill').addEventListener('click', () => {
      try {
        const items = tableToItems(parseDelimited($('#itext').value));
        if (lines.some((l) => l.name || l.qty || l.price) && !confirm('Заменить товары в списке товарами из таблицы?')) return;
        lines.length = 0;
        items.forEach((it) => lines.push({ ...it, qty: it.qty === '' ? '' : String(it.qty), price: it.price === '' ? '' : String(it.price), sale_price: it.sale_price ? String(it.sale_price) : '' }));
        drawLines(); toast(`Строк в списке: ${lines.length}`);
        $('#ilines').scrollIntoView({ behavior: 'smooth' });
      } catch (err) { toast(err.message, true); }
    });
    syncCur(); drawLines();

    const buildBody = () => {
      const used = lines.filter((l) => String(l.name).trim() || String(l.qty).trim() || String(l.price).trim());
      if (!used.length) throw new Error('Добавьте хотя бы один товар');
      const cur = curCode();
      const rate = cur === base() ? 1 : num($('#irate').value);
      if (!(rate > 0)) throw new Error(`Укажите курс: сколько ${base()} за 1 ${cur}`);
      const items = used.map((l, i) => {
        if (!String(l.name).trim()) throw new Error(`Товар ${i + 1}: впишите название`);
        const q = num(l.qty);
        if (!(q > 0) || !Number.isInteger(q)) throw new Error(`«${l.name}»: укажите количество (целое число)`);
        const p = num(l.price);
        if (Number.isNaN(p) || p < 0) throw new Error(`«${l.name}»: цена указана неверно`);
        const sp = num(l.sale_price);
        if (Number.isNaN(sp) || sp < 0) throw new Error(`«${l.name}»: цена продажи указана неверно`);
        return { name: l.name, qty: q, price: p, sale_price: sp, category: l.category || '', description: l.description || '', code: l.code || '', supplier: l.supplier || '' };
      });
      const exp = num($('#iexp').value);
      if (Number.isNaN(exp) || exp < 0) throw new Error('Расходы указаны неверно');
      const d = $('#idate').value;
      return {
        invoice: $('#invoice').value, supplier: $('#isup').value, currency: cur, rate, expenses: exp,
        occurred_at: d && d !== todayStr() ? new Date(d + 'T12:00:00').toISOString() : undefined, items,
      };
    };
    $('#imf').addEventListener('submit', (e) => {
      e.preventDefault();
      run($('#imf button[type=submit]'), async () => {
        const body = buildBody();
        const p = await api('/import', { method: 'POST', body: { ...body, dry_run: true } });
        $('#ipreview').innerHTML = `
          <h2>Проверьте перед записью</h2>
          ${p.lines.map((l) => `<div class="card" style="margin-bottom:8px">
            <div class="name" style="white-space:normal">${l.n}. ${esc(l.name)}</div>
            <div class="sub" style="white-space:normal">${fmt(l.qty, 0)} шт × ${fmt(l.price)} ${esc(p.currency)}${l.share ? ` + доставка ${money(l.share)}` : ''}${l.existing ? ' · добавится к существующему товару' : ''}</div>
            <div style="margin-top:4px">Себестоимость за 1 шт.: <b class="num">${money(l.unit_cost)}</b> <span class="muted">(всего ${money(l.total_cost)})</span></div></div>`).join('')}
          <div class="calc">Итого себестоимость партии: <b>${money(p.total_cost)}</b>
            <div class="muted">Курс ${fmt(p.rate, 4)}, расходы ${money(p.expenses)}</div></div>
          <button class="btn primary" id="doimport">Записать на склад (${p.lines.length} поз.)</button>`;
        $('#doimport').addEventListener('click', () => run($('#doimport'), async () => {
          let r;
          try { r = await api('/import', { method: 'POST', body }); }
          catch (err) {
            if (!/уже импортирована/.test(err.message) || !confirm(err.message + '\n\nЗаписать всё равно?')) throw err;
            r = await api('/import', { method: 'POST', body: { ...body, force: true } });
          }
          toast(`Записано товаров: ${r.products}`);
          location.hash = '#/products';
        }));
        $('#ipreview').scrollIntoView({ behavior: 'smooth' });
      });
    });
  }

  /* ---------- запуск ---------- */
  async function boot() {
    try {
      const me = await api('/me');
      if (me.setup_needed) return renderAuth(true);
      if (!me.user) return renderAuth(false);
      state.user = me.user;
      state.settings = await api('/settings');
      buildShell();
      route();
    } catch (e) {
      app.className = 'noshell';
      app.innerHTML = `<main><div class="empty">${esc(e.message)}<br><br><button class="btn" data-reload>Повторить</button></div></main>`;
    }
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });
  window.addEventListener('hashchange', route);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  boot();
})();
