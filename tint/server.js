'use strict';
// HTTP server. Tashqi bog'liqliksiz: faqat Node'ning o'zi.
// Sozlamalar (muhit o'zgaruvchilari): PORT, HOST, DATA_DIR, TRUST_PROXY=1 (nginx/Render orqasida)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { openDb } = require('./lib/db');
const A = require('./lib/auth');
const { HttpError, matchRoute, buildOwnerReport } = require('./lib/api');
const TG = require('./lib/telegram');
const CB = require('./lib/clientbot');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function createServer({ dbFile, trustProxy = false, worker = false } = {}) {
  const db = openDb(dbFile || path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'app.db'));
  const limiter = A.createLimiter();
  const gzCache = new Map();
  // Telegram navbat ishchisi (faqat haqiqiy serverda; testlarda o'chiq)
  const tg = worker ? TG.startWorker(db, { buildReport: buildOwnerReport }) : null;
  if (worker) require('./lib/reminders').start(db); // mijozlarga eslatish: kuniga bir marta egasiga xabar
  const cb = worker ? CB.startWorker(db) : null; // mijozlar uchun Telegram-bot: yozishmalarni so'raydi

  const parseCookies = (h) => Object.fromEntries((h || '').split(';').map((p) => p.trim().split(/=(.*)/s).slice(0, 2)).filter((x) => x[0]));
  const clientIp = (req) => (trustProxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || '';
  const isHttps = (req) => req.socket.encrypted || (trustProxy && req.headers['x-forwarded-proto'] === 'https');

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  }
  const sendJson = (res, status, obj, headers) => send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > 100_000) { reject(new HttpError(413, 'too_large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!size) return resolve({});
        try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); }
        catch { reject(new HttpError(400, 'bad_json')); }
      });
      req.on('error', reject);
    });
  }

  // Xom (binar) tana: faqat opts.rawBody (bayt chegarasi) bor marshrutlar uchun — mashina surati
  function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'too_large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  async function handleApi(req, res, url) {
    const found = matchRoute(req.method, url.pathname);
    if (!found) throw new HttpError(404, 'not_found');
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    // CSRF: SameSite=Strict + majburiy maxsus sarlavha + Origin tekshiruvi
    if (mutating) {
      if (req.headers['x-requested-with'] !== 'tint') throw new HttpError(403, 'csrf');
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'csrf');
    }
    const token = parseCookies(req.headers.cookie).sid || '';
    let user = A.findSessionUser(db, token);
    // "Ko'rish rejimi": faqat egasi, faqat o'qish (GET). Usta/sherikning sessiyasi, ma'lumoti va holatiga tegmaydi, uning nomidan hech narsa yozilmaydi.
    const viewAs = req.headers['x-view-as'];
    if (viewAs && user?.role === 'owner' && !url.pathname.startsWith('/api/view-as')) {
      if (mutating) throw new HttpError(403, 'view_only');
      const target = db.prepare("SELECT * FROM users WHERE id=? AND role<>'owner' AND deleted_at IS NULL").get(Number(viewAs));
      if (!target) throw new HttpError(404, 'not_found');
      user = target;
    }
    const { r, params } = found;
    if (!r.opts.public && !user) throw new HttpError(401, 'unauthorized');
    if (r.opts.owner && user.role !== 'owner') throw new HttpError(403, 'forbidden');
    if (r.opts.staff && user.role !== 'owner' && user.role !== 'partner') throw new HttpError(403, 'forbidden'); // egasi yoki sherik (faqat ko'rish)
    const ctx = { db, user, token, ip: clientIp(req), limiter, params, kick: tg ? tg.kick : null, query: Object.fromEntries(url.searchParams), body: mutating && !r.opts.rawBody ? await readBody(req) : {}, rawBody: mutating && r.opts.rawBody ? await readRaw(req, r.opts.rawBody) : null };
    const out = await r.fn(ctx); // marshrutlar async bo'lishi mumkin (Telegram)
    const cookieBase = `sid=%V; HttpOnly; SameSite=Strict; Path=/${isHttps(req) ? '; Secure' : ''}`;
    if (out?.raw) {
      return send(res, out.raw.status, out.raw.body, { 'Content-Type': out.raw.type, 'Content-Disposition': `${out.raw.inline ? 'inline' : 'attachment'}; filename="${out.raw.filename}"`, 'Cache-Control': out.raw.cache || 'no-store' });
    }
    const headers = {};
    if (out?.setCookie) headers['Set-Cookie'] = cookieBase.replace('%V', out.setCookie) + `; Max-Age=${(out.cookieDays || A.SESSION_DAYS) * 86400}`;
    if (out?.clearCookie) headers['Set-Cookie'] = cookieBase.replace('%V', '') + '; Max-Age=0';
    const { setCookie, clearCookie, cookieDays, ...payload } = out || {};
    sendJson(res, 200, payload, headers);
  }

  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      const ext = path.extname(file);
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Last-Modified': st.mtime.toUTCString() };
      if (rel === '/sw.js') headers['Service-Worker-Allowed'] = '/';
      if (req.headers['if-modified-since'] && new Date(req.headers['if-modified-since']) >= new Date(Math.floor(st.mtimeMs / 1000) * 1000)) return send(res, 304, '', headers);
      const text = /\.(html|css|js|json|webmanifest|svg)$/.test(ext) && /gzip/.test(req.headers['accept-encoding'] || '');
      if (!text) return send(res, 200, fs.readFileSync(file), headers);
      const key = file + st.mtimeMs;
      let gz = gzCache.get(key);
      if (!gz) { gz = zlib.gzipSync(fs.readFileSync(file)); gzCache.set(key, gz); }
      send(res, 200, gz, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.code, ...e.extra });
      if (e && /constraint|immutable/i.test(e.message || '')) { console.error('DB:', e.message); return sendJson(res, 409, { error: 'conflict' }); }
      console.error(e);
      sendJson(res, 500, { error: 'server_error' });
    }
  });
  server.on('close', () => { tg?.stop(); cb?.stop(); });
  return { server, db, tg };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createServer({ trustProxy: process.env.TRUST_PROXY === '1', worker: true });
  server.listen(port, host, () => console.log(`Reboot Tint: http://${host}:${port}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

module.exports = { createServer };
