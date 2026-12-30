'use strict';
// Ekranlar (2-qism): ombor, hisobotlar, ustalar, sozlamalar, jurnal, profil + umumiy hodisalar.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, rangeBar, qs, autoGroup, curSwitch, pageHead, kv, opts, fd, frow, sw, busy, isOwner, isStaff, hasPartner, mineL, otherL } = C;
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
      return `<button class="row film${f.active ? '' : ' off'}"${isOwner() ? ` data-act="film" data-id="${f.id}"` : ''}><div class="row-main"><b>${esc(f.name)}</b>${f.kind ? `<span class="badge gray">${esc(f.kind)}</span>` : ''}${f.no_price ? `<span class="badge red">${esc(t('film.no_price'))}</span>` : ''}${f.empty ? `<span class="badge red">${esc(t('b.empty'))}</span>` : f.low ? `<span class="badge orange">${esc(t('b.low'))}</span>` : ''}${f.active ? '' : `<span class="badge gray">${esc(t('b.archived'))}</span>`}</div>
        <div class="row-sub">${esc(t('film.sub', { w: T.num(f.width_mm / 10, 1), l: T.num(f.roll_length_m, 1), c: T.money(f.cost_per_m) }))}</div>
        <div class="bar"><i class="${tone}" style="width:${pct.toFixed(1)}%"></i></div></div>
        <div class="row-r"><b>${esc(T.meters(f.stock_m))}</b><small>${esc(t('film.rolls', { n: T.num(f.rolls_equiv, 1) }))}</small></div></button>`;
    };
    setView(seq, `${pageHead(t('nav.stock'), `<div class="head-r">${curSwitch()}${isOwner() ? `<button class="btn tint sm" data-act="film-new">${icon('plus')} ${esc(t('film.add'))}</button>` : ''}</div>`)}
      ${isOwner() ? `<div class="btn-row"><button class="btn tint" data-act="film-import">${esc(t('film.import'))}</button><button class="btn tint" data-act="order-list">${esc(t('ord.btn'))}</button></div>` : ''}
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
      ${frow(t('f.actual_m'), `<input name="actual_m" inputmode="decimal" placeholder="${esc(String(f.stock_m))}" data-autofocus>`)}</div>
      <p class="hint">${esc(t('film.count_hint', { m: T.meters(f.stock_m) }))}</p>
      <div class="group">${frow(t('f.delta_m'), `<input name="delta_m" inputmode="decimal" placeholder="-2.5">`)}${frow(t('f.reason'), `<input name="note" maxlength="200" placeholder="${esc(t('film.adjust_ph'))}">`)}</div>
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
    const counting = String(d.actual_m || '').trim() !== '';
    try {
      const r = await api('POST', `/films/${d.id}/adjust`, counting ? { actual_m: T.parseDec(d.actual_m), note: d.note } : { delta_m: T.parseDec(d.delta_m), note: d.note });
      await filmDone(r.unchanged ? t('film.count_same') : counting ? t('film.counted', { d: `${r.delta_m > 0 ? '+' : ''}${T.num(r.delta_m, 2)}` }) : t('saved'));
    } catch (e) { fail(e); }
  });

  /* =================== HISOBOTLAR =================== */
  let lastSeries = [];
  async function vReports(seq) {
    const g = S.group;
    const own = isStaff();
    const [r, sm] = await Promise.all([api('GET', `/series?${qs()}&group=${g}`), own ? api('GET', `/summary?${qs()}`) : Promise.resolve(null)]); lastSeries = r.series;
    const expCard = sm && sm.studio_exp !== null ? `<section class="card"><div class="group kvs">${sm.debts_left ? kv(t('rep.debts'), esc(T.money(sm.debts_left)), 'neg') : ''}${kv(t('rep.studio_exp'), esc(T.money(sm.studio_exp)))}${kv(t('rep.after_exp'), esc(T.money(sm.after_exp)), 'strong ' + T.cls(sm.after_exp))}</div>${isOwner() ? `<a class="btn tint sm" href="#/expenses">${esc(t('nav.expenses'))}</a>` : ''}<p class="hint">${esc(t('rep.after_hint'))}</p></section>` : '';
    const cols = own ? ['cars', 'revenue', 'film_cost', 'other_expenses', 'net_profit', 'owner_share', ...(hasPartner() ? ['other_share'] : []), 'master_share'] : ['cars', 'revenue', 'other_expenses', 'master_share'];
    const head = (k) => ({ cars: t('s.cars'), revenue: t('s.revenue'), film_cost: t('r.film_cost'), other_expenses: t('r.other'), net_profit: t('s.net'), owner_share: mineL('s.owner'), other_share: otherL(), master_share: own ? t('s.master') : t('r.my_share') }[k]);
    const tot = Object.fromEntries(cols.map((k) => [k, r.series.reduce((a, x) => a + x[k], 0)]));
    const label = (p) => (g === 'month' ? T.month(p) : g === 'week' ? `${T.date(p)} – ${T.date(T.addDays(p, 6))}` : T.date(p));
    const cell = (k, v) => `<td class="${k === 'cars' ? '' : 'n '}${['net_profit', 'owner_share', 'other_share', 'master_share'].includes(k) ? T.cls(v) : ''}">${esc(k === 'cars' ? T.num(v) : T.money(v))}</td>`;
    const rows = r.series.filter((x) => x.cars !== 0 || x.revenue !== 0);
    setView(seq, `${pageHead(t('nav.reports'), `<div class="head-r">${curSwitch()}${isOwner() ? `<button class="btn tint sm" data-act="export">${icon('download')} ${esc(t('export'))}</button>` : ''}</div>`)}${rangeBar()}
      <div class="seg" role="group">${['day', 'week', 'month'].map((x) => `<button data-act="group" data-v="${x}" class="${g === x ? 'on' : ''}">${esc(t('g.' + x))}</button>`).join('')}</div>
      ${expCard}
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
    setView(seq, `${pageHead(t('nav.more'))}<div class="list">${isOwner() ? item('#/clients', 'car', t('nav.clients'), t('more.clients')) + item('#/cars', 'car', t('nav.cars'), t('more.cars')) + item('#/expenses', 'minus', t('nav.expenses'), t('more.expenses')) + item('#/defects', 'alert', t('nav.defects'), t('more.defects')) + item('#/debts', 'coins', t('nav.debts'), t('more.debts')) + item('#/masters', 'users', t('nav.masters'), t('more.masters')) + `<button type="button" class="row" data-act="view-open"><span class="row-ic">${icon('user')}</span><div class="row-main"><b>${esc(t('vw.title'))}</b><div class="row-sub">${esc(t('vw.sub'))}</div></div>${icon('chevron', 'chev')}</button>` + item('#/settings', 'gear', t('nav.settings'), t('more.settings')) + item('#/audit', 'clock', t('nav.audit'), t('more.audit')) : item('#/stock', 'stock', t('nav.stock'), '') + item('#/debts', 'coins', t('nav.debts'), t('more.debts'))}${item('#/profile', 'user', t('nav.profile'), S.user.full_name) + (S.meta.studio_qr_url ? `<button type="button" class="row" data-act="studio-qr"><span class="row-ic">${icon('qr')}</span><div class="row-main"><b>${esc(t('qr.title'))}</b><div class="row-sub">${esc(t('qr.sub'))}</div></div>${icon('chevron', 'chev')}</button>` : '')}</div>`);
  }

  /* =================== USTALAR =================== */
  let users = []; let pending = [];
  const ago = (iso) => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? t('time.now') : m < 60 ? t('time.min', { n: m }) : m < 1440 ? t('time.hour', { n: Math.round(m / 60) }) : T.date(iso.slice(0, 10)); };
  const reqCards = () => (pending.length ? `<section class="card req"><h3>${esc(t('master.requests'))}</h3>${pending.map((p) => `<div class="req-row"><div class="row-main"><b>${esc(p.full_name)}</b> <small>${esc(t('master.wants_in'))}</small><div class="row-sub">${esc([p.label, ago(p.created_at)].filter(Boolean).join(' · '))}</div></div>
    <div class="req-btns"><button class="btn primary sm" data-act="dev-approve" data-id="${p.id}">${esc(t('master.approve'))}</button><button class="btn plain sm" data-act="dev-reject" data-id="${p.id}">${esc(t('master.reject'))}</button></div></div>`).join('')}</section>` : '');
  async function vMasters(seq) {
    const r = await api('GET', '/users'); users = r.users; pending = r.pending; C.setPending?.(pending.length);
    setView(seq, `${pageHead(t('nav.masters'), `<button class="btn tint sm" data-act="user-new">${icon('plus')} ${esc(t('master.add'))}</button>`)}
      ${reqCards()}
      ${users.length ? `<div class="list">${users.map((u) => `<div class="swipe"><button type="button" class="swipe-del" data-act="user-del-ask" data-id="${u.id}" tabindex="-1">${icon('trash')}<span>${esc(t('job.delete'))}</span></button><button class="row${u.active ? '' : ' off'}" data-act="user" data-id="${u.id}"><span class="avatar">${esc(T.initials(u.full_name))}</span><div class="row-main"><b>${esc(u.full_name)}</b>${u.role === 'partner' ? `<span class="badge">${esc(t('role.partner'))}</span>` : ''}${u.active ? '' : `<span class="badge gray">${esc(t('b.disabled'))}</span>`}<div class="row-sub">@${esc(u.username)}</div></div>${u.role === 'partner' ? '' : `<div class="row-r"><b>${esc(T.num(u.effective_percent, 2))}%</b><small>${esc(t(u.master_percent === null ? 'master.default' : 'master.personal'))}</small></div>`}</button></div>`).join('')}</div>` : `<div class="empty">${icon('users')}<p>${esc(t('master.none'))}</p></div>`}
      <p class="hint">${esc(t('master.hint'))}</p><p class="hint">${esc(t('master.partner_hint'))}</p>`);
  }
  const decide = (kind) => (el) => busy(el, async () => {
    try { await api('POST', `/devices/${el.dataset.id}/${kind}`, {}); T.toast(t(kind === 'approve' ? 'master.approved_ok' : 'master.rejected_ok')); C.route(); } catch (e) { fail(e); C.route(); }
  });
  actions['dev-approve'] = decide('approve'); actions['dev-reject'] = decide('reject');
  actions['dev-revoke'] = (el) => busy(el, async () => {
    try { await api('POST', `/devices/${el.dataset.id}/revoke`, {}); T.closeSheet(); T.toast(t('master.dev_revoked_ok')); C.route(); } catch (e) { fail(e); }
  });
  // Havola oynasi: nusxalash / yuborish
  const linkSheet = (name, token) => {
    const url = `${location.origin}/?join=${token}`;
    T.sheet(sheetHead(t('master.invite_title'), 'close') + `<div class="stack"><p class="hint"><b>${esc(name)}</b>. ${esc(t('master.invite_text'))}</p>
      <div class="group"><label class="frow"><span>URL</span><input id="invite-url" readonly value="${esc(url)}"></label></div>
      <button class="btn primary big" data-act="invite-copy">${esc(t('master.copy'))}</button>
      ${navigator.share ? `<button class="btn tint big" data-act="invite-share">${esc(t('master.share'))}</button>` : ''}</div>`);
  };
  actions['invite-copy'] = async () => {
    const inp = $('#invite-url'); if (!inp) return;
    try { await navigator.clipboard.writeText(inp.value); } catch { inp.focus(); inp.select(); document.execCommand?.('copy'); }
    T.toast(t('master.copied'));
  };
  actions['invite-share'] = () => { const inp = $('#invite-url'); if (inp) navigator.share({ url: inp.value }).catch(() => {}); };
  actions['user-new'] = () => T.sheet(sheetHead(t('master.add')) + `<form data-form="user-new" class="stack" autocomplete="off"><div class="group">
    ${frow(t('master.role'), `<select name="role"><option value="master">${esc(t('master.role_master'))}</option><option value="partner">${esc(t('master.role_partner'))}</option></select>`)}${frow(t('f.full_name'), `<input name="full_name" required maxlength="80" data-autofocus>`)}${frow(t('f.master_percent'), `<input name="master_percent" inputmode="decimal" placeholder="${esc(t('master.default'))}">`, t('master.pct_hint'))}</div>
    <details class="more"><summary>${esc(t('master.pwd_opt'))}</summary><div class="group">
    ${frow(t('f.username'), `<input name="username" maxlength="32" autocapitalize="none" pattern="[A-Za-z0-9._\\-]*">`)}${frow(t('f.password'), `<input name="password" type="text" minlength="8" autocomplete="new-password" autocapitalize="none">`, t('master.pwd_opt_hint'))}</div></details>
    <button class="btn primary big" type="submit">${esc(t('master.create'))}</button></form>`);
  actions['user-del-ask'] = (el) => {
    const u = users.find((x) => x.id === +el.dataset.id); T.closeSheet();
    T.sheet(sheetHead(u.full_name) + `<form data-form="user-del" class="stack"><input type="hidden" name="id" value="${u.id}"><p class="hint warn">${esc(t('master.delete_hint'))}</p>
      <button class="btn danger big" type="submit">${esc(t('master.delete_do'))}</button></form>`);
  };
  forms['user-del'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('POST', `/users/${d.id}/delete`, {}); await C.loadMeta(); T.closeSheet(); T.toast(t('master.deleted_ok')); C.route(); } catch (e) { fail(e); }
  });
  actions.user = (el) => {
    const u = users.find((x) => x.id === +el.dataset.id);
    T.sheet(sheetHead(u.full_name) + `<form data-form="user-edit" class="stack" autocomplete="off"><input type="hidden" name="id" value="${u.id}"><div class="group">
      ${frow(t('f.full_name'), `<input name="full_name" required maxlength="80" value="${esc(u.full_name)}">`)}
      ${u.role === 'partner' ? '' : frow(t('f.master_percent'), `<input name="master_percent" inputmode="decimal" value="${u.master_percent ?? ''}" placeholder="${esc(t('master.default'))}">`, t('master.pct_hint'))}
      ${frow(t('f.active'), sw('active', u.active))}</div>
      <section class="card"><h3>${esc(t('master.devices'))}</h3>${u.devices.length ? u.devices.map((d) => `<div class="req-row"><div class="row-main"><b>${esc(d.label || '—')}</b><div class="row-sub">${esc(T.date((d.decided_at || d.created_at).slice(0, 10)))}</div></div><button type="button" class="btn plain sm" data-act="dev-revoke" data-id="${d.id}">${esc(t('master.dev_revoke'))}</button></div>`).join('') : `<p class="hint">${esc(t('master.dev_none'))}</p>`}
      ${u.active ? `<button type="button" class="btn tint" data-act="user-link" data-id="${u.id}">${esc(t('master.new_link'))}</button>` : ''}</section>
      <details class="more"><summary>${esc(t('master.pwd_opt'))}</summary><div class="group">${kv(t('f.username'), '@' + esc(u.username))}${frow(t('f.new_password'), `<input name="password" type="text" minlength="8" autocomplete="new-password" autocapitalize="none" placeholder="${esc(t('master.pw_keep'))}">`)}</div><p class="hint">${esc(t('master.pw_hint'))}</p></details>
      <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };
  actions['user-link'] = (el) => busy(el, async () => {
    const u = users.find((x) => x.id === +el.dataset.id);
    try { const r = await api('POST', `/users/${u.id}/invite`, {}); T.closeSheet(); linkSheet(u.full_name, r.invite.token); } catch (e) { fail(e); }
  });
  forms['user-new'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const pct = d.master_percent.trim() === '' ? null : T.parseDec(d.master_percent);
    try {
      if (d.role === 'master' && (d.username.trim() || d.password)) { await api('POST', '/users', { full_name: d.full_name, username: d.username, password: d.password, master_percent: pct }); await filmDone(t('saved')); return; }
      const r = await api('POST', '/users/invite', { full_name: d.full_name, master_percent: pct, role: d.role });
      T.closeSheet(); linkSheet(r.user.full_name, r.invite.token); C.route();
    } catch (e) { fail(e); }
  });
  forms['user-edit'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const body = { full_name: d.full_name, active: !!f.active.checked };
    if (d.master_percent !== undefined) body.master_percent = d.master_percent.trim() === '' ? null : T.parseDec(d.master_percent);
    if (d.password) body.password = d.password;
    try { await api('PATCH', `/users/${d.id}`, body); await filmDone(t('saved')); } catch (e) { fail(e); }
  });

  /* =================== HAVOLA ORQALI KIRISH (usta telefoni) =================== */
  const POLL_KEY = 'tint_join_poll'; let joinTimer = null;
  const deviceLabel = () => {
    const u = navigator.userAgent;
    const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Macintosh/.test(u) ? 'Mac' : '';
    const br = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /CriOS|Chrome/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : /Firefox/.test(u) ? 'Firefox' : '';
    return [os, br].filter(Boolean).join(' · ');
  };
  const joinStop = () => { clearTimeout(joinTimer); joinTimer = null; S.joinRender = null; };
  const pwLink = () => `<button type="button" class="btn plain" data-act="join-password">${esc(t('join.password'))}</button>`;
  const joinFail = (key) => { joinStop(); C.store.set(POLL_KEY, ''); C.authScreen(`<p class="form-err">${esc(t(key))}</p>${pwLink()}`); S.joinRender = () => joinFail(key); };
  const joinErr = (e) => { joinStop(); C.authScreen(`<p class="form-err">${esc(C.errMsg(e))}</p><button type="button" class="btn primary big" data-act="join-retry">${esc(t('offline.retry'))}</button>${pwLink()}`); };
  actions['join-retry'] = () => { const tk = joinToken(); if (tk) joinStart(tk); else C.showLogin(); };
  function joinWait(poll) {
    S.joinRender = () => joinWait(poll);
    C.authScreen(`<h2 class="join-h">${esc(t('join.wait_title'))}</h2><div class="loading"><i></i></div><p class="hint">${esc(t('join.wait_text'))}</p><button type="button" class="btn plain" data-act="join-cancel">${esc(t('join.cancel'))}</button>`);
    const tick = async () => {
      try {
        const r = await api('POST', '/join/poll', { poll });
        if (r.status === 'approved') { joinStop(); C.store.set(POLL_KEY, ''); history.replaceState(null, '', '#/home'); return C.enter(r.user); }
        if (r.status === 'pending') { joinTimer = setTimeout(tick, 3000); return; }
        joinFail('join.' + (r.status === 'rejected' ? 'rejected' : r.status === 'revoked' ? 'revoked' : 'expired'));
      } catch (e) { if (e.status === 404) return joinFail('join.expired'); joinTimer = setTimeout(tick, 5000); }
    };
    clearTimeout(joinTimer); joinTimer = setTimeout(tick, 1500);
  }
  async function joinStart(token) {
    joinStop();
    let name;
    try { name = (await api('GET', `/join/${encodeURIComponent(token)}`)).full_name; } catch (e) { return e.status === 404 ? joinFail('join.bad') : joinErr(e); }
    const draw = () => { S.joinRender = draw; C.authScreen(`<h2 class="join-h">${esc(t('join.hello', { name }))}</h2><p class="hint">${esc(t('join.text'))}</p><p class="form-err" id="auth-err" role="alert"></p>
      <button type="button" class="btn primary big" data-act="join-request" data-token="${esc(token)}">${esc(t('join.request'))}</button>${pwLink()}`); };
    draw();
  }
  actions['join-request'] = (el) => busy(el, async () => {
    try {
      const r = await api('POST', `/join/${encodeURIComponent(el.dataset.token)}/request`, { label: deviceLabel() });
      C.store.set(POLL_KEY, r.poll); history.replaceState(null, '', location.pathname); joinWait(r.poll);
    } catch (e) { if (e.code === 'invite_invalid') joinFail('join.bad'); else $('#auth-err').textContent = C.errMsg(e); }
  });
  actions['join-password'] = () => { joinStop(); C.store.set(POLL_KEY, ''); history.replaceState(null, '', location.pathname); C.showLogin(); };
  actions['join-cancel'] = actions['join-password'];
  // Havola ikki ko'rinishda: ?join=KOD (messenjerlar # dan keyingini ba'zan kesib tashlaydi) yoki #/join/KOD
  const joinToken = () => (/[?&]join=([\w-]{10,100})/.exec(location.search) || /^#\/join\/([\w-]{10,100})/.exec(location.hash) || [])[1];
  T.joinBoot = async () => {
    const tk = joinToken(); if (tk) { await joinStart(tk); return true; }
    const poll = C.store.get(POLL_KEY); if (poll) { joinWait(poll); return true; }
    return false;
  };
  window.addEventListener('hashchange', () => { const tk = joinToken(); if (tk && !S.user) joinStart(tk); });

  /* =================== SOZLAMALAR =================== */
  let settings = null;
  // Avtomatik nusxa holati: oxirgi nusxa 36 soatdan eski bo'lsa ogohlantiramiz
  const bkStatus = (b) => {
    if (!b || !b.last_at) return `<p class="hint warn">${esc(t('bk.none'))}</p>`;
    const stale = Date.now() - new Date(b.last_at).getTime() > 36 * 3600e3;
    return `<p class="hint${stale ? ' warn' : ''}">${esc(t(stale ? 'bk.stale' : 'bk.last', { d: new Date(b.last_at).toLocaleString(T.lang === 'uz' ? 'uz-UZ' : T.lang === 'en' ? 'en-GB' : 'ru-RU', { dateStyle: 'medium', timeStyle: 'short' }), n: b.count }))}</p>`;
  };
  const rateNote = (s) => (s.usd_rate_src === 'default' ? t('cur.src_default') : t(s.usd_rate_src === 'cbu' ? 'cur.src_cbu' : 'cur.src_manual', { d: T.date(String(s.usd_rate_at).slice(0, 10)) }));
  forms.unit = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { film_unit: fd(f).film_unit }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  // QR rasmi telefonda kichraytiriladi (<= ~80 KB) va sozlamaga yoziladi
  async function qrData(file) {
    let src; try { src = await createImageBitmap(file); } catch { src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); }
    const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
    for (const [max, type, q] of [[520, 'image/png'], [420, 'image/png'], [520, 'image/jpeg', 0.85], [360, 'image/jpeg', 0.8], [280, 'image/jpeg', 0.75]]) {
      const k = Math.min(1, max / Math.max(w, h)); const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(src, 0, 0, cv.width, cv.height);
      const url = cv.toDataURL(type, q); if (url.length <= 80000) return url;
    }
    throw new Error('qr_big');
  }
  actions['payqr-pick'] = (el) => el.closest('form').elements.qr_file.click();
  document.addEventListener('change', async (e) => {
    const inp = e.target; if (inp.name !== 'qr_file' || !inp.files?.[0]) return;
    const f = inp.closest('form');
    try { f.dataset.qr = await qrData(inp.files[0]); $('#payqr-prev', f).innerHTML = `<img class="payqr-img" alt="QR" src="${f.dataset.qr}">`; } catch { T.toast(t('payqr.big'), 'err'); }
  });
  forms.payqr = (f) => busy($('button[type=submit]', f), async () => {
    const body = { pay_text: f.elements.pay_text.value.trim() }; if (f.dataset.qr) body.pay_qr = f.dataset.qr;
    try { await api('PUT', '/settings', body); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  actions['payqr-clear'] = (el) => busy(el, async () => { try { await api('PUT', '/settings', { pay_qr: '' }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  forms.thanks = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { thanks_text: f.elements.thanks_text.value.trim(), review_url: f.elements.review_url.value.trim() }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.qr = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { studio_qr_url: f.elements.studio_qr_url.value.trim() }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.weather = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { weather_city: f.elements.weather_city.value }); T.toast(t('saved')); C.loadWeather(); } catch (e) { fail(e); }
  });
  forms.ticker = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { ticker_owner: f.elements.ticker_owner.value.trim(), ticker_text: f.elements.ticker_text.value.trim(), ticker_partner: f.elements.ticker_partner.value.trim() }); await C.loadMeta(); C.refreshTicker(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.reminders = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('PUT', '/settings', { reminder_days: T.parseDec(d.reminder_days) || 0, reminder_text: d.reminder_text.trim() }); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.waste = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { film_waste_pct: T.parseDec(fd(f).film_waste_pct) }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.partner = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { partner_pct: T.parseDec(fd(f).partner_pct) }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.rate = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { usd_rate: T.parseDec(fd(f).usd_rate) }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  actions['rate-fetch'] = (el) => busy(el, async () => {
    try { const r = await api('POST', '/settings/rate/fetch'); await C.loadMeta(); T.toast(t('cur.updated', { r: T.num(r.usd_rate, 2) })); C.route(); } catch (e) { fail(e); }
  });
  async function vSettings(seq) {
    const [st, tg, cb] = await Promise.all([api('GET', '/settings'), api('GET', '/telegram'), api('GET', '/clientbot')]);
    settings = st; const s = settings;
    setView(seq, `${pageHead(t('nav.settings'))}
      <form data-form="rate" class="card stack"><h2>${esc(t('cur.title'))}</h2><p class="hint">${esc(t('cur.hint'))}</p>
        <div class="group">${frow(t('cur.rate'), `<input name="usd_rate" inputmode="decimal" value="${s.usd_rate}">`)}</div>
        <p class="hint${s.usd_rate_src === 'default' ? ' warn' : ''}">${esc(rateNote(s))}</p>
        <div class="btn-row"><button class="btn primary" type="submit">${esc(t('save'))}</button><button class="btn tint" type="button" data-act="rate-fetch">${esc(t('cur.fetch'))}</button></div></form>
      <form data-form="unit" class="card stack"><h2>${esc(t('set.unit'))}</h2><p class="hint">${esc(t('set.unit_hint'))}</p>
        <div class="group">${frow(t('f.film_unit'), `<select name="film_unit"><option value="m"${s.film_unit === 'm' ? ' selected' : ''}>${esc(t('unit.m'))}</option><option value="m2"${s.film_unit === 'm2' ? ' selected' : ''}>${esc(t('unit.m2'))}</option></select>`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="payqr" class="card stack"><h2>${esc(t('payqr.set'))}</h2><p class="hint">${esc(t('payqr.hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.pay_text'))}</span><textarea name="pay_text" rows="3" maxlength="300" placeholder="${esc(t('payqr.text_ph'))}">${esc(s.pay_text || '')}</textarea></label></div>
        <div id="payqr-prev">${S.meta.pay_has_qr ? `<p class="hint in0">${esc(t('payqr.has'))}</p>` : ''}</div>
        <input type="file" name="qr_file" accept="image/*" hidden>
        <div class="btn-row"><button class="btn tint" type="button" data-act="payqr-pick">${icon('camera')} ${esc(t('payqr.pick'))}</button>${S.meta.pay_has_qr ? `<button class="btn danger" type="button" data-act="payqr-clear">${esc(t('payqr.clear'))}</button>` : ''}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="warranty" class="card stack"><h2>${esc(t('war.set'))}</h2><p class="hint">${esc(t('war.set_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.warranty_text'))}</span><textarea name="warranty_text" rows="6" maxlength="600" placeholder="${esc(t('war.default'))}">${esc(S.meta.warranty_text || '')}</textarea></label></div>
        <div class="group"><label class="frow area"><span>${esc(t('f.studio_address'))}</span><textarea name="studio_address" rows="2" maxlength="200" placeholder="${esc(t('war.addr_ph'))}">${esc(S.meta.studio_address || '')}</textarea></label>${frow(t('f.warranty_price'), sw('warranty_price', S.meta.warranty_price))}</div>
        <div class="group">${frow(t('f.studio_phone'), `<input name="studio_phone" type="tel" maxlength="40" placeholder="+998 33 483 83 83" value="${esc(S.meta.studio_phone || '')}">`)}</div>
        <p class="hint">${esc(t('war.phone_hint'))}</p>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="thanks" class="card stack"><h2>${esc(t('set.thanks'))}</h2><p class="hint">${esc(t('set.thanks_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.thanks_text'))}</span><textarea name="thanks_text" rows="5" maxlength="600" placeholder="${esc(t('msg.default'))}">${esc(s.thanks_text || '')}</textarea></label>${frow(t('f.review_url'), `<input name="review_url" type="url" inputmode="url" maxlength="300" placeholder="https://g.page/..." value="${esc(S.meta.review_url || '')}">`)}</div>
<p class="hint">${esc(t('set.review_hint'))}</p>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="qr" class="card stack"><h2>${esc(t('set.qr'))}</h2><p class="hint">${esc(t('set.qr_hint'))}</p>
        <div class="group">${frow(t('f.studio_qr_url'), `<input name="studio_qr_url" type="url" inputmode="url" maxlength="300" placeholder="https://t.me/Rebootauto" value="${esc(S.meta.studio_qr_url || '')}">`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="weather" class="card stack"><h2>${esc(t('set.weather'))}</h2><p class="hint">${esc(t('set.weather_hint'))}</p>
        <div class="group">${frow(t('f.weather_city'), `<select name="weather_city">${(s.weather_cities || []).map((c) => `<option value="${c}"${c === s.weather_city ? ' selected' : ''}>${esc(t('city.' + c))}</option>`).join('')}</select>`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="ticker" class="card stack"><h2>${esc(t('set.ticker'))}</h2><p class="hint">${esc(t('set.ticker_owner_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.ticker_owner'))}</span><textarea name="ticker_owner" rows="6" maxlength="1500" placeholder="${esc(t('tick.owner').split('\n')[0])}">${esc(s.ticker_owner || '')}</textarea></label></div>
        <p class="hint">${esc(t('set.ticker_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.ticker_text'))}</span><textarea name="ticker_text" rows="6" maxlength="1500" placeholder="${esc(t('tick.master').split('\n')[0])}">${esc(s.ticker_text || '')}</textarea></label></div>
        <p class="hint">${esc(t('set.ticker_partner_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.ticker_partner'))}</span><textarea name="ticker_partner" rows="4" maxlength="1500" placeholder="${esc(t('tick.partner').split('\n')[0])}">${esc(s.ticker_partner || '')}</textarea></label></div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="reminders" class="card stack"><h2>${esc(t('set.reminders'))}</h2><p class="hint">${esc(t('set.reminders_hint'))}</p>
        <div class="group">${frow(t('f.reminder_days'), `<input name="reminder_days" inputmode="numeric" value="${s.reminder_days || 0}">`)}
        <label class="frow area"><span>${esc(t('f.reminder_text'))}</span><textarea name="reminder_text" rows="4" maxlength="500" placeholder="${esc(t('rem.default_text'))}">${esc(s.reminder_text || '')}</textarea></label></div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="waste" class="card stack"><h2>${esc(t('set.waste'))}</h2><p class="hint">${esc(t('set.waste_hint'))}</p>
        <div class="group">${frow(t('f.waste'), `<input name="film_waste_pct" inputmode="decimal" value="${s.film_waste_pct}">`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <form data-form="partner" class="card stack"><h2>${esc(t('set.partner'))}</h2>${s.has_partner ? `<p class="hint">${esc(t('set.partner_hint'))}</p>
        <div class="group">${frow(t('f.partner_pct'), `<input name="partner_pct" inputmode="decimal" value="${s.partner_pct}">`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button>` : `<p class="hint">${esc(t('set.partner_none'))}</p>`}</form>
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
        ${frow(t('tg.notify'), sw('notify_jobs', tg.notify_jobs))}${frow(t('tg.daily'), sw('daily_excel', tg.daily_excel))}${frow(t('tg.backup'), sw('daily_backup', tg.daily_backup))}</div>
        ${tg.last_backup ? `<p class="hint">${esc(t('tg.backup_last', { d: tg.last_backup }))}</p>` : ''}
        ${tg.pending ? `<p class="hint">${esc(t('tg.pending', { n: tg.pending }))}${tg.last_error ? ' · ' + esc(t('tg.last_error', { e: t('err.' + tg.last_error) })) : ''}</p>` : ''}
        <div class="btn-row"><button class="btn primary" type="submit">${esc(t('save'))}</button><button class="btn tint" type="button" data-act="tg-detect">${esc(t('tg.detect'))}</button></div>
        <div class="btn-row"><button class="btn tint" type="button" data-act="tg-test">${esc(t('tg.test'))}</button><button class="btn tint" type="button" data-act="tg-report">${esc(t('tg.report'))}</button>${tg.has_token ? `<button class="btn danger" type="button" data-act="tg-clear">${esc(t('tg.clear'))}</button>` : ''}</div>
        <p class="hint">${esc(t('tg.privacy'))}</p></form>
      <form data-form="clientbot" class="card stack" autocomplete="off"><div class="card-head"><h2>${esc(t('cb.title'))}</h2><span class="badge ${cb.configured ? '' : 'gray'}">${esc(t(cb.configured ? 'cb.on' : 'cb.off'))}</span></div>
        <p class="hint in0">${esc(t('cb.intro'))}</p><p class="hint steps">${esc(t('cb.steps'))}</p>
        <div class="group">${frow(t('f.cb_token'), `<input name="cb_token" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${esc(cb.has_token ? t('cb.token_saved', { h: cb.token_hint }) : t('cb.token_ph'))}">`)}</div>
        ${cb.username ? `<p class="hint">${esc(t('cb.username', { u: cb.username }))}</p>` : ''}
        ${cb.configured ? `<p class="hint">${esc(t('cb.stats', { chats: cb.chats, bookings: cb.bookings }))}</p>` : ''}
        <div class="btn-row"><button class="btn primary" type="submit">${esc(t('save'))}</button>${cb.has_token ? `<button class="btn danger" type="button" data-act="cb-clear">${esc(t('cb.clear'))}</button>` : ''}</div>
        ${cb.configured ? `<div class="btn-row"><button class="btn tint" type="button" data-act="cb-broadcast">${icon('send')} ${esc(t('cb.broadcast_btn'))}</button></div>` : ''}
        <p class="hint">${esc(t('cb.privacy'))}</p></form>
      <section class="card stack"><h2>${esc(t('bk.title'))}</h2><p class="hint in0">${esc(t('bk.intro'))}</p>${bkStatus(s.backup)}<div class="btn-row"><button class="btn tint" type="button" data-act="backup-download">${icon('download')} ${esc(t('bk.download'))}</button></div></section>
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
  const tgBody = (f) => ({ token: f.token.value, chat_id: f.chat_id.value, notify_jobs: !!f.notify_jobs.checked, daily_excel: !!f.daily_excel.checked, daily_backup: !!f.daily_backup.checked });
  forms.telegram = (f) => busy($('button[type=submit]', f), async () => { try { await api('PUT', '/telegram', tgBody(f)); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  actions['tg-detect'] = (el) => busy(el, async () => {
    const f = el.closest('form');
    try { await api('PUT', '/telegram', { token: f.token.value }); const r = await api('POST', '/telegram/detect'); T.toast(t('tg.detected', { name: r.chat_title || r.chat_id })); C.route(); } catch (e) { fail(e); }
  });
  actions['tg-test'] = (el) => busy(el, async () => { const f = el.closest('form'); try { await api('PUT', '/telegram', tgBody(f)); await api('POST', '/telegram/test'); T.toast(t('tg.test_ok')); C.route(); } catch (e) { fail(e); } });
  actions['tg-report'] = (el) => busy(el, async () => { try { await api('POST', '/telegram/report'); T.toast(t('tg.report_ok')); } catch (e) { fail(e); } });
  actions['backup-download'] = (el) => busy(el, async () => {
    try {
      const res = await fetch('/api/backup', { credentials: 'same-origin', headers: { 'X-Requested-With': 'tint' } });
      if (!res.ok) throw new C.ApiError((await res.json().catch(() => ({}))).error || 'server_error', {}, res.status);
      const blob = await res.blob(); const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `reboot-tint-${new Date().toISOString().slice(0, 10)}.db.gz`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000); T.toast(t('bk.ok'));
    } catch (e) { fail(e); }
  });
  actions['tg-clear'] = (el) => busy(el, async () => { try { await api('PUT', '/telegram', { clear: true }); T.toast(t('tg.cleared')); C.route(); } catch (e) { fail(e); } });
  // ----- Bot mijozlar uchun -----
  forms.clientbot = (f) => busy($('button[type=submit]', f), async () => {
    const tok = f.cb_token.value.trim(); if (!tok) return T.toast(t('err.invalid_field', { field: t('f.cb_token') }), 'err');
    try { await api('PUT', '/clientbot', { token: tok }); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
  actions['cb-clear'] = (el) => busy(el, async () => { try { await api('PUT', '/clientbot', { clear: true }); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });
  actions['cb-broadcast'] = () => {
    T.sheet(`${sheetHead(t('cb.broadcast_title'))}
      <form data-form="cb-broadcast" class="stack"><p class="hint in0">${esc(t('cb.broadcast_hint'))}</p>
        <div class="group"><label class="frow area"><span>${esc(t('f.text'))}</span><textarea name="text" rows="5" maxlength="2000" required data-autofocus placeholder="${esc(t('cb.broadcast_ph'))}"></textarea></label></div>
        <button class="btn primary big" type="submit">${esc(t('cb.broadcast_send'))}</button></form>`);
  };
  forms['cb-broadcast'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { const r = await api('POST', '/clientbot/broadcast', { text: d.text }); T.closeSheet(); T.toast(t('cb.broadcast_ok', { sent: r.sent, total: r.total })); } catch (e) { fail(e); }
  });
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
      <form data-form="instagram" class="card stack"><h2>${esc(t('p.instagram'))}</h2><p class="hint">${esc(t('p.ig_hint'))}</p>
        <div class="group">${frow(t('f.instagram'), `<input name="instagram" maxlength="60" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@nik" value="${esc(u.instagram ? '@' + u.instagram : '')}">`)}</div>
        <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
      <section class="card"><h2>${esc(t('p.app'))}</h2><p class="hint">${esc(ios ? t('p.install_ios') : t('p.install'))}</p>${canInstall ? `<button class="btn tint" data-act="install">${esc(t('p.install_btn'))}</button>` : ''}</section>
      <form data-form="password" class="card stack"><h2>${esc(t('p.password'))}</h2><div class="group">${frow(t('f.current'), `<input type="password" name="current" autocomplete="current-password" required>`)}${frow(t('f.new_password'), `<input type="password" name="next" autocomplete="new-password" required minlength="8">`)}</div><p class="hint">${esc(t('setup.pw_hint'))}</p><button class="btn primary" type="submit">${esc(t('p.password_do'))}</button></form>
      <button class="btn danger big" data-act="logout">${icon('logout')} ${esc(t('logout'))}</button>`);
  }
  forms.instagram = (f) => busy($('button[type=submit]', f), async () => {
    try { const r = await api('PATCH', '/me', { instagram: f.elements.instagram.value }); S.user.instagram = r.user.instagram; T.toast(t('p.ig_saved')); C.route(); } catch (e) { fail(e); }
  });
  forms.password = (f) => busy($('button[type=submit]', f), async () => { try { await api('POST', '/me/password', { current: f.current.value, next: f.next.value }); f.reset(); T.toast(t('p.password_ok')); } catch (e) { fail(e); } });

  /* =================== USTALARGA TO'LOVLAR =================== */
  // Faqat ustaning o'ziga: o'z balansi (egasi uchun bu sahifa olib tashlandi, so'ralgan)
  async function vPayouts(seq) {
    const r = await api('GET', '/payouts');
    const sums = (x) => `<div class="group kvs">${kv(t('po.earned'), esc(T.money(x.earned)))}${kv(t('po.paid'), esc(T.money(x.paid)))}${x.deducted ? kv(t('po.deducted'), esc(T.money(-x.deducted)), 'neg') : ''}${kv(t('po.balance'), esc(T.money(x.balance)), 'strong ' + (x.balance < 0 ? 'neg' : ''))}</div>`;
    const hist = (items) => (items.length ? `<div class="list">${items.map((p) => `<div class="row"><div class="row-main"><b>${esc(T.money(p.amount))}</b><div class="row-sub">${esc(T.date(p.paid_on))}${p.note ? ` · ${esc(p.note)}` : ''}</div></div></div>`).join('')}</div>` : `<div class="empty small">${esc(t('po.empty'))}</div>`);
    setView(seq, `${pageHead(t('po.mine'))}<p class="hint">${esc(t('po.master_hint'))}</p>${sums(r)}<h3 class="date-head">${esc(t('po.history'))}</h3>${hist(r.items)}`);
  }

  /* ----- Nimani buyurtma qilish: tugayotgan plyonkalar ro'yxati (nusxalash / yuborish) ----- */
  actions['order-list'] = () => {
    const low = films.filter((f) => f.active && (f.low || f.empty));
    const txt = low.length ? `${t('ord.head')}\n${low.map((f) => `• ${t('ord.line', { name: f.name, m: T.meters(f.stock_m) })}`).join('\n')}` : '';
    T.sheet(`${sheetHead(t('ord.title'))}<div class="stack"><p class="hint in0">${esc(t('ord.hint'))}</p>${low.length
      ? `<div class="group"><textarea id="ord-text" rows="${low.length + 3}" readonly>${esc(txt)}</textarea></div><div class="btn-row"><button class="btn primary" data-act="order-copy">${esc(t('ord.copy'))}</button>${navigator.share ? `<button class="btn tint" data-act="order-share">${esc(t('ord.share'))}</button>` : ''}</div>`
      : `<div class="empty small">${esc(t('ord.none'))}</div>`}</div>`);
  };
  actions['order-copy'] = async () => { const v = $('#ord-text')?.value || ''; try { await navigator.clipboard.writeText(v); T.toast(t('ord.copied')); } catch { $('#ord-text')?.select(); } };
  actions['order-share'] = () => { navigator.share({ text: $('#ord-text')?.value || '' }).catch(() => {}); };

  /* ---- Ko'rish rejimi: egasi usta/sherik ko'zi bilan ko'radi (faqat o'qish) ---- */
  const viewSwitch = (id) => { try { if (id) sessionStorage.setItem('viewAs', String(id)); else sessionStorage.removeItem('viewAs'); } catch { /* bo'sh */ } location.hash = '#/home'; location.reload(); };
  T.viewAsActions = {
    'view-open': async () => {
      let r; try { r = await api('GET', '/view-as/targets'); } catch (e) { return fail(e); }
      T.sheet(`${sheetHead(t('vw.title'))}<div class="stack"><p class="hint">${esc(t('vw.hint'))}</p><div class="list">${r.targets.map((u) => `<button type="button" class="row" data-act="view-pick" data-id="${u.id}"><span class="row-ic">${icon('user')}</span><div class="row-main"><b>${esc(u.name)}</b><div class="row-sub">${esc(t('role.' + u.role))}${u.active ? '' : ' · ' + esc(t('vw.off'))}</div></div></button>`).join('') || `<p class="hint">${esc(t('vw.none'))}</p>`}</div>${S.viewAs ? `<button type="button" class="btn tint big" data-act="view-exit">${esc(t('vw.mine'))}</button>` : ''}</div>`);
    },
    'view-pick': (el) => busy(el, async () => { try { await api('POST', '/view-as', { user_id: Number(el.dataset.id) }); viewSwitch(el.dataset.id); } catch (e) { fail(e); } }),
    'view-exit': () => viewSwitch(''),
  };
  Object.assign(T.actions, T.viewAsActions);
  Object.assign(C.ROUTES, { payouts: vPayouts, stock: vStock, reports: vReports, more: vMore, masters: vMasters, settings: vSettings, audit: vAudit, profile: vProfile });

  /* =================== UMUMIY HODISALAR =================== */
  Object.assign(actions, {
    'sheet-close': () => T.closeSheet(),
    'wx-info': () => C.wxInfo(),
    'ig-open': () => C.igOpen(),
    reload: () => location.reload(),
    'reload-view': () => C.route(),
    'chart-pick': (el) => T.chartPick(el),
    range: (el) => { S.range = C.presetRange(el.dataset.v); C.route(); },
    lang: (el) => { S.langTouched = true; C.setLang(el.dataset.v); if (S.user) { C.renderShell(); C.route(); } else if (S.joinRender) S.joinRender(); else if (!$('[data-form=setup]')) C.showLogin(); else C.showSetup(); },
    theme: (el) => { S.theme = el.dataset.v; C.store.set('theme', S.theme); C.applyTheme(); C.route(); },
    install: async () => { const e = S.installEvt; if (!e) return; e.prompt(); await e.userChoice; S.installEvt = null; C.route(); },
    logout: async () => { try { await api('POST', '/logout'); } catch { /* chiqish baribir */ } T.draft?.clearAll(); S.user = null; S.meta = null; location.hash = ''; C.showLogin(); },
    // Lentada sherik qarzi ko'rsatilsa — bosib: to'liq/qisman qancha olinganini yozish yoki qo'lda qarz qo'shish (masalan, eski qarz)
    'partner-debt': () => {
      if (S.user.role !== 'owner' || !S.meta?.partner_name) return;
      const debt = Number(S.meta.partner_debt || 0);
      T.sheet(`${sheetHead(t('po.partner_title', { name: S.meta.partner_name }))}
        <div class="group kvs">${kv(t('po.pp_debt'), esc(T.money(debt)), 'strong ' + (debt > 0 ? 'neg' : ''))}</div>
        <div class="stack">${debt > 0 ? `<button class="btn primary big" data-act="pp-receive">${icon('check')} ${esc(t('po.accept'))}</button>` : ''}
        <button class="btn tint big" data-act="pd-add">${icon('plus')} ${esc(t('pd.add'))}</button></div>`);
    },
    'pp-receive': () => {
      const debt = Number(S.meta.partner_debt || 0);
      const s = T.sheet(`${sheetHead(t('po.accept'))}<form data-form="partner-receive" class="stack" autocomplete="off">
        <p class="hint in0">${esc(t('po.pp_debt'))}: ${esc(T.money(debt))}</p>
        <div class="group">${frow(t('po.pp_add'), T.curField('amount', { required: true, som: debt }))}
        ${frow(t('po.note'), `<input name="note" maxlength="200">`)}</div>
        <button class="btn primary big" type="submit">${esc(t('po.accept'))}</button></form>`);
      $$('.cur-wrap', s).forEach(T.curFieldEq);
    },
    'pd-add': () => {
      const s = T.sheet(`${sheetHead(t('pd.add'))}<form data-form="partner-debt-add" class="stack" autocomplete="off">
        <p class="hint in0">${esc(t('pd.add_hint'))}</p>
        <div class="group">${frow(t('f.amount'), T.curField('amount', { required: true }))}
        ${frow(t('po.note'), `<input name="note" maxlength="200">`)}</div>
        <button class="btn primary big" type="submit">${esc(t('pd.add'))}</button></form>`);
      $$('.cur-wrap', s).forEach(T.curFieldEq);
    },
  });

  forms['partner-receive'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const a = T.readMoney(d, 'amount').som;
    if (!(a > 0)) return T.toast(t('err.invalid_field', { field: t('f.amount') }), 'err');
    try {
      const r = await api('POST', '/partner-payouts/receive', { amount: a, note: d.note || '' });
      S.meta.partner_debt = r.debt; T.closeSheet(); T.closeSheet(); T.toast(t('po.pp_saved')); C.refreshTicker(); C.route();
    } catch (e) { fail(e); }
  });
  forms['partner-debt-add'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const a = T.readMoney(d, 'amount').som;
    if (!(a > 0)) return T.toast(t('err.invalid_field', { field: t('f.amount') }), 'err');
    try {
      const r = await api('POST', '/partner-debt/add', { amount: a, note: d.note || '' });
      S.meta.partner_debt = r.debt; T.closeSheet(); T.closeSheet(); T.toast(t('pd.saved')); C.refreshTicker(); C.route();
    } catch (e) { fail(e); }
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
