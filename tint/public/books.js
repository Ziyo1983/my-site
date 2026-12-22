'use strict';
// Hisob-kitob qo'shimchalari: studiya xarajatlari (1-qism). Keyingi qismlar: brak, qarzlar.
// Xarajatlarni faqat egasi kiritadi; sherik ro'yxatni hisobotda ko'radi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, rangeBar, qs, pageHead, kv, fd, frow, busy, sw } = C;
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

  Object.assign(C.ROUTES, { expenses: vExpenses });
})(window.TINT);
