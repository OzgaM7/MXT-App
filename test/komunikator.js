// Testy Komunikatora E2EE: prawdziwy serwer, prawdziwa biblioteka Olm/Megolm i ten sam silnik co w przeglądarce (public/e2e.js),
// uruchomiony jako wiele niezależnych urządzeń. Zestaw tworzy własną, jednorazową bazę na lokalnym serwerze.
'use strict';
const { spawn, spawnSync } = require('child_process'), assert = require('assert/strict'), path = require('path'), crypto = require('crypto'), WebSocket = require('ws');
const { Client } = require('pg'), root = path.join(__dirname, '..'), S = require('./_setup');
const url = new URL(process.env.DATABASE_URL || 'postgresql://postgres@localhost:5433/mxt');
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) { console.error('Test działa tylko na lokalnej bazie.'); process.exit(2); }
const DB = 'mxt_czat_' + process.pid, withDb = n => { const u = new URL(url); u.pathname = '/' + n; return u.toString(); };
process.env.DATABASE_URL = withDb(DB);
const KEY = 'klucz-testowy-0123456789-abcdefghijkl', PASS = 'Dlugie-haslo-testowe-1', TAJNE = 'TAJNE' + crypto.randomBytes(6).toString('hex');
let passed = 0; const ok = (c, m) => { assert.ok(c, m); passed++; }, eq = (a, b, m) => { assert.deepEqual(a, b, m); passed++; };
const err = async (p, kod, m) => { try { await p; } catch (e) { if (kod) assert.equal(e.kod || e.status, kod, m + ' – ' + e.message); passed++; return e; } assert.fail(m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const adm = new Client({ connectionString: withDb('postgres') }); await adm.connect(); await adm.query(`CREATE DATABASE ${DB}`);
  let srv, pool, log = '';
  const mig = () => { const x = spawnSync(process.execPath, [path.join(root, 'scripts/migrate.js')], { env: process.env, encoding: 'utf8' }); assert.equal(x.status, 0, x.stderr); };
  try {
    mig(); pool = require('../db').pool;
    const bcrypt = require('bcryptjs'), hash = await bcrypt.hash(PASS, 4), L = require('@matrix-org/matrix-sdk-crypto-wasm'), E = require('../public/e2e.js'); await L.initAsync();
    const sql = (q, p) => pool.query(q, p).then(r => r.rows), one = async (q, p) => (await sql(q, p))[0];
    const own = async (q, p) => { const c = await pool.connect(); try { await c.query('BEGIN'); await c.query(`SELECT set_config('mxt.wlasciciel', 'tak', true)`); await c.query(q, p); await c.query('COMMIT'); } finally { c.release(); } };
    const O = { id: (await one('SELECT id FROM users WHERE is_owner')).id, login: 'm.ozga' };
    await own('UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1', [O.id, hash]);
    await sql(`UPDATE users SET is_active = false WHERE NOT is_owner`);
    const mk = async (login, role, fn) => {
      const id = (await one('INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $1, false) RETURNING id', [login, hash, role])).id;
      const w = fn ? (await one('INSERT INTO installers (name, user_id, is_monter, is_serwisant) VALUES ($1, $2, $3, $4) RETURNING id', [login, id, fn.includes('m'), fn.includes('s')])).id : null;
      return { id, login, w };
    };
    const A = await mk('t.pelny', 'administrator'), AZ = await mk('t.admin', 'administrator'), K = await mk('t.kier', 'kierownik'), M1 = await mk('t.monter1', 'monter', 'm'), M2 = await mk('t.monter2', 'monter', 'ms'), I = await mk('t.agent', 'agent_ubezp');
    await own(`INSERT INTO user_access (user_id, key, allow) VALUES ($1, 'system.wlasciciel', true)`, [A.id]);

    // ---------- starsze wiadomości sprzed E2EE i migracja ----------
    await sql(`INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, $2, 'stara prywatna')`, [M1.id, K.id]);
    await sql(`INSERT INTO chat_messages (sender_id, body) VALUES ($1, 'stare ogłoszenie')`, [O.id]);
    const og = (await one(`SELECT id FROM chat_rooms WHERE kind = 'publiczny'`)).id; await sql(`INSERT INTO chat_messages (sender_id, room_id, body) VALUES ($1, $2, 'stara ogólna')`, [K.id, og]);
    const stG = (await one(`INSERT INTO chat_rooms (kind, name, created_by) VALUES ('grupa', 'Stara grupa', $1) RETURNING id`, [M1.id])).id;
    await sql(`INSERT INTO chat_room_members (room_id, user_id, role) VALUES ($1, $2, 'wlasciciel'), ($1, $3, 'czlonek')`, [stG, M1.id, M2.id]); await sql(`INSERT INTO chat_messages (sender_id, room_id, body) VALUES ($1, $2, 'stara grupowa')`, [M1.id, stG]);
    mig(); mig();
    const P = (await one(`INSERT INTO projects (department_id, title, status, manager_id, number) VALUES ('podzielniki-i-montaze', 'Osiedle Testowe', 'w_realizacji', $1, 'KT/TEST/1') RETURNING id`, [K.id]).catch(e => { throw new Error('projekt: ' + e.message); })).id;
    await sql(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [P, M1.id]);

    const PORT = S.testPort(9700, 200), base = 'http://localhost:' + PORT;
    srv = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test', MXT_SECRET_KEY: KEY, APP_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await sleep(100); } }
    const raw = (u, m, p, body, h = {}) => fetch(base + '/api/' + p, { method: m, headers: { Cookie: u.c || '', ...(body !== undefined && !Buffer.isBuffer(body) && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...h }, body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body) });
    const api = async (u, m, p, body, h) => { const r = await raw(u, m, p, body, h), j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(`${m} ${p}: ${r.status} ${j.error || ''}`), { status: r.status, kod: j.code }); return j; };
    const inn = async u => { const r = await raw(u, 'POST', 'login', { login: u.login, password: PASS }); assert.equal(r.status, 200, u.login); u.c = r.headers.getSetCookie().map(x => x.split(';')[0]).filter(x => !x.endsWith('=')).join('; '); };
    const all = [O, A, AZ, K, M1, M2, I]; for (const u of all) await inn(u);

    // ---------- urządzenia ----------
    const dev = async (k, mem = new Map(), unlock) => {   // każde urządzenie loguje się osobno
      const u = { ...k, c: '' }; await inn(u);
      const env = { me: u.id, lib: L, api: (m, p, d, h) => api(u, m, p, d, h), pamiec: { get: k => mem.get(k) ?? null, set: (k, v) => mem.set(k, v), del: k => mem.delete(k) }, baza: () => L.StoreHandle.open(null, null), usunBaze: async () => {}, log: (t, e) => { log += `[klient ${t}] ${e.message}\n`; },
        wyslijPlik: async (p, b, h) => { const r = await raw(u, 'POST', p, b, { ...h, 'Content-Type': 'application/octet-stream' }), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status, kod: j.code }); return j; },
        pobierzPlik: async (p, h) => { const r = await raw(u, 'GET', p, undefined, h); if (!r.ok) throw Object.assign(new Error((await r.json()).error), { status: r.status }); return new Uint8Array(await r.arrayBuffer()); } };
      const s = new E.Silnik(env); s.u = u; s.mem = mem; await s.start(unlock); return s;
    };
    const list = u => api(u, 'GET', 'czat').then(x => x.rozmowy), room = async (u, f) => (await list(u)).find(f), read = async (s, id) => { await s.sync(); const r = await api(s.u, 'GET', 'czat/pokoje/' + id), out = []; for (const e of r.zdarzenia) if (e.tresc) out.push({ ...e, ...await s.odszyfruj(id, e) }); return { ...r, w: out }; };
    const txt = (r, id) => { const e = r.w.find(x => x.id === id); return e && (e.tresc ? e.tresc.txt : e.blad); };
    const po = async (wyslane, d, id) => { const e = await wyslane; return txt(await read(d, id), e.id); };
    const D = {}; for (const u of all) { D[u.login] = await dev(u); eq(D[u.login].faza, 'gotowy', u.login + ': urządzenie gotowe'); }
    const [dO, dA, dAZ, dK, d1, d2, dI] = all.map(u => D[u.login]);
    eq((await one('SELECT count(*)::int AS n FROM chat_devices WHERE potwierdzone')).n, 7, 'pierwsze urządzenie potwierdza się samo');

    // ---------- kanały firmowe z działów i projektów ----------
    const names = async u => (await list(u)).filter(x => x.strefa === 'firmowa').map(x => x.name).sort();
    eq(await names(O), ['KT/TEST/1 – Osiedle Testowe', 'MXT – Ciepłomierze i podzielniki', 'MXT – Odczyty', 'MXT – Ogólny', 'MXT – Ogłoszenia', 'MXT – Serwisy', 'MXT – Ubezpieczenia', 'MXT – Zarząd'], 'właściciel jest we wszystkich kanałach');
    eq(await names(A), await names(O), 'administrator z pełnymi uprawnieniami – tak samo');
    ok(!(await names(I)).some(n => /Serwisy|Zarząd|KT\/|Ciepłomierze/.test(n)) && (await names(I)).includes('MXT – Ubezpieczenia'), 'agent ubezpieczeniowy: tylko swój dział');
    const n1 = await names(M1); ok(n1.includes('MXT – Ciepłomierze i podzielniki') && n1.includes('KT/TEST/1 – Osiedle Testowe') && !n1.includes('MXT – Ubezpieczenia') && !n1.includes('MXT – Zarząd') && !n1.includes('MXT – Serwisy'), 'monter: dział i swój projekt');
    ok((await names(M2)).includes('MXT – Serwisy') && !(await names(M2)).includes('KT/TEST/1 – Osiedle Testowe'), 'serwisant: serwisy, bez cudzego projektu');
    eq((await one(`SELECT count(*)::int AS n FROM chat_rooms c WHERE strefa = 'firmowa' AND NOT EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = c.id AND m.user_id = $1)`, [O.id])).n, 0, 'żaden kanał firmowy bez właściciela');
    eq((await one(`SELECT count(*)::int AS n FROM chat_rooms c WHERE strefa = 'firmowa' AND (SELECT count(*) FROM chat_room_members m WHERE m.room_id = c.id) < 2`)).n, 0, 'brak pustych kanałów');

    // ---------- starsze wiadomości ----------
    const para = await room(K, x => x.kind === 'para'); eq(para.peer, M1.id, 'stara rozmowa 1:1 jest na liście'); eq(para.old.txt, 'stara prywatna', 'podgląd starszej wiadomości');
    eq((await api(K, 'GET', `czat/pokoje/${para.id}/starsze`)).map(x => x.body), ['stara prywatna'], 'starsze wiadomości zostały');
    eq((await one(`SELECT count(*)::int AS n FROM chat_room_members m JOIN chat_rooms c ON c.id = m.room_id WHERE c.strefa = 'prywatna' AND m.user_id = $1`, [O.id])).n, 0, 'właściciel nie został dopisany do starych rozmów prywatnych');
    for (const u of [O, A, AZ]) for (const p of [para.id, stG]) for (const x of ['', '/starsze', '/uklad']) await err(api(u, 'GET', `czat/pokoje/${p}${x}`), 404, 'administrator nie otwiera cudzej rozmowy prywatnej');
    eq((await api(M2, 'GET', `czat/pokoje/${stG}/starsze`)).map(x => x.body), ['stara grupowa'], 'stara grupa');
    const ogl = await room(M1, x => x.auto === 'ogloszenia'); eq((await api(M1, 'GET', `czat/pokoje/${ogl.id}/starsze`)).map(x => x.body), ['stare ogłoszenie'], 'stare ogłoszenia');

    // ---------- rozmowa prywatna 1:1 ----------
    const p1 = { id: (await api(M1, 'POST', 'czat/para', { user_id: M2.id })).id, peer: M2.id, strefa: 'prywatna' };
    const p2 = { ...p1, peer: M1.id };
    eq((await api(M2, 'POST', 'czat/para', { user_id: M1.id })).id, p1.id, 'jedna rozmowa na parę');
    const e1 = await d1.wyslij(p1, { txt: TAJNE + ' cześć' }); eq(txt(await read(d2, p1.id), e1.id), TAJNE + ' cześć', 'odbiorca czyta'); eq(txt(await read(d1, p1.id), e1.id), TAJNE + ' cześć', 'nadawca czyta');
    const row = await one('SELECT tresc FROM chat_events WHERE id = $1', [e1.id]); ok(row.tresc.algorithm === 'm.megolm.v1.aes-sha2' && !JSON.stringify(row).includes(TAJNE), 'w bazie jest szyfrogram');
    await dO.sync(); const obcy = await dO.odszyfruj(p1.id, { ...e1, od: M1.id, tresc: row.tresc }); eq(obcy.blad, 'brak-klucza', 'właściciel z szyfrogramem z bazy nic nie odczyta');
    eq(await d1.kodRozmowy(M2.id), await d2.kodRozmowy(M1.id), 'kod bezpieczeństwa zgodny u obu osób'); eq((await d1.kodRozmowy(M2.id)).join('').length, 60, 'kod ma 60 cyfr');
    await err(d1.szyfruj(p1, { txt: 'x' }, [M1.id, M2.id, O.id]), 'odbiorcy', 'dopisany przez serwer odbiorca 1:1 jest odrzucany przez klienta');

    // ---------- serwer nie przyjmuje niczego jawnego ----------
    const uk = async (u, id) => (await api(u, 'GET', `czat/pokoje/${id}/uklad`)).uklad, h1 = d1.nagl(), send = async (over, h = h1) => api(M1, 'POST', `czat/pokoje/${p1.id}/wiadomosci`, { typ: 'wiadomosc', txn: crypto.randomUUID(), uklad: await uk(M1, p1.id), tresc: row.tresc, ...over }, h);
    for (const t of [undefined, 'tekst', { body: 'jawne' }, { ...row.tresc, body: 'jawne' }, { ...row.tresc, ciphertext: 'jawny tekst ze spacjami' }, { ...row.tresc, algorithm: 'm.text' }]) await err(send({ tresc: t }), 'nieszyfrowana', 'treść jawna odrzucona');
    await err(send({}, {}), 'urzadzenie', 'bez urządzenia nie można wysłać'); await err(send({ uklad: 'stary' }), 'uklad', 'nieaktualny skład rozmowy');
    await err(sql(`INSERT INTO chat_events (room_id, sender_id, typ, tresc) VALUES ($1, $2, 'wiadomosc', '{"body":"jawne"}')`, [p1.id, M1.id]), null, 'baza odrzuca treść jawną');
    await err(sql(`INSERT INTO chat_events (room_id, sender_id, typ, tresc, meta) VALUES ($1, $2, 'wiadomosc', $3, '{"txt":"jawne"}')`, [p1.id, M1.id, JSON.stringify(row.tresc)]), null, 'baza odrzuca treść jawną w metadanych');
    await err(api(M1, 'POST', 'czat/e2e/przesylki', { typ: 'm.room_key', messages: { [`@${M2.id}:mxt`]: { '*': { klucz: 'x' } } } }, h1), 'nieszyfrowana', 'jawny klucz sesji odrzucony');
    for (const [m, p] of [['POST', 'czat/z/' + M2.id], ['POST', 'czat/komunikaty']]) await err(api(O, m, p, { body: 'x' }), 404, 'stare, jawne adresy nie działają');

    // Powtórzony lub przeniesiony szyfrogram klient odrzuca.
    eq((await d2.odszyfruj(p1.id, { ...e1, od: M1.id, tresc: row.tresc, txn: crypto.randomUUID() })).blad, 'niezgodna', 'powtórzony szyfrogram');
    eq((await d2.odszyfruj(p1.id, { ...e1, od: O.id, tresc: row.tresc })).blad, 'nieczytelna', 'podmieniony nadawca');
    console.log('  1/5 podstawy:', passed);

    // ---------- edycja, reakcja, odpowiedź, usunięcie ----------
    const D1 = D['t.monter1'] = await dev(M1), h1b = D1.nagl(); eq(D1.faza, 'niepotwierdzone', 'drugie urządzenie nie działa bez potwierdzenia');
    await err(D1.wyslij(p1, { txt: 'x' }), 'szyfrowanie', 'niepotwierdzone urządzenie nie wysyła'); await err(send({}, h1b), 'niepotwierdzone', 'serwer też je odrzuca');
    const ed = await d2.wyslij(p2, { txt: 'przed zmianą' }); await d2.wyslij(p2, { txt: 'po zmianie' }, { typ: 'edycja', cel: ed.id });
    const re = await d1.wyslij(p1, { e: '👍' }, { typ: 'reakcja', cel: ed.id }); await d1.wyslij(p1, { e: '❤️' }, { typ: 'reakcja', cel: ed.id });
    let r = await read(d1, p1.id); eq(r.w.filter(x => x.typ === 'edycja').map(x => x.tresc.txt), ['po zmianie'], 'edycja'); eq(r.w.filter(x => x.typ === 'reakcja').map(x => x.tresc.e), ['❤️'], 'jedna reakcja na osobę'); ok(!r.w.some(x => x.id === ed.id), 'poprzednia treść prywatnej wiadomości zniknęła z serwera'); ok(re.id, 'reakcja');
    await err(d1.wyslij(p1, { txt: 'cudza' }, { typ: 'edycja', cel: ed.id }), 403, 'nie można edytować cudzej wiadomości'); await err(api(M1, 'DELETE', 'czat/wiadomosci/' + ed.id), 403, 'ani jej usunąć');
    await api(M2, 'DELETE', 'czat/wiadomosci/' + ed.id); r = await api(M1, 'GET', 'czat/pokoje/' + p1.id); ok(r.zdarzenia.find(x => x.id === ed.id).usunieta && !r.zdarzenia.some(x => x.cel === ed.id), 'usunięta dla wszystkich');
    await err(api(O, 'DELETE', 'czat/wiadomosci/' + e1.id), 404, 'administrator nie sięga do prywatnej wiadomości'); await err(api(O, 'PATCH', 'czat/wiadomosci/' + e1.id, { przypieta: true }), 404, 'ani jej nie przypina');

    // ---------- znikające wiadomości i pliki jednorazowe ----------
    await api(M2, 'PATCH', 'czat/grupy/' + p1.id, { znikanie_s: 3600 }); const zn = await d1.wyslij(p1, { txt: 'zniknę' }); ok(new Date(zn.wygasa) - new Date(zn.at) === 3600e3, 'czas znikania');
    await sql(`UPDATE chat_events SET expires_at = now() - interval '1 second' WHERE id = $1`, [zn.id]); ok(!(await read(d2, p1.id)).w.some(x => x.id === zn.id), 'po czasie niewidoczna');
    await require('../lib/czat/kanaly').tick(); eq((await one('SELECT count(*)::int AS n FROM chat_events WHERE id = $1', [zn.id])).n, 0, 'i usunięta z bazy'); await api(M1, 'PATCH', 'czat/grupy/' + p1.id, { znikanie_s: 0 });
    const plik = Buffer.from(TAJNE + ' zawartość pliku '.repeat(50)), f = await d1.wyslijPlik(p1.id, new Uint8Array(plik));
    await err(api(M2, 'GET', 'czat/pliki/' + f.id), 404, 'plik niewysłany w wiadomości jest niedostępny');
    const ef = await d1.wyslij(p1, { txt: '', pliki: [{ id: f.id, i: f.i, n: TAJNE + '.pdf', m: 'application/pdf', s: plik.length }] }, { pliki: [f.id] });
    const pf = (await read(d2, p1.id)).w.find(x => x.id === ef.id).tresc.pliki[0]; ok(Buffer.from(await d2.pobierzPlik(pf.id, pf.i)).equals(plik), 'plik odszyfrowany'); ok(!(await one('SELECT data FROM chat_files WHERE id = $1', [f.id])).data.includes(TAJNE), 'na serwerze plik jest zaszyfrowany');
    await err(d2.env.pobierzPlik('czat/pliki/' + f.id).then(b => d2.odszyfrujPlik(b.map((x, i) => i ? x : x ^ 1), pf.i)), null, 'uszkodzony plik odrzucony'); await err(api(O, 'GET', 'czat/pliki/' + f.id), 404, 'właściciel nie pobierze prywatnego pliku');
    const f2 = await d1.wyslijPlik(p1.id, new Uint8Array(plik)), e2 = await d1.wyslij(p1, { pliki: [{ id: f2.id, i: f2.i, n: 'z.jpg', m: 'image/jpeg', s: 1 }] }, { pliki: [f2.id], raz: true });
    ok(Buffer.from(await d2.pobierzPlik(f2.id, f2.i)).equals(plik), 'plik jednorazowy – pierwsze otwarcie'); await sql(`UPDATE chat_file_opens SET opened_at = now() - interval '1 minute'`); await err(d2.pobierzPlik(f2.id, f2.i), 410, 'drugie otwarcie niemożliwe'); await err(d1.pobierzPlik(f2.id, f2.i), 403, 'nadawca nie otwiera ponownie');
    eq((await api(M1, 'GET', 'czat/pokoje/' + p1.id)).zdarzenia.find(x => x.id === e2.id).otwarli, [M2.id], 'nadawca widzi, że otwarto');

    // ---------- grupa prywatna: dołączenie i usunięcie ----------
    const g = (await api(M1, 'POST', 'czat/grupy', { name: 'Ekipa', members: [M2.id] })).id, G = { id: g, strefa: 'prywatna' };
    await err(api(O, 'GET', 'czat/pokoje/' + g), 404, 'właściciel nie jest dopisywany do grup prywatnych'); const g1 = await d1.wyslij(G, { txt: 'przed dołączeniem' }), ses = async id => (await one('SELECT tresc FROM chat_events WHERE id = $1', [id])).tresc.session_id;
    await api(M1, 'PATCH', 'czat/grupy/' + g, { add: [K.id] }); const g2 = await d1.wyslij(G, { txt: 'z kierownikiem' }); r = await read(dK, g); eq(txt(r, g2.id), 'z kierownikiem', 'nowa osoba czyta nowe'); ok(!r.zdarzenia.some(x => x.id === g1.id), 'starszych nie dostaje');
    const s1 = await one('SELECT tresc FROM chat_events WHERE id = $1', [g1.id]); eq((await dK.odszyfruj(g, { ...g1, od: M1.id, tresc: s1.tresc })).blad, 'brak-klucza', 'i nie ma do nich klucza');
    await err(api(M2, 'PATCH', 'czat/grupy/' + g, { remove: [K.id] }), 403, 'grupą zarządza założyciel'); await api(M1, 'PATCH', 'czat/grupy/' + g, { remove: [K.id] });
    const g3 = await d1.wyslij(G, { txt: 'bez kierownika' }); ok(await ses(g3.id) !== await ses(g2.id), 'po usunięciu osoby nowy klucz sesji'); await err(api(K, 'GET', 'czat/pokoje/' + g), 404, 'usunięta osoba traci rozmowę');
    await dK.sync(); eq((await dK.odszyfruj(g, { ...g3, od: M1.id, tresc: (await one('SELECT tresc FROM chat_events WHERE id = $1', [g3.id])).tresc })).blad, 'brak-klucza', 'i nie odszyfruje nowych'); eq(txt(await read(d2, g), g3.id), 'bez kierownika', 'pozostali czytają');
    console.log('  2/5 prywatne:', passed);

    // ---------- kanał firmowy ----------
    const pr = await room(K, x => x.auto === 'projekt'), PR = { id: pr.id, strefa: 'firmowa' }, u1 = await d1.wyslij(PR, { txt: 'ustalenie nr 1' });
    for (const d of [dO, dA, dK]) eq(txt(await read(d, pr.id), u1.id), 'ustalenie nr 1', 'właściciel, administrator i kierownik czytają kanał projektu'); await err(api(M2, 'GET', 'czat/pokoje/' + pr.id), 404, 'osoba spoza projektu nie');
    r = await api(M1, 'GET', 'czat/pokoje/' + pr.id); eq(r.uczestnicy.filter(x => x.wlasciciel).map(x => x.rola), ['Właściciel'], 'udział właściciela jest jawny');
    await err(api(K, 'PATCH', 'czat/grupy/' + pr.id, { remove: [O.id] }), 403, 'właściciela nie można usunąć'); await err(api(M1, 'PATCH', 'czat/grupy/' + pr.id, { add: [M2.id] }), 403, 'pracownik nie zmienia składu'); await err(api(M1, 'POST', `czat/grupy/${pr.id}/opusc`, {}), 400, 'ani nie wychodzi z kanału'); await err(api(O, 'DELETE', 'czat/grupy/' + pr.id), 400, 'kanału firmowego nie da się skasować');
    // Nowa osoba w projekcie dostaje wcześniejsze ustalenia.
    await sql('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [P, M2.id]); await require('../lib/czat/kanaly').sync();
    const hist = async (from, to) => { for (let i = 0; i < 4; i++) { await to.sync(); await from.sync(); await from.przekazHistorie(); await to.sync(); } };
    await hist(dO, d2); r = await read(d2, pr.id); eq(txt(r, u1.id), 'ustalenie nr 1', 'nowa osoba w kanale firmowym czyta wcześniejsze ustalenia'); eq((await one('SELECT count(*)::int AS n FROM chat_files WHERE dla IS NOT NULL')).n, 0, 'paczka kluczy usunięta po odebraniu'); ok(r.zdarzenia.some(x => x.meta && x.meta.co === 'dodano'), 'wpis o dołączeniu');
    await err(api(M1, 'POST', 'czat/e2e/historia', { co: 'popros', pokoj: g }, h1), 400, 'historia prywatna nie jest przekazywana');
    // Odebranie przydziału.
    await sql('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [P, M2.id]); const u2 = await dK.wyslij(PR, { txt: 'po usunięciu z projektu' }); await err(api(M2, 'GET', 'czat/pokoje/' + pr.id), 404, 'po usunięciu z projektu kanał znika'); ok(await ses(u2.id) !== await ses(u1.id), 'nowy klucz sesji');
    await d2.sync(); eq((await d2.odszyfruj(pr.id, { ...u2, od: K.id, tresc: (await one('SELECT tresc FROM chat_events WHERE id = $1', [u2.id])).tresc })).blad, 'brak-klucza', 'nowych wiadomości nie odszyfruje');
    // Edycja zostawia historię, usuwanie ograniczone.
    await dK.wyslij(PR, { txt: 'zmienione' }, { typ: 'edycja', cel: u2.id }); r = await read(d1, pr.id); eq([txt(r, u2.id), r.w.find(x => x.cel === u2.id).tresc.txt], ['po usunięciu z projektu', 'zmienione'], 'w kanale firmowym poprzednia wersja zostaje');
    await sql(`UPDATE chat_events SET created_at = now() - interval '1 hour' WHERE id = $1`, [u1.id]); await err(api(M1, 'DELETE', 'czat/wiadomosci/' + u1.id), 403, 'pracownik nie kasuje historii ustaleń'); await err(api(K, 'DELETE', 'czat/wiadomosci/' + u1.id), 403, 'kierownik też nie');
    const u3 = await d1.wyslij(PR, { txt: 'pomyłka' }); await api(M1, 'DELETE', 'czat/wiadomosci/' + u3.id); passed++;
    await api(M1, 'PATCH', 'czat/wiadomosci/' + u1.id, { przypieta: true, wazna: true }); r = await api(K, 'GET', `czat/pokoje/${pr.id}?filtr=przypiete`); ok(r.zdarzenia.length === 1 && r.zdarzenia[0].wazna, 'przypięte i ważne');
    // Odczyty.
    await api(K, 'POST', `czat/pokoje/${pr.id}/przeczytane`, { id: u1.id }); r = await api(M1, 'GET', 'czat/pokoje/' + pr.id); ok(r.uczestnicy.find(x => x.id === K.id).do >= u1.id, 'potwierdzenie odczytu w kanale firmowym');
    await api(M2, 'PUT', 'czat/ustawienia', { potwierdzenia: false, aktywnosc: false }); await api(M2, 'POST', `czat/pokoje/${p1.id}/przeczytane`, { id: ef.id }); r = await api(M1, 'GET', 'czat/pokoje/' + p1.id); ok(r.uczestnicy.find(x => x.id === M2.id).do === undefined && !r.uczestnicy.find(x => x.id === M2.id).online, 'wyłączone potwierdzenia i aktywność');
    ok(!(await api(M1, 'GET', 'czat/online')).ids.includes(M2.id), 'ukryta aktywność także w Zespole');
    // Ogłoszenia.
    await err(d1.wyslij({ id: ogl.id, strefa: 'firmowa' }, { txt: 'x' }), 403, 'pracownik nie pisze ogłoszeń'); const o1 = await dAZ.wyslij({ id: ogl.id, strefa: 'firmowa' }, { txt: 'ogłoszenie ' + TAJNE }); eq(txt(await read(dI, ogl.id), o1.id), 'ogłoszenie ' + TAJNE, 'administrator publikuje, wszyscy czytają');
    // Archiwum.
    await sql(`UPDATE projects SET status = 'zakonczony' WHERE id = $1`, [P]); await require('../lib/czat/kanaly').sync(); ok((await room(M1, x => x.id === pr.id)).archiwum, 'po zakończeniu projektu rozmowa jest w archiwum'); await err(d1.wyslij(PR, { txt: 'x' }), 409, 'w archiwum nie można pisać'); eq(txt(await read(d1, pr.id), u1.id), 'ustalenie nr 1', 'ale można czytać');
    await err(api(M1, 'POST', `czat/pokoje/${pr.id}/archiwum`, { archiwum: false }), 403, 'pracownik nie otwiera archiwum'); await api(O, 'POST', `czat/pokoje/${pr.id}/archiwum`, { archiwum: false }); await require('../lib/czat/kanaly').sync(); eq(await po(d1.wyslij(PR, { txt: 'znów otwarte' }), dO, pr.id), 'znów otwarte', 'uprawniona osoba otwiera ponownie');
    // Kanał ręczny: właściciel od pierwszej chwili.
    await err(api(M1, 'POST', 'czat/grupy', { name: 'X', strefa: 'firmowa', members: [M2.id] }), 403, 'pracownik nie tworzy kanałów firmowych'); const kr = (await api(K, 'POST', 'czat/grupy', { name: 'Narada', strefa: 'firmowa', members: [M1.id] })).id; ok((await api(O, 'GET', 'czat/pokoje/' + kr)).pokoj, 'właściciel w nowym kanale'); eq((await one('SELECT znikanie_s AS z FROM chat_rooms WHERE id = $1', [kr])).z, 0, 'znikanie domyślnie wyłączone'); await err(api(K, 'PATCH', 'czat/grupy/' + kr, { znikanie_s: 3600 }), 403, 'kierownik nie włącza znikania');
    // Wycofanie z kanału automatycznego nie wraca samo.
    const dz = await room(K, x => x.auto === 'podzielniki'); await api(K, 'PATCH', 'czat/grupy/' + dz.id, { remove: [M2.id] }); await require('../lib/czat/kanaly').sync(); ok(!(await names(M2)).includes(dz.name), 'ręczne usunięcie z kanału jest trwałe');
    console.log('  3/5 firmowe:', passed);

    // ---------- drugie urządzenie: porównanie symboli ----------
    const c2 = async (a, b, n = 1) => { for (let i = 0; i < n; i++) { await a.sync(); await b.sync(); } };
    const sas = async (stare, nowe, zgodne = true) => {
      await nowe.popros(); let a, b; for (let i = 0; i < 12; i++) { await c2(stare, nowe); a = await stare.potwierdzanie(); if (a && a.etap === 'prosba') await stare.przyjmij(); b = await nowe.potwierdzanie(); if (a && b && a.etap === 'symbole' && b.etap === 'symbole') break; }
      eq(a && a.symbole, b && b.symbole, 'te same symbole na obu urządzeniach'); eq(a.symbole.length, 7, 'siedem symboli');
      if (!zgodne) { await stare.anulujPotwierdzanie(); await c2(stare, nowe, 2); return (await nowe.potwierdzanie()); }
      await stare.symboleZgodne(); await nowe.symboleZgodne(); for (let i = 0; i < 10 && nowe.faza !== 'gotowy'; i++) { await c2(stare, nowe); await stare.potwierdzanie(); await nowe.potwierdzanie(); }
      for (let i = 0; i < 6; i++) { await c2(nowe, stare); await nowe.dokonczHistorie(); }
    };
    // „d1” to urządzenie zastąpione wcześniej ponownym startem w pamięci – potwierdzamy z niego nowe.
    eq((await sas(d1, D1, false) || {}).etap, 'anulowane', 'odrzucone porównanie nie potwierdza urządzenia'); eq(D1.faza, 'niepotwierdzone', 'dalej niepotwierdzone');
    await sas(d1, D1); eq(D1.faza, 'gotowy', 'urządzenie potwierdzone symbolami'); r = await read(D1, p1.id); eq(txt(r, e1.id), TAJNE + ' cześć', 'historia zsynchronizowana na drugim urządzeniu');
    const z2 = await D1.wyslij(p1, { txt: 'z telefonu' }); eq([txt(await read(d1, p1.id), z2.id), txt(await read(d2, p1.id), z2.id)], ['z telefonu', 'z telefonu'], 'oba urządzenia i rozmówca czytają');
    const z3 = await d2.wyslij(p2, { txt: 'do obu urządzeń' }); eq([txt(await read(d1, p1.id), z3.id), txt(await read(D1, p1.id), z3.id)], ['do obu urządzeń', 'do obu urządzeń'], 'odbiór na obu urządzeniach');
    // Usunięcie urządzenia: nowy klucz, brak dostępu.
    const przed = await ses(z3.id); await api(M1, 'DELETE', 'czat/e2e/urzadzenia/' + D1.urz.id, undefined, d1.nagl()); const z4 = await d2.wyslij(p2, { txt: 'po usunięciu telefonu' }); ok(await ses(z4.id) !== przed, 'usunięcie urządzenia zmienia klucz sesji'); await err(D1.sync(), 401, 'usunięte urządzenie traci dostęp i sesję'); eq(txt(await read(d1, p1.id), z4.id), 'po usunięciu telefonu', 'pozostałe działa');

    // ---------- kod odzyskiwania ----------
    const kod = await d1.utworzKod(); ok(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(kod), 'kod odzyskiwania'); const blob = JSON.stringify((await one('SELECT blob FROM chat_recovery WHERE user_id = $1', [M1.id])).blob); ok(!blob.includes(kod) && !blob.includes(kod.replace(/-/g, '')), 'serwer nie zna kodu');
    const d3 = await dev(M1); await err(d3.odzyskaj('0000-'.repeat(7) + '0000'), 'kod', 'zły kod'); eq(await d3.odzyskaj(kod.toLowerCase().replace(/-/g, ' ')), 'gotowy', 'odzyskanie kodem'); r = await read(d3, p1.id); eq([txt(r, e1.id), txt(r, z4.id)], [TAJNE + ' cześć', 'po usunięciu telefonu'], 'cała historia po odzyskaniu'); eq(txt(await read(d3, pr.id), u1.id), 'ustalenie nr 1', 'także firmowa');
    eq(await po(d3.wyslij(p1, { txt: 'z odzyskanego' }), d2, p1.id), 'z odzyskanego', 'odzyskane urządzenie wysyła');
    const kod2 = await d3.utworzKod(), d4 = await dev(M1); await err(d4.odzyskaj(kod), 'kod', 'stary kod po zmianie nie działa'); eq(await d4.odzyskaj(kod2), 'gotowy', 'nowy działa');

    // ---------- blokada PIN ----------
    await api(M1, 'PUT', 'czat/e2e/blokada', { pin: '2580' }); await err(api(M1, 'PUT', 'czat/e2e/blokada', { pin: '1234' }), 'potwierdz', 'zmiana PIN-u wymaga potwierdzenia'); await err(api(M1, 'PUT', 'czat/e2e/blokada', { stary: '2580', pin: '1111' }), 400, 'prosty PIN odrzucony');
    const lock = await dev(M1, d3.mem); eq(lock.faza, 'zablokowany', 'start bez PIN-u'); await err(lock.start({ pin: '9999' }), 'blokada', 'zły PIN'); eq(await lock.start({ pin: '2580' }), 'niepotwierdzone', 'dobry PIN; po utracie lokalnej bazy urządzenie rejestruje się od nowa'); ok(lock.urz.id !== d3.urz.id, 'pod nowym numerem');
    for (let i = 0; i < 5; i++) await api(M1, 'POST', 'czat/e2e/odblokuj', { pin: '9999' }, lock.nagl()).catch(() => {}); eq((await raw(M1, 'POST', 'czat/e2e/odblokuj', { pin: '2580' }, lock.nagl())).status, 429, 'limit prób PIN'); await api(M1, 'POST', 'konto/potwierdz', { haslo: PASS }); await api(M1, 'PUT', 'czat/e2e/blokada', { wylacz: true }); passed++;

    // ---------- reset kluczy: ostrzeżenie u rozmówcy ----------
    await sql(`UPDATE sessions SET reauth_at = NULL`); const x2 = await dev(M2); await err(x2.resetuj(), 'potwierdz', 'reset wymaga hasła'); await api(x2.u, 'POST', 'konto/potwierdz', { haslo: PASS }); eq(await x2.resetuj(), 'gotowy', 'nowe klucze');
    const kd = d4; await kd.sync(); const zm = await err(kd.wyslij(p1, { txt: 'x' }), 'zmiana-kluczy', 'zmiana kluczy rozmówcy wstrzymuje wysyłkę'); eq(zm.osoby, [M2.id], 'wiadomo czyich'); await kd.zaakceptuj(M2.id); eq(await po(kd.wyslij(p1, { txt: 'po akceptacji' }), x2, p1.id), 'po akceptacji', 'po potwierdzeniu działa');
    eq((await x2.odszyfruj(p1.id, { ...e1, od: M1.id, tresc: row.tresc })).blad, 'brak-klucza', 'po resecie dawna historia prywatna jest nieczytelna'); ok(await one(`SELECT 1 FROM security_alerts WHERE kind = 'czat_klucze'`), 'alert o nowych kluczach');
    // Osoba bez kluczy.
    const N = await mk('t.nowy', 'monter', 'm'), pn = (await api(K, 'POST', 'czat/para', { user_id: N.id })).id; await err(dK.wyslij({ id: pn, peer: N.id, strefa: 'prywatna' }, { txt: 'x' }), 'brak-kluczy', 'do osoby bez kluczy nic nie wychodzi');
    console.log('  4/5 urządzenia:', passed);

    // ---------- administracja ----------
    const Z = 'bezpieczenstwo/komunikator'; await err(api(K, 'GET', Z), 403, 'panel tylko dla administratora'); const ad = await api(O, 'GET', Z), js = JSON.stringify(ad); ok(ad.szyfrowanie && ad.osoby.length >= 7 && ad.kanaly.length >= 7 && ad.urzadzenia.length, 'panel administratora'); ok(!js.includes('Ekipa') && !js.includes('Stara grupa') && !js.includes(TAJNE) && !js.includes('ciphertext'), 'panel nie pokazuje rozmów prywatnych ani treści');
    const conf = u => api(u, 'POST', 'konto/potwierdz', { haslo: PASS }); await sql('UPDATE sessions SET reauth_at = NULL');
    await err(api(O, 'PUT', Z + '/ustawienia', { wylaczony: true }), 'potwierdz', 'awaryjne wyłączenie wymaga potwierdzenia'); await conf(O); await api(O, 'PUT', Z + '/ustawienia', { pliki: false }); await err(d4.wyslijPlik(p1.id, new Uint8Array(10)), 403, 'pliki wyłączone'); await api(O, 'PUT', Z + '/ustawienia', { pliki: true, plik_mb: 1 }); await err(d4.wyslijPlik(p1.id, new Uint8Array(1.2e6)), 413, 'limit rozmiaru');
    await err(api(AZ, 'POST', `${Z}/osoby/${O.id}`, { blokada: true }), null, 'administrator nie blokuje właściciela'); await api(O, 'POST', `${Z}/osoby/${I.id}`, { blokada: true }); await err(api(I, 'GET', 'czat'), 'czat_zablokowany', 'zablokowana osoba'); await dAZ.sync(); await dAZ.zaakceptuj(M2.id); const o2 = await dAZ.wyslij({ id: ogl.id, strefa: 'firmowa' }, { txt: 'bez agenta' }); ok(await ses(o2.id) !== await ses(o1.id), 'blokada zmienia klucz sesji'); await api(O, 'POST', `${Z}/osoby/${I.id}`, { blokada: false }); await api(I, 'GET', 'czat'); passed++;
    const dv = (await api(O, 'GET', Z)).urzadzenia.find(x => x.osoba_id === K.id); await api(O, 'DELETE', `${Z}/urzadzenia/${K.id}/${dv.id}`); await err(api(dK.u, 'GET', 'czat'), null, 'zdalne wylogowanie urządzenia kończy sesję');
    await api(O, 'POST', `${Z}/kanaly/${kr}`, { archiwum: true }); ok((await room(O, x => x.id === kr)).archiwum, 'archiwizacja kanału z panelu');
    // WebSocket.
    const wsTry = (u, origin) => new Promise(r => { const w = new WebSocket(base.replace('http', 'ws') + '/ws/czat', { headers: { Cookie: u.c || '', Origin: origin } }); w.on('open', () => r(w)); w.on('unexpected-response', (q, s) => { r(s.statusCode); w.terminate(); }); w.on('error', () => {}); });
    eq(await wsTry({}, base), 401, 'WebSocket bez sesji'); eq(await wsTry(M1, 'https://zla-strona.pl'), 403, 'WebSocket z obcej strony'); const w = await wsTry(M1, base), got = []; ok(typeof w === 'object', 'WebSocket z sesją'); w.on('message', m => got.push(String(m)));
    await x2.wyslij(p2, { txt: 'na żywo' }).catch(async e => { if (e.kod !== 'zmiana-kluczy') throw e; }); await sleep(200); ok(got.length && got.every(m => /^\{"t":"[a-z]"(,"r":"[0-9a-f-]{36}")?\}$/.test(m)), 'sygnał bez treści');
    const zam = new Promise(r => w.on('close', r)); await api(O, 'PUT', Z + '/ustawienia', { wylaczony: true }); eq(await zam, 4001, 'awaryjne wyłączenie zamyka połączenia'); await err(api(M1, 'GET', 'czat'), 'czat_wylaczony', 'komunikator wyłączony'); eq((await api(M1, 'GET', 'czat/nieprzeczytane')).razem, 0, 'licznik nie psuje aplikacji'); await api(O, 'PUT', Z + '/ustawienia', { wylaczony: false });
    // Retencja.
    await api(O, 'PUT', Z + '/ustawienia', { prywatne_dni: 30 }); await sql(`UPDATE chat_events SET created_at = now() - interval '31 days' WHERE id = $1`, [z4.id]); await sql(`UPDATE chat_events SET created_at = now() - interval '31 days' WHERE id = $1`, [u1.id]); await require('../lib/czat/kanaly').tick(); eq((await sql('SELECT id FROM chat_events WHERE id = ANY($1::bigint[])', [[z4.id, u1.id]])).map(x => +x.id), [u1.id], 'retencja prywatnych nie dotyka firmowych');

    // ---------- treść nigdzie nie leży jawnie ----------
    for (const { t } of await sql(`SELECT relname AS t FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace`)) eq((await one(`SELECT count(*)::int AS n FROM "${t}" x WHERE x::text LIKE '%' || $1 || '%' OR x::text LIKE '%' || $2 || '%'`, [TAJNE, Buffer.from(TAJNE).toString('hex')])).n, 0, 'brak treści w tabeli ' + t);
    ok(!log.includes(TAJNE), 'brak treści w logach serwera'); for (const [d, n] of [[d4, 'd4'], [dO, 'dO']]) { const tok = d.urz.token; ok(!log.includes(tok) && !(await sql(`SELECT 1 FROM chat_devices WHERE token_hash = $1`, [tok])).length, 'znacznik urządzenia nie leży jawnie: ' + n); }
    const kopia = log.match(/\[klient .*/g) || []; eq(kopia, [], 'silnik bez błędów w tle'); ok(!/TypeError|ReferenceError|SyntaxError|\n\s+at /.test(log), 'serwer bez wyjątków: ' + (log.match(/.*(?:Error|error).*/) || [''])[0]);
    console.log(`Komunikator E2EE: ${passed} sprawdzeń OK`);
  } catch (e) { console.error(e); if (log) console.error('--- serwer ---\n' + log.slice(-3000)); process.exitCode = 1; } finally {
    if (srv) srv.kill(); if (pool) await pool.end().catch(() => {});
    await adm.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await adm.end(); process.exit(process.exitCode || 0);
  }
})();
