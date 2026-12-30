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

  const FONT = '-apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  // Matn aylana yoyi bo'ylab (muhr uchun). top=true — tepada soat strelkasi bo'ylab, false — pastda chapdan o'ngga o'qiladi
  function arcText(cx, text, r, top) {
    const ws = [...text].map((ch) => cx.measureText(ch).width); const total = ws.reduce((a, b) => a + b, 0) / r; let cum = 0;
    [...text].forEach((ch, i) => {
      const a = top ? -Math.PI / 2 - total / 2 + (cum + ws[i] / 2) / r : Math.PI / 2 + total / 2 - (cum + ws[i] / 2) / r;
      cx.save(); cx.translate(r * Math.cos(a), r * Math.sin(a)); cx.rotate(top ? a + Math.PI / 2 : a - Math.PI / 2); cx.fillText(ch, -ws[i] / 2, 0); cx.restore(); cum += ws[i];
    });
  }
  // Dumaloq muhr: "Xizmatlar kafolatlangan" (biroz qiyshaygan, haqiqiy muhrdek)
  function stamp(cx, x, y, year) {
    const ink = COL.accent;
    cx.save(); cx.translate(x, y); cx.rotate(-0.22); cx.globalAlpha = 0.92; cx.strokeStyle = ink; cx.fillStyle = ink;
    cx.lineWidth = 7; cx.beginPath(); cx.arc(0, 0, 140, 0, Math.PI * 2); cx.stroke();
    cx.lineWidth = 2.5; cx.beginPath(); cx.arc(0, 0, 105, 0, Math.PI * 2); cx.stroke();
    cx.font = `700 25px ${FONT}`; arcText(cx, 'REBOOT AUTOTUNING', 111, true);
    cx.font = `700 22px ${FONT}`; arcText(cx, `TOSHKENT  ★  ${year}`, 123, false);
    cx.textAlign = 'center'; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(-78, -34); cx.lineTo(78, -34); cx.moveTo(-78, 40); cx.lineTo(78, 40); cx.stroke();
    for (const [txt, base, size] of [['XIZMATLAR', -4, 30], ['KAFOLATLANGAN', 28, 24]]) {
      let s = size; cx.font = `800 ${s}px ${FONT}`; while (cx.measureText(txt).width > 170 && s > 12) { s -= 1; cx.font = `800 ${s}px ${FONT}`; }
      cx.fillText(txt, 0, base);
    }
    cx.font = `700 20px ${FONT}`; cx.fillText('★', 0, -45 + 3);
    cx.restore();
  }

  async function draw(j) {
    const W = 1080; const P = 64; const cv = document.createElement('canvas'); cv.width = W; const IW = W - 2 * P; const GAP = 36; const HW = (IW - GAP) / 2;
    const films = j.films ? j.films.map((x) => x.name) : [j.film_name].filter(Boolean);
    const cell = (k, v) => (v ? [bi(k), v] : null);
    // Qisqa maydonlar juft-juft (ikki ustun), uzunlari butun kenglikda
    const pairs = [[cell('war.car', [j.car, j.plate].filter(Boolean).join(' · ')), cell('war.work', j.tint_name)], [cell('war.film', films.join(', ')), cell('war.master', j.master_name)]]
      .map((p) => p.filter(Boolean)).filter((p) => p.length);
    const full = [];
    if (S.meta.warranty_price && j.revenue > 0) full.push([bi('war.price'), `${new Intl.NumberFormat('ru-RU').format(j.revenue)} сум / so'm`]);
    if (j.windows?.length) full.push([bi('win.title'), j.windows.map(winLine).join('; ')]);
    const terms = (S.meta.warranty_text || '').trim() || `${L('war.default', 'ru')}\n\n${L('war.default', 'uz')}`;
    cv.height = 10; let cx = cv.getContext('2d');
    cx.font = `600 36px ${FONT}`;
    const rowsDef = [...pairs.map((p) => ({ cells: p, w: p.length === 2 ? HW : IW })), ...full.map((f) => ({ cells: [f], w: IW }))]
      .map((r) => ({ ...r, lines: r.cells.map(([, v]) => wrap(cx, v, r.w)) }));
    const rowH = (r) => 36 + Math.max(...r.lines.map((l) => l.length)) * 44 + 24;
    cx.font = `400 29px ${FONT}`;
    const termLines = wrap(cx, terms, IW);
    const addr = (S.meta.studio_address || '').trim(); const addrW = IW - 300; const addrLines = addr ? wrap(cx, addr, addrW) : [];
    const bh = 56 + termLines.length * 40;
    const bottomH = Math.max(310, addrLines.length ? 64 + addrLines.length * 42 : 0);
    const H = 300 + rowsDef.reduce((a, r) => a + rowH(r), 0) + 20 + bh + 30 + bottomH + 110;
    cv.height = H; cx = cv.getContext('2d');
    cx.fillStyle = COL.bg; cx.fillRect(0, 0, W, H);
    cx.fillStyle = COL.accent; cx.fillRect(0, 0, W, 14);
    const logo = await loadImg('logo-192.png');
    if (logo) cx.drawImage(logo, P, 48, 110, 110);
    cx.fillStyle = COL.text; cx.font = `700 44px ${FONT}`; cx.fillText(BRAND, P + 136, 96);
    cx.fillStyle = COL.accent; cx.font = `700 32px ${FONT}`; cx.fillText(L('war.title', 'ru').toUpperCase(), P + 136, 138);
    cx.fillStyle = COL.text; cx.font = `600 26px ${FONT}`; cx.fillText(L('war.title', 'uz').toUpperCase(), P + 136, 174);
    cx.fillStyle = COL.mute; cx.font = `400 28px ${FONT}`;
    cx.fillText(`№ ${String(j.id).padStart(5, '0')}  ·  ${dmy(j.work_date)}`, P, 226);
    cx.fillStyle = COL.line; cx.fillRect(P, 250, IW, 2);
    let y = 300;
    rowsDef.forEach((r) => {
      r.cells.forEach(([k], c) => {
        const x = P + c * (HW + GAP);
        cx.fillStyle = COL.mute; cx.font = `400 25px ${FONT}`; cx.fillText(k.toUpperCase(), x, y);
        cx.fillStyle = COL.text; cx.font = `600 36px ${FONT}`;
        r.lines[c].forEach((l, n) => cx.fillText(l, x, y + 44 + n * 44));
      });
      y += rowH(r);
    });
    y += 20; cx.fillStyle = COL.card;
    cx.beginPath(); cx.roundRect ? cx.roundRect(P - 20, y, IW + 40, bh, 24) : cx.rect(P - 20, y, IW + 40, bh); cx.fill();
    cx.fillStyle = COL.text; cx.font = `400 29px ${FONT}`;
    termLines.forEach((l, n) => cx.fillText(l, P, y + 46 + n * 40));
    const by = y + bh + 30;
    if (addrLines.length) {
      const ay = by + 34; cx.fillStyle = COL.mute; cx.font = `400 25px ${FONT}`; cx.fillText(bi('war.addr').toUpperCase(), P, ay);
      cx.fillStyle = COL.text; cx.font = `600 31px ${FONT}`; addrLines.forEach((l, n) => cx.fillText(l, P, ay + 42 + n * 42));
    }
    stamp(cx, W - P - 150, by + bottomH / 2 + 4, String(j.work_date).slice(0, 4));
    cx.fillStyle = COL.mute; cx.font = `400 27px ${FONT}`; cx.textAlign = 'center';
    cx.fillText(L('war.thanks', 'ru'), W / 2, H - 70); cx.fillText(L('war.thanks', 'uz'), W / 2, H - 34); cx.textAlign = 'left';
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
    try { await api('PUT', '/settings', { warranty_text: f.elements.warranty_text.value.trim(), studio_address: f.elements.studio_address.value.trim(), studio_phone: f.elements.studio_phone.value.trim(), warranty_price: !!f.elements.warranty_price.checked }); await C.loadMeta(); T.toast(t('saved')); C.route(); } catch (e) { fail(e); }
  });
})(window.TINT);
