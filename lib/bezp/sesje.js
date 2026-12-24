'use strict';
// Sesje, urządzenia i limity logowania. W bazie są wyłącznie skróty znaczników (SHA-256), nigdy same znaczniki.
const crypto = require('crypto');
const { pool } = require('../../db');
const { audit } = require('../audit');
const U = require('./ustawienia'), K = require('./klient'), A = require('./alerty'), D = require('./dostep');

const COOKIE = 'mxt_sid', DEVICE = 'mxt_dev';
const REAUTH_MIN = 5;
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const secure = () => process.env.COOKIE_SECURE === '1';
const cookie = ms => ({ httpOnly: true, sameSite: 'strict', path: '/', secure: secure(), maxAge: ms });
const read = (req, name) => { const t = req.cookies && req.cookies[name]; return typeof t === 'string' && t && t.length <= 100 ? t : ''; };
const isAdmin = u => !!u && (u.is_owner || u.role === 'administrator');
const nameOf = u => u.full_name || u.login;

// Funkcje pracownika powiązanego z kontem i wyjątki uprawnień – z nich też wynika dostęp, więc ma je każda odpowiedź z kontem.
const USER = `u.id, u.login, u.role, u.extra_roles, u.full_name, u.must_change_password, u.is_active, u.is_owner, u.blocked_at, u.access_expires_at, u.require_2fa, u.twofa_due_at,
  u.temp_password_until, u.totp_enabled_at, (SELECT count(*)::int FROM passkeys k WHERE k.user_id = u.id) AS klucze,
  EXISTS (SELECT 1 FROM installers i WHERE i.user_id = u.id AND i.is_active AND i.is_monter) AS is_monter,
  EXISTS (SELECT 1 FROM installers i WHERE i.user_id = u.id AND i.is_active AND i.is_serwisant) AS is_serwisant,
  (SELECT r.access FROM access_roles r WHERE r.id = u.access_role_id) AS rola_dostep,
  (SELECT jsonb_object_agg(x.key, x.allow) FROM user_access x WHERE x.user_id = u.id AND (x.expires_at IS NULL OR x.expires_at > now())) AS wyjatki`;

const has2fa = u => !!u.totp_enabled_at || u.klucze > 0;
const needs2fa = u => isAdmin(u) || u.require_2fa;
/** Powód, dla którego konto nie może teraz pracować (pusty = może). */
function closed(u, a) {
  if (!u.is_active) return 'Konto jest wyłączone. Skontaktuj się z administratorem.';
  if (u.is_owner) return '';
  if (u.blocked_at) return 'Konto jest zablokowane. Skontaktuj się z administratorem.';
  if (u.access_expires_at && new Date(u.access_expires_at) <= new Date()) return 'Termin dostępu do aplikacji minął. Skontaktuj się z administratorem.';
  if (D.full(u)) return '';
  if (a.lockdown) return 'Aplikacja jest chwilowo zamknięta przez właściciela.';
  if (a.zawieszenie && !isAdmin(u)) return 'Dostęp pracowników jest chwilowo wstrzymany.';
  return '';
}

/** Konto z bieżącej sesji albo null. Każde żądanie sprawdza w bazie blokadę, termin dostępu i bezczynność. */
async function current(req) {
  const t = read(req, COOKIE); if (!t) return null;
  const h = sha(t);
  const x = (await pool.query(`SELECT ${USER}, s.id AS sid, s.pending, s.last_seen_at, s.created_at AS sesja_od, s.reauth_at, s.ip AS sesja_ip, s.device_id
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [h])).rows[0];
  if (!x || x.pending) return null;
  const { u, a } = await U.get();
  if (closed(x, a)) return null;
  const now = Date.now(), idle = now - new Date(x.last_seen_at), adm = isAdmin(x);
  if (idle > (adm ? u.admin_bezczynnosc_min * 60e3 : u.bezczynnosc_h * 36e5) || (adm && now - new Date(x.sesja_od) > u.sesja_admin_h * 36e5)) {
    const d = await pool.query('DELETE FROM sessions WHERE token_hash = $1', [h]);
    if (d.rowCount) await audit({ user: x, ip: req.ip }, 'sesja.wygasla', { details: { powod: 'bezczynność' } });
    return null;
  }
  // Odpytywanie w tle (liczniki) i wewnętrzne wywołania asystenta nie są aktywnością użytkownika.
  if (idle > 20e3 && req.get('x-mxt-tlo') !== '1' && !K.inner(req)) {
    pool.query('UPDATE sessions SET last_seen_at = now(), ip = $2 WHERE token_hash = $1', [h, req.ip]).catch(e => console.error('sesja', e.message));
    if (x.device_id) pool.query('UPDATE user_devices SET last_seen_at = now() WHERE id = $1', [x.device_id]).catch(() => {});
  }
  if (needs2fa(x) && !has2fa(x) && !x.twofa_due_at) {
    x.twofa_due_at = new Date(now + u.okres_2fa_dni * 864e5);
    await pool.query('UPDATE users SET twofa_due_at = $2 WHERE id = $1 AND twofa_due_at IS NULL', [x.id, x.twofa_due_at]);
  }
  x.must_setup_2fa = needs2fa(x) && !has2fa(x) && new Date(x.twofa_due_at) <= new Date();
  x.reauth = !!x.reauth_at && now - new Date(x.reauth_at) < REAUTH_MIN * 60e3;
  req.sessionHash = h; req.sid = x.sid;
  return x;
}

// ---------- limity logowania ----------
// Od 5. błędu przerwa rośnie: 1, 2, 5, 15, 30, 60 minut. Liczone osobno dla loginu z jednej sieci, dla loginu i dla całej sieci.
const STEPS = [1, 2, 5, 15, 30, 60];
const pause = (n, from) => n < from ? 0 : STEPS[Math.min(n - from, STEPS.length - 1)];
const keysOf = (login, ip) => [['a', `${login}|${K.netOf(ip)}`, 5], ['l', login, 20], ['i', K.netOf(ip), 40]].map(([t, v, from]) => ({ t, key: t + ':' + sha(v).slice(0, 40), from }));
async function limited(login, ip, knownDevice) {
  const keys = keysOf(login, ip).filter(k => !(knownDevice && k.t === 'l'));   // atak na cudzy login nie blokuje osoby na jej znanym urządzeniu
  const q = await pool.query('SELECT max(blocked_until) AS t FROM login_limits WHERE key = ANY($1) AND blocked_until > now()', [keys.map(k => k.key)]);
  return q.rows[0].t ? Math.ceil((new Date(q.rows[0].t) - Date.now()) / 1000) : 0;
}
async function failed(login, ip) {
  let worst = 0, own = 0;
  for (const k of keysOf(login, ip)) {
    const n = (await pool.query(`INSERT INTO login_limits (key, fails) VALUES ($1, 1) ON CONFLICT (key) DO UPDATE
      SET fails = CASE WHEN login_limits.last_at < now() - interval '24 hours' THEN 1 ELSE login_limits.fails + 1 END, last_at = now() RETURNING fails`, [k.key])).rows[0].fails;
    const m = pause(n, k.from);
    if (m) await pool.query('UPDATE login_limits SET blocked_until = now() + make_interval(mins => $2) WHERE key = $1', [k.key, m]);
    worst = Math.max(worst, m); if (k.t === 'a') own = n;
    if (k.t === 'i' && n === 40) await A.raise({ kind: 'atak_na_logowanie', level: 'krytyczny', dedup: ip, title: `Automatyczne próby logowania z adresu ${ip}`, details: { ip, kraj: K.countryOf(ip), proby: n } });
  }
  return { minutes: worst, fails: own };
}
async function succeeded(login, ip) {
  const [a] = keysOf(login, ip);
  const q = await pool.query('DELETE FROM login_limits WHERE key = $1 RETURNING fails, last_at', [a.key]);
  await pool.query('DELETE FROM login_limits WHERE key = $1', [keysOf(login, ip)[1].key]);
  return q.rows[0] && Date.now() - new Date(q.rows[0].last_at) < 36e5 ? q.rows[0].fails : 0;
}
// Ten sam mechanizm dla kodów 2FA i ponownego potwierdzania tożsamości (klucz = konto).
async function codeLimited(userId) {
  const r = (await pool.query('SELECT blocked_until FROM login_limits WHERE key = $1 AND blocked_until > now()', ['k:' + userId])).rows[0];
  return r ? Math.ceil((new Date(r.blocked_until) - Date.now()) / 1000) : 0;
}
async function codeFailed(user, req) {
  const n = (await pool.query(`INSERT INTO login_limits (key, fails) VALUES ($1, 1) ON CONFLICT (key) DO UPDATE SET fails = login_limits.fails + 1, last_at = now() RETURNING fails`, ['k:' + user.id])).rows[0].fails;
  const m = pause(n, 5);
  if (m) await pool.query('UPDATE login_limits SET blocked_until = now() + make_interval(mins => $2) WHERE key = $1', ['k:' + user.id, m]);
  if (n === 5) await A.raise({ kind: 'bledne_kody', level: 'krytyczny', userId: user.id, dedup: user.id, title: `${nameOf(user)}: pięć błędnych kodów 2FA po poprawnym haśle`, details: { konto: user.login, ip: req.ip, kraj: K.countryOf(req.ip) } });
}
const codeOk = userId => pool.query('DELETE FROM login_limits WHERE key = $1', ['k:' + userId]);
const waitText = s => s > 90 ? `Spróbuj ponownie za ${Math.ceil(s / 60)} min.` : `Spróbuj ponownie za ${s} s.`;

// ---------- urządzenia ----------
async function deviceFor(req, userId) {
  const t = read(req, DEVICE);
  return t ? (await pool.query('SELECT * FROM user_devices WHERE user_id = $1 AND token_hash = $2', [userId, sha(t)])).rows[0] || null : null;
}
const trusted = d => !!d && !!d.trusted_until && new Date(d.trusted_until) > new Date();

/** Hasło poprawne, brakuje drugiego składnika: sesja oczekująca (10 minut, bez żadnego dostępu). */
async function pend(req, res, u) {
  const t = token();
  await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at, pending, ip, country) VALUES ($1, $2, now() + interval '10 minutes', true, $3, $4)`, [sha(t), u.id, req.ip, K.countryOf(req.ip)]);
  res.cookie(COOKIE, t, cookie(10 * 60e3));
}
async function pendingUser(req) {
  const t = read(req, COOKIE); if (!t) return null;
  return (await pool.query(`SELECT ${USER} FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.pending AND s.expires_at > now()`, [sha(t)])).rows[0] || null;
}

/** Zakończone logowanie: nowa sesja (nowy znacznik), zapis urządzenia, wykrywanie nietypowych logowań. */
async function open(req, res, u, { method = 'haslo', trust = false, fails = 0 } = {}) {
  const { u: st } = await U.get(), adm = isAdmin(u), ip = req.ip, country = K.countryOf(ip), dev = K.deviceOf(req.get('user-agent'));
  const old = read(req, COOKIE); if (old) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [sha(old)]);
  let dt = read(req, DEVICE), d = await deviceFor(req, u.id);
  const seen = (await pool.query(`SELECT count(*)::int AS n, array_remove(array_agg(DISTINCT nullif(country, '')), NULL) AS kraje FROM user_devices WHERE user_id = $1`, [u.id])).rows[0];
  const last = (await pool.query(`SELECT country, created_at FROM sessions WHERE user_id = $1 AND NOT pending AND country <> '' ORDER BY created_at DESC LIMIT 1`, [u.id])).rows[0];
  const fresh = !d, days = adm ? st.zaufane_admin_dni : st.zaufane_dni;
  if (!dt) dt = token();
  d = (await pool.query(`INSERT INTO user_devices (user_id, token_hash, label, kind, ip, country, trusted_until) VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() + make_interval(days => $8) END)
    ON CONFLICT (user_id, token_hash) DO UPDATE SET label = excluded.label, kind = excluded.kind, ip = excluded.ip, country = coalesce(nullif(excluded.country, ''), user_devices.country), last_seen_at = now(),
      trusted_until = coalesce(excluded.trusted_until, user_devices.trusted_until) RETURNING *`, [u.id, sha(dt), dev.label, dev.kind, ip, country, trust && days > 0 && has2fa(u), days])).rows[0];
  const t = token(), ms = adm ? st.sesja_admin_h * 36e5 : Math.min(st.sesja_dni, +process.env.SESSION_DAYS || st.sesja_dni) * 864e5;
  await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at, ip, country, label, kind, device_id, method) VALUES ($1, $2, now() + $3 * interval '1 millisecond', $4, $5, $6, $7, $8, $9)`,
    [sha(t), u.id, ms, ip, country, dev.label, dev.kind, d.id, method]);
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  res.cookie(COOKIE, t, cookie(ms)); res.cookie(DEVICE, dt, cookie(400 * 864e5));
  await audit({ user: u, ip }, 'logowanie', { details: { metoda: method, urzadzenie: dev.label, kraj: country, ...(fresh ? { nowe_urzadzenie: true } : {}) } });

  const base = { konto: u.login, urzadzenie: dev.label, ip, kraj: country };
  if (country && seen.kraje && seen.kraje.length && !seen.kraje.includes(country))
    await A.raise({ kind: 'nowy_kraj', level: 'krytyczny', userId: u.id, dedup: u.id + country, title: `${nameOf(u)}: logowanie z nowego kraju – ${K.countryName(country)}`, details: { ...base, dotychczas: seen.kraje } });
  else if (country && last && last.country !== country && Date.now() - new Date(last.created_at) < 2 * 36e5)
    await A.raise({ kind: 'szybka_zmiana_kraju', level: 'uwaga', userId: u.id, dedup: u.id, title: `${nameOf(u)}: logowanie z dwóch krajów w ciągu 2 godzin`, details: { ...base, poprzednio: last.country } });
  if (fails >= 5) await A.raise({ kind: 'udane_po_bledach', level: 'uwaga', userId: u.id, dedup: u.id, title: `${nameOf(u)}: udane logowanie po ${fails} błędnych próbach`, details: { ...base, bledne_proby: fails } });
  if (fresh && seen.n > 0) {
    await A.raise({ kind: 'nowe_urzadzenie', level: adm ? 'uwaga' : 'info', userId: u.id, dedup: d.id, title: `${nameOf(u)}: logowanie z nowego urządzenia (${dev.label})`, details: base, notifyAll: false });
    await require('../notify').notify([u.id], { kind: 'bezpieczenstwo.urzadzenie', title: 'Nowe logowanie na Twoje konto', body: `${dev.label}${country ? ', ' + K.countryName(country) : ''}. Jeśli to nie Ty, wyloguj to urządzenie i zmień hasło.`,
      link: '/konto', dedup: 'dev-' + d.id }).catch(e => console.error('powiadomienie', e.message));
  }
}

/** Natychmiastowe odcięcie konta: wszystkie sesje, zaufane urządzenia i powiadomienia push. */
async function cut(client, userId, { keep = null, push = true } = {}) {
  const n = (await client.query('DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR token_hash <> $2)', [userId, keep])).rowCount;
  await client.query('UPDATE user_devices SET trusted_until = NULL WHERE user_id = $1', [userId]);
  if (push) await client.query('DELETE FROM push_subscriptions WHERE user_id = $1', [userId]);
  return n;
}
/** Zmiana na koncie właściciela w jego imieniu – baza przepuszcza ją tylko z tym oznaczeniem (db/036). */
async function asSelf(u, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (u.is_owner) await c.query(`SELECT set_config('mxt.wlasciciel', 'tak', true)`);
    const out = await fn(c); await c.query('COMMIT'); return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
const pub = u => { const { rolesOf, ROLES, permsOf } = require('../rbac'); return { id: u.id, login: u.login, fullName: u.full_name || '', role: u.role, owner: D.full(u), mainOwner: !!u.is_owner, roles: rolesOf(u), roleLabels: u.is_owner ? ['Właściciel'] : rolesOf(u).map(r => ROLES[r] || r),
  permissions: permsOf(u), access: D.accessOf(u), mustChangePassword: u.must_change_password, mustSetup2fa: !!u.must_setup_2fa, twofa: { on: has2fa(u), required: needs2fa(u), due: has2fa(u) ? null : u.twofa_due_at || null }, idleMin: isAdmin(u) ? U.peek().u.admin_bezczynnosc_min : 0, readOnly: !!U.peek().a.odczyt, emergency: D.full(u) ? U.active(U.peek().a) : [], hidden: require('../ukryte').list }; };

module.exports = { COOKIE, USER, sha, token, read, cookie, isAdmin, nameOf, has2fa, needs2fa, closed, current, limited, failed, succeeded, codeLimited, codeFailed, codeOk, waitText, deviceFor, trusted, pend, pendingUser, open, cut, asSelf, pub };
