'use strict';
// Drugi składnik logowania: kody z aplikacji (TOTP, RFC 6238), jednorazowe kody odzyskiwania i klucze dostępu (passkeys / WebAuthn).
const crypto = require('crypto');
const { pool } = require('../../db');
const secrets = require('../secrets');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = buf => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const unb32 = s => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(x => parseInt(x, 2))); };
const newSecret = () => b32(crypto.randomBytes(20));
const stepNow = () => Math.floor(Date.now() / 30000);
function code(secret, step) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unb32(secret)).update(b).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Krok czasu pasującego kodu (±30 s) albo 0. */
function match(secret, input) {
  const s = String(input || '').replace(/\D/g, ''); if (s.length !== 6) return 0;
  for (const d of [0, -1, 1]) { const st = stepNow() + d; if (crypto.timingSafeEqual(Buffer.from(code(secret, st)), Buffer.from(s))) return st; }
  return 0;
}
/** Kod z aplikacji dla włączonego 2FA; każdy kod działa raz. */
async function verifyTotp(userId, input) {
  const u = (await pool.query('SELECT totp_secret FROM users WHERE id = $1 AND totp_enabled_at IS NOT NULL', [userId])).rows[0];
  if (!u) return false;
  const st = match(await secrets.decrypt(u.totp_secret), input); if (!st) return false;
  return (await pool.query('UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_last_step < $2', [userId, st])).rowCount === 1;
}
const uri = (secret, login) => `otpauth://totp/${encodeURIComponent('MXT App:' + login)}?secret=${secret}&issuer=${encodeURIComponent('MXT App')}&algorithm=SHA1&digits=6&period=30`;
function qr(text) { const q = require('qrcode-generator')(0, 'M'); q.addData(text); q.make(); return q.createDataURL(5, 12); }

// Kody odzyskiwania: 10 sztuk po 60 bitów losowości, w bazie tylko skróty.
const norm = s => String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
async function newCodes(client, userId) {
  const list = Array.from({ length: 10 }, () => b32(crypto.randomBytes(8)).slice(0, 12));
  await client.query('DELETE FROM recovery_codes WHERE user_id = $1', [userId]);
  for (const c of list) await client.query('INSERT INTO recovery_codes (user_id, code_hash) VALUES ($1, $2)', [userId, secrets.sha(userId + c)]);
  return list.map(c => c.match(/.{4}/g).join('-'));
}
const useCode = async (userId, input) => norm(input).length === 12 && (await pool.query('UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL', [userId, secrets.sha(userId + norm(input))])).rowCount === 1;
const codesLeft = async userId => (await pool.query('SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId])).rows[0].n;

// ---------- klucze dostępu ----------
const W = () => require('@simplewebauthn/server');
// Adres aplikacji, do którego przypisany jest klucz. Przeglądarka sama sprawdza, czy zgadza się z odwiedzaną stroną.
function site(req) {
  const u = new URL(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`);
  return { rpID: u.hostname, origin: u.origin };
}
async function keep(challenge, purpose, userId = null) {
  await pool.query('DELETE FROM auth_challenges WHERE expires_at < now()');
  await pool.query(`INSERT INTO auth_challenges (challenge, user_id, purpose, expires_at) VALUES ($1, $2, $3, now() + interval '5 minutes')`, [challenge, userId, purpose]);
}
// Wyzwanie działa raz: jest usuwane przy sprawdzeniu, także nieudanym.
const take = async (challenge, purpose) => (await pool.query('DELETE FROM auth_challenges WHERE challenge = $1 AND purpose = $2 AND expires_at > now() RETURNING user_id', [String(challenge), purpose])).rows[0] || null;
const challengeOf = r => { try { return JSON.parse(Buffer.from(r.response.clientDataJSON, 'base64url').toString('utf8')).challenge; } catch (e) { return ''; } };

async function regOptions(req, u) {
  const mine = (await pool.query('SELECT id, transports FROM passkeys WHERE user_id = $1', [u.id])).rows;
  const o = await W().generateRegistrationOptions({ rpName: 'MXT App', rpID: site(req).rpID, userID: Buffer.from(u.id.replace(/-/g, ''), 'hex'), userName: u.login, userDisplayName: u.full_name || u.login, attestationType: 'none',
    excludeCredentials: mine.map(x => ({ id: x.id, transports: x.transports })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
  await keep(o.challenge, 'rejestracja', u.id); return o;
}
async function register(req, u, response, name, client = pool) {
  const ch = challengeOf(response), t = await take(ch, 'rejestracja');
  if (!t || t.user_id !== u.id) return false;
  const s = site(req);
  const v = await W().verifyRegistrationResponse({ response, expectedChallenge: ch, expectedOrigin: s.origin, expectedRPID: s.rpID, requireUserVerification: true }).catch(e => { console.error('klucz dostępu:', e.message); return null; });
  if (!v || !v.verified) return false;
  const c = v.registrationInfo.credential;
  await client.query('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name) VALUES ($1, $2, $3, $4, $5, $6)', [c.id, u.id, Buffer.from(c.publicKey), c.counter, (c.transports || []).slice(0, 6), name]);
  return true;
}
async function authOptions(req, purpose, userId = null) {
  const mine = userId ? (await pool.query('SELECT id, transports FROM passkeys WHERE user_id = $1', [userId])).rows : [];
  const o = await W().generateAuthenticationOptions({ rpID: site(req).rpID, userVerification: 'required', allowCredentials: mine.map(x => ({ id: x.id, transports: x.transports })) });
  await keep(o.challenge, purpose, userId); return o;
}
/** Zwraca id konta, do którego należy klucz, albo null. */
async function authenticate(req, purpose, response) {
  const ch = challengeOf(response), t = await take(ch, purpose); if (!t) return null;
  const k = (await pool.query('SELECT * FROM passkeys WHERE id = $1', [String((response || {}).id || '')])).rows[0];
  if (!k || (t.user_id && t.user_id !== k.user_id)) return null;
  const s = site(req);
  const v = await W().verifyAuthenticationResponse({ response, expectedChallenge: ch, expectedOrigin: s.origin, expectedRPID: s.rpID, requireUserVerification: true,
    credential: { id: k.id, publicKey: new Uint8Array(k.public_key), counter: Number(k.counter), transports: k.transports } }).catch(e => { console.error('klucz dostępu:', e.message); return null; });
  if (!v || !v.verified) return null;
  await pool.query('UPDATE passkeys SET counter = $2, last_used_at = now() WHERE id = $1', [k.id, v.authenticationInfo.newCounter]);
  return k.user_id;
}

module.exports = { newSecret, match, code, stepNow, verifyTotp, uri, qr, newCodes, useCode, codesLeft, regOptions, register, authOptions, authenticate };
