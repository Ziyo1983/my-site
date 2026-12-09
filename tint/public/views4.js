'use strict';
// Ekranlar (4-qism): Ratsiya — bosib turib gapirasan, qo'yib yuborasan, xabar hammaga ketadi.
// Xabarlar serverda faqat xotirada ~10 daqiqa turadi va saqlanmaydi.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core; const { S, $, $$, setView, pageHead, busy } = C;

  const supported = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  // Avval mp4 (AAC): iPhone ham, Android ham ijro etadi; webm — faqat zaxira
  const pickMime = () => ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
  const mmss = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const hhmm = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  async function apiRaw(path, blob, query) {
    let res;
    try { res = await fetch('/api' + path + (query || ''), { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(25000), headers: { 'Content-Type': blob.type || 'application/octet-stream', 'X-Requested-With': 'tint' }, body: blob }); } catch { throw new C.ApiError('network', {}, 0); }
    let data = {}; try { data = await res.json(); } catch { /* json emas */ }
    if (!res.ok) throw new C.ApiError(data.error || 'server_error', data, res.status);
    return data;
  }

  /* ---- holat (ekran ochiq bo'lgan vaqt uchun) ---- */
  const R = { msgs: [], maxDur: 60, stream: null, rec: null, chunks: [], t0: 0, tick: 0, holding: false, cancelled: false, poll: 0, audio: null, unlocked: false, queue: [], playing: null, failed: new Set(), denied: false, uploads: 0, again: false };
  const live = () => location.hash.split('?')[0] === '#/radio' && !!$('#ptt');

  // iOS: ovoz faqat foydalanuvchi bosganidan keyin "ochiladi" — jim blob bilan ochib qo'yamiz (keyin avtomatik ijro mumkin)
  const silentWav = () => { const n = 800; const b = new Uint8Array(44 + n * 2); const dv = new DataView(b.buffer); const w = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 16000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
    return new Blob([b], { type: 'audio/wav' }); };
  function unlock() {
    if (R.unlocked) return; R.unlocked = true;
    R.audio = R.audio || new Audio(); const u = URL.createObjectURL(silentWav()); R.audio.src = u; R.audio.play().catch((err) => { if (err && err.name === 'NotAllowedError') R.unlocked = false; /* AbortError (keyingi ijro boshlandi) — ochilganini bildiradi */ }).finally(() => setTimeout(() => URL.revokeObjectURL(u), 500));
  }

  /* ---- ro'yxat ---- */
  const rowHtml = (m) => `<button class="row radio-row${R.playing === m.id ? ' playing' : ''}" data-act="radio-play" data-id="${m.id}">
    <span class="avatar">${esc(T.initials(m.from_name))}</span>
    <div class="row-main"><b>${esc(m.mine ? t('radio.me') : m.from_name)}</b>${!m.mine && !m.heard ? `<span class="badge red">${esc(t('radio.new'))}</span>` : ''}<div class="row-sub">${esc(hhmm(m.at))} · ${esc(mmss(m.dur))}</div></div>
    <span class="radio-play">${icon(R.playing === m.id ? 'mic' : 'play')}</span></button>`;
  const renderList = () => {
    const box = $('#radio-list'); if (!box) return;
    box.innerHTML = R.msgs.length ? `<div class="list">${R.msgs.slice().reverse().map(rowHtml).join('')}</div>` : `<div class="empty">${icon('mic')}<p>${esc(t('radio.empty'))}</p></div>`;
  };

  /* ---- ijro ---- */
  async function playId(id) {
    R.audio = R.audio || new Audio();
    const a = R.audio; a.pause();
    let url;
    try {
      const res = await fetch('/api/radio/' + id, { credentials: 'same-origin' });
      if (!res.ok) { T.toast(t('radio.gone'), 'err'); await refresh(); return playNext(); }
      url = URL.createObjectURL(await res.blob());
    } catch { return playNext(); }
    dropStream(); // iPhone: ijrodan keyin eski mikrofon oqimi jim bo'lib qolishi mumkin
    R.playing = id; const m = R.msgs.find((x) => x.id === id); if (m) m.heard = true; renderList(); C.pollPending?.();
    a.src = url;
    const done = () => { URL.revokeObjectURL(url); a.onended = a.onerror = null; R.playing = null; renderList(); playNext(); };
    a.onended = done; a.onerror = done;
    try { await a.play(); } catch (err) { // brauzer ovozga ruxsat bermadi — keyingi bosishda qayta ochiladi, xabar ro'yxatda qoladi
      URL.revokeObjectURL(url); a.onended = a.onerror = null; R.playing = null; if (err && err.name === 'NotAllowedError') { R.unlocked = false; T.toast(t('radio.tap')); } renderList(); }
  }
  function playNext() { if (R.playing || R.holding) return; const id = R.queue.shift(); if (id) playId(id); }
  const enqueue = (id) => { if (!R.queue.includes(id) && R.playing !== id) R.queue.push(id); playNext(); };

  const autoOn = () => C.store.get('radioAuto') !== '0'; // "yangi xabar kelsa o'zi o'ynasin" (standart: yoqiq)
  async function refresh() {
    if (!S.user) return stopAll();
    if (R.refreshing) { R.again = true; return; } R.refreshing = true;
    try {
      const r = await C.api('GET', '/radio'); R.maxDur = r.max_dur_s || 60; R.msgs = r.messages;
      $$('.radio-fab').forEach((a) => a.classList.toggle('badge-dot', R.msgs.some((m) => !m.mine && !m.heard)));
      // Ilova ochiq bo'lsa — qaysi ekranda bo'lmasin — eshitilmagan xabar darrov o'ynaydi (tartib bilan)
      if (R.unlocked && autoOn()) for (const m of R.msgs) if (!m.mine && !m.heard && !R.failed.has(m.id)) enqueue(m.id);
      if (!R.playing) renderList();
    } catch { /* keyingi safar */ } finally { R.refreshing = false; if (R.again) { R.again = false; setTimeout(refresh, 0); } }
  }
  function startPolling() {
    clearInterval(R.poll);
    R.poll = setInterval(() => { if (!document.hidden) refresh(); }, 2500);
    refresh();
  }
  const dropStream = () => { if (R.stream) { R.stream.getTracks().forEach((x) => x.stop()); R.stream = null; } };
  // Ekrandan chiqilganda faqat mikrofon bo'shatiladi (ijro va qabul davom etadi)
  function leaveScreen() {
    clearInterval(R.tick);
    if (R.rec && R.rec.state !== 'inactive') { R.cancelled = true; try { R.rec.stop(); } catch { /* yopilgan */ } }
    R.holding = false;
    if (R.stream) { R.stream.getTracks().forEach((x) => x.stop()); R.stream = null; } // mikrofon ko'rsatkichi o'chadi
  }
  function stopAll() { // chiqish (logout)
    clearInterval(R.poll); R.poll = 0; R.queue = []; R.msgs = []; R.failed.clear(); leaveScreen();
    if (R.audio) { R.audio.pause(); R.playing = null; }
  }

  /* ---- yozish ---- */
  const ptt = () => $('#ptt');
  const setPtt = (state, extra = '') => {
    const b = ptt(); if (!b) return; b.classList.toggle('rec', state === 'rec'); b.classList.toggle('cancel', state === 'cancel');
    $('.ptt-label', b).textContent = state === 'rec' ? t('radio.release') : state === 'cancel' ? t('radio.release_cancel') : state === 'send' ? t('radio.sending') : t('radio.hold');
    const tm = $('#ptt-time'); if (tm) tm.textContent = extra;
  };
  async function pressStart(e) {
    if (R.holding) return; R.holding = true; R.cancelled = false; unlock();
    const b = ptt(); try { b.setPointerCapture(e.pointerId); } catch { /* ba'zi brauzerlarda yo'q */ }
    R.cx = e.clientX; R.cy = e.clientY; R.q = false; R.audio && R.audio.pause(); if (R.playing) { R.playing = null; renderList(); }
    try {
      const tr = R.stream && R.stream.getAudioTracks()[0];
      if (R.stream && (!tr || tr.readyState !== 'live' || tr.muted)) dropStream(); // o'lik/jim oqim — yangisini olamiz
      if (!R.stream) {
        const first = !R.stream; R.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (first && !R.holding) return; // ruxsat oynasi chiqdi, barmoq allaqachon qo'yib yuborilgan
      }
    } catch (err) { R.holding = false; R.denied = true; setPtt('idle'); const n = $('#radio-note'); if (n) n.innerHTML = esc(t('radio.mic_denied')); return; }
    if (!R.holding) return;
    const mime = pickMime(); R.chunks = [];
    try { R.rec = new MediaRecorder(R.stream, mime ? { mimeType: mime } : undefined); } catch { R.holding = false; setPtt('idle'); return T.toast(t('radio.unsupported'), 'err'); }
    R.rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) R.chunks.push(ev.data); };
    R.rec.onstop = onStopped; R.t0 = Date.now(); R.rec.start();
    if (navigator.vibrate) navigator.vibrate(15);
    setPtt('rec', '0:00'); clearInterval(R.tick);
    R.tick = setInterval(() => { const d = Date.now() - R.t0; const tm = $('#ptt-time'); if (tm) tm.textContent = mmss(d); if (d >= R.maxDur * 1000) pressEnd(); }, 200);
  }
  function pressMove(e) { // barmoqni tugmadan uzoqqa surish = bekor qilish
    if (!R.holding || !R.rec) return; const far = Math.hypot(e.clientX - R.cx, e.clientY - R.cy) > 110;
    if (far !== R.cancelled) { R.cancelled = far; setPtt(far ? 'cancel' : 'rec', mmss(Date.now() - R.t0)); }
  }
  function pressEnd() {
    if (!R.holding) return; R.holding = false; clearInterval(R.tick);
    if (R.rec && R.rec.state === 'recording') { try { R.rec.stop(); } catch { /* yopilgan */ } } else setPtt('idle');
  }
  async function onStopped() {
    const dur = Date.now() - R.t0; const type = (R.rec && R.rec.mimeType) || 'audio/mp4'; const blob = new Blob(R.chunks, { type }); R.chunks = []; R.rec = null;
    if (R.cancelled) { setPtt('idle'); playNext(); return T.toast(t('radio.cancelled')); }
    if (dur >= 500 && blob.size < 600) { dropStream(); setPtt('idle'); playNext(); return T.toast(t('radio.rec_fail'), 'err'); } // mikrofon jim bo'lgan — keyingi bosishda yangisi olinadi
    if (dur < 500 || !blob.size) { setPtt('idle'); playNext(); return T.toast(t('radio.too_short')); }
    R.uploads += 1; showUploading(); playNext();
    try {
      try { await apiRaw('/radio', blob, `?dur=${dur}`); }
      catch (e) { if (e.code !== 'network') throw e; await new Promise((r) => setTimeout(r, 1200)); await apiRaw('/radio', blob, `?dur=${dur}`); } // tarmoq uzilsa — bir marta qayta
      T.toast(t('radio.sent'));
    } catch (e) { C.fail(e); }
    finally { R.uploads -= 1; showUploading(); R.again = true; refresh(); }
  }
  const showUploading = () => { if (!R.holding && !R.rec) { const tm = $('#ptt-time'); if (tm) tm.textContent = R.uploads > 0 ? t('radio.sending') : ''; } };

  /* ---- ekran ---- */
  async function vRadio(seq) {
    leaveScreen(); R.denied = false;
    const ok = supported();
    setView(seq, `${pageHead(t('nav.radio'))}
      <p class="hint in0">${esc(t('radio.hint'))}</p>
      <div class="group"><label class="frow"><span>${esc(t('radio.auto'))}</span>${C.sw('radio_auto', autoOn())}</label></div>
      ${ok ? `<section class="ptt-wrap"><button type="button" class="ptt" id="ptt" aria-label="${esc(t('radio.hold'))}">${icon('mic')}<span class="ptt-label">${esc(t('radio.hold'))}</span></button><p class="ptt-time" id="ptt-time" aria-live="polite"></p><p class="hint" id="radio-note"></p></section>`
        : `<div class="empty">${icon('mic')}<p>${esc(t('radio.unsupported'))}</p></div>`}
      <div id="radio-list"></div>`);
    if (!ok) return;
    const b = ptt();
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); pressStart(e); });
    b.addEventListener('pointermove', pressMove);
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, pressEnd);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    renderList(); await refresh();
  }
  Object.assign(C.ROUTES, { radio: vRadio });
  T.actions['radio-play'] = (el) => { unlock(); R.queue = []; playId(el.dataset.id); };
  window.addEventListener('hashchange', () => { if (location.hash.split('?')[0] !== '#/radio') leaveScreen(); });
  document.addEventListener('change', (e) => { if (e.target.name === 'radio_auto') { C.store.set('radioAuto', e.target.checked ? '1' : '0'); if (e.target.checked) refresh(); } });
  // Brauzer ovozni faqat bir marta bosilgandan keyin ruxsat qiladi: ilova ochilgach ekranning istalgan joyiga birinchi tegish yetarli
  document.addEventListener('pointerdown', () => { if (!R.unlocked) { unlock(); setTimeout(refresh, 300); } }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  // Kirgandan keyin qabul doim ishlab turadi (har qanday ekranda)
  const prevEnter = T.onEnter; T.onEnter = async () => { try { await prevEnter?.(); } finally { startPolling(); } };
})(window.TINT);
