'use strict';
// Ekranlar: bosh sahifa, ishlar, yangi ish, ombor, hisobotlar, ustalar, sozlamalar, jurnal, profil.
(function (T) {
  const { t, esc, icon } = T;
  const C = T.core;
  const { S, api, fail, $, $$, setView, stale, rangeBar, qs, autoGroup, chartRow, curSwitch, pageHead, kv, stat, lowBanner, opts, fd, frow, sw, share, busy, isOwner, isStaff, hasPartner, mineL, otherL } = C;
  const actions = {}; const forms = {};
  T.actions = actions; T.forms = forms;

  /* =================== BOSH SAHIFA =================== */
  async function vHome(seq) {
    return isStaff() ? homeOwner(seq) : homeMaster(seq);
  }

  let HOME = null; // oxirgi yuklangan hisobot (tafsilot oynasi uchun)
  async function homeOwner(seq) {
    const g = autoGroup();
    const [sum, ser] = await Promise.all([api('GET', `/summary?${qs()}`), api('GET', `/series?${qs()}&group=${g}`)]);
    const tt = sum.totals; HOME = sum;
    const rows = ser.series.map((r) => chartRow(r, g));
    const lowN = sum.stock.low.length;
    const cards = [
      stat({ act: 'revenue', icon: 'coins', label: t('s.revenue'), value: T.money(tt.revenue), sub: esc(t('s.avg', { v: T.money(tt.cars ? Math.round(tt.revenue / tt.cars) : 0) })), tone: 'blue' }),
      stat({ act: 'expenses', icon: 'minus', label: t('s.expenses'), value: T.money(tt.expenses), sub: esc(t('s.exp_split', { f: T.money(tt.film_cost), o: T.money(tt.other_expenses) })), tone: 'orange' }),
      stat({ act: 'net', icon: 'trend', label: t('s.net'), value: T.money(tt.net_profit), cls: T.cls(tt.net_profit), sub: esc(t('s.net_sub')), tone: 'green hero' }),
      stat({ act: 'owner', icon: 'shield', label: mineL('s.owner'), value: T.money(tt.owner_share), cls: T.cls(tt.owner_share), sub: esc(t('s.of_net', { p: share(tt.owner_share, tt.net_profit) })), tone: 'indigo' }),
      ...(hasPartner() ? [stat({ act: 'other', icon: 'user', label: otherL(), value: T.money(tt.other_share), cls: T.cls(tt.other_share), sub: esc(t('s.of_net', { p: share(tt.other_share, tt.net_profit) })), tone: 'orange' })] : []),
      stat({ act: 'master', icon: 'user', label: t('s.master'), value: T.money(tt.master_share), sub: esc(t('s.of_net', { p: share(tt.master_share, tt.net_profit) })), tone: 'purple' }),
      stat({ act: 'stock', icon: 'stock', label: t('s.stock'), value: T.meters(sum.stock.total_m), sub: esc(t('s.stock_sub', { r: T.num(sum.stock.rolls, 1), v: T.money(sum.stock.value) })) + (lowN ? ` · <span class="neg">${esc(t('s.low_n', { n: lowN }))}</span>` : ''), tone: lowN ? 'red' : 'teal' }),
      stat({ act: 'cars', icon: 'car', label: t('s.cars'), value: T.num(tt.cars), sub: esc(t('s.film_used', { m: T.meters(tt.film_m) })), tone: 'gray' }),
    ].join('');
    const byMaster = sum.by_master.length ? `<section class="card"><h2>${esc(t('h.by_master'))}</h2><ul class="plain">${sum.by_master.map((m) => `<li class="mrow tap" role="button" tabindex="0" data-act="home-master" data-id="${m.id}"><span class="avatar">${esc(T.initials(m.name))}</span><div><b>${esc(m.name)}</b><small>${esc(t('s.cars_rev', { n: m.cars, r: T.money(m.revenue) }))}</small></div><div class="r"><b>${esc(T.money(m.master_share))}</b><small>${esc(t('s.owner_part', { v: T.money(m.owner_share) }))}</small></div></li>`).join('')}</ul></section>` : '';
    setView(seq, `${pageHead(t('home.title'), curSwitch(), t('hello', { name: S.user.full_name }))}
      <div class="searchbar" id="home-cl-search">${icon('search')}<input type="search" id="home-cl-q" placeholder="${esc(t('h.find_client'))}" autocomplete="off"></div><div id="home-cl-results"></div>
      ${rangeBar()}${lowBanner(sum.stock.low)}
      <section class="stats">${cards}</section>
      <section class="card"><h2>${esc(t('h.dynamics'))}</h2>${T.barChart(rows, [{ key: 'revenue', label: t('s.revenue'), color: 'var(--c-rev)' }, { key: 'net_profit', label: t('s.net'), color: 'var(--c-net)' }])}</section>
      <div class="grid2"><section class="card tap" role="button" tabindex="0" data-act="home-detail" data-k="split"><h2>${esc(t('h.split'))}</h2>${T.donut([{ label: mineL('s.owner'), value: tt.owner_share, color: 'var(--c-owner)' }, ...(hasPartner() ? [{ label: otherL(), value: tt.other_share, color: 'var(--c-partner)' }] : []), { label: t('s.master'), value: tt.master_share, color: 'var(--c-master)' }], t('s.net'))}</section>
      <section class="card tap" role="button" tabindex="0" data-act="home-detail" data-k="film"><h2>${esc(t('h.film_use'))}</h2>${T.hbars(sum.by_film.map((f) => ({ label: f.name, value: f.film_m, text: `${T.meters(f.film_m)} · ${T.money(f.film_cost)}` })))}</section></div>${byMaster}`);
  }

  async function homeMaster(seq) {
    const td = S.meta.today; const ms = td.slice(0, 8) + '01';
    const [sum, jobs, ser, po] = await Promise.all([api('GET', `/summary?from=${ms}&to=${td}`), api('GET', `/jobs?from=${ms}&to=${td}&limit=5`), api('GET', `/series?from=${ms}&to=${td}&group=day`), api('GET', '/payouts').catch(() => null)]);
    const card = (title, x, hero, k) => `<button type="button" class="stat tap big ${hero ? 'hero green' : 'blue'}" data-act="home-detail" data-k="${k}"><p class="stat-l">${esc(title)}</p><p class="stat-v">${esc(T.money(x.master_share))}</p><p class="stat-s">${esc(t('m.line', { n: x.cars, m: T.meters(x.film_m) }))}</p><p class="stat-s">${esc(t('m.line2', { r: T.money(x.revenue) }))}</p></button>`;
    const rows = ser.series.map((r) => chartRow(r, 'day'));
    setView(seq, `${pageHead(t('home.title'), curSwitch(), t('hello', { name: S.user.full_name }))}${lowBanner(sum.films_low)}
      <section class="stats two">${card(t('m.today'), sum.today, true, 'm_today')}${card(t('m.month'), sum.month, false, 'm_month')}</section>
      <a class="btn primary big" href="#/add">${icon('plus')} ${esc(t('add.title'))}</a>
      <a class="row card-row" href="#/debts"><span class="row-ic">${icon('coins')}</span><div class="row-main"><b>${esc(t('nav.debts'))}</b><div class="row-sub">${esc(t('more.debts_m'))}</div></div>${icon('chevron', 'chev')}</a>
      ${po ? `<a class="row card-row" href="#/payouts"><span class="row-ic">${icon('coins')}</span><div class="row-main"><b>${esc(t('po.balance'))}</b><div class="row-sub">${esc(t('po.mine'))}</div></div><div class="row-r"><b class="${po.balance < 0 ? 'neg' : ''}">${esc(T.money(po.balance))}</b></div></a>` : ''}
      <a class="row card-row" href="#/defects"><span class="row-ic">${icon('alert')}</span><div class="row-main"><b>${esc(t('nav.defects'))}</b><div class="row-sub">${esc(t('more.defects_m'))}</div></div>${icon('chevron', 'chev')}</a>
      <section class="card"><h2>${esc(t('m.chart'))}</h2>${T.barChart(rows, [{ key: 'master_share', label: t('m.earned'), color: 'var(--c-net)' }], { height: 180 })}</section>
      <section class="card"><div class="card-head"><h2>${esc(t('m.recent'))}</h2><a href="#/jobs" class="link">${esc(t('all'))}</a></div>${jobs.jobs.length ? `<div class="list">${jobs.jobs.map(jobRow).join('')}</div>` : `<div class="empty small">${esc(t('empty.jobs'))}</div>`}</section>`);
    jobs.jobs.forEach((j) => S.jobs.set(j.id, j));
  }

  /* ----- Bosh sahifa kartalari: bosilganda tafsilot (jami + ishlar bo'yicha) ----- */
  // val — har bir ishdagi mos qiymat; head — oyna tepasidagi jami qatorlar
  const payRows = (sum) => ((sum && sum.by_pay) || []).map((r) => kv(esc(t('pay.' + r.method)), esc(T.money(r.revenue)))).join('');
  const DETAIL = {
    revenue: { title: () => t('s.revenue'), val: (j) => j.revenue, head: (tt, sum) => kv(t('s.cars'), esc(T.num(tt.cars))) + `<div class="kv"><span>${esc(t('s.avg', { v: T.money(tt.cars ? Math.round(tt.revenue / tt.cars) : 0) }))}</span></div>` + kv(t('total'), esc(T.money(tt.revenue)), 'strong') + payRows(sum) },
    expenses: { title: () => t('s.expenses'), val: (j) => j.film_cost + j.other_expenses, sub: (j) => `${t('r.film_cost')}: ${T.money(j.film_cost)}${j.other_expenses ? ` · ${t('r.other')}: ${T.money(j.other_expenses)}` : ''}`, head: (tt) => kv(t('r.film_cost'), esc(T.money(tt.film_cost))) + kv(t('r.other'), esc(T.money(tt.other_expenses))) + kv(t('total'), esc(T.money(tt.expenses)), 'strong') },
    net: { title: () => t('s.net'), val: (j) => j.net_profit, head: (tt) => kv(t('r.revenue'), esc(T.money(tt.revenue))) + kv(`− ${t('r.film_cost')}`, esc(T.money(tt.film_cost))) + kv(`− ${t('r.other')}`, esc(T.money(tt.other_expenses))) + kv(t('s.net'), esc(T.money(tt.net_profit)), 'strong ' + T.cls(tt.net_profit)) },
    owner: { title: () => mineL('s.owner'), val: (j) => j.owner_share, head: (tt) => kv(mineL('s.owner'), esc(T.money(tt.owner_share)), 'strong') + kv(t('s.net'), esc(T.money(tt.net_profit))) + kv('%', esc(share(tt.owner_share, tt.net_profit))) },
    other: { title: () => otherL(), val: (j) => j.other_share, head: (tt) => kv(otherL(), esc(T.money(tt.other_share)), 'strong') + kv(t('s.net'), esc(T.money(tt.net_profit))) + kv('%', esc(share(tt.other_share, tt.net_profit))) },
    master: { title: () => t('s.master'), val: (j) => j.master_share, head: (tt, sum) => (sum.by_master || []).map((m) => kv(esc(m.name), esc(T.money(m.master_share)))).join('') + kv(t('total'), esc(T.money(tt.master_share)), 'strong') },
    cars: { title: () => t('s.cars'), val: (j) => j.revenue, head: (tt) => kv(t('s.cars'), esc(T.num(tt.cars)), 'strong') + kv(t('r.film_used'), esc(T.meters(tt.film_m))) },
    film: { title: () => t('h.film_use'), val: (j) => j.film_m, fmt: (v) => T.meters(v), sub: (j) => j.film_name, head: (tt, sum) => (sum.by_film || []).map((f) => kv(esc(f.name), `${esc(T.meters(f.film_m))} <small>· ${esc(T.money(f.film_cost))}</small>`)).join('') + kv(t('total'), esc(T.meters(tt.film_m)), 'strong') },
    split: { title: () => t('h.split'), val: (j) => j.net_profit, head: (tt) => kv(mineL('s.owner'), esc(T.money(tt.owner_share)) + ` <small>· ${esc(share(tt.owner_share, tt.net_profit))}</small>`) + (hasPartner() ? kv(otherL(), esc(T.money(tt.other_share)) + ` <small>· ${esc(share(tt.other_share, tt.net_profit))}</small>`) : '') + kv(t('s.master'), esc(T.money(tt.master_share)) + ` <small>· ${esc(share(tt.master_share, tt.net_profit))}</small>`) + kv(t('s.net'), esc(T.money(tt.net_profit)), 'strong') },
    m_today: { title: () => t('m.today'), val: (j) => j.master_share, mine: 'today' },
    m_month: { title: () => t('m.month'), val: (j) => j.master_share, mine: 'month' },
  };
  function detailRow(j, d) {
    S.jobs.set(j.id, j);
    const v = d.val(j); const rev = j.kind === 'reversal';
    const sub = d.sub ? d.sub(j) : `${j.tint_name} · ${j.film_name}`;
    return `<button class="row job${rev ? ' rev' : ''}${j.reversed ? ' voided' : ''}" data-act="job" data-id="${j.id}">${j.photo_id ? `<img class="thumb" loading="lazy" alt="" src="/api/job-photos/${j.photo_id}">` : ''}<div class="row-main"><b>${esc(j.car || `${t('job.title')} #${j.id}`)}</b>${j.plate ? `<span class="plate">${esc(j.plate)}</span>` : ''}${rev ? `<span class="badge red">${esc(t('b.reversal'))}</span>` : ''}${j.reversed ? `<span class="badge gray">${esc(t('b.reversed'))}</span>` : ''}
      <div class="row-sub">${esc(T.date(j.work_date))} · ${esc(sub)}${isStaff() && j.master_name ? ` · ${esc(j.master_name)}` : ''}</div></div>
      <div class="row-r"><b class="${d.fmt ? '' : T.cls(v)}">${esc(d.fmt ? d.fmt(v) : T.money(v))}</b></div></button>`;
  }
  actions['home-detail'] = async (el) => {
    const k = el.dataset.k;
    if (k === 'stock') { location.hash = '#/stock'; return; } // ombor — alohida ekran
    const d = DETAIL[k]; if (!d) return;
    const td = S.meta.today;
    const from = d.mine === 'today' ? td : d.mine === 'month' ? td.slice(0, 8) + '01' : S.range.from;
    const to = d.mine ? td : S.range.to;
    const head = `<div class="sheet-head"><h2>${esc(d.title())}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>`;
    const sheet = T.sheet(`${head}<div class="loading"><i></i></div>`);
    let r;
    try { r = await api('GET', `/jobs?from=${from}&to=${to}&limit=100`); } catch (e) { T.closeSheet(sheet); return fail(e); }
    const tt = HOME?.totals;
    const top = d.head && tt && !d.mine ? `<div class="group kvs">${d.head(tt, HOME)}</div>` : '';
    const list = r.jobs.length ? `<div class="list">${r.jobs.map((j) => detailRow(j, d)).join('')}</div>` : `<div class="empty small">${esc(t('d.empty'))}</div>`;
    const more = r.has_more ? `<p class="hint">${esc(t('d.more', { n: r.jobs.length }))}</p>` : '';
    const body = `${head}<p class="hint in0">${esc(T.date(from))} — ${esc(T.date(to))}</p>${top}<h3 class="date-head">${esc(t('d.by_job'))}</h3>${list}${more}<button class="btn tint" data-act="detail-jobs" type="button">${esc(t('d.all_jobs'))}</button>`;
    const box = sheet.querySelector('.sheet'); if (!box) return; // pastga surilgan bo'lsa (yopilgan) — hech narsa qilmaymiz
    box.innerHTML = `<div class="sheet-grab"></div>${body}`;
  };
  // Ishdan keyin mijozga tayyor xabar: SMS (matn bilan) yoki Telegram (matn nusxalanadi, chat ochiladi)
  actions['client-msg'] = (el) => {
    const j = S.jobs.get(Number(el.dataset.id)); if (!j || !j.client_phone) return;
    const txt = (S.meta.thanks || t('msg.default')) + (S.meta.review_url ? `\n\n${t('msg.review')} ${S.meta.review_url}` : '');
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('msg.title'))}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>
      <div class="stack"><p class="hint in0">${esc(j.client_name || j.client_phone)}</p><div class="group"><p class="note-text msg-text">${esc(txt)}</p></div>
      <div class="btn-row"><a class="btn primary" data-act="msg-sent" data-id="${j.id}" href="sms:${esc(j.client_phone)}?&body=${encodeURIComponent(txt)}">${esc(t('msg.sms'))}</a>
      <a class="btn tint" data-act="msg-copy" data-id="${j.id}" data-txt="${esc(txt)}" href="https://t.me/${esc(j.client_tg || j.client_phone)}" target="_blank" rel="noopener">${esc(t('msg.tg'))}</a></div>
      <p class="hint">${esc(t('msg.hint'))}</p></div>`);
  };
  actions['msg-sent'] = (el) => { T.markSent?.(Number(el.dataset.id), 'message'); return 'native'; };
  actions['msg-copy'] = (el) => { if (el.dataset.id) T.markSent?.(Number(el.dataset.id), 'message'); try { navigator.clipboard?.writeText(el.dataset.txt); T.toast(t('msg.copied')); } catch { /* nusxalab bo'lmasa — matn ekranda turibdi */ } return 'native'; };
  actions['detail-jobs'] = () => { T.closeSheet(); location.hash = '#/jobs'; };
  actions['home-master'] = (el) => { S.jobMaster = String(el.dataset.id); location.hash = '#/jobs'; };
  // Klaviatura bilan ham ochiladi (role=button bo'lgan kartalar)
  document.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches?.('[role=button][data-act]')) return;
    e.preventDefault(); e.target.click();
  });

  /* =================== ISHLAR RO'YXATI =================== */
  const WIN_KEYS = ['windshield', 'front_left', 'front_right', 'rear_left', 'rear_right', 'rear_window', 'sunroof', 'hood', 'roof', 'trunk', 'bumper_front', 'bumper_rear', 'fender_left', 'fender_right', 'door_fl', 'door_fr', 'door_rl', 'door_rr', 'mirrors', 'headlights', 'sills', 'other'];
  // Eni × bo'yi — har qanday yozuv qabul qilinadi: "150×50", "1,5 x 0,5", "130 на 90", "1.3м 0.9м", "1300x900 мm", "130 90".
  // Birlik yozilsa (м, см, мм) — o'sha; yozilmasa: ikkala son 10 dan kichik — metr, biror son 400 dan katta — millimetr, aks holda santimetr.
  function parseSize(s) {
    const str = String(s || '').toLowerCase().replace(/,/g, '.');
    const re = /(\d+(?:\.\d+)?)\s*(мм|mm|см|sm|cm|м|m)?/g; const nums = []; let m;
    while ((m = re.exec(str))) nums.push({ v: Number(m[1]), u: m[2] ? (/^(мм|mm)$/.test(m[2]) ? 'mm' : /^(м|m)$/.test(m[2]) ? 'm' : 'cm') : '' });
    if (nums.length !== 2 || !nums.every((n) => n.v > 0)) return null;
    const unit = nums[0].u || nums[1].u; // bitta songa birlik yozilgan bo'lsa — ikkinchisiga ham shu
    const conv = (n) => { const u = n.u || (unit === 'm' && n.v >= 10 ? 'cm' : unit); return u === 'm' ? n.v * 100 : u === 'mm' ? n.v / 10 : n.v; }; // "1.3 м × 90" — 90 sm
    let [w, h] = nums.map(conv);
    if (!unit) { if (nums[0].v < 10 && nums[1].v < 10) { w *= 100; h *= 100; } else if (nums[0].v > 400 || nums[1].v > 400) { w /= 10; h /= 10; } }
    w = Math.round(w * 10) / 10; h = Math.round(h * 10) / 10;
    return w > 0 && h > 0 ? [w, h] : null;
  }
  T.parseSize = parseSize;
  const winText = (w) => `${t('win.' + w.key)}${w.w_cm ? ` — ${T.num(w.w_cm, 1)}×${T.num(w.h_cm, 1)} ${t('u.cm')}` : ''}${w.vlt ? ` · ${w.vlt}%` : ''}`;
  // Ro'yxatda oynalar bitta qisqa qator: "Oynalar: 6 · 3,2 kv.m" (to'liq ro'yxat — ish kartochkasida)
  function winSum(j) {
    const n = j.windows?.length || 0; if (!n) return '';
    const a = j.windows.reduce((s, w) => s + (w.w_cm && w.h_cm ? w.w_cm * w.h_cm : 0), 0) / 10000;
    return a > 0 ? t('win.sum', { n, a: T.num(a, 2), u: t('win.sqm') }) : t('win.sum_n', { n });
  }
  function jobRow(j) {
    S.jobs.set(j.id, j);
    const rev = j.kind === 'reversal';
    const amount = isStaff() ? j.net_profit : j.master_share;
    const sum = rev ? '' : winSum(j);
    const due = j.warranty_due ? `<span class="badge red send-due">${esc(t('send.badge'))}</span>` : '';
    const row = `<button class="row job${rev ? ' rev' : ''}${j.reversed ? ' voided' : ''}" data-act="job" data-id="${j.id}">${j.photo_id ? `<img class="thumb" loading="lazy" alt="" src="/api/job-photos/${j.photo_id}">` : ''}<div class="row-main"><b>${esc(j.car || `${t('job.title')} #${j.id}`)}</b>${j.plate ? `<span class="plate">${esc(j.plate)}</span>` : ''}${rev ? `<span class="badge red">${esc(t('b.reversal'))}</span>` : ''}${j.reversed ? `<span class="badge gray">${esc(t('b.reversed'))}</span>` : ''}${due}
      <div class="row-sub">${esc(j.tint_name)} · ${esc(j.film_name)} · ${esc(T.meters(j.film_m))}${isStaff() ? ` · ${esc(j.master_name)}` : ''}</div>${sum ? `<div class="row-wins">${esc(sum)}</div>` : ''}${j.note && !rev ? `<div class="row-note">${esc(j.note)}</div>` : ''}</div>
      <div class="row-r"><b class="${T.cls(amount)}">${esc(T.money(amount))}</b><small>${esc(T.money(j.revenue))}</small></div></button>`;
    // Egasi: yozuvni chapga surib "O'chirish" tugmasini ochadi (iPhone'dagidek)
    return isOwner() ? `<div class="swipe"><button type="button" class="swipe-del" data-act="delete-ask" data-id="${j.id}" tabindex="-1">${icon('trash')}<span>${esc(t('job.delete'))}</span></button>${row}</div>` : row;
  }

  /* ----- Svayp: chapga surish → "O'chirish" (faqat egasi). Sichqoncha bilan ham ishlaydi. ----- */
  const SWP = 88; // .swipe-del eni (px), CSS bilan bir xil
  let swp = null; let swNoClick = 0;
  function swSet(box, x, anim) {
    const r = box.querySelector(':scope > .row'); if (!r) return;
    r.style.transition = anim ? '' : 'none'; r.style.transform = x ? `translateX(${x}px)` : '';
    if (x < 0) box.classList.add('reveal');
    else setTimeout(() => { if (!box.classList.contains('open') && !(swp && swp.box === box)) box.classList.remove('reveal'); }, 260);
  }
  function swClose(except) { for (const b of document.querySelectorAll('.swipe.open')) if (b !== except) { b.classList.remove('open'); swSet(b, 0, true); } }
  document.addEventListener('pointerdown', (e) => {
    const box = e.target.closest?.('.swipe');
    if (!box) { swClose(); return; }
    if (e.target.closest('.swipe-del') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    swClose(box);
    swp = { box, id: e.pointerId, x0: e.clientX, y0: e.clientY, base: box.classList.contains('open') ? -SWP : 0, dx: 0, drag: false };
  });
  document.addEventListener('pointermove', (e) => {
    if (!swp || e.pointerId !== swp.id) return;
    const dx = e.clientX - swp.x0; const dy = e.clientY - swp.y0;
    if (!swp.drag) { if (Math.abs(dx) < 8) return; if (Math.abs(dy) > Math.abs(dx)) { swp = null; return; } swp.drag = true; }
    swp.dx = Math.max(-SWP - 24, Math.min(0, swp.base + dx)); // faqat chapga, oxirida ozgina "rezina"
    swSet(swp.box, swp.dx, false);
  });
  function swEnd() {
    if (!swp) return; const s = swp; swp = null; if (!s.drag) return;
    swNoClick = Date.now() + 350; // surishdan keyingi tasodifiy "bosish" ish kartochkasini ochmasin
    const open = s.dx < -SWP / 2;
    s.box.classList.toggle('open', open); swSet(s.box, open ? -SWP : 0, true);
  }
  document.addEventListener('pointerup', swEnd); document.addEventListener('pointercancel', swEnd);
  document.addEventListener('click', (e) => {
    const box = e.target.closest?.('.swipe'); if (!box) return;
    if (e.target.closest('.swipe-del')) { setTimeout(() => { box.classList.remove('open'); swSet(box, 0, true); }, 0); return; }
    if (Date.now() < swNoClick) { e.stopPropagation(); e.preventDefault(); return; }
    if (box.classList.contains('open')) { e.stopPropagation(); e.preventDefault(); swClose(); } // ochiq qatorga bosish — yopadi
  }, true);

  async function vJobs(seq) {
    const right = `<div class="head-r">${curSwitch()}<a class="btn tint sm" href="#/add">${icon('plus')} ${esc(t('add.short'))}</a></div>`;
    const masterSel = isStaff() ? `<select data-act="job-master" aria-label="${esc(t('f.master_id'))}"><option value="">${esc(t('all_masters'))}</option>${opts(S.meta.masters.map((m) => ({ id: m.id, name: m.full_name })), S.jobMaster)}</select>` : '';
    setView(seq, `${pageHead(t('nav.jobs'), right)}${rangeBar()}
      <div class="searchbar">${icon('search')}<input type="search" id="job-q" placeholder="${esc(t('search.ph'))}" value="${esc(S.jobQ)}" autocomplete="off">${masterSel}</div>
      <p class="hint" id="q-all" ${S.jobQ.length >= 2 ? '' : 'hidden'}>${esc(t('search.all_dates'))}</p>
      <div id="jobs-list"></div>`);
    await loadJobs(seq, true);
  }
  let jobOffset = 0;
  async function loadJobs(seq, reset) {
    if (reset) jobOffset = 0;
    const box = $('#jobs-list'); if (!box) return;
    const r = await api('GET', `/jobs?${qs()}&limit=50&offset=${jobOffset}&q=${encodeURIComponent(S.jobQ)}${isStaff() && S.jobMaster ? `&master=${S.jobMaster}` : ''}`);
    if (stale(seq)) return;
    jobOffset += r.jobs.length;
    let html = ''; let cur = null;
    if (!reset) { box.querySelector('.more')?.remove(); }
    for (const j of r.jobs) {
      if (j.work_date !== cur) { if (cur !== null) html += '</div>'; cur = j.work_date; html += `<h3 class="date-head">${esc(T.dateFull(cur))}</h3><div class="list">`; }
      html += jobRow(j);
    }
    if (cur !== null) html += '</div>';
    if (reset && !r.jobs.length) html = `<div class="empty">${icon('list')}<p>${esc(t('empty.jobs'))}</p></div>`;
    if (r.has_more) html += `<button class="btn tint more" data-act="more-jobs">${esc(t('load_more'))}</button>`;
    if (reset) box.innerHTML = html; else box.insertAdjacentHTML('beforeend', html);
    box.dataset.seq = seq;
  }
  actions['more-jobs'] = (el) => busy(el, () => loadJobs(S.seq, false));
  actions['job-master'] = null;
  document.addEventListener('change', (e) => { if (e.target.matches('[data-act="job-master"]')) { S.jobMaster = e.target.value; loadJobs(S.seq, true).catch(fail); } });
  let jq; document.addEventListener('input', (e) => { if (e.target.id === 'job-q') { clearTimeout(jq); jq = setTimeout(() => { S.jobQ = e.target.value.trim(); const qa = $('#q-all'); if (qa) qa.hidden = S.jobQ.length < 2; loadJobs(S.seq, true).catch(fail); }, 250); } });

  /* ----- Ish kartochkasi ----- */
  actions.job = (el) => {
    const j = S.jobs.get(+el.dataset.id); if (!j) return;
    const own = isStaff(); const adm = isOwner(); const rev = j.kind === 'reversal';
    let rows = kv(t('f.work_date'), esc(T.dateFull(j.work_date))) + (own ? kv(t('f.master_id'), esc(j.master_name)) : '')
      + (j.client_phone ? kv(t('f.client_phone'), `<a href="tel:${esc(j.client_phone)}">${esc(j.client_phone)}</a>` + (j.client_name ? ` <small>· ${esc(j.client_name)}</small>` : '') + (j.client_tg ? ` <small>· <a href="https://t.me/${esc(j.client_tg)}" target="_blank" rel="noopener">@${esc(j.client_tg)}</a></small>` : '')) : '')
      + (j.car || j.plate ? kv(t('f.car'), esc(j.car) + (j.car && j.plate ? ' · ' : '') + esc(j.plate)) : '') + kv(t('f.tint_type_id'), esc(j.tint_name))
      + (j.films ? j.films.map((x) => kv(x.name, esc(T.meters(x.film_m)) + (own ? ` <small>· ${esc(T.money(x.film_cost))}</small>` : ''), rev ? 'neg' : '')).join('') : kv(t('f.film_id'), esc(j.film_name)))
      + kv(t('r.film_used'), esc(T.meters(j.film_m)), rev ? 'neg' : '') + kv(t('r.revenue'), esc(T.money(j.revenue)))
      + (own ? kv(t('r.film_cost'), esc(T.money(j.film_cost)) + (j.films ? '' : ` <small>(${esc(T.money(j.film_cost_per_m))}/${esc(t('u.m'))})</small>`)) : '')
      + (j.other_expenses ? kv(t('r.other'), esc(T.money(j.other_expenses))) : '');
    if (own) rows += kv(t('r.net'), esc(T.money(j.net_profit)), 'strong ' + T.cls(j.net_profit)) + kv(t('r.master_share', { p: T.num(j.master_percent, 2) }), esc(T.money(j.master_share))) + kv(mineL('r.owner_share'), esc(T.money(j.owner_share))) + (hasPartner() ? kv(otherL(), esc(T.money(j.other_share))) : '');
    else rows += kv(t('r.my_share'), esc(T.money(j.master_share)), 'strong');
    if (j.kind === 'work') rows += kv(t('f.pay_method'), esc(t('pay.' + (j.pay_method || 'cash'))));
    if (j.windows?.length) rows += `<div class="kv col"><span>${esc(t('win.title'))}</span><ul class="win-show">${j.windows.map((w) => `<li>${esc(winText(w))}</li>`).join('')}</ul></div>`;
    if (j.note) rows += `<div class="kv col"><span>${esc(rev ? t('f.reason') : t('f.note'))}</span><p class="note-text">${esc(j.note)}</p></div>`;
    const canReverse = adm && j.kind === 'work' && !j.reversed;
    const canAttach = j.kind === 'work' && !j.reversed && !j.client_phone && (adm || S.user.role === 'master'); // telefon keyin qo'shiladi
    // Mijozga talon/xabar yuborilganmi — mastering nazorati uchun
    const sentAt = (iso) => T.dateFull(String(iso).slice(0, 10));
    const sendRows = j.kind === 'work' && !j.reversed && S.user.role !== 'partner'
      ? `<div class="group kvs">${kv(t('send.warranty'), j.warranty_at ? `<span class="pos">✓ ${esc(sentAt(j.warranty_at))}</span>${j.warranty_by ? ` <small>· ${esc(j.warranty_by)}</small>` : ''}` : `<span class="neg">${esc(t('send.no'))}</span>`)}${j.client_phone ? kv(t('send.message'), j.message_at ? `<span class="pos">✓ ${esc(sentAt(j.message_at))}</span>` : esc(t('send.no'))) : ''}</div>` : '';
    const canPortfolio = j.kind === 'work' && !j.reversed && (adm || (S.user.role === 'master' && S.user.id === j.master_id));
    const el2 = T.sheet(`<div class="sheet-head"><h2>${esc(t('job.title'))} #${j.id}${rev ? ` <span class="badge red">${esc(t('b.reversal'))}</span>` : ''}${j.reversed ? ` <span class="badge gray">${esc(t('b.reversed'))}</span>` : ''}</h2><button class="btn plain" data-act="sheet-close">${esc(t('close'))}</button></div>
      ${j.photo_id ? `<img class="job-photo" alt="" src="/api/job-photos/${j.photo_id}">` : ''}
      <div class="group kvs">${rows}</div>${sendRows}${j.kind === 'work' && !j.reversed && S.user.role !== 'partner' ? `<button class="btn tint" data-act="warranty" data-id="${j.id}">${icon('shield')} ${esc(t('war.make'))}</button>` : ''}${canAttach ? `<button class="btn tint" data-act="attach-phone" data-id="${j.id}">${icon('plus')} ${esc(t('cl.add_phone'))}</button>` : ''}${j.kind === 'work' && !j.reversed && j.client_phone && S.user.role !== 'partner' ? `<button class="btn tint" data-act="client-msg" data-id="${j.id}">${icon('send')} ${esc(t('msg.send'))}</button>` : ''}<p class="hint">${esc(t('job.locked'))}</p>
      ${canPortfolio ? `<div class="group stack"><h3>${esc(t('pf.title'))}</h3><div class="pf-grid" id="pf-grid">${esc(t('pf.loading'))}</div>
        <input type="file" class="pf-file" data-job-id="${j.id}" accept="image/*" capture="environment" hidden>
        <button type="button" class="btn tint" data-act="pf-pick" data-id="${j.id}">${icon('camera')} ${esc(t('pf.add'))}</button></div>` : ''}
      ${adm ? `<div class="btn-row">${canReverse ? `<button class="btn danger" data-act="reverse-ask" data-id="${j.id}">${icon('undo')} ${esc(t('job.reverse'))}</button>` : ''}<button class="btn danger" data-act="delete-ask" data-id="${j.id}">${icon('trash')} ${esc(t('job.delete'))}</button></div>` : ''}`);
    el2.dataset.job = j.id;
    if (canPortfolio) loadPortfolio(j.id, el2);
  };
  /* ----- Ish natijasi suratlari (ixtiyoriy, portfolio uchun): ishga qancha bo'lsa ham mumkin (ko'pi bilan 6) ----- */
  async function loadPortfolio(jobId, sheetEl) {
    let ids = [];
    try { ids = (await api('GET', `/jobs/${jobId}/portfolio-photos`)).photos; } catch { /* yopilgan bo'lishi mumkin */ }
    const grid = $('#pf-grid', sheetEl); if (!grid || !sheetEl.isConnected || sheetEl.dataset.job !== String(jobId)) return;
    grid.innerHTML = ids.length ? ids.map((id) => `<div class="pf-item"><img loading="lazy" alt="" src="/api/portfolio-photos/${id}"><button type="button" class="pf-del" data-act="pf-del" data-id="${id}" data-job-id="${jobId}" aria-label="${esc(t('job.delete'))}">${icon('trash')}</button></div>`).join('') : `<p class="hint in0">${esc(t('pf.empty'))}</p>`;
  }
  actions['pf-pick'] = (el) => { const f = $(`.pf-file[data-job-id="${el.dataset.id}"]`); if (f.dataset.busy !== '1' && Number($('#pf-grid', el.closest('.sheet-wrap'))?.querySelectorAll('.pf-item').length) >= 6) return T.toast(t('err.photo_busy'), 'err'); f.click(); };
  actions['pf-del'] = async (el) => {
    const jobId = el.dataset.jobId; const sheetEl = el.closest('.sheet-wrap');
    await busy(el, async () => {
      try { await api('DELETE', `/portfolio-photos/${el.dataset.id}`); await loadPortfolio(jobId, sheetEl); } catch (e) { fail(e); }
    });
  };
  document.addEventListener('change', async (e) => {
    if (!e.target.matches('.pf-file')) return;
    const jobId = e.target.dataset.jobId; const file = e.target.files?.[0]; const sheetEl = e.target.closest('.sheet-wrap'); if (!file) return;
    e.target.dataset.busy = '1';
    try {
      const blob = await shrinkPhoto(file);
      const res = await fetch(`/api/jobs/${jobId}/portfolio-photos`, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'tint', 'Content-Type': 'image/jpeg' }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new C.ApiError(j.error || 'server_error', j, res.status);
      await loadPortfolio(jobId, sheetEl); T.toast(t('photo.ready'));
    } catch (err) { fail(err.code ? err : new C.ApiError('bad_photo', {}, 400)); }
    finally { delete e.target.dataset.busy; e.target.value = ''; }
  });
  actions['reverse-ask'] = (el) => {
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('job.reverse'))}</h2><button class="btn plain" data-act="sheet-close">${esc(t('cancel'))}</button></div>
      <form data-form="reverse" class="stack"><input type="hidden" name="id" value="${el.dataset.id}"><p class="hint">${esc(t('job.reverse_hint'))}</p>
      <div class="group">${frow(t('f.reason'), `<input name="reason" required minlength="3" maxlength="300" data-autofocus placeholder="${esc(t('f.reason_ph'))}">`)}</div>
      <button class="btn danger big" type="submit">${esc(t('job.reverse_do'))}</button></form>`);
  };
  actions['delete-ask'] = (el) => {
    T.closeSheet();
    T.sheet(`<div class="sheet-head"><h2>${esc(t('job.delete'))}</h2><button class="btn plain" data-act="sheet-close">${esc(t('cancel'))}</button></div>
      <form data-form="delete" class="stack"><input type="hidden" name="id" value="${el.dataset.id}"><p class="hint warn">${esc(t('job.delete_hint'))}</p>
      <div class="group">${frow(t('f.reason'), `<input name="reason" required minlength="3" maxlength="300" data-autofocus placeholder="${esc(t('f.reason_ph'))}">`)}</div>
      <button class="btn danger big" type="submit">${esc(t('job.delete_do'))}</button></form>`);
  };
  forms.delete = async (f) => {
    const d = fd(f);
    await busy($('button[type=submit]', f), async () => {
      try { await api('POST', `/jobs/${d.id}/delete`, { reason: d.reason }); await C.loadMeta(); S.jobs.delete(Number(d.id)); T.closeSheet(); T.toast(t('job.deleted_ok')); C.route(); } catch (e) { fail(e); }
    });
  };
  forms.reverse = async (f) => {
    const d = fd(f);
    await busy($('button[type=submit]', f), async () => {
      try { await api('POST', `/jobs/${d.id}/reverse`, { reason: d.reason }); await C.loadMeta(); T.closeSheet(); T.toast(t('job.reversed_ok')); C.route(); } catch (e) { fail(e); }
    });
  };

  /* =================== YANGI ISH =================== */
  const filmOptions = (films, sel) => films.map((f) => `<option value="${f.id}"${f.id === sel ? ' selected' : ''}${f.no_price ? ' disabled' : ''}>${esc(`${f.name} — ${T.meters(f.stock_m)}${f.no_price ? ' · ' + t('film.no_price') : f.empty ? ' ⛔' : f.low ? ' ⚠' : ''}`)}</option>`).join('');
  async function vAdd(seq) {
    await C.loadMeta();
    const m = S.meta; const own = isStaff();
    const films = m.films;
    if (!films.length || !m.tint_types.length) return setView(seq, `${pageHead(t('add.title'))}<div class="empty">${icon('stock')}<p>${esc(t(films.length ? 'add.no_tint' : 'add.no_film'))}</p></div>`);
    if (films.every((f) => f.no_price)) return setView(seq, `${pageHead(t('add.title'))}<div class="empty">${icon('stock')}<p>${esc(t('err.film_no_price'))}</p></div>`);
    const lastFilm = +C.store.get('lastFilm'), lastTint = +C.store.get('lastTint');
    const usable = (f) => !f.empty && !f.no_price;
    const defFilm = films.find((f) => f.id === lastFilm && usable(f)) || films.find(usable) || films.find((f) => !f.no_price) || films[0];
    const minDate = own ? '' : ` min="${T.addDays(m.today, -7)}"`;
    const ap = T.apPrefill?.(); // "Клиент приехал": yozuvdan to'ldiriladi
    const revF = ap && (ap.price_usd !== null || ap.price) ? { required: true, ...(ap.price_usd !== null ? { startUsd: true, usd: ap.price_usd } : { som: ap.price }) } : { required: true };
    setView(seq, `${pageHead(t('add.title'))}
      <form data-form="job" class="stack" autocomplete="off" novalidate>
        ${ap ? T.apBanner(ap) : ''}
        <div class="group">${frow(t('f.revenue'), T.curField('revenue', revF))}
          ${frow(t('f.paid_amount'), T.curField('paid_amount'), t('debt.paid_hint'))}
          ${frow(t('f.pay_method'), `<select name="pay_method">${['cash', 'card', 'transfer'].map((k) => `<option value="${k}"${k === (C.store.get('lastPay') || 'cash') ? ' selected' : ''}>${esc(t('pay.' + k))}</option>`).join('')}</select>`)}
          ${(S.meta.pay_has_qr || S.meta.pay_text) ? `<div class="frow" id="pay-qr-row"${(C.store.get('lastPay') || 'cash') === 'cash' ? ' hidden' : ''}><button type="button" class="btn tint" data-act="pay-qr">${icon('coins')} ${esc(t('payqr.show'))}</button></div>` : ''}</div>
        <div class="group">
          ${own ? frow(t('f.master_id'), `<select name="master_id" required>${opts(m.masters.map((x) => ({ id: x.id, name: x.full_name })), ap ? ap.master_id : '')}</select>`) : ''}
          <input type="hidden" name="car" value="${esc(ap ? ap.car : '')}"><input type="hidden" name="plate" value="${esc(ap ? ap.plate : '')}"><input type="hidden" name="photo_id" value="">
          <input type="file" id="photo-file" accept="image/*" capture="environment" hidden>
          <button type="button" class="photo-pick" id="photo-pick" data-act="photo-pick"><span class="photo-ph">${icon('camera')}</span><span class="photo-tx"><b>${esc(t('photo.take'))}</b><small>${esc(t('photo.hint'))}</small></span></button>
          ${frow(t('f.client_phone'), `<input name="client_phone" type="tel" inputmode="tel" autocomplete="off" maxlength="20" placeholder="+998 90 123 45 67" value="${esc(ap ? ap.phone : '')}">`, t('cl.phone_hint'))}
        </div>
        ${T.carBlockHtml?.() || ''}
        <div class="group">
          ${frow(t('f.film_id'), `<select name="film_id">${filmOptions(films, defFilm.id)}</select>`)}
        </div>
        <div class="group">
          <label class="frow area"><span>${esc(t('f.size'))}</span><textarea name="size_expr" rows="2" inputmode="text" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="1,25х0,90&#10;0,90х0,50"></textarea></label>
          ${frow(t('f.film_m'), `<input name="film_m" inputmode="decimal" required placeholder="0.00">`)}
        </div>
        <p class="hint in0" id="size-info" aria-live="polite"></p>
        <p class="hint in0" id="film-auto" hidden>${esc(t('add.film_auto'))}</p>
        <div id="extra-films" class="stack"></div>
        <button type="button" class="btn tint" data-act="film-add">${esc(t('film.add'))}</button>
        <details class="more"><summary>${esc(t('add.more'))}</summary>
          <div class="group">
            ${frow(t('f.client_name'), `<input name="client_name" maxlength="60" autocomplete="off">`)}
            ${frow(t('f.client_tg'), `<input name="client_tg" maxlength="60" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@nik">`)}
            ${frow(t('f.tint_type_id'), `<select name="tint_type_id">${opts(m.tint_types, lastTint)}</select>`)}
            ${frow(t('f.work_date'), `<input type="date" name="work_date" value="${m.today}" max="${m.today}"${minDate}>`)}
            ${frow(t('f.other_expenses'), T.curField('other_expenses'))}
            <label class="frow area"><span>${esc(t('f.note'))}</span><textarea name="note" rows="3" maxlength="1000" placeholder="${esc(t('add.note_ph'))}"></textarea></label>
          </div>
        </details>
        <section class="card preview" id="preview" aria-live="polite"><p class="muted">${esc(t('add.preview_empty'))}</p></section>
        <button class="btn primary big" type="submit">${esc(t('add.save'))}</button>
      </form>`);
  }

  // To'lov QR: karta/o'tkazma tanlanganda mijozga ko'rsatiladi (summa bilan)
  actions['pay-qr'] = async (el) => {
    const f = el.closest('form'); const d = fd(f); const paid = T.readMoney(d, 'paid_amount').som; const rev = T.readMoney(d, 'revenue').som;
    const due = paid > 0 ? paid : rev; let info;
    try { info = await api('GET', '/pay-info'); } catch (e) { return fail(e); }
    T.sheet(`<div class="sheet-head"><h2>${esc(t('payqr.title'))}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('close'))}</button></div>
      <div class="stack payqr">${due > 0 ? `<p class="payqr-sum">${esc(T.money(due))}</p>` : ''}
        ${info.qr ? `<img class="payqr-img" alt="QR" src="${info.qr}">` : ''}
        ${info.text ? `<p class="payqr-text">${esc(info.text)}</p>` : ''}
        ${!info.qr && !info.text ? `<p class="muted">${esc(t('payqr.none'))}</p>` : ''}</div>`);
  };
  const jobPayload = (d) => ({
    master_id: d.master_id ? Number(d.master_id) : undefined, work_date: d.work_date, car: d.car || '', plate: d.plate || '', photo_id: d.photo_id ? Number(d.photo_id) : undefined, client_phone: d.client_phone || '', client_name: d.client_name || '', client_tg: d.client_tg || '',
    tint_type_id: Number(d.tint_type_id), film_id: Number(d.film_id), film_m: T.parseDec(d.film_m), revenue: T.readMoney(d, 'revenue').som,
    paid_amount: Number.isNaN(T.readMoney(d, 'paid_amount').som) ? undefined : T.readMoney(d, 'paid_amount').som,
    other_expenses: Number.isNaN(T.readMoney(d, 'other_expenses').som) ? 0 : T.readMoney(d, 'other_expenses').som, note: d.note || '',
    windows: T.carWindows?.(d) || [], pay_method: d.pay_method || 'cash',
    extra_films: extraFromData(d), appointment_id: d.appointment_id ? Number(d.appointment_id) : undefined,
  });

  // Hisob-kitob summa kiritilgan valyutada ko'rsatiladi (so'm yozilsa — so'mda, $ yozilsa — dollarda), yuqoridagi umumiy tugmadan qat'i nazar
  const fieldCur = (f) => (f.querySelector('.cur-wrap')?.dataset.cur === 'usd' ? 'usd' : 'uzs');
  function inCur(cur, fn) { const prev = T.cur; T.cur = cur; try { return fn(); } finally { T.cur = prev; } }
  // Hisob natijasi: usta faqat o'z ulushini ko'radi (server shuni qaytaradi), egasi to'liq
  function resultRows(p) {
    let h = kv(t('r.film_used'), esc(T.meters(p.film_m))) + kv(t('r.revenue'), esc(T.money(p.revenue)));
    if (isStaff()) h += kv(t('r.film_cost'), esc(T.money(p.film_cost)));
    if (p.other_expenses) h += kv(t('r.other'), esc(T.money(p.other_expenses)));
    if (isStaff()) return h + kv(t('r.net'), esc(T.money(p.net_profit)), 'strong ' + T.cls(p.net_profit)) + kv(t('r.master_share', { p: T.num(p.master_percent, 2) }), esc(T.money(p.master_share))) + kv(mineL('r.owner_share'), esc(T.money(p.owner_share)), 'big') + (hasPartner() ? kv(otherL(), esc(T.money(p.other_share))) : '');
    return h + kv(t('r.my_share'), esc(T.money(p.master_share)), 'big');
  }

  let pvTimer, pvSeq = 0;
  async function runPreview(form) {
    const box = $('#preview'); if (!box) return;
    const d = fd(form); const p = jobPayload(d); const cur = fieldCur(form);
    if (!(p.film_m > 0) || Number.isNaN(p.revenue)) { box.innerHTML = `<p class="muted">${esc(t('add.preview_empty'))}</p>`; return; }
    const my = ++pvSeq;
    try {
      const r = await api('POST', '/jobs/preview', { ...p, windows: [] }); if (my !== pvSeq) return; // oynalar hisobga ta'sir qilmaydi
      box.innerHTML = `<h3>${esc(t('add.preview'))}</h3>${inCur(cur, () => resultRows(r.preview))}${r.preview.enough_stock ? '' : `<p class="form-err">${r.preview.short_film ? esc(r.preview.short_film) + ': ' : ''}${esc(t('err.insufficient_stock', { available: T.num(r.preview.stock_m, 2) }))}</p>`}`;
    } catch (e) { if (my === pvSeq) box.innerHTML = `<p class="muted">${esc(C.errMsg(e))}</p>`; }
  }
  document.addEventListener('input', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    clearTimeout(pvTimer); pvTimer = setTimeout(() => runPreview(f), 250);
  });
  document.addEventListener('change', (e) => { const f = e.target.closest('form[data-form="job"]'); if (f) runPreview(f); });

  /* ---- O'lchamdan plyonka sarfini avtomatik hisoblash ----
     sarf = yuza (kv.m) × (1 + zahira%) / plyonka eni (m). kv.m rejimida plyonka eni shartli 1 m, shuning uchun sarf = yuzaning o'zi.
     Usta sarfni qo'lda yozsa — avtomatik to'xtaydi; maydon bo'shatilsa yana yoqiladi. */
  // Har qatorda bitta o'lcham (yoki + bilan): "1,25х0,90" (m yoki sm) → jami kv.m; noto'g'ri bo'lsa bad=true
  function areaOf(raw) {
    raw = String(raw || '').trim(); if (!raw) return { area: 0, bad: false };
    let area = 0;
    for (const part of raw.split(/[+;\n]+/).map((x) => x.trim()).filter(Boolean)) { const sz = parseSize(part); if (!sz) return { area: 0, bad: true }; area += (sz[0] * sz[1]) / 10000; }
    return { area, bad: false };
  }
  const sizeArea = (f) => areaOf(f.elements.size_expr?.value);
  // Yuza (kv.m) + zahira % → plyonka sarfi (kv.m rejimida eni 1 m, ya'ni sarf = yuza)
  const wasteOf = () => (T.waste > 0 ? T.waste : 0);
  // kv.m rejimida sarf = yuzaning o'zi (zahira bilan): rulon eni hisobga olinmaydi, narx ham 1 kv.m uchun. Metr rejimida: yuza / rulon eni.
  const meters = (area, film) => {
    if (!(area > 0) || !(film?.width_mm > 0)) return 0;
    const widthM = T.unit === 'm2' ? 1 : film.width_mm / 1000;
    return Math.max(0.01, Math.round(((area * (1 + wasteOf() / 100)) / widthM) * 100) / 100);
  };
  const infoText = (area, bad) => (bad ? t('win.size_bad') : area <= 0 ? '' : wasteOf() > 0
    ? t('size.info_waste', { a: T.num(area, 2), p: T.num(wasteOf(), 1), b: T.num(area * (1 + wasteOf() / 100), 2), u: t('win.sqm') }) : t('size.info', { a: T.num(area, 2), u: t('win.sqm') }));
  // Qo'shimcha plyonkalar (xfilm_N + xsize_N) → serverga [{film_id, film_m}]; o'lchami bo'sh qatorlar tashlab yuboriladi
  function extraFromData(d) {
    const out = [];
    for (const k of Object.keys(d)) {
      const mm = /^xfilm_(\d+)$/.exec(k); if (!mm) continue;
      const film = S.meta.films.find((x) => x.id === Number(d[k])); const v = meters(areaOf(d['xsize_' + mm[1]]).area, film);
      if (film && v > 0) out.push({ film_id: film.id, film_m: v });
    }
    return out;
  }
  function refreshExtras(f) {
    for (const box of f.querySelectorAll('.xfilm')) {
      const { area, bad } = areaOf(f.elements['xsize_' + box.dataset.i].value);
      const info = box.querySelector('.xinfo'); info.textContent = infoText(area, bad); info.classList.toggle('warn', bad);
    }
  }
  let xSeq = 0;
  actions['film-add'] = (el) => {
    const f = el.closest('form'); const box = $('#extra-films', f); if (box.children.length >= 5) return;
    const films = S.meta.films; const main = Number(f.elements.film_id.value); const i = ++xSeq;
    const pick = films.find((x) => x.id !== main && !x.empty && !x.no_price) || films.find((x) => !x.no_price) || films[0];
    box.insertAdjacentHTML('beforeend', `<div class="group xfilm" data-i="${i}">
      ${frow(t('film.extra_title'), `<select name="xfilm_${i}">${filmOptions(films, pick.id)}</select>`)}
      <label class="frow area"><span>${esc(t('f.size'))}</span><textarea name="xsize_${i}" rows="2" inputmode="text" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="1,50х1,80"></textarea></label>
      <div class="xfoot"><small class="xinfo"></small><button type="button" class="btn plain" data-act="film-del">${esc(t('film.remove'))}</button></div></div>`);
    f.elements['xsize_' + i].focus();
  };
  actions['film-del'] = (el) => { const f = el.closest('form'); el.closest('.xfilm').remove(); runPreview(f); };
  function autoFilm(f) {
    refreshExtras(f);
    const { area: base, bad } = sizeArea(f);
    const info = $('#size-info', f);
    info.classList.toggle('warn', bad);
    info.textContent = infoText(base, bad);
    const out = f.elements.film_m; if (!out || out.dataset.manual === '1') return;
    const film = S.meta.films.find((x) => x.id === Number(f.elements.film_id.value));
    const note = $('#film-auto', f);
    const mv = meters(base, film);
    if (mv > 0) { out.value = String(mv); out.dataset.auto = '1'; if (note) note.hidden = false; }
    else if (out.dataset.auto === '1') { out.value = ''; delete out.dataset.auto; if (note) note.hidden = true; }
    runPreview(f);
  }
  document.addEventListener('input', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    const n = e.target.name || '';
    if (n === 'film_m') { // qo'lda yozildi: bo'sh bo'lsa avtomatik yana yoqiladi
      const typed = e.target.value.trim() !== ''; e.target.dataset.manual = typed ? '1' : ''; delete e.target.dataset.auto;
      const note = $('#film-auto', f); if (note) note.hidden = true; if (!typed) autoFilm(f);
    } else if (n === 'size_expr' || /^xsize_\d+$/.test(n)) { e.target.style.height = 'auto'; e.target.style.height = Math.max(e.target.scrollHeight, 64) + 'px'; autoFilm(f); }
  });
  document.addEventListener('change', (e) => {
    const f = e.target.closest('form[data-form="job"]'); if (!f) return;
    const c = e.target;
    if (c.name === 'pay_method') { const r = $('#pay-qr-row', f); if (r) r.hidden = c.value === 'cash'; }
    if (c.name === 'film_id' || /^xfilm_\d+$/.test(c.name)) autoFilm(f);
  });
  forms.job = async (f) => {
    const d = fd(f); const p = jobPayload(d); const cur = fieldCur(f);
    if (f.dataset.uploading) return T.toast(t('photo.uploading'), 'err');
    if (!d.photo_id) { $('#photo-pick', f)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return T.toast(t('photo.required'), 'err'); }
    if (sizeArea(f).bad) { f.elements.size_expr.focus(); return T.toast(t('win.size_bad'), 'err'); }
    for (const box of f.querySelectorAll('.xfilm')) { const el = f.elements['xsize_' + box.dataset.i]; if (areaOf(el.value).bad) { el.focus(); return T.toast(t('win.size_bad'), 'err'); } }
    const carDiff = T.carDiff?.(f);
    await busy($('button[type=submit]', f), async () => {
      try {
        const r = await api('POST', '/jobs', p); S.apPrefill = null; T.carPending?.(carDiff);
        C.store.set('lastPay', p.pay_method); C.store.set('lastFilm', p.film_id); C.store.set('lastTint', p.tint_type_id);
        await C.loadMeta(); S.jobs.set(r.job.id, r.job);
        const own = isStaff(); const adm = isOwner();
        const totals = own ? '' : inCur(cur, () => `<div class="group kvs"><h3>${esc(t('m.earned'))}</h3>${kv(t('m.today'), esc(T.money(r.today.master_share)) + ` <small>· ${esc(t('m.cars_n', { n: r.today.cars }))}</small>`, 'strong')}${kv(t('m.month'), esc(T.money(r.month.master_share)) + ` <small>· ${esc(t('m.cars_n', { n: r.month.cars }))}</small>`, 'strong')}</div>`);
        T.sheet(`<div class="done"><div class="done-ic">${icon('check')}</div><h2>${esc(t('add.saved'))}</h2><p class="muted">${esc([r.job.car, r.job.plate].filter(Boolean).join(' · '))}</p></div>
          <div class="group kvs">${inCur(cur, () => resultRows(r.job))}</div>${totals}
          ${T.carSaveBtn?.(carDiff) || ''}
          ${!r.job.client_phone && S.user.role !== 'partner' ? `<button class="btn tint" data-act="attach-phone" data-id="${r.job.id}">${icon('plus')} ${esc(t('cl.add_phone'))}</button>` : ''}${S.user.role !== 'partner' ? `<button class="btn tint" data-act="warranty" data-id="${r.job.id}">${icon('shield')} ${esc(t('war.make'))}</button>` : ''}${r.job.client_phone && S.user.role !== 'partner' ? `<button class="btn tint" data-act="client-msg" data-id="${r.job.id}">${icon('send')} ${esc(t('msg.send'))}</button>` : ''}
          <div class="btn-row"><button class="btn tint" data-act="add-another">${esc(t('add.another'))}</button><button class="btn primary" data-act="go-home">${esc(t('done'))}</button></div>
          ${adm ? `<div class="btn-row"><button class="btn danger" data-act="reverse-ask" data-id="${r.job.id}">${icon('undo')} ${esc(t('job.reverse'))}</button><button class="btn danger" data-act="delete-ask" data-id="${r.job.id}">${icon('trash')} ${esc(t('job.delete'))}</button></div>` : ''}`);
      } catch (e) { fail(e); }
    });
  };
  /* ----- Mashina surati: telefonda kichraytiriladi (~200 KB), darhol yuklanadi ----- */
  async function shrinkPhoto(file, max = 1280) {
    let src, w, h;
    try { src = await createImageBitmap(file); w = src.width; h = src.height; } catch {
      src = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = URL.createObjectURL(file); }); w = src.naturalWidth; h = src.naturalHeight;
    }
    const k = Math.min(1, max / Math.max(w, h)); const cv = document.createElement('canvas'); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height); src.close?.();
    return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('toBlob'))), 'image/jpeg', 0.82));
  }
  actions['photo-pick'] = () => $('#photo-file')?.click();
  document.addEventListener('change', async (e) => {
    if (e.target.id !== 'photo-file') return;
    const f = e.target.closest('form[data-form="job"]'); const file = e.target.files?.[0]; if (!f || !file) return;
    const btn = $('#photo-pick', f); const old = f.elements.photo_id.value; f.dataset.uploading = '1'; btn.classList.add('busy'); btn.querySelector('b').textContent = t('photo.uploading');
    try {
      const blob = await shrinkPhoto(file);
      const res = await fetch('/api/job-photos', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'tint', 'Content-Type': 'image/jpeg' }, body: blob });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new C.ApiError(j.error || 'server_error', j, res.status);
      f.elements.photo_id.value = String(j.id);
      const url = URL.createObjectURL(blob); const prev = btn.querySelector('img'); if (prev) URL.revokeObjectURL(prev.src);
      btn.querySelector('.photo-ph').innerHTML = `<img alt="" src="${url}">`; btn.classList.add('done');
      btn.querySelector('b').textContent = t('photo.ready'); btn.querySelector('small').textContent = t('photo.retake');
      T.draft?.save(f); // surat yuklandi — ilovadan chiqib ketilsa ham forma shu suratni eslab qoladi
      T.toast(t('photo.ready'));
    } catch (err) { f.elements.photo_id.value = old; btn.querySelector('b').textContent = t(old ? 'photo.ready' : 'photo.take'); fail(err.code ? err : new C.ApiError('bad_photo', {}, 400)); }
    finally { delete f.dataset.uploading; btn.classList.remove('busy'); e.target.value = ''; }
  });

  /* =================== MIJOZLAR (faqat egasi): telefon bo'yicha jamlanadi, eslatish ro'yxati, suratlar =================== */
  const cl = { tab: null, q: '', offset: 0 };
  const phoneFmt = (p) => String(p).replace(/^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/, '+998 $1 $2 $3 $4');
  const remText = (txt) => txt || t('rem.default_text');
  // Mijozga yozish/qo'ng'iroq: telefonning o'z ilovalari ochiladi (SMS-shlyuz va to'lov kerak emas)
  // Telegram: ник kiritilgan bo'lsa — t.me/nik, bo'lmasa t.me/+telefon (mijozda Telegram bo'lsa chat ochiladi)
  const contactBtns = (c, txt, sms = true) => `<a class="btn tint sm" href="tel:${esc(c.phone)}">${esc(t('cl.call'))}</a>${sms ? `<a class="btn tint sm" href="sms:${esc(c.phone)}?&body=${encodeURIComponent(remText(txt))}">SMS</a>` : ''}<a class="btn tint sm" href="https://t.me/${esc(c.tg || c.phone)}" target="_blank" rel="noopener">${esc(t('cl.open_tg'))}</a>`;
  const daysAgo = (d) => Math.max(0, Math.round((new Date(S.meta.today + 'T00:00:00Z') - new Date(d + 'T00:00:00Z')) / 864e5));
  const tabs = (due) => `<div class="seg small cl-tabs" role="group"><button data-act="cl-tab" data-v="list" class="${cl.tab === 'list' ? 'on' : ''}">${esc(t('cl.tab_list'))}</button><button data-act="cl-tab" data-v="due" class="${cl.tab === 'due' ? 'on' : ''}">${esc(t('cl.tab_due'))}${due ? ` <span class="badge red">${due}</span>` : ''}</button><button data-act="cl-tab" data-v="nophone" class="${cl.tab === 'nophone' ? 'on' : ''}">${esc(t('cl.tab_nophone'))}${cl.nophone ? ` <span class="badge red">${cl.nophone}</span>` : ''}</button><button data-act="cl-tab" data-v="photos" class="${cl.tab === 'photos' ? 'on' : ''}">${esc(t('cl.tab_photos'))}</button></div>`;
  async function vClients(seq) {
    if (cl.tab === null) { // birinchi kirishda: eslatish kerak bo'lsa — shu ro'yxat
      try { const r = await api('GET', '/clients?due=1&limit=1'); cl.tab = r.due_count > 0 ? 'due' : r.nophone_count > 0 ? 'nophone' : 'list'; cl.due = r.due_count; cl.nophone = r.nophone_count; cl.days = r.reminder_days; } catch { cl.tab = 'list'; }
    }
    if (stale(seq)) return;
    setView(seq, `${pageHead(t('clients.title'))}<div id="cl-tabs"></div><p class="hint in0">${esc(t(cl.tab === 'photos' ? 'clients.hint' : cl.tab === 'due' ? 'cl.due_hint' : cl.tab === 'nophone' ? 'cl.nophone_hint' : 'cl.list_hint'))}</p>
      <div class="searchbar">${icon('search')}<input type="search" id="client-q" placeholder="${esc(t(cl.tab === 'photos' ? 'clients.search' : 'cl.search'))}" value="${esc(cl.q)}" autocomplete="off"></div><div id="clients-list"></div>`);
    await loadClients(seq, true);
  }
  actions['cl-tab'] = (el) => { cl.tab = el.dataset.v; C.route(); };
  async function loadClients(seq, reset) {
    if (reset) cl.offset = 0;
    const box = $('#clients-list'); if (!box) return;
    const photos = cl.tab === 'photos'; const nop = cl.tab === 'nophone';
    const r = photos || nop ? await api('GET', `/jobs?from=${T.addDays(S.meta.today, -3650)}&to=${S.meta.today}&${photos ? 'photo=1' : 'nophone=1'}&limit=24&offset=${cl.offset}&q=${encodeURIComponent(cl.q)}`)
      : await api('GET', `/clients?limit=30&offset=${cl.offset}&q=${encodeURIComponent(cl.q)}${cl.tab === 'due' ? '&due=1' : ''}`);
    if (stale(seq)) return;
    const items = photos || nop ? r.jobs : r.clients;
    if (!photos && !nop) { cl.due = r.due_count; cl.nophone = r.nophone_count; cl.days = r.reminder_days; }
    const tb = $('#cl-tabs'); if (tb) tb.innerHTML = tabs(cl.due || 0);
    cl.offset += items.length;
    let html = '';
    if (photos) {
      const card = (j) => { S.jobs.set(j.id, j); return `<button class="pcard" data-act="job" data-id="${j.id}"><img loading="lazy" alt="" src="/api/job-photos/${j.photo_id}"><span><b>${esc(T.date(j.work_date))}</b><small>${esc([j.master_name, j.tint_name].filter(Boolean).join(' · '))}</small></span></button>`; };
      html = items.length ? `<div class="photo-grid">${items.map(card).join('')}</div>` : '';
    } else if (nop) { // telefoni yo'q ishlar: surat + xizmat + "Raqam qo'shish"
      const row = (j) => { S.jobs.set(j.id, j); return `<div class="row cl-row"><button class="cl-main" data-act="job" data-id="${j.id}">${j.photo_id ? `<img class="thumb big" loading="lazy" alt="" src="/api/job-photos/${j.photo_id}">` : `<span class="thumb big ph">${icon('camera')}</span>`}
        <span class="row-main"><b>${esc([j.tint_name, j.film_name].filter(Boolean).join(' · '))}</b><span class="row-sub">${esc(T.date(j.work_date))}${j.master_name ? ' · ' + esc(j.master_name) : ''}</span></span></button>
        <span class="cl-btns"><button class="btn primary sm" data-act="attach-phone" data-id="${j.id}">${icon('plus')} ${esc(t('cl.add_phone'))}</button></span></div>`; };
      html = items.length ? `<div class="list">${items.map(row).join('')}</div>` : '';
    } else {
      // Mijoz qatori: mashina surati, ism, telefon, Telegram nik, oxirgi xizmat; pastda tezkor tugmalar
      const row = (c) => `<div class="row cl-row"><button class="cl-main" data-act="client" data-id="${c.id}">${c.last_photo ? `<img class="thumb big" loading="lazy" alt="" src="/api/job-photos/${c.last_photo}">` : `<span class="thumb big ph">${icon('user')}</span>`}
        <span class="row-main"><b>${esc(c.name || t('cl.no_name'))}</b><span class="row-sub">${esc(phoneFmt(c.phone))}${c.tg ? ` · @${esc(c.tg)}` : ''}</span>${c.last_tint || c.last_film ? `<span class="row-sub">${esc([c.last_tint, c.last_film].filter(Boolean).join(' · '))}</span>` : ''}<span class="row-sub">${esc(t('cl.visits', { n: c.visits }))} · ${esc(t('cl.last', { n: daysAgo(c.last_visit) }))}</span></span></button>
        <span class="cl-btns">${contactBtns(c, r.reminder_text)}${cl.tab === 'due' ? `<button class="btn primary sm" data-act="cl-done" data-id="${c.id}">${esc(t('cl.done'))}</button>` : ''}</span></div>`;
      html = items.length ? `<div class="list">${items.map(row).join('')}</div>` : '';
    }
    if (!photos) cl.rtext = r.reminder_text;
    if (reset && !items.length) html = `<div class="empty">${icon(photos ? 'camera' : 'user')}<p>${esc(t(cl.q ? 'cl.nothing' : photos ? 'clients.empty' : nop ? 'cl.empty_nophone' : cl.tab === 'due' ? (cl.days ? 'cl.empty_due' : 'cl.off') : 'cl.empty'))}</p></div>`;
    if (!reset) box.querySelector('.more')?.remove();
    if (r.has_more) html += `<button class="btn tint more" data-act="more-clients">${esc(t('load_more'))}</button>`;
    if (reset) box.innerHTML = html; else box.insertAdjacentHTML('beforeend', html);
  }
  /* ----- Ishga telefon (+ ism, Telegram) keyin qo'shish: mijoz bazaga surat va xizmat bilan tushadi ----- */
  actions['attach-phone'] = (el) => {
    T.sheet(`<div class="sheet-head"><h2>${esc(t('cl.add_phone_title'))}</h2><button class="btn plain" data-act="sheet-close" type="button">${esc(t('cancel'))}</button></div>
      <form data-form="client-attach" class="stack" autocomplete="off"><input type="hidden" name="id" value="${esc(el.dataset.id)}"><div class="group">
        ${frow(t('f.client_phone'), `<input name="phone" type="tel" inputmode="tel" maxlength="20" required placeholder="+998 90 123 45 67" data-autofocus>`)}
        ${frow(t('f.client_name'), `<input name="name" maxlength="60">`)}
        ${frow(t('f.client_tg'), `<input name="tg" maxlength="60" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@nik">`)}</div>
        <p class="hint">${esc(t('cl.tg_hint'))}</p>
        <button class="btn primary big" type="submit">${esc(t('save'))}</button></form>`);
  };
  forms['client-attach'] = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try {
      await api('POST', `/jobs/${d.id}/client`, { phone: d.phone, name: d.name.trim(), tg: d.tg.trim() });
      const j = S.jobs.get(Number(d.id)); if (j) { j.client_phone = d.phone; j.client_name = d.name.trim(); j.client_tg = d.tg.trim().replace(/^@/, ''); }
      T.closeSheet(); T.toast(t('cl.phone_saved')); if (!location.hash.startsWith('#/add')) C.route();
    } catch (e) { fail(e); }
  });
  actions['more-clients'] = (el) => busy(el, () => loadClients(S.seq, false));
  actions['cl-done'] = (el) => busy(el, async () => { try { await api('POST', `/clients/${el.dataset.id}/reminded`, {}); T.toast(t('cl.done_ok')); loadClients(S.seq, true); } catch (e) { fail(e); } });
  actions.client = (el) => busy(el, async () => {
    try {
      const r = await api('GET', `/clients/${el.dataset.id}`); const c = r.client;
      r.jobs.forEach((j) => S.jobs.set(j.id, j));
      const visit = (j) => `<button class="row job" data-act="job" data-id="${j.id}">${j.photo_id ? `<img class="thumb" loading="lazy" alt="" src="/api/job-photos/${j.photo_id}">` : ''}<div class="row-main"><b>${esc(T.date(j.work_date))}</b><div class="row-sub">${esc([j.tint_name, j.film_name, j.master_name].filter(Boolean).join(' · '))}</div></div><div class="row-r"><b>${esc(T.money(j.revenue))}</b></div></button>`;
      T.sheet(`<div class="sheet-head"><h2>${esc(c.name || phoneFmt(c.phone))}</h2><button class="btn plain" data-act="sheet-close">${esc(t('close'))}</button></div>
        <div class="btn-row">${contactBtns(c, r.reminder_text)}</div>
        <form data-form="client" class="stack" autocomplete="off"><input type="hidden" name="id" value="${c.id}"><div class="group">
          ${frow(t('f.client_name'), `<input name="name" maxlength="60" value="${esc(c.name)}">`)}
          ${frow(t('f.client_phone'), `<input name="phone" type="tel" inputmode="tel" maxlength="20" required value="${esc(c.phone)}">`)}
          ${frow(t('f.client_tg'), `<input name="tg" maxlength="60" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@nik" value="${esc(c.tg ? '@' + c.tg : '')}">`, t('cl.tg_hint'))}
          <label class="frow area"><span>${esc(t('cl.note'))}</span><textarea name="note" rows="2" maxlength="500">${esc(c.note)}</textarea></label></div>
          ${c.reminded_at ? `<p class="hint">${esc(t('cl.reminded', { d: T.date(c.reminded_at.slice(0, 10)) }))}</p>` : ''}
          <button class="btn primary" type="submit">${esc(t('save'))}</button></form>
        <h3 class="date-head">${esc(t('cl.history'))} · ${r.jobs.length}</h3><div class="list">${r.jobs.map(visit).join('')}</div>`);
    } catch (e) { fail(e); }
  });
  forms.client = (f) => busy($('button[type=submit]', f), async () => {
    const d = fd(f);
    try { await api('PATCH', `/clients/${d.id}`, { name: d.name.trim(), phone: d.phone, tg: d.tg.trim(), note: d.note.trim() }); T.closeSheet(); T.toast(t('saved')); if (location.hash.startsWith('#/clients')) C.route(); } catch (e) { fail(e); }
  });
  let cq; document.addEventListener('input', (e) => { if (e.target.id === 'client-q') { clearTimeout(cq); cq = setTimeout(() => { cl.q = e.target.value.trim(); loadClients(S.seq, true).catch(fail); }, 250); } });

  /* ----- Bosh sahifadan mijozni tezkor qidirish (egasiga) ----- */
  let hcq;
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'home-cl-q') return;
    clearTimeout(hcq);
    const box = $('#home-cl-results'); const q = e.target.value.trim();
    if (!q) { if (box) box.innerHTML = ''; return; }
    hcq = setTimeout(async () => {
      if (!box || !$('#home-cl-q') || $('#home-cl-q').value.trim() !== q) return;
      try {
        const r = await api('GET', `/clients?limit=6&q=${encodeURIComponent(q)}`);
        if (!$('#home-cl-q') || $('#home-cl-q').value.trim() !== q) return;
        const row = (c) => `<button type="button" class="row cl-main" data-act="client" data-id="${c.id}" style="width:100%;text-align:left">${c.last_photo ? `<img class="thumb big" loading="lazy" alt="" src="/api/job-photos/${c.last_photo}">` : `<span class="thumb big ph">${icon('user')}</span>`}<span class="row-main"><b>${esc(c.name || t('cl.no_name'))}</b><span class="row-sub">${esc(phoneFmt(c.phone))}${c.tg ? ` · @${esc(c.tg)}` : ''}</span></span></button>`;
        box.innerHTML = r.clients.length ? `<div class="list card">${r.clients.map(row).join('')}</div>` : `<div class="empty small">${esc(t('cl.nothing'))}</div>`;
      } catch (e2) { fail(e2); }
    }, 250);
  });
  document.addEventListener('click', (e) => { if (e.target.closest('#home-cl-search, #home-cl-results')) return; const box = $('#home-cl-results'); if (box && box.innerHTML) box.innerHTML = ''; const q = $('#home-cl-q'); if (q) q.value = ''; });

  actions['add-another'] = () => { T.closeSheet(); C.route(); };
  actions['go-home'] = () => { T.closeSheet(); location.hash = '#/home'; };

  Object.assign(C.ROUTES, { home: vHome, jobs: vJobs, add: vAdd, clients: vClients });
  T.views = { jobRow, resultRows };
})(window.TINT);
