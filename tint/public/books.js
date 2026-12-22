'use strict';
// Hisob-kitob qo'shimchalari: studiya xarajatlari (1-qism). Keyingi qismlar: brak, qarzlar.
// Xarajatlarni faqat egasi kiritadi; sherik ro'yxatni hisobotda ko'radi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, rangeBar, qs, pageHead, kv, fd, frow, busy, sw, isOwner } = C;
  const { actions, forms } = T;
  const sheetHead = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>`;
  const PAY = ['cash', 'card', 'transfer'];
  const CATS = ['rent', 'utilities', 'ads', 'supplies', 'salary', 'tools', 'other'];

  /* ================= Xarajatlar ================= */
  let exData = { items: [], templates: [] };
  async function vExpenses(seq) {
    const r = await api('GET', `/expenses?${qs()}`); exData = r;
    const own = S.user.role === 'owner';
    const cats = r.by_cat.length ? `<div class="group kvs">${r.by_cat.map((c) => kv(esc(t('ex.cat.' + c.category)), esc(T.money(c.amount)))).join('')}</div>` : '';
    const tmpl = r.templates.length ? `<h3 class="date-head">${esc(t('ex.templates'))}</h3><div class="list">${r.templates.map((x) => `<div class="row"><div class="row-main"><b>${esc(T.money(x.amount))}</b><div class="row-sub">${esc(t('ex.cat.' + x.category))} · ${esc(t('ex.day', { n: x.day }))}${x.note ? ' · ' + esc(x.note) : ''}</div></div>${own ? `<button class="btn plain sm" data-act="ex-stop" data-id="${x.id}">${esc(t('ex.stop'))}</button>` : ''}</div>`).join('')}</div>` : '';
    const list = r.items.length ? `<div class="list">${r.items.map((x) => `<${own ? 'button' : 'div'} class="row"${own ? ` data-act="ex-del" data-id="${x.id}"` : ''}><div class="row-main"><b>${esc(T.money(x.amount))}</b><div class="row-sub">${esc(T.date(x.spent_on))} · ${esc(t('ex.cat.' + x.category))} · ${esc(t('pay.' + x.pay_method))}${x.recurring ? ' · ' + esc(t('ex.recurring')) : ''}${x.note ? ' · ' + esc(x.note) : ''}</div></div></${own ? 'button' : 'div'}>`).join('')}</div>`
      : `<div class="empty">${icon('coins')}<p>${esc(t('ex.none'))}</p></div>`;
    setView(seq, `${pageHead(t('ex.title'), own ? `<button class="btn tint sm" data-act="ex-add">${icon('plus')} ${esc(t('ex.add'))}</button>` : '')}${rangeBar()}
      <p class="hint">${esc(t('ex.hint'))}</p>
      <section class="card"><div class="group kvs">${kv(t('ex.total'), esc(T.money(r.total)), 'strong')}</div>${cats}</section>
      <h3 class="date-head">${esc(t('ex.list'))}</h3>${list}${tmpl}`);
  }
  actions['ex-add'] = () => {
    const s = T.sheet(`${sheetHead(t('ex.add'))}<form data-form="expense" class="stack" autocomplete="off">
      <div class="group">${frow(t('f.amount'), T.curField('amount', { required: true }))}
      ${frow(t('f.category'), `<select name="category">${CATS.map((c) => `<option value="${c}">${esc(t('ex.cat.' + c))}</option>`).join('')}</select>`)}
      ${frow(t('f.spent_on'), `<input type="date" name="spent_on" value="${S.meta.today}" max="${S.meta.today}">`)}
      ${frow(t('f.pay_method'), `<select name="pay_method">${PAY.map((k) => `<option value="${k}">${esc(t('pay.' + k))}</option>`).join('')}</select>`)}
      ${frow(t('po.note'), '<input name="note" maxlength="200">')}
      <label class="frow"><span>${esc(t('ex.repeat'))}</span>${sw('repeat', false)}</label></div>
      <p class="hint in0">${esc(t('ex.repeat_hint'))}</p>
      <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
    $$('.cur-wrap', s).forEach(T.curFieldEq);
  };
  forms.expense = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const a = T.readMoney(d, 'amount').som;
    if (!(a > 0)) return T.toast(t('err.invalid_field', { field: t('f.amount') }), 'err');
    try {
      await api('POST', '/expenses', { amount: a, category: d.category, spent_on: d.spent_on, pay_method: d.pay_method, note: d.note || '', repeat: d.repeat === 'on' });
      T.closeSheet(); T.toast(t('ex.saved')); C.route();
    } catch (e) { fail(e); }
  });
  actions['ex-del'] = (el) => {
    const x = exData.items.find((i) => i.id === +el.dataset.id); if (!x) return;
    T.sheet(`${sheetHead(t('ex.delete'))}<div class="stack"><p>${esc(t('ex.del_q', { a: T.money(x.amount), c: t('ex.cat.' + x.category) }))}</p><button class="btn danger big" data-act="ex-del-do" data-id="${x.id}">${esc(t('ex.delete'))}</button></div>`);
  };
  actions['ex-del-do'] = (el) => busy(el, async () => { try { await api('POST', `/expenses/${el.dataset.id}/delete`); T.closeSheet(); C.route(); } catch (e) { fail(e); } });
  actions['ex-stop'] = (el) => {
    const x = exData.templates.find((i) => i.id === +el.dataset.id); if (!x) return;
    T.sheet(`${sheetHead(t('ex.stop'))}<div class="stack"><p>${esc(t('ex.stop_q', { a: T.money(x.amount), c: t('ex.cat.' + x.category) }))}</p><button class="btn danger big" data-act="ex-stop-do" data-id="${x.id}">${esc(t('ex.stop'))}</button></div>`);
  };
  actions['ex-stop-do'] = (el) => busy(el, async () => { try { await api('POST', `/expense-templates/${el.dataset.id}/stop`); T.closeSheet(); C.route(); } catch (e) { fail(e); } });

  /* ================= Brak (usta yozadi, egasi qaror qiladi) ================= */
  let defData = { items: [] };
  const STATUS_CLS = { new: 'warn', deduct: 'neg', studio: '', cancelled: '' };
  const sizeText = (d) => (d.w_cm ? `${T.num(d.w_cm, 1)}×${T.num(d.h_cm, 1)} ${t('u.cm')}` : '');
  const defSub = (d, own) => [T.date(d.occurred_on), own ? d.master_name : '', d.film_name, sizeText(d), `${T.num(d.film_m, 2)} ${t('u.m')}`, d.car, d.reason].filter(Boolean).join(' · ');
  const defState = (d) => (d.status === 'deduct' ? t('def.st_deduct', { a: T.money(d.deduct) }) : t('def.st_' + d.status));
  async function vDefects(seq) {
    const r = await api('GET', '/defects'); defData = r;
    const own = S.user.role === 'owner';
    const row = (d) => `<button type="button" class="row" data-act="def-open" data-id="${d.id}"><div class="row-main"><b>${esc(own ? d.master_name : d.film_name)}${own && d.cost !== undefined ? ` · ${esc(T.money(d.cost))}` : ''}</b><div class="row-sub">${esc(defSub(d, false))}</div></div><span class="pill ${STATUS_CLS[d.status] || ''}">${esc(defState(d))}</span></button>`;
    const fresh = r.items.filter((d) => d.status === 'new'); const rest = r.items.filter((d) => d.status !== 'new');
    setView(seq, `${pageHead(t('def.title'), `<button class="btn tint sm" data-act="def-add">${icon('plus')} ${esc(t('def.add'))}</button>`)}
      <p class="hint">${esc(own ? t('def.hint_owner') : t('def.hint_master'))}</p>
      ${fresh.length ? `<h3 class="date-head">${esc(t('def.new'))}</h3><div class="list">${fresh.map(row).join('')}</div>` : ''}
      ${rest.length ? `<h3 class="date-head">${esc(t('def.history'))}</h3><div class="list">${rest.map(row).join('')}</div>` : ''}
      ${r.items.length ? '' : `<div class="empty">${icon('alert')}<p>${esc(t('def.none'))}</p></div>`}`);
  }
  // Plyonka sarfi: yuza + zahira % ni plyonka eniga bo'lib (ish formasidagi hisob bilan bir xil)
  const filmUse = (sz, film) => (sz && film?.width_mm > 0 ? Math.max(0.01, Math.round(((sz[0] * sz[1] / 10000) * (1 + (T.waste > 0 ? T.waste : 0) / 100) / (film.width_mm / 1000)) * 100) / 100) : 0);
  actions['def-add'] = async () => {
    const owner = S.user.role === 'owner'; let masters = [];
    if (owner) { try { masters = (await api('GET', '/users')).users.filter((u) => u.role === 'master' && u.active); } catch (e) { return fail(e); } }
    const films = (S.meta.films || []).filter((f) => f.active !== false);
    if (!films.length) return T.toast(t('def.no_films'), 'err');
    const s = T.sheet(`${sheetHead(t('def.add'))}<form data-form="defect" class="stack" autocomplete="off"><p class="hint in0">${esc(t('def.form_hint'))}</p>
      <div class="group">${owner ? frow(t('f.master_id'), `<select name="master_id">${masters.map((u) => `<option value="${u.id}">${esc(u.full_name)}</option>`).join('')}</select>`) : ''}
      ${frow(t('f.film_id'), `<select name="film_id">${films.map((f) => `<option value="${f.id}">${esc(f.name)} · ${esc(T.num(f.stock_m, 1))} ${esc(t('u.m'))}</option>`).join('')}</select>`)}
      ${frow(t('def.size'), '<input name="size" inputmode="text" autocapitalize="off" spellcheck="false" placeholder="60×45">')}
      ${frow(t('def.film_m'), '<input name="film_m" inputmode="decimal" placeholder="0,5" required>')}
      ${frow(t('f.car'), '<input name="car" maxlength="80" autocapitalize="words">')}
      ${frow(t('f.reason'), '<input name="reason" maxlength="200">')}</div>
      <p class="hint in0" id="def-info"></p>
      <button class="btn primary big" type="submit">${esc(t('def.save'))}</button></form>`);
    const f = $('form[data-form=defect]', s); const info = $('#def-info', f);
    const recalc = () => {
      const film = films.find((x) => x.id === Number(f.elements.film_id.value)); const sz = T.parseSize(f.elements.size.value);
      const mv = filmUse(sz, film);
      info.textContent = f.elements.size.value.trim() && !sz ? t('win.size_bad') : '';
      if (mv > 0 && f.elements.film_m.dataset.manual !== '1') { f.elements.film_m.value = String(mv).replace('.', ','); info.textContent = t('def.auto', { m: T.num(mv, 2) }); }
    };
    f.addEventListener('input', (e) => { if (e.target.name === 'film_m') e.target.dataset.manual = e.target.value.trim() ? '1' : ''; else if (e.target.name === 'size') recalc(); });
    f.addEventListener('change', (e) => { if (e.target.name === 'film_id') recalc(); });
  };
  forms.defect = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const sz = d.size.trim() ? T.parseSize(d.size) : null;
    if (d.size.trim() && !sz) return T.toast(t('win.size_bad'), 'err');
    const mv = Number(String(d.film_m).replace(',', '.'));
    if (!(mv > 0)) return T.toast(t('err.invalid_field', { field: t('f.film_m') }), 'err');
    try {
      await api('POST', '/defects', { master_id: d.master_id || undefined, film_id: Number(d.film_id), film_m: mv, w_cm: sz ? sz[0] : undefined, h_cm: sz ? sz[1] : undefined, car: d.car || '', reason: d.reason || '' });
      T.closeSheet(); T.toast(t('def.saved')); await C.loadMeta(); C.route();
    } catch (e) { fail(e); }
  });
  actions['def-open'] = (el) => {
    const d = defData.items.find((x) => x.id === +el.dataset.id); if (!d) return;
    const own = S.user.role === 'owner';
    const head = `<div class="group kvs">${kv(t('f.master_id'), esc(d.master_name))}${kv(t('f.film_id'), esc(d.film_name))}${d.w_cm ? kv(t('def.size'), esc(sizeText(d))) : ''}${kv(t('def.film_m'), esc(`${T.num(d.film_m, 2)} ${t('u.m')}`))}${d.car ? kv(t('f.car'), esc(d.car)) : ''}${d.reason ? kv(t('f.reason'), esc(d.reason)) : ''}${own ? kv(t('def.loss'), esc(T.money(d.cost)), 'strong') : ''}${kv(t('def.status'), esc(defState(d)))}</div>`;
    if (!own || d.status === 'cancelled') return void T.sheet(`${sheetHead(t('def.title'))}<div class="stack">${head}</div>`);
    const s = T.sheet(`${sheetHead(t('def.title'))}<div class="stack">${head}
      <form data-form="defect-decide" class="stack" autocomplete="off"><input type="hidden" name="id" value="${d.id}">
        <div class="group">${frow(t('def.deduct_amount'), T.curField('amount', { som: d.status === 'deduct' ? d.deduct : d.cost, required: true }))}</div>
        <button class="btn primary big" type="submit">${esc(t('def.deduct'))}</button></form>
      <button class="btn tint big" data-act="def-studio" data-id="${d.id}">${esc(t('def.studio'))}</button>
      <button class="btn danger" data-act="def-cancel" data-id="${d.id}">${esc(t('def.cancel'))}</button></div>`);
    $$('.cur-wrap', s).forEach(T.curFieldEq);
  };
  const decide = async (id, body) => { try { const r = await api('POST', `/defects/${id}/decide`, body); T.closeSheet(); T.toast(t('def.decided', { b: T.money(r.balance) })); C.route(); } catch (e) { fail(e); } };
  forms['defect-decide'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const a = T.readMoney(d, 'amount').som;
    if (!(a > 0)) return T.toast(t('err.invalid_field', { field: t('f.amount') }), 'err');
    await decide(d.id, { decision: 'deduct', amount: a });
  });
  actions['def-studio'] = (el) => busy(el, () => decide(el.dataset.id, { decision: 'studio' }));
  actions['def-cancel'] = (el) => {
    T.closeSheet(); T.sheet(`${sheetHead(t('def.cancel'))}<div class="stack"><p>${esc(t('def.cancel_q'))}</p><button class="btn danger big" data-act="def-cancel-do" data-id="${el.dataset.id}">${esc(t('def.cancel'))}</button></div>`);
  };
  actions['def-cancel-do'] = (el) => busy(el, async () => { try { await api('POST', `/defects/${el.dataset.id}/cancel`); T.closeSheet(); await C.loadMeta(); C.route(); } catch (e) { fail(e); } });

  /* ================= Qarzlar (mijoz to'liq to'lamagan) ================= */
  let debtData = { items: [] };
  const debtWho = (d) => [d.client_name, d.client_phone, [d.car, d.plate].filter(Boolean).join(' ')].filter(Boolean)[0] || t('debt.no_name');
  async function vDebts(seq) {
    const r = await api('GET', '/debts'); debtData = r;
    const canPay = S.user.role !== 'partner';
    const open = r.items.filter((d) => d.left > 0); const closed = r.items.filter((d) => d.left <= 0);
    const row = (d) => `<button type="button" class="row" data-act="debt-open" data-id="${d.id}"><div class="row-main"><b>${esc(debtWho(d))}</b><div class="row-sub">${esc([T.date(d.work_date), d.tint_name, [d.car, d.plate].filter(Boolean).join(' '), isStaffRole() ? d.master_name : ''].filter(Boolean).join(' · '))}</div></div><div class="row-r"><b class="${d.left > 0 ? 'neg' : ''}">${esc(T.money(d.left))}</b></div></button>`;
    setView(seq, `${pageHead(t('debt.title'))}
      <section class="card"><div class="group kvs">${kv(t('debt.total'), esc(T.money(r.total_left)), r.total_left ? 'strong neg' : 'strong')}${kv(t('debt.open_n'), esc(T.num(r.open)))}</div></section>
      <p class="hint">${esc(canPay ? t('debt.hint') : t('debt.hint_ro'))}</p>
      ${open.length ? `<div class="list">${open.map(row).join('')}</div>` : `<div class="empty">${icon('check')}<p>${esc(t('debt.none'))}</p></div>`}
      ${closed.length ? `<h3 class="date-head">${esc(t('debt.closed'))}</h3><div class="list">${closed.slice(0, 30).map(row).join('')}</div>` : ''}`);
  }
  const isStaffRole = () => S.user.role !== 'master';
  actions['debt-open'] = (el) => {
    const d = debtData.items.find((x) => x.id === +el.dataset.id); if (!d) return;
    const canPay = S.user.role !== 'partner' && d.left > 0;
    const hist = (d.payments || []).map((p) => kv(`${T.date(p.paid_on)} · ${p.kind === 'writeoff' ? t('debt.writeoff_k') : t('pay.' + p.pay_method)}`, esc(T.money(p.amount)))).join('');
    const head = `<div class="group kvs">${d.client_name ? kv(t('f.client_name'), esc(d.client_name)) : ''}${d.client_phone ? kv(t('f.client_phone'), `<a href="tel:${esc(d.client_phone)}">${esc(d.client_phone)}</a>`) : ''}${kv(t('f.car'), esc([d.car, d.plate].filter(Boolean).join(' ') || '—'))}${kv(t('f.work_date'), esc(T.date(d.work_date)))}${kv(t('debt.job_sum'), esc(T.money(d.revenue)))}${kv(t('debt.owed'), esc(T.money(d.amount)))}${hist}${kv(t('debt.left'), esc(T.money(d.left)), 'strong ' + (d.left > 0 ? 'neg' : ''))}</div>`;
    T.sheet(`${sheetHead(t('debt.title'))}<div class="stack">${head}${canPay ? `<form data-form="debt-pay" class="stack" autocomplete="off"><input type="hidden" name="id" value="${d.id}">
      <div class="group">${frow(t('debt.take'), T.curField('amount', { som: d.left, required: true }))}
      ${frow(t('f.pay_method'), `<select name="pay_method">${['cash', 'card', 'transfer'].map((k) => `<option value="${k}">${esc(t('pay.' + k))}</option>`).join('')}</select>`)}</div>
      <button class="btn primary big" type="submit">${esc(t('debt.accept'))}</button></form>` : ''}
      ${canPay && isOwner() ? `<button class="btn danger" data-act="debt-writeoff" data-id="${d.id}">${esc(t('debt.writeoff'))}</button>` : ''}</div>`);
  };
  forms['debt-pay'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const a = T.readMoney(d, 'amount').som;
    if (!(a > 0)) return T.toast(t('err.invalid_field', { field: t('f.amount') }), 'err');
    try { await api('POST', `/debts/${d.id}/pay`, { amount: a, pay_method: d.pay_method }); T.closeSheet(); T.toast(t('debt.accepted')); C.route(); } catch (e) { fail(e); }
  });
  actions['debt-writeoff'] = (el) => {
    T.closeSheet(); T.sheet(`${sheetHead(t('debt.writeoff'))}<div class="stack"><p>${esc(t('debt.writeoff_q'))}</p><button class="btn danger big" data-act="debt-writeoff-do" data-id="${el.dataset.id}">${esc(t('debt.writeoff'))}</button></div>`);
  };
  actions['debt-writeoff-do'] = (el) => busy(el, async () => { try { await api('POST', `/debts/${el.dataset.id}/writeoff`); T.closeSheet(); C.route(); } catch (e) { fail(e); } });

  Object.assign(C.ROUTES, { expenses: vExpenses, defects: vDefects, debts: vDebts });
})(window.TINT);
