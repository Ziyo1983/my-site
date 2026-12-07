// Проверка ИИ-помощника на поддельных серверах Anthropic и Telegram (настоящий ключ и бот не нужны).
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const KEY = 'sk-ant-api03-TESTKEYTESTKEYTESTKEYTESTKEY';
const TG_TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OWNER_CHAT = 555;
const AN_PORT = 3941, TG_PORT = 3942, APP_PORT = 3943;
const anReqs = []; // все запросы к «Anthropic»
let anMode = 'ok';  // 'ok' | 'fail500' | 'credit'
const tgSent = []; const tgUpdates = [];

const msgReply = (model, content, stop = 'end_turn') => ({
  id: 'msg_test', type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
});

const fakeAnthropic = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const send = (st, obj) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (!/^\/v1\/messages/.test(req.url)) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'nope' } });
    if (req.headers['x-api-key'] !== KEY && req.headers.authorization !== 'Bearer ' + KEY) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
    const b = JSON.parse(body);
    anReqs.push({ b, headers: req.headers, url: req.url });
    if (anMode === 'fail500') return send(500, { type: 'error', error: { type: 'api_error', message: 'boom' } });
    if (anMode === 'credit') return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    if (b.model === 'claude-haiku-5-5' && b.max_tokens === 16) return send(200, msgReply(b.model, [{ type: 'text', text: 'ок' }]));
    const last = b.messages[b.messages.length - 1];
    const hasImage = Array.isArray(last.content) && last.content.some((x) => x.type === 'image');
    if (hasImage) {
      return send(200, msgReply(b.model, [{ type: 'text', text: JSON.stringify({
        supplier: 'Guangzhou Test', invoice_number: '0004919', date: '2026-10-30', currency: 'CNY', total: 1556,
        items: [
          { name_ru: 'Полотенце 40×40 для керамики', name_original: '40×40 镀晶毛巾', qty: 50, unit_price: 1.5, uncertain: false, note: '' },
          { name_ru: 'Полировальные диски', name_original: '抛光片?', qty: 1, unit_price: 37, uncertain: true, note: 'почерк неразборчив' },
        ], warnings: ['итог не сверен'] }) }]));
    }
    // вопросы: ответ собирается по тексту вопроса и по результатам инструментов
    if (Array.isArray(last.content) && last.content[0] && last.content[0].type === 'tool_result') {
      return send(200, msgReply(b.model, [{ type: 'text', text: 'РЕЗУЛЬТАТ: ' + last.content.map((x) => x.content).join(' | ') }]));
    }
    const q = String(last.content);
    if (/refuse/i.test(q)) return send(200, msgReply(b.model, [], 'refusal'));
    const tool = (name, input) => send(200, msgReply(b.model, [{ type: 'tool_use', id: 'toolu_' + name, name, input }], 'tool_use'));
    if (/BYD/.test(q)) return tool('find_products', { query: 'BYD', low_only: false });
    if (/сегодня/.test(q)) return tool('sales_summary', { period: 'today', product_query: '' });
    if (/остатки/.test(q)) return tool('inventory_summary', {});
    if (/вчера/.test(q)) return send(200, msgReply(b.model, [{ type: 'text', text: 'ИСТОРИЯ: ' + b.messages.length + ' сообщений' }]));
    return send(200, msgReply(b.model, [{ type: 'text', text: 'Привет' }]));
  });
});

const fakeTelegram = http.createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const m = req.url.match(/^\/bot([^/]+)\/(\w+)$/);
    const reply = (st, o) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!m || m[1] !== TG_TOKEN) return reply(401, { ok: false, description: 'Unauthorized' });
    const d = body ? JSON.parse(body) : {};
    if (m[2] === 'getMe') return reply(200, { ok: true, result: { username: 'sklad_test_bot' } });
    if (m[2] === 'getUpdates') {
      if (d.offset === -1) return reply(200, { ok: true, result: tgUpdates.slice(-1) });
      return reply(200, { ok: true, result: tgUpdates.filter((u) => u.update_id >= (d.offset || 0)) });
    }
    if (m[2] === 'sendMessage') { tgSent.push(d); return reply(200, { ok: true, result: {} }); }
    if (m[2] === 'sendChatAction') return reply(200, { ok: true, result: true });
    reply(404, { ok: false });
  });
});

let uid = 100;
const userSays = (text, over = {}) => tgUpdates.push({ update_id: ++uid, message: { chat: { id: OWNER_CHAT, type: 'private', first_name: 'Owner' }, from: { id: OWNER_CHAT }, text, ...over } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(40); } return false; }
const botTexts = () => tgSent.map((x) => x.text);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-ai-'));
let srv, cookie = '';
const H = { 'X-Requested-With': 'stock', 'Content-Type': 'application/json' };
async function call(method, p, body, raw) {
  const r = await fetch(`http://localhost:${APP_PORT}${p}`, { method, headers: raw ? { 'X-Requested-With': 'stock', 'Content-Type': 'image/jpeg', cookie } : { ...H, cookie }, body: raw ? raw : body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fail++; };

(async () => {
  await Promise.all([new Promise((r) => fakeAnthropic.listen(AN_PORT, r)), new Promise((r) => fakeTelegram.listen(TG_PORT, r))]);
  srv = spawn('node', [path.join(__dirname, '..', 'server.js')], { env: {
    ...process.env, PORT: APP_PORT, DATA_DIR: dir, ANTHROPIC_BASE_URL: `http://localhost:${AN_PORT}`, TELEGRAM_API: `http://localhost:${TG_PORT}`,
    TELEGRAM_GAP_MS: '30', TG_IDLE_MS: '100', TG_POLL_GAP_MS: '40', TG_LONGPOLL_S: '0',
  }, stdio: 'ignore' });
  await sleep(900);
  try {
    await call('POST', '/api/setup', { name: 'Owner', password: 'secret1' });
    await call('PUT', '/api/settings', { base_currency: 'UZS', threshold: 5, currencies: [{ code: 'CNY', rate: 1811.36 }] });
    await call('POST', '/api/products', { name: 'Чехол BYD', code: 'BYD-1', initial_qty: 60, buy_currency: 'UZS', buy_price: 25936.32, buy_rate: 1, sale_price: 60000 });
    await call('POST', '/api/products', { name: 'Чехол ZEEKR', code: 'ZEEKR-1', initial_qty: 3, buy_currency: 'UZS', buy_price: 25936.32, buy_rate: 1, sale_price: 60000 });
    await call('POST', '/api/movements', { product_id: 1, type: 'sale', qty: 2, unit_price: 60000 });

    // --- настройка ИИ ---
    let r = await call('GET', '/api/ai'); ok(r.status === 200 && r.data.configured === false && r.data.models.length === 3, 'ai: not configured, 3 models listed');
    r = await call('PUT', '/api/ai', { api_key: 'abc' }); ok(r.status === 400, 'ai: malformed key rejected');
    r = await call('PUT', '/api/ai', { api_key: 'sk-ant-api03-WRONGKEYWRONGKEYWRONGKEY' }); ok(r.status === 400 && /не принял ключ/.test(r.data.error), 'ai: key refused by service → clear error');
    r = await call('PUT', '/api/ai', { model_qa: 'claude-opus-5-5' }); ok(r.status === 400, 'ai: settings without a key rejected');
    r = await call('PUT', '/api/ai', { api_key: KEY }); ok(r.status === 200 && r.data.configured && r.data.model_qa === 'claude-opus-5-5' && r.data.model_invoice === 'claude-opus-5-5', 'ai: key accepted, defaults = Opus 5.5');
    ok(!JSON.stringify(r.data).includes('TESTKEY'), 'ai: key is not returned (PUT)');
    r = await call('GET', '/api/ai'); ok(!JSON.stringify(r.data).includes('TESTKEY') && r.data.daily_limit === 50 && r.data.allow_cost === true, 'ai: key is not returned (GET); limit 50, cost allowed');
    r = await call('PUT', '/api/ai', { model_qa: 'gpt-4' }); ok(r.status === 400, 'ai: unknown model rejected');
    r = await call('PUT', '/api/ai', { daily_limit: 0 }); ok(r.status === 400, 'ai: bad daily limit rejected');

    // --- Telegram ---
    r = await call('PUT', '/api/telegram', { token: TG_TOKEN }); ok(r.status === 200, 'telegram: bot connected');
    userSays('/start'); // чтобы «Найти чат» увидел владельца
    r = await call('POST', '/api/telegram/connect'); ok(r.status === 200 && r.data.chat_id === OWNER_CHAT, 'telegram: private chat connected');
    r = await call('GET', '/api/ai'); ok(r.data.telegram_ready === true, 'ai: sees that telegram is ready');
    await sleep(600); // опрос стартует и пропускает старые сообщения
    ok(!botTexts().some((t) => /Спросите меня/.test(t)), 'old messages before startup are skipped (no reply to the earlier /start)');

    // --- вопросы владельца ---
    userSays('Сколько осталось чехлов BYD?');
    ok(await waitFor(() => botTexts().some((t) => /РЕЗУЛЬТАТ/.test(t))), 'owner question → answer from tool data');
    let a = botTexts().find((t) => /РЕЗУЛЬТАТ/.test(t)) || '';
    ok(/Чехол BYD/.test(a) && /"stock":58/.test(a) && /"cost":25936.32/.test(a) && /60000/.test(a), 'tool result: name, stock 58 (60−2), cost and price');
    const q1 = anReqs.filter((x) => x.b.tools).slice(-2);
    ok(q1.length === 2 && q1.every((x) => x.b.model === 'claude-opus-5-5'), 'Q&A uses Opus 5.5 by default');
    ok(q1.every((x) => x.b.fallbacks === 'default' && /server-side-fallback/.test(x.headers['anthropic-beta'] || '')), 'refusal fallback enabled for Opus (beta header + fallbacks:"default")');
    ok(q1.every((x) => !x.b.tool_choice && x.b.temperature === undefined && x.b.top_p === undefined && x.b.top_k === undefined && !(x.b.thinking && x.b.thinking.type === 'disabled')), 'request obeys Opus 5.5 rules (no forced tool_choice, no sampling params, thinking not disabled)');
    ok(q1[0].b.tools.every((t) => t.strict === true && t.input_schema.additionalProperties === false), 'tools are strict with closed schemas');
    ok(q1[0].b.output_config && q1[0].b.output_config.effort === 'low' && q1[0].b.max_tokens <= 16000, 'effort low, sane max_tokens');
    ok(/Ташкент/.test(q1[0].b.system) && !/sk-ant|123456789/.test(JSON.stringify(q1[0].b)), 'system prompt has local time; no secrets sent to the model');
    // второй шаг цикла: assistant(tool_use) → user(tool_result)
    const step2 = q1[1].b.messages; ok(step2.length === 3 && step2[1].role === 'assistant' && step2[1].content[0].type === 'tool_use' && step2[2].content[0].type === 'tool_result' && step2[2].content[0].tool_use_id === step2[1].content[0].id, 'tool loop: tool_use is answered with matching tool_result');

    tgSent.length = 0; userSays('Что продали сегодня?');
    ok(await waitFor(() => botTexts().some((t) => /РЕЗУЛЬТАТ/.test(t))), 'sales question answered');
    a = botTexts()[0] || ''; ok(/"sold_units":2/.test(a) && /"revenue":120000/.test(a) && /"profit":68127\.36/.test(a), 'sales_summary: 2 pcs, revenue 120000, profit 68127.36');
    tgSent.length = 0; userSays('Какие остатки?');
    await waitFor(() => botTexts().length > 0); a = botTexts()[0] || ''; ok(/"products":2/.test(a) && /"stock_value_at_cost"/.test(a), 'inventory_summary includes stock value at cost');

    // --- приватность: ИИ не видит себестоимость, если запретить ---
    r = await call('PUT', '/api/ai', { allow_cost: false }); ok(r.data.allow_cost === false, 'owner turns off cost visibility for AI');
    tgSent.length = 0; userSays('Сколько чехлов BYD?'); await waitFor(() => botTexts().some((t) => /РЕЗУЛЬТАТ/.test(t)));
    a = botTexts()[0] || ''; ok(!/cost/.test(a) && /"stock":58/.test(a), 'with cost off: tool data has no cost');
    tgSent.length = 0; userSays('Что продали сегодня?'); await waitFor(() => botTexts().length > 0); a = botTexts()[0] || '';
    ok(!/profit/.test(a) && /"revenue":120000/.test(a), 'with cost off: no profit in sales summary');
    tgSent.length = 0; userSays('Какие остатки?'); await waitFor(() => botTexts().length > 0); a = botTexts()[0] || '';
    ok(!/stock_value_at_cost/.test(a), 'with cost off: no stock value');
    ok(/недоступны/.test(anReqs[anReqs.length - 1].b.system) || anReqs.slice(-3).some((x) => /недоступны/.test(x.b.system || '')), 'system prompt tells the model cost is unavailable');
    await call('PUT', '/api/ai', { allow_cost: true });

    // --- только владелец ---
    const before = anReqs.length; tgSent.length = 0;
    tgUpdates.push({ update_id: ++uid, message: { chat: { id: 999, type: 'private' }, from: { id: 999 }, text: 'Сколько чехлов BYD?' } });
    tgUpdates.push({ update_id: ++uid, message: { chat: { id: -100123, type: 'group' }, from: { id: OWNER_CHAT }, text: 'Сколько чехлов BYD?' } });
    tgUpdates.push({ update_id: ++uid, message: { chat: { id: OWNER_CHAT, type: 'private' }, from: { id: 777 }, text: 'Сколько чехлов BYD?' } });
    await sleep(700);
    ok(anReqs.length === before && tgSent.length === 0, 'messages from other chats, groups and other senders are ignored (no AI call, no reply)');

    // --- память разговора ---
    tgSent.length = 0; userSays('/reset'); await waitFor(() => botTexts().length > 0);
    tgSent.length = 0; userSays('Сколько чехлов BYD?'); await waitFor(() => botTexts().some((t) => /РЕЗУЛЬТАТ/.test(t)));
    tgSent.length = 0; userSays('а за вчера?'); await waitFor(() => botTexts().some((t) => /ИСТОРИЯ/.test(t)));
    ok(/ИСТОРИЯ: 3 сообщений/.test(botTexts()[0] || ''), 'follow-up keeps short history: previous Q + A + new question = 3 messages (' + botTexts()[0] + ')');
    tgSent.length = 0; userSays('/reset'); await waitFor(() => botTexts().length > 0);
    tgSent.length = 0; userSays('а за вчера?'); await waitFor(() => botTexts().some((t) => /ИСТОРИЯ/.test(t)));
    ok(/ИСТОРИЯ: 1 сообщений/.test(botTexts()[0] || ''), '/reset clears the history');
    tgSent.length = 0; userSays('/help'); await waitFor(() => botTexts().length > 0); ok(/Спросите меня про склад/.test(botTexts()[0]), '/help shows examples');
    tgSent.length = 0; userSays('', { text: undefined, voice: { file_id: 'x' } }); await waitFor(() => botTexts().length > 0); ok(/только текстовые/.test(botTexts()[0] || ''), 'voice/non-text → polite note');

    // --- ошибки и отказ ---
    tgSent.length = 0; userSays('refuse please'); await waitFor(() => botTexts().length > 0); ok(/не смог ответить/.test(botTexts()[0] || ''), 'model refusal → friendly message');
    anMode = 'credit'; tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0);
    ok(/закончились деньги|console\.anthropic\.com/.test(botTexts()[0] || ''), 'empty AI balance → clear message');
    anMode = 'fail500'; tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0, 12000);
    ok(/⚠️/.test(botTexts()[0] || '') && !/boom/.test(botTexts()[0] || ''), 'AI service error → warning without technical details');
    anMode = 'ok';
    tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0); ok(botTexts()[0] === 'Привет', 'works again after the outage');

    // --- дневной лимит ---
    const used = (await call('GET', '/api/ai')).data.usage.qa;
    await call('PUT', '/api/ai', { daily_limit: used + 1 });
    tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0); ok(botTexts()[0] === 'Привет', 'last allowed question still answered');
    const calls = anReqs.length; tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0);
    ok(/Дневной лимит/.test(botTexts()[0] || '') && anReqs.length === calls, 'daily limit reached → message, and no AI call is made');
    await call('PUT', '/api/ai', { daily_limit: 500 });

    // --- модель Haiku: без запасного варианта ---
    await call('PUT', '/api/ai', { model_qa: 'claude-haiku-5-5' });
    tgSent.length = 0; userSays('привет'); await waitFor(() => botTexts().length > 0);
    const hk = anReqs[anReqs.length - 1]; ok(hk.b.model === 'claude-haiku-5-5' && hk.b.fallbacks === undefined && !/server-side-fallback/.test(hk.headers['anthropic-beta'] || ''), 'Haiku: no refusal fallbacks sent');
    await call('PUT', '/api/ai', { model_qa: 'claude-opus-5-5' });

    // --- фото накладной ---
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 1)]);
    r = await call('POST', '/api/ai/invoice', undefined, Buffer.from('not a jpeg at all, just text'.repeat(10))); ok(r.status === 400, 'invoice: non-JPEG rejected');
    r = await call('POST', '/api/ai/invoice', undefined, jpeg);
    ok(r.status === 200 && r.data.items.length === 2 && r.data.currency === 'CNY' && r.data.total === 1556 && r.data.date === '2026-10-30', 'invoice: items, currency, total and date returned');
    ok(r.data.items[0].name_ru === 'Полотенце 40×40 для керамики' && r.data.items[0].qty === 50 && r.data.items[0].unit_price === 1.5 && r.data.items[1].uncertain === true, 'invoice: translation, qty, price, uncertainty flag');
    const inv = anReqs[anReqs.length - 1];
    ok(inv.b.model === 'claude-opus-5-5' && inv.b.messages[0].content[0].type === 'image' && inv.b.messages[0].content[0].source.type === 'base64' && inv.b.messages[0].content[0].source.media_type === 'image/jpeg', 'invoice request: base64 JPEG image block');
    ok(inv.b.output_config.format.type === 'json_schema' && inv.b.output_config.effort === 'high' && !inv.b.tool_choice && inv.b.fallbacks === 'default', 'invoice request: structured output (no forced tool), effort high, fallback on');
    ok(inv.b.output_config.format.schema.additionalProperties === false && inv.b.output_config.format.schema.required.includes('items'), 'invoice schema is closed and strict');
    // лимит чтений
    let last = r; for (let i = 0; i < 30; i++) last = await call('POST', '/api/ai/invoice', undefined, jpeg);
    ok(last.status === 429, 'invoice: daily limit of readings enforced (30)');

    // --- роли ---
    await call('POST', '/api/users', { name: 'Ali', password: 'ali12345', role: 'staff' });
    const ownerCookie = cookie; cookie = ''; await call('POST', '/api/login', { name: 'ali', password: 'ali12345' });
    r = await call('GET', '/api/ai'); ok(r.status === 403, 'seller cannot read AI settings');
    r = await call('PUT', '/api/ai', { api_key: KEY }); ok(r.status === 403, 'seller cannot change AI settings');
    r = await call('POST', '/api/ai/invoice', undefined, jpeg); ok(r.status === 403, 'seller cannot read invoices with AI');
    r = await call('DELETE', '/api/ai'); ok(r.status === 403, 'seller cannot remove AI');
    cookie = ownerCookie;

    // --- отключение ---
    r = await call('PUT', '/api/ai', { telegram_qa: false }); ok(r.data.telegram_qa === false, 'owner turns off Telegram questions');
    await sleep(300); const c2 = anReqs.length; tgSent.length = 0; userSays('привет'); await sleep(700);
    ok(anReqs.length === c2 && tgSent.length === 0, 'with Telegram questions off the bot stays silent');
    await call('PUT', '/api/ai', { telegram_qa: true });
    r = await call('DELETE', '/api/ai'); ok(r.status === 200, 'AI disconnected');
    r = await call('GET', '/api/ai'); ok(r.data.configured === false, 'AI settings cleared');
    r = await call('POST', '/api/ai/invoice', undefined, jpeg); ok(r.status === 400, 'invoice reading is unavailable without AI');
    await sleep(300); const c3 = anReqs.length; tgSent.length = 0; userSays('привет'); await sleep(700);
    ok(anReqs.length === c3 && tgSent.length === 0, 'after disconnect the bot does not call AI');
  } catch (e) { console.error(e); fail++; }
  srv.kill(); fakeAnthropic.close(); fakeTelegram.close();
  console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
  process.exit(fail ? 1 : 0);
})();
