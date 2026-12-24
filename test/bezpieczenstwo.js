// Testy Strefy bezpieczeństwa. Zestaw tworzy WŁASNĄ, jednorazową bazę na lokalnym serwerze (tryb awaryjny, kopie i próby
// naruszenia dziennika nie mogą dotknąć innych danych) oraz lokalny magazyn plików udający zewnętrzny magazyn kopii.
'use strict';
const { spawn, spawnSync } = require('child_process'), assert = require('assert/strict'), path = require('path'), http = require('http'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { Client } = require('pg'), root = path.join(__dirname, '..'), S = require('./_setup');
const url = new URL(process.env.DATABASE_URL || 'postgresql://postgres@localhost:5433/mxt');
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) { console.error('Test działa tylko na lokalnej bazie.'); process.exit(2); }
const DB = 'mxt_bezp_' + process.pid, withDb = n => { const u = new URL(url); u.pathname = '/' + n; return u.toString(); };
process.env.DATABASE_URL = withDb(DB);
const KEY = 'klucz-testowy-0123456789-abcdefghijkl', PASS = 'Dlugie-haslo-testowe-1', PESEL = '44051401359';
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; }, eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
function totp(secret, t = Date.now()) {
  let b = ''; for (const x of secret.replace(/\s/g, '')) b += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(x).toString(2).padStart(5, '0');
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', Buffer.from(b.match(/.{8}/g).map(x => parseInt(x, 2)))).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

(async () => {
  const adm = new Client({ connectionString: withDb('postgres') }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`);
  const extra = [], files = new Map(); let down = false, srv, s3, pool;
  const node = (f, args = [], env = {}) => spawnSync(process.execPath, [path.join(root, 'scripts', f), ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
  try {
    const mig = node('migrate.js'); assert.equal(mig.status, 0, mig.stderr);
    s3 = http.createServer((q, r) => {
      if (down) { r.writeHead(503); return r.end(); }
      if (q.method === 'PUT') { const b = []; q.on('data', x => b.push(x)); q.on('end', () => { files.set(q.url, Buffer.concat(b)); r.end(); }); } else if (q.method === 'DELETE') { files.delete(q.url); r.end(); } else { const f = files.get(q.url); r.writeHead(f ? 200 : 404); r.end(f); }
    });
    await new Promise(r => s3.listen(0, '127.0.0.1', r));
    pool = require('../db').pool;
    const PORT = S.testPort(9400, 300), base = 'http://localhost:' + PORT, bcrypt = require('bcryptjs'), hash = await bcrypt.hash(PASS, 4);
    srv = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test', MXT_SECRET_KEY: KEY, MXT_BACKUP_KEY: '', BACKUP_S3_ENDPOINT: 'http://127.0.0.1:' + s3.address().port, BACKUP_S3_BUCKET: 'kopie', BACKUP_S3_KEY: 'k', BACKUP_S3_SECRET: 's' }, stdio: ['ignore', 'ignore', 'inherit'] });
    const raw = (p, body, cookie, method, headers = {}) => fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const cookies = r => r.headers.getSetCookie().map(x => x.split(';')[0]).filter(x => !x.endsWith('=')).join('; ');
    const call = async (p, body, cookie, method, h) => { const r = await raw(p, body, cookie, method, h); return { s: r.status, j: await r.json().catch(() => ({})), c: cookies(r) }; };
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const sql = (q, p) => pool.query(q, p).then(r => r.rows), one = async (q, p) => (await sql(q, p))[0];
    const own = async (q, p) => { const c = await pool.connect(); try { await c.query('BEGIN'); await c.query(`SELECT set_config('mxt.wlasciciel', 'tak', true)`); await c.query(q, p); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); } };
    const alert = (kind, extraSql = '') => one(`SELECT * FROM security_alerts WHERE kind = $1 ${extraSql} ORDER BY last_ts DESC LIMIT 1`, [kind]);

    // Wpisy sprzed godziny: pieczęć obejmuje dopiero zdarzenia starsze niż 5 minut.
    await pool.query(`INSERT INTO audit_logs (ts, actor_type, action, actor_label, status) SELECT now() - interval '1 hour', 'system', 'test.wpis', 'test', 'ok' FROM generate_series(1, 60)`);

    // ---------- konta testowe ----------
    const O = { id: (await one('SELECT id FROM users WHERE is_owner')).id, login: 'm.ozga' };
    await own('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [O.id, hash]);
    eq((await sql('SELECT 1 FROM users WHERE is_owner')).length, 1, 'jeden właściciel');
    const mk = async (login, role, fn) => {
      const id = (await one('INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $1, false) RETURNING id', [login, hash, role])).id;
      const w = fn ? (await one('INSERT INTO installers (name, user_id, is_monter, is_serwisant) VALUES ($1, $2, $3, $4) RETURNING id', [login, id, fn.includes('m'), fn.includes('s')])).id : null;
      const u = { id, login, w }; await inn(u); return u;
    };
    const inn = async u => { const r = await call('login', { login: u.login, password: PASS }, u.dev); u.r = r; u.c = r.c; return r; };
    await inn(O); eq(O.r.s, 200, 'logowanie właściciela'); ok(O.r.j.owner && O.r.j.roleLabels[0] === 'Właściciel', 'rola Właściciel');
    const A = await mk('t.admin', 'administrator'), K = await mk('t.kier', 'kierownik'), F = await mk('t.ksieg', 'ksiegowosc'), I = await mk('t.agent', 'agent_ubezp'), M1 = await mk('t.monter1', 'monter', 'm'), M2 = await mk('t.monter2', 'monter', 'm'), W = await mk('t.serwis', 'serwisant', 's'), P = await mk('t.prac', 'pracownik');
    const Z = 'bezpieczenstwo/', conf = async u => { const r = await call('konto/potwierdz', { haslo: PASS }, u.c); eq(r.s, 200, 'potwierdzenie hasłem'); };

    // ---------- każda trasa ma obszar i czynność ----------
    const D = require('../lib/bezp/dostep'), routes = require('./_trasy')(), UU = '11111111-1111-4111-8111-111111111111', fill = p => p.replace(':kind', 'montaz').replace(':lista', 'budynki').replace(/:\w+/g, UU);
    const none = routes.filter(([m, p]) => !D.classify(m, fill(p)));
    eq(none.length, 0, 'trasy bez przypisania do uprawnień: ' + none.map(x => x.join(' ')).join(', '));
    ok(routes.length > 300, 'spis tras: ' + routes.length);
    const gets = routes.filter(([m, p]) => m === 'GET' && !/zdarzenia|stream|events/.test(p));
    for (const [, p] of gets) { const r = await raw(fill(p).slice(1)); assert.ok([401, 404].includes(r.status), `bez logowania ${p}: ${r.status}`); await r.arrayBuffer(); } passed++;
    // Bez uprawnień do obszaru serwer odmawia przy każdej trasie obszaru (rola → obszary zakazane).
    const leaks = [], area = p => D.classify('GET', fill(p)).area;
    for (const [u, deny] of [[K, ['system', 'finanse']], [F, ['system']], [I, ['system', 'finanse', 'podzielniki', 'magazyn', 'serwis', 'odczyty', 'zespol']], [M1, ['system', 'finanse', 'ubezpieczenia', 'magazyn', 'zespol', 'klienci']], [W, ['system', 'finanse', 'ubezpieczenia', 'zespol', 'klienci']], [P, ['system', 'finanse', 'ubezpieczenia', 'zespol', 'klienci']]])
      for (const [, p] of gets.filter(([, p]) => deny.includes(area(p)) && !/^\/(ai|kursy)(\/|$)/.test(p))) { const r = await raw(fill(p).slice(1), null, u.c); if (![403, 404, 429].includes(r.status)) leaks.push(`${u.login} ${p} ${r.status}`); await r.arrayBuffer(); }
    eq(leaks.join('\n'), '', 'trasy dostępne mimo braku uprawnień');
    ok((await alert('niedozwolony_dostep')).count >= 1, 'alert po wielu próbach wejścia bez uprawnień');
    ok((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'odmowa_dostepu' AND actor_label = 't.monter1'`)).n > 5, 'odmowy w dzienniku');
    eq((await call('nie-ma-takiej-trasy', null, O.c)).s, 404, 'nieznana trasa = odmowa także dla właściciela');

    // ---------- ochrona właściciela ----------
    for (const [p, b, m] of [[Z + `konta/${O.id}/blokada`, { powod: 'x' }], [Z + `konta/${O.id}/wymus-haslo`, {}], [Z + `konta/${O.id}/termin`, { data: S.warsawDay(1) }], [Z + `konta/${O.id}/2fa-wymagane`, { wlacz: true }], [Z + `konta/${O.id}/wyloguj`, {}], [Z + `konta/${O.id}/uprawnienie`, { klucz: 'klienci.podglad', zezwol: false }, 'PUT'], [Z + `konta/${O.id}/rola`, { rola: null }, 'PUT'],
      [`konta/${O.id}`, { is_active: false }, 'PATCH'], [`konta/${O.id}`, { role: 'pracownik' }, 'PATCH'], [`konta/${O.id}/reset-hasla`, {}], [Z + 'wlasciciel', { konto: A.id, potwierdzenie: 'PRZEKAZUJĘ' }], [Z + 'awaryjny', { operacja: 'lockdown', wlacz: true, potwierdzenie: 'LOCKDOWN' }], [Z + 'ustawienia', { eksport_blokada: true }, 'PUT'], [Z + 'kopie', {}]]) {
      const r = await call(p, b, A.c, m); ok([403, 409].includes(r.s), `administrator nie może: ${p} ${JSON.stringify(b)} → ${r.s}`); }
    await conf(A); eq((await call(Z + `konta/${O.id}/2fa-reset`, {}, A.c)).s, 403, 'administrator nie zresetuje 2FA właściciela');
    const o1 = await one('SELECT is_active, role, is_owner, blocked_at, must_change_password FROM users WHERE id = $1', [O.id]); ok(o1.is_active && o1.role === 'administrator' && o1.is_owner && !o1.blocked_at && !o1.must_change_password, 'konto właściciela bez zmian');
    for (const q of ['UPDATE users SET is_active = false WHERE is_owner', 'UPDATE users SET password_hash = \'x\' WHERE is_owner', 'DELETE FROM users WHERE is_owner', `UPDATE users SET is_owner = true WHERE login = 't.admin'`]) await assert.rejects(pool.query(q), /właściciel/i, q); passed++;
    // administrator nie podnosi uprawnień ani sobie, ani innym
    eq((await call(Z + `konta/${A.id}/uprawnienie`, { klucz: 'finanse.podglad', zezwol: true }, A.c, 'PUT')).s, 403, 'administrator nie nada sobie uprawnień');
    eq((await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'finanse.finanse', zezwol: true }, A.c, 'PUT')).s, 403, 'dostęp do finansów nadaje tylko właściciel');
    for (const role of ['administrator', 'ksiegowosc']) eq((await call('konta/' + K.id, { role }, A.c, 'PATCH')).s, 403, 'administrator nie nada roli ' + role);
    eq((await call(Z + 'role', { nazwa: 'Obejście', rola: 'pracownik', dostep: { 'finanse.podglad': true } }, A.c)).s, 403, 'rola indywidualna też nie omija właściciela');
    ok((await call(Z + 'konta', null, A.c)).j.find(x => x.wlasciciel).mozna === false, 'karta właściciela bez przycisków');
    // przejście administratora przez właściciela
    let r = await call('konta', { login: 't.admin3', role: 'administrator', full_name: 'Trzeci' }, O.c); eq(r.s, 201, JSON.stringify(r.j)); ok(await alert('nadanie_administratora') || await one(`SELECT 1 FROM security_alerts WHERE title ILIKE '%administrator%'`), 'alert o nadaniu uprawnień administratora');

    // ---------- uprawnienia: wyjątki, termin, role indywidualne ----------
    eq((await call('klienci', null, M1.c)).s, 403, 'monter bez kartoteki klientów');
    r = await call(Z + `konta/${M1.id}/uprawnienie`, { klucz: 'klienci.podglad', zezwol: true, do: new Date(Date.now() + 36e5).toISOString(), powod: 'zastępstwo' }, A.c, 'PUT'); eq(r.s, 200, JSON.stringify(r.j));
    eq((await call('klienci', null, M1.c)).s, 200, 'uprawnienie działa od razu'); eq((await call('klienci', { name: 'Próba', kind: 'firma' }, M1.c)).s, 403, 'tylko podgląd, bez dodawania');
    await pool.query(`UPDATE user_access SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [M1.id]); eq((await call('klienci', null, M1.c)).s, 403, 'uprawnienie czasowe wygasa samo');
    await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'klienci.podglad', zezwol: false }, A.c, 'PUT'); eq((await call('klienci', null, K.c)).s, 403, 'odebrane uprawnienie działa od razu');
    await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'klienci.podglad', zezwol: null }, A.c, 'PUT'); eq((await call('klienci', null, K.c)).s, 200, 'powrót do uprawnień roli');
    r = await call(Z + 'role', { nazwa: 'Brygadzista', rola: 'pracownik', dostep: { 'magazyn.podglad': true } }, A.c); ok(r.s < 300, JSON.stringify(r.j)); const rid = r.j.id;
    eq((await call('magazyn', null, P.c)).s === 200, false, 'przed rolą: bez magazynu'); eq((await call(Z + `konta/${P.id}/rola`, { rola: rid }, A.c, 'PUT')).s, 200);
    ok((await call('me', null, P.c)).j.access.includes('magazyn.podglad'), 'rola indywidualna nadaje dostęp'); ok(!(await call('me', null, P.c)).j.access.includes('finanse.podglad'));
    ok((await call(Z + 'konta/' + P.id, null, A.c)).j.dostep.includes('magazyn.podglad'), 'rzeczywiste uprawnienia widoczne na karcie');

    // ---------- izolacja pracowników ----------
    const cust = (await call('klienci', { name: 'Klient Testowy', kind: 'osoba_prywatna', tax_id: PESEL, notes: 'PESEL ' + PESEL, departments: ['ubezpieczenia'] }, O.c)); eq(cust.s, 201, JSON.stringify(cust.j));
    const tk = await call('tasks', { title: 'Zadanie montera 1', assignee_id: M1.id }, O.c), tid = tk.j.id; ok(tk.s < 300, JSON.stringify(tk.j));
    ok(!JSON.stringify((await call('tasks', null, M2.c)).j).includes(tid), 'drugi monter nie widzi cudzego zadania'); ok([403, 404].includes((await call('tasks/' + tid, null, M2.c)).s) && [403, 404].includes((await call('tasks/' + tid, { status: 'zakonczone' }, M2.c, 'PATCH')).s), 'cudze zadanie po identyfikatorze: odmowa');
    const inst = (await one(`INSERT INTO installations (customer_id, name, installer_id) VALUES ($1, 'Montaż M1', $2) RETURNING id`, [cust.j.id, M1.w]).catch(() => null));
    if (inst) for (const u of [M2, W, P]) ok([403, 404].includes((await call('teren/montaze/' + inst.id, null, u.c)).s), 'cudzy montaż: odmowa');
    ok([403, 404].includes((await call('zarobki/osoba/' + M1.w, null, M2.c)).s), 'cudze zarobki: odmowa');

    // ---------- maskowanie PESEL ----------
    const seen = JSON.stringify((await call('klienci/' + cust.j.id, null, K.c)).j); ok(!seen.includes(PESEL) && seen.includes('•••••••1359'), 'PESEL zamaskowany: ' + seen.slice(0, 600));
    r = await call(`klienci/${cust.j.id}/odslon`, {}, O.c); eq(r.j.tax_id, PESEL, 'odsłonięcie dla uprawnionej osoby'); ok(await one(`SELECT 1 FROM audit_logs WHERE action = 'dane.odsloniecie' AND resource_id = $1`, [cust.j.id]), 'odsłonięcie w dzienniku');
    r = await call('klienci/' + cust.j.id, null, O.c); const c0 = r.j; r = await call('klienci/' + cust.j.id, { tax_id: c0.tax_id, phone: '600100200', country: 'DE', updated_at: c0.updated_at }, O.c, 'PATCH'); eq(r.s, 200, JSON.stringify(r.j)); eq((await one('SELECT tax_id FROM customers WHERE id = $1', [cust.j.id])).tax_id, PESEL, 'zapis formularza nie nadpisuje numeru maską');

    // ---------- dziennik ----------
    const ch = await one(`SELECT old_value, new_value, ip, module, status FROM audit_logs WHERE resource_id = $1 AND new_value ? 'phone' ORDER BY id DESC LIMIT 1`, [cust.j.id]); ok(ch && ch.old_value.country === 'PL' && ch.new_value.country === 'DE' && ch.new_value.phone === '(zmienione)' && ch.module === 'klienci' && ch.ip, 'wartość przed i po (dane osobowe bez treści), moduł, adres IP');
    ok(!JSON.stringify(await sql('SELECT details, old_value, new_value FROM audit_logs')).match(new RegExp(PASS + '|' + PESEL + '|\\$2[aby]\\$')), 'w dzienniku nie ma haseł ani pełnych numerów PESEL');
    for (const q of ['UPDATE audit_logs SET action = \'x\'', 'DELETE FROM audit_logs', 'TRUNCATE audit_logs']) await assert.rejects(pool.query(q), undefined, q); passed++;
    r = await call('audit/sprawdz', {}, A.c); ok(r.j.ok && r.j.wpisy > 50, 'dziennik zgodny ' + JSON.stringify(r));
    await pool.query('ALTER TABLE audit_logs DISABLE TRIGGER USER'); await pool.query(`UPDATE audit_logs SET actor_label = 'ktoś inny' WHERE id = (SELECT min(id) FROM audit_logs WHERE action = 'test.wpis')`); await pool.query('ALTER TABLE audit_logs ENABLE TRIGGER USER');
    r = await call('audit/sprawdz', {}, A.c); eq(r.j.ok, false, 'zmiana wpisu poza aplikacją jest wykrywana');
    eq((await call('audit?status=odmowa&modul=podzielniki', null, A.c)).s, 200, 'filtry dziennika'); eq((await call('audit', null, K.c)).s, 403, 'dziennik tylko dla administratora');

    // ---------- limity logowania ----------
    const L = await mk('t.limit', 'pracownik'); let last; for (let i = 0; i < 5; i++) last = await call('login', { login: 't.limit', password: 'zle-haslo-' + i });
    eq(last.s, 429, 'po 5 błędnych próbach czekanie'); eq((await call('login', { login: 't.limit', password: PASS })).s, 429, 'w czasie blokady nawet dobre hasło z obcego urządzenia czeka'); ok(await alert('bledne_logowania', `AND details->>'konto' = 't.limit'`), 'alert o błędnych próbach');
    await pool.query('DELETE FROM login_limits'); eq((await inn(L)).s, 200);
    const e1 = await call('login', { login: 'nie-istnieje', password: 'x' }), e2 = await call('login', { login: 't.limit', password: 'x' }); ok(e1.s === 401 && e1.j.error === e2.j.error, 'ten sam komunikat dla złego loginu i hasła');
    eq((await call('haslo', { obecne: PASS, nowe: 'Krotkie-1a', powtorz: 'Krotkie-1a' }, L.c)).s, 400, 'hasło krótsze niż 15 znaków odrzucone');
    for (const p of ['rejestracja', 'register', 'signup']) ok([401, 404].includes((await call(p, { login: 'x', password: PASS })).s), 'brak publicznej rejestracji');
    await pool.query('DELETE FROM login_limits');

    // ---------- 2FA ----------
    eq((await call('konto/2fa/start', {}, A.c)).s, 200, 'początek konfiguracji (świeżo potwierdzone hasło)');
    const start = (await call('konto/2fa/start', {}, A.c)).j; ok(start.qr.startsWith('data:image/'), 'kod QR'); eq((await call('konto/2fa/wlacz', { kod: '000000' }, A.c)).s, 400, 'zły kod nie włącza 2FA');
    r = await call('konto/2fa/wlacz', { kod: totp(start.klucz) }, A.c); eq(r.s, 200, JSON.stringify(r.j)); const codes = r.j.kody; ok(codes.length >= 8, 'kody odzyskiwania');
    ok(!JSON.stringify(await sql('SELECT totp_secret FROM users')).includes(start.klucz.replace(/\s/g, '')), 'klucz 2FA w bazie jest zaszyfrowany'); ok(!JSON.stringify(await sql('SELECT * FROM recovery_codes')).includes(codes[0]), 'kody w bazie tylko jako skróty');
    const step = async () => { const x = await call('login', { login: A.login, password: PASS }); ok(x.j.dwa && x.j.dwa.aplikacja, 'hasło nie wystarcza'); eq((await call('me', null, x.c)).s, 401, 'przed kodem brak dostępu'); return x.c; };
    const fresh = () => pool.query('UPDATE users SET totp_last_step = 0 WHERE id = $1', [A.id]);
    let c = await step(); eq((await call('login/kod', { kod: '123456' }, c)).s, 401, 'zły kod'); await fresh(); const now = totp(start.klucz); r = await call('login/kod', { kod: now }, c); eq(r.s, 200, 'logowanie kodem'); A.c = r.c;
    c = await step(); eq((await call('login/kod', { kod: now }, c)).s, 401, 'ten sam kod nie działa drugi raz');
    r = await call('login/kod', { kod: codes[0], odzyskiwanie: true }, c); eq(r.s, 200, 'kod odzyskiwania'); A.c = r.c; c = await step(); eq((await call('login/kod', { kod: codes[0], odzyskiwanie: true }, c)).s, 401, 'kod odzyskiwania jednorazowy');
    await fresh(); r = await call('login/kod', { kod: totp(start.klucz), zaufaj: true }, c); A.c = r.c; const trust = r.c.split('; ').filter(x => !/sid|sesja|session/i.test(x.split('=')[0])).join('; ');
    r = await call('login', { login: A.login, password: PASS }, trust); ok(r.s === 200 && !r.j.dwa, 'zaufane urządzenie bez kodu'); A.c = r.c || A.c;
    // obowiązek po terminie
    await own(`UPDATE users SET twofa_due_at = now() - interval '1 minute' WHERE id = $1`, [O.id]); r = await call('klienci', null, O.c); ok(r.s === 403 && r.j.code === 'must_setup_2fa', 'po terminie właściciel musi włączyć 2FA'); eq((await call('konto', null, O.c)).s, 200, 'konfiguracja 2FA pozostaje dostępna'); await own('UPDATE users SET twofa_due_at = now() + interval \'5 days\' WHERE id = $1', [O.id]);
    eq((await call(Z + `konta/${M2.id}/2fa-wymagane`, { wlacz: true }, A.c)).s, 200); ok((await call('me', null, M2.c)).j.twofa.required, 'wymuszenie 2FA dla pracownika'); await call(Z + `konta/${M2.id}/2fa-wymagane`, { wlacz: false }, A.c);

    // ---------- blokada, termin, sesje ----------
    eq((await call(Z + `konta/${M2.id}/blokada`, { powod: 'zgubiony telefon' }, A.c)).s, 200); eq((await call('tasks', null, M2.c)).s, 401, 'blokada działa natychmiast'); ok([401, 403].includes((await call('login', { login: M2.login, password: PASS })).s), 'zablokowany się nie zaloguje');
    eq((await call(Z + `konta/${M2.id}/odblokuj`, {}, A.c)).s, 200); eq((await inn(M2)).s, 200, 'odblokowany loguje się ponownie');
    await pool.query(`UPDATE users SET access_expires_at = now() - interval '1 second' WHERE id = $1`, [M2.id]); eq((await call('tasks', null, M2.c)).s, 401, 'wygasły dostęp'); await pool.query('UPDATE users SET access_expires_at = NULL WHERE id = $1', [M2.id]); await inn(M2);
    const old = m => pool.query(`UPDATE sessions SET last_seen_at = now() - make_interval(mins => $1)`, [m]);
    await old(16); eq((await call('me', null, A.c)).s, 401, 'administrator: wylogowanie po 15 minutach bezczynności'); eq((await call('me', null, K.c)).s, 200, 'pracownik biura pracuje dalej'); await old(169 * 60); eq((await call('me', null, M1.c)).s, 401, 'pozostali: po 7 dniach bezczynności');
    for (const u of [O, K, F, I, M1, M2, W, P]) await inn(u); r = await call('login', { login: A.login, password: PASS }, trust); A.c = r.c; eq(r.s, 200);
    const before = (await one('SELECT last_seen_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [K.id])).last_seen_at; await old(3); await call('powiadomienia/licznik', null, K.c, 'GET', { 'X-MXT-Tlo': '1' }); ok(new Date((await one('SELECT last_seen_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [K.id])).last_seen_at) < new Date(before), 'odświeżanie w tle nie przedłuża sesji');
    const ses = (await call(Z + 'sesje', null, A.c)).j; const s1 = ses.find(x => x.user_id === M1.id); ok(s1 && s1.label && s1.created_at && s1.last_seen_at && s1.ip, 'lista sesji z urządzeniem i adresem'); eq((await call(Z + 'sesje/' + s1.id, null, A.c, 'DELETE')).s, 200); eq((await call('me', null, M1.c)).s, 401, 'zdalne wylogowanie'); await inn(M1);
    eq((await call(Z + 'sesje/' + ses.find(x => x.user_id === O.id).id, null, A.c, 'DELETE')).s, 403, 'administrator nie wyloguje właściciela');

    // ---------- alerty ----------
    const al = (await call(Z + 'alerty', null, A.c)).j; ok(al.length > 2 && al.every(x => x.title && x.level && x.last_ts), 'centrum alertów'); eq((await call(Z + 'alerty/' + al[0].id, { status: 'zamkniety', notatka: 'sprawdzone' }, A.c, 'PATCH')).s, 200); ok(!(await call(Z + 'alerty', null, A.c)).j.some(x => x.id === al[0].id), 'zamknięty alert znika z listy');
    ok((await one(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'bezpieczenstwo.alert' AND user_id = $1`, [O.id])).n > 0, 'powiadomienie dla właściciela');

    // ---------- kosz i masowe usuwanie ----------
    const made = []; for (let i = 0; i < 11; i++) made.push((await call('klienci', { name: 'Do usunięcia ' + i, kind: 'firma', phone: '60010030' + i }, O.c)).j.id); ok(made.every(Boolean));
    for (const id of made) eq((await call('klienci/' + id, null, O.c, 'DELETE')).s, 200); ok(await alert('masowe_usuwanie'), 'alert o masowym usuwaniu');
    const bin = (await call(Z + 'kosz', null, O.c)).j; ok(bin.wpisy.length >= 11 && !(await one('SELECT 1 FROM customers WHERE id = $1', [made[0]])), 'usunięte wpisy w koszu'); const it = bin.wpisy.find(x => x.label === 'Do usunięcia 0'); eq((await call(Z + `kosz/${it.id}/przywroc`, {}, O.c)).s, 200); ok(await one('SELECT 1 FROM customers WHERE id = $1', [made[0]]), 'przywrócenie z kosza');

    // ---------- eksport ----------
    const xls = (u, p = 'audit/xlsx') => raw(p, null, u.c).then(async x => { const b = Buffer.from(await x.arrayBuffer()); return { s: x.status, xlsx: b.subarray(0, 2).toString() === 'PK', t: b.subarray(0, 300).toString() }; });
    eq((await call(Z + 'ustawienia', { eksport_limit: 10 }, O.c, 'PUT')).j.code, 'potwierdz', 'zmiana ustawień wymaga potwierdzenia tożsamości'); await conf(O); eq((await call(Z + 'ustawienia', { eksport_limit: 10 }, O.c, 'PUT')).s, 200);
    r = await xls(A); ok(r.s === 403 && /właściciel/.test(r.t), 'duży eksport czeka na zgodę'); const ask = (await call(Z + 'ochrona', null, O.c)).j.eksporty.find(x => x.status === 'oczekuje'); eq((await call(Z + `eksporty/${ask.id}/decyzja`, { zgoda: true }, A.c)).s, 403, 'zgodę daje tylko właściciel'); eq((await call(Z + `eksporty/${ask.id}/decyzja`, { zgoda: true }, O.c)).s, 200); ok((await xls(A)).xlsx, 'po zgodzie plik się pobiera'); eq((await xls(A)).s, 403, 'zgoda jednorazowa');
    await call(Z + 'ustawienia', { eksport_blokada: true, eksport_limit: 500 }, O.c, 'PUT'); eq((await xls(A)).s, 403, 'blokada eksportu'); eq((await xls(O)).s, 403, 'blokada obejmuje też właściciela'); await call(Z + 'ustawienia', { eksport_blokada: false, eksport_limit: 50000 }, O.c, 'PUT'); ok((await xls(O)).xlsx, 'po odblokowaniu działa');
    const sec = JSON.stringify((await call(Z + 'ochrona', null, O.c)).j); ok(!sec.includes(KEY) && !sec.includes('BACKUP_S3_SECRET'), 'wartości kluczy nie wychodzą z serwera');

    // ---------- marże polis ----------
    const polNo = 'T-' + Date.now(); r = await call('polisy', { number: polNo, insurer: 'PZU', insurance_type: 'OC', signed_at: S.warsawDay(), start_date: S.warsawDay(), end_date: S.warsawDay(364), total_amount: '3000', margin_pct: '15', customer_id: cust.j.id }, O.c); eq(r.s, 201, JSON.stringify(r.j));
    const pk = (await call('polisy', null, K.c)).j, pl = Array.isArray(pk) ? pk : pk.polisy || pk.list || []; ok(pl.length && pl.every(x => x.profit === undefined && x.margin_pct === undefined), 'kierownik nie widzi marży ani zysku z polis'); ok(JSON.stringify((await call('polisy', null, O.c)).j).includes('profit'), 'właściciel widzi zysk');
    eq((await call('polisy', null, M1.c)).s, 403, 'monter nie widzi polis');

    // ---------- kopie zapasowe ----------
    await conf(O); r = await call(Z + 'kopie', {}, O.c); ok(r.s < 300 && r.j.status === 'ok' && r.j.place === 'zewnetrzne', 'kopia wysłana do zewnętrznego magazynu i sprawdzona: ' + JSON.stringify(r.j)); const bk = r.j.id;
    eq(files.size, 1); const [name, body] = [...files][0]; ok(!body.includes(Buffer.from('Klient Testowy')) && !body.includes(Buffer.from('t.admin')), 'plik kopii jest zaszyfrowany');
    r = await call(Z + `kopie/${bk}/test`, {}, O.c); eq(r.s, 200, JSON.stringify(r.j)); eq((await one('SELECT restore_ok FROM backups WHERE id = $1', [bk])).restore_ok, true, 'próba odtworzenia udana');
    const tmp = path.join(os.tmpdir(), DB + '.mxtkopia'); fs.writeFileSync(tmp, body);
    const RDB = DB + '_odt'; await adm.query(`CREATE DATABASE ${RDB}`); extra.push(RDB); const env = { DATABASE_URL: withDb(RDB), MXT_SECRET_KEY: KEY };
    const cnt = async p => Object.fromEntries((await p.query(`SELECT relname AS t FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1`)).rows.map(x => [x.t, 0]));
    ok(node('odtworz-kopie.js', [tmp], { ...env, MXT_SECRET_KEY: KEY.replace('k', 'x') }).status !== 0, 'zły klucz: odmowa'); const rs = node('odtworz-kopie.js', [tmp], env); eq(rs.status, 0, rs.stderr); ok(/nie jest pusta/.test(node('odtworz-kopie.js', [tmp], env).stderr), 'skrypt nie nadpisuje niepustej bazy');
    const rp = new Client({ connectionString: withDb(RDB) }); rp.on('error', () => {}); await rp.connect(); const mp = new Client({ connectionString: withDb(DB) }); mp.on('error', () => {}); await mp.connect();
    for (const t of ['customers', 'users', 'policies', 'installers', 'agents', 'system_settings']) if (t in await cnt(rp)) { const h = q => q.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(to_jsonb(x)::text, '' ORDER BY to_jsonb(x)::text), '')) AS h FROM ${t} x`).then(x => x.rows[0]); const a = await h(mp), b = await h(rp); eq(b.h, a.h, `odtworzona tabela ${t}: ${b.n}/${a.n}`); }
    await assert.rejects(rp.query('DELETE FROM audit_logs')); await rp.query(`INSERT INTO audit_logs (actor_type, action, status) VALUES ('system', 'po odtworzeniu', 'ok')`); passed++; await rp.end(); await mp.end();
    const bad = Buffer.from(body); bad[Math.floor(bad.length / 2)] ^= 1; files.set(name, bad); await call(Z + `kopie/${bk}/test`, {}, O.c); eq((await one('SELECT restore_ok FROM backups WHERE id = $1', [bk])).restore_ok, false, 'uszkodzona kopia jest wykrywana'); ok(await alert('kopia_nieudana', `AND dedup = 'test'`), 'alert o nieudanej próbie');
    down = true; r = await call(Z + 'kopie', {}, O.c); eq((await one('SELECT status FROM backups ORDER BY started_at DESC LIMIT 1')).status, 'blad', 'niedostępny magazyn = kopia nieudana, nie „prawidłowa”'); down = false; ok(await alert('kopia_nieudana', `AND dedup = 'kopia'`)); eq((await call(Z + 'przeglad', null, O.c)).j.stan, 'krytyczny', 'pulpit pokazuje stan krytyczny'); eq((await call(Z + `kopie/${bk}/plik`, null, A.c)).s, 403, 'plik kopii pobiera tylko właściciel'); fs.unlinkSync(tmp);

    // ---------- tryb awaryjny ----------
    const em = async (operacja, wlacz, potwierdzenie = 'POTWIERDZAM') => { await conf(O); return call(Z + 'awaryjny', { operacja, wlacz, potwierdzenie }, O.c); };
    await conf(O); eq((await call(Z + 'awaryjny', { operacja: 'odczyt', wlacz: true, potwierdzenie: 'tak' }, O.c)).s, 400, 'bez słowa potwierdzenia nic się nie dzieje');
    eq((await em('odczyt', true)).s, 200); eq((await call('klienci', { name: 'X', kind: 'firma' }, K.c)).s, 423, 'tylko odczyt: zapis wstrzymany'); eq((await call('klienci', null, K.c)).s, 200, 'odczyt działa'); eq((await call(Z + 'awaryjny', { operacja: 'lockdown', wlacz: true, potwierdzenie: 'LOCKDOWN' }, O.c)).j.code, 'potwierdz', 'każda operacja wymaga nowego potwierdzenia'); eq((await em('odczyt', false)).s, 200, 'wyjście z trybu'); ok(!(await sql(`SELECT 1 FROM security_alerts WHERE kind = 'tryb_awaryjny' AND dedup = 'odczyt' AND status <> 'zamkniety'`)).length && (await one(`SELECT level FROM security_alerts WHERE dedup = 'odczyt-koniec'`)).level === 'info', 'wyłączenie trybu zamyka alert i nie jest zagrożeniem');
    eq((await em('eksport', true)).s, 200); eq((await xls(O)).s, 403, 'awaryjna blokada eksportów'); await em('eksport', false);
    eq((await em('logowania', true)).s, 200); eq((await call('me', null, K.c)).s, 200, 'zalogowani pracują dalej'); eq((await call('login', { login: K.login, password: PASS })).s, 403, 'nowe logowania pracowników wstrzymane'); await em('logowania', false);
    eq((await em('zawieszenie', true)).s, 200); for (const u of [K, F, I, M1, W, P]) assert.equal((await call('me', null, u.c)).s, 401, u.login); passed++; eq((await call('me', null, A.c)).s, 200, 'administrator zostaje'); eq((await call('login', { login: M1.login, password: PASS })).s, 403); await em('zawieszenie', false); eq((await inn(K)).s, 200, 'po zakończeniu dostęp wraca');
    eq((await em('lockdown', true, 'LOCKDOWN')).s, 200); eq((await call('me', null, A.c)).s, 401, 'LOCKDOWN: administrator bez dostępu'); ok((await call('login', { login: A.login, password: PASS }, trust)).s === 403 && (await call('login', { login: K.login, password: PASS })).s === 403, 'LOCKDOWN: nikt się nie zaloguje'); eq((await call('klienci', null, O.c)).s, 200, 'właściciel pracuje'); const o2 = await call('login', { login: O.login, password: PASS }); eq(o2.s, 200, 'właściciel może się zalogować ponownie'); eq((await em('lockdown', false)).s, 200); await inn(K);
    eq((await em('wyloguj', true)).s, 200); eq((await call('me', null, K.c)).s, 401, 'wylogowanie wszystkich'); await inn(K); eq((await em('hasla', true)).s, 200); await inn(K); r = await call('klienci', null, K.c); ok(r.s === 403 && r.j.code === 'must_change_password', 'wymuszona zmiana hasła'); ok(!(await call('me', null, O.c)).j.mustChangePassword, 'właściciela nie dotyczy'); ok((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'awaryjny.%'`)).n >= 12, 'operacje awaryjne w dzienniku');

    // ---------- pełne uprawnienia dla administratora (drugi szef) ----------
    const confA = async () => { await fresh(); eq((await call('konto/potwierdz', { haslo: PASS, kod: totp(start.klucz) }, A.c)).s, 200, 'potwierdzenie hasłem i kodem'); };
    await pool.query(`UPDATE users SET must_change_password = false WHERE id <> $1`, [O.id]);
    r = await call('login', { login: A.login, password: PASS }, trust); if (r.j.dwa) { await fresh(); r = await call('login/kod', { kod: totp(start.klucz) }, r.c); } eq(r.s, 200, 'administrator zalogowany'); A.c = r.c; await confA();
    eq((await call(Z + `konta/${A.id}/pelne`, { wlacz: true }, A.c)).s >= 400, true, 'administrator nie nada sobie pełnych uprawnień'); eq((await call(Z + 'ustawienia', { eksport_limit: 400 }, A.c, 'PUT')).s, 403, 'przed nadaniem: bez ustawień');
    await conf(O); eq((await call(Z + `konta/${K.id}/pelne`, { wlacz: true }, O.c)).s, 409, 'tylko dla administratora'); eq((await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'system.wlasciciel', zezwol: true }, O.c, 'PUT')).s, 400, 'nie da się nadać zwykłym wyjątkiem');
    r = await call(Z + `konta/${A.id}/pelne`, { wlacz: true }, O.c); ok(r.s === 200 && r.j.pelne, JSON.stringify(r.j));
    const fa = (await call('me', null, A.c)).j, fo = (await call('me', null, O.c)).j; ok(fa.owner && !fa.mainOwner && fo.mainOwner, 'pełne uprawnienia działają od razu'); eq(fa.access.join(), fo.access.join(), 'ten sam dostęp do danych co właściciel');
    eq(fa.permissions.filter(p => !/\.own$/.test(p)).join(), fo.permissions.filter(p => !/\.own$/.test(p)).join(), 'te same uprawnienia modułów');
    eq((await call(Z + 'ustawienia', { eksport_limit: 50000 }, A.c, 'PUT')).s, 200, 'ustawienia'); eq((await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'finanse.podglad', zezwol: true }, A.c, 'PUT')).s, 200, 'nadaje dostęp do finansów'); eq((await call(Z + `konta/${K.id}/uprawnienie`, { klucz: 'finanse.podglad', zezwol: null }, A.c, 'PUT')).s, 200);
    eq((await call(Z + 'kopie', {}, A.c)).s < 300, true, 'wykonuje kopię'); r = await call('konta', { login: 't.admin4', role: 'administrator', full_name: 'Czwarty' }, A.c); eq(r.s, 201, 'zakłada konto administratora');
    eq((await call(Z + `konta/${r.j.id}/pelne`, { wlacz: true }, A.c)).s, 403, 'pełnych uprawnień dalej nie rozdaje'); eq((await call(Z + 'wlasciciel', { konto: r.j.id, potwierdzenie: 'PRZEKAZUJĘ' }, A.c)).s, 403, 'nie przekazuje roli właściciela');
    for (const [p, b, m] of [[Z + `konta/${O.id}/blokada`, {}], [Z + `konta/${O.id}/wyloguj`, {}], [Z + `konta/${O.id}/2fa-reset`, {}], [`konta/${O.id}/reset-hasla`, {}], [`konta/${O.id}`, { is_active: false }, 'PATCH'], [`konta/${O.id}`, null, 'DELETE']]) eq((await call(p, b, A.c, m)).s, 403, 'konto właściciela dalej chronione: ' + p);
    r = await call(Z + 'awaryjny', { operacja: 'lockdown', wlacz: true, potwierdzenie: 'LOCKDOWN' }, A.c); eq(r.s, 200, 'tryb awaryjny'); eq((await call('klienci', null, A.c)).s, 200, 'LOCKDOWN nie odcina osoby z pełnymi uprawnieniami'); eq((await call('klienci', null, O.c)).s, 200, 'ani właściciela'); eq((await call('me', null, K.c)).s, 401);
    await confA(); eq((await call(Z + 'awaryjny', { operacja: 'lockdown', wlacz: false }, A.c)).s, 200); await conf(O); eq((await call(Z + `konta/${A.id}/pelne`, { wlacz: false }, O.c)).s, 200); await confA(); eq((await call(Z + 'kopie', {}, A.c)).s, 403, 'odebranie działa od razu');
    ok((await one(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'uprawnienia.pelne'`)).n === 2, 'nadanie i odebranie w dzienniku');

    // ---------- odzyskanie właściciela i przekazanie roli ----------
    await pool.query(`UPDATE users SET must_change_password = false WHERE id = $1`, [A.id]); await conf(O); eq((await call(Z + 'wlasciciel', { konto: K.id, potwierdzenie: 'PRZEKAZUJĘ' }, O.c)).s >= 400, true, 'rola tylko dla administratora');
    ok(node('odzyskaj-wlasciciela.js', ['t.admin']).status !== 0, 'skrypt wymaga loginu właściciela'); await em('lockdown', true, 'LOCKDOWN'); const rec = node('odzyskaj-wlasciciela.js', ['m.ozga']); eq(rec.status, 0, rec.stderr); const np = rec.stdout.match(/\n {2}(\S+)\n/)[1]; eq((await call('me', null, O.c)).s, 401, 'stare sesje właściciela zakończone');
    await new Promise(z => setTimeout(z, 5200)); r = await call('login', { login: 'm.ozga', password: np }); ok(r.s === 200 && r.j.mustChangePassword && r.j.owner, 'właściciel wraca hasłem tymczasowym i ustawia nowe'); ok(!(await one(`SELECT 1 FROM system_settings WHERE key = 'bezp.awaryjny'`)), 'tryb awaryjny wyłączony'); ok(await one(`SELECT 1 FROM audit_logs WHERE action = 'konto.odzyskanie_wlasciciela'`), 'odzyskanie w dzienniku');
    // retencja usuwa tylko stare wpisy
    const Dz = require('../lib/bezp/dziennik'); eq(await Dz.retention(), 0, 'retencja nie rusza młodszych wpisów');
    console.log(`Strefa bezpieczeństwa: ${passed} sprawdzeń OK`);
  } catch (e) { console.error(e); process.exitCode = 1; } finally {
    if (srv) srv.kill(); if (s3) s3.close(); if (pool) await pool.end().catch(() => {});
    for (const d of [DB, ...extra]) await adm.query(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await adm.end();
  }
})().catch(e => { console.error(e); process.exit(1); });
