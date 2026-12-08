'use strict';
// Ekranlar (2-qism): ombor, hisobotlar, ustalar, sozlamalar, jurnal, profil + umumiy hodisalar.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, rangeBar, qs, autoGroup, curSwitch, pageHead, kv, opts, fd, frow, sw, busy, isOwner } = C;
  const { actions, forms } = T;
  const closeBtn = (k = 'close') => `<button class="btn plain" data-act="sheet-close" type="button">${esc(t(k))}</button>`;
  const sheetHead = (title, k) => `<div class="sheet-head"><h2>${esc(title)}</h2>${closeBtn(k || 'cancel')}</div>`;

  /* =================== OMBOR (faqat egasi) =================== */
  let films = [];
  async function vStock(seq) {
    const r = await api('GET', '/films'); films = r.films;
    const act = films.filter((f) => f.active), tot = act.reduce((a, f) => a + f.stock_m, 0), val = act.reduce((a, f) => a + f.stock_value, 0), rolls = act.reduce((a, f) => a + f.rolls_equiv, 0);
    const row = (f) => {
      const pct = Math.min(100, (f.stock_m / (f.roll_length_m * 3)) * 100);
      const tone = f.empty ? 'red' : f.low ? 'orange' : 'green';
      return `<button class="row film${f.active ? '' : ' off'}" data-act="film" data-id="${f.id}"><div class="row-main"><b>${esc(f.name)}</b>${f.kind ? `<span class="badge gray">${esc(f.kind)}</span>` : ''}${f.no_price ? `<span class="badge red">${esc(t('film.no_price'))}</span>` : ''}${f.empty ? `<span class="badge red">${esc(t('b.empty'))}</span>` : f.low ? `<span class="badge orange">${esc(t('b.low'))}</span>` : ''}${f.active ? '' : `<span class="badge gray">${esc(t('b.archived'))}</span>`}</div>
        <div class="row-sub">${esc(t('film.sub', { w: T.num(f.width_mm / 10, 1), l: T.num(f.roll_length_m, 1), c: T.money(f.cost_per_m) }))}</div>
        <div class="bar"><i class="${tone}" style="width:${pct.toFixed(1)}%"></i></div></div>
        <div class="row-r"><b>${esc(T.meters(f.stock_m))}</b><small>${esc(t('film.rolls', { n: T.num(f.rolls_equiv, 1) }))}</small></div></button>`;
    };
    setView(seq, `${pageHead(t('nav.stock'), `<div class="head-r">${curSwitch()}<button class="btn tint sm" data-act="film-new">${icon('plus')} ${esc(t('film.add'))}</button></div>`)}
      <div class="btn-row"><button class="btn tint" data-act="film-import">${esc(t('film.import'))}</button></div>
      <section class="stats three">${[['stock', t('s.stock'), T.meters(tot), ''], ['stock', t('film.rolls_total'), T.num(rolls, 1), ''], ['coins', t('film.value'), T.money(val), '']].map(([i, l, v]) => `<article class="stat gray"><p class="stat-l">${esc(l)}</p><p class="stat-v">${esc(v)}</p></article>`).join('')}</section>
      ${films.length ? `<div class="list">${films.map(row).join('')}</div>` : `<div class="empty">${icon('stock')}<p>${esc(t('film.none'))}</p></div>`}`);
  }

  // Plyonka narxi: $ da kiritilgan bo'lsa $ yuboriladi (server joriy kurs bo'yicha so'mga o'tkazadi va asl $ ni saqlaydi)
  const priceBody = (d) => { const p = T.readMoney(d, 'roll_price'); return p.usd !== null ? { roll_price_usd: p.usd } : { roll_price: p.som }; };

  const filmForm = (f) => {
    const n = !f;
    return `<form data-form="film" class="stack" autocomplete="off"><input type="hidden" name="id" value="${f ? f.id : ''}">
      <div class="group">${frow(t('f.name'), `<input name="name" required maxlength="80" value="${esc(f?.name || '')}" placeholder="Carbon 35%" data-autofocus>`)}
      ${frow(t('f.kind'), `<input name="kind" list="kinds" maxlength="40" value="${esc(f?.kind || '')}"><datalist id="kinds"><option value="Carbon"><option value="Ceramic"><option value="Nano-ceramic"><option value="Atermal"><option value="Dyed"><option value="Metallized"></datalist>`)}
      ${T.unit === 'm2' ? `<input type="hidden" name="width_cm" value="${f ? f.width_mm / 10 : '100'}">` : frow(t('f.width_cm'), `<input name="width_cm" inputmode="decimal" required value="${f ? f.width_mm / 10 : '152'}">`)}
      ${frow(t('f.roll_length_m'), `<input name="roll_length_m" inputmode="decimal" required value="${f ? f.roll_length_m : '30'}">`)}
      ${frow(t('f.roll_price'), T.curField('roll_price', { som: f ? f.roll_price : '', usd: f ? f.roll_price_usd : null, startUsd: !f || f.roll_price_usd !== null, required: true }))}</div>
      <p class="hint" id="film-calc"></p>
      <div class="group">${n ? frow(t('f.rolls'), `<input name="rolls" inputmode="numeric" value="0">`) + frow(t('f.extra_m'), `<input name="extra_m" inputmode="decimal" value="0">`) : ''}
      ${frow(t('f.low_stock_m'), `<input name="low_stock_m" inputmode="decimal" value="${f ? f.low_stock_m : (S.meta.default_low_stock_m ?? 10)}">`, t('film.low_hint'))}
      ${n ? '' : frow(t('f.active'), sw('active', f.active))}</div>
      ${n ? '' : `<p class="hint">${esc(t('film.price_hint'))}</p>`}
      <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`;
  };
  function filmCalc(form) {
    const el = $('#film-calc', form); if (!el) return;
    const d = fd(form); const p = T.readMoney(d, 'roll_price').som, l = T.parseDec(d.roll_length_m), w = T.parseDec(d.width_cm);
    el.textContent = p >= 0 && l > 0 ? t('film.calc', { m: T.money(Math.round(p / l)), s: w > 0 ? T.money(Math.round(p / (l * (w / 100)))) : '—' }) : '';
  }
  document.addEventListener('input', (e) => { const f = e.target.closest('form[data-form="film"]'); if (f) filmCalc(f); });
  /* --- Ro'yxat bilan qo'shish: avval ko'rib chiqish, keyin qo'shish --- */
  actions['film-import'] = () => {
    T.sheet(sheetHead(t('film.import')) + `<form data-form="film-import" class="stack" autocomplete="off"><p class="hint in0">${esc(t('film.import_hint'))}</p>
      <textarea name="text" class="import-text" rows="10" spellcheck="false" required></textarea><div id="imp-out"></div>
      <button class="btn primary big" type="submit">${esc(t('film.import_check'))}</button></form>`);
  };
  document.addEventListener('input', (e) => {
    const f = e.target.closest?.('form[data-form="film-import"]'); if (!f || e.target.name !== 'text') return;
    delete f.dataset.checked; $('#imp-out', f).innerHTML = ''; $('button[type=submit]', f).textContent = t('film.import_check'); $('button[type=submit]', f).disabled = false;
  });
  forms['film-import'] = (f) => busy($('button[type=submit]', f), async () => {
    const text = fd(f).text; const btn = $('button[type=submit]', f);
    try {
      if (f.dataset.checked === text) { const r = await api('POST', '/films/import', { text }); await filmDone(t('film.import_done', { n: r.added })); return; }
      const r = await api('POST', '/films/import', { text, dry_run: true });
      const unit = (u) => t(u === 'm2' ? 'unit.m2' : 'unit.m');
      $('#imp-out', f).innerHTML = `<p class="hint in0"><b>${esc(t('film.import_preview', { n: r.items.length }))}</b>${r.skipped.length ? ' · ' + esc(t('film.import_skipped', { n: r.skipped.length })) : ''}</p>
        <div class="list">${r.items.map((i) => `<div class="row static"><div class="row-main"><b>${esc(i.name)}</b></div><div class="row-r"><b>${esc(T.num(i.stock, 2))} ${esc(unit(i.unit))}</b><small>/ ${esc(T.num(i.total, 2))}</small></div></div>`).join('')}</div>`;
      f.dataset.checked = text; btn.textContent = t('film.import_do', { n: r.items.length }); btn.disabled = r.items.length === 0;
    } catch (e) { fail(e); }
  });
  actions['film-new'] = () => { const s = T.sheet(sheetHead(t('film.add')) + filmForm(null)); filmCalc($('form', s)); $$('.cur-wrap', s).forEach(T.curFieldEq); };

  actions.film = async (el) => {
    const f = films.find((x) => x.id === +el.dataset.id); if (!f) return;
    const s = T.sheet(`<div class="sheet-head"><h2>${esc(f.name)}</h2>${closeBtn('close')}</div>
      <div class="group kvs">${kv(t('film.stock'), esc(T.meters(f.stock_m)) + ` <small>(${esc(t('film.rolls', { n: T.num(f.rolls_equiv, 1) }))})</small>`, 'strong')}${kv(t('film.cpm'), esc(T.money(f.cost_per_m)))}${kv(t('f.roll_price'), esc(T.money(f.roll_price)))}${kv(t('f.roll_length_m'), esc(T.meters(f.roll_length_m)))}${kv(t('f.width_cm'), esc(T.num(f.width_mm / 10, 1)) + ' ' + esc(t('u.cm')))}${kv(t('film.value'), esc(T.money(f.stock_value)))}${kv(t('f.low_stock_m'), esc(T.meters(f.low_stock_m)))}</div>
      <div class="btn-row"><button class="btn primary" data-act="film-purchase" data-id="${f.id}">${icon('plus')} ${esc(t('film.purchase'))}</button><button class="btn tint" data-act="film-adjust" data-id="${f.id}">${esc(t('film.adjust'))}</button><button class="btn tint" data-act="film-edit" data-id="${f.id}">${icon('edit')} ${esc(t('edit'))}</button></div>
      <h3 class="sub-h">${esc(t('film.history'))}</h3><div id="film-hist" class="list"><div class="loading small"><i></i></div></div>`);
    try {
      const h = (await api('GET', `/films/${f.id}/history`)).history;
      const label = (r) => r.src === 'job' ? (r.kind === 'work' ? t('h.job', { car: r.note }) : t('h.job_rev', { car: r.note })) : r.kind === 'initial' ? t('h.initial') : r.kind === 'purchase' ? t('h.purchase', { c: T.money(r.total_cost) }) : t('h.adjust', { n: r.note });
      $('#film-hist', s).innerHTML = h.length ? h.map((r) => `<div class="row static"><div class="row-main"><b>${esc(label(r))}</b><div class="row-sub">${esc(T.dateTime(r.created_at))}${r.who ? ' · ' + esc(r.who) : ''}</div></div><div class="row-r"><b class="${T.cls(r.delta_m)}">${r.delta_m > 0 ? '+' : ''}${esc(T.meters(r.delta_m))}</b></div></div>`).join('') : `<div class="empty small">${esc(t('empty.data'))}</div>`;
    } catch (e) { fail(e); }
  };
  actions['film-edit'] = (el) => { const f = films.find((x) => x.id === +el.dataset.id); T.closeSheet(); const s = T.sheet(sheetHead(t('film.edit')) + filmForm(f)); filmCalc($('form', s)); $$('.cur-wrap', s).forEach(T.curFieldEq); };
  actions['film-purchase'] = (el) => {
    const f = films.find((x) => x.id === +el.dataset.id); T.closeSheet();
    const ps = T.sheet(sheetHead(t('film.purchase')) + `<form data-form="purchase" class="stack"><input type="hidden" name="id" value="${f.id}"><div class="group">
      ${frow(t('f.rolls'), `<input name="rolls" inputmode="numeric" value="1" data-autofocus>`)}${frow(t('f.extra_m'), `<input name="extra_m" inputmode="decimal" value="0">`)}
      ${frow(t('f.purchase_price'), T.curField('roll_price', { som: f.roll_price, usd: f.roll_price_usd, startUsd: f.roll_price_usd !== null, required: true }))}</div><p class="hint">${esc(t('film.purchase_hint'))}</p>
      <button class="btn primary big" type="submit">${esc(t('film.purchase_do'))}</button></form>`);
    $$('.cur-wrap', ps).forEach(T.curFieldEq);
  };
  actions['film-adjust'] = (el) => {
    const f = films.find((x) => x.id === +el.dataset.id); T.closeSheet();
    T.sheet(sheetHead(t('film.adjust')) + `<form data-form="adjust" class="stack"><input type="hidden" name="id" value="${f.id}"><div class="group">
      ${frow(t('f.delta_m'), `<input name="delta_m" inputmode="decimal" required placeholder="-2.5" data-autofocus>`)}${frow(t('f.reason'), `<input name="note" required minlength="3" maxlength="200" placeholder="${esc(t('film.adjust_ph'))}">`)}</div>
      <p class="hint">${esc(t('film.adjust_hint', { m: T.meters(f.stock_m) }))}</p><button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };

  const filmDone = async (msg) => { await C.loadMeta(); T.closeSheet(); T.toast(msg); C.route(); };
  forms.film = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    const body = { name: d.name, kind: d.kind, width_mm: Math.round(T.parseDec(d.width_cm) * 10), roll_length_m: T.parseDec(d.roll_length_m), low_stock_m: T.parseDec(d.low_stock_m), ...priceBody(d) };
    try {
      if (d.id) { body.active = !!f.active.checked; await api('PATCH', `/films/${d.id}`, body); } else { body.rolls = Number(d.rolls || 0); body.extra_m = T.parseDec(d.extra_m || 0); await api('POST', '/films', body); }
      await filmDone(t('saved'));
    } catch (e) { fail(e); }
  });
  forms.purchase = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('POST', `/films/${d.id}/purchase`, { rolls: Number(d.rolls || 0), extra_m: T.parseDec(d.extra_m || 0), ...priceBody(d) }); await filmDone(t('saved')); } catch (e) { fail(e); }
  });
  forms.adjust = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('POST', `/films/${d.id}/adjust`, { delta_m: T.parseDec(d.delta_m), note: d.note }); await filmDone(t('saved')); } catch (e) { fail(e); }
  });

  /* =================== HISOBOTLAR =================== */
  let lastSeries = [];
  async function vReports(seq) {
    const g = S.group;
    const r = await api('GET', `/series?${qs()}&group=${g}`); lastSeries = r.series;
    const own = isOwner();
    const cols = own ? ['cars', 'revenue', 'film_cost', 'other_expenses', 'net_profit', 'owner_share', 'master_share'] : ['cars', 'revenue', 'other_expenses', 'master_share'];
    const head = (k) => ({ cars: t('s.cars'), revenue: t('s.revenue'), film_cost: t('r.film_cost'), other_expenses: t('r.other'), net_profit: t('s.net'), owner_share: t('s.owner'), master_share: own ? t('s.master') : t('r.my_share') }[k]);
    const tot = Object.fromEntries(cols.map((k) => [k, r.series.reduce((a, x) => a + x[k], 0)]));
    const label = (p) => (g === 'month' ? T.month(p) : g === 'week' ? `${T.date(p)} – ${T.date(T.addDays(p, 6))}` : T.date(p));
    const cell = (k, v) => `<td class="${k === 'cars' ? '' : 'n '}${['net_profit', 'owner_share', 'master_share'].includes(k) ? T.cls(v) : ''}">${esc(k === 'cars' ? T.num(v) : T.money(v))}</td>`;
    const rows = r.series.filter((x) => x.cars !== 0 || x.revenue !== 0);
    setView(seq, `${pageHead(t('nav.reports'), `<div class="head-r">${curSwitch()}<button class="btn tint sm" data-act="export">${icon('download')} ${esc(t('export'))}</button></div>`)}${rangeBar()}
      <div class="seg" role="group">${['day', 'week', 'month'].map((x) => `<button data-act="group" data-v="${x}" class="${g === x ? 'on' : ''}">${esc(t('g.' + x))}</button>`).join('')}</div>
      <section class="card flush">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>${esc(t('f.period'))}</th>${cols.map((k) => `<th class="${k === 'cars' ? '' : 'n'}">${esc(head(k))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((x) => `<tr><th>${esc(label(x.period))}</th>${cols.map((k) => cell(k, x[k])).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th>${esc(t('total'))}</th>${cols.map((k) => cell(k, tot[k])).join('')}</tr></tfoot></table></div>` : `<div class="empty">${icon('chart')}<p>${esc(t('empty.data'))}</p></div>`}</section>
      ${own ? `<p class="hint">${esc(t('rep.note'))}</p>` : ''}`);
  }
  actions.group = (el) => { S.group = el.dataset.v; C.route(); };
  actions.export = (el) => busy(el, async () => {
    try {
      const res = await fetch(`/api/export?${qs()}&group=${S.group}`, { credentials: 'same-origin', headers: { 'X-Requested-With': 'tint' } });
      if (!res.ok) throw new C.ApiError((await res.json().catch(() => ({}))).error || 'server_error', {}, res.status);
      const blob = await res.blob(); const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `report_${S.range.from}_${S.range.to}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000); T.toast(t('export.ok'));
    } catch (e) { fail(e); }
  });

  /* =================== YANA (egasi) =================== */
  async function vMore(seq) {
    const item = (href, ic, label, sub) => `<a class="row" href="${href}"><span class="row-ic">${icon(ic)}</span><div class="row-main"><b>${esc(label)}</b>${sub ? `<div class="row-sub">${esc(sub)}</div>` : ''}</div>${icon('chevron', 'chev')}</a>`;
    setView(seq, `${pageHead(t('nav.more'))}<div class="list">${item('#/masters', 'users', t('nav.masters'), t('more.masters'))}${item('#/settings', 'gear', t('nav.settings'), t('more.settings'))}${item('#/audit', 'clock', t('nav.audit'), t('more.audit'))}${item('#/profile', 'user', t('nav.profile'), S.user.full_name)}</div>`);
  }

  /* =================== USTALAR =================== */
  let users = [];
  async function vMasters(seq) {
    users = (await api('GET', '/users')).users;
    setView(seq, `${pageHead(t('nav.masters'), `<button class="btn tint sm" data-act="user-new">${icon('plus')} ${esc(t('master.add'))}</button>`)}
      ${users.length ? `<div class="list">${users.map((u) => `<div class="swipe"><button type="button" class="swipe-del" data-act="user-del-ask" data-id="${u.id}" tabindex="-1">${icon('trash')}<span>${esc(t('job.delete'))}</span></button><button class="row${u.active ? '' : ' off'}" data-act="user" data-id="${u.id}"><span class="avatar">${esc(T.initials(u.full_name))}</span><div class="row-main"><b>${esc(u.full_name)}</b>${u.active ? '' : `<span class="badge gray">${esc(t('b.disabled'))}</span>`}<div class="row-sub">@${esc(u.username)}</div></div><div class="row-r"><b>${esc(T.num(u.effective_percent, 2))}%</b><small>${esc(t(u.master_percent === null ? 'master.default' : 'master.personal'))}</small></div></button></div>`).join('')}</div>` : `<div class="empty">${icon('users')}<p>${esc(t('master.none'))}</p></div>`}
      <p class="hint">${esc(t('master.hint'))}</p>`);
  }
  actions['user-new'] = () => T.sheet(sheetHead(t('master.add')) + `<form data-form="user-new" class="stack" autocomplete="off"><div class="group">
    ${frow(t('f.full_name'), `<input name="full_name" required maxlength="80" data-autofocus>`)}${frow(t('f.username'), `<input name="username" required minlength="3" maxlength="32" autocapitalize="none" pattern="[A-Za-z0-9._\\-]+">`)}
    ${frow(t('f.password'), `<input name="password" type="text" required minlength="8" autocomplete="new-password" autocapitalize="none">`)}${frow(t('f.master_percent'), `<input name="master_percent" inputmode="decimal" placeholder="${esc(t('master.default'))}">`, t('master.pct_hint'))}</div>
    <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  actions.user = (el) => {
    const u = users.find((x) => x.id === +el.dataset.id);
    T.sheet(sheetHead(u.full_name) + `<form data-form="user-edit" class="stack" autocomplete="off"><input type="hidden" name="id" value="${u.id}"><div class="group">
      ${frow(t('f.full_name'), `<input name="full_name" required maxlength="80" value="${esc(u.full_name)}">`)}${kv(t('f.username'), '@' + esc(u.username))}
      ${frow(t('f.master_percent'), `<input name="master_percent" inputmode="decimal" value="${u.master_percent ?? ''}" placeholder="${esc(t('master.default'))}">`, t('master.pct_hint'))}
      ${frow(t('f.active'), sw('active', u.active))}${frow(t('f.new_password'), `<input name="password" type="text" minlength="8" autocomplete="new-password" autocapitalize="none" placeholder="${esc(t('master.pw_keep'))}">`)}</div>
      <p class="hint">${esc(t('master.pw_hint'))}</p><button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };
  actions['user-del-ask'] = (el) => {
    const u = users.find((x) => x.id === +el.dataset.id); T.closeSheet();
    T.sheet(sheetHead(u.full_name) + `<form data-form="user-del" class="stack"><input type="hidden" name="id" value="${u.id}"><p class="hint warn">${esc(t('master.delete_hint'))}</p>
      <button class="btn danger big" type="submit">${esc(t('master.delete_do'))}</button></form>`);
  };
  forms['user-del'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('POST', `/users/${d.id}/delete`, {}); await C.loadMeta(); T.closeSheet(); T.toast(t('master.deleted_ok')); C.route(); } catch (e) { fail(e); }
  });
  forms['user-new'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('POST', '/users', { full_name: d.full_name, username: d.username, password: d.password, master_percent: d.master_percent.trim() === '' ? null : T.parseDec(d.master_percent) }); await filmDone(t('saved')); } catch (e) { fail(e); }
  });
  forms['user-edit'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const body = { full_name: d.full_name, active: !!f.active.checked, master_percent: d.master_percent.trim() === '' ? null : T.parseDec(d.master_percent) };
    if (d.password) body.password = d.password;
    try { await api('PATCH', `/users/${d.id}`, body); await filmDone(t('saved')); } catch (e) { fail(e); }
  });

  /* =================== SOZLAMALAR =================== */
  let settings = null;
  const rateNote = (s) => (s.usd_rate_src === 'default' ? t('cur.src_default') : t(s.usd_rate_src === 'cbu' ? 'cur.src_cbu' : 'cur.src_manual', { d: T.date(String(s.usd_rate_at).slice(0, 10)) }));
  forms.unit = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { film_unit: fd(f).film_unit }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.waste = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { film_waste_pct: T.parseDec(fd(f).film_waste_pct) }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.rate = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { usd_rate: T.parseDec(fd(f).usd_rate) }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  actions['rate-fetch'] = (el) => busy(el, async () => {
    try { const r = await api('POST', '/settings/rate/fetch'); await C.loadMeta(); T.toast(t('cur.updated', { r: T.num(r.usd_rate, 2) })); C.route(); } catch (e) { fail(e); }
  });
  async function vSettings(seq) {
    const [st, tg] = await Promise.all([api('GET', '/settings'), api('GET', '/telegram')]);
    settings = st; const s = settings;
    setView(seq, `${pageHead(t('nav.settings'))}
      <form data-form="rate" class="card stack"><h2>${esc(t('cur.title'))}</h2><p class="hint">${esc(t('cur.hint'))}</p>
        <div class="group">${frow(t('cur.rate'), `<input name="usd_rate" inputmode="decimal" value="${s.usd_rate}">`)}</div>
        <p class="hint${s.usd_rate_src === 'default' ? ' warn' : ''}">${esc(rateNote(s))}</p>
        <div class="btn-row"><button class="btn primary" type="submit">${esc(t('save'))}</button><button class="btn tint" type="button" data-act="rate-fetch">${esc(t('cur.fetch'))}</button></div></form>
      <form data-form="unit" class="card stack"><h2>${esc(t('set.unit'))}</h2><p class="hint">${esc(t('set.unit_hint'))}</p>
        <div class="group">${frow(t('f.film_unit'), `<select name="film_unit"><option value="m"${s.film_unit === 'm' ? ' selected' : ''}>${esc(t('unit.m'))}</option><option value="m2"${s.film_unit === 'm2' ? ' selected' : ''}>${esc(t('unit.m2'))}</option></select>`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="waste" class="card stack"><h2>${esc(t('set.waste'))}</h2><p class="hint">${esc(t('set.waste_hint'))}</p>
        <div class="group">${frow(t('f.waste'), `<input name="film_waste_pct" inputmode="decimal" value="${s.film_waste_pct}">`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="split" class="card stack"><h2>${esc(t('set.split'))}</h2><p class="hint">${esc(t('set.split_hint'))}</p>
        <div class="split"><div class="split-bar"><i id="sp-owner" style="width:${s.owner_percent}%"></i></div><div class="split-lab"><span>${esc(t('s.owner'))} <b id="sp-o">${esc(T.num(s.owner_percent, 2))}%</b></span><span>${esc(t('s.master'))} <b id="sp-m">${esc(T.num(s.master_percent, 2))}%</b></span></div></div>
        <input type="range" name="range" min="0" max="100" step="1" value="${Math.round(s.master_percent)}" aria-label="${esc(t('f.master_percent'))}">
        <div class="group">${frow(t('f.master_percent'), `<input name="master_percent" inputmode="decimal" value="${s.master_percent}">`)}</div>
        <p class="hint">${esc(t('set.split_future'))}</p><button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="lowstock" class="card stack"><h2>${esc(t('set.low'))}</h2><div class="group">${frow(t('f.low_stock_m'), `<input name="low_stock_m" inputmode="decimal" value="${s.low_stock_m}">`)}</div><p class="hint">${esc(t('set.low_hint'))}</p><button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="telegram" class="card stack" autocomplete="off"><div class="card-head"><h2>${esc(t('tg.title'))}</h2><span class="badge ${tg.configured ? '' : 'gray'}">${esc(t(tg.configured ? 'tg.on' : 'tg.off'))}</span></div>
        <p class="hint in0">${esc(t('tg.intro'))}</p><p class="hint steps">${esc(t('tg.steps'))}</p>
        <div class="group">${frow(t('tg.token'), `<input name="token" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(tg.has_token ? t('tg.token_saved', { h: tg.token_hint }) : t('tg.token_ph'))}">`)}
        ${frow(t('tg.chat'), `<input name="chat_id" autocapitalize="none" spellcheck="false" value="${esc(tg.chat_id)}" placeholder="-100…">`)}
        ${frow(t('tg.notify'), sw('notify_jobs', tg.notify_jobs))}${frow(t('tg.daily'), sw('daily_excel', tg.daily_excel))}</div>
        ${tg.pending ? `<p class="hint">${esc(t('tg.pending', { n: tg.pending }))}${tg.last_error ? ' · ' + esc(t('tg.last_error', { e: t('err.' + tg.last_error) })) : ''}</p>` : ''}
        <div class="btn-row"><button class="btn primary" type="submit">${esc(t('save'))}</button><button class="btn tint" type="button" data-act="tg-detect">${esc(t('tg.detect'))}</button></div>
        <div class="btn-row"><button class="btn tint" type="button" data-act="tg-test">${esc(t('tg.test'))}</button><button class="btn tint" type="button" data-act="tg-report">${esc(t('tg.report'))}</button>${tg.has_token ? `<button class="btn danger" type="button" data-act="tg-clear">${esc(t('tg.clear'))}</button>` : ''}</div>
        <p class="hint">${esc(t('tg.privacy'))}</p></form>
      <section class="card"><h2>${esc(t('set.tint'))}</h2><div class="list inner">${s.tint_types.map((x) => `<div class="row static${x.active ? '' : ' off'}"><div class="row-main"><b>${esc(x.name)}</b></div><button class="btn plain sm" data-act="tint-edit" data-id="${x.id}">${esc(t('edit'))}</button></div>`).join('')}</div>
        <form data-form="tint-new" class="inline-add"><input name="name" maxlength="60" required placeholder="${esc(t('set.tint_ph'))}"><button class="btn tint" type="submit">${icon('plus')}</button></form></section>`);
  }
  document.addEventListener('input', (e) => {
    const f = e.target.closest('form[data-form="split"]'); if (!f) return;
    let v;
    if (e.target.name === 'range') { v = Number(e.target.value); f.master_percent.value = v; } else v = Math.min(100, Math.max(0, T.parseDec(f.master_percent.value) || 0));
    if (e.target.name === 'master_percent') f.range.value = Math.round(v);
    $('#sp-owner').style.width = (100 - v) + '%'; $('#sp-o').textContent = T.num(100 - v, 2) + '%'; $('#sp-m').textContent = T.num(v, 2) + '%';
  });
  forms.split = (f) => busy($('button[type=submit]', f), async () => { try { await api('PUT', '/settings', { master_percent: T.parseDec(f.master_percent.value) }); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  forms.lowstock = (f) => busy($('button[type=submit]', f), async () => { try { await api('PUT', '/settings', { low_stock_m: T.parseDec(f.low_stock_m.value) }); T.toast(t('saved')); } catch (e) { fail(e); } });
  // ----- Telegram -----
  const tgBody = (f) => ({ token: f.token.value, chat_id: f.chat_id.value, notify_jobs: !!f.notify_jobs.checked, daily_excel: !!f.daily_excel.checked });
  forms.telegram = (f) => busy($('button[type=submit]', f), async () => { try { await api('PUT', '/telegram', tgBody(f)); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  actions['tg-detect'] = (el) => busy(el, async () => {
    const f = el.closest('form');
    try { await api('PUT', '/telegram', { token: f.token.value }); const r = await api('POST', '/telegram/detect'); T.toast(t('tg.detected', { name: r.chat_title || r.chat_id })); C.route(); } catch (e) { fail(e); }
  });
  actions['tg-test'] = (el) => busy(el, async () => { const f = el.closest('form'); try { await api('PUT', '/telegram', tgBody(f)); await api('POST', '/telegram/test'); T.toast(t('tg.test_ok')); C.route(); } catch (e) { fail(e); } });
  actions['tg-report'] = (el) => busy(el, async () => { try { await api('POST', '/telegram/report'); T.toast(t('tg.report_ok')); } catch (e) { fail(e); } });
  actions['tg-clear'] = (el) => busy(el, async () => { try { await api('PUT', '/telegram', { clear: true }); T.toast(t('tg.cleared')); C.route(); } catch (e) { fail(e); } });
  forms['tint-new'] = (f) => busy($('button[type=submit]', f), async () => { try { await api('POST', '/tint-types', { name: f.name.value }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  actions['tint-edit'] = (el) => {
    const x = settings.tint_types.find((y) => y.id === +el.dataset.id);
    T.sheet(sheetHead(t('set.tint')) + `<form data-form="tint-edit" class="stack"><input type="hidden" name="id" value="${x.id}"><div class="group">${frow(t('f.name'), `<input name="name" required maxlength="60" value="${esc(x.name)}" data-autofocus>`)}${frow(t('f.active'), sw('active', x.active))}</div><p class="hint">${esc(t('set.tint_hint'))}</p><button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };
  forms['tint-edit'] = (f) => busy($('button[type=submit]', f), async () => { try { await api('PATCH', `/tint-types/${f.id.value}`, { name: f.name.value, active: !!f.active.checked }); await C.loadMeta(); T.closeSheet(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });

  /* =================== JURNAL =================== */
  let auditOff = 0;
  async function vAudit(seq) { auditOff = 0; setView(seq, `${pageHead(t('nav.audit'))}<p class="hint">${esc(t('audit.hint'))}</p><div id="audit-list" class="list"></div>`); await loadAudit(true); }
  async function loadAudit(reset) {
    const box = $('#audit-list'); if (!box) return;
    const r = await api('GET', `/audit?limit=50&offset=${auditOff}`); auditOff += r.items.length;
    if (!reset) box.querySelector('.more')?.remove();
    const fmt = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
    const html = r.items.map((i) => {
      const det = Object.entries(i.details).filter(([k]) => k !== 'username').map(([k, v]) => `${k}: ${fmt(v)}`).join(' · ');
      const bad = i.action === 'login_failed' || i.action === 'job_reverse' || i.action === 'job_delete' || i.action === 'user_delete';
      return `<div class="row static"><div class="row-main"><b class="${bad ? 'neg' : ''}">${esc(t('a.' + i.action))}${i.entity_id ? ` #${i.entity_id}` : ''}</b><div class="row-sub">${esc(i.username || '—')} · ${esc(T.dateTime(i.ts))}${i.ip ? ' · ' + esc(i.ip) : ''}</div>${det ? `<div class="row-det">${esc(det.slice(0, 220))}</div>` : ''}</div></div>`;
    }).join('') + (r.has_more ? `<button class="btn tint more" data-act="more-audit">${esc(t('load_more'))}</button>` : '');
    if (reset) box.innerHTML = html || `<div class="empty small">${esc(t('empty.data'))}</div>`; else box.insertAdjacentHTML('beforeend', html);
  }
  actions['more-audit'] = (el) => busy(el, () => loadAudit(false).catch(fail));

  /* =================== PROFIL =================== */
  async function vProfile(seq) {
    const u = S.user; const canInstall = !!S.installEvt; const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    setView(seq, `${pageHead(t('nav.profile'))}
      <section class="card profile"><span class="avatar big">${esc(T.initials(u.full_name))}</span><div><b>${esc(u.full_name)}</b><small>@${esc(u.username)} · ${esc(t('role.' + u.role))}</small></div></section>
      <section class="card"><h2>${esc(t('p.lang'))}</h2>${C.langSeg().replace('small', '')}<h2 class="mt">${esc(t('p.theme'))}</h2><div class="seg">${['auto', 'light', 'dark'].map((x) => `<button data-act="theme" data-v="${x}" class="${S.theme === x ? 'on' : ''}">${esc(t('theme.' + x))}</button>`).join('')}</div></section>
      <section class="card"><h2>${esc(t('p.app'))}</h2><p class="hint">${esc(ios ? t('p.install_ios') : t('p.install'))}</p>${canInstall ? `<button class="btn tint" data-act="install">${esc(t('p.install_btn'))}</button>` : ''}</section>
      <form data-form="password" class="card stack"><h2>${esc(t('p.password'))}</h2><div class="group">${frow(t('f.current'), `<input type="password" name="current" autocomplete="current-password" required>`)}${frow(t('f.new_password'), `<input type="password" name="next" autocomplete="new-password" required minlength="8">`)}</div><p class="hint">${esc(t('setup.pw_hint'))}</p><button class="btn primary" type="submit">${esc(t('p.password_do'))}</button></form>
      <button class="btn danger big" data-act="logout">${icon('logout')} ${esc(t('logout'))}</button>`);
  }
  forms.password = (f) => busy($('button[type=submit]', f), async () => { try { await api('POST', '/me/password', { current: f.current.value, next: f.next.value }); f.reset(); T.toast(t('p.password_ok')); } catch (e) { fail(e); } });

  Object.assign(C.ROUTES, { stock: vStock, reports: vReports, more: vMore, masters: vMasters, settings: vSettings, audit: vAudit, profile: vProfile });

  /* =================== UMUMIY HODISALAR =================== */
  Object.assign(actions, {
    'sheet-close': () => T.closeSheet(),
    reload: () => location.reload(),
    'reload-view': () => C.route(),
    'chart-pick': (el) => T.chartPick(el),
    range: (el) => { S.range = C.presetRange(el.dataset.v); C.route(); },
    lang: (el) => { S.langTouched = true; C.setLang(el.dataset.v); if (S.user) { C.renderShell(); C.route(); } else if (!$('[data-form=setup]')) C.showLogin(); else C.showSetup(); },
    theme: (el) => { S.theme = el.dataset.v; C.store.set('theme', S.theme); C.applyTheme(); C.route(); },
    install: async () => { const e = S.installEvt; if (!e) return; e.prompt(); await e.userChoice; S.installEvt = null; C.route(); },
    logout: async () => { try { await api('POST', '/logout'); } catch { /* chiqish baribir */ } S.user = null; S.meta = null; location.hash = ''; C.showLogin(); },
  });

  forms.login = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { const r = await api('POST', '/login', { username: d.username, password: d.password }); await C.enter(r.user); } catch (e) { $('#auth-err').textContent = C.errMsg(e); }
  });
  forms.setup = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { const r = await api('POST', '/setup', { ...d, lang: T.lang }); await C.enter(r.user); } catch (e) { $('#auth-err').textContent = C.errMsg(e); }
  });

  actions.cur = (el) => { T.setCur(el.dataset.v); C.route(); };
  actions['cur-field'] = (el) => { const w = el.closest('.cur-wrap'); if (w) T.curFieldSwitch(w, el.dataset.v); };
  document.addEventListener('input', (e) => { const w = e.target.closest?.('.cur-wrap'); if (w) T.curFieldEq(w); });
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    const fn = actions[el.dataset.act]; if (fn) fn(el, e);
  });
  document.addEventListener('change', (e) => {
    const el = e.target; if (el.dataset?.act === 'range-date') {
      S.range = { preset: 'custom', from: S.range.from, to: S.range.to, [el.dataset.k]: el.value };
      if (S.range.from && S.range.to && S.range.from > S.range.to) { if (el.dataset.k === 'from') S.range.to = S.range.from; else S.range.from = S.range.to; }
      C.route();
    }
  });
  document.addEventListener('submit', (e) => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); const fn = forms[f.dataset.form]; if (fn) fn(f); });
  document.addEventListener('input', (e) => {
    const el = e.target; if (el.matches?.('[data-money]')) { const d = el.value.replace(/\D/g, '').slice(0, 12); el.value = d ? T.fmtInput(Number(d)) : ''; }
  });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  T.boot();
})(window.TINT);
