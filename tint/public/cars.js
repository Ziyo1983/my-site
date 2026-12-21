'use strict';
// Mashinalar katalogi: model nomi + oyna o'lchamlari (sm).
//  1) "Yangi ish" formasida: usta mashinani bazadan tanlaydi, kerakli oynalarni belgilaydi — o'lchamlar o'zi qatorga tushadi
//     (plyonka sarfi va zahira % mavjud mantiqdan hisoblanadi). Yangi/o'zgargan o'lchamlarni saqlash mumkin.
//  2) "Yana → Mashinalar" (faqat egasi): bazani yuritish.
// O'lchamlarni dastur o'zi o'ylab topmaydi: ularni egasi yoki usta bir marta o'lchab kiritadi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, $$, setView, pageHead, busy, isOwner } = C;
  const { actions, forms } = T;
  const sheetHead = (title) => `<div class="sheet-head"><h2>${esc(title)}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>`;
  const GLASS = ['windshield', 'front_left', 'front_right', 'rear_left', 'rear_right', 'rear_window', 'sunroof'];
  const BODY = ['hood', 'roof', 'trunk', 'bumper_front', 'bumper_rear', 'fender_left', 'fender_right', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'mirrors', 'headlights', 'sills'];
  const PARTS = [...GLASS, ...BODY]; // api.js CAR_PARTS bilan bir xil tartib
  const GROUPS = [['glass', GLASS], ['body', BODY]];
  const MIRROR = { front_right: 'front_left', rear_right: 'rear_left', fender_right: 'fender_left', door_fr: 'door_fl', door_rr: 'door_rl' }; // o'ng tomon chapdagidek bo'lishi odatiy

  /* ---------- Mashina sxemasi (yuqoridan ko'rinish): detalni bosish = belgilash. Rasm tashqi emas — SVG ---------- */
  // Har bir zona: kalit + shakl. "mirrors", "headlights", "sills" — ikki tomoni bitta kalit bilan
  const R = (x, y, w, h, rx = 4) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
  const P = (d) => `<path d="${d}"/>`;
  const ZONES = [
    ['bumper_front', P('M66 40 Q66 12 120 10 Q174 12 174 40 Z')],
    ['headlights', R(52, 44, 26, 14, 5) + R(162, 44, 26, 14, 5)],
    ['hood', R(80, 44, 80, 96, 6)],
    ['fender_left', P('M50 66 L78 66 L78 150 L50 150 Z')], ['fender_right', P('M162 66 L190 66 L190 150 L162 150 Z')],
    ['mirrors', R(34, 152, 14, 18, 4) + R(192, 152, 14, 18, 4)],
    ['windshield', P('M80 144 L160 144 L170 190 L70 190 Z')],
    ['door_fl', R(50, 192, 20, 80, 3)], ['door_fr', R(170, 192, 20, 80, 3)],
    ['front_left', R(72, 192, 12, 80, 3)], ['front_right', R(156, 192, 12, 80, 3)],
    ['roof', R(86, 192, 68, 140, 6)], ['sunroof', R(98, 214, 44, 52, 5)],
    ['door_rl', R(50, 276, 20, 76, 3)], ['door_rr', R(170, 276, 20, 76, 3)],
    ['rear_left', R(72, 276, 12, 64, 3)], ['rear_right', R(156, 276, 12, 64, 3)],
    ['rear_window', P('M88 336 L152 336 L160 352 L80 352 Z')],
    ['sills', R(40, 192, 8, 160, 3) + R(192, 192, 8, 160, 3)],
    ['trunk', R(80, 356, 80, 46, 6)],
    ['bumper_rear', P('M66 404 Q66 432 120 434 Q174 432 174 404 Z')]
  ];
  const schemeHtml = () => `<div class="car-scheme-wrap"><svg class="car-scheme" viewBox="0 0 240 444" role="group" aria-label="${esc(t('car.scheme'))}"><path class="car-bg" d="M46 64 Q46 28 120 26 Q194 28 194 64 L200 384 Q200 416 120 418 Q40 416 40 384 Z"/>${ZONES.map(([k, g]) => `<g class="z" data-act="car-zone" data-k="${k}"><title>${esc(t('win.' + k))}</title>${g}</g>`).join('')}</svg>
    <p class="car-cap" id="car-cap" aria-live="polite">${esc(t('car.scheme_hint'))}</p></div>`;
  const hasSize = (root, k) => { const row = $(`.car-row[data-k="${k}"]`, root); return !!row && !!pair($('.cw', row).value, $('.ch', row).value); };
  // Sxemadagi rang: belgilangan (.on), o'lchami borlari (.has)
  function paintScheme(root) {
    for (const g of $$('.car-scheme .z', root)) {
      const k = g.dataset.k; const chk = $(`.cpart[data-k="${k}"]`, root);
      g.classList.toggle('on', !!chk?.checked); g.classList.toggle('has', hasSize(root, k));
    }
  }

  let cache = null; // [{id,name,sizes}]
  const load = async (force) => { if (!cache || force) cache = (await api('GET', '/cars')).cars; return cache; };
  const find = (id) => (cache || []).find((c) => c.id === Number(id));
  const num = (v) => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null; };
  const fmtN = (n) => String(n).replace('.', ',');
  // Eni × bo'yi: metr, santimetr yoki millimetr, birlik bilan yoki birliksiz — T.parseSize (views.js) hammasini tushunadi
  function pair(wv, hv) {
    const a = String(wv ?? '').trim(), b = String(hv ?? '').trim();
    return T.parseSize(a) || (b ? T.parseSize(`${a} x ${b}`) : null); // bitta maydonga "130x90" yozilsa (ikkinchisida eski son bo'lsa ham) — shu olinadi
  }
  // Maydonni tark etganda metrdagi qiymatlar santimetrga aylantirib ko'rsatiladi
  function normRow(row) {
    const sz = pair($('.cw', row).value, $('.ch', row).value); if (!sz) return false;
    const a = fmtN(sz[0]), b = fmtN(sz[1]); const ch = $('.cw', row).value.trim() !== a || $('.ch', row).value.trim() !== b;
    $('.cw', row).value = a; $('.ch', row).value = b; return ch;
  }

  /* ---------- Qatorlar (oyna + eni × bo'yi) — forma ham, egasi oynasi ham shuni ishlatadi ---------- */
  const rowHtml = (k, sizes, withCheck, checked) => {
    const s = sizes[k];
    return `<div class="car-row" data-k="${k}">${withCheck
      ? `<label class="car-chk"><input type="checkbox" class="cpart" data-k="${k}"${checked.includes(k) ? ' checked' : ''}><span>${esc(t('win.' + k))}</span></label>`
      : `<span class="car-nm">${esc(t('win.' + k))}</span>`}
      <span class="car-in"><input class="cw" inputmode="decimal" autocomplete="off" placeholder="${esc(t('car.w'))}" aria-label="${esc(t('win.' + k) + ', ' + t('car.w'))}" value="${s ? esc(fmtN(s.w_cm)) : ''}"><i>×</i><input class="ch" inputmode="decimal" autocomplete="off" placeholder="${esc(t('car.h'))}" aria-label="${esc(t('win.' + k) + ', ' + t('car.h'))}" value="${s ? esc(fmtN(s.h_cm)) : ''}"><small>${esc(t('car.cm'))}</small></span></div>`;
  };
  // Ikki guruh: oynalar (doim ochiq) va kuzov/PPF (belgilangan yoki o'lchami bo'lsa ochiq)
  const rowsHtml = (sizes, withCheck, checked = []) => GROUPS.map(([g, keys]) => {
    const open = g === 'glass' || keys.some((k) => sizes[k] || checked.includes(k));
    return `<details class="car-grp" data-g="${g}"${open ? ' open' : ''}><summary>${esc(t('car.grp_' + g))}</summary><div class="car-rows">${keys.map((k) => rowHtml(k, sizes, withCheck, checked)).join('')}</div></details>`;
  }).join('');
  // Qatorlardan {kalit: {w_cm,h_cm}} (faqat to'liq to'ldirilganlar)
  function readRows(root) {
    const out = {};
    for (const row of $$('.car-row', root)) {
      const sz = pair($('.cw', row).value, $('.ch', row).value);
      if (sz) out[row.dataset.k] = { w_cm: sz[0], h_cm: sz[1] };
    }
    return out;
  }
  // O'ng oyna bo'sh (yoki avtomatik to'ldirilgan) bo'lsa — chapdagidek qo'yiladi
  function mirror(root, row) {
    const k = row.dataset.k;
    const right = Object.keys(MIRROR).find((r) => MIRROR[r] === k); if (!right) return false;
    const rr = $(`.car-row[data-k="${right}"]`, root); const rw = $('.cw', rr), rh = $('.ch', rr);
    const empty = !rw.value.trim() && !rh.value.trim();
    if (!(empty || rr.dataset.mirror === '1')) return false;
    rw.value = $('.cw', row).value; rh.value = $('.ch', row).value; rr.dataset.mirror = '1';
    return true;
  }
  const sameSize = (a, b) => !!a && !!b && a.w_cm === b.w_cm && a.h_cm === b.h_cm;

  /* ================= 1) "Yangi ish" formasi ================= */
  const blockEmpty = () => `<button type="button" class="photo-pick car-pick" data-act="car-pick"><span class="photo-ph">${icon('car')}</span><span class="photo-tx"><b>${esc(t('car.pick'))}</b><small>${esc(t('car.pick_hint'))}</small></span></button>`;
  const hid = (f, n) => f.elements[n];
  const chosen = (f) => (hid(f, 'car_model')?.value ? find(hid(f, 'car_model').value) : null);
  let curForm = null;

  // Forma uchun usta tanlagan holat: car_model (id), car_parts ("a,b"), car_sizes (JSON) — yashirin maydonlar (qoralama ham shularni saqlaydi)
  const stateSizes = (f) => { try { return JSON.parse(hid(f, 'car_sizes').value || '{}'); } catch { return {}; } };
  const stateParts = (f) => (hid(f, 'car_parts').value || '').split(',').filter((k) => PARTS.includes(k));

  function renderBlock(f) {
    const box = $('#car-block', f); if (!box) return;
    const c = chosen(f);
    if (!c) { box.innerHTML = blockEmpty(); return; }
    const sizes = stateSizes(f); const checked = stateParts(f);
    const have = PARTS.filter((k) => c.sizes[k]).length;
    box.innerHTML = `<div class="car-sel"><div><b>${esc(c.name)}</b><small>${esc(t('car.sizes_n', { a: have, b: PARTS.length }))}</small></div>
      <span><button type="button" class="btn plain" data-act="car-pick">${esc(t('car.change'))}</button><button type="button" class="btn plain" data-act="car-clear">${esc(t('car.clear'))}</button></span></div>
      ${schemeHtml()}<p class="hint in0">${esc(t('car.parts'))}</p>${rowsHtml(sizes, true, checked)}
      <p class="hint in0">${esc(t('car.hint'))}</p>
      <p class="hint in0 car-mir" hidden>${esc(t('car.mirror'))}</p>
      <button type="button" class="btn tint car-save" data-act="car-save" hidden>${esc(t('car.save_sizes'))}</button>`;
    refreshSave(f); paintScheme(box);
  }
  // Yangi yoki o'zgargan (katalogdan farqli) o'lchamlar
  function diff(f) {
    const c = chosen(f); if (!c) return {};
    const cur = readRows($('#car-block', f)) ; const out = {};
    for (const [k, s] of Object.entries(cur)) if (!sameSize(s, c.sizes[k])) out[k] = s;
    return out;
  }
  function refreshSave(f) { const b = $('.car-save', f); if (b) b.hidden = !Object.keys(diff(f)).length; }

  // size_expr: qatorlar belgilangan oynalardan; usta qo'lda yozgan boshqa qatorlar saqlanadi
  function syncLines(f) {
    const ta = f.elements.size_expr; if (!ta) return;
    const box = $('#car-block', f); const sizes = readRows(box);
    const checked = $$('.cpart:checked', box).map((x) => x.dataset.k).filter((k) => sizes[k]);
    const mine = checked.map((k) => `${sizes[k].w_cm}x${sizes[k].h_cm}`);
    const rest = ta.value.split('\n'); // oldin biz qo'ygan qatorlarni olib tashlaymiz (har birini bir martadan)
    for (const g of f._gen || []) { const i = rest.indexOf(g); if (i >= 0) rest.splice(i, 1); }
    const keep = rest.filter((x) => x.trim() !== '');
    f._gen = mine;
    ta.value = [...mine, ...keep].join('\n');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function saveState(f) {
    const box = $('#car-block', f); if (!box) return;
    hid(f, 'car_sizes').value = JSON.stringify(readRows(box));
    hid(f, 'car_parts').value = $$('.cpart:checked', box).map((x) => x.dataset.k).join(',');
  }
  document.addEventListener('input', (e) => {
    const inp = e.target.closest('#car-block .cw, #car-block .ch'); if (!inp) return;
    const f = inp.closest('form[data-form="job"]'); if (!f) return;
    const row = inp.closest('.car-row'); row.dataset.mirror = ''; // qo'lda yozildi — avtomatik belgisi olib tashlanadi
    const box = $('#car-block', f);
    const m = mirror(box, row); const mr = $('.car-mir', f); if (m && mr) mr.hidden = false;
    saveState(f); refreshSave(f); syncLines(f); paintScheme(box); T.draft?.save(f);
  });
  document.addEventListener('change', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    if (e.target.classList?.contains('cpart')) { saveState(f); syncLines(f); paintScheme(f); T.draft?.save(f); }
    else if (e.target.closest('#car-block .car-in')) { // eni/bo'yi yozib bo'lindi: metr → sm
      for (const row of $$('#car-block .car-row', f)) normRow(row);
      saveState(f); refreshSave(f); syncLines(f); paintScheme(f); T.draft?.save(f);
    }
  });
  document.addEventListener('change', (e) => { const row = e.target.closest('form[data-form="car-edit"] .car-row'); if (row) { for (const r of $$('.car-row', row.closest('form'))) normRow(r); } });
  // Qoralama tiklanganda yashirin maydonlar o'zgaradi (hodisa chiqmaydi) — blok qayta chiziladi, qatorlar (_gen) tiklanadi
  T.draftApplied = (f) => {
    if (!hid(f, 'car_model')?.value) return;
    load().then(() => { const sz = stateSizes(f); f._gen = stateParts(f).filter((k) => sz[k]).map((k) => `${sz[k].w_cm}x${sz[k].h_cm}`); renderBlock(f); }).catch(() => {});
  };

  // Sxemada detalni bosish: ish formasida — belgi almashadi; o'lchami yo'q bo'lsa qator ochilib, eniga kursor qo'yiladi
  actions['car-zone'] = (el) => {
    const k = el.dataset.k; const root = el.closest('form'); if (!root) return;
    const row = $(`.car-row[data-k="${k}"]`, root); if (!row) return;
    const chk = $('.cpart', row); const det = row.closest('details'); if (det) det.open = true;
    if (chk) { chk.checked = !chk.checked; chk.dispatchEvent(new Event('change', { bubbles: true })); }
    const sz = pair($('.cw', row).value, $('.ch', row).value); const cap = $('#car-cap', root);
    const name = t('win.' + k);
    if (cap) cap.textContent = chk && !chk.checked ? t('car.zone_off', { n: name }) : sz ? t('car.zone_set', { n: name, w: fmtN(sz[0]), h: fmtN(sz[1]) }) : t('car.zone_nosz', { n: name });
    if (!sz && (!chk || chk.checked)) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); $('.cw', row).focus({ preventScroll: true }); }
    paintScheme(root);
  };

  actions['car-pick'] = async (el) => {
    curForm = el.closest('form[data-form="job"]'); if (!curForm) return;
    let list; try { list = await load(true); } catch (e) { return fail(e); }
    const s = T.sheet(`${sheetHead(t('car.pick'))}<div class="stack"><input type="search" id="car-q" autocomplete="off" autocapitalize="words" placeholder="${esc(t('car.search'))}"><div id="car-list" class="list"></div></div>`);
    const draw = () => {
      const q = $('#car-q', s).value.trim().toLowerCase();
      const hit = list.filter((c) => !q || c.name.toLowerCase().includes(q));
      const exact = list.some((c) => c.name.toLowerCase() === q);
      $('#car-list', s).innerHTML = hit.map((c) => `<button type="button" class="row" data-act="car-choose" data-id="${c.id}"><span class="row-ic">${icon('car')}</span><div class="row-main"><b>${esc(c.name)}</b><div class="row-sub">${esc(t('car.sizes_n', { a: Object.keys(c.sizes).length, b: PARTS.length }))}</div></div></button>`).join('')
        + (q && !exact ? `<button type="button" class="row" data-act="car-new-pick" data-n="${esc($('#car-q', s).value.trim())}"><span class="row-ic">${icon('plus')}</span><div class="row-main"><b>${esc(t('car.add_new', { n: $('#car-q', s).value.trim() }))}</b></div></button>` : '')
        + (!list.length && !q ? `<p class="hint">${esc(t('car.none'))}</p>` : '');
    };
    $('#car-q', s).addEventListener('input', draw); draw(); $('#car-q', s).focus();
  };
  function choose(c) {
    const f = curForm; if (!f || !f.isConnected) return;
    // oldingi mashinaning qatorlarini olib tashlaymiz
    if (f._gen?.length) { const ta = f.elements.size_expr; const rest = ta.value.split('\n'); for (const g of f._gen) { const i = rest.indexOf(g); if (i >= 0) rest.splice(i, 1); } ta.value = rest.filter((x) => x.trim()).join('\n'); f._gen = []; }
    hid(f, 'car_model').value = String(c.id); hid(f, 'car_parts').value = ''; hid(f, 'car_sizes').value = JSON.stringify(c.sizes);
    f.elements.car.value = c.name;
    renderBlock(f); T.closeSheet(); T.draft?.save(f);
    f.elements.size_expr?.dispatchEvent(new Event('input', { bubbles: true }));
  }
  actions['car-choose'] = (el) => { const c = find(el.dataset.id); if (c) choose(c); };
  actions['car-new-pick'] = async (el) => {
    try {
      const r = await api('POST', '/cars', { name: el.dataset.n }); cache = null; await load(true); choose(find(r.car.id) || r.car);
    } catch (e) {
      if (e.code === 'exists' && e.data?.id) { await load(true); const c = find(e.data.id); if (c) return choose(c); }
      fail(e);
    }
  };
  actions['car-clear'] = (el) => {
    const f = el.closest('form'); if (!f._gen) f._gen = [];
    const ta = f.elements.size_expr; const rest = ta.value.split('\n'); for (const g of f._gen) { const i = rest.indexOf(g); if (i >= 0) rest.splice(i, 1); }
    ta.value = rest.filter((x) => x.trim()).join('\n'); f._gen = [];
    hid(f, 'car_model').value = ''; hid(f, 'car_parts').value = ''; hid(f, 'car_sizes').value = ''; f.elements.car.value = '';
    renderBlock(f); ta.dispatchEvent(new Event('input', { bubbles: true })); T.draft?.save(f);
  };
  async function saveDiff(c, d) {
    const r = await api('PATCH', `/cars/${c.id}`, { sizes: d }); cache = null; await load(true); T.toast(t('car.saved')); return r;
  }
  actions['car-save'] = (el) => {
    const f = el.closest('form'); const c = chosen(f); const d = diff(f); if (!c || !Object.keys(d).length) return;
    busy(el, async () => { try { await saveDiff(c, d); renderBlock(f); } catch (e) { fail(e); } });
  };
  // Forma saqlangandan keyin "Saqlash" taklifi (usta oldin bosmagan bo'lsa)
  T.carDiff = (f) => { const c = chosen(f); const d = c ? diff(f) : {}; return Object.keys(d).length ? { id: c.id, d } : null; };
  T.carSaveBtn = (x) => (x ? `<button class="btn tint" data-act="car-save-after">${icon('car')} ${esc(t('car.save_sizes'))}</button>` : '');
  let pending = null; T.carPending = (x) => { pending = x; };
  actions['car-save-after'] = (el) => {
    const x = pending; if (!x) return;
    busy(el, async () => { try { await api('PATCH', `/cars/${x.id}`, { sizes: x.d }); cache = null; pending = null; el.remove(); T.toast(t('car.saved')); } catch (e) { fail(e); } });
  };
  // Ish yozuviga oynalar (belgilanganlari, o'lchami borlari) — mavjud "windows" maydoni
  T.carWindows = (d) => {
    let sizes = {}; try { sizes = JSON.parse(d.car_sizes || '{}'); } catch { /* bo'sh */ }
    return String(d.car_parts || '').split(',').filter((k) => PARTS.includes(k) && sizes[k]).map((k) => ({ key: k, w_cm: sizes[k].w_cm, h_cm: sizes[k].h_cm }));
  };
  // Forma chizilganda blokni to'ldiradi (views.js chaqiradi)
  T.carBlockHtml = () => (S.user.role === 'partner' ? '' : `<div class="group car-block" id="car-block">${blockEmpty()}</div><input type="hidden" name="car_sizes" value=""><input type="hidden" name="car_parts" value=""><input type="hidden" name="car_model" value="">`);

  /* ================= 2) Yana → Mashinalar (egasi) ================= */
  async function vCars(seq) {
    const list = await load(true);
    setView(seq, `${pageHead(t('car.title'), `<button class="btn tint sm" data-act="car-new">${icon('plus')} ${esc(t('car.add'))}</button>`)}
      <p class="hint">${esc(t('car.hint'))}</p>
      ${list.length ? `<div class="list">${list.map((c) => `<button type="button" class="row" data-act="car-edit" data-id="${c.id}"><span class="row-ic">${icon('car')}</span><div class="row-main"><b>${esc(c.name)}</b><div class="row-sub">${esc(t('car.sizes_n', { a: Object.keys(c.sizes).length, b: PARTS.length }))}</div></div>${icon('chevron', 'chev')}</button>`).join('')}</div>`
        : `<div class="empty">${icon('car')}<p>${esc(t('car.empty'))}</p></div>`}`);
  }
  const carForm = (c) => `<form data-form="car-edit" class="stack" autocomplete="off" novalidate><input type="hidden" name="id" value="${c ? c.id : ''}">
    <div class="group"><label class="frow"><span>${esc(t('car.name'))}</span><input name="name" maxlength="60" required value="${esc(c ? c.name : '')}" autocapitalize="words"></label></div>
    ${schemeHtml()}${rowsHtml(c ? c.sizes : {}, false)}
    <p class="hint in0">${esc(t('car.hint'))}</p>
    <button class="btn primary big" type="submit">${esc(t('save'))}</button>
    ${c ? `<button type="button" class="btn danger" data-act="car-del" data-id="${c.id}">${esc(t('car.delete'))}</button>` : ''}</form>`;
  actions['car-new'] = () => { const sh = T.sheet(sheetHead(t('car.new')) + carForm(null)); paintScheme(sh); };
  actions['car-edit'] = (el) => { const c = find(el.dataset.id); if (c) { const sh = T.sheet(sheetHead(c.name) + carForm(c)); paintScheme(sh); } };
  document.addEventListener('input', (e) => {
    const inp = e.target.closest('form[data-form="car-edit"] .cw, form[data-form="car-edit"] .ch'); if (!inp) return;
    const row = inp.closest('.car-row'); row.dataset.mirror = ''; mirror(inp.closest('form'), row); paintScheme(inp.closest('form'));
  });
  forms['car-edit'] = (f) => busy($('button[type=submit]', f), async () => {
    try {
      const id = f.elements.id.value; const rows = readRows(f); const old = id ? find(id).sizes : {};
      if (!id) { await api('POST', '/cars', { name: f.elements.name.value, sizes: rows }); }
      else {
        const sizes = { ...rows }; for (const k of Object.keys(old)) if (!rows[k]) sizes[k] = null; // tozalangan qator — o'chiriladi
        await api('PATCH', `/cars/${id}`, { name: f.elements.name.value, sizes });
      }
      cache = null; T.closeSheet(); T.toast(t('saved')); C.route();
    } catch (e) { fail(e); }
  });
  actions['car-del'] = (el) => {
    const c = find(el.dataset.id); if (!c) return; T.closeSheet();
    T.sheet(`${sheetHead(c.name)}<div class="stack"><p>${esc(t('car.delete_q', { n: c.name }))}</p><button class="btn danger big" data-act="car-del-do" data-id="${c.id}">${esc(t('car.delete'))}</button></div>`);
  };
  actions['car-del-do'] = (el) => busy(el, async () => { try { await api('POST', `/cars/${el.dataset.id}/delete`); cache = null; T.closeSheet(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); } });

  Object.assign(C.ROUTES, { cars: vCars });
  T.cars = { load };
})(window.TINT);
