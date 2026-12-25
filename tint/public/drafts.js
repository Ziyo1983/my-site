'use strict';
// Qoralamalar: forma to'ldirilayotganda ilovadan chiqib ketilsa (yoki iPhone ilovani xotiradan o'chirib yuborsa),
// kiritilgan ma'lumot yo'qolmaydi — forma qayta ochilganda o'sha holatda turadi. Saqlangach qoralama o'chadi.
// Faqat shu qurilmaning localStorage'ida turadi, serverga ketmaydi. Parol/token maydonlari HECH QACHON saqlanmaydi.
(function (T) {
  const KEY = 'tint_drafts_v1'; const TTL = 6 * 3600 * 1000; // qoralama 6 soat saqlanadi (kechagi ma'lumotlar ertasiga chiqib qolmasin)
  const OK = new Set(['job', 'ap', 'film', 'client']); // faqat shu formalar (sozlamalar formalarini eski qiymat bilan bosib ketmaslik uchun)
  const SECRET = /pass|token|secret|code|key/i;
  const uid = () => T.core?.S?.user?.id ?? null;

  const read = () => { try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  const write = (o) => { try { if (Object.keys(o).length) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY); } catch { /* private rejim */ } };
  const keyOf = (f) => `${f.dataset.form}|${f.elements.id?.value || ''}${f.elements.appointment_id?.value ? '|ap' + f.elements.appointment_id.value : ''}`;

  // Foydalanuvchi o'zgartirgan maydonlarni yig'adi (o'zgarmaganlar saqlanmaydi)
  function collect(f) {
    const vals = {};
    for (const el of f.elements) {
      if (!el.name || el.disabled || ['password', 'file', 'submit', 'button', 'radio'].includes(el.type)) continue;
      if (/^(xfilm|xsize)_\d+$/.test(el.name) || SECRET.test(el.name)) continue;
      // type=hidden: .value va .defaultValue bir xil bo'ladi — shuning uchun forma ochilgandagi qiymat bilan solishtiramiz
      if (el.type === 'hidden') { if (el.value !== (f._h0?.[el.name] ?? '')) vals[el.name] = el.value; continue; }
      if (el.type === 'checkbox') { if (el.checked !== el.defaultChecked) vals[el.name] = el.checked; continue; }
      if (el.tagName === 'SELECT') { const d = [...el.options].find((o) => o.defaultSelected)?.value ?? el.options[0]?.value; if (el.value !== d) vals[el.name] = el.value; continue; }
      if (el.value !== el.defaultValue) vals[el.name] = el.value;
    }
    const extras = [...f.querySelectorAll('.xfilm')].map((b) => ({ film: b.querySelector('select')?.value || '', size: b.querySelector('textarea')?.value || '' })).filter((x) => x.size.trim());
    return { vals, extras, manual: f.elements.film_m?.dataset.manual === '1' };
  }

  let timer = null; let sub = null;
  function save(f) {
    if (!f || !OK.has(f.dataset.form) || !uid()) return;
    const key = keyOf(f); const all = read(); const d = collect(f);
    if (!Object.keys(d.vals).length && !d.extras.length) delete all[key];
    else all[key] = { ts: Date.now(), uid: uid(), ...d };
    write(all);
  }
  const later = (f) => { clearTimeout(timer); timer = setTimeout(() => save(f), 300); };
  const clearKey = (key) => { const all = read(); if (key in all) { delete all[key]; write(all); } };

  const field = (e) => { const f = e.target.closest?.('form[data-form]'); return f && OK.has(f.dataset.form) && !f.dataset.restoring ? f : null; };
  document.addEventListener('input', (e) => { const f = field(e); if (f) later(f); });
  document.addEventListener('change', (e) => { const f = field(e); if (f) later(f); });
  // Forma yuborilganda: qoralama saqlanadi/o'chadi — faqat server "ok" desa o'chadi (onWrite)
  document.addEventListener('submit', (e) => {
    const f = e.target.closest?.('form[data-form]'); if (!f || !OK.has(f.dataset.form)) return;
    clearTimeout(timer); save(f); sub = { key: keyOf(f), t: Date.now() }; // yuborishdan oldin ham saqlab qo'yamiz (xato chiqsa yo'qolmasin)
  }, true);

  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));

  function restorePhoto(f, id) {
    const btn = f.querySelector('#photo-pick'); if (!btn) return;
    const img = new Image(); img.alt = '';
    img.onload = () => { const ph = btn.querySelector('.photo-ph'); ph.textContent = ''; ph.appendChild(img); btn.classList.add('done'); btn.querySelector('b').textContent = T.t('photo.ready'); btn.querySelector('small').textContent = T.t('photo.retake'); };
    img.onerror = () => { if (f.elements.photo_id) f.elements.photo_id.value = ''; save(f); }; // surat serverda yo'q (eskirgan) — qaytadan olinadi
    img.src = '/api/job-photos/' + encodeURIComponent(id);
  }

  function apply(f, d) {
    f.dataset.restoring = '1';
    const els = f.elements;
    try {
      for (const w of f.querySelectorAll('.cur-wrap')) { // so'm/$ tanlovi
        const to = d.vals[w.querySelector('input[type=hidden]')?.name];
        if (to && to !== w.dataset.cur) T.curFieldSwitch?.(w, to);
      }
      const addBtn = f.querySelector('[data-act="film-add"]');
      for (const x of d.extras || []) { // qo'shimcha plyonkalar
        if (!addBtn || !T.actions?.['film-add']) break;
        T.actions['film-add'](addBtn);
        const box = [...f.querySelectorAll('.xfilm')].pop(); if (!box) continue;
        const sel = box.querySelector('select'); const ta = box.querySelector('textarea');
        if (sel && [...sel.options].some((o) => o.value === x.film && !o.disabled)) sel.value = x.film;
        if (ta) ta.value = x.size;
      }
      for (const [k, v] of Object.entries(d.vals)) {
        const el = els[k]; if (!el || el.length !== undefined && el.tagName !== 'SELECT') continue;
        if (el.type === 'checkbox') el.checked = !!v;
        else if (el.tagName === 'SELECT') { if ([...el.options].some((o) => o.value === v && !o.disabled)) el.value = v; }
        else el.value = String(v);
      }
      if (els.film_m) delete els.film_m.dataset.manual; // tiklashda 'qo'lda yozilgan' belgisi o'zi qo'yilmasin (pastda hal qilinadi)
      const det = f.querySelector('details.more'); // "Дополнительно" ichida to'ldirilgan bo'lsa — ochiq turadi
      if (det && [...det.querySelectorAll('[name]')].some((el) => d.vals[el.name] !== undefined)) det.open = true;
    } finally { delete f.dataset.restoring; }
    // sahifaning o'z hisob-kitoblari (plyonka sarfi, natija) qayta ishlasin
    for (const k of Object.keys(d.vals)) {
      if (k === 'film_m') continue; // plyonka sarfi o'lchamlardan qayta hisoblanadi; "input" yuborilsa u "qo'lda yozilgan" bo'lib qotib qolardi
      const el = els[k]; if (!el || el.type === 'hidden' || el.length !== undefined && el.tagName !== 'SELECT') continue;
      fire(el, el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date' ? 'change' : 'input');
    }
    for (const box of f.querySelectorAll('.xfilm')) { const ta = box.querySelector('textarea'); if (ta?.value) fire(ta, 'input'); }
    // Sarf o'lchamdan hisoblangan bo'lsa — hisoblangan qiymat qoladi (eski saqlangan qiymat emas). Faqat o'lcham yo'q va usta qo'lda yozgan bo'lsa — qo'lda deb belgilanadi.
    if (els.film_m && d.manual && els.film_m.value.trim() !== '' && !els.film_m.dataset.auto) els.film_m.dataset.manual = '1';
    if (d.vals.photo_id) restorePhoto(f, d.vals.photo_id);
    T.draftApplied?.(f, d); // boshqa modullar (masalan mashina katalogi) o'z blokini qayta chizadi
    if (document.activeElement && f.contains(document.activeElement)) document.activeElement.blur(); // klaviatura o'zi chiqib ketmasin
    if (!f.querySelector('.draft-note')) {
      f.insertAdjacentHTML('afterbegin', `<p class="hint draft-note">${T.esc(T.t('draft.restored'))} <button type="button" class="link" data-act="draft-reset">${T.esc(T.t('draft.reset'))}</button></p>`);
    }
  }

  function maybeRestore(f) {
    if (f.dataset.draftChecked) return; f.dataset.draftChecked = '1';
    if (!OK.has(f.dataset.form) || !uid()) return;
    f._h0 = {}; for (const el of f.elements) if (el.type === 'hidden' && el.name) f._h0[el.name] = el.value;
    const all = read(); const key = keyOf(f); const d = all[key]; if (!d) return;
    if (d.uid !== uid() || Date.now() - d.ts > TTL) { delete all[key]; write(all); return; }
    apply(f, d);
  }
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      (n.matches('form[data-form]') ? [n] : [...n.querySelectorAll('form[data-form]')]).forEach(maybeRestore);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  // "Начать заново": qoralama o'chadi, forma toza ochiladi
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-act="draft-reset"]'); if (!b) return;
    const f = b.closest('form'); if (!f) return;
    clearKey(keyOf(f));
    if (f.closest('.sheet-wrap')) T.closeSheet(); else T.core.route();
  });

  T.draft = {
    save,
    clearAll: () => write({}),
    // Har qanday muvaffaqiyatli yozuvdan keyin (forma yuborilgandan 60 soniya ichida) shu forma qoralamasi o'chadi
    onWrite: (path) => {
      if (!sub || /\/preview$/.test(path) || Date.now() - sub.t > 60000) return;
      clearKey(sub.key); sub = null;
    },
  };
})(window.TINT);
