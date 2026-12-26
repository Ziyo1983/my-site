'use strict';
// Studiya QR-kodi: sozlamalarda kiritilgan havolani (Telegram/sayt) QR-kodga aylantirib,
// chop etish/ulashish uchun chiroyli karta (canvas) chiqaradi. qr.js'dagi generator ishlatiladi — tashqi xizmat yo'q.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, api, fail } = C;
  const { actions } = T;
  const BRAND = 'Reboot Autotuning';
  const COL = { bg: '#111317', text: '#f4f5f7', mute: '#9aa1ad', accent: '#ff5a1f' };
  const FONT = '-apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  const loadImg = (src) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });

  async function draw(url) {
    const enc = window.QR.encode(url);
    if (!enc) throw new Error('qr_too_long');
    const { size, modules } = enc;
    const W = 900; const QUIET = 2; const cellPx = Math.floor((W - 160) / (size + QUIET * 2));
    const qrPx = cellPx * (size + QUIET * 2);
    const cv = document.createElement('canvas'); cv.width = W; const H = qrPx + 420; cv.height = H;
    const cx = cv.getContext('2d');
    cx.fillStyle = COL.bg; cx.fillRect(0, 0, W, H);
    cx.fillStyle = COL.accent; cx.fillRect(0, 0, W, 14);
    const logo = await loadImg('logo-192.png');
    if (logo) cx.drawImage(logo, (W - 90) / 2, 46, 90, 90);
    cx.fillStyle = COL.text; cx.textAlign = 'center'; cx.font = '700 40px ' + FONT;
    cx.fillText(BRAND, W / 2, 174);
    // QR oq fonda (skanerlash uchun kerak — qora fonda emas)
    const qx = (W - qrPx) / 2; const qy = 210;
    cx.fillStyle = '#fff'; cx.fillRect(qx, qy, qrPx, qrPx);
    cx.fillStyle = '#000';
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) cx.fillRect(qx + (x + QUIET) * cellPx, qy + (y + QUIET) * cellPx, cellPx, cellPx);
    cx.fillStyle = COL.mute; cx.font = '400 28px ' + FONT;
    cx.fillText(t('qr.caption'), W / 2, qy + qrPx + 54);
    cx.fillStyle = COL.text; cx.font = '600 30px ' + FONT;
    cx.fillText(url.replace(/^https?:\/\//, ''), W / 2, qy + qrPx + 96);
    cx.textAlign = 'left';
    const blob = await new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('toBlob'))), 'image/png'));
    return blob;
  }

  let cur = null;
  actions['studio-qr'] = async () => {
    const url = S.meta.studio_qr_url; if (!url) return;
    let blob; try { blob = await draw(url); } catch (e) { return fail(e); }
    if (cur) URL.revokeObjectURL(cur);
    cur = URL.createObjectURL(blob);
    T.sheet(`<div class="sheet-head"><h2>${esc(t('qr.title'))}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>
      <div class="stack"><img class="war-img" alt="" src="${cur}">
      <div class="btn-row"><button class="btn primary" type="button" data-act="qr-share">${icon('send')} ${esc(t('qr.share'))}</button><a class="btn tint" href="${cur}" download="qr-studio.png">${icon('download')} ${esc(t('qr.save'))}</a></div>
      <p class="hint">${esc(t('qr.hint'))}</p></div>`);
  };
  // Telefonda umumiy "Ulashish" oynasi (Telegram va boshqalar); bo'lmasa — "Yuklab olish" tugmasi bilan saqlanadi
  actions['qr-share'] = async () => {
    if (!cur) return;
    try {
      const resp = await fetch(cur); const blob = await resp.blob();
      const file = new File([blob], 'qr-studio.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: BRAND });
      else T.toast(t('qr.noshare'));
    } catch (e) { if (e?.name !== 'AbortError') T.toast(t('qr.noshare')); }
  };
})(window.TINT);
