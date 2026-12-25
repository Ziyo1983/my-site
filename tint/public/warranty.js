'use strict';
// Garantiya taloni: bajarilgan ish bo'yicha mijozga yuboriladigan rasm (canvas, kutubxonasiz).
// Narx va ichki hisob-kitoblar talonga KIRMAYDI. Shartlar matni sozlamalarda (warranty_text).
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail, $, fd, busy } = C;
  const { actions, forms } = T;
  const BRAND = 'Reboot Autotuning';
  const COL = { bg: '#111317', card: '#1b1e24', line: '#2c3038', text: '#f4f5f7', mute: '#9aa1ad', accent: '#ff5a1f' };

  // Matnni kenglikka qarab qatorlarga bo'lish
  function wrap(cx, text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const w of para.split(/\s+/).filter(Boolean)) {
        const test = line ? line + ' ' + w : w;
        if (cx.measureText(test).width > maxW && line) { out.push(line); line = w; } else line = test;
      }
      out.push(line);
    }
    return out;
  }
  const loadImg = (src) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });
  // Talon har doim ikki tilda (ru + uz), ilova tilidan qat'i nazar
  const L = (k, lang) => (window.I18N?.[lang] || {})[k] || '';
  const bi = (k) => { const a = L(k, 'ru'), b = L(k, 'uz'); return a && b && a.toLowerCase() !== b.toLowerCase() ? `${a} / ${b}` : (a || b); };
  const winLine = (w) => `${bi('win.' + w.key)}${w.vlt ? ` · ${w.vlt}%` : ''}`;
  const dmy = (d) => String(d).slice(0, 10).split('-').reverse().join('.');

  async function draw(j) {
    const W = 1080; const P = 72; const cv = document.createElement('canvas'); cv.width = W;
    const films = j.films ? j.films.map((x) => x.name) : [j.film_name].filter(Boolean);
    const rows = [
      [bi('war.car'), [j.car, j.plate].filter(Boolean).join(' · ')],
      [bi('war.work'), j.tint_name],
      [bi('war.film'), films.join(', ')],
      [bi('war.master'), j.master_name],
    ].filter((r) => r[1]);
    if (S.meta.warranty_price && j.revenue > 0) rows.push([bi('war.price'), `${new Intl.NumberFormat('ru-RU').format(j.revenue)} сум / so'm`]);
    if (j.windows?.length) rows.push([bi('win.title'), j.windows.map(winLine).join('; ')]);
    const terms = (S.meta.warranty_text || '').trim() || `${L('war.default', 'ru')}\n\n${L('war.default', 'uz')}`;
    // balandlikni oldindan hisoblash uchun vaqtinchalik kontekst
    cv.height = 10; let cx = cv.getContext('2d');
    cx.font = '600 38px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    const rowLines = rows.map(([, v]) => wrap(cx, v, W - 2 * P));
    cx.font = '400 32px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    const termLines = wrap(cx, terms, W - 2 * P);
    const addr = (S.meta.studio_address || '').trim(); const addrLines = addr ? wrap(cx, addr, W - 2 * P) : [];
    const H = 380 + rowLines.reduce((a, l) => a + 56 + l.length * 50 + 28, 0) + 90 + termLines.length * 46 + 170 + (addrLines.length ? 70 + addrLines.length * 44 : 0);
    cv.height = H; cx = cv.getContext('2d');
    cx.fillStyle = COL.bg; cx.fillRect(0, 0, W, H);
    cx.fillStyle = COL.accent; cx.fillRect(0, 0, W, 14);
    const logo = await loadImg('logo-192.png');
    if (logo) cx.drawImage(logo, P, 60, 120, 120);
    cx.fillStyle = COL.text; cx.font = '700 46px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.fillText(BRAND, P + 150, 112);
    cx.fillStyle = COL.accent; cx.font = '700 34px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.fillText(L('war.title', 'ru').toUpperCase(), P + 150, 160);
    cx.fillStyle = COL.text; cx.font = '600 28px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.fillText(L('war.title', 'uz').toUpperCase(), P + 150, 198);
    cx.fillStyle = COL.mute; cx.font = '400 30px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    cx.fillText(`№ ${String(j.id).padStart(5, '0')}  ·  ${dmy(j.work_date)}`, P, 262);
    cx.fillStyle = COL.line; cx.fillRect(P, 292, W - 2 * P, 2);
    let y = 350;
    rows.forEach(([k], i) => {
      cx.fillStyle = COL.mute; cx.font = '400 28px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.fillText(k.toUpperCase(), P, y);
      cx.fillStyle = COL.text; cx.font = '600 38px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
      rowLines[i].forEach((l, n) => cx.fillText(l, P, y + 52 + n * 50));
      y += 56 + rowLines[i].length * 50 + 28;
    });
    y += 10; cx.fillStyle = COL.card; const bh = 60 + termLines.length * 46;
    cx.beginPath(); cx.roundRect ? cx.roundRect(P - 20, y, W - 2 * P + 40, bh, 24) : cx.rect(P - 20, y, W - 2 * P + 40, bh); cx.fill();
    cx.fillStyle = COL.text; cx.font = '400 32px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    termLines.forEach((l, n) => cx.fillText(l, P, y + 52 + n * 46));
    if (addrLines.length) {
      let ay = y + bh + 56; cx.fillStyle = COL.mute; cx.font = '400 26px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.fillText(bi('war.addr').toUpperCase(), P, ay);
      cx.fillStyle = COL.text; cx.font = '600 32px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; addrLines.forEach((l, n) => cx.fillText(l, P, ay + 44 + n * 44));
    }
    cx.fillStyle = COL.mute; cx.font = '400 28px -apple-system, "Segoe UI", Roboto, Arial, sans-serif'; cx.textAlign = 'center';
    cx.fillText(L('war.thanks', 'ru'), W / 2, H - 100); cx.fillText(L('war.thanks', 'uz'), W / 2, H - 60); cx.textAlign = 'left';
    const blob = await new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('toBlob'))), 'image/png'));
    return blob;
  }

  // Mijozga talon/xabar yuborilganini serverga yozadi (ish kartochkasida "yuborildi" belgisi chiqadi). Xato bo'lsa — jim, asosiy ish buzilmasin.
  T.markSent = async (id, kind) => {
    try { const r = await api('POST', `/jobs/${id}/sent`, { kind }); if (r?.job) { S.jobs.set(r.job.id, r.job); if (!r.job.warranty_due) document.querySelectorAll(`.row.job[data-id="${r.job.id}"] .send-due`).forEach((n) => n.remove()); } T.toast(t('send.noted')); } catch { /* belgi qo'yilmadi — muhim emas */ }
  };

  let cur = null; // { blob, url, name, id }
  actions.warranty = async (el) => {
    const j = S.jobs.get(Number(el.dataset.id)); if (!j) return;
    let blob; try { blob = await draw(j); } catch (e) { return fail(e); }
    if (cur) URL.revokeObjectURL(cur.url);
    cur = { id: j.id, blob, url: URL.createObjectURL(blob), name: `kafolat-${String(j.id).padStart(5, '0')}.png` };
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('war.title'))}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>
      <div class="stack"><img class="war-img" alt="" src="${cur.url}">
      <div class="btn-row"><button class="btn primary" type="button" data-act="war-share">${icon('send')} ${esc(t('war.share'))}</button><a class="btn tint" data-act="war-saved" href="${cur.url}" download="${esc(cur.name)}">${icon('download')} ${esc(t('war.save'))}</a></div>
      ${tgUrl(j) ? `<a class="btn tint" data-act="war-tg" data-id="${j.id}" href="${esc(tgUrl(j))}" target="_blank" rel="noopener">${icon('send')} ${esc(t('war.tg'))}</a><p class="hint">${esc(t('war.tg_hint'))}</p>` : ''}
      <p class="hint">${esc(t('war.hint'))}</p></div>`);
  };
  // Mijozning Telegram chati: nik bo'lsa t.me/nik, bo'lmasa t.me/+telefon (bazadagi raqam bo'yicha chat to'g'ridan-to'g'ri ochiladi)
  const tgUrl = (j) => (j.client_tg ? `https://t.me/${j.client_tg}` : j.client_phone ? `https://t.me/${j.client_phone.startsWith('+') ? j.client_phone : '+' + j.client_phone}` : '');
  // Havola chatni ochadi; ochishdan oldin talon rasmi almashish buferiga nusxalanadi — chatda "Вставить" bosiladi (veb-sahifa Telegram'ga rasmni o'zi qo'sha olmaydi)
  actions['war-tg'] = () => {
    if (!cur) return 'native';
    try { navigator.clipboard.write([new ClipboardItem({ 'image/png': cur.blob })]).then(() => T.toast(t('war.tg_copied')), () => T.toast(t('war.tg_nocopy'))); } catch { T.toast(t('war.tg_nocopy')); }
    T.markSent(cur.id, 'warranty');
    return 'native';
  };
  // Telefonda umumiy "Ulashish" oynasi (Telegram va boshqalar) — rasm bilan; bo'lmasa saqlash tugmasi bor
  actions['war-share'] = async () => {
    if (!cur) return;
    const file = new File([cur.blob], cur.name, { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: BRAND }); T.markSent(cur.id, 'warranty'); }
      else T.toast(t('war.noshare'));
    } catch (e) { if (e?.name !== 'AbortError') T.toast(t('war.noshare')); }
  };

  // Rasm saqlab olinsa ham (keyin qo'lda yuboriladi) — yuborilgan deb belgilanadi
  actions['war-saved'] = () => { if (cur) T.markSent(cur.id, 'warranty'); return 'native'; };

  // Sozlamalar: shartlar matni (faqat egasi)
  forms.warranty = (f) => busy($('button[type=submit]', f), async () => {
    try { await api('PUT', '/settings', { warranty_text: f.elements.warranty_text.value.trim(), studio_address: f.elements.studio_address.value.trim(), warranty_price: !!f.elements.warranty_price.checked }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
})(window.TINT);
