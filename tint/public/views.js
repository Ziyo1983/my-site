'use strict';
// Ekranlar: bosh sahifa, ishlar, yangi ish, ombor, hisobotlar, ustalar, sozlamalar, jurnal, profil.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core;
  const { S, api, fail, $, $$, setView, stale, rangeBar, qs, autoGroup, chartRow, curSwitch, pageHead, kv, stat, lowBanner, opts, fd, frow, sw, share, busy, isOwner } = C;
  const actions = {}; const forms = {};
  T.actions = actions; T.forms = forms;

  /* =================== BOSH SAHIFA =================== */
  async function vHome(seq) {
    return isOwner() ? homeOwner(seq) : homeMaster(seq);
  }

  async function homeOwner(seq) {
    const g = autoGroup();
    const [sum, ser] = await Promise.all([api('GET', `/summary?${qs()}`), api('GET', `/series?${qs()}&group=${g}`)]);
    const tt = sum.totals;
    const rows = ser.series.map((r) => chartRow(r, g));
    const lowN = sum.stock.low.length;
    const cards = [
      stat({ icon: 'coins', label: t('s.revenue'), value: T.money(tt.revenue), sub: esc(t('s.avg', { v: T.money(tt.cars ? Math.round(tt.revenue / tt.cars) : 0) })), tone: 'blue' }),
      stat({ icon: 'minus', label: t('s.expenses'), value: T.money(tt.expenses), sub: esc(t('s.exp_split', { f: T.money(tt.film_cost), o: T.money(tt.other_expenses) })), tone: 'orange' }),
      stat({ icon: 'trend', label: t('s.net'), value: T.money(tt.net_profit), cls: T.cls(tt.net_profit), sub: esc(t('s.net_sub')), tone: 'green hero' }),
      stat({ icon: 'shield', label: t('s.owner'), value: T.money(tt.owner_share), cls: T.cls(tt.owner_share), sub: esc(t('s.of_net', { p: share(tt.owner_share, tt.net_profit) })), tone: 'indigo' }),
      stat({ icon: 'user', label: t('s.master'), value: T.money(tt.master_share), sub: esc(t('s.of_net', { p: share(tt.master_share, tt.net_profit) })), tone: 'purple' }),
      stat({ icon: 'stock', label: t('s.stock'), value: T.meters(sum.stock.total_m), sub: esc(t('s.stock_sub', { r: T.num(sum.stock.rolls, 1), v: T.money(sum.stock.value) })) + (lowN ? ` · <span class="neg">${esc(t('s.low_n', { n: lowN }))}</span>` : ''), tone: lowN ? 'red' : 'teal' }),
      stat({ icon: 'car', label: t('s.cars'), value: T.num(tt.cars), sub: esc(t('s.film_used', { m: T.meters(tt.film_m) })), tone: 'gray' }),
    ].join('');
    const byMaster = sum.by_master.length ? `<section class="card"><h2>${esc(t('h.by_master'))}</h2><ul class="plain">${sum.by_master.map((m) => `<li class="mrow"><span class="avatar">${esc(T.initials(m.name))}</span><div><b>${esc(m.name)}</b><small>${esc(t('s.cars_rev', { n: m.cars, r: T.money(m.revenue) }))}</small></div><div class="r"><b>${esc(T.money(m.master_share))}</b><small>${esc(t('s.owner_part', { v: T.money(m.owner_share) }))}</small></div></li>`).join('')}</ul></section>` : '';
    setView(seq, `${pageHead(t('nav.home'), curSwitch(), t('hello', { name: S.user.full_name }))}${rangeBar()}${lowBanner(sum.stock.low)}
      <section class="stats">${cards}</section>
      <section class="card"><h2>${esc(t('h.dynamics'))}</h2>${T.barChart(rows, [{ key: 'revenue', label: t('s.revenue'), color: 'var(--c-rev)' }, { key: 'net_profit', label: t('s.net'), color: 'var(--c-net)' }])}</section>
      <div class="grid2"><section class="card"><h2>${esc(t('h.split'))}</h2>${T.donut([{ label: t('s.owner'), value: tt.owner_share, color: 'var(--c-owner)' }, { label: t('s.master'), value: tt.master_share, color: 'var(--c-master)' }], t('s.net'))}</section>
      <section class="card"><h2>${esc(t('h.film_use'))}</h2>${T.hbars(sum.by_film.map((f) => ({ label: f.name, value: f.film_m, text: `${T.meters(f.film_m)} · ${T.money(f.film_cost)}` })))}</section></div>${byMaster}`);
  }

  async function homeMaster(seq) {
    const td = S.meta.today; const ms = td.slice(0, 8) + '01';
    const [sum, jobs, ser] = await Promise.all([api('GET', `/summary?from=${ms}&to=${td}`), api('GET', `/jobs?from=${ms}&to=${td}&limit=5`), api('GET', `/series?from=${ms}&to=${td}&group=day`)]);
    const card = (title, x, hero) => `<article class="stat big ${hero ? 'hero green' : 'blue'}"><p class="stat-l">${esc(title)}</p><p class="stat-v">${esc(T.money(x.master_share))}</p><p class="stat-s">${esc(t('m.line', { n: x.cars, m: T.meters(x.film_m) }))}</p><p class="stat-s">${esc(t('m.line2', { r: T.money(x.revenue) }))}</p></article>`;
    const rows = ser.series.map((r) => chartRow(r, 'day'));
    setView(seq, `${pageHead(t('nav.home'), curSwitch(), t('hello', { name: S.user.full_name }))}${lowBanner(sum.films_low)}
      <section class="stats two">${card(t('m.today'), sum.today, true)}${card(t('m.month'), sum.month, false)}</section>
      <a class="btn primary big" href="#/add">${icon('plus')} ${esc(t('add.title'))}</a>
      <section class="card"><h2>${esc(t('m.chart'))}</h2>${T.barChart(rows, [{ key: 'master_share', label: t('m.earned'), color: 'var(--c-net)' }], { height: 180 })}</section>
      <section class="card"><div class="card-head"><h2>${esc(t('m.recent'))}</h2><a href="#/jobs" class="link">${esc(t('all'))}</a></div>${jobs.jobs.length ? `<div class="list">${jobs.jobs.map(jobRow).join('')}</div>` : `<div class="empty small">${esc(t('empty.jobs'))}</div>`}</section>`);
    jobs.jobs.forEach((j) => S.jobs.set(j.id, j));
  }

  /* =================== ISHLAR RO'YXATI =================== */
  const WIN_KEYS = ['windshield', 'front_left', 'front_right', 'rear_left', 'rear_right', 'rear_window', 'sunroof', 'other'];
  // Oyna guruhlari: bitta qator = bir yoki ikki dona oyna (bir xil o'lcham). Serverga eski kalitlar bilan ketadi.
  const ZONES = [
    { id: 'windshield', keys: ['windshield'] },
    { id: 'front_sides', keys: ['front_left', 'front_right'] },
    { id: 'rear_sides', keys: ['rear_left', 'rear_right'] },
    { id: 'rear_window', keys: ['rear_window'] },
    { id: 'sunroof', keys: ['sunroof'] },
    { id: 'other', keys: ['other'] },
  ];
  // Kuzov bo'yicha TAXMINIY o'lchamlar (sm, bitta oyna: eni×bo'yi). Usta xohlasa o'zgartiradi.
  const BODIES = {
    sedan: { windshield: [140, 90], front_sides: [75, 45], rear_sides: [65, 40], rear_window: [120, 45], sunroof: [80, 40] },
    hatch: { windshield: [135, 85], front_sides: [75, 45], rear_sides: [60, 40], rear_window: [100, 55], sunroof: [80, 40] },
    wagon: { windshield: [140, 90], front_sides: [75, 45], rear_sides: [70, 42], rear_window: [110, 55], sunroof: [80, 40] },
    crossover: { windshield: [145, 95], front_sides: [80, 50], rear_sides: [70, 50], rear_window: [110, 60], sunroof: [85, 45] },
    suv: { windshield: [150, 95], front_sides: [85, 55], rear_sides: [75, 55], rear_window: [115, 65], sunroof: [85, 45] },
    minivan: { windshield: [160, 100], front_sides: [85, 55], rear_sides: [90, 55], rear_window: [120, 70], sunroof: [90, 50] },
    pickup: { windshield: [145, 90], front_sides: [80, 50], rear_sides: [55, 40], rear_window: [100, 40] },
    coupe: { windshield: [140, 85], front_sides: [95, 45], rear_sides: [50, 35], rear_window: [110, 45], sunroof: [80, 40] },
  };
  const BODY_KEYS = Object.keys(BODIES);
  const fmtSize = (s) => `${s[0]}×${s[1]}`;
  // "150×50" (sm) yoki "1,5×0,5" (m); x, ×, kirill х, * — hammasi bo'ladi. Ikkala son 10 dan kichik bo'lsa — metr deb olinadi.
  function parseSize(s) {
    const p = String(s || '').trim().replace(/,/g, '.').split(/\s*[x×х*]\s*/i);
    if (p.length !== 2) return null;
    let [w, h] = p.map(Number); if (!(w > 0 && h > 0)) return null;
    if (w < 10 && h < 10) { w *= 100; h *= 100; }
    return [Math.round(w * 10) / 10, Math.round(h * 10) / 10];
  }
  const winText = (w) => `${t('win.' + w.key)}${w.w_cm ? ` — ${T.num(w.w_cm, 1)}×${T.num(w.h_cm, 1)} ${t('u.cm')}` : ''}${w.vlt ? ` · ${w.vlt}%` : ''}`;
  // Ro'yxatda oynalar bitta qisqa qator: "Oynalar: 6 · 3,2 kv.m" (to'liq ro'yxat — ish kartochkasida)
  function winSum(j) {
    const n = j.windows?.length || 0; if (!n) return '';
    const a = j.windows.reduce((s, w) => s + (w.w_cm && w.h_cm ? w.w_cm * w.h_cm : 0), 0) / 10000;
    return a > 0 ? t('win.sum', { n, a: T.num(a, 2), u: t('win.sqm') }) : t('win.sum_n', { n });
  }
  function jobRow(j) {
    S.jobs.set(j.id, j);
    const rev = j.kind === 'reversal';
    const amount = isOwner() ? j.net_profit : j.master_share;
    const sum = rev ? '' : winSum(j);
    const row = `<button class="row job${rev ? ' rev' : ''}${j.reversed ? ' voided' : ''}" data-act="job" data-id="${j.id}"><div class="row-main"><b>${esc(j.car)}</b>${j.plate ? `<span class="plate">${esc(j.plate)}</span>` : ''}${rev ? `<span class="badge red">${esc(t('b.reversal'))}</span>` : ''}${j.reversed ? `<span class="badge gray">${esc(t('b.reversed'))}</span>` : ''}
      <div class="row-sub">${esc(j.tint_name)} · ${esc(j.film_name)} · ${esc(T.meters(j.film_m))}${isOwner() ? ` · ${esc(j.master_name)}` : ''}</div>${sum ? `<div class="row-wins">${esc(sum)}</div>` : ''}${j.note && !rev ? `<div class="row-note">${esc(j.note)}</div>` : ''}</div>
      <div class="row-r"><b class="${T.cls(amount)}">${esc(T.money(amount))}</b><small>${esc(T.money(j.revenue))}</small></div></button>`;
    // Egasi: yozuvni chapga surib "O'chirish" tugmasini ochadi (iPhone'dagidek)
    return isOwner() ? `<div class="swipe"><button type="button" class="swipe-del" data-act="delete-ask" data-id="${j.id}" tabindex="-1">${icon('trash')}<span>${esc(t('job.delete'))}</span></button>${row}</div>` : row;
  }

  /* ----- Svayp: chapga surish → "O'chirish" (faqat egasi). Sichqoncha bilan ham ishlaydi. ----- */
  const SWP = 88; // .swipe-del eni (px), CSS bilan bir xil
  let swp = null; let swNoClick = 0;
  function swSet(box, x, anim) {
    const r = box.querySelector(':scope > .row'); if (!r) return;
    r.style.transition = anim ? '' : 'none'; r.style.transform = x ? `translateX(${x}px)` : '';
    if (x < 0) box.classList.add('reveal');
    else setTimeout(() => { if (!box.classList.contains('open') && !(swp && swp.box === box)) box.classList.remove('reveal'); }, 260);
  }
  function swClose(except) { for (const b of document.querySelectorAll('.swipe.open')) if (b !== except) { b.classList.remove('open'); swSet(b, 0, true); } }
  document.addEventListener('pointerdown', (e) => {
    const box = e.target.closest?.('.swipe');
    if (!box) { swClose(); return; }
    if (e.target.closest('.swipe-del') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    swClose(box);
    swp = { box, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: box.classList.contains('open') ? -SWP : 0, dx: 0, drag: false };
  });
  document.addEventListener('pointermove', (e) => {
    if (!swp || e.pointerId !== swp.id) return;
    const dx = e.clientX - swp.x0; const dy = e.clientY - swp.y0;
    if (!swp.drag) { if (Math.abs(dx) < 8) return; if (Math.abs(dy) > Math.abs(dx)) { swp = null; return; } swp.drag = true; }
    swp.dx = Math.max(-SWP - 24, Math.min(0, swp.base + dx)); // faqat chapga, oxirida ozgina "rezina"
    swSet(swp.box, swp.dx, false);
  });
  function swEnd() {
    if (!swp) return; const s = swp; swp = null; if (!s.drag) return;
    swNoClick = Date.now() + 350; // surishdan keyingi tasodifiy "bosish" ish kartochkasini ochmasin
    const open = s.dx < -SWP / 2;
    s.box.classList.toggle('open', open); swSet(s.box, open ? -SWP : 0, true);
  }
  document.addEventListener('pointerup', swEnd); document.addEventListener('pointercancel', swEnd);
  document.addEventListener('click', (e) => {
    const box = e.target.closest?.('.swipe'); if (!box) return;
    if (e.target.closest('.swipe-del')) { setTimeout(() => { box.classList.remove('open'); swSet(box, 0, true); }, 0); return; }
    if (Date.now() < swNoClick) { e.stopPropagation(); e.preventDefault(); return; }
    if (box.classList.contains('open')) { e.stopPropagation(); e.preventDefault(); swClose(); } // ochiq qatorga bosish — yopadi
  }, true);

  async function vJobs(seq) {
    const right = `<div class="head-r">${curSwitch()}<a class="btn tint sm" href="#/add">${icon('plus')} ${esc(t('add.short'))}</a></div>`;
    const masterSel = isOwner() ? `<select data-act="job-master" aria-label="${esc(t('f.master_id'))}"><option value="">${esc(t('all_masters'))}</option>${opts(S.meta.masters.map((m) => ({ id: m.id, name: m.full_name })), S.jobMaster)}</select>` : '';
    setView(seq, `${pageHead(t('nav.jobs'), right)}${rangeBar()}
      <div class="searchbar">${icon('search')}<input type="search" id="job-q" placeholder="${esc(t('search.ph'))}" value="${esc(S.jobQ)}" autocomplete="off">${masterSel}</div>
      <div id="jobs-list"></div>`);
    await loadJobs(seq, true);
  }
  let jobOffset = 0;
  async function loadJobs(seq, reset) {
    if (reset) jobOffset = 0;
    const box = $('#jobs-list'); if (!box) return;
    const r = await api('GET', `/jobs?${qs()}&limit=50&offset=${jobOffset}&q=${encodeURIComponent(S.jobQ)}${isOwner() && S.jobMaster ? `&master=${S.jobMaster}` : ''}`);
    if (stale(seq)) return;
    jobOffset += r.jobs.length;
    let html = ''; let cur = null;
    if (!reset) { box.querySelector('.more')?.remove(); }
    for (const j of r.jobs) {
      if (j.work_date !== cur) { if (cur !== null) html += '</div>'; cur = j.work_date; html += `<h3 class="date-head">${esc(T.dateFull(cur))}</h3><div class="list">`; }
      html += jobRow(j);
    }
    if (cur !== null) html += '</div>';
    if (reset && !r.jobs.length) html = `<div class="empty">${icon('list')}<p>${esc(t('empty.jobs'))}</p></div>`;
    if (r.has_more) html += `<button class="btn tint more" data-act="more-jobs">${esc(t('load_more'))}</button>`;
    if (reset) box.innerHTML = html; else box.insertAdjacentHTML('beforeend', html);
    box.dataset.seq = seq;
  }
  actions['more-jobs'] = (el) => busy(el, () => loadJobs(S.seq, false));
  actions['job-master'] = null;
  document.addEventListener('change', (e) => { if (e.target.matches('[data-act="job-master"]')) { S.jobMaster = e.target.value; loadJobs(S.seq, true).catch(fail); } });
  let jq; document.addEventListener('input', (e) => { if (e.target.id === 'job-q') { clearTimeout(jq); jq = setTimeout(() => { S.jobQ = e.target.value.trim(); loadJobs(S.seq, true).catch(fail); }, 250); } });

  /* ----- Ish kartochkasi ----- */
  actions.job = (el) => {
    const j = S.jobs.get(+el.dataset.id); if (!j) return;
    const own = isOwner(); const rev = j.kind === 'reversal';
    let rows = kv(t('f.work_date'), esc(T.dateFull(j.work_date))) + (own ? kv(t('f.master_id'), esc(j.master_name)) : '')
      + kv(t('f.car'), esc(j.car) + (j.plate ? ` · ${esc(j.plate)}` : '')) + kv(t('f.tint_type_id'), esc(j.tint_name)) + kv(t('f.film_id'), esc(j.film_name))
      + kv(t('r.film_used'), esc(T.meters(j.film_m)), rev ? 'neg' : '') + kv(t('r.revenue'), esc(T.money(j.revenue)))
      + (own ? kv(t('r.film_cost'), esc(T.money(j.film_cost)) + ` <small>(${esc(T.money(j.film_cost_per_m))}/${esc(t('u.m'))})</small>`) : '')
      + (j.other_expenses ? kv(t('r.other'), esc(T.money(j.other_expenses))) : '');
    if (own) rows += kv(t('r.net'), esc(T.money(j.net_profit)), 'strong ' + T.cls(j.net_profit)) + kv(t('r.master_share', { p: T.num(j.master_percent, 2) }), esc(T.money(j.master_share))) + kv(t('r.owner_share'), esc(T.money(j.owner_share)));
    else rows += kv(t('r.my_share'), esc(T.money(j.master_share)), 'strong');
    if (j.windows?.length) rows += `<div class="kv col"><span>${esc(t('win.title'))}</span><ul class="win-show">${j.windows.map((w) => `<li>${esc(winText(w))}</li>`).join('')}</ul></div>`;
    if (j.note) rows += `<div class="kv col"><span>${esc(rev ? t('f.reason') : t('f.note'))}</span><p class="note-text">${esc(j.note)}</p></div>`;
    const canReverse = own && j.kind === 'work' && !j.reversed;
    const el2 = T.sheet(`<div class="sheet-head"><h2>${esc(t('job.title'))} #${j.id}${rev ? ` <span class="badge red">${esc(t('b.reversal'))}</span>` : ''}${j.reversed ? ` <span class="badge gray">${esc(t('b.reversed'))}</span>` : ''}</h2><button class="btn plain" data-act="sheet-close">${esc(t('close'))}</button></div>
      <div class="group kvs">${rows}</div><p class="hint">${esc(t('job.locked'))}</p>
      ${own ? `<div class="btn-row">${canReverse ? `<button class="btn danger" data-act="reverse-ask" data-id="${j.id}">${icon('undo')} ${esc(t('job.reverse'))}</button>` : ''}<button class="btn danger" data-act="delete-ask" data-id="${j.id}">${icon('trash')} ${esc(t('job.delete'))}</button></div>` : ''}`);
    el2.dataset.job = j.id;
  };
  actions['reverse-ask'] = (el) => {
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('job.reverse'))}</h2><button class="btn plain" data-act="sheet-close">${esc(t('cancel'))}</button></div>
      <form data-form="reverse" class="stack"><input type="hidden" name="id" value="${el.dataset.id}"><p class="hint">${esc(t('job.reverse_hint'))}</p>
      <div class="group">${frow(t('f.reason'), `<input name="reason" required minlength="3" maxlength="300" data-autofocus placeholder="${esc(t('f.reason_ph'))}">`)}</div>
      <button class="btn danger big" type="submit">${esc(t('job.reverse_do'))}</button></form>`);
  };
  actions['delete-ask'] = (el) => {
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('job.delete'))}</h2><button class="btn plain" data-act="sheet-close">${esc(t('cancel'))}</button></div>
      <form data-form="delete" class="stack"><input type="hidden" name="id" value="${el.dataset.id}"><p class="hint warn">${esc(t('job.delete_hint'))}</p>
      <div class="group">${frow(t('f.reason'), `<input name="reason" required minlength="3" maxlength="300" data-autofocus placeholder="${esc(t('f.reason_ph'))}">`)}</div>
      <button class="btn danger big" type="submit">${esc(t('job.delete_do'))}</button></form>`);
  };
  forms.delete = async (f) => {
    const d = fd(f);
    await busy($('button[type=submit]', f), async () => {
      try { await api('POST', `/jobs/${d.id}/delete`, { reason: d.reason }); await C.loadMeta(); S.jobs.delete(Number(d.id)); T.closeSheet(); T.toast(t('job.deleted_ok')); C.route(); } catch (e) { fail(e); }
    });
  };
  forms.reverse = async (f) => {
    const d = fd(f);
    await busy($('button[type=submit]', f), async () => {
      try { await api('POST', `/jobs/${d.id}/reverse`, { reason: d.reason }); await C.loadMeta(); T.closeSheet(); T.toast(t('job.reversed_ok')); C.route(); } catch (e) { fail(e); }
    });
  };

  /* =================== YANGI ISH =================== */
  async function vAdd(seq) {
    await C.loadMeta();
    const m = S.meta; const own = isOwner();
    const films = m.films;
    if (!films.length || !m.tint_types.length) return setView(seq, `${pageHead(t('add.title'))}<div class="empty">${icon('stock')}<p>${esc(t(films.length ? 'add.no_tint' : 'add.no_film'))}</p></div>`);
    if (films.every((f) => f.no_price)) return setView(seq, `${pageHead(t('add.title'))}<div class="empty">${icon('stock')}<p>${esc(t('err.film_no_price'))}</p></div>`);
    const lastFilm = +C.store.get('lastFilm'), lastTint = +C.store.get('lastTint');
    const lastBody = C.store.get('lastBody'); const defBody = BODIES[lastBody] ? lastBody : 'sedan';
    const usable = (f) => !f.empty && !f.no_price;
    const defFilm = films.find((f) => f.id === lastFilm && usable(f)) || films.find(usable) || films.find((f) => !f.no_price) || films[0];
    const minDate = own ? '' : ` min="${T.addDays(m.today, -7)}"`;
    setView(seq, `${pageHead(t('add.title'))}
      <form data-form="job" class="stack" autocomplete="off" novalidate>
        <div class="group">
          ${own ? frow(t('f.master_id'), `<select name="master_id" required>${opts(m.masters.map((x) => ({ id: x.id, name: x.full_name })))}</select>`) : ''}
          ${frow(t('f.car'), `<input name="car" list="cars" required maxlength="80" placeholder="Chevrolet Malibu" data-autofocus>`)}
          <datalist id="cars">${m.cars.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
          ${frow(t('f.plate'), `<input name="plate" maxlength="20" autocapitalize="characters" placeholder="01 A 123 AA">`)}
        </div>
        <div class="group">
          ${frow(t('f.film_id'), `<select name="film_id">${films.map((f) => `<option value="${f.id}"${f.id === defFilm.id ? ' selected' : ''}${f.no_price ? ' disabled' : ''}>${esc(`${f.name} — ${T.meters(f.stock_m)}${f.no_price ? ' · ' + t('film.no_price') : f.empty ? ' ⛔' : f.low ? ' ⚠' : ''}`)}</option>`).join('')}</select>`)}
        </div>
        <div class="group">
          ${frow(t('f.size'), `<input name="size_expr" inputmode="text" autocapitalize="off" autocomplete="off" placeholder="1,5х2">`)}
          ${frow(t('f.film_m'), `<input name="film_m" inputmode="decimal" required placeholder="0.00">`)}
        </div>
        <p class="hint in0" id="size-info" aria-live="polite"></p>
        <p class="hint in0" id="film-auto" hidden>${esc(t('add.film_auto'))}</p>
        <details class="more"><summary>${esc(t('win.pick'))}</summary>
          <section class="card windows"><p class="hint">${esc(t('win.hint'))}</p>
            <label class="win-body"><span>${esc(t('body.title'))}</span><select name="body">${BODY_KEYS.map((k) => `<option value="${k}"${k === defBody ? ' selected' : ''}>${esc(t('body.' + k))}</option>`).join('')}</select></label>
            <div class="chip-row">${[['zone.set_front', 'windshield,front_sides'], ['zone.set_rear', 'rear_sides,rear_window'], ['zone.set_all', 'windshield,front_sides,rear_sides,rear_window'], ['zone.clear', '']].map(([k, z]) => `<button type="button" class="chip-btn" data-zones="${z}">${esc(t(k))}</button>`).join('')}</div>
            <div class="win-tiles">${ZONES.map((z) => `<label class="win-tile" data-zone="${z.id}"><input type="checkbox" class="check" name="zone_${z.id}"><span class="win-name">${esc(t('zone.' + z.id))}</span><small class="zarea"></small></label>`).join('')}</div>
            <div class="win-total" id="win-total" hidden></div>
            <button type="button" class="btn plain win-edit-btn" data-act="win-edit" hidden>${esc(t('win.edit'))}</button>
            <div class="win-edit" id="win-edit" hidden>
              ${ZONES.map((z) => `<div class="win-erow" data-zone="${z.id}" hidden><span>${esc(t('zone.' + z.id))}</span><input name="zone_${z.id}_size" inputmode="text" autocapitalize="off" autocomplete="off" value="${BODIES[defBody][z.id] ? fmtSize(BODIES[defBody][z.id]) : ''}" placeholder="${esc(t('win.size_ph'))}" aria-label="${esc(t('win.size'))}"><input name="zone_${z.id}_vlt" class="vlt" inputmode="numeric" placeholder="${esc(t('win.ph_vlt'))}" aria-label="${esc(t('win.ph_vlt'))}"></div>`).join('')}
            </div>
          </section>
        </details>
        <div class="group">${frow(t('f.revenue'), T.curField('revenue', { required: true }))}</div>
        <details class="more"><summary>${esc(t('add.more'))}</summary>
          <div class="group">
            ${frow(t('f.tint_type_id'), `<select name="tint_type_id">${opts(m.tint_types, lastTint)}</select>`)}
            ${frow(t('f.work_date'), `<input type="date" name="work_date" value="${m.today}" max="${m.today}"${minDate}>`)}
            ${frow(t('f.other_expenses'), T.curField('other_expenses'))}
            <label class="frow area"><span>${esc(t('f.note'))}</span><textarea name="note" rows="3" maxlength="1000" placeholder="${esc(t('add.note_ph'))}"></textarea></label>
          </div>
        </details>
        <section class="card preview" id="preview" aria-live="polite"><p class="muted">${esc(t('add.preview_empty'))}</p></section>
        <button class="btn primary big" type="submit">${esc(t('add.save'))}</button>
      </form>`);
  }

  const jobPayload = (d) => ({
    master_id: d.master_id ? Number(d.master_id) : undefined, work_date: d.work_date, car: d.car || '-', plate: d.plate || '',
    tint_type_id: Number(d.tint_type_id), film_id: Number(d.film_id), film_m: T.parseDec(d.film_m), revenue: T.readMoney(d, 'revenue').som,
    other_expenses: Number.isNaN(T.readMoney(d, 'other_expenses').som) ? 0 : T.readMoney(d, 'other_expenses').som, note: d.note || '',
    windows: ZONES.filter((z) => d['zone_' + z.id] === 'on').flatMap((z) => {
      const sz = parseSize(d[`zone_${z.id}_size`]); const vlt = T.parseDec(d[`zone_${z.id}_vlt`]);
      return z.keys.map((key) => ({ key, w_cm: sz ? sz[0] : null, h_cm: sz ? sz[1] : null, vlt: Number.isNaN(vlt) ? null : vlt }));
    }),
  });

  // Hisob-kitob summa kiritilgan valyutada ko'rsatiladi (so'm yozilsa — so'mda, $ yozilsa — dollarda), yuqoridagi umumiy tugmadan qat'i nazar
  const fieldCur = (f) => (f.querySelector('.cur-wrap')?.dataset.cur === 'usd' ? 'usd' : 'uzs');
  function inCur(cur, fn) { const prev = T.cur; T.cur = cur; try { return fn(); } finally { T.cur = prev; } }
  // Hisob natijasi: usta faqat o'z ulushini ko'radi (server shuni qaytaradi), egasi to'liq
  function resultRows(p) {
    let h = kv(t('r.film_used'), esc(T.meters(p.film_m))) + kv(t('r.revenue'), esc(T.money(p.revenue)));
    if (isOwner()) h += kv(t('r.film_cost'), esc(T.money(p.film_cost)));
    if (p.other_expenses) h += kv(t('r.other'), esc(T.money(p.other_expenses)));
    if (isOwner()) return h + kv(t('r.net'), esc(T.money(p.net_profit)), 'strong ' + T.cls(p.net_profit)) + kv(t('r.master_share', { p: T.num(p.master_percent, 2) }), esc(T.money(p.master_share))) + kv(t('r.owner_share'), esc(T.money(p.owner_share)), 'big');
    return h + kv(t('r.my_share'), esc(T.money(p.master_share)), 'big');
  }

  let pvTimer, pvSeq = 0;
  async function runPreview(form) {
    const box = $('#preview'); if (!box) return;
    const d = fd(form); const p = jobPayload(d); const cur = fieldCur(form);
    if (!(p.film_m > 0) || Number.isNaN(p.revenue)) { box.innerHTML = `<p class="muted">${esc(t('add.preview_empty'))}</p>`; return; }
    const my = ++pvSeq;
    try {
      const r = await api('POST', '/jobs/preview', { ...p, windows: [] }); if (my !== pvSeq) return; // oynalar hisobga ta'sir qilmaydi
      box.innerHTML = `<h3>${esc(t('add.preview'))}</h3>${inCur(cur, () => resultRows(r.preview))}${r.preview.enough_stock ? '' : `<p class="form-err">${esc(t('err.insufficient_stock', { available: T.num(r.preview.stock_m, 2) }))}</p>`}`;
    } catch (e) { if (my === pvSeq) box.innerHTML = `<p class="muted">${esc(C.errMsg(e))}</p>`; }
  }
  document.addEventListener('input', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    clearTimeout(pvTimer); pvTimer = setTimeout(() => runPreview(f), 250);
  });
  document.addEventListener('change', (e) => { const f = e.target.closest('form[data-form="job"]'); if (f) runPreview(f); });

  /* ---- Oynalar: kuzov, guruhlar, o'lcham va plyonka sarfini avtomatik hisoblash ----
     sarf = jami yuza (kv.m) / plyonka eni (m). kv.m rejimida plyonka eni shartli 1 m, shuning uchun sarf = yuzaning o'zi.
     Usta sarfni qo'lda yozsa — avtomatik to'xtaydi; maydon bo'shatilsa yana yoqiladi. */
  const tileOf = (f, id) => f.querySelector(`.win-tile[data-zone="${id}"]`);
  const rowOf = (f, id) => f.querySelector(`.win-erow[data-zone="${id}"]`);
  const sizeIn = (f, id) => rowOf(f, id).querySelector('input[name$="_size"]');
  function setZone(f, id, on) { tileOf(f, id).querySelector('.check').checked = on; }
  function syncEdit(f) { // tanlangan oynalar belgilanadi; o'lcham qatorlari faqat tanlanganlar uchun; "O'lchamni o'zgartirish" — kamida bittasi tanlansa
    let any = false;
    for (const z of ZONES) { const on = tileOf(f, z.id).querySelector('.check').checked; tileOf(f, z.id).classList.toggle('on', on); rowOf(f, z.id).hidden = !on; any = any || on; }
    const btn = $('.win-edit-btn', f); btn.hidden = !any;
    if (!any) { $('#win-edit', f).hidden = true; btn.textContent = t('win.edit'); }
  }
  function zoneStats(f) { // har guruh yuzasi va jami (kv.m)
    syncEdit(f); let total = 0;
    for (const z of ZONES) {
      const tile = tileOf(f, z.id); let a = 0;
      if (tile.querySelector('.check').checked) { const sz = parseSize(sizeIn(f, z.id).value); if (sz) a = (z.keys.length * sz[0] * sz[1]) / 10000; }
      tile.querySelector('.zarea').textContent = a > 0 ? `${T.num(a, 2)} ${t('win.sqm')}` : '';
      total += a;
    }
    const tot = $('#win-total', f); tot.hidden = !(total > 0); tot.textContent = total > 0 ? t('win.total', { a: T.num(total, 2), u: t('win.sqm') }) : '';
    return total;
  }
  function applyBody(f, body) {
    const P = BODIES[body]; if (!P) return;
    for (const z of ZONES) { const inp = sizeIn(f, z.id); if (inp.dataset.manual !== '1' && P[z.id]) inp.value = fmtSize(P[z.id]); }
  }
  actions['win-edit'] = (el) => { const box = $('#win-edit'); box.hidden = !box.hidden; el.textContent = t(box.hidden ? 'win.edit' : 'win.edit_hide'); };
  // "1,5х2" yoki "1,5х2 + 0,5х1" (m yoki sm) → jami kv.m; noto'g'ri bo'lsa bad=true
  function sizeArea(f) {
    const raw = (f.elements.size_expr?.value || '').trim(); if (!raw) return { area: 0, bad: false };
    let area = 0;
    for (const part of raw.split('+')) { const sz = parseSize(part); if (!sz) return { area: 0, bad: true }; area += (sz[0] * sz[1]) / 10000; }
    return { area, bad: false };
  }
  function autoFilm(f) {
    const win = zoneStats(f);
    const { area: typed, bad } = sizeArea(f);
    const base = typed > 0 ? typed : win; // yozilgan o'lcham — oynalardan ustun
    const waste = T.waste > 0 ? T.waste : 0; const withWaste = base * (1 + waste / 100);
    const info = $('#size-info', f);
    info.classList.toggle('warn', bad);
    info.textContent = bad ? t('win.size_bad') : base > 0 ? (waste > 0 ? t('size.info_waste', { a: T.num(base, 2), p: T.num(waste, 1), b: T.num(withWaste, 2), u: t('win.sqm') }) : t('size.info', { a: T.num(base, 2), u: t('win.sqm') })) : '';
    const out = f.elements.film_m; if (!out || out.dataset.manual === '1') return;
    const film = S.meta.films.find((x) => x.id === Number(f.elements.film_id.value));
    const note = $('#film-auto', f);
    if (withWaste > 0 && film?.width_mm > 0) {
      out.value = String(Math.max(0.01, Math.round((withWaste / (film.width_mm / 1000)) * 100) / 100));
      out.dataset.auto = '1'; if (note) note.hidden = false;
    } else if (out.dataset.auto === '1') { out.value = ''; delete out.dataset.auto; if (note) note.hidden = true; }
    runPreview(f);
  }
  document.addEventListener('input', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    const n = e.target.name || '';
    if (n === 'film_m') { // qo'lda yozildi: bo'sh bo'lsa avtomatik yana yoqiladi
      const typed = e.target.value.trim() !== ''; e.target.dataset.manual = typed ? '1' : ''; delete e.target.dataset.auto;
      const note = $('#film-auto', f); if (note) note.hidden = true; if (!typed) autoFilm(f);
    } else if (/^zone_.+_size$/.test(n)) { e.target.dataset.manual = e.target.value.trim() ? '1' : ''; autoFilm(f); }
    else if (n === 'size_expr') autoFilm(f);
  });
  document.addEventListener('change', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    const c = e.target;
    if (c.matches('.win-tile .check')) autoFilm(f);
    else if (c.name === 'body') { applyBody(f, c.value); autoFilm(f); }
    else if (c.name === 'film_id') autoFilm(f);
  });
  document.addEventListener('click', (e) => { // tezkor tugmalar: "Orqa yarim shar", "Hamma oynalar" ...
    const b = e.target.closest('.chip-btn[data-zones]'); const f = b?.closest('form[data-form="job"]'); if (!f) return;
    const on = new Set(b.dataset.zones.split(',').filter(Boolean));
    for (const z of ZONES) setZone(f, z.id, on.has(z.id));
    autoFilm(f);
  });

  forms.job = async (f) => {
    const d = fd(f); const p = jobPayload(d); const cur = fieldCur(f);
    if (!d.car.trim()) { f.car.focus(); return T.toast(t('err.invalid_field', { field: t('f.car') }), 'err'); }
    if (sizeArea(f).bad) { f.elements.size_expr.focus(); return T.toast(t('win.size_bad'), 'err'); }
    for (const z of ZONES) {
      const s = d['zone_' + z.id] === 'on' ? (d[`zone_${z.id}_size`] || '').trim() : '';
      if (s && !parseSize(s)) { $('#win-edit', f).hidden = false; f.elements[`zone_${z.id}_size`].focus(); return T.toast(t('win.size_bad'), 'err'); }
    }
    await busy($('button[type=submit]', f), async () => {
      try {
        const r = await api('POST', '/jobs', p);
        C.store.set('lastFilm', p.film_id); C.store.set('lastTint', p.tint_type_id); if (BODIES[d.body]) C.store.set('lastBody', d.body);
        await C.loadMeta(); S.jobs.set(r.job.id, r.job);
        const own = isOwner();
        const totals = own ? '' : inCur(cur, () => `<div class="group kvs"><h3>${esc(t('m.earned'))}</h3>${kv(t('m.today'), esc(T.money(r.today.master_share)) + ` <small>· ${esc(t('m.cars_n', { n: r.today.cars }))}</small>`, 'strong')}${kv(t('m.month'), esc(T.money(r.month.master_share)) + ` <small>· ${esc(t('m.cars_n', { n: r.month.cars }))}</small>`, 'strong')}</div>`);
        T.sheet(`<div class="done"><div class="done-ic">${icon('check')}</div><h2>${esc(t('add.saved'))}</h2><p class="muted">${esc(r.job.car)}${r.job.plate ? ' · ' + esc(r.job.plate) : ''}</p></div>
          <div class="group kvs">${inCur(cur, () => resultRows(r.job))}</div>${totals}
          <div class="btn-row"><button class="btn tint" data-act="add-another">${esc(t('add.another'))}</button><button class="btn primary" data-act="go-home">${esc(t('done'))}</button></div>
          ${own ? `<div class="btn-row"><button class="btn danger" data-act="reverse-ask" data-id="${r.job.id}">${icon('undo')} ${esc(t('job.reverse'))}</button><button class="btn danger" data-act="delete-ask" data-id="${r.job.id}">${icon('trash')} ${esc(t('job.delete'))}</button></div>` : ''}`);
      } catch (e) { fail(e); }
    });
  };
  actions['add-another'] = () => { T.closeSheet(); C.route(); };
  actions['go-home'] = () => { T.closeSheet(); location.hash = '#/home'; };

  Object.assign(C.ROUTES, { home: vHome, jobs: vJobs, add: vAdd });
  T.views = { jobRow, resultRows };
})(window.TINT);
