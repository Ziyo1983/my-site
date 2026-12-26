'use strict';
// Umumiy UI yordamchilari: formatlash, ikonkalar, oynalar (sheet), xabarlar, SVG grafiklar.
window.TINT = window.TINT || {};
(function (T) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  T.esc = esc;
  T.lang = 'ru';
  const LOC = { ru: 'ru-RU', uz: 'uz-UZ', en: 'en-GB' };
  const loc = () => LOC[T.lang] || 'ru-RU';

  T.unit = 'm'; // 'm' | 'm2' (serverdagi film_unit)
  T.t = (key, p) => {
    const D = window.I18N[T.lang] || {};
    if (T.unit === 'm2' && (D[key + '.sqm'] ?? window.I18N.ru[key + '.sqm']) !== undefined) key += '.sqm';
    let s = D[key] ?? window.I18N.ru[key] ?? key;
    if (p) s = s.replace(/\{(\w+)\}/g, (_, n) => (p[n] ?? ''));
    return s;
  };

  /* ---------- Formatlash ---------- */
  const numLoc = () => (T.lang === 'uz' ? 'ru-RU' : loc()); // o'zbekcha raqamlar: probel bilan guruhlash (1 815 000), vergul bilan kasr
  T.num = (n, d = 0) => new Intl.NumberFormat(numLoc(), { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(Math.abs(n) < 1e-9 ? 0 : n);
  T.moneyUzs = (n) => `${T.num(n)}\u00a0${T.t('cur')}`; // nbsp: valyuta raqamdan ajralib qolmasin

  /* ---------- Dollar: hisob so'mda, ko'rsatish va kiritish — ikkala valyutada ---------- */
  T.rate = 12100; // serverdan (meta.usd_rate) yangilanadi
  try { T.cur = localStorage.getItem('tint_cur') === 'usd' ? 'usd' : 'uzs'; } catch { T.cur = 'uzs'; }
  T.setCur = (c) => { T.cur = c === 'usd' ? 'usd' : 'uzs'; try { localStorage.setItem('tint_cur', T.cur); } catch { /* private rejim */ } };
  T.usd = (som) => { const v = som / T.rate; return new Intl.NumberFormat(numLoc(), { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: Math.abs(v) < 1000 ? 2 : 0, maximumFractionDigits: Math.abs(v) < 1000 ? 2 : 0 }).format(Math.abs(v) < 0.005 ? 0 : v).replace(/ /g, '\u00a0'); };
  T.money = (n) => (T.cur === 'usd' ? T.usd(n) : T.moneyUzs(n));
  T.compactMoney = (n) => (T.cur === 'usd' ? '$' + T.compact(n / T.rate) : T.compact(n));
  // Boshqa valyutadagi qiymat (kiritish maydoni ostida "≈ ..." uchun)
  T.eqText = (cur, d) => {
    if (cur === 'usd') { const v = T.parseDec(d.usd); return Number.isNaN(v) ? '' : '≈ ' + T.moneyUzs(Math.round(v * T.rate)); }
    const v = T.parseMoney(d.som); return Number.isNaN(v) ? '' : '≈ ' + T.usd(v);
  };
  /* Summa maydoni: [so'm | $] tugmasi bilan. Qiymat serverga so'mda (yoki $ da — plyonka narxi) ketadi. */
  T.curField = (name, { som = '', usd = null, startUsd = false, required = false, placeholder = '0' } = {}) => {
    const u = !!startUsd;
    return `<span class="cur-wrap" data-cur="${u ? 'usd' : 'uzs'}">
      <span class="seg small cur-seg"><button type="button" data-act="cur-field" data-v="uzs" class="${u ? '' : 'on'}">${esc(T.t('cur'))}</button><button type="button" data-act="cur-field" data-v="usd" class="${u ? 'on' : ''}">$</button></span>
      <input name="${name}" inputmode="numeric" data-money data-cur-in="uzs" placeholder="${placeholder}" value="${som === '' || som === null ? '' : T.fmtInput(som)}" ${u ? 'hidden' : required ? 'required' : ''} ${required ? 'data-req="1"' : ''}>
      <input name="${name}_usd" inputmode="decimal" data-cur-in="usd" placeholder="0.00" value="${u && usd !== null ? usd : ''}" ${u ? (required ? 'required' : '') : 'hidden'} ${required ? 'data-req="1"' : ''}>
      <input type="hidden" name="${name}_cur" value="${u ? 'usd' : 'uzs'}">
      <small class="cur-eq"></small></span>`;
  };
  // fd() natijasidan: { som: so'mdagi butun son yoki NaN, usd: $ yoki null }
  T.readMoney = (d, name) => {
    if (d[name + '_cur'] === 'usd') { const v = T.parseDec(d[name + '_usd']); return { som: Number.isNaN(v) ? NaN : Math.round(v * T.rate), usd: Number.isNaN(v) ? null : v }; }
    return { som: T.parseMoney(d[name]), usd: null };
  };
  T.curFieldSwitch = (wrap, to) => {
    const from = wrap.dataset.cur; if (from === to) return;
    const som = wrap.querySelector('[data-cur-in=uzs]'), usd = wrap.querySelector('[data-cur-in=usd]'), hid = wrap.querySelector('input[type=hidden]');
    // Aylanma yo'lda qiymat siljimasin: 1 500 000 → 123,97 $ → qaytganda yana 1 500 000 (1 500 037 emas).
    // Agar manba maydon oxirgi o'tishdan beri o'zgarmagan bo'lsa — ikkinchi maydon tegilmaydi.
    const pair = wrap._pair; const fromEl = from === 'usd' ? usd : som;
    const untouched = pair && pair[from] === fromEl.value;
    if (!untouched) {
      if (to === 'usd') { const v = T.parseMoney(som.value); usd.value = Number.isNaN(v) ? '' : String(Math.round((v / T.rate) * 100) / 100); }
      else { const v = T.parseDec(usd.value); som.value = Number.isNaN(v) ? '' : T.fmtInput(Math.round(v * T.rate)); }
    }
    wrap._pair = { uzs: som.value, usd: usd.value };
    wrap.dataset.cur = to; hid.value = to;
    som.hidden = to === 'usd'; usd.hidden = to !== 'usd';
    const req = som.dataset.req === '1'; som.required = req && to !== 'usd'; usd.required = req && to === 'usd';
    wrap.querySelectorAll('.cur-seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === to));
    T.curFieldEq(wrap); (to === 'usd' ? usd : som).dispatchEvent(new Event('input', { bubbles: true }));
  };
  T.curFieldEq = (wrap) => {
    const cur = wrap.dataset.cur; const som = wrap.querySelector('[data-cur-in=uzs]'), usd = wrap.querySelector('[data-cur-in=usd]');
    wrap.querySelector('.cur-eq').textContent = T.eqText(cur, { som: som.value, usd: usd.value });
  };
  T.meters = (n) => `${T.num(n, 2)}\u00a0${T.t('u.m')}`;
  T.compact = (n) => new Intl.NumberFormat(loc(), { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const utc = (s) => new Date(s + 'T00:00:00Z');
  T.date = (s) => new Intl.DateTimeFormat(loc(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(utc(s));
  T.dateFull = (s) => new Intl.DateTimeFormat(loc(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(s));
  T.month = (s) => new Intl.DateTimeFormat(loc(), { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(utc(s + '-01'));
  T.dateTime = (iso) => new Intl.DateTimeFormat(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  T.addDays = (s, n) => new Date(utc(s).getTime() + n * 864e5).toISOString().slice(0, 10);
  T.cls = (n) => (n < 0 ? 'neg' : n > 0 ? 'pos' : '');
  T.initials = (name) => String(name).split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();

  T.parseMoney = (s) => { const d = String(s ?? '').replace(/\D/g, ''); return d === '' ? NaN : Number(d); };
  T.parseDec = (s) => { const v = String(s ?? '').trim().replace(',', '.'); return v === '' ? NaN : Number(v); };
  T.fmtInput = (n) => (n === null || n === undefined || Number.isNaN(n) ? '' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));

  /* ---------- Ikonkalar ---------- */
  const IC = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
    stock: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    chart: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.500 2.4 6.500 6"/><path d="M16 4.700a3.500 3.500 0 0 1 0 6.600M18 14.300c2.200.8 3.500 2.700 3.500 5.700"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    alert: '<path d="M12 3.500 2.500 20h19L12 3.500Z"/><path d="M12 10v4.500M12 17.500v.01"/>',
    download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
    check: '<path d="m5 12.500 4.500 4.500L19 7"/>',
    gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
    camera: '<path d="M4 8h3l1.500-2.500h7L17 8h3v11H4Z"/><circle cx="12" cy="13.500" r="3.500"/>',
    send: '<path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z"/>',
    instagram: '<rect x="3.500" y="3.500" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17" cy="7" r=".8"/>',
    qr: '<rect x="3.500" y="3.500" width="6" height="6"/><rect x="14.500" y="3.500" width="6" height="6"/><rect x="3.500" y="14.500" width="6" height="6"/><path d="M14.500 14.500h3v3h-3zM19.500 14.500v6M14.500 19.500h2M19.500 20.500h.01"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M5.600 18.400 7 17M17 7l1.400-1.400"/>',
    cloud: '<path d="M7 18h10a4 4 0 0 0 .5-7.970A5.500 5.500 0 0 0 7 9.500 4.300 4.300 0 0 0 7 18Z"/>',
    rain: '<path d="M7 15h10a4 4 0 0 0 .5-7.970A5.500 5.500 0 0 0 7 6.500 4.300 4.300 0 0 0 7 15Z"/><path d="M8 18l-1 2.500M12 18l-1 2.500M16 18l-1 2.500"/>',
    snow: '<path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9"/>',
    car: '<path d="M4 17v-5l2-5h12l2 5v5M2.500 17h19M7 17v2.500M17 17v2.500"/><path d="M4 12h16"/>',
    coins: '<circle cx="9" cy="9" r="6"/><path d="M15.500 7.500A6 6 0 1 1 7.500 15.500"/>',
    minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    shield: '<path d="M12 3 4.500 6v6c0 4.300 3 7.500 7.500 9 4.500-1.500 7.500-4.700 7.500-9V6L12 3Z"/>',
    search: '<circle cx="11" cy="11" r="6.500"/><path d="m20 20-4-4"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4ZM13.500 6.500l4 4"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v5M14 11v5"/>',
  };
  T.icon = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[name] || ''}</svg>`;

  /* ---------- Xabarlar va oynalar ---------- */
  T.toast = (msg, kind = '') => {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
    const el = document.createElement('div'); el.className = `toast ${kind}`; el.textContent = msg; box.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, kind === 'err' ? 4500 : kind === 'long' ? 9000 : 2600);
  };

  const sheets = [];
  T.sheet = (html, opts = {}) => {
    const el = document.createElement('div');
    el.className = 'sheet-wrap';
    el.innerHTML = `<div class="sheet-bg" data-act="sheet-close"></div><div class="sheet ${opts.cls || ''}" role="dialog" aria-modal="true"><div class="sheet-grab"></div>${html}</div>`;
    document.body.appendChild(el); sheets.push(el); document.body.classList.add('noscroll');
    requestAnimationFrame(() => el.classList.add('open'));
    const f = el.querySelector('[data-autofocus]'); if (f) setTimeout(() => f.focus(), 250);
    return el;
  };
  T.closeSheet = (el) => {
    el = el || sheets[sheets.length - 1]; if (!el) return;
    sheets.splice(sheets.indexOf(el), 1); el.classList.remove('open');
    setTimeout(() => el.remove(), 260);
    if (!sheets.length) document.body.classList.remove('noscroll');
  };
  T.topSheet = () => sheets[sheets.length - 1];
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheets.length) T.closeSheet(); });

  /* ---------- SVG grafiklar (kutubxonasiz) ---------- */
  const chartStore = {}; let chartSeq = 0;
  T.chartStore = chartStore;

  // rows: [{label, ...}]; series: [{key, label, color}]; ustunlar guruhlangan, manfiy qiymat pastga
  T.barChart = (rows, series, { height = 220 } = {}) => {
    if (!rows.length || rows.every((r) => series.every((s) => !r[s.key]))) return `<div class="empty small">${esc(T.t('empty.data'))}</div>`; // hammasi 0 bo'lsa bo'sh o'qlar o'rniga yozuv
    const id = 'c' + (++chartSeq); chartStore[id] = { rows, series };
    const W = 640, H = height, L = 46, R = 8, Tp = 10, B = 26;
    const vals = rows.flatMap((r) => series.map((s) => r[s.key]));
    let max = Math.max(0, ...vals), min = Math.min(0, ...vals);
    if (max === 0 && min === 0) max = 1;
    const step = (() => { const raw = (max - min) / 4; const p = 10 ** Math.floor(Math.log10(raw || 1)); const n = raw / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; })();
    max = Math.ceil(max / step) * step; min = Math.floor(min / step) * step;
    const y = (v) => Tp + (H - Tp - B) * (1 - (v - min) / (max - min));
    const iw = W - L - R, gw = iw / rows.length, bw = Math.max(2, Math.min(26, (gw * 0.72) / series.length));
    let g = '';
    for (let v = min; v <= max + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid${v === 0 ? ' zero' : ''}"/><text x="${L - 6}" y="${y(v) + 4}" class="axis" text-anchor="end">${esc(T.compactMoney(v))}</text>`;
    const every = Math.ceil(rows.length / 7);
    rows.forEach((r, i) => {
      const cx = L + gw * i + gw / 2;
      series.forEach((s, k) => {
        const v = r[s.key]; const x = cx - (bw * series.length) / 2 + k * bw;
        const y0 = y(0), y1 = y(v);
        g += `<rect class="bar" x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${Math.max(Math.abs(y1 - y0), v ? 1 : 0).toFixed(1)}" rx="3" fill="${s.color}"/>`;
      });
      if (i % every === 0) g += `<text x="${cx}" y="${H - 8}" class="axis" text-anchor="middle">${esc(r.label)}</text>`;
      g += `<rect class="hit" data-act="chart-pick" data-chart="${id}" data-i="${i}" x="${L + gw * i}" y="${Tp}" width="${gw}" height="${H - Tp - B}" fill="transparent"/>`;
    });
    const legend = series.map((s) => `<span class="lg"><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('');
    return `<div class="chart" id="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="chart">${g}</svg><div class="legend">${legend}</div><div class="pick" aria-live="polite">${esc(T.t('chart.hint'))}</div></div>`;
  };
  T.chartPick = (el) => {
    const d = chartStore[el.dataset.chart]; if (!d) return;
    const r = d.rows[+el.dataset.i];
    const box = el.closest('.chart');
    box.querySelector('.pick').innerHTML = `<b>${esc(r.full || r.label)}</b> · ` + d.series.map((s) => `${esc(s.label)}: <span class="${T.cls(r[s.key])}">${esc(T.money(r[s.key]))}</span>`).join(' · ');
    box.querySelectorAll('.hit').forEach((h) => h.classList.remove('sel')); el.classList.add('sel');
  };

  T.donut = (parts, centerLabel) => {
    const total = parts.reduce((a, p) => a + p.value, 0);
    if (total <= 0 || parts.some((p) => p.value < 0)) return `<div class="empty small">${esc(T.t('empty.data'))}</div>`;
    const R = 52, C = 2 * Math.PI * R; let off = 0;
    const arcs = parts.map((p) => { const len = (p.value / total) * C; const a = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${p.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)"/>`; off += len; return a; }).join('');
    const legend = parts.map((p) => `<li><i style="background:${p.color}"></i><span>${esc(p.label)}</span><b>${esc(T.money(p.value))}</b><small>${Math.round((p.value / total) * 100)}%</small></li>`).join('');
    return `<div class="donut"><svg viewBox="0 0 140 140" role="img"><circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--fill)" stroke-width="18"/>${arcs}<text x="70" y="66" text-anchor="middle" class="d-top">${esc(centerLabel)}</text><text x="70" y="84" text-anchor="middle" class="d-val">${esc(T.compactMoney(total))}</text></svg><ul>${legend}</ul></div>`;
  };

  T.hbars = (items) => {
    if (!items.length) return `<div class="empty small">${esc(T.t('empty.data'))}</div>`;
    const max = Math.max(...items.map((i) => i.value), 1e-9);
    return `<ul class="hbars">${items.map((i) => `<li><div class="hb-top"><span>${esc(i.label)}</span><b>${esc(i.text)}</b></div><div class="hb-track"><div class="hb-fill" style="width:${Math.max(2, (i.value / max) * 100).toFixed(1)}%"></div></div></li>`).join('')}</ul>`;
  };
})(window.TINT);
