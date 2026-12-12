'use strict';
// Ekranlar (3-qism): mijoz yozuvlari + telefonga bildirishnoma (Web Push).
// Egasi/sherik yozuv qo'shadi → tayinlangan usta ilova ichida (qizil belgi) va telefonga push orqali xabar oladi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, pageHead, frow, busy, isStaff, opts } = C;
  const { actions, forms } = T;
  const sheetHead = (title, k) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t(k || 'cancel'))}</button></div>`;

  let list = { upcoming: [], past: [] };
  const findAp = (id) => list.upcoming.concat(list.past).find((x) => x.id === Number(id));
  const dayLabel = (d) => (d === S.meta.today ? t('ap.today') : d === T.addDays(S.meta.today, 1) ? t('ap.tomorrow') : T.dateFull(d));
  const priceText = (a) => (a.price_usd !== null ? `$${T.num(a.price_usd, a.price_usd % 1 ? 2 : 0)}` : a.price ? T.moneyUzs(a.price) : '');

  /* ================= Bildirishnoma (Web Push) ================= */
  const pushOk = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const b64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
  const swReg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(rej, 4000))]);
  async function pushState() {
    if (!pushOk()) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    try { const sub = await (await swReg()).pushManager.getSubscription(); return sub && Notification.permission === 'granted' ? 'on' : 'off'; } catch { return 'unsupported'; }
  }
  async function pushOn() {
    const perm = await Notification.requestPermission(); // bir martalik ruxsat — faqat bosish ichida
    if (perm !== 'granted') throw new Error('denied');
    const reg = await swReg(); let sub = await reg.pushManager.getSubscription();
    if (!sub) { const { key } = await api('GET', '/push/key'); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }); }
    await api('POST', '/push/subscribe', sub.toJSON());
  }
  async function pushOff() {
    const sub = await (await swReg()).pushManager.getSubscription();
    if (sub) { const ep = sub.endpoint; await sub.unsubscribe().catch(() => {}); await api('POST', '/push/unsubscribe', { endpoint: ep }).catch(() => {}); }
  }
  // Kirgandan so'ng obunani yangi sessiyaga qayta bog'laymiz (server obunani sessiyaga bog'lab saqlaydi)
  T.onEnter = async () => {
    if (!pushOk() || Notification.permission !== 'granted') return;
    try { const sub = await (await swReg()).pushManager.getSubscription(); if (sub) await api('POST', '/push/subscribe', sub.toJSON()); } catch { /* keyingi safar */ }
  };
  const pushCard = (st) => {
    const body = st === 'on' ? `<p class="hint">${esc(t('ap.push_on'))}</p><button class="btn tint" data-act="push-off">${esc(t('ap.push_disable'))}</button>`
      : st === 'denied' ? `<p class="hint">${esc(t('ap.push_denied'))}</p>`
        : st === 'unsupported' ? `<p class="hint">${esc(t('ap.push_unsupported'))}</p>`
          : `<p class="hint">${esc(t('ap.push_text'))}</p><button class="btn primary" data-act="push-on">${esc(t('ap.push_enable'))}</button>`;
    return `<section class="card" id="push-card"><h2>${esc(t('ap.push_title'))}</h2>${body}</section>`;
  };
  const refreshPush = async () => { const c = $('#push-card'); if (c) c.outerHTML = pushCard(await pushState()); };
  actions['push-on'] = (el) => busy(el, async () => { try { await pushOn(); T.toast(t('ap.push_ok')); } catch (e) { T.toast(t(e && e.message === 'denied' ? 'ap.push_denied' : 'ap.push_fail'), 'err'); } await refreshPush(); });
  actions['push-off'] = (el) => busy(el, async () => { try { await pushOff(); T.toast(t('ap.push_off_ok')); } catch { /* holat quyida yangilanadi */ } await refreshPush(); });

  /* ================= Yozuvlar ro'yxati ================= */
  const statusBadge = (a, upcoming) => (a.status === 'done' ? `<span class="badge green">${esc(t('ap.s_done'))}</span>`
    : a.status === 'cancelled' ? `<span class="badge gray">${esc(t('ap.s_cancelled'))}</span>`
      : upcoming ? '' : `<span class="badge orange">${esc(t('ap.s_missed'))}</span>`);
  const row = (a, upcoming) => `<button class="row${upcoming ? '' : ' off'}" data-act="ap-open" data-id="${a.id}">
    <div class="row-ic time">${esc(a.starts_at.slice(11))}</div>
    <div class="row-main"><b>${esc(a.car)}</b>${a.plate ? `<span class="badge gray">${esc(a.plate)}</span>` : ''}${a.seen || S.user.role !== 'master' || !upcoming ? '' : `<span class="badge red">${esc(t('ap.new'))}</span>`}${statusBadge(a, upcoming)}${a.arrived && a.status === 'new' ? `<span class="badge green">${esc(t('ap.here'))}</span>` : ''}
      <div class="row-sub">${esc(a.service)}${isStaff() || a.shared ? ' · ' + esc(a.master_name || t('ap.all')) : ''}</div></div>
    <div class="row-r"><b>${esc(priceText(a))}</b>${upcoming ? '' : `<small>${esc(T.date(a.starts_at.slice(0, 10)))}</small>`}</div></button>`;

  async function vAppointments(seq) {
    await C.loadMeta();
    const r = await api('GET', '/appointments'); list = r;
    let up = '', cur = null;
    for (const a of r.upcoming) {
      const d = a.starts_at.slice(0, 10);
      if (d !== cur) { if (cur !== null) up += '</div>'; cur = d; up += `<h3 class="date-head">${esc(dayLabel(d))}</h3><div class="list">`; }
      up += row(a, true);
    }
    if (cur !== null) up += '</div>';
    const st = await pushState();
    setView(seq, `${pageHead(t('nav.appointments'), isStaff() ? `<button class="btn tint sm" data-act="ap-new" style="white-space:nowrap">${icon('plus')} ${esc(t('ap.add'))}</button>` : '')}
      ${st === 'on' ? '' : pushCard(st)}
      <h3 class="date-head">${esc(t('ap.upcoming'))}</h3>
      ${up || `<div class="empty">${icon('clock')}<p>${esc(t(isStaff() ? 'ap.none' : 'ap.none_master'))}</p></div>`}
      ${r.past.length ? `<h3 class="date-head">${esc(t('ap.past'))}</h3><div class="list">${r.past.map((a) => row(a, false)).join('')}</div>` : ''}
      ${st === 'on' ? pushCard(st) : ''}`);
    if (S.user.role === 'master' ? r.upcoming.some((a) => !a.seen) : S.user.role === 'owner' && r.upcoming.some((a) => a.arrived)) { // ochildi — belgi o'chadi (ro'yxat avval chizildi, "Новая" yorlig'i ko'rinib turadi)
      api('POST', '/appointments/seen').then(() => { S.apBadge = 0; $$('[data-nav=appointments]').forEach((x) => x.classList.remove('badge-dot')); }).catch(() => {});
    }
  }

  /* ================= Yozuv kartasi ================= */
  actions['ap-open'] = (el) => {
    const a = findAp(el.dataset.id); if (!a) return;
    const open = a.status === 'new';
    T.sheet(`${sheetHead(a.car, 'close')}<div class="group kvs">
      ${C.kv(t('f.starts_at'), esc(`${dayLabel(a.starts_at.slice(0, 10))}, ${a.starts_at.slice(11)}`))}
      ${C.kv(t('f.service'), esc(a.service))}${a.plate ? C.kv(t('f.plate'), esc(a.plate)) : ''}${a.phone ? C.kv(t('f.client_phone'), `<a href="tel:${esc(a.phone)}">${esc(a.phone)}</a>`) : ''}
      ${priceText(a) ? C.kv(t('ap.price'), esc(priceText(a))) : ''}${isStaff() ? C.kv(t('f.master_id'), esc(a.master_name || t('ap.all'))) : ''}
      ${a.note ? C.kv(t('ap.note'), esc(a.note)) : ''}</div>
      ${open && a.shared && !isStaff() ? `<p class="hint">${esc(t('ap.shared_hint'))}</p>` : ''}
      ${open && !(a.shared && isStaff()) ? `<div class="btn-row"><button class="btn primary" data-act="ap-arrived" data-id="${a.id}">${icon('check')} ${esc(t('ap.arrived'))}</button></div>` : ''}
      ${open && isStaff() ? `<div class="btn-row"><button class="btn tint" data-act="ap-edit" data-id="${a.id}">${icon('edit')} ${esc(t('ap.edit'))}</button><button class="btn danger" data-act="ap-cancel-ask" data-id="${a.id}">${esc(t('ap.cancel'))}</button></div>` : ''}`);
  };
  // "Клиент приехал" → yangi ish formasi shu yozuv ma'lumotlari bilan to'ldirilib ochiladi
  actions['ap-arrived'] = (el) => busy(el, async () => {
    const a0 = findAp(el.dataset.id); if (!a0) return;
    try { const r = await api('POST', `/appointments/${a0.id}/arrived`); S.apPrefill = r.appointment; } catch (e) { fail(e); T.closeSheet(); C.route(); return; } // egasiga xabar ketadi; boshqa usta olgan bo'lsa — ro'yxat yangilanadi
    T.closeSheet(); if (location.hash === '#/add') C.route(); else location.hash = '#/add';
  });

  const apForm = (a) => {
    const m = S.meta; const d = a ? a.starts_at.slice(0, 10) : m.today; const tm = a ? a.starts_at.slice(11) : '';
    return `<form data-form="ap" class="stack" autocomplete="off" novalidate>${a ? `<input type="hidden" name="id" value="${a.id}">` : ''}
      <div class="group">${frow(t('f.master_id'), `<select name="master_id" required><option value="all"${a && !a.shared ? '' : ' selected'}>${esc(t('ap.all'))}</option>${opts(m.masters.map((x) => ({ id: x.id, name: x.full_name })), a ? a.master_id : '')}</select>`)}
      ${frow(t('ap.date'), `<input type="date" name="day" value="${d}" min="${a && d < m.today ? d : m.today}" required>`)}
      ${frow(t('ap.time'), `<input type="time" name="time" value="${tm}" required data-autofocus>`)}</div>
      <div class="group">${frow(t('f.car'), `<input name="car" list="cars" required maxlength="80" value="${esc(a ? a.car : '')}" placeholder="Toyota Camry">`)}
      <datalist id="cars">${m.cars.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      ${frow(t('f.plate'), `<input name="plate" maxlength="20" autocapitalize="characters" value="${esc(a ? a.plate : '')}" placeholder="01 A 123 AA">`)}
      ${frow(t('f.client_phone'), `<input name="phone" type="tel" inputmode="tel" maxlength="20" value="${esc(a ? a.phone : '')}" placeholder="+998 90 123 45 67">`)}
      ${frow(t('f.service'), `<input name="service" required maxlength="120" value="${esc(a ? a.service : '')}" placeholder="${esc(t('ap.service_ph'))}">`)}</div>
      <div class="group">${frow(t('ap.price'), T.curField('price', a ? { som: a.price_usd === null ? a.price || '' : '', usd: a.price_usd, startUsd: a.price_usd !== null } : {}))}
      <label class="frow area"><span>${esc(t('ap.note'))}</span><textarea name="note" rows="2" maxlength="500">${esc(a ? a.note : '')}</textarea></label></div>
      <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`;
  };
  actions['ap-new'] = () => { const s = T.sheet(sheetHead(t('ap.add')) + apForm(null)); $$('.cur-wrap', s).forEach(T.curFieldEq); };
  actions['ap-edit'] = (el) => { const a = findAp(el.dataset.id); T.closeSheet(); const s = T.sheet(sheetHead(t('ap.edit')) + apForm(a)); $$('.cur-wrap', s).forEach(T.curFieldEq); };
  forms.ap = (f) => busy($('button[type=submit]', f), async () => {
    const d = C.fd(f); const p = T.readMoney(d, 'price');
    if (!d.day || !d.time) return T.toast(t('err.invalid_field', { field: t('f.starts_at') }), 'err');
    const body = { master_id: d.master_id === 'all' ? null : Number(d.master_id), starts_at: `${d.day}T${d.time}`, car: d.car.trim(), plate: d.plate.trim(), phone: d.phone.trim(), service: d.service.trim(), note: d.note.trim() };
    if (p.usd !== null) body.price_usd = p.usd; else body.price = Number.isNaN(p.som) ? 0 : p.som;
    try {
      await api(d.id ? 'PATCH' : 'POST', d.id ? `/appointments/${d.id}` : '/appointments', body);
      T.closeSheet(); T.toast(t('ap.saved')); C.route();
    } catch (e) { fail(e); }
  });
  actions['ap-cancel-ask'] = (el) => {
    const a = findAp(el.dataset.id); T.closeSheet();
    T.sheet(`${sheetHead(a.car)}<form data-form="ap-cancel" class="stack"><input type="hidden" name="id" value="${a.id}"><p class="hint warn">${esc(t('ap.cancel_hint'))}</p><button class="btn danger big" type="submit">${esc(t('ap.cancel_do'))}</button></form>`);
  };
  forms['ap-cancel'] = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('POST', `/appointments/${f.id.value}/cancel`); T.closeSheet(); T.toast(t('ap.cancelled_ok')); C.route(); } catch (e) { fail(e); }
  });

  /* ================= "Yangi ish" formasini yozuv bilan to'ldirish ================= */
  // vAdd chaqiradi: yozuv bo'lsa — usta, mashina, narx oldindan yoziladi va ish yozuvga bog'lanadi
  T.apPrefill = () => S.apPrefill || null;
  T.apBanner = (a) => `<div class="banner ok"><div><b>${esc(t('ap.arrived'))}: ${esc(a.car)}${a.plate ? ' · ' + esc(a.plate) : ''}</b><span>${esc(a.starts_at.slice(11))} · ${esc(a.service)}</span></div></div><input type="hidden" name="appointment_id" value="${a.id}">`;
  window.addEventListener('hashchange', () => { if (location.hash.split('?')[0] !== '#/add') S.apPrefill = null; });

  Object.assign(C.ROUTES, { appointments: vAppointments });
  // Telefon yopiq bo'lganda push kelsa, ilova ochilganda SW xabar yuboradi — belgi yangilanadi
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'push') { C.pollPending?.(); if (location.hash === '#/appointments' && !$('.sheet-wrap')) C.route(); } });
})(window.TINT);
