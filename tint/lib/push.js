'use strict';
// Web Push (RFC 8030 + VAPID RFC 8292 + shifrlash RFC 8291, aes128gcm). Tashqi kutubxonasiz — faqat node:crypto.
// VAPID kaliti birinchi kerak bo'lganda yaratiladi va bazadagi sozlamalarda saqlanadi (kodda/repoda YO'Q).
const crypto = require('node:crypto');
const { getSetting, setSetting } = require('./db');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');
// SSRF'dan himoya: server faqat brauzerlarning rasmiy push xizmatlariga yuboradi (foydalanuvchi bergan manzilga emas)
const PUSH_HOSTS = ['.googleapis.com', '.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];
function isPushEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint));
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') && PUSH_HOSTS.some((h) => u.hostname === h.slice(1) || u.hostname.endsWith(h));
  } catch { return false; }
}

function vapidKeys(db) {
  let pub = getSetting(db, 'vapid_public'); let priv = getSetting(db, 'vapid_private');
  if (!pub || !priv) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    pub = b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)]));
    priv = b64u(privateKey.export({ format: 'der', type: 'pkcs8' }));
    setSetting(db, 'vapid_public', pub); setSetting(db, 'vapid_private', priv);
  }
  return { pub, priv };
}

function vapidAuth(endpoint, keys, subject) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: Buffer.from(keys.priv, 'base64url'), format: 'der', type: 'pkcs8' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.pub}`;
}

// RFC 8291: xabarni qabul qiluvchining kaliti (p256dh) va auth sirri bilan shifrlash. opts — faqat testlar uchun (aniq qiymatlar).
function encrypt(payload, p256dh, auth, opts = {}) {
  const uaPub = unb64u(p256dh); const authSecret = unb64u(auth);
  const ecdh = crypto.createECDH('prime256v1');
  if (opts.asPrivate) ecdh.setPrivateKey(unb64u(opts.asPrivate)); else ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPub);
  const salt = opts.salt ? unb64u(opts.salt) : crypto.randomBytes(16);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const hdr = Buffer.alloc(21); salt.copy(hdr, 0); hdr.writeUInt32BE(4096, 16); hdr[20] = asPub.length;
  return Buffer.concat([hdr, asPub, ct]);
}

let fetchFn = (...a) => fetch(...a);
const setFetch = (f) => { fetchFn = f; }; // testlar uchun

const SUBJECT = () => process.env.PUSH_SUBJECT || 'https://reboot-tint.uzyuz.uz';

async function sendOne(db, sub, payload, ttl = 86400) {
  if (!isPushEndpoint(sub.endpoint)) return 0;
  const body = encrypt(JSON.stringify(payload), sub.p256dh, sub.auth);
  const res = await fetchFn(sub.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), body,
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high', Authorization: vapidAuth(sub.endpoint, vapidKeys(db), SUBJECT()) },
  });
  return res.status;
}

// Foydalanuvchining jonli sessiyali telefonlariga yuboradi. Xato yutiladi (asosiy amalga xalaqit bermasin); o'lik obunalar (404/410) o'chiriladi.
async function notifyUser(db, userId, payload, ttl) {
  const subs = db.prepare(`SELECT p.* FROM push_subs p JOIN sessions s ON s.token_hash = p.session_hash AND s.expires_at > ?
    JOIN users u ON u.id = p.user_id AND u.active = 1 WHERE p.user_id = ?`).all(Date.now(), userId);
  let sent = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      const st = await sendOne(db, sub, payload, ttl);
      if (st === 404 || st === 410) db.prepare('DELETE FROM push_subs WHERE id=?').run(sub.id);
      else if (st >= 200 && st < 300) sent++;
    } catch { /* tarmoq xatosi — keyingi safar */ }
  }));
  return sent;
}

module.exports = { isPushEndpoint, vapidKeys, vapidAuth, encrypt, notifyUser, setFetch };
