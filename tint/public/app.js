'use strict';
// Reboot Tint — asosiy ilova. Ruxsatlar serverda tekshiriladi; bu yerda faqat ko'rsatish.
(function (T) {
  const { t, esc, icon } = T;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const app = document.getElementById('app');
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* private rejim */ } } };

  const S = { user: null, meta: null, theme: 'auto', range: { preset: 'today', from: null, to: null }, group: 'day', jobQ: '', jobMaster: '', seq: 0, installEvt: null, langTouched: false, jobs: new Map(), viewAs: (() => { try { return sessionStorage.getItem('viewAs') || ''; } catch { return ''; } })() };
  const isOwner = () => S.user?.role === 'owner';
  const isStaff = () => S.user?.role === 'owner' || S.user?.role === 'partner'; // egasi yoki sherik: barcha raqamlar ko'rinadi
  // Ulush nomlari: sherik uchun "Mening ulushim / Egasi ulushi", egasi uchun eski nom + "Sherik ulushi"
  const hasPartner = () => !!S.meta?.partner;
  const mineL = (oldKey) => (S.user.role === 'partner' ? t('sh.mine') : t(oldKey));
  const otherL = () => (S.user.role === 'partner' ? t('sh.owner') : t('sh.partner'));

  /* ================= API ================= */
  class ApiError extends Error { constructor(code, data, status) { super(code); this.code = code; this.data = data || {}; this.status = status; } }
  async function api(method, path, body) {
    let res;
    try { res = await fetch('/api' + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tint', ...(S.viewAs && !path.startsWith('/view-as') ? { 'X-View-As': S.viewAs } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); }
    catch { throw new ApiError('network', {}, 0); }
    let data = {}; try { data = await res.json(); } catch { /* json emas */ }
    if (!res.ok) {
      if (res.status === 401 && S.user && !['/login', '/setup'].includes(path)) { S.user = null; showLogin(t('err.session_expired')); }
      throw new ApiError(data.error || 'server_error', data, res.status);
    }
    if (method !== 'GET') T.draft?.onWrite(path); // forma saqlandi — qoralama kerak emas
    return data;
  }
  const errMsg = (e) => {
    const p = { ...(e.data || {}) };
    if (p.field) p.field = t('f.' + p.field);
    if (p.available_m !== undefined) p.available = T.num(p.available_m, 2);
    if (p.retry_after) p.min = Math.ceil(p.retry_after / 60);
    const k = 'err.' + e.code; const s = t(k, p);
    return s === k ? t('err.server_error') : s;
  };
  const fail = (e) => T.toast(errMsg(e), 'err');

  /* ================= Til va mavzu ================= */
  // Yuqori yugurma satr: egasi sozlamalarda yozgan matnlar, bo'lmasa — tilga mos standart ro'yxat (i18n 'tick.list', har qator — alohida)
  // {name} — kirgan odamning ismi (ustada "Muhammad", sherikda "Qozim"), {owner} — egasining ismi
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  function tickerHtml() {
    const fill = (x) => x.replace(/\{name\}/g, firstName(S.user?.full_name)).replace(/\{owner\}/g, S.meta?.owner_name || '');
    const custom = String(S.meta?.ticker || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const dflt = S.user?.role === 'master' ? 'tick.master' : S.user?.role === 'partner' ? 'tick.partner' : 'tick.owner';
    const due = S.meta?.owner_due; // sherik uchun: egasining bugungi ulushi; 0 bo'lsa summa qatori ko'rsatilmaydi
    const items = (custom.length ? custom : t(dflt).split('\n').filter(Boolean)).filter((x) => !x.includes('{amount}') || due > 0).map((x) => fill(x).replace(/\{amount\}/g, due > 0 ? T.money(due) : ''));
    const debt = S.meta?.partner_debt; // egasida: sherik to'liq bermagan summa — bor ekan, lentada FAQAT shu ko'rsatiladi (yozib qo'ymaguncha)
    const final = debt > 0 ? [t('tick.partner_debt', { name: firstName(S.meta?.partner_name) || t('tick.partner_fallback'), amount: T.money(debt) })] : items;
    const one = final.map((x) => `<span>${esc(x)}</span>`).join('');
    const sec = Math.max(30, Math.round(final.join(' ').length / 5)); // ~5 belgi/soniya: o'qishga qulay tezlik
    return `<div class="tk-track" style="--tk:${sec}s">${one}${one}</div>`;
  }
  function refreshTicker() { const el = document.getElementById('tk-clip'); if (el) el.innerHTML = tickerHtml(); drawWeather(); }
  const igBtn = () => `<button type="button" class="ig-btn" data-act="ig-open" aria-label="Instagram">${icon('instagram')}</button>`;
  /* ----- Ob-havo: server orqali (30 daqiqa keshlanadi); yuqoridagi lentaning chap tomonida qisqa ko'rsatkich ----- */
  let WX = null; let wxTimer = null;
  const wxKind = (c) => (c === 0 ? 'clear' : c <= 2 ? 'part' : c === 3 ? 'cloud' : c <= 48 ? 'fog' : c <= 67 || (c >= 80 && c <= 82) ? 'rain' : c <= 77 || c === 85 || c === 86 ? 'snow' : c >= 95 ? 'storm' : 'rain');
  const WXI = { clear: 'sun', part: 'cloud', cloud: 'cloud', fog: 'cloud', rain: 'rain', snow: 'snow', storm: 'rain' };
  const sgn = (n) => (n > 0 ? '+' + n : String(n));
  function drawWeather() {
    const b = document.getElementById('wx'); if (!b) return;
    if (!WX) { b.hidden = true; return; }
    b.hidden = false; b.innerHTML = `${icon(WXI[wxKind(WX.code)])}<b>${esc(sgn(WX.temp))}°</b>`; b.title = t('city.' + WX.city);
  }
  async function loadWeather() {
    clearTimeout(wxTimer);
    try { WX = (await api('GET', '/weather')).weather; } catch { /* ob-havo bo'lmasa — ko'rsatkich yashirin */ }
    drawWeather(); wxTimer = setTimeout(loadWeather, 30 * 60 * 1000);
  }
  const wxInfo = () => {
    if (!WX) return;
    const k = wxKind(WX.code);
    const tip = WX.temp <= 8 ? 'wx.cold' : WX.temp >= 35 ? 'wx.hot' : (k === 'rain' || k === 'storm' || k === 'snow' || (WX.humidity ?? 0) >= 80) ? 'wx.wet' : (WX.wind ?? 0) >= 8 ? 'wx.wind' : '';
    T.toast(`${t('wx.info', { city: t('city.' + WX.city), c: t('wx.' + k).toLowerCase(), t: sgn(WX.temp), max: WX.tmax ?? WX.temp, min: WX.tmin ?? WX.temp, h: WX.humidity ?? '—', w: WX.wind ?? '—' })}${tip ? ' ' + t(tip) : ''}`, 'long');
  };
  const igOpen = () => {
    const h = S.user?.instagram;
    if (h) window.open(`https://instagram.com/${encodeURIComponent(h)}`, '_blank', 'noopener');
    else { T.toast(t('ig.empty')); location.hash = '#/profile'; }
  };
  function setLang(l, persist = true) {
    T.lang = l; store.set('lang', l); document.documentElement.lang = l;
    document.title = t('app.name'); queueMicrotask(refreshTicker);
    if (persist && S.user) api('PATCH', '/me', { lang: l }).catch(() => {});
  }
  function applyTheme() {
    if (S.theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = S.theme;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    $('meta[name="theme-color"]')?.setAttribute('content', bg || '#f2f2f7');
  }
  const detectLang = () => { const n = (navigator.language || 'ru').slice(0, 2); return n === 'uz' ? 'uz' : n === 'en' ? 'en' : 'ru'; };

  /* ================= Boshlash ================= */
  async function boot() {
    S.theme = store.get('theme') || 'auto';
    T.lang = ['ru', 'uz', 'en'].includes(store.get('lang')) ? store.get('lang') : detectLang();
    setLang(T.lang, false); applyTheme();
    try {
      const st = await api('GET', '/status');
      if (st.setup_needed) { S.setupCode = !!st.setup_code_required; return showSetup(); }
      if (st.user) return enter(st.user, true);
      if (T.joinBoot && await T.joinBoot()) return;
      showLogin();
    } catch (e) {
      if (S.viewAs && e.status === 404) { try { sessionStorage.removeItem('viewAs'); } catch { /* bo'sh */ } S.viewAs = ''; return boot(); } // ko'rilayotgan odam endi yo'q
      showOffline();
    }
  }

  // Ilova xotiradan o'chib qayta ochilsa (iPhone shunday qiladi) — oxirgi ochiq sahifaga qaytadi (24 soat ichida)
  function lastRoute(role) {
    const [r, ts] = String(store.get('last_route') || '').split('|');
    return /^#\/[a-z]+$/.test(r || '') && Date.now() - Number(ts) < 864e5 && ALLOWED[role].includes(r.slice(2)) ? r : null;
  }
  async function enter(user, resume) {
    S.user = user;
    if (S.langTouched && user.lang !== T.lang) api('PATCH', '/me', { lang: T.lang }).catch(() => {}); else setLang(user.lang, false);
    S.langTouched = false;
    await loadMeta();
    S.range = presetRange('today'); // ilova ochilganda — bugungi ishlar
    if (!location.hash || location.hash === '#/' || location.hash === '#') history.replaceState(null, '', (resume && lastRoute(user.role)) || '#/home');
    renderShell(); route();
    loadWeather(); pollPending(); T.onEnter?.();
  }
  const loadMeta = async () => { S.meta = await api('GET', '/meta'); T.rate = S.meta.usd_rate || T.rate; T.unit = S.meta.film_unit === 'm2' ? 'm2' : 'm'; const w = Number(S.meta.film_waste_pct); T.waste = Number.isFinite(w) ? w : 0; };

  /* ================= Kirish ekranlari ================= */
  const langSeg = () => `<div class="seg small" role="group">${['ru', 'uz', 'en'].map((l) => `<button type="button" data-act="lang" data-v="${l}" class="${T.lang === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</div>`;

  function authScreen(inner) {
    app.innerHTML = `<div class="auth"><div class="auth-card enter"><img class="logo logo-brand" src="logo.jpg" alt="" width="132" height="132"><h1 class="bism" dir="ltr">Bismillahir Rohmanir Rohim</h1><p class="muted">${esc(t('app.tagline'))}</p>${inner}<div class="auth-foot">${langSeg()}</div><small class="muted">v2026.12.31-photos-broadcast</small></div></div>`;
    $('[data-autofocus]')?.focus();
  }
  function showLogin(msg) {
    S.user = null;
    authScreen(`<form data-form="login" class="stack" autocomplete="on">
      <div class="group"><label class="frow"><span>${esc(t('f.username'))}</span><input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" required data-autofocus></label>
      <label class="frow"><span>${esc(t('f.password'))}</span><input name="password" type="password" autocomplete="current-password" required></label></div>
      <p class="form-err" id="auth-err" role="alert">${msg ? esc(msg) : ''}</p>
      <button class="btn primary big" type="submit">${esc(t('login.submit'))}</button></form>`);
  }
  function showSetup() {
    authScreen(`<form data-form="setup" class="stack"><p class="hint">${esc(t('setup.intro'))}</p>
      <div class="group">${S.setupCode ? `<label class="frow"><span>${esc(t('f.setup_code'))}</span><input name="setup_code" autocomplete="off" autocapitalize="none" spellcheck="false" required data-autofocus></label>` : ''}<label class="frow"><span>${esc(t('f.full_name'))}</span><input name="full_name" required maxlength="80"${S.setupCode ? '' : ' data-autofocus'}></label>
      <label class="frow"><span>${esc(t('f.username'))}</span><input name="username" autocapitalize="none" required minlength="3" maxlength="32" pattern="[A-Za-z0-9._\\-]+"></label>
      <label class="frow"><span>${esc(t('f.password'))}</span><input name="password" type="password" autocomplete="new-password" required minlength="8"></label></div>
      <p class="hint">${esc(t('setup.pw_hint'))}</p><p class="form-err" id="auth-err" role="alert"></p>
      <button class="btn primary big" type="submit">${esc(t('setup.submit'))}</button></form>`);
  }
  function showOffline() {
    app.innerHTML = `<div class="auth"><div class="auth-card enter"><img class="logo" src="icon.svg" alt="" width="72" height="72"><h1>${esc(t('offline.title'))}</h1><p class="muted">${esc(t('offline.text'))}</p><button class="btn primary big" data-act="reload">${esc(t('offline.retry'))}</button></div></div>`;
  }

  /* ================= Tasdiqlash kutayotgan ustalar (egasi uchun belgi) ================= */
  const setPending = (n) => { S.pending = n; $$('[data-nav=masters]').forEach((a) => a.classList.toggle('badge-dot', n > 0)); $$('[data-nav=more]').forEach((a) => a.classList.toggle('badge-dot', n > 0 || (S.defNew || 0) > 0)); };
  async function pollPending() {
    if (!S.user || document.hidden) return;
    try {
      if (S.user.role === 'owner') {
        const { count, defects } = await api('GET', '/pending'); const grew = count > (S.pending || 0); S.defNew = defects || 0; setPending(count);
        if (grew && location.hash === '#/masters' && !$('.sheet-wrap')) route(); // ro'yxat yangilanadi
      }
      if (S.user.role !== 'partner') { // usta: yangi yozuv; egasi: "mijoz keldi" — "Записи" tugmasida qizil belgi
        const { count } = await api('GET', '/appointments/badge'); const grew = count > (S.apBadge || 0); S.apBadge = count;
        $$('[data-nav=appointments]').forEach((a) => a.classList.toggle('badge-dot', count > 0));
        if (grew && location.hash === '#/appointments' && !$('.sheet-wrap')) route();
      }
    } catch { /* keyingi safar */ }
  }
  setInterval(pollPending, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pollPending(); });

  /* ================= Qobiq (sidebar / tabbar) ================= */
  const NAV = {
    owner: [
      { id: 'home', icon: 'home', tab: 1, side: 1 }, { id: 'jobs', icon: 'list', tab: 1, side: 1 }, { id: 'appointments', icon: 'clock', tab: 1, side: 1 }, { id: 'stock', icon: 'stock', tab: 1, side: 1 },
      { id: 'reports', icon: 'chart', tab: 1, side: 1 }, { id: 'more', icon: 'more', tab: 1, side: 0 },
      { id: 'clients', icon: 'car', tab: 0, side: 1, group: 'more' }, { id: 'masters', icon: 'users', tab: 0, side: 1, group: 'more' }, { id: 'settings', icon: 'gear', tab: 0, side: 1, group: 'more' },
      { id: 'audit', icon: 'clock', tab: 0, side: 1, group: 'more' }, { id: 'profile', icon: 'user', tab: 0, side: 1, group: 'more' },
    ],
    master: [
      { id: 'home', icon: 'home', tab: 1, side: 1 }, { id: 'add', icon: 'plus', tab: 1, side: 1, accent: 1, short: 1 }, { id: 'jobs', icon: 'list', tab: 1, side: 1 },
      { id: 'appointments', icon: 'clock', tab: 1, side: 1 }, { id: 'reports', icon: 'chart', tab: 1, side: 1 }, { id: 'profile', icon: 'user', tab: 1, side: 1 },
    ],
    partner: [
      { id: 'home', icon: 'home', tab: 1, side: 1 }, { id: 'jobs', icon: 'list', tab: 1, side: 1 }, { id: 'add', icon: 'plus', tab: 1, side: 1, accent: 1, short: 1 },
      { id: 'appointments', icon: 'clock', tab: 1, side: 1 }, { id: 'reports', icon: 'chart', tab: 1, side: 1 }, { id: 'more', icon: 'more', tab: 1, side: 0 },
      { id: 'stock', icon: 'stock', tab: 0, side: 1, group: 'more' }, { id: 'profile', icon: 'user', tab: 0, side: 1, group: 'more' },
    ],
  };
  const MORE_GROUP = ['more', 'clients', 'cars', 'expenses', 'defects', 'debts', 'masters', 'settings', 'audit', 'profile', 'stock'];

  const BRAND = 'Reboot Autotuning'; // studiya nomi (tarjima qilinmaydi)
  // Ko'rish rejimi bannerı (faqat egasining o'z qurilmasida; usta bundan bexabar)
  const viewBanner = () => (S.viewAs ? `<div class="view-banner" role="status"><span>${icon('user')} ${esc(t('vw.banner', { name: S.user.full_name, role: t('role.' + S.user.role) }))}</span><span><button type="button" data-act="view-open">${esc(t('vw.change'))}</button><button type="button" data-act="view-exit">${esc(t('vw.exit'))}</button></span></div>` : '');
  function renderShell() {
    const items = NAV[S.user.role];
    const navBtn = (n, cls) => `<a href="#/${n.id}" class="${cls}${n.accent ? ' accent' : ''}" data-nav="${n.id}" data-group="${n.group || ''}">${icon(n.icon)}<span>${esc(t(n.short ? 'nav.add_short' : 'nav.' + n.id))}</span></a>`;
    app.innerHTML = `<div class="shell">
      <aside class="side"><div class="brand"><img src="icon.svg" alt="" width="36" height="36"><div><b>${BRAND}</b><small>${esc(S.user.full_name)}</small></div></div>
        <nav>${items.filter((n) => n.side).map((n) => navBtn(n, 'nav-item')).join('')}</nav>
        <div class="side-foot">${igBtn()}${langSeg()}</div></aside>
      <header class="topbar"><span class="tb-brand"><img src="logo-192.png" alt="" width="28" height="28"><b>${BRAND}</b></span><span class="tb-r">${igBtn()}${langSeg()}</span></header>
      <div class="main">${viewBanner()}<div class="ticker" id="ticker"><button type="button" class="wx" id="wx" data-act="wx-info" hidden></button><div class="tk-clip"${S.user.role === 'owner' ? ' data-act="partner-debt" role="button" tabindex="0"' : ''} id="tk-clip">${tickerHtml()}</div></div><main id="view" tabindex="-1"></main></div>
      <nav class="tabbar">${items.filter((n) => n.tab).map((n) => navBtn(n, 'tab')).join('')}</nav></div>`;
  }

  /* ================= Router ================= */
  const ROUTES = {}; // quyida to'ldiriladi
  const ALLOWED = { owner: ['home', 'jobs', 'add', 'appointments', 'stock', 'reports', 'more', 'clients', 'cars', 'expenses', 'defects', 'debts', 'masters', 'settings', 'audit', 'profile'], master: ['home', 'add', 'jobs', 'appointments', 'reports', 'payouts', 'defects', 'debts', 'profile'], partner: ['home', 'jobs', 'add', 'appointments', 'stock', 'reports', 'more', 'debts', 'profile'] };

  function route() {
    if (!S.user) return;
    const key = (location.hash.replace(/^#\//, '') || 'home').split('?')[0];
    const k = ALLOWED[S.user.role].includes(key) ? key : 'home';
    if (k !== key) history.replaceState(null, '', '#/' + k); // ruxsat yo'q sahifa — bosh sahifaga
    store.set('last_route', `#/${k}|${Date.now()}`); // ilovani qayta ochganda shu joydan davom etadi
    $$('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === k || (a.dataset.nav === 'more' && MORE_GROUP.includes(k) && S.user.role !== 'master' && a.classList.contains('tab') && k !== 'more');
      a.classList.toggle('on', on); a.setAttribute('aria-current', on ? 'page' : 'false');
    });
    $('.shell')?.setAttribute('data-route', k);
    const seq = ++S.seq; const v = $('#view'); if (!v) return;
    v.className = 'view'; v.innerHTML = `<div class="loading"><i></i></div>`;
    window.scrollTo(0, 0); const sc = $('.main'); if (sc) sc.scrollTop = 0; // telefonda aylantiriladigan joy — .main
    ROUTES[k](seq).catch((e) => { if (seq === S.seq) v.innerHTML = `<div class="empty"><p>${esc(e instanceof ApiError ? errMsg(e) : t('err.server_error'))}</p><button class="btn tint" data-act="reload-view">${esc(t('offline.retry'))}</button></div>`; if (!(e instanceof ApiError)) console.error(e); });
  }
  const setView = (seq, html) => { if (seq !== S.seq) return false; const v = $('#view'); v.innerHTML = html; v.className = 'view enter'; return true; };
  const stale = (seq) => seq !== S.seq;
  window.addEventListener('hashchange', route);

  /* ================= Sana oralig'i ================= */
  function presetRange(p) {
    const td = S.meta.today;
    if (p === 'today') return { preset: p, from: td, to: td };
    if (p === 'week') { const dow = new Date(td + 'T00:00:00Z').getUTCDay(); return { preset: p, from: T.addDays(td, -((dow + 6) % 7)), to: td }; }
    if (p === 'month') return { preset: p, from: td.slice(0, 8) + '01', to: td };
    if (p === 'all') return { preset: p, from: T.addDays(td, -3650), to: td };
    return { preset: 'custom', from: S.range.from || td, to: S.range.to || td };
  }
  const rangeBar = (presets = ['today', 'week', 'month', 'all', 'custom']) => `<div class="range"><div class="seg scroll">${presets.map((p) => `<button data-act="range" data-v="${p}" class="${S.range.preset === p ? 'on' : ''}">${esc(t('range.' + p))}</button>`).join('')}</div>
    ${S.range.preset === 'custom' ? `<div class="range-custom"><input type="date" data-act="range-date" data-k="from" value="${S.range.from}" max="${S.meta.today}" aria-label="${esc(t('f.from'))}"><span>—</span><input type="date" data-act="range-date" data-k="to" value="${S.range.to}" max="${S.meta.today}" aria-label="${esc(t('f.to'))}"></div>` : ''}</div>`;
  const qs = () => `from=${S.range.from}&to=${S.range.to}`;
  const autoGroup = () => { const d = (new Date(S.range.to) - new Date(S.range.from)) / 864e5; return d <= 31 ? 'day' : d <= 200 ? 'week' : 'month'; };
  const chartRow = (r, group) => ({
    ...r,
    label: group === 'month' ? T.month(r.period) : T.date(r.period),
    full: group === 'day' ? T.dateFull(r.period) : group === 'week' ? `${T.date(r.period)} – ${T.date(T.addDays(r.period, 6))}` : T.month(r.period),
  });

  /* ================= Umumiy qismlar ================= */
  // Ko'rsatish valyutasi: so'm | $ (hisob so'mda qoladi, faqat ko'rinish o'zgaradi)
  const curSwitch = () => `<div class="seg small cur-sw" role="group" aria-label="${esc(t('cur.show'))}"><button data-act="cur" data-v="uzs" class="${T.cur === 'uzs' ? 'on' : ''}">${esc(t('cur'))}</button><button data-act="cur" data-v="usd" class="${T.cur === 'usd' ? 'on' : ''}">$</button></div>`;
  const pageHead = (title, right = '', eyebrow = '') => `<header class="page-head"><div>${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}<h1>${esc(title)}</h1></div>${right}</header>`;
  const kv = (label, value, cls = '') => `<div class="kv ${cls}"><span>${label}</span><b>${value}</b></div>`;
  // o.act berilsa karta tugmaga aylanadi: bosilganda tafsilot oynasi ochiladi (views.js: home-detail)
  const stat = (o) => { const inner = `<div class="stat-ic">${icon(o.icon)}</div><p class="stat-l">${esc(o.label)}</p><p class="stat-v ${o.cls || ''}">${o.value}</p>${o.sub ? `<p class="stat-s">${o.sub}</p>` : ''}`;
    return o.act ? `<button type="button" class="stat tap ${o.tone || ''}" data-act="home-detail" data-k="${o.act}">${inner}</button>` : `<article class="stat ${o.tone || ''}">${inner}</article>`; };
  // Kam qolgan plyonka: bir qatorli ixcham chiziq (nomlar sig'masa "…"); bosilsa ombor ochiladi
  const lowBanner = (films) => (films.length ? `<a class="banner warn low" href="${isStaff() ? '#/stock' : '#/add'}">${icon('alert')}<div><b>${esc(t('low.title'))}:</b> ${films.map((f) => `${esc(f.name)} ${esc(T.meters(f.stock_m))}`).join(' · ')}</div>${icon('chevron', 'chev')}</a>` : '');
  const opts = (list, sel, label = (x) => x.name) => list.map((x) => `<option value="${x.id}"${String(x.id) === String(sel) ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
  const fd = (form) => Object.fromEntries(new FormData(form));
  const frow = (label, input, hint = '') => `<label class="frow"><span>${esc(label)}</span>${input}</label>${hint ? `<p class="hint in">${esc(hint)}</p>` : ''}`;
  const sw = (name, on) => `<input type="checkbox" class="switch" name="${name}"${on ? ' checked' : ''}>`;
  const share = (n, tot) => (tot > 0 ? `${Math.round((n / tot) * 100)}%` : '—');
  async function busy(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } finally { if (btn) btn.disabled = false; } }

  // ====== quyidagi bo'limlar views.js ichida: ======
  T.core = { wxInfo, igOpen, loadWeather, refreshTicker, S, api, errMsg, fail, $, $$, store, route, setView, stale, rangeBar, qs, autoGroup, chartRow, curSwitch, pageHead, kv, stat, lowBanner, opts, fd, frow, sw, share, busy, isOwner, isStaff, hasPartner, mineL, otherL, loadMeta, presetRange, applyTheme, setLang, enter, showLogin, showSetup, ApiError, ROUTES, langSeg, renderShell, authScreen, setPending, pollPending };
  T.boot = boot;
})(window.TINT);
