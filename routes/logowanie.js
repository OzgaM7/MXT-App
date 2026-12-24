'use strict';
// Logowanie i bezpieczeństwo własnego konta: hasło, drugi składnik (aplikacja Authenticator, klucz dostępu, kod odzyskiwania),
// urządzenia i sesje. Trasy działają przed strażnikiem modułów – także dla konta, które musi dopiero zmienić hasło albo włączyć 2FA.
const express = require('express'), bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { wrap, bad, V, UUID } = require('./_util');
const S = require('../lib/bezp/sesje'), T = require('../lib/bezp/dwa'), U = require('../lib/bezp/ustawienia'), K = require('../lib/bezp/klient'), A = require('../lib/bezp/alerty');
const presence = require('../lib/obecnosc'), secrets = require('../lib/secrets');

const r = express.Router();
const BAD_LOGIN = 'Nieprawidłowy login lub hasło';
// Stały czas odpowiedzi przy nieistniejącym loginie (nie zdradza, które loginy istnieją).
const DUMMY_HASH = bcrypt.hashSync('nieistniejace-konto', 12);
const by = (u, req) => ({ user: u, ip: req.ip });
const byId = async id => (await pool.query(`SELECT ${S.USER}, u.password_hash FROM users u WHERE u.id = $1`, [id])).rows[0];
const methods = async u => ({ aplikacja: !!u.totp_enabled_at, klucz: u.klucze > 0, kody: (await T.codesLeft(u.id)) > 0 });

/** Konto po poprawnym haśle albo kluczu: czy może się teraz zalogować (blokada, termin, tryb awaryjny). */
async function refused(req, u) {
  const { a } = await U.get();
  const why = S.closed(u, a) || (a.logowania && !S.isAdmin(u) ? 'Nowe logowania są chwilowo wstrzymane.' : '') ||
    (u.must_change_password && u.temp_password_until && new Date(u.temp_password_until) < new Date() ? 'Hasło tymczasowe wygasło. Poproś administratora o nowe.' : '');
  if (why) await audit(by(u, req), 'logowanie', { status: 'odmowa', details: { login: u.login, powod: why } });
  return why;
}

r.post('/login', wrap(async (req, res) => {
  const b = req.body || {}, login = String(b.login || '').trim().toLowerCase().slice(0, 64), password = String(b.password || '').slice(0, 200);
  const row = (await pool.query(`SELECT ${S.USER}, u.password_hash FROM users u WHERE lower(u.login) = $1`, [login])).rows[0];
  const dev = row && await S.deviceFor(req, row.id);
  const wait = await S.limited(login, req.ip, !!dev);
  if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ error: 'Zbyt wiele nieudanych prób. ' + S.waitText(wait) }); }
  const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) {
    const f = await S.failed(login, req.ip);
    await audit({ ip: req.ip }, 'logowanie', { status: 'odmowa', details: { login, powod: 'błędny login lub hasło', kraj: K.countryOf(req.ip) } });
    if (row && f.fails === 5) await A.raise({ kind: 'bledne_logowania', level: 'uwaga', userId: row.id, dedup: row.id, title: `${S.nameOf(row)}: 5 błędnych prób logowania`, details: { konto: row.login, ip: req.ip, kraj: K.countryOf(req.ip) } });
    if (f.minutes) return res.status(429).json({ error: 'Zbyt wiele nieudanych prób. ' + S.waitText(f.minutes * 60) });
    return res.status(401).json({ error: BAD_LOGIN });
  }
  const why = await refused(req, row);
  if (why) return res.status(403).json({ error: why });
  const fails = await S.succeeded(login, req.ip);
  if (S.has2fa(row) && !S.trusted(dev)) { await S.pend(req, res, row); return res.json({ dwa: await methods(row) }); }
  await S.open(req, res, row, { method: S.has2fa(row) ? 'zaufane' : 'haslo', fails });
  res.json(S.pub(await byId(row.id)));
}));

// ---------- drugi krok ----------
const pendingOr401 = async (req, res) => { const u = await S.pendingUser(req); if (!u) res.status(401).json({ error: 'Czas na wpisanie kodu minął. Zaloguj się ponownie.', code: 'od_nowa' }); return u; };
r.post('/login/kod', wrap(async (req, res) => {
  const u = await pendingOr401(req, res); if (!u) return;
  const wait = await S.codeLimited(u.id);
  if (wait) return res.status(429).json({ error: 'Zbyt wiele błędnych kodów. ' + S.waitText(wait) });
  const b = req.body || {}, rec = !!b.odzyskiwanie;
  if (!(rec ? await T.useCode(u.id, b.kod) : await T.verifyTotp(u.id, b.kod))) {
    await S.codeFailed(u, req);
    await audit(by(u, req), 'logowanie', { status: 'odmowa', details: { login: u.login, powod: rec ? 'błędny kod odzyskiwania' : 'błędny kod 2FA' } });
    return res.status(401).json({ error: rec ? 'Kod odzyskiwania jest nieprawidłowy albo już użyty.' : 'Nieprawidłowy kod. Sprawdź aktualny kod w aplikacji.' });
  }
  const why = await refused(req, u); if (why) return res.status(403).json({ error: why });
  await S.codeOk(u.id);
  await S.open(req, res, u, { method: rec ? 'kod' : '2fa', trust: !!b.zaufaj && !rec });
  if (rec) {
    const left = await T.codesLeft(u.id);
    await audit(by(u, req), '2fa.kod_odzyskiwania', { details: { pozostalo: left } });
    await A.raise({ kind: 'kod_odzyskiwania', level: 'uwaga', userId: u.id, dedup: u.id, title: `${S.nameOf(u)}: logowanie kodem odzyskiwania`, details: { konto: u.login, ip: req.ip, pozostalo_kodow: left } });
  }
  res.json(S.pub(await byId(u.id)));
}));
// Klucz dostępu: jako drugi krok albo zamiast loginu i hasła (urządzenie potwierdza osobę odciskiem, twarzą lub PIN-em).
r.post('/login/klucz/opcje', wrap(async (req, res) => { const u = await S.pendingUser(req); res.json(await T.authOptions(req, 'logowanie', u && u.id)); }));
r.post('/login/klucz', wrap(async (req, res) => {
  const wait = await S.limited('', req.ip, false);
  if (wait) return res.status(429).json({ error: 'Zbyt wiele nieudanych prób. ' + S.waitText(wait) });
  const id = await T.authenticate(req, 'logowanie', (req.body || {}).odpowiedz);
  if (!id) { await S.failed('', req.ip); await audit({ ip: req.ip }, 'logowanie', { status: 'odmowa', details: { powod: 'nierozpoznany klucz dostępu' } }); return res.status(401).json({ error: 'Nie rozpoznano klucza dostępu.' }); }
  const u = await byId(id), why = await refused(req, u);
  if (why) return res.status(403).json({ error: why });
  await S.open(req, res, u, { method: 'klucz' });
  res.json(S.pub(await byId(id)));
}));

r.get('/me', wrap(async (req, res) => {
  const u = await S.current(req);
  if (u) return res.json(S.pub(u));
  const p = await S.pendingUser(req);
  res.status(401).json({ error: 'Brak aktywnej sesji', ...(p ? { dwa: await methods(p) } : {}) });
}));

r.post('/logout', wrap(async (req, res) => {
  const t = S.read(req, S.COOKIE), u = await S.current(req);
  // To urządzenie przestaje dostawać powiadomienia push wylogowanej osoby (aplikacja włączy je ponownie po jej zalogowaniu).
  const endpoint = String((req.body || {}).push_endpoint || '');
  const off = u && endpoint ? (await pool.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [u.id, endpoint])).rowCount : 0;
  if (t) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [S.sha(t)]);
  if (u) { presence.leave(u.id); await audit(by(u, req), 'wylogowanie'); }
  res.clearCookie(S.COOKIE, { path: '/' });
  res.json({ ok: true, push: off > 0 });
}));

// ---------- własne konto (wymaga sesji) ----------
const me = wrap(async (req, res, next) => { const u = await S.current(req); if (!u) return res.status(401).json({ error: 'Brak aktywnej sesji' }); req.konto = u; next(); });
const confirmed = (req, res, next) => req.konto.reauth ? next() : res.status(403).json({ error: 'Potwierdź, że to Ty.', code: 'potwierdz' });

r.post('/haslo', me, wrap(async (req, res) => {
  const u = req.konto, b = req.body || {}, current = String(b.obecne || '').slice(0, 200), next_ = String(b.nowe || '');
  const wait = await S.codeLimited(u.id); if (wait) return res.status(429).json({ error: 'Zbyt wiele błędnych prób. ' + S.waitText(wait) });
  const row = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [u.id])).rows[0];
  if (!(await bcrypt.compare(current, row.password_hash))) {
    await S.codeFailed(u, req);
    await audit(by(u, req), 'haslo.zmiana', { status: 'odmowa', details: { powod: 'błędne obecne hasło' } });
    return res.status(400).json({ error: 'Obecne hasło jest nieprawidłowe.' });
  }
  const wrong = require('../lib/password').problems(next_, { login: u.login, current });
  if (wrong.length) return res.status(400).json({ error: 'Nowe hasło: ' + wrong.join(', ') + '.', problems: wrong });
  if (b.powtorz !== undefined && b.powtorz !== next_) return res.status(400).json({ error: 'Powtórzone hasło nie zgadza się z nowym.' });
  const hash = await bcrypt.hash(next_, 12);
  await S.asSelf(u, async c => {
    await c.query('UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = now(), temp_password_until = NULL WHERE id = $1', [u.id, hash]);
    // Wylogowanie z pozostałych urządzeń i cofnięcie zaufania; bieżąca sesja zostaje.
    await S.cut(c, u.id, { keep: req.sessionHash, push: false });
  });
  await S.codeOk(u.id);
  await audit(by(u, req), 'haslo.zmiana', { details: { pierwsze_logowanie: u.must_change_password } });
  res.json(S.pub({ ...u, must_change_password: false }));
}));

// Ponowne potwierdzenie tożsamości przed ważną operacją (ważne 5 minut).
r.post('/konto/potwierdz/opcje', me, wrap(async (req, res) => res.json(await T.authOptions(req, 'potwierdzenie', req.konto.id))));
r.post('/konto/potwierdz', me, wrap(async (req, res) => {
  const u = req.konto, b = req.body || {}, wait = await S.codeLimited(u.id);
  if (wait) return res.status(429).json({ error: 'Zbyt wiele błędnych prób. ' + S.waitText(wait) });
  let ok;
  if (b.odpowiedz) ok = (await T.authenticate(req, 'potwierdzenie', b.odpowiedz)) === u.id;
  else {
    const h = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [u.id])).rows[0].password_hash;
    ok = await bcrypt.compare(String(b.haslo || '').slice(0, 200), h);
    if (ok && u.totp_enabled_at) ok = await T.verifyTotp(u.id, b.kod) || await T.useCode(u.id, b.kod);
    else if (ok && u.klucze > 0) ok = false;   // konto tylko z kluczem dostępu: samo hasło nie wystarczy
  }
  if (!ok) { await S.codeFailed(u, req); await audit(by(u, req), 'sesja.potwierdzenie', { status: 'odmowa' }); return res.status(400).json({ error: u.totp_enabled_at ? 'Nieprawidłowe hasło lub kod.' : u.klucze ? 'Użyj klucza dostępu.' : 'Nieprawidłowe hasło.' }); }
  await S.codeOk(u.id);
  await pool.query('UPDATE sessions SET reauth_at = now() WHERE token_hash = $1', [req.sessionHash]);
  await audit(by(u, req), 'sesja.potwierdzenie');
  res.json({ ok: true });
}));

r.get('/konto', me, wrap(async (req, res) => {
  const u = req.konto, { u: st } = await U.get();
  const [d, k, s, p] = await Promise.all([
    pool.query(`SELECT id, label, kind, country, first_seen_at, last_seen_at, trusted_until, (id = $2) AS to FROM user_devices WHERE user_id = $1 AND (last_seen_at > now() - interval '90 days' OR id = $2) ORDER BY (id = $2) DESC, last_seen_at DESC LIMIT 30`, [u.id, u.device_id]),
    pool.query('SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = $1 ORDER BY created_at', [u.id]),
    pool.query(`SELECT id, label, kind, ip, country, created_at, last_seen_at, method, (token_hash = $2) AS to FROM sessions WHERE user_id = $1 AND NOT pending AND expires_at > now() ORDER BY (token_hash = $2) DESC, last_seen_at DESC LIMIT 50`, [u.id, req.sessionHash]),
    pool.query('SELECT password_changed_at FROM users WHERE id = $1', [u.id])]);
  const land = x => ({ ...x, kraj: K.countryName(x.country) });
  res.json({ dwa: { aplikacja: !!u.totp_enabled_at, wlaczono: u.totp_enabled_at, wymagane: S.needs2fa(u), termin: S.has2fa(u) ? null : u.twofa_due_at, kody: await T.codesLeft(u.id) }, klucze: k.rows, urzadzenia: d.rows.map(land), sesje: s.rows.map(land),
    haslo_od: p.rows[0].password_changed_at, zaufane_dni: S.isAdmin(u) ? st.zaufane_admin_dni : st.zaufane_dni });
}));

const info = (u, req, title, weaker = !/^dodano/.test(title)) => A.raise({ kind: 'zmiana_2fa', level: weaker && S.isAdmin(u) ? 'krytyczny' : 'uwaga', userId: u.id, dedup: u.id + title, title: `${S.nameOf(u)}: ${title}`, details: { konto: u.login, ip: req.ip, kraj: K.countryOf(req.ip) } });
r.post('/konto/2fa/start', me, confirmed, wrap(async (req, res) => {
  const u = req.konto; if (u.totp_enabled_at) throw bad(409, 'Aplikacja uwierzytelniająca jest już włączona.');
  const secret = T.newSecret(), enc = await secrets.encrypt(secret);
  await S.asSelf(u, c => c.query('UPDATE users SET totp_secret = $2, totp_last_step = 0 WHERE id = $1', [u.id, enc]));
  res.json({ klucz: secret.match(/.{4}/g).join(' '), qr: T.qr(T.uri(secret, u.login)) });
}));
r.post('/konto/2fa/wlacz', me, confirmed, wrap(async (req, res) => {
  const u = req.konto, row = (await pool.query('SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1', [u.id])).rows[0];
  if (row.totp_enabled_at || !row.totp_secret) throw bad(409, 'Zacznij konfigurację od nowa.');
  const st = T.match(await secrets.decrypt(row.totp_secret), (req.body || {}).kod);
  if (!st) throw bad(400, 'Nieprawidłowy kod. Sprawdź, czy telefon ma ustawiony automatyczny czas.');
  const codes = await S.asSelf(u, async c => {
    await c.query('UPDATE users SET totp_enabled_at = now(), totp_last_step = $2, twofa_due_at = NULL WHERE id = $1', [u.id, st]);
    await S.cut(c, u.id, { keep: req.sessionHash, push: false });   // sesje otwarte samym hasłem kończą się
    return T.newCodes(c, u.id);
  });
  await audit(by(u, req), '2fa.wlaczenie', { details: { metoda: 'aplikacja' } });
  res.json({ kody: codes });
}));
r.post('/konto/2fa/wylacz', me, confirmed, wrap(async (req, res) => {
  const u = req.konto; if (!u.totp_enabled_at) throw bad(409, 'Aplikacja uwierzytelniająca nie jest włączona.');
  if (S.needs2fa(u) && !u.klucze) throw bad(409, 'Na tym koncie 2FA jest obowiązkowe. Najpierw dodaj klucz dostępu.');
  await S.asSelf(u, async c => { await c.query('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = 0 WHERE id = $1', [u.id]); if (!u.klucze) await c.query('DELETE FROM recovery_codes WHERE user_id = $1', [u.id]); await c.query('UPDATE user_devices SET trusted_until = NULL WHERE user_id = $1', [u.id]); });
  await audit(by(u, req), '2fa.wylaczenie', { details: { metoda: 'aplikacja' } });
  await info(u, req, 'wyłączono aplikację uwierzytelniającą');
  res.json({ ok: true });
}));
r.post('/konto/kody', me, confirmed, wrap(async (req, res) => {
  const u = req.konto; if (!S.has2fa(u)) throw bad(409, 'Najpierw włącz 2FA.');
  const codes = await S.asSelf(u, c => T.newCodes(c, u.id));
  await audit(by(u, req), '2fa.nowe_kody'); res.json({ kody: codes });
}));
r.post('/konto/klucze/opcje', me, confirmed, wrap(async (req, res) => res.json(await T.regOptions(req, req.konto))));
r.post('/konto/klucze', me, confirmed, wrap(async (req, res) => {
  const u = req.konto, name = V.str((req.body || {}).nazwa, 60) || K.deviceOf(req.get('user-agent')).label;
  if (u.klucze >= 10) throw bad(409, 'Najwyżej 10 kluczy na konto.');
  if (!(await T.register(req, u, (req.body || {}).odpowiedz, name))) throw bad(400, 'Nie udało się zapisać klucza dostępu. Spróbuj ponownie.');
  const first = !S.has2fa(u);
  await pool.query('UPDATE users SET twofa_due_at = NULL WHERE id = $1', [u.id]);
  if (first) await S.cut(pool, u.id, { keep: req.sessionHash, push: false });
  const kody = first ? await S.asSelf(u, c => T.newCodes(c, u.id)) : null;
  await audit(by(u, req), 'klucz.dodanie', { details: { nazwa: name } });
  if (!first) await info(u, req, 'dodano klucz dostępu');
  res.status(201).json({ ok: true, kody });
}));
r.delete('/konto/klucze/:id', me, confirmed, wrap(async (req, res) => {
  const u = req.konto;
  if (S.needs2fa(u) && !u.totp_enabled_at && u.klucze < 2) throw bad(409, 'To jedyny drugi składnik na tym koncie, a 2FA jest obowiązkowe. Najpierw dodaj inny.');
  const d = (await pool.query('DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING name', [String(req.params.id), u.id])).rows[0];
  if (!d) throw bad(404, 'Nie znaleziono klucza.');
  await audit(by(u, req), 'klucz.usuniecie', { details: { nazwa: d.name } });
  await info(u, req, 'usunięto klucz dostępu'); res.json({ ok: true });
}));
r.delete('/konto/sesje/:id', me, wrap(async (req, res) => {
  if (!UUID.test(req.params.id)) throw bad(404, 'Nie znaleziono.');
  const n = (await pool.query('DELETE FROM sessions WHERE id = $1 AND user_id = $2 AND token_hash <> $3', [req.params.id, req.konto.id, req.sessionHash])).rowCount;
  if (!n) throw bad(404, 'Ta sesja już się zakończyła.');
  await audit(by(req.konto, req), 'sesja.zakonczenie', { details: { wlasna: true } }); res.json({ ok: true });
}));
r.post('/konto/wyloguj-inne', me, wrap(async (req, res) => {
  const n = await S.cut(pool, req.konto.id, { keep: req.sessionHash, push: false });
  await audit(by(req.konto, req), 'sesja.zakonczenie', { details: { wlasne_inne: n } }); res.json({ ok: true, zakonczone: n });
}));
r.post('/konto/urzadzenia/:id/zapomnij', me, wrap(async (req, res) => {
  if (!UUID.test(req.params.id)) throw bad(404, 'Nie znaleziono.');
  const u = req.konto, d = (await pool.query('UPDATE user_devices SET trusted_until = NULL WHERE id = $1 AND user_id = $2 RETURNING id, label', [req.params.id, u.id])).rows[0];
  if (!d) throw bad(404, 'Nie znaleziono urządzenia.');
  await pool.query('DELETE FROM sessions WHERE device_id = $1 AND token_hash <> $2', [d.id, req.sessionHash]);
  if (d.id !== u.device_id) await pool.query('DELETE FROM user_devices WHERE id = $1', [d.id]);
  await audit(by(u, req), 'urzadzenie.usuniecie', { details: { urzadzenie: d.label } }); res.json({ ok: true });
}));

module.exports = r;
