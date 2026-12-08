'use strict';
// Склад — интерфейс. Обычный JS без фреймворков. Маршруты через #/…
(() => {
  const state = { user: null, settings: null, scanStop: null, renderId: 0 };
  const app = document.getElementById('app');
  const isOwner = () => !!state.user && state.user.role === 'owner'; // роль staff = «Продавец»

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

  I.filter = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>';
  I.more = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>';

  let toastTimer;
  function toast(msg, err = false) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, err ? 4000 : 2200);
  }

  // подгрузка тяжёлой библиотеки только когда она нужна (сканер), чтобы не тормозить открытие
  const libs = {};
  function loadLib(src) {
    return (libs[src] = libs[src] || new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => { delete libs[src]; fail(new Error('Не загрузился сканер')); };
      document.head.appendChild(s);
    }));
  }
  async function api(path, { method = 'GET', body, raw, quiet } = {}) {
    const opt = { method, headers: { 'X-Requested-With': 'stock' }, credentials: 'same-origin' };
    if (raw) { opt.body = raw; opt.headers['Content-Type'] = 'image/jpeg'; }
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch('/api' + path, opt); } catch { throw new Error('Нет связи с сервером'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !quiet && path !== '/login' && path !== '/me' && path !== '/setup' && !path.startsWith('/passkey/login')) {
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
        <div class="side"><button class="round-btn" id="back" hidden aria-label="Назад">${I.back}</button><img class="brand-logo" id="logo" src="icons/icon-192.png" alt="" width="34" height="34"></div>
        <h1 id="title"></h1>
        <div class="side right" id="acts"></div>
      </header>
      <main id="view"></main>
      <nav class="tabs" aria-label="Разделы">
        <a href="#/" data-tab="home">${I.chart}<span>${isOwner() ? 'Показатели' : 'Продажи'}</span></a>
        <a href="#/products" data-tab="products">${I.box}<span>Товары</span></a>
        <a href="#/scan" data-tab="scan" class="scan" aria-label="Сканер"><span class="fab">${I.scan}</span></a>
        <a href="#/history" data-tab="history">${I.clock}<span>${isOwner() ? 'Операции' : 'История'}</span></a>
        <a href="#/settings" data-tab="more">${I.more}<span>Ещё</span></a>
      </nav>`;
    $('#back').addEventListener('click', () => { const b = $('#back').dataset.to; if (b) location.hash = b; else history.back(); });
  }
  function setHead(title, { back = '', acts = '', tab = '' } = {}) {
    $('#title').textContent = title;
    const b = $('#back'); b.hidden = !back; const lg = $('#logo'); if (lg) lg.hidden = !!back; b.dataset.to = back === true ? '' : back;
    $('#acts').innerHTML = acts;
    $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    const v = $('#view'); if (v) v.scrollTop = 0;
  }
  const view = () => $('#view');
  const loading = () => { view().innerHTML = '<div class="spin">Загрузка…</div>'; };

  /* ---------- Face ID (ключи доступа, WebAuthn) ---------- */
  const b64 = {
    enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    dec: (s) => { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - (s.length % 4)) % 4); return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
  };
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* не страшно */ } };
  const faceSupported = () => !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
  const faceEnabled = () => faceSupported() && lsGet('faceid') === '1'; // Face ID включён на этом устройстве
  // Когда просить Face ID: '0' — при каждом открытии, '5' / '30' — если не пользовались столько минут, 'never' — не просить
  const lockMode = () => { const v = lsGet('faceidLockMode'); return v || (lsGet('faceidLock') === '0' ? 'never' : '5'); };
  const lockAfterMs = () => (lockMode() === '0' ? 5000 : Number(lockMode()) * 60000);
  const setActive = () => lsSet('lastActive', String(Date.now()));
  const idleMs = () => Date.now() - Number(lsGet('lastActive') || 0);
  const deviceLabel = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Устройство');
  const FACE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2"/><path d="M9 9v1.5M15 9v1.5M12 9v4h-1M9 16c1.7 1.3 4.3 1.3 6 0"/></svg>';
  const faceError = (e) => {
    if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return 'Face ID отменён или не подтверждён';
    if (e && e.name === 'InvalidStateError') return 'Face ID уже включён на этом устройстве';
    return (e && e.message) || 'Не удалось выполнить Face ID';
  };

  async function faceLogin() {
    const o = await api('/passkey/login/options', { method: 'POST', body: {} });
    const cred = await navigator.credentials.get({ publicKey: { challenge: b64.dec(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: 60000 } });
    await api('/passkey/login/verify', { method: 'POST', body: { id: cred.id, response: {
      clientDataJSON: b64.enc(cred.response.clientDataJSON), authenticatorData: b64.enc(cred.response.authenticatorData), signature: b64.enc(cred.response.signature) } } });
    lsSet('faceid', '1'); setActive();
  }
  async function faceRegister() {
    const o = await api('/passkey/register/options', { method: 'POST', body: {} });
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: b64.dec(o.challenge), rp: o.rp,
      user: { id: b64.dec(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      attestation: 'none', timeout: 60000,
      excludeCredentials: o.excludeCredentials.map((x) => ({ type: 'public-key', id: b64.dec(x.id) })),
    } });
    await api('/passkey/register/verify', { method: 'POST', body: { id: cred.id, label: deviceLabel(), response: {
      clientDataJSON: b64.enc(cred.response.clientDataJSON), attestationObject: b64.enc(cred.response.attestationObject) } } });
    lsSet('faceid', '1'); setActive();
  }

  // Блокировка при открытии: закрывает экран, пока не подтвердят Face ID
  let locked = false, hiddenAt = 0;
  const shouldLock = () => !!state.user && faceEnabled() && lockMode() !== 'never' && idleMs() > lockAfterMs();
  function showLock() {
    if (locked) return;
    locked = true;
    const el = document.createElement('div');
    el.id = 'lock'; el.className = 'lock';
    el.innerHTML = `<div class="lock-card"><div class="lock-ic">${FACE_ICON}</div><h1>Склад заблокирован</h1>
      <p>Подтвердите Face ID, чтобы продолжить.</p>
      <button class="btn primary" id="unlock" type="button">Разблокировать</button>
      <button class="btn small" id="lockout" type="button" style="margin-top:12px">Войти по паролю</button></div>`;
    document.body.appendChild(el);
    const unlock = async (silent) => {
      try {
        await faceLogin();
        const me = await api('/me');
        el.remove(); locked = false; setActive();
        if (me.user && (!state.user || me.user.id !== state.user.id)) { state.user = me.user; buildShell(); route(); }
      } catch (e) { if (!silent) toast(faceError(e), true); }
    };
    $('#unlock', el).addEventListener('click', () => unlock(false));
    $('#lockout', el).addEventListener('click', async () => {
      try { await api('/logout', { method: 'POST' }); } catch { /* всё равно выходим */ }
      el.remove(); locked = false; state.user = null; renderAuth(false);
    });
    unlock(true); // сразу пробуем показать Face ID; если браузер не разрешил без нажатия, останется кнопка
  }
  // помним, когда приложением пользовались в последний раз (в том числе если его закрыли и открыли заново)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); if (!locked) setActive(); }
    else if (hiddenAt && shouldLock()) showLock();
  });
  window.addEventListener('pagehide', () => { if (!locked) setActive(); });
  setInterval(() => { if (!document.hidden && !locked && state.user) setActive(); }, 20000);

  /* ---------- полоска подсказок на главном экране ---------- */
  const tipsOn = () => lsGet('tips') !== '0';
  const TIP_KIND = { data: 'Из ваших данных', tip: 'Совет', idea: 'Идея', custom: 'Ваша заметка' };
  let tickTimer = null;
  function stopTicker() { if (tickTimer) clearInterval(tickTimer); tickTimer = null; }
  async function startTicker() {
    stopTicker();
    if (!$('#ticker') || !tipsOn()) return;
    let tips;
    try { tips = await api('/tips'); } catch { return; }
    const el = $('#ticker');
    if (!el || !tips.length) return;
    el.hidden = false;
    const reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); // без анимации: меняется только по нажатию
    const ms = Number(lsGet('tickMs')) || 7000;
    const body = el.querySelector('.tk-body');
    let i = 0;
    const apply = () => {
      const t = tips[i];
      el.dataset.kind = t.kind;
      el.querySelector('.tk-kind').textContent = TIP_KIND[t.kind] || 'Совет';
      el.querySelector('.tk-text').textContent = t.text;
      el.querySelector('.tk-count').textContent = `${i + 1}/${tips.length}`;
      body.classList.remove('out');
    };
    const show = (n, animate) => {
      i = (n + tips.length) % tips.length;
      if (animate && !reduce) { body.classList.add('out'); setTimeout(() => { if ($('#ticker') === el) apply(); }, 350); } else apply();
    };
    const restart = () => {
      stopTicker();
      if (!reduce && tips.length > 1) tickTimer = setInterval(() => { if (!document.hidden && $('#ticker') === el) show(i + 1, true); else if ($('#ticker') !== el) stopTicker(); }, ms);
    };
    el.addEventListener('click', () => { show(i + 1, true); restart(); });
    show(0, false);
    restart();
  }

  /* ---------- вход ---------- */
  function renderAuth(setup) {
    stopScan();
    app.className = 'noshell';
    app.innerHTML = `
      <main><div class="center-card">
        <div class="brand-row"><img class="brand-logo big" src="icons/icon-192.png" alt="" width="52" height="52"><h1>Склад</h1></div>
        <p>${setup ? 'Первый запуск. Создайте аккаунт владельца: он сможет добавлять сотрудников.' : 'Войдите, чтобы продолжить.'}</p>
        ${!setup && faceEnabled() ? `<button class="btn primary" id="faceBtn" type="button" style="margin-bottom:10px">${FACE_ICON} Войти по Face ID</button><p class="muted" style="text-align:center;margin:0 0 14px">или по паролю</p>` : ''}
        <form id="auth" autocomplete="on">
          <label class="f"><span>Имя</span><input name="name" autocomplete="username" required maxlength="40" autocapitalize="none"></label>
          <label class="f"><span>Пароль${setup ? ' (минимум 6 символов)' : ''}</span><input name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="6"></label>
          <button class="btn primary" type="submit">${setup ? 'Создать и войти' : 'Войти'}</button>
        </form>
      </div></main>`;
    const fb = $('#faceBtn');
    if (fb) fb.addEventListener('click', () => run(fb, async () => {
      try { await faceLogin(); } catch (e) { throw new Error(faceError(e)); }
      await boot();
    }));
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
    stopTicker();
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
      else if (seg[0] === 'reports') await vHome();
      else if (seg[0] === 'settings') await vSettings();
      else if (seg[0] === 'quick' || seg[0] === 'import') await vQuick();
      else location.hash = '#/';
    } catch (e) {
      if (id !== state.renderId) return;
      setHead('Ошибка', { back: '#/' });
      view().innerHTML = `<div class="empty">${esc(e.message)}<br><br><button class="btn" data-reload>Обновить</button></div>`;
    }
  }
  const stale = (id) => id !== state.renderId;

  /* ---------- главная ---------- */
  async function vHomeSeller() {
    const id = state.renderId;
    setHead('Мои продажи', { tab: 'home' });
    loading();
    let period = state.period || 'today';
    const mv = await api('/movements?limit=5');
    if (stale(id)) return;
    view().innerHTML = `
      <div class="ticker" id="ticker" hidden aria-live="off"><div class="tk-body"><div class="tk-kind"></div><div class="tk-text"></div></div><div class="tk-count"></div></div>
      <div class="metric-hero" id="hero"><div class="mh-label">Продано</div><div class="mh-value">…</div></div>
      <div class="seg" id="seg"><button data-p="today">Сегодня</button><button data-p="week">Неделя</button><button data-p="month">Месяц</button></div>
      <h2>Заканчивается</h2><div id="low"></div>
      <h2>Мои последние продажи</h2>
      ${mv.items.length ? mv.items.map(mvRow).join('') : '<div class="card muted">Продаж пока нет. Откройте товар и нажмите «Продать».</div>'}
      ${mv.items.length ? '<p style="text-align:center"><a class="muted" href="#/history" style="display:inline-block;padding:10px">Все мои продажи</a></p>' : ''}`;
    const mark = () => $$('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.p === period));
    const load = async () => {
      let r;
      try { r = await api('/reports?' + periodQuery(period)); } catch (e) { toast(e.message, true); return; }
      if (stale(id) || !$('#hero')) return;
      $('#hero').innerHTML = `<div class="mh-label">Продано за период</div><div class="mh-value">${money(r.period.revenue)}</div><div class="mh-sub">${fmt(r.period.sold_units, 0)} шт</div>`;
      $('#low').innerHTML = r.low.length ? `<div class="list">${r.low.slice(0, 8).map(productItem).join('')}</div>` : '<div class="card muted">Всё в порядке: ничего не заканчивается.</div>';
    };
    $$('#seg button').forEach((b) => b.addEventListener('click', () => { period = b.dataset.p; state.period = period; mark(); load(); }));
    mark();
    startTicker();
    await load();
  }
  const periodQuery = (p) => {
    if (p === 'today') { const d = new Date(); d.setHours(0, 0, 0, 0); return 'from=' + encodeURIComponent(d.toISOString()); }
    return 'days=' + (p === 'week' ? 7 : 30);
  };
  async function vHome() {
    if (!isOwner()) return vHomeSeller();
    const id = state.renderId;
    setHead('Показатели', { tab: 'home' });
    loading();
    let period = state.period || 'today';
    const mv = await api('/movements?limit=5');
    if (stale(id)) return;
    view().innerHTML = `
      <div class="ticker" id="ticker" hidden aria-live="off"><div class="tk-body"><div class="tk-kind"></div><div class="tk-text"></div></div><div class="tk-count"></div></div>
      <div class="metric-hero" id="hero"><div class="mh-label">Стоимость остатков</div><div class="mh-value">…</div></div>
      <div class="seg" id="seg">
        <button data-p="today">Сегодня</button><button data-p="week">Неделя</button><button data-p="month">Месяц</button>
      </div>
      <div class="trio" id="trio"></div>
      <div class="card" id="pmore" style="margin-top:10px"></div>
      <h2>Заканчивается</h2><div id="low"></div>
      <h2>Последние операции</h2>
      ${mv.items.length ? mv.items.map(mvRow).join('') : '<div class="card muted">Операций пока нет. Откройте товар и нажмите «Приход».</div>'}
      ${mv.items.length ? '<p style="text-align:center"><a class="muted" href="#/history" style="display:inline-block;padding:10px">Вся история</a></p>' : ''}`;
    bindMvDelete(view(), () => vHome());
    const mark = () => $$('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.p === period));
    const load = async () => {
      let r;
      try { r = await api('/reports?' + periodQuery(period)); } catch (e) { toast(e.message, true); return; }
      if (stale(id) || !$('#hero')) return;
      const inv = r.inventory, p = r.period;
      $('#hero').innerHTML = `<div class="mh-label">Стоимость остатков</div><div class="mh-value">${money(inv.value)}</div>
        <div class="mh-sub">${fmt(inv.units, 0)} шт · в наличии ${fmt(inv.in_stock, 0)} из ${fmt(inv.products, 0)} позиций</div>`;
      $('#trio').innerHTML = `
        <div><div class="l">Поступило</div><div class="v">${fmt(p.received_units, 0)}</div><div class="s">шт</div></div>
        <div><div class="l">Продано</div><div class="v">${fmt(p.sold_units, 0)}</div><div class="s">шт</div></div>
        <div><div class="l">Прибыль</div><div class="v" style="color:${p.profit < 0 ? 'var(--bad)' : p.profit > 0 ? 'var(--ok)' : 'inherit'}">${fmt(p.profit, 0)}</div><div class="s">${esc(base())}</div></div>`;
      $('#pmore').innerHTML = `<dl class="kv">
        <dt>Выручка ≈</dt><dd>${money(p.revenue)}</dd>
        <dt>Себестоимость проданного</dt><dd>${money(p.cogs)}</dd>
        <dt>Списания и недостача</dt><dd>${money(p.loss)} (${fmt(p.loss_units, 0)} шт)</dd></dl>
        <p class="muted" style="font-size:12px;margin:10px 0 0">Суммы примерные: считаются по записанным операциям.</p>`;
      $('#low').innerHTML = r.low.length
        ? `<div class="list">${r.low.slice(0, 5).map(productItem).join('')}</div>${r.low.length > 5 ? `<p style="text-align:center"><a class="muted" href="#/products?low=1" style="display:inline-block;padding:10px">Все (${r.low.length})</a></p>` : ''}`
        : '<div class="card muted">Всё в порядке: ничего не заканчивается.</div>';
    };
    $$('#seg button').forEach((b) => b.addEventListener('click', () => { period = b.dataset.p; state.period = period; mark(); load(); }));
    mark();
    startTicker();
    await load();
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
    setHead('Товары', { tab: 'products', acts: isOwner() ? `<a class="round-btn" href="#/product/new" aria-label="Добавить товар">${I.plus}</a>` : '' });
    const cats = await api('/categories');
    if (stale(id)) return;
    const filterOn = !!(q.get('category') || q.get('low') === '1');
    view().innerHTML = `
      <div class="toolbar">
        <a class="round-btn" href="#/scan" aria-label="Сканер">${I.scan}</a>
        <div class="search">${I.search}<input type="search" id="q" placeholder="Поиск" value="${esc(q.get('q') || '')}" enterkeyhint="search"></div>
        <button class="round-btn" id="fbtn" type="button" aria-label="Фильтр">${I.filter}<i class="dot" id="fdot" ${filterOn ? '' : 'hidden'}></i></button>
      </div>
      <div class="card" id="fpanel" style="margin-bottom:12px" ${filterOn ? '' : 'hidden'}>
        <label class="f"><span>Категория</span><select id="cat"><option value="">Все категории</option>${cats.map((c) => `<option ${q.get('category') === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="check"><input type="checkbox" id="low" ${q.get('low') === '1' ? 'checked' : ''}> Только заканчивающиеся</label>
      </div>
      <div id="plist" class="list"></div>
      ${isOwner() ? '<a class="btn" href="#/quick" style="margin-top:14px">Добавить сразу много товаров</a>' : ''}`;
    let timer, seq = 0;
    const load = async () => {
      if (!$('#plist')) return; // экран уже закрыт
      const my = ++seq;
      const on = !!($('#cat').value || $('#low').checked);
      $('#fdot').hidden = !on;
      const params = new URLSearchParams({ q: $('#q').value, category: $('#cat').value, low: $('#low').checked ? '1' : '' });
      try {
        const list = await api('/products?' + params);
        if (my !== seq || !$('#plist')) return;
        const searching = on || $('#q').value.trim() !== '';
        $('#plist').innerHTML = list.length ? list.map(productItem).join('')
          : searching ? `<div class="empty"><div class="big">${I.search}</div>Ничего не найдено</div>`
            : `<div class="empty"><div class="big">${I.box}</div>Товаров пока нет${isOwner() ? '<br><br><div class="stack"><a class="btn primary" href="#/quick">Добавить сразу много товаров</a><a class="btn" href="#/product/new">Добавить один товар</a></div>' : ''}</div>`;
      } catch (e) { toast(e.message, true); }
    };
    $('#fbtn').addEventListener('click', () => { $('#fpanel').hidden = !$('#fpanel').hidden; });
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
    setHead('Товар', { back: '#/products', tab: 'products', acts: isOwner() ? `<a class="round-btn" href="#/product/${p.id}/edit" aria-label="Изменить">${I.edit}</a>` : '' });
    const margin = p.sale_price > 0 && p.cost > 0 ? Math.round(((p.sale_price - p.cost) / p.sale_price) * 100) : null;
    const b = p.buy || {};
    const buyBlock = isOwner() && b.currency !== base() && (p.has_receipt || b.price > 0) ? `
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
      ${p.out ? `<div class="warn out"><b>Нет в наличии.</b>${isOwner() ? ' Нужен новый приход.' : ''}</div>`
        : p.low ? `<div class="warn"><b>Товар заканчивается:</b> осталось ${fmt(p.stock, 0)} шт (порог ${fmt(p.threshold_eff, 0)}).</div>` : ''}
      <div class="hero">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="${esc(p.name)}">` : I.box}</div>
      <h3 style="margin:14px 4px 0;font-size:20px;line-height:1.25;overflow-wrap:anywhere">${esc(p.name)}</h3>
      <div class="card" style="margin-top:10px">
        <div class="row" style="align-items:center">
          <div><div class="muted" style="font-size:13px">Остаток</div><div style="font-size:34px;font-weight:700;line-height:1.1" class="num">${fmt(p.stock, 0)} <small style="font-size:16px;font-weight:500" class="muted">шт</small></div></div>
          <div style="text-align:right;flex:none">${stockBadge(p)}<div class="sub" style="margin-top:6px">${esc(p.code)}</div></div>
        </div>
      </div>
      ${isOwner() ? `<div class="row" style="margin:12px 0 4px"><a class="btn primary" href="#/move/${p.id}/in">Приход</a><a class="btn" href="#/move/${p.id}/sale">Продажа</a></div>
      <p style="text-align:center;margin:0 0 12px"><a class="muted" style="display:inline-block;padding:10px 12px" href="#/move/${p.id}/writeoff">Списание</a> · <a class="muted" style="display:inline-block;padding:10px 12px" href="#/move/${p.id}/adjust">Пересчёт остатка</a></p>
      <div class="grid2">
        <div class="stat"><div class="v">${p.sale_price ? money(p.sale_price) : '—'}</div><div class="l">цена продажи</div></div>
        <div class="stat"><div class="v">${p.cost ? money(p.cost) : '—'}</div><div class="l">себестоимость${p.has_receipt ? ' (средняя)' : ''}</div></div>
        <div class="stat"><div class="v">${margin === null ? '—' : margin + '%'}</div><div class="l">маржа</div></div>
        <div class="stat"><div class="v">${money(Math.max(p.stock, 0) * p.cost)}</div><div class="l">стоимость остатка</div></div>
      </div>`
      : `<div class="stat" style="margin:12px 0"><div class="v">${p.sale_price ? money(p.sale_price) : '—'}</div><div class="l">цена продажи</div></div>
      <a class="btn primary" href="#/move/${p.id}/sale" style="margin-bottom:6px">Продать</a>`}
      ${buyBlock}
      <h2>О товаре</h2>
      <div class="card"><dl class="kv">
        <dt>Категория</dt><dd>${esc(p.category) || '—'}</dd>
        ${isOwner() ? `<dt>Поставщик</dt><dd>${esc(p.supplier) || '—'}</dd>
        <dt>Порог «мало»</dt><dd>${fmt(p.threshold_eff, 0)} шт${p.threshold === null ? ' (общий)' : ''}</dd>` : ''}
      </dl>
      ${p.description ? `<p style="margin:14px 0 0;white-space:pre-wrap">${esc(p.description)}</p>` : ''}
      ${p.notes ? `<p class="muted" style="margin:10px 0 0;white-space:pre-wrap"><b>Заметки:</b> ${esc(p.notes)}</p>` : ''}</div>
      ${isOwner() ? `      <h2>QR-код для сканера</h2>
      <div class="card qrbox"><div class="qr">${qrSvg(p.code)}</div>
        <div class="grow"><div class="name">${esc(p.code)}</div><p class="sub" style="white-space:normal;margin:4px 0 10px">Распечатайте и наклейте на товар или коробку.</p>
        <button class="btn small" id="print">Печать этикетки</button></div></div>` : ''}
      <h2>Последние операции</h2>
      ${p.movements.length ? p.movements.map((m) => mvRow(m, false)).join('') : '<div class="card muted">Операций пока нет.</div>'}
      ${p.movements.length ? `<p style="text-align:center"><a class="muted" href="#/history?p=${p.id}">Вся история товара</a></p>` : ''}
      ${state.user.role === 'owner' ? '<div style="margin-top:24px"><button class="btn danger" id="del">Удалить товар</button></div>' : ''}`;
    const printBtn = $('#print');
    if (printBtn) printBtn.addEventListener('click', () => {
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
  // «Посчитать из юаней»: себестоимость 1 шт. = (цена × курс × кол-во + расходы на партию) ÷ кол-во
  const fxCode = () => (state.settings.currencies[0] && state.settings.currencies[0].code) || 'CNY';
  const savedRate = () => { try { return localStorage.getItem('fxRate') || ''; } catch { return ''; } };
  function calcHtml() {
    return `<button type="button" class="btn small" id="calcbtn" style="margin-bottom:14px">Посчитать из юаней</button>
      <div class="card" id="calcbox" hidden style="margin-bottom:14px">
        <label class="f"><span>Цена за 1 шт., юаней</span><input id="cy_price" inputmode="decimal"></label>
        <label class="f"><span>Курс: сколько ${esc(base())} за 1 юань</span><input id="cy_rate" inputmode="decimal" value="${esc(savedRate())}"></label>
        <label class="f"><span>Доставка и другие расходы на всю партию, ${esc(base())}</span><input id="cy_exp" inputmode="decimal" placeholder="0"><small>Делятся на количество штук.</small></label>
        <div class="calc" id="cy_res"></div>
        <button type="button" class="btn primary" id="cy_apply">Подставить в себестоимость</button>
      </div>`;
  }
  function bindCalc({ qtyEl, costEl, noteEl }) {
    const get = () => {
      const price = numVal($('#cy_price')), rate = numVal($('#cy_rate')), exp = numVal($('#cy_exp'));
      const qty = Math.max(qtyEl ? numVal(qtyEl) : 1, 1);
      const unit = rate > 0 ? calcUnit({ price, rate, qty, shipping: exp, customs: 0, other: 0 }) : 0;
      return { price, rate, exp, qty, unit };
    };
    const upd = () => {
      const g = get();
      $('#cy_res').innerHTML = g.unit > 0 ? `Себестоимость за 1 шт.: <b>${money(g.unit)}</b>` : '<span class="muted">Введите цену и курс</span>';
    };
    $('#calcbtn').addEventListener('click', () => { $('#calcbox').hidden = !$('#calcbox').hidden; upd(); });
    $$('#calcbox input').forEach((i) => i.addEventListener('input', upd));
    if (qtyEl) qtyEl.addEventListener('input', upd);
    $('#cy_apply').addEventListener('click', () => {
      const g = get();
      if (!(g.unit > 0)) { toast('Введите цену и курс', true); return; }
      costEl.value = String(g.unit);
      costEl.dispatchEvent(new Event('input', { bubbles: true }));
      try { localStorage.setItem('fxRate', String(g.rate)); } catch { /* не страшно */ }
      if (noteEl && !noteEl.value.trim()) noteEl.value = `Расчёт: ${fmt(g.price)} ${fxCode()} × ${fmt(g.rate, 4)}${g.exp ? ' + расходы ' + fmt(g.exp, 0) + ' на партию' : ''}`;
      $('#calcbox').hidden = true; toast('Себестоимость подставлена');
    });
  }

  async function vProductForm(pid, q) {
    if (!isOwner()) { location.hash = '#/products'; return; }
    const id = state.renderId;
    setHead(pid ? 'Изменить товар' : 'Новый товар', { back: pid ? `#/product/${pid}` : '#/products', tab: 'products' });
    loading();
    const [p, cats] = await Promise.all([pid ? api('/products/' + pid) : Promise.resolve(null), api('/categories')]);
    if (stale(id)) return;
    const isNew = !p;
    const costEditable = isNew || !p.has_receipt;
    const val = (v) => (v === 0 || v === '' || v == null ? '' : v);
    view().innerHTML = `
      ${isNew ? '<p style="margin:0 4px 12px"><a href="#/quick" style="color:var(--accent);font-weight:600">Много товаров? Добавьте сразу списком →</a></p>' : ''}
      <form id="pf" novalidate>
        <div class="photo-edit">
          <div class="thumb" id="pthumb">${p && p.photo_url ? `<img src="${esc(p.photo_url)}" alt="">` : I.box}</div>
          <div class="grow stack">
            <label class="btn small" style="cursor:pointer">Сделать фото / выбрать<input type="file" id="photo" accept="image/*" hidden></label>
            ${p && p.photo_url ? '<button type="button" class="btn small danger" id="rmphoto">Убрать фото</button>' : ''}
          </div>
        </div>
        <label class="f"><span>Название *</span><input id="name" required maxlength="200" value="${esc(p ? p.name : '')}" autocomplete="off"></label>
        <label class="f"><span>Категория</span><input id="category" list="cats" maxlength="60" value="${esc(p ? p.category : '')}" autocomplete="off"><datalist id="cats">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        ${isNew ? '<label class="f"><span>Количество на складе, шт</span><input id="initial_qty" inputmode="numeric" placeholder="0"></label>' : ''}
        ${costEditable
          ? `<label class="f"><span>Себестоимость за 1 шт., ${esc(base())}</span><input id="cost" inputmode="decimal" value="${val(p ? p.cost : '')}"></label>${calcHtml()}`
          : `<div class="card muted" style="margin-bottom:14px">Себестоимость: <b style="color:var(--text)">${money(p.cost)}</b>. Меняется через «Приход».</div>`}
        <label class="f"><span>Цена продажи, ${esc(base())}</span><input id="sale_price" inputmode="decimal" value="${val(p ? p.sale_price : '')}"></label>
        <details class="card" style="margin-bottom:14px" ${q.get('code') ? 'open' : ''}>
          <summary style="cursor:pointer;font-weight:600">Ещё поля</summary>
          <div style="margin-top:12px">
            <label class="f"><span>Артикул / код</span><input id="code" maxlength="64" autocapitalize="characters" autocomplete="off" value="${esc(p ? p.code : (q.get('code') || ''))}" placeholder="${isNew ? 'Присвоится автоматически' : ''}">
              <small>${isNew ? 'Этот код попадёт в QR-этикетку. Без пробелов.' : 'Если сменить код, напечатанные QR-этикетки перестанут находить товар.'}</small></label>
            <label class="f"><span>Поставщик</span><input id="supplier" maxlength="120" value="${esc(p ? p.supplier : '')}" autocomplete="off"></label>
            <label class="f"><span>Описание</span><textarea id="description" maxlength="2000">${esc(p ? p.description : '')}</textarea></label>
            <label class="f"><span>Заметки</span><textarea id="notes" maxlength="2000">${esc(p ? p.notes : '')}</textarea></label>
            <label class="f" style="margin-bottom:0"><span>Порог «мало», шт</span><input id="threshold" inputmode="numeric" placeholder="${state.settings.threshold} (общий)" value="${p && p.threshold !== null ? p.threshold : ''}"></label>
          </div>
        </details>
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
    if (costEditable) bindCalc({ qtyEl: $('#initial_qty'), costEl: $('#cost'), noteEl: null });

    $('#pf').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!$('#name').value.trim()) { toast('Укажите название', true); $('#name').focus(); return; }
      const body = {
        name: $('#name').value, code: $('#code').value.trim(), category: $('#category').value, supplier: $('#supplier').value,
        description: $('#description').value, notes: $('#notes').value,
        sale_price: numVal($('#sale_price')), threshold: $('#threshold').value.trim() === '' ? null : numVal($('#threshold')),
      };
      if (costEditable) {
        Object.assign(body, { buy_currency: base(), buy_price: numVal($('#cost')), buy_rate: 1 });
        if (isNew) body.initial_qty = numVal($('#initial_qty'));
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
    if (!TYPE[type] || (!isOwner() && type !== 'sale')) { location.hash = '#/product/' + pid; return; }
    setHead(TYPE[type], { back: '#/product/' + pid, tab: 'products' });
    loading();
    const p = await api('/products/' + pid);
    if (stale(id)) return;
    const val = (v) => (v ? v : '');
    const head = `<div class="item" style="margin-bottom:14px">${thumb(p)}<div class="grow"><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.code)}</div></div><div class="right">${stockBadge(p)}</div></div>`;
    let fields = '';
    if (type === 'in') {
      fields = `
        <label class="f"><span>Сколько пришло, шт *</span><input id="qty" inputmode="numeric" autofocus></label>
        <label class="f"><span>Себестоимость за 1 шт., ${esc(base())}</span><input id="cost" inputmode="decimal" value="${val(p.cost)}"></label>
        ${calcHtml()}
        <div class="calc" id="calc"></div>`;
    } else if (type === 'sale') {
      fields = `
        <label class="f"><span>Сколько продано, шт *</span><input id="qty" inputmode="numeric" value="1" autofocus><small>Доступно: ${fmt(p.stock, 0)} шт</small></label>
        <label class="f"><span>Цена за 1 шт., ${esc(base())}</span><input id="price" inputmode="decimal" value="${val(p.sale_price)}"></label>
        <div class="calc" id="calc"></div>`;
    } else if (type === 'writeoff') {
      fields = `<label class="f"><span>Сколько списать, шт *</span><input id="qty" inputmode="numeric" autofocus><small>Доступно: ${fmt(p.stock, 0)} шт</small></label>`;
    } else {
      fields = `<label class="f"><span>Сколько реально на складе, шт *</span><input id="counted" inputmode="numeric" value="${p.stock}" autofocus><small>В системе сейчас: ${fmt(p.stock, 0)} шт.</small></label>
        <div class="calc" id="calc"></div>`;
    }
    view().innerHTML = `${head}<form id="mf" novalidate>${fields}
      <details class="card" style="margin-bottom:14px" ${type === 'writeoff' ? 'open' : ''}>
        <summary style="cursor:pointer;font-weight:600">Дата и заметка</summary>
        <div style="margin-top:12px">
          <label class="f"><span>Дата</span><input id="date" type="date" value="${todayStr()}" max="${todayStr()}"></label>
          <label class="f" style="margin-bottom:0"><span>${type === 'writeoff' ? 'Причина' : 'Заметка'}</span><input id="note" maxlength="500" autocomplete="off"></label>
        </div>
      </details>
      <button class="btn primary" type="submit">Записать</button></form>`;

    const upd = () => {
      const calc = $('#calc'); if (!calc) return;
      if (type === 'in') {
        const qty = numVal($('#qty')), unit = numVal($('#cost'));
        const have = Math.max(p.stock, 0);
        const newAvg = qty > 0 ? (have * p.cost + qty * unit) / (have + qty) : p.cost;
        calc.innerHTML = `Сумма прихода: <b>${money(qty * unit)}</b>
          <div class="muted">Новая средняя себестоимость: ${money(newAvg)}${p.cost ? ` (сейчас ${money(p.cost)})` : ''}</div>
          <div class="muted">Остаток после прихода: ${fmt(p.stock + qty, 0)} шт</div>`;
      } else if (type === 'sale') {
        const qty = numVal($('#qty')), price = numVal($('#price'));
        calc.innerHTML = `Сумма: <b>${money(qty * price)}</b>${isOwner() ? `<div class="muted">Прибыль ≈ ${money(qty * (price - p.cost))} (себестоимость ${money(p.cost)}/шт)</div>` : ''}`;
      } else if (type === 'adjust') {
        const d = numVal($('#counted')) - p.stock;
        calc.innerHTML = d === 0 ? 'Остаток не изменится' : `Изменение: <b>${d > 0 ? '+' : ''}${fmt(d, 0)} шт</b>`;
      }
    };
    $$('#mf input').forEach((i) => { i.addEventListener('input', upd); i.addEventListener('change', upd); });
    if (type === 'in') bindCalc({ qtyEl: $('#qty'), costEl: $('#cost'), noteEl: $('#note') });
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
        const cost = numVal($('#cost'));
        if (!(cost > 0) && !confirm('Себестоимость не указана (0). Записать так? Прибыль по этому товару будет считаться неверно.')) return;
        Object.assign(body, { currency: base(), price: cost, rate: 1 });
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
          <div class="row" style="margin-top:10px">${isOwner() ? `<a class="btn primary" href="#/product/new?code=${encodeURIComponent(code.slice(0, 64))}">Создать товар</a>` : ''}<button class="btn" id="again">Сканировать снова</button></div></div>`;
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
      if (!det && typeof jsQR === 'undefined') { try { await loadLib('vendor/jsQR.js'); } catch (e) { toast(e.message); } }
      if (!$('#scanner')) { stream.getTracks().forEach((t) => t.stop()); return; }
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
    setHead(isOwner() ? 'Операции' : 'Мои продажи', { tab: 'history', back: pid ? '#/product/' + pid : '' });
    view().innerHTML = `
      ${isOwner() ? `<div class="filters"><select id="type"><option value="">Все операции</option>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${q.get('type') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>` : ''}
      <div id="hl"></div><div id="more" style="margin-top:12px"></div>`;
    let offset = 0, lastDay = '';
    const load = async (reset) => {
      if (reset) { offset = 0; lastDay = ''; $('#hl').innerHTML = ''; }
      const params = new URLSearchParams({ limit: 50, offset });
      if (pid) params.set('product_id', pid);
      if ($('#type') && $('#type').value) params.set('type', $('#type').value);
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
    if ($('#type')) $('#type').addEventListener('change', () => load(true));
    await load(true);
  }

  /* ---------- настройки ---------- */
  async function vSettings() {
    const id = state.renderId;
    setHead('Ещё', { tab: 'more' });
    loading();
    const owner = state.user.role === 'owner';
    const [s, users] = await Promise.all([api('/settings'), owner ? api('/users') : Promise.resolve([])]);
    if (stale(id)) return;
    state.settings = s;
    const ro = owner ? '' : 'disabled';
    view().innerHTML = `
      <div class="card muted" style="margin-bottom:10px">Вы вошли как <b style="color:var(--text)">${esc(state.user.name)}</b> (${owner ? 'владелец' : 'продавец'})</div>
      ${owner ? `      <h2>Склад</h2>
      <div class="card">
        <label class="f"><span>Общий порог «мало», шт</span><input id="th" inputmode="numeric" value="${s.threshold}" ${ro}><small>Когда остаток равен этому числу или меньше, товар отмечается как «мало».</small></label>
        ${owner ? '<button class="btn primary" id="savecfg">Сохранить</button>' : '<p class="muted" style="font-size:13px;margin:0">Менять может только владелец.</p>'}
      </div>` : ''}
      ${owner ? `<h2>Продавцы и доступ</h2><div class="card"><p class="muted" style="margin:0 0 12px;font-size:13px">Продавец видит товары, остаток и цену продажи и может продавать. Себестоимость, прибыль, приход, закупка и поставщик ему не видны.</p><div id="ulist"></div>
        <form id="uf" style="margin-top:12px"><div class="row"><label class="f"><span>Имя</span><input id="un" maxlength="40" required autocapitalize="none"></label>
        <label class="f"><span>Пароль</span><input id="up" type="text" minlength="6" required autocomplete="off"></label></div>
        <label class="check"><input type="checkbox" id="ur"> дать полный доступ (владелец)</label>
        <button class="btn" type="submit" style="margin-top:8px">Добавить продавца</button></form></div>` : ''}
      ${owner ? '<h2>Уведомления в Telegram</h2><div class="card" id="tgcard"></div>' : ''}
      ${owner ? '<h2>ИИ-помощник</h2><div class="card" id="aicard"></div>' : ''}
      <h2>Подсказки на главном</h2>
      <div class="card" id="tipscard"></div>
      <h2>Face ID</h2>
      <div class="card" id="fidcard"></div>
      <h2>Мой пароль</h2>
      <form class="card" id="pw"><label class="f"><span>Старый пароль</span><input type="password" id="po" autocomplete="current-password" required></label>
        <label class="f"><span>Новый пароль (минимум 6 символов)</span><input type="password" id="pn" autocomplete="new-password" minlength="6" required></label>
        <button class="btn" type="submit">Сменить пароль</button></form>
      ${owner ? `      <h2>Резервная копия</h2>
      <div class="card stack"><a class="btn" href="/api/export/products.csv" download>Скачать товары (CSV)</a>
        <a class="btn" href="/api/export/movements.csv" download>Скачать историю операций (CSV)</a></div>` : ''}
      <div style="margin-top:24px"><button class="btn" id="logout">Выйти</button></div>`;

    const sv = $('#savecfg');
    if (sv) sv.addEventListener('click', () => run(sv, async () => {
      state.settings = await api('/settings', { method: 'PUT', body: { base_currency: s.base_currency, threshold: numVal($('#th')), currencies: s.currencies } });
      toast('Сохранено');
    }));

    const drawFace = async () => {
      const box = $('#fidcard'); if (!box) return;
      if (!faceSupported()) { box.innerHTML = '<span class="muted">Этот браузер не поддерживает вход по Face ID.</span>'; return; }
      let keys = [];
      try { keys = await api('/passkey'); } catch (e) { toast(e.message, true); }
      box.innerHTML = `
        ${keys.length ? keys.map((k) => `<div class="mv" style="margin-bottom:8px"><div class="grow"><div class="name">${esc(k.label)}</div><div class="sub">добавлено ${esc(new Date(k.created_at).toLocaleDateString('ru-RU'))}</div></div>
          <button class="btn small danger" data-delkey="${esc(k.id)}">Убрать</button></div>`).join('') : '<p class="muted" style="margin:0 0 12px">Вход по Face ID не включён. Включите его, и вместо пароля достаточно взглянуть на телефон.</p>'}
        <button class="btn primary" id="faceon" type="button">${FACE_ICON} ${keys.length ? 'Добавить это устройство' : 'Включить Face ID на этом устройстве'}</button>
        ${faceEnabled() ? `<label class="f" style="margin:14px 0 0"><span>Когда просить Face ID</span><select id="lockmode">
          ${[['0', 'Каждый раз при открытии'], ['5', 'Если не пользовались 5 минут'], ['30', 'Если не пользовались 30 минут'], ['never', 'Никогда (только при входе)']].map(([v, t]) => `<option value="${v}" ${lockMode() === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}`;
      $('#faceon').addEventListener('click', () => run($('#faceon'), async () => {
        try { await faceRegister(); } catch (e) { throw new Error(faceError(e)); }
        toast('Face ID включён'); drawFace();
      }));
      const lm = $('#lockmode'); if (lm) lm.addEventListener('change', () => { lsSet('faceidLockMode', lm.value); toast('Сохранено'); });
      $$('[data-delkey]', box).forEach((b) => b.addEventListener('click', () => {
        if (!confirm('Убрать этот ключ? Вход по Face ID с него перестанет работать.')) return;
        run(b, async () => { await api('/passkey/' + b.dataset.delkey, { method: 'DELETE' }); if (keys.length <= 1) lsSet('faceid', null); toast('Убрано'); drawFace(); });
      }));
    };
    drawFace();

    const drawTg = async () => {
      const box = $('#tgcard'); if (!box) return;
      let t;
      try { t = await api('/telegram'); } catch (e) { box.textContent = e.message; return; }
      const off = `<button class="btn small danger" id="tgoff" type="button" style="margin-top:10px">Отключить Telegram</button>`;
      if (!t.configured) {
        box.innerHTML = `<p style="margin:0 0 10px">Сообщение в Telegram сразу после каждой продажи: что продали, сколько, по какой цене, кто продал и сколько осталось.</p>
          <ol style="margin:0 0 14px;padding-left:20px;line-height:1.5">
            <li>В Telegram откройте <b>@BotFather</b> и отправьте ему <b>/newbot</b>. Придумайте имя и адрес бота.</li>
            <li>BotFather пришлёт <b>токен</b>: длинную строку с двоеточием. Скопируйте её и вставьте сюда.</li>
          </ol>
          <label class="f"><span>Токен бота</span><input id="tgtoken" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="123456789:AAH…"></label>
          <button class="btn primary" id="tgsave" type="button">Подключить бота</button>`;
        $('#tgsave').addEventListener('click', () => run($('#tgsave'), async () => {
          await api('/telegram', { method: 'PUT', body: { token: $('#tgtoken').value } });
          toast('Бот подключён'); drawTg();
        }));
        return;
      }
      if (!t.chat_id) {
        box.innerHTML = `<p style="margin:0 0 10px">Бот <b>@${esc(t.bot_username)}</b> подключён. Осталось выбрать, куда слать уведомления:</p>
          <ol style="margin:0 0 14px;padding-left:20px;line-height:1.5">
            <li>Откройте бота: <a href="https://t.me/${esc(t.bot_username)}" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600">t.me/${esc(t.bot_username)}</a> и нажмите <b>Start</b>.</li>
            <li>Или добавьте бота в нужную группу и напишите там любое сообщение.</li>
            <li>Вернитесь сюда и нажмите «Найти чат».</li>
          </ol>
          <button class="btn primary" id="tgfind" type="button">Найти чат</button>${off}`;
        $('#tgfind').addEventListener('click', () => run($('#tgfind'), async () => { await api('/telegram/connect', { method: 'POST', body: {} }); toast('Чат найден'); drawTg(); }));
      } else {
        box.innerHTML = `<p style="margin:0 0 10px">Уведомления идут в чат <b>${esc(t.chat_title)}</b> (бот @${esc(t.bot_username)}).</p>
          <label class="check"><input type="checkbox" id="tg_sale" ${t.on_sale ? 'checked' : ''}> Сообщать о каждой продаже</label>
          <label class="check"><input type="checkbox" id="tg_low" ${t.on_low ? 'checked' : ''}> Предупреждать, когда товар заканчивается</label>
          <label class="check"><input type="checkbox" id="tg_profit" ${t.show_profit ? 'checked' : ''}> Показывать прибыль с продажи</label>
          <p class="muted" style="font-size:12px;margin:2px 0 12px">Прибыль включайте, только если сообщения видите вы один (не общая группа).</p>
          <button class="btn" id="tgtest" type="button">Отправить проверочное сообщение</button>${off}`;
        for (const [id, key] of [['tg_sale', 'on_sale'], ['tg_low', 'on_low'], ['tg_profit', 'show_profit']]) {
          $('#' + id).addEventListener('change', (e) => run(null, async () => { await api('/telegram', { method: 'PUT', body: { [key]: e.target.checked } }); toast('Сохранено'); }));
        }
        $('#tgtest').addEventListener('click', () => run($('#tgtest'), async () => { await api('/telegram/test', { method: 'POST', body: {} }); toast('Сообщение отправлено, проверьте Telegram'); }));
      }
      $('#tgoff').addEventListener('click', () => {
        if (!confirm('Отключить уведомления в Telegram? Токен бота будет удалён с сервера.')) return;
        run($('#tgoff'), async () => { await api('/telegram', { method: 'DELETE' }); toast('Отключено'); drawTg(); });
      });
    };
    drawTg();

    const drawAi = async () => {
      const box = $('#aicard'); if (!box) return;
      let a;
      try { a = await api('/ai'); } catch (e) { box.textContent = e.message; return; }
      if (!a.configured) {
        box.innerHTML = `<p style="margin:0 0 10px">ИИ отвечает в Telegram на вопросы о складе обычными словами («сколько осталось чехлов BYD?», «что продали сегодня?») и читает фото накладных.</p>
          <ol style="margin:0 0 14px;padding-left:20px;line-height:1.5">
            <li>Откройте <a href="https://console.anthropic.com" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600">console.anthropic.com</a>, создайте аккаунт и пополните баланс. Там же лучше сразу поставить лимит расходов.</li>
            <li>В разделе <b>API keys</b> нажмите «Create key» и скопируйте ключ (начинается с <b>sk-ant-</b>).</li>
            <li>Вставьте ключ сюда.</li>
          </ol>
          <label class="f"><span>Ключ ИИ</span><input id="aikey" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="sk-ant-…"></label>
          <button class="btn primary" id="aisave" type="button">Подключить ИИ</button>
          <p class="muted" style="font-size:12px;margin:10px 0 0">Платный сервис: оплата по использованию, напрямую вашему аккаунту. Продавцу ИИ недоступен.</p>`;
        $('#aisave').addEventListener('click', () => run($('#aisave'), async () => {
          await api('/ai', { method: 'PUT', body: { api_key: $('#aikey').value } });
          toast('ИИ подключён'); drawAi();
        }));
        return;
      }
      const opts = (sel) => a.models.map((m) => `<option value="${esc(m.id)}" ${m.id === sel ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
      box.innerHTML = `<p style="margin:0 0 12px">ИИ подключён.${a.telegram_ready ? '' : ' Чтобы он отвечал в Telegram, подключите Telegram выше и нажмите «Найти чат».'}</p>
        <label class="f"><span>Модель для вопросов в Telegram</span><select id="ai_qa">${opts(a.model_qa)}</select></label>
        <label class="f"><span>Модель для чтения накладных</span><select id="ai_inv">${opts(a.model_invoice)}</select></label>
        <label class="check"><input type="checkbox" id="ai_tg" ${a.telegram_qa ? 'checked' : ''}> Отвечать на вопросы в Telegram</label>
        <label class="check"><input type="checkbox" id="ai_cost" ${a.allow_cost ? 'checked' : ''}> ИИ видит себестоимость и прибыль</label>
        <label class="f" style="margin-top:8px"><span>Вопросов в день не больше</span><input id="ai_limit" inputmode="numeric" value="${a.daily_limit}"></label>
        <p class="muted" style="font-size:13px;margin:0 0 12px">Сегодня: вопросов ${a.usage.qa} из ${a.daily_limit}, накладных ${a.usage.invoice} из ${a.invoice_daily_limit}. ИИ отвечает только вам в личном чате и только читает данные: менять их не может.</p>
        <button class="btn small danger" id="aioff" type="button">Отключить ИИ</button>`;
      const save = (body) => run(null, async () => { await api('/ai', { method: 'PUT', body }); toast('Сохранено'); });
      $('#ai_qa').addEventListener('change', (e) => save({ model_qa: e.target.value }));
      $('#ai_inv').addEventListener('change', (e) => save({ model_invoice: e.target.value }));
      $('#ai_tg').addEventListener('change', (e) => save({ telegram_qa: e.target.checked }));
      $('#ai_cost').addEventListener('change', (e) => save({ allow_cost: e.target.checked }));
      $('#ai_limit').addEventListener('change', (e) => save({ daily_limit: numVal(e.target) }));
      $('#aioff').addEventListener('click', () => {
        if (!confirm('Отключить ИИ? Ключ будет удалён с сервера.')) return;
        run($('#aioff'), async () => { await api('/ai', { method: 'DELETE' }); toast('ИИ отключён'); drawAi(); });
      });
    };
    drawAi();

    const drawTipsCard = async () => {
      const box = $('#tipscard'); if (!box) return;
      let custom = [];
      if (owner) { try { custom = await api('/tips/custom'); } catch { /* не страшно */ } }
      box.innerHTML = `<label class="check"><input type="checkbox" id="tips_on" ${tipsOn() ? 'checked' : ''}> Показывать подсказки на главном экране</label>
        <p class="muted" style="font-size:12px;margin:2px 0 ${owner ? 12 : 0}px">Короткие советы, идеи и сигналы из ваших данных. Это общие советы, а не финансовая консультация.</p>
        ${owner ? `<label class="f"><span>Свои подсказки (по одной в строке)</span><textarea id="tips_custom" rows="4" maxlength="4000" placeholder="Например: позвонить поставщику в пятницу">${esc(custom.join('\n'))}</textarea></label>
          <button class="btn small" id="tips_save" type="button">Сохранить свои подсказки</button>` : ''}`;
      $('#tips_on').addEventListener('change', (e) => { lsSet('tips', e.target.checked ? '1' : '0'); toast('Сохранено'); });
      const sv = $('#tips_save');
      if (sv) sv.addEventListener('click', () => run(sv, async () => { await api('/tips/custom', { method: 'PUT', body: { tips: $('#tips_custom').value.split('\n') } }); toast('Сохранено'); }));
    };
    drawTipsCard();

    const drawUsers = (list) => {
      $('#ulist').innerHTML = list.map((u) => `<div class="mv" style="margin-top:8px"><div class="grow"><div class="name">${esc(u.name)}</div><div class="sub">${u.role === 'owner' ? 'владелец' : 'продавец'}</div></div>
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
          toast('Пользователь добавлен'); $('#un').value = ''; $('#up').value = ''; drawUsers(await api('/users'));
        });
      });
    }
    $('#pw').addEventListener('submit', (e) => {
      e.preventDefault();
      run($('#pw button'), async () => { await api('/me/password', { method: 'POST', body: { old_password: $('#po').value, new_password: $('#pn').value } }); toast('Пароль изменён'); $('#pw').reset(); });
    });
    $('#logout').addEventListener('click', () => run($('#logout'), async () => { await api('/logout', { method: 'POST' }); state.user = null; location.hash = '#/'; renderAuth(false); }));
  }


  /* ---------- быстро добавить много товаров ---------- */
  const ALIAS = [
    ['name', ['название', 'товар', 'наименование', 'name']],
    ['qty', ['количество', 'кол-во', 'колво', 'сколько', 'qty']],
    ['sale_price', ['цена продажи', 'продажа', 'sale_price']],
    ['price', ['себестоимость', 'цена', 'цена закупки', 'цена за шт', 'price']],
    ['category', ['категория', 'category']],
    ['description', ['описание', 'description']],
    ['code', ['код', 'артикул', 'code']],
    ['supplier', ['поставщик', 'supplier']],
  ];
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
    const idx = {}, used = new Set();
    for (const [k, names] of ALIAS) {
      const i = head.findIndex((h, n) => !used.has(n) && names.some((nm) => h === nm || h.startsWith(nm + ' ') || h.startsWith(nm + ',')));
      if (i >= 0) { idx[k] = i; used.add(i); }
    }
    for (const k of ['name', 'qty', 'price']) {
      if (idx[k] === undefined) throw new Error(`Нет столбца «${k === 'price' ? 'Себестоимость' : ALIAS.find((a) => a[0] === k)[1][0]}». Первая строка должна быть заголовками.`);
    }
    const toNum = (v) => { const s = String(v ?? '').replace(/\s/g, '').replace(',', '.'); return s === '' ? '' : Number(s); };
    return rows.slice(1).map((r) => {
      const get = (k) => (idx[k] === undefined ? '' : String(r[idx[k]] ?? '').trim());
      return { name: get('name'), qty: toNum(get('qty')), price: toNum(get('price')), sale_price: toNum(get('sale_price')),
        category: get('category'), description: get('description'), code: get('code'), supplier: get('supplier') };
    });
  }

  async function vQuick() {
    setHead('Добавить товары', { back: '#/products', tab: 'products' });
    if (state.user.role !== 'owner') { view().innerHTML = '<div class="empty">Это может делать только владелец. Сотрудник добавляет товары по одному: кнопка «+» на экране «Товары».</div>'; return; }
    const blank = () => ({ name: '', qty: '', cost: '', sale_price: '' });
    const lines = [blank()];
    const num = (v) => { const s = String(v ?? '').replace(/\s/g, '').replace(',', '.'); return s === '' ? 0 : Number(s); };
    view().innerHTML = `
      <p class="muted" style="margin:0 4px 6px">Вносите товары, которые уже есть или только пришли. Для каждого: название, сколько штук и сколько стоит одна штука вам.</p>
      <form id="qf" novalidate>
        <label class="f" style="margin-top:12px"><span>Когда пришло</span><input id="qdate" type="date" value="${todayStr()}" max="${todayStr()}"></label>
        <div id="qlines"></div>
        <button type="button" class="btn" id="qadd">+ Ещё товар</button>
        <div class="calc" id="qsum" style="margin-top:12px"></div>
        <div id="aibox"></div>
        <details class="card" style="margin-bottom:14px">
          <summary style="cursor:pointer;font-weight:600">Вставить готовую таблицу</summary>
          <div style="margin-top:12px">
            <textarea id="qtext" rows="6" spellcheck="false" placeholder="Название;Количество;Себестоимость;Цена продажи"></textarea>
            <small class="muted">Первая строка: заголовки. Нужны: Название, Количество, Себестоимость (за 1 шт., в ${esc(base())}). Можно вставить из Excel.</small>
            <button type="button" class="btn small" id="qfill" style="margin-top:10px">Разложить по строкам</button>
          </div>
        </details>
        <button class="btn primary" type="submit">Записать на склад</button>
      </form>`;
    const total = () => {
      const used = lines.filter((l) => String(l.name).trim());
      const units = used.reduce((s, l) => s + (num(l.qty) || 0), 0);
      const sum = used.reduce((s, l) => s + (num(l.qty) || 0) * (num(l.cost) || 0), 0);
      $('#qsum').innerHTML = `Товаров: <b>${used.length}</b> · штук: <b>${fmt(units, 0)}</b><div class="muted">На сумму по себестоимости: ${money(sum)}</div>`;
    };
    const draw = () => {
      $('#qlines').innerHTML = lines.map((l, i) => `
        <div class="card" style="margin-bottom:10px">
          <div style="display:flex;gap:6px;align-items:flex-start">
            <label class="f" style="flex:1;margin-bottom:10px"><span>Товар ${i + 1}</span><input data-k="name" data-i="${i}" value="${esc(l.name)}" placeholder="Например: Полотенце 40×40" autocomplete="off"></label>
            ${lines.length > 1 ? `<button type="button" class="icon-btn" data-rm="${i}" aria-label="Убрать" style="margin-top:20px;color:var(--muted)">✕</button>` : ''}
          </div>
          ${l.warn ? `<div class="warn" style="margin:0 0 10px;font-size:13px">⚠️ ${esc(l.warn)}</div>` : ''}
          <div class="row">
            <label class="f"><span>Сколько, шт</span><input data-k="qty" data-i="${i}" inputmode="numeric" value="${esc(l.qty)}"></label>
            <label class="f"><span>Себестоимость 1 шт., ${esc(base())}</span><input data-k="cost" data-i="${i}" inputmode="decimal" value="${esc(l.cost)}"></label>
          </div>
          <label class="f" style="margin-bottom:0"><span>Цена продажи, ${esc(base())}</span><input data-k="sale_price" data-i="${i}" inputmode="decimal" value="${esc(l.sale_price)}" placeholder="не обязательно"></label>
        </div>`).join('');
      total();
    };
    $('#qlines').addEventListener('input', (e) => { const t = e.target; if (!t.dataset.k) return; lines[Number(t.dataset.i)][t.dataset.k] = t.value; total(); });
    $('#qlines').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (!b) return; lines.splice(Number(b.dataset.rm), 1); draw(); });
    $('#qadd').addEventListener('click', () => { lines.push(blank()); draw(); const all = $$('#qlines [data-k=name]'); all[all.length - 1].focus(); });
    $('#qfill').addEventListener('click', () => {
      try {
        const items = tableToItems(parseDelimited($('#qtext').value));
        if (lines.some((l) => l.name || l.qty || l.cost) && !confirm('Заменить товары в списке товарами из таблицы?')) return;
        lines.length = 0;
        items.forEach((it) => lines.push({ name: it.name, qty: it.qty === '' ? '' : String(it.qty), cost: it.price === '' ? '' : String(it.price),
          sale_price: it.sale_price ? String(it.sale_price) : '', category: it.category, description: it.description, code: it.code, supplier: it.supplier }));
        draw(); toast(`Строк в списке: ${lines.length}`);
        $('#qlines').scrollIntoView({ behavior: 'smooth' });
      } catch (err) { toast(err.message, true); }
    });
    draw();

    const loadAiBox = async () => {
      const box = $('#aibox'); if (!box) return;
      let a;
      try { a = await api('/ai'); } catch { return; }
      if (!$('#aibox')) return;
      if (!a.configured) {
        box.innerHTML = '<div class="card muted" style="margin-bottom:14px">Фото накладной можно прочитать с помощью ИИ: подключите его в «Ещё» → «ИИ-помощник».</div>';
        return;
      }
      const curs = [...state.settings.currencies.map((c) => c.code), base()];
      box.innerHTML = `<details class="card" style="margin-bottom:14px" open>
        <summary style="cursor:pointer;font-weight:600">Фото накладной (ИИ)</summary>
        <div style="margin-top:12px">
          <p class="muted" style="margin:0 0 12px;font-size:13px">Сфотографируйте накладную: ИИ вынесет товары в список ниже. Всё нужно проверить, рукописные цифры ИИ может прочитать неверно.</p>
          <div class="row">
            <label class="f"><span>Валюта накладной</span><select id="aicur">${curs.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
            <label class="f" id="airatebox"><span>Курс к ${esc(base())}</span><input id="airate" inputmode="decimal" value="${esc(savedRate())}"></label>
          </div>
          <label class="f"><span>Доставка и другие расходы на всю партию, ${esc(base())}</span><input id="aiexp" inputmode="decimal" placeholder="0"><small>Распределятся по товарам пропорционально их стоимости.</small></label>
          <label class="btn" style="cursor:pointer;margin-bottom:10px">${I.scan} Сфотографировать или выбрать фото<input type="file" id="aifile" accept="image/*" hidden></label>
          <div id="aipreview" class="muted" style="font-size:13px;margin-bottom:10px"></div>
          <button type="button" class="btn primary" id="airead" disabled>Прочитать накладную</button>
          <div id="aires" style="margin-top:12px"></div>
        </div></details>`;
      const syncRate = () => { $('#airatebox').hidden = $('#aicur').value === base(); };
      $('#aicur').addEventListener('change', syncRate); syncRate();
      let blob = null;
      $('#aifile').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { blob = await compressImage(f, 1800); $('#aipreview').textContent = `Фото готово (${Math.round(blob.size / 1024)} КБ).`; $('#airead').disabled = false; }
        catch (err) { toast(err.message, true); }
      });
      $('#airead').addEventListener('click', () => run($('#airead'), async () => {
        const cur = $('#aicur').value;
        const rate = cur === base() ? 1 : num($('#airate').value);
        if (!(rate > 0)) throw new Error(`Укажите курс: сколько ${base()} за 1 ${cur}`);
        $('#aires').innerHTML = '<div class="spin" style="padding:12px">Читаю накладную… это может занять до минуты.</div>';
        let r;
        try { r = await api('/ai/invoice', { method: 'POST', raw: blob }); } catch (e) { $('#aires').innerHTML = ''; throw e; }
        if (!r.items.length) { $('#aires').innerHTML = '<div class="warn">Не нашёл товаров на фото. Снимите ближе и при хорошем свете.</div>'; return; }
        if (lines.some((l) => l.name || l.qty || l.cost) && !confirm('Заменить товары в списке прочитанными с фото?')) { $('#aires').innerHTML = ''; return; }
        const exp = num($('#aiexp').value) || 0;
        const totalV = r.items.reduce((s, it) => s + it.unit_price * rate * it.qty, 0);
        const totalQ = r.items.reduce((s, it) => s + it.qty, 0);
        lines.length = 0;
        for (const it of r.items) {
          const v = it.unit_price * rate * it.qty;
          const share = totalV > 0 ? (exp * v) / totalV : (exp * it.qty) / totalQ;
          const unit = Math.round(((v + share) / it.qty) * 100) / 100;
          lines.push({
            name: it.name_ru, qty: String(it.qty), cost: String(unit), sale_price: '',
            description: [it.name_original, `по накладной ${fmt(it.unit_price)} ${cur}`].filter(Boolean).join(' · '),
            supplier: r.supplier, warn: it.uncertain ? (it.note || 'ИИ не уверен, проверьте') : '',
          });
        }
        if (r.date && r.date <= todayStr()) $('#qdate').value = r.date;
        draw();
        const sumInv = r.items.reduce((s, it) => s + it.qty * it.unit_price, 0);
        const notes = [...r.warnings];
        if (r.total > 0 && Math.abs(sumInv - r.total) > 0.5) notes.unshift(`Сумма позиций (${fmt(sumInv)} ${cur}) не совпадает с итогом на листе (${fmt(r.total)} ${cur}). Проверьте цифры.`);
        if (r.currency && r.currency !== cur) notes.push(`ИИ увидел валюту ${r.currency}, а выбрана ${cur}. Проверьте.`);
        const unsure = r.items.filter((it) => it.uncertain).length;
        if (unsure) notes.push(`Не уверен в позициях: ${unsure} (отмечены ⚠️).`);
        $('#aires').innerHTML = `<div class="card" style="margin:0"><b>Прочитано товаров: ${r.items.length}</b>${r.invoice_number ? ` · накладная ${esc(r.invoice_number)}` : ''}
          <div class="muted">Сумма по накладной: ${fmt(sumInv)} ${esc(cur)}${r.total > 0 ? ` (на листе ${fmt(r.total)})` : ''}</div>
          ${notes.map((n) => `<div class="warn" style="margin:8px 0 0;font-size:13px">${esc(n)}</div>`).join('')}</div>`;
        try { localStorage.setItem('fxRate', String(rate)); } catch { /* не страшно */ }
        toast('Список заполнен. Проверьте и записывайте.');
        $('#qlines').scrollIntoView({ behavior: 'smooth' });
      }));
    };
    loadAiBox();

    $('#qf').addEventListener('submit', (e) => {
      e.preventDefault();
      const used = lines.filter((l) => String(l.name).trim() || String(l.qty).trim() || String(l.cost).trim());
      if (!used.length) { toast('Добавьте хотя бы один товар', true); return; }
      let items;
      try {
        items = used.map((l, i) => {
          if (!String(l.name).trim()) throw new Error(`Товар ${i + 1}: впишите название`);
          const q = num(l.qty);
          if (!(q > 0) || !Number.isInteger(q)) throw new Error(`«${l.name}»: укажите количество (целое число)`);
          const c = num(l.cost), sp = num(l.sale_price);
          if (Number.isNaN(c) || c < 0) throw new Error(`«${l.name}»: себестоимость указана неверно`);
          if (Number.isNaN(sp) || sp < 0) throw new Error(`«${l.name}»: цена продажи указана неверно`);
          return { name: l.name, qty: q, price: c, sale_price: sp, category: l.category || '', description: l.description || '', code: l.code || '', supplier: l.supplier || '' };
        });
      } catch (err) { toast(err.message, true); return; }
      const d = $('#qdate').value;
      const body = { currency: base(), rate: 1, expenses: 0, items, occurred_at: d && d !== todayStr() ? new Date(d + 'T12:00:00').toISOString() : undefined };
      run($('#qf button[type=submit]'), async () => {
        const r = await api('/import', { method: 'POST', body });
        toast(`Записано товаров: ${r.products}`);
        location.hash = '#/products';
      });
    });
  }

  /* ---------- числа с пробелами при вводе: 100000 -> 100 000 ---------- */
  const isNumField = (el) => !!el && el.tagName === 'INPUT' && ['decimal', 'numeric'].includes(el.getAttribute('inputmode'));
  function groupDigits(value) {
    const s = String(value).replace(/[^\d.,]/g, '');
    const m = s.search(/[.,]/);
    const intPart = (m === -1 ? s : s.slice(0, m)).replace(/^0+(?=\d)/, '');
    const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return m === -1 ? grouped : grouped + s[m] + s.slice(m + 1).replace(/[.,]/g, '');
  }
  function formatField(el, keepCaret) {
    const old = el.value, next = groupDigits(old);
    if (next === old) return;
    let caret = null;
    if (keepCaret && document.activeElement === el && el.selectionStart != null) {
      const sig = old.slice(0, el.selectionStart).replace(/[^\d.,]/g, '').length;
      let n = 0, i = 0;
      for (; i < next.length && n < sig; i++) if (/[\d.,]/.test(next[i])) n++;
      caret = i;
    }
    el.value = next;
    if (caret !== null) { try { el.setSelectionRange(caret, caret); } catch { /* не страшно */ } }
  }
  function initNumberInputs() {
    // в фазе захвата: остальные обработчики уже видят отформатированное значение (пробелы при чтении убираются)
    document.addEventListener('input', (e) => { if (isNumField(e.target)) formatField(e.target, true); }, true);
    let pending = false;
    const run = () => {
      pending = false;
      $$('input[inputmode=decimal], input[inputmode=numeric]').forEach((el) => { if (document.activeElement !== el) formatField(el, false); });
    };
    new MutationObserver(() => { if (!pending) { pending = true; requestAnimationFrame(run); } }).observe(document.body, { childList: true, subtree: true });
  }

  /* ---------- запуск ---------- */
  async function boot(first = false) {
    try {
      // оба запроса сразу, а не по очереди: на медленной сети это экономит целую «поездку» до сервера
      const [me, settings] = await Promise.all([api('/me'), api('/settings', { quiet: true }).catch(() => null)]);
      if (me.setup_needed) return renderAuth(true);
      if (!me.user) return renderAuth(false);
      state.user = me.user;
      state.settings = settings || await api('/settings');
      buildShell();
      route();
      if (first && shouldLock()) showLock();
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
  initNumberInputs();
  boot(true);
})();
