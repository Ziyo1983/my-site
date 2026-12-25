'use strict';
// Narxlar ro'yxati: mashina modeli × ish turi -> narx (so'm). Egasi bir marta kiritadi.
// "Yangi ish" formasida mashina va ish turi tanlansa, summa o'zi qo'yiladi (usta o'zgartira oladi).
// Model uchun narx yo'q bo'lsa — "Barcha mashinalar" (asosiy) narxi olinadi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, pageHead, busy, fd } = C;
  const { actions, forms } = T;
  const sheetHead = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>`;

  let prices = null; // {"<carId|0>:<tintId>": narx}
  const loadPrices = async (force) => { if (!prices || force) prices = (await api('GET', '/prices')).prices || {}; return prices; };
  const lookup = (carId, tintId) => {
    const p = prices || {};
    return p[`${Number(carId) || 0}:${tintId}`] ?? p[`0:${tintId}`] ?? null;
  };
  const activeTints = () => (S.meta.tint_types || []).filter((x) => x.active !== false);
  const countFor = (carId) => activeTints().filter((x) => (prices || {})[`${carId}:${x.id}`]).length;

  /* ================= Egasi: narxlar sahifasi ================= */
  let cars = [];
  async function vPrices(seq) {
    [cars] = await Promise.all([api('GET', '/cars').then((r) => r.cars), loadPrices(true)]);
    const row = (id, name, sub) => `<button type="button" class="row" data-act="price-edit" data-id="${id}"><span class="row-ic">${icon(id ? 'car' : 'coins')}</span><div class="row-main"><b>${esc(name)}</b><div class="row-sub">${esc(sub)}</div></div>${icon('chevron', 'chev')}</button>`;
    const sub = (id) => { const n = countFor(id); return n ? t('price.n_set', { n }) : t('price.none'); };
    setView(seq, `${pageHead(t('price.title'))}<p class="hint">${esc(t('price.hint'))}</p>
      <div class="list">${row(0, t('price.all'), sub(0))}</div>
      <input type="search" id="price-q" autocomplete="off" placeholder="${esc(t('car.search'))}">
      <div class="list" id="price-list">${cars.map((c) => row(c.id, c.name, sub(c.id))).join('')}</div>`);
  }
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'price-q') return;
    const q = e.target.value.trim().toLowerCase();
    $$('#price-list .row').forEach((r) => { r.hidden = q && !r.textContent.toLowerCase().includes(q); });
  });
  actions['price-edit'] = (el) => {
    const id = Number(el.dataset.id); const name = id ? (cars.find((c) => c.id === id) || {}).name : t('price.all');
    const rows = activeTints().map((x) => {
      const v = (prices || {})[`${id}:${x.id}`]; const base = id ? (prices || {})[`0:${x.id}`] : null;
      return `<label class="frow"><span>${esc(x.name)}</span><input name="p_${x.id}" inputmode="numeric" data-money placeholder="${base ? esc(T.fmtInput(base)) : '—'}" value="${v ? esc(T.fmtInput(v)) : ''}"></label>`;
    }).join('');
    T.sheet(`${sheetHead(name)}<form data-form="price-edit" class="stack"><input type="hidden" name="car_id" value="${id}">
      <p class="hint in0">${esc(id ? t('price.car_hint') : t('price.all_hint'))}</p><div class="group">${rows}</div>
      <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };
  forms['price-edit'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f); const body = {};
    for (const x of activeTints()) { const raw = String(d['p_' + x.id] ?? '').trim(); body[x.id] = raw === '' ? null : T.parseMoney(raw); if (raw !== '' && Number.isNaN(body[x.id])) return T.toast(t('err.invalid_field', { field: t('f.prices') }), 'err'); }
    try { await api('PUT', '/prices', { car_id: Number(d.car_id), prices: body }); T.closeSheet(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });

  /* ================= "Yangi ish" formasi: summani avtomatik qo'yish ================= */
  // Faqat summa bo'sh bo'lsa yoki oxirgi marta o'zimiz qo'ygan qiymat turgan bo'lsa almashtiramiz — ustaning yozgani yo'qolmaydi.
  async function auto(f) {
    if (!f || !f.isConnected || !f.elements.revenue || !f.elements.tint_type_id) return;
    try { await loadPrices(); } catch { return; }
    const rev = f.elements.revenue; const wrap = rev.closest('.cur-wrap'); const tint = Number(f.elements.tint_type_id.value);
    const p = lookup(f.elements.car_model?.value, tint);
    const mine = f.dataset.revAuto !== undefined && f.dataset.revAuto === rev.value;
    let hint = $('.price-hint', f);
    if (p && (rev.value.trim() === '' || mine) && wrap?.dataset.cur !== 'usd') {
      rev.value = T.fmtInput(p); f.dataset.revAuto = rev.value;
      rev.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (!p && mine) { rev.value = ''; delete f.dataset.revAuto; rev.dispatchEvent(new Event('input', { bubbles: true })); }
    const shown = p && Number(String(rev.value).replace(/\s/g, '')) === p;
    if (shown) {
      if (!hint) { hint = document.createElement('small'); hint.className = 'price-hint hint'; (wrap || rev).insertAdjacentElement('afterend', hint); }
      hint.textContent = t('price.applied', { p: T.moneyUzs(p) });
    } else if (hint) hint.remove();
  }
  T.priceAuto = auto;
  document.addEventListener('change', (e) => {
    if (e.target.name === 'tint_type_id') { const f = e.target.closest('form[data-form="job"]'); if (f) auto(f); }
  });
  // Forma ochilganda (oxirgi tanlangan tur uchun) va mashina tanlanganda/tozalanganda chaqiriladi
  T.priceInit = () => setTimeout(() => auto($('form[data-form="job"]')), 0);

  Object.assign(C.ROUTES, { prices: vPrices });
})(window.TINT);
