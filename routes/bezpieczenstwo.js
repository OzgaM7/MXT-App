'use strict';
// Strefa bezpieczeństwa (administrator; część operacji wyłącznie właściciel): przegląd, dostęp i uprawnienia, logowania
// i urządzenia, dziennik i alerty, ochrona danych, kopie zapasowe, tryb awaryjny. Konta (role, hasła): routes/konta.js.
const express = require('express'), fs = require('fs');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, ROLES, ROLE_KEYS, ROLE_HELP } = require('../lib/rbac');
const { wrap, bad, idParam, V, UUID } = require('./_util');
const D = require('../lib/bezp/dostep'), H = require('../lib/bezp/konta'), S = require('../lib/bezp/sesje'), U = require('../lib/bezp/ustawienia'), A = require('../lib/bezp/alerty'),
  J = require('../lib/bezp/dziennik'), K = require('../lib/bezp/klient'), B = require('../lib/bezp/kopie'), KOSZ = require('../lib/bezp/kosz'), S3 = require('../lib/bezp/s3');

const r = express.Router(), zone = requirePerm('security.audit');
const P = '/bezpieczenstwo';
// Operacja krytyczna: ponowne potwierdzenie tożsamości najwyżej 5 minut wcześniej (POST /konto/potwierdz).
const confirmed = (req, res, next) => req.user.reauth ? next() : res.status(403).json({ error: 'Potwierdź, że to Ty.', code: 'potwierdz' });
const owner = wrap(async (req, res, next) => { if (!D.full(req.user)) { await D.denied(req, { wymagane: 'właściciel' }); H.assertOwner(req.user); } next(); });
async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const x = await fn(c); await c.query('COMMIT'); return x; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
const NAME = `coalesce(nullif(u.full_name, ''), u.login)`;
// Sesja aktywna = ważna i bez przekroczonej bezczynności (te same granice co lib/bezp/sesje.js).
const ACTIVE = () => { const u = U.peek().u; return `NOT s.pending AND s.expires_at > now() AND s.last_seen_at > now() - CASE WHEN u.role = 'administrator' THEN interval '${Number(u.admin_bezczynnosc_min)} minutes' ELSE interval '${Number(u.bezczynnosc_h)} hours' END`; };
const land = x => ({ ...x, kraj: K.countryName(x.country) });

// ---------- 1. przegląd ----------
async function overview(user) {
  const { u: st, a } = await U.get(), one = async (sql, p) => (await pool.query(sql, p)).rows[0];
  const [ses, bad24, acc, al, seal, kopie, ssl, tokens] = await Promise.all([
    one(`SELECT count(*)::int AS sesje, count(DISTINCT s.user_id)::int AS osoby FROM sessions s JOIN users u ON u.id = s.user_id WHERE ${ACTIVE()} AND u.is_active`),
    one(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'logowanie' AND status = 'odmowa' AND ts > now() - interval '24 hours'`),
    one(`SELECT count(*)::int AS n, count(*) FILTER (WHERE x.dwa)::int AS dwa, count(*) FILTER (WHERE x.adm AND NOT x.dwa)::int AS adm_bez, count(*) FILTER (WHERE x.must_change_password AND x.temp_password_until < now())::int AS wygasle,
        count(*) FILTER (WHERE x.password_changed_at IS NULL)::int AS stare_hasla, count(*) FILTER (WHERE NOT x.is_owner AND x.ost < now() - interval '60 days')::int AS nieuzywane
      FROM (SELECT u.*, (u.totp_enabled_at IS NOT NULL OR EXISTS (SELECT 1 FROM passkeys k WHERE k.user_id = u.id)) AS dwa, (u.role = 'administrator') AS adm,
        coalesce((SELECT max(last_seen_at) FROM user_devices d WHERE d.user_id = u.id), u.created_at) AS ost FROM users u WHERE u.is_active AND u.blocked_at IS NULL) x`),
    pool.query(`SELECT id, level, title, last_ts, count FROM security_alerts WHERE status <> 'zamkniety' AND level <> 'info' ORDER BY (level = 'krytyczny') DESC, last_ts DESC LIMIT 6`),
    one(`SELECT value FROM system_settings WHERE key = 'bezp.dziennik'`), B.status(),
    one('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()').catch(() => null),
    one('SELECT count(*)::int AS n FROM integration_tokens WHERE is_active').catch(() => ({ n: null }))]);
  const ev = await pool.query(`SELECT id, ts, actor_label, action, status, ip FROM audit_logs WHERE module IN ('logowanie', 'konta', 'bezpieczenstwo') OR status = 'odmowa' ORDER BY id DESC LIMIT 8`);
  const last = kopie.ostatnia, days = last ? (Date.now() - new Date(last.started_at)) / 864e5 : null, tips = [];
  const tip = (level, text, link) => tips.push({ level, text, link });
  if (U.active(a).length) tip('krytyczny', 'Działa tryb awaryjny. Wyłącz go, gdy zagrożenie minie.', '?tab=ochrona');
  if (acc.adm_bez) tip('uwaga', `Administratorzy bez 2FA: ${acc.adm_bez}. Każdy włącza je na stronie „Moje konto”.`, '/konto');
  if (!kopie.gotowe) tip('krytyczny', 'Kopie zapasowe nie działają: serwer nie ma klucza szyfrowania (MXT_SECRET_KEY).', '?tab=ochrona');
  else if (!kopie.zewnetrzne) tip('uwaga', 'Podłącz magazyn kopii poza Render. Do tego czasu pobieraj kopię ręcznie.', '?tab=ochrona');
  if (kopie.blad) tip('krytyczny', 'Ostatnia kopia zapasowa się nie powiodła.', '?tab=ochrona');
  if (seal && !seal.value.ok) tip('krytyczny', 'Dziennik zdarzeń nie zgadza się z pieczęciami.', '?tab=historia');
  if (acc.stare_hasla) tip('uwaga', `Konta z hasłem sprzed nowych zasad (15 znaków): ${acc.stare_hasla}.`, '?tab=dostep');
  if (acc.nieuzywane) tip('uwaga', `Konta nieużywane od 60 dni: ${acc.nieuzywane}. Wyłącz niepotrzebne.`, '?tab=dostep');
  const crit = al.rows.some(x => x.level === 'krytyczny') || tips.some(t => t.level === 'krytyczny');
  return {
    stan: crit ? 'krytyczny' : al.rows.length || tips.length ? 'uwaga' : 'ok', osoby: ses.osoby, sesje: ses.sesje, bledne_24h: bad24.n, konta: acc.n, dwa: acc.dwa, dwa_pct: acc.n ? Math.round(acc.dwa / acc.n * 100) : 0,
    kopia: last ? { kiedy: last.started_at, miejsce: last.place, stan: last.place !== 'zewnetrzne' ? 'uwaga' : days > 2 ? 'krytyczny' : 'ok' } : { kiedy: null, stan: 'brak' },
    alerty: al.rows, zdarzenia: ev.rows, zalecenia: tips, awaryjny: U.active(a),
    // Szary = aplikacja nie może tego sama sprawdzić.
    kontrole: [
      { nazwa: 'Dziennik zdarzeń', stan: !seal ? 'brak' : seal.value.ok ? 'ok' : 'krytyczny', opis: !seal ? 'jeszcze nie sprawdzony' : seal.value.ok ? 'zgodny z pieczęciami' : 'zmieniony poza aplikacją', kiedy: seal && seal.value.kiedy },
      { nazwa: 'Szyfrowane połączenie z aplikacją', stan: process.env.COOKIE_SECURE === '1' ? 'ok' : 'uwaga', opis: process.env.COOKIE_SECURE === '1' ? 'HTTPS, bezpieczne ciasteczka' : 'ciasteczka bez flagi Secure' },
      { nazwa: 'Klucz szyfrowania', stan: B.ready() ? 'ok' : 'krytyczny', opis: B.ready() ? 'poza bazą danych' : 'brak w ustawieniach serwera' },
      { nazwa: 'Połączenie z bazą', stan: ssl ? (ssl.ssl ? 'ok' : 'brak') : 'brak', opis: ssl && ssl.ssl ? 'szyfrowane' : 'bez TLS – dopuszczalne tylko w sieci wewnętrznej serwera' },
      { nazwa: 'Kopie i szyfrowanie dysku Render', stan: 'brak', opis: 'aplikacja nie ma do nich wglądu – sprawdź w panelu Render' },
      { nazwa: 'Rejestracja z zewnątrz', stan: 'ok', opis: 'wyłączona – konta zakłada administrator' },
      { nazwa: 'Klucze integracji', stan: tokens.n == null ? 'brak' : 'ok', opis: tokens.n ? 'aktywne: ' + tokens.n : 'brak aktywnych' }]
  };
}
r.get(P + '/przeglad', zone, wrap(async (req, res) => res.json(await overview(req.user))));

// ---------- 2. dostęp i uprawnienia ----------
const roleMatrix = role => D.accessOf({ role, extra_roles: [] });
r.get(P + '/macierz', zone, wrap(async (req, res) => {
  const roles = (await pool.query(`SELECT r.*, (SELECT count(*)::int FROM users u WHERE u.access_role_id = r.id) AS osoby FROM access_roles r ORDER BY lower(r.name)`)).rows;
  res.json({ czynnosci: D.ACTIONS, obszary: Object.entries(D.AREAS).filter(([, x]) => !x.hidden).map(([k, x]) => ({ id: k, nazwa: x.label, opis: x.hint, czynnosci: Object.keys(D.ACTIONS).filter(c => x.base[c]).map(c => ({ id: c, wlasciciel: D.ownerOnly(k + '.' + c) })) })),
    role: ROLE_KEYS.map(k => ({ id: k, nazwa: ROLES[k], opis: ROLE_HELP[k], dostep: roleMatrix(k), wlasciciel: H.HIGH.includes(k) })), indywidualne: roles });
}));
const ACCOUNTS = () => `SELECT ${S.USER}, u.access_role_id, u.blocked_reason, u.password_changed_at, u.created_at, r.name AS rola_nazwa,
    (SELECT max(last_seen_at) FROM user_devices d WHERE d.user_id = u.id) AS aktywnosc, (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND ${ACTIVE()}) AS sesje,
    (SELECT count(*)::int FROM user_access x WHERE x.user_id = u.id AND x.key <> '${D.FULL}' AND (x.expires_at IS NULL OR x.expires_at > now())) AS wyjatkow
  FROM users u LEFT JOIN access_roles r ON r.id = u.access_role_id`;
const canManage = (me, x) => { try { H.assertManage(me, x); return x.id !== me.id; } catch (e) { return false; } };
const accountOut = (me, x) => ({ id: x.id, login: x.login, nazwa: S.nameOf(x), rola: x.role, pelne: !x.is_owner && D.full(x), rola_nazwa: x.is_owner ? 'Właściciel' : D.full(x) ? 'Administrator – pełne uprawnienia' : x.rola_nazwa || ROLES[x.role] || x.role, rola_ind: x.access_role_id, wlasciciel: x.is_owner, aktywne: x.is_active, zablokowane: x.blocked_at, powod: x.blocked_reason,
  termin: x.access_expires_at, dwa: S.has2fa(x), dwa_wymagane: S.needs2fa(x), dwa_wymuszone: x.require_2fa, dwa_termin: S.has2fa(x) ? null : x.twofa_due_at, zmiana_hasla: x.must_change_password, haslo_od: x.password_changed_at, aktywnosc: x.aktywnosc, sesje: x.sesje, wyjatkow: x.wyjatkow, mozna: canManage(me, x) });
r.get(P + '/konta', zone, wrap(async (req, res) => res.json((await pool.query(ACCOUNTS() + ` ORDER BY u.is_owner DESC, u.is_active DESC, (u.role = 'administrator') DESC, ${NAME}`)).rows.map(x => accountOut(req.user, x)))));
const account = async id => { const x = (await pool.query(ACCOUNTS() + ' WHERE u.id = $1', [id])).rows[0]; if (!x) throw bad(404, 'Nie znaleziono konta.'); return x; };
r.get(P + '/konta/:id', zone, idParam, wrap(async (req, res) => {
  const x = await account(req.params.id);
  const ex = (await pool.query(`SELECT x.key, x.allow, x.expires_at, x.reason, x.created_at, ${NAME} AS nadal FROM user_access x LEFT JOIN users u ON u.id = x.granted_by WHERE x.user_id = $1 AND x.key <> '${D.FULL}' AND (x.expires_at IS NULL OR x.expires_at > now())`, [x.id])).rows;
  res.json({ ...accountOut(req.user, x), dostep: D.accessOf(x), z_roli: D.accessOf({ ...x, wyjatki: null, wyjatki_: undefined }), wyjatki: ex });
}));
// Wspólny szkielet zmian na koncie: blokada wiersza, hierarchia, wpis w dzienniku.
const change = (path, action, fn, { own = false, step = false } = {}) => r.post(P + '/konta/:id/' + path, zone, idParam, ...(step ? [confirmed] : []), wrap(async (req, res) => {
  const out = await tx(async c => {
    const t = (await c.query(`SELECT u.*, (SELECT count(*)::int FROM passkeys k WHERE k.user_id = u.id) AS klucze FROM users u WHERE id = $1 FOR UPDATE`, [req.params.id])).rows[0];
    if (!t) throw bad(404, 'Nie znaleziono konta.');
    H.assertManage(req.user, t);
    if (!own && t.id === req.user.id) throw bad(400, 'Własnym kontem zarządzasz na stronie „Moje konto”.');
    if (t.is_owner && !own) throw bad(403, 'Konto właściciela jest chronione.');
    const d = await fn(c, t, req.body || {}, req);
    await audit(req, action, { resource: 'users', resourceId: t.id, details: { konto: t.login, ...d }, client: c });
    return { t, d };
  });
  if (out.d && out.d.alert) await A.raise(out.d.alert);
  res.json(accountOut(req.user, await account(req.params.id)));
}));
change('blokada', 'konto.blokada', async (c, t, b) => {
  const why = V.str(b.powod, 300);
  await c.query('UPDATE users SET blocked_at = now(), blocked_reason = $2, updated_at = now() WHERE id = $1', [t.id, why]);
  return { powod: why, zakonczone_sesje: await S.cut(c, t.id) };
});
change('odblokuj', 'konto.odblokowanie', async (c, t) => { await c.query(`UPDATE users SET blocked_at = NULL, blocked_reason = '', updated_at = now() WHERE id = $1`, [t.id]); return {}; });
change('wymus-haslo', 'konto.wymuszenie_hasla', async (c, t) => { await c.query('UPDATE users SET must_change_password = true, updated_at = now() WHERE id = $1', [t.id]); return {}; });
change('termin', 'konto.termin', async (c, t, b) => {
  const d = V.date(b.data, 'Termin dostępu');
  // Dostęp do końca wybranego dnia czasu polskiego.
  const x = (await c.query(`UPDATE users SET access_expires_at = CASE WHEN $2::date IS NULL THEN NULL ELSE (($2::date + 1)::timestamp AT TIME ZONE 'Europe/Warsaw') END, updated_at = now() WHERE id = $1 RETURNING access_expires_at <= now() AS minal`, [t.id, d])).rows[0];
  if (x.minal) await S.cut(c, t.id);
  return { do: d || 'bezterminowo' };
});
change('2fa-wymagane', 'konto.2fa_wymagane', async (c, t, b) => {
  const on = !!b.wlacz, { u } = await U.get();
  await c.query('UPDATE users SET require_2fa = $2, twofa_due_at = CASE WHEN $2 AND totp_enabled_at IS NULL THEN now() + make_interval(days => $3) END, updated_at = now() WHERE id = $1', [t.id, on, u.okres_2fa_dni]);
  return { wlacz: on };
});
change('2fa-reset', '2fa.reset', async (c, t, b, req) => {
  const { u } = await U.get();
  await c.query('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0, twofa_due_at = now() + make_interval(days => $2), updated_at = now() WHERE id = $1', [t.id, u.okres_2fa_dni]);
  await c.query('DELETE FROM passkeys WHERE user_id = $1', [t.id]); await c.query('DELETE FROM recovery_codes WHERE user_id = $1', [t.id]);
  return { zakonczone_sesje: await S.cut(c, t.id), alert: { kind: 'zmiana_2fa', level: 'krytyczny', userId: t.id, dedup: t.id + 'reset', title: `${S.nameOf(t)}: 2FA zresetowane przez ${req.user.login}`, details: { konto: t.login, wykonal: req.user.login } } };
}, { step: true });
change('wyloguj', 'sesja.wylogowanie_konta', async (c, t) => ({ zakonczone_sesje: await S.cut(c, t.id, { push: false }) }));
// Pełne uprawnienia właściciela dla administratora: nadaje i odbiera wyłącznie właściciel.
change('pelne', 'uprawnienia.pelne', async (c, t, b, req) => {
  if (!req.user.is_owner) throw bad(403, 'Pełne uprawnienia nadaje i odbiera tylko właściciel.');
  const on = b.wlacz === true;
  if (on && (t.role !== 'administrator' || !t.is_active || t.blocked_at)) throw bad(409, 'Pełne uprawnienia może mieć tylko aktywny administrator.');
  if (on) await c.query(`INSERT INTO user_access (user_id, key, allow, granted_by) VALUES ($1, $2, true, $3) ON CONFLICT (user_id, key) DO UPDATE SET allow = true, expires_at = NULL, granted_by = excluded.granted_by, created_at = now()`, [t.id, D.FULL, req.user.id]);
  else await c.query('DELETE FROM user_access WHERE user_id = $1 AND key = $2', [t.id, D.FULL]);
  return { wlacz: on, alert: { kind: 'pelne_uprawnienia', level: on ? 'uwaga' : 'info', userId: t.id, dedup: t.id + on, title: `${S.nameOf(t)}: ${on ? 'nadano' : 'odebrano'} pełne uprawnienia właściciela`, details: { konto: t.login, wykonal: req.user.login } } };
}, { step: true });
r.put(P + '/konta/:id/uprawnienie', zone, idParam, wrap(async (req, res) => {
  const b = req.body || {}, key = String(b.klucz || ''), allow = b.zezwol === null || b.zezwol === undefined ? null : !!b.zezwol;
  const until = b.do ? new Date(b.do) : null;
  if (until && !(until > new Date() && until - Date.now() < 366 * 864e5)) throw bad(400, 'Termin uprawnienia: od teraz do roku.');
  const t = await account(req.params.id);
  H.assertManage(req.user, t); H.assertGrant(req.user, t, key, allow);
  await tx(async c => {
    if (allow === null) await c.query('DELETE FROM user_access WHERE user_id = $1 AND key = $2', [t.id, key]);
    else await c.query(`INSERT INTO user_access (user_id, key, allow, expires_at, reason, granted_by) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (user_id, key) DO UPDATE SET allow = excluded.allow, expires_at = excluded.expires_at, reason = excluded.reason, granted_by = excluded.granted_by, created_at = now()`, [t.id, key, allow, until, V.str(b.powod, 300), req.user.id]);
    const [a, k] = key.split('.');
    await audit(req, 'uprawnienia.zmiana', { resource: 'users', resourceId: t.id, client: c, details: { konto: t.login, obszar: D.AREAS[a].label, czynnosc: D.ACTIONS[k], do: until ? until.toISOString() : null, powod: V.str(b.powod, 300) },
      before: { dostep: D.may(t, a, k) }, after: { dostep: allow === null ? 'według roli' : allow } });
  });
  const x = await account(t.id);
  res.json({ dostep: D.accessOf(x) });
}));
r.put(P + '/konta/:id/rola', zone, idParam, wrap(async (req, res) => {
  const t = await account(req.params.id), id = V.uuid((req.body || {}).rola, 'Rola');
  H.assertManage(req.user, t);
  if (t.is_owner || t.id === req.user.id) throw bad(403, 'Tego konta nie można zmienić.');
  const x = id ? (await pool.query('SELECT * FROM access_roles WHERE id = $1', [id])).rows[0] : null;
  if (id && !x) throw bad(404, 'Nie znaleziono roli.');
  if (x) { H.assertRoles(req.user, t, { role: x.base_role, extra_roles: [] }); for (const [k, v] of Object.entries(x.access)) H.assertGrant(req.user, t, k, v); }
  // Rola indywidualna ustawia też rolę bazową konta.
  await pool.query('UPDATE users SET access_role_id = $2, role = coalesce($3, role), extra_roles = CASE WHEN $3::text IS NULL THEN extra_roles ELSE $4 END, updated_at = now() WHERE id = $1', [t.id, id, x && x.base_role, '{}']);
  await audit(req, 'konto.rola', { resource: 'users', resourceId: t.id, details: { konto: t.login, rola: x ? x.name : 'bez roli indywidualnej' } });
  res.json(accountOut(req.user, await account(t.id)));
}));
// Role indywidualne.
function roleInput(req) {
  const b = req.body || {}, access = {};
  for (const [k, v] of Object.entries(b.dostep || {})) { if (!D.validKey(k)) throw bad(400, 'Nieznane uprawnienie.'); access[k] = !!v; }
  const base = V.oneOf(b.rola, ROLE_KEYS.filter(x => x !== 'administrator'), 'Rola bazowa'), name = V.str(b.nazwa, 60, true, 'Nazwa roli');
  if (name.length < 2) throw bad(400, 'Nazwa roli: co najmniej 2 znaki.');
  H.assertRoles(req.user, null, { role: base }); for (const [k, v] of Object.entries(access)) H.assertGrant(req.user, { id: null }, k, v);
  return { name, base, access };
}
r.post(P + '/role', zone, wrap(async (req, res) => {
  const x = roleInput(req), q = (await pool.query('INSERT INTO access_roles (name, base_role, access, created_by) VALUES ($1, $2, $3, $4) RETURNING *', [x.name, x.base, JSON.stringify(x.access), req.user.id])).rows[0];
  await audit(req, 'rola.utworzenie', { resource: 'access_roles', resourceId: q.id, details: { nazwa: x.name, bazowa: x.base }, after: x.access }); res.status(201).json(q);
}));
r.patch(P + '/role/:id', zone, idParam, wrap(async (req, res) => {
  const old = (await pool.query('SELECT * FROM access_roles WHERE id = $1', [req.params.id])).rows[0]; if (!old) throw bad(404, 'Nie znaleziono roli.');
  if (!D.full(req.user) && Object.keys(old.access).some(D.ownerOnly)) throw bad(403, 'Rolę z dostępem do finansów zmienia właściciel.');
  const x = roleInput(req);
  await tx(async c => {
    await c.query('UPDATE access_roles SET name = $2, base_role = $3, access = $4, updated_at = now() WHERE id = $1', [old.id, x.name, x.base, JSON.stringify(x.access)]);
    await c.query('UPDATE users SET role = $2 WHERE access_role_id = $1 AND role <> $2', [old.id, x.base]);
    await audit(req, 'rola.zmiana', { resource: 'access_roles', resourceId: old.id, details: { nazwa: x.name, bazowa: x.base }, before: old.access, after: x.access, client: c });
  });
  res.json({ ok: true });
}));
r.delete(P + '/role/:id', zone, idParam, wrap(async (req, res) => {
  const n = (await pool.query('SELECT count(*)::int AS n FROM users WHERE access_role_id = $1', [req.params.id])).rows[0].n;
  if (n) throw bad(409, `Rolę ma ${n === 1 ? 'jedna osoba' : 'osób: ' + n}. Najpierw zmień ją na kontach.`);
  const q = (await pool.query('DELETE FROM access_roles WHERE id = $1 RETURNING name', [req.params.id])).rows[0]; if (!q) throw bad(404, 'Nie znaleziono roli.');
  await audit(req, 'rola.usuniecie', { resource: 'access_roles', resourceId: req.params.id, details: { nazwa: q.name } }); res.json({ ok: true });
}));

// ---------- 3. logowania i urządzenia ----------
r.get(P + '/sesje', zone, wrap(async (req, res) => {
  const q = await pool.query(`SELECT s.id, s.user_id, ${NAME} AS nazwa, u.login, u.role, u.is_owner, s.label, s.kind, s.ip, s.country, s.created_at, s.last_seen_at, s.method, (s.token_hash = $1) AS to, d.trusted_until
    FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN user_devices d ON d.id = s.device_id WHERE ${ACTIVE()} ORDER BY (s.token_hash = $1) DESC, s.last_seen_at DESC LIMIT 300`, [req.sessionHash]);
  res.json(q.rows.map(({ role, is_owner, ...x }) => land({ ...x, mozna: canManage(req.user, { id: x.user_id, role, is_owner }) || x.user_id === req.user.id })));
}));
r.delete(P + '/sesje/:id', zone, idParam, wrap(async (req, res) => {
  const s = (await pool.query('SELECT s.id, s.device_id, u.id AS uid, u.login, u.role, u.is_owner FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = $1', [req.params.id])).rows[0];
  if (!s) throw bad(404, 'Ta sesja już się zakończyła.');
  H.assertManage(req.user, { ...s, id: s.uid });
  await pool.query('DELETE FROM sessions WHERE id = $1', [s.id]);
  await pool.query('UPDATE user_devices SET trusted_until = NULL WHERE id = $1', [s.device_id]);
  await audit(req, 'sesja.zakonczenie', { resource: 'users', resourceId: s.uid, details: { konto: s.login } }); res.json({ ok: true });
}));
r.get(P + '/logowania', zone, wrap(async (req, res) => {
  const q = await pool.query(`SELECT id, ts, actor_label, status, ip, details FROM audit_logs WHERE action = 'logowanie' ${req.query.bledne === '1' ? `AND status = 'odmowa'` : ''} ORDER BY id DESC LIMIT 100`);
  res.json(q.rows.map(x => ({ id: x.id, ts: x.ts, login: x.actor_label || (x.details || {}).login || '', ok: x.status === 'ok', ip: x.ip, kraj: K.countryName((x.details || {}).kraj || K.countryOf(x.ip || '')), urzadzenie: (x.details || {}).urzadzenie || '', metoda: (x.details || {}).metoda || '', powod: (x.details || {}).powod || '' })));
}));
r.get(P + '/urzadzenia', zone, wrap(async (req, res) => {
  const q = await pool.query(`SELECT d.id, d.user_id, ${NAME} AS nazwa, u.login, u.role, u.is_owner, d.label, d.kind, d.country, d.first_seen_at, d.last_seen_at, d.trusted_until FROM user_devices d JOIN users u ON u.id = d.user_id WHERE d.trusted_until > now() ORDER BY d.last_seen_at DESC LIMIT 200`);
  res.json(q.rows.map(({ role, is_owner, ...x }) => land({ ...x, mozna: canManage(req.user, { id: x.user_id, role, is_owner }) || x.user_id === req.user.id })));
}));
r.post(P + '/urzadzenia/:id/cofnij', zone, idParam, wrap(async (req, res) => {
  const d = (await pool.query('SELECT d.id, d.label, u.id AS uid, u.login, u.role, u.is_owner FROM user_devices d JOIN users u ON u.id = d.user_id WHERE d.id = $1', [req.params.id])).rows[0];
  if (!d) throw bad(404, 'Nie znaleziono urządzenia.');
  H.assertManage(req.user, { ...d, id: d.uid });
  await pool.query('UPDATE user_devices SET trusted_until = NULL WHERE id = $1', [d.id]);
  await audit(req, 'urzadzenie.cofniecie_zaufania', { resource: 'users', resourceId: d.uid, details: { konto: d.login, urzadzenie: d.label } }); res.json({ ok: true });
}));

// ---------- 4. dziennik i alerty ----------
const like = s => '%' + String(s).trim().slice(0, 80).replace(/[\\%_]/g, m => '\\' + m) + '%';
function logWhere(q) {
  const w = [], p = [], add = (sql, v) => { p.push(v); w.push(sql.replace(/\?/g, '$' + p.length)); };
  if (['ok', 'odmowa', 'blad'].includes(q.status)) add('status = ?', q.status);
  if (['user', 'agent', 'system', 'anonim'].includes(q.actor_type)) add('actor_type = ?', q.actor_type);
  if (/^[a-z]{2,30}$/.test(q.modul || '')) add('module = ?', q.modul);
  if (UUID.test(q.osoba || '')) add('actor_id = ?', q.osoba);
  if (q.od) add(`ts >= (?::date)::timestamp AT TIME ZONE 'Europe/Warsaw'`, V.date(q.od, 'Od'));
  if (q.do) add(`ts < (?::date + 1)::timestamp AT TIME ZONE 'Europe/Warsaw'`, V.date(q.do, 'Do'));
  if (q.q) add('(action ILIKE ? OR actor_label ILIKE ? OR resource ILIKE ? OR resource_id ILIKE ? OR ip ILIKE ? OR details::text ILIKE ?)', like(q.q));
  const before = parseInt(q.przed, 10); if (before > 0) add('id < ?', before);
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', p };
}
r.get('/audit', zone, wrap(async (req, res) => { const { sql, p } = logWhere(req.query); res.json((await pool.query(`SELECT * FROM audit_logs ${sql} ORDER BY id DESC LIMIT 100`, p)).rows); }));
r.get('/audit/xlsx', zone, wrap(async (req, res) => {
  const { sql, p } = logWhere(req.query), xlsx = require('../lib/xlsx'), rows = (await pool.query(`SELECT * FROM audit_logs ${sql} ORDER BY id DESC LIMIT 20000`, p)).rows;
  const buf = await xlsx.build([{ name: 'Dziennik zdarzeń', rows, columns: [{ header: 'Data', key: 'ts', type: 'datetime', width: 18 }, { header: 'Użytkownik', key: 'actor_label', width: 20 }, { header: 'Operacja', key: 'action', width: 28 }, { header: 'Moduł', key: 'module' }, { header: 'Rekord', key: 'resource', width: 30 },
    { header: 'Identyfikator', key: 'resource_id', width: 38 }, { header: 'Wynik', key: 'status' }, { header: 'Adres IP', key: 'ip', width: 18 }, { header: 'Przed', key: 'old_value', width: 40 }, { header: 'Po', key: 'new_value', width: 40 }, { header: 'Szczegóły', key: 'details', width: 48 }] }], { title: 'MXT – dziennik zdarzeń' });
  await xlsx.send(res, buf, 'Dziennik', { resource: 'audit_logs', details: { zestawienie: 'Dziennik zdarzeń', od: req.query.od, do: req.query.do } });
}));
r.post('/audit/sprawdz', zone, wrap(async (req, res) => { const x = await J.check(); await audit(req, 'dziennik.sprawdzenie', { details: { zgodny: x.ok, wpisy: x.wpisy } }); res.json(x); }));
r.get(P + '/alerty', zone, wrap(async (req, res) => {
  const q = await pool.query(`SELECT a.*, ${NAME} AS osoba, u.role, u.is_owner, u.blocked_at, u.is_active, coalesce(nullif(h.full_name, ''), h.login) AS obsluzyl FROM security_alerts a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN users h ON h.id = a.handled_by
    WHERE ${req.query.archiwum === '1' ? `a.status = 'zamkniety'` : `a.status <> 'zamkniety'`} ORDER BY array_position(ARRAY['krytyczny', 'uwaga', 'info'], a.level), a.last_ts DESC LIMIT 200`);
  res.json(q.rows.map(({ role, is_owner, blocked_at, is_active, ...a }) => ({ ...a, osoba: a.user_id ? a.osoba : null, mozna: !!a.user_id && !!is_active && !blocked_at && canManage(req.user, { id: a.user_id, role, is_owner }) })));
}));
r.patch(P + '/alerty/:id', zone, wrap(async (req, res) => {
  const b = req.body || {}, st = V.oneOf(b.status, ['w_toku', 'zamkniety'], 'Status');
  if (!/^\d{1,18}$/.test(req.params.id)) throw bad(404, 'Nie znaleziono alertu.');
  const a = (await pool.query('SELECT * FROM security_alerts WHERE id = $1', [req.params.id])).rows[0]; if (!a) throw bad(404, 'Nie znaleziono alertu.');
  // Alertu o własnym koncie nie zamyka jego bohater – chyba że to właściciel.
  if (a.user_id === req.user.id && !D.full(req.user)) throw bad(403, 'Alert dotyczący Twojego konta zamyka inny administrator albo właściciel.');
  await pool.query('UPDATE security_alerts SET status = $2, note = $3, handled_by = $4, handled_at = now() WHERE id = $1', [a.id, st, V.str(b.notatka, 500) || a.note, req.user.id]);
  await audit(req, 'alert.' + (st === 'zamkniety' ? 'zamkniecie' : 'przejecie'), { resource: 'security_alerts', resourceId: a.id, details: { alert: a.title, notatka: V.str(b.notatka, 500) } });
  res.json({ ok: true });
}));

// ---------- 5. ochrona danych i systemu ----------
r.get(P + '/ochrona', zone, wrap(async (req, res) => {
  const { u: st, a } = await U.get(), [ex, trash, tok, kop, who, phone] = await Promise.all([
    pool.query(`SELECT e.id, e.label, e.rows, e.status, e.created_at, e.expires_at, ${NAME} AS osoba FROM export_requests e JOIN users u ON u.id = e.user_id WHERE e.status = 'oczekuje' OR e.created_at > now() - interval '7 days' ORDER BY (e.status = 'oczekuje') DESC, e.created_at DESC LIMIT 30`),
    pool.query('SELECT count(*)::int AS n FROM deleted_records WHERE restored_at IS NULL'),
    pool.query(`SELECT count(*)::int AS n FROM integration_tokens WHERE is_active`).catch(() => ({ rows: [{ n: 0 }] })), B.status(),
    pool.query(`SELECT value FROM system_settings WHERE key = 'bezp.awaryjny'`), pool.query(`SELECT value ? 'key_hash' AS jest FROM system_settings WHERE key = 'asystent'`)]);
  const env = k => !!process.env[k];
  res.json({ wlasciciel: D.full(req.user), glowny: !!req.user.is_owner, ustawienia: st, zakresy: U.LIMITS, eksporty: ex.rows, kosz: trash.rows[0].n, kopie: kop, awaryjny: a, awaryjny_od: (who.rows[0] || { value: {} }).value.od || null,
    // Klucze i sekrety: tylko informacja, czy są ustawione – wartości nigdy nie opuszczają serwera.
    klucze: [['Szyfrowanie danych i czatu', env('MXT_SECRET_KEY')], ['Claude (asystent, odczyt dokumentów)', env('ANTHROPIC_API_KEY')], ['Poczta (SMTP)', env('SMTP_HOST')], ['Asystent telefoniczny', !!(phone.rows[0] || {}).jest], ['Magazyn kopii', S3.configured()]].map(([nazwa, jest]) => ({ nazwa, jest })), tokeny: tok.rows[0].n });
}));
r.put(P + '/ustawienia', zone, owner, confirmed, wrap(async (req, res) => {
  const b = req.body || {}, { u: st } = await U.get(), next = {};
  for (const [k, v] of Object.entries(b)) {
    if (!(k in U.DEFAULTS)) throw bad(400, 'Nieznane ustawienie.');
    if (U.LIMITS[k]) { const n = V.num(v, U.LIMITS[k][0], U.LIMITS[k][1], 'Wartość'); if (!Number.isInteger(n)) throw bad(400, 'Podaj liczbę całkowitą.'); next[k] = n; } else next[k] = v === true;
  }
  if (!Object.keys(next).length) throw bad(400, 'Brak zmian.');
  const before = Object.fromEntries(Object.keys(next).map(k => [k, st[k]]));
  await tx(async c => { await U.save('bezp.ustawienia', { ...st, ...next }, req.user.id, c); await audit(req, 'bezp.ustawienia', { resource: 'system_settings', details: {}, before, after: next, client: c }); });
  U.reset();
  await A.raise({ kind: 'zmiana_konfiguracji', level: 'uwaga', dedup: Object.keys(next).sort().join(), title: 'Zmieniono ustawienia bezpieczeństwa', details: { wykonal: req.user.login, zmiany: next } });
  res.json((await U.get()).u);
}));
r.post(P + '/eksporty/:id/decyzja', zone, owner, idParam, wrap(async (req, res) => {
  const ok = (req.body || {}).zgoda === true;
  const x = (await pool.query(`UPDATE export_requests SET status = $2, decided_by = $3, decided_at = now(), expires_at = now() + interval '24 hours' WHERE id = $1 AND status = 'oczekuje' RETURNING *`, [req.params.id, ok ? 'zgoda' : 'odmowa', req.user.id])).rows[0];
  if (!x) throw bad(409, 'Ta prośba została już rozpatrzona.');
  await audit(req, 'eksport.zgoda', { status: ok ? 'ok' : 'odmowa', resource: 'export_requests', resourceId: x.id, details: { zestawienie: x.label, wiersze: x.rows } });
  await require('../lib/notify').notify([x.user_id], { kind: 'bezpieczenstwo.eksport', title: ok ? 'Zgoda na eksport' : 'Brak zgody na eksport', body: ok ? `${x.label}: pobierz plik ponownie w ciągu 24 godzin.` : x.label, link: '/start' });
  res.json({ ok: true });
}));
r.get(P + '/kosz', zone, wrap(async (req, res) => {
  const { u: st } = await U.get();
  const q = await pool.query(`SELECT d.id, d.table_name, d.label, d.deleted_at, jsonb_array_length(d.rows) AS wierszy, ${NAME} AS osoba FROM deleted_records d LEFT JOIN users u ON u.id = d.deleted_by WHERE d.restored_at IS NULL ORDER BY d.deleted_at DESC LIMIT 200`);
  res.json({ dni: st.kosz_dni, wpisy: q.rows.map(x => ({ ...x, rodzaj: KOSZ.NAMES[x.table_name] || x.table_name })) });
}));
r.post(P + '/kosz/:id/przywroc', zone, idParam, wrap(async (req, res) => {
  const x = await tx(async c => { const d = await KOSZ.restore(c, req.params.id, req.user.id); await audit(req, 'kosz.przywrocenie', { resource: d.table_name, resourceId: d.record_id, details: { nazwa: d.label }, client: c }); return d; });
  res.json({ ok: true, nazwa: x.label });
}));

// ---------- kopie zapasowe ----------
r.get(P + '/kopie', zone, wrap(async (req, res) => res.json((await pool.query(`SELECT b.*, ${NAME} AS osoba FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.started_at DESC LIMIT 50`)).rows.map(b => ({ ...b, plik: b.place === 'zewnetrzne' ? !b.removed_at && S3.configured() : fs.existsSync(B.fileOf(b.id)) })))));
r.post(P + '/kopie', zone, owner, confirmed, wrap(async (req, res) => { const b = await B.make({ user: req.user, req }); if (b.status !== 'ok') throw bad(422, 'Kopia nie powiodła się: ' + b.error); res.status(201).json(b); }));
r.post(P + '/kopie/:id/test', zone, owner, confirmed, idParam, wrap(async (req, res) => { const b = await B.test(req.params.id, req); if (!b.restore_ok) throw bad(422, 'Próba odtworzenia nie powiodła się: ' + b.error); res.json(b); }));
r.get(P + '/kopie/:id/plik', zone, owner, confirmed, idParam, wrap(async (req, res) => {
  const b = (await pool.query(`SELECT * FROM backups WHERE id = $1 AND status = 'ok'`, [req.params.id])).rows[0], x = b && await B.fetchFile(b);
  if (!x) throw bad(404, 'Plik tej kopii nie jest już dostępny. Wykonaj nową kopię.');
  res.set({ 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(x.f).size, 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename="mxt-kopia-${new Date(b.started_at).toISOString().slice(0, 10)}.mxtkopia"` });
  await audit(req, 'kopia.pobranie', { resource: 'backups', resourceId: b.id });
  const s = fs.createReadStream(x.f); s.pipe(res);
  // „Pobrana” dopiero po wysłaniu całego pliku.
  res.on('finish', () => { if (x.temp) B.drop(x.f); pool.query(`UPDATE backups SET place = 'pobrana' WHERE id = $1 AND place = 'tymczasowa'`, [b.id]).catch(() => {}); });
}));

// ---------- tryb awaryjny (wyłącznie właściciel) ----------
const EMERGENCY = {
  wyloguj: 'Wylogowano wszystkich użytkowników', hasla: 'Wymuszono zmianę haseł', logowania: 'Wstrzymano nowe logowania pracowników', odczyt: 'Włączono tryb tylko do odczytu', eksport: 'Zablokowano wszystkie eksporty',
  zawieszenie: 'Zawieszono dostęp pracowników', lockdown: 'LOCKDOWN – dostęp ma tylko właściciel'
};
const EMERGENCY_OFF = { logowania: 'Przywrócono logowanie pracowników', odczyt: 'Wyłączono tryb tylko do odczytu', eksport: 'Odblokowano eksport danych', zawieszenie: 'Przywrócono dostęp pracowników', lockdown: 'Zakończono LOCKDOWN' };
r.post(P + '/awaryjny', zone, owner, confirmed, wrap(async (req, res) => {
  const b = req.body || {}, op = String(b.operacja || ''), on = b.wlacz !== false;
  if (!Object.hasOwn(EMERGENCY, op)) throw bad(400, 'Nieznana operacja.');
  if (on && String(b.potwierdzenie || '').trim().toUpperCase() !== (op === 'lockdown' ? 'LOCKDOWN' : 'POTWIERDZAM')) throw bad(400, `Wpisz słowo ${op === 'lockdown' ? 'LOCKDOWN' : 'POTWIERDZAM'}.`);
  const d = await tx(async c => {
    const out = {};
    if (op === 'wyloguj' || op === 'hasla') {
      if (!on) throw bad(400, 'Tej operacji nie da się wyłączyć.');
      if (op === 'hasla') out.konta = (await c.query('UPDATE users SET must_change_password = true WHERE is_active AND NOT is_owner AND id <> $1', [req.user.id])).rowCount;
      out.sesje = (await c.query('DELETE FROM sessions WHERE token_hash <> $1' + (op === 'hasla' ? ' AND user_id <> $2' : ' AND $2::uuid IS NOT NULL'), [req.sessionHash, req.user.id])).rowCount;
      await c.query('UPDATE user_devices SET trusted_until = NULL WHERE user_id <> $1', [req.user.id]);
    } else {
      const { a } = await U.get();
      await U.save('bezp.awaryjny', { ...a, [op]: on, od: on ? new Date().toISOString() : a.od }, req.user.id, c);
      if (on && op === 'zawieszenie') out.sesje = (await c.query(`DELETE FROM sessions s USING users u WHERE u.id = s.user_id AND u.role <> 'administrator' AND NOT u.is_owner`)).rowCount;
      if (on && op === 'lockdown') { out.sesje = (await c.query('DELETE FROM sessions s USING users u WHERE u.id = s.user_id AND NOT ' + D.FULL_SQL)).rowCount; await c.query('UPDATE user_devices SET trusted_until = NULL WHERE user_id <> $1', [req.user.id]); }
    }
    await c.query('UPDATE sessions SET reauth_at = NULL WHERE token_hash = $1', [req.sessionHash]);   // następna operacja wymaga ponownego potwierdzenia
    await audit(req, 'awaryjny.' + op, { resource: 'system', details: { wlaczono: on, ...out }, client: c });
    return out;
  });
  U.reset();
  // Wyłączenie trybu zamyka jego alert; informacja o powrocie do pracy nie jest zagrożeniem.
  if (!on) await pool.query(`UPDATE security_alerts SET status = 'zamkniety', handled_by = $2, handled_at = now() WHERE kind = 'tryb_awaryjny' AND dedup = $1 AND status <> 'zamkniety'`, [op, req.user.id]);
  await A.raise({ kind: 'tryb_awaryjny', level: on ? 'krytyczny' : 'info', dedup: on ? op : op + '-koniec', title: on ? EMERGENCY[op] : EMERGENCY_OFF[op], details: { wykonal: req.user.login, ...d }, notifyAll: true });
  res.json({ awaryjny: (await U.get()).a, ...d });
}));
// Przekazanie roli właściciela innemu administratorowi – tylko sam właściciel.
r.post(P + '/wlasciciel', zone, owner, confirmed, wrap(async (req, res) => {
  if (!req.user.is_owner) throw bad(403, 'Rolę przekazuje tylko właściciel.');
  const b = req.body || {}, id = V.uuid(b.konto, 'Konto', true);
  if (String(b.potwierdzenie || '').trim().toUpperCase() !== 'PRZEKAZUJĘ') throw bad(400, 'Wpisz słowo PRZEKAZUJĘ.');
  const t = await account(id);
  if (t.is_owner || t.role !== 'administrator' || !t.is_active || t.blocked_at) throw bad(409, 'Rolę można przekazać tylko aktywnemu administratorowi.');
  if (!S.has2fa(t)) throw bad(409, 'Nowy właściciel musi najpierw włączyć 2FA.');
  await S.asSelf(req.user, async c => {
    await c.query('UPDATE users SET is_owner = false WHERE id = $1', [req.user.id]);
    await c.query('UPDATE users SET is_owner = true, access_expires_at = NULL, access_role_id = NULL WHERE id = $1', [t.id]);
    await c.query('DELETE FROM user_access WHERE user_id = $1', [t.id]);
    await audit(req, 'konto.przekazanie_wlasciciela', { resource: 'users', resourceId: t.id, details: { nowy: t.login }, client: c });
  });
  await A.raise({ kind: 'nowy_wlasciciel', level: 'krytyczny', userId: t.id, dedup: t.id, title: `Rola właściciela przekazana: ${S.nameOf(t)}`, details: { poprzedni: req.user.login } });
  res.json({ ok: true });
}));

module.exports = r;
