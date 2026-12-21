// Testy: zbiorcze planowanie montaży (dni robocze, święta, podział po równo, kolizje, wersje, jedno powiadomienie na osobę),
// dostęp do „Moje montaże” dla każdego pracownika z funkcją (także administratora), montaże po terminie na liście pracownika, przypomnienia.
// Dane robocze z prefiksem [T-PL] i konta tpl.* są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), assert = require('assert/strict'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const dni = require('../lib/dni'), M = require('../lib/montaz');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); passed++; };
const T = '[T-PL]', S = require('./_setup'), day = n => S.warsawDay(n);

(async () => {
  const PORT = S.testPort(8450, 200), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const call = async (p, body, cookie, method) => {
    const r = await fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json().catch(() => ({})), c: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const users = [], customers = [], installs = [], workers = [], PASS = 'Planowanie-2026x';
  try {
    // ---------- dni robocze ----------
    eq([2024, 2025, 2026, 2027, 2038].map(dni.easter), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25'], 'data Wielkanocy');
    eq([dni.holiday('2026-06-04'), dni.holiday('2026-04-06'), dni.holiday('2026-12-24'), dni.holiday('2024-12-24')], ['Boże Ciało', 'Poniedziałek Wielkanocny', 'Wigilia', ''], 'święta ruchome i Wigilia od 2025');
    eq([dni.isWorkday('2026-12-19'), dni.isWorkday('2026-12-19', true), dni.isWorkday('2026-12-20', true)], [false, true, false], 'sobota tylko na życzenie, niedziela nigdy');
    eq([1, 2, 3].map(n => dni.addWorkdays('2026-12-23', n)), ['2026-12-23', '2026-12-28', '2026-12-29'], 'przeskok przez święta i weekend');
    eq(dni.addWorkdays('2026-12-26', 1), '2026-12-28', 'start w święto → najbliższy dzień roboczy');
    eq(dni.workdaysBetween('2026-12-21', '2027-01-06'), 9, 'dni robocze w zakresie (święta i weekendy odliczone)');

    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const h = await bcrypt.hash(PASS, 6), mk = async (l, role, w) => {
      const u = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [l, h, role, T + ' ' + l])).rows[0].id; users.push(u);
      let i = null;
      if (w) { i = (await pool.query('SELECT id FROM installers WHERE user_id = $1', [u])).rows[0] || (await pool.query('INSERT INTO installers (name, user_id) VALUES ($1, $2) RETURNING id', [T + ' ' + l, u])).rows[0];
        await pool.query('UPDATE installers SET is_monter = $2, is_serwisant = $3, is_active = true WHERE id = $1', [i.id, w.m, w.s]); workers.push(i.id); }
      const r = await call('login', { login: l, password: PASS }); eq(r.s, 200, 'logowanie ' + l);
      return { u, i: i && i.id, c: r.c };
    };
    const A = await mk('tpl.admin', 'administrator', { m: true, s: false }), K = await mk('tpl.kier', 'kierownik', null), X = await mk('tpl.x', 'pracownik', { m: true, s: false }), Y = await mk('tpl.y', 'pracownik', { m: true, s: false });
    const cust = (await call('klienci', { kind: 'firma', name: T + ' Zarządca' }, A.c)).j.id; customers.push(cust);
    const add = async (name, date, x = {}) => { const r = await call('d1/montaze', { customer_id: cust, site_name: `${T} ${name}`, addresses: name, planned_date: date, allow_clash: true, ...x }, A.c); eq(r.s, 201, 'montaż ' + name); installs.push(r.j.id); return r.j.id; };
    // celowo nie po kolei – kolejność „adres” ma ułożyć ulice i numery naturalnie
    const ids = [];
    for (const n of ['Toruńska 10', 'Leśna 2', 'Toruńska 2', 'Leśna 10']) ids.push(await add(n, day(-9)));
    const get = async id => (await pool.query(`SELECT x.*, coalesce((SELECT array_agg(installer_id ORDER BY installer_id) FROM installation_workers WHERE installation_id = x.id), '{}') w FROM installations x WHERE id = $1`, [id])).rows[0];
    const notes = async (u, kind) => (await pool.query('SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at', [u, kind])).rows;

    // ---------- uprawnienia i walidacja ----------
    const plan = (b, c = A.c) => call('d1/montaze/zbiorczo', b, c);
    eq((await plan({ ids, start: day(1) }, X.c)).s, 403, 'pracownik nie planuje');
    eq((await plan({ ids, start: day(1), podglad: true }, K.c)).s, 200, 'kierownik planuje');
    eq((await plan({ ids: [], start: day(1) })).s, 400, 'pusta lista');
    eq((await plan({ ids })).s, 400, 'nic do zmiany');
    eq((await plan({ ids, start: day(-1) })).s, 400, 'start w przeszłości');
    eq((await plan({ ids, start: day(1), dziennie: 0 })).s, 400, 'zero montaży dziennie');
    eq((await plan({ ids: ['x'], start: day(1) })).s, 400, 'zły identyfikator');
    eq((await plan({ ids: [...ids, '00000000-0000-4000-8000-000000000000'], start: day(1) })).s, 404, 'nieistniejący montaż');
    eq((await plan({ ids, pracownicy: 'zastap', worker_ids: ['00000000-0000-4000-8000-000000000000'] })).s, 400, 'nieistniejący pracownik');

    // ---------- podgląd niczego nie zapisuje; kolejność po ulicach ----------
    const s1 = dni.nextWorkday(day(1)), s2 = dni.addWorkdays(s1, 2);
    let r = await plan({ ids, start: day(1), dziennie: 2, pracownicy: 'zastap', worker_ids: [X.i], podglad: true });
    eq(r.s, 200, 'podgląd'); eq(r.j.plan.map(p => p.name.replace(T + ' ', '')), ['Leśna 2', 'Leśna 10', 'Toruńska 2', 'Toruńska 10'], 'kolejność po ulicach i numerach');
    eq(r.j.plan.map(p => p.date), [s1, s1, s2, s2], 'dwa montaże dziennie w dni robocze');
    const v = await get(ids[0]); ok(v.planned_date === day(-9) && !v.w.length, 'podgląd bez zapisu');
    eq((await notes(X.u, 'montaz.przydzial')).length, 0, 'podgląd bez powiadomień');

    // ---------- podział po równo: każdy ma własną kolejkę i sąsiednie adresy; jedno powiadomienie na osobę ----------
    r = await plan({ ids, start: day(1), dziennie: 1, pracownicy: 'zastap', worker_ids: [X.i, Y.i], podzial: 'rowno' });
    eq([r.s, r.j.zmieniono], [200, 4], 'zapis planu');
    const by = Object.fromEntries(await Promise.all(ids.map(async i => { const x = await get(i); return [x.addresses, x]; })));
    eq(['Leśna 2', 'Leśna 10', 'Toruńska 2', 'Toruńska 10'].map(a => [by[a].planned_date, by[a].w[0] === X.i ? 'X' : 'Y']), [[s1, 'X'], [s2, 'X'], [s1, 'Y'], [s2, 'Y']], 'podział po równo, osobne kolejki');
    let nx = await notes(X.u, 'montaz.przydzial'); ok(nx.length === 1 && nx[0].title === 'Przydzielono Ci 2 montaże' && /Leśna 2/.test(nx[0].body), 'jedno powiadomienie na osobę');
    const au = (await pool.query(`SELECT count(*)::int n FROM audit_logs WHERE action = 'montaz.zmiana' AND resource_id = ANY($1::text[]) AND details->>'zbiorczo' = 'true'`, [ids])).rows[0].n; eq(au, 4, 'rejestr operacji: wpis na montaż');
    eq((await plan({ ids, start: day(1), dziennie: 1, pracownicy: 'zastap', worker_ids: [X.i, Y.i], podzial: 'rowno' })).j.zmieniono, 0, 'ten sam plan – bez zmian i powiadomień');

    // ---------- tylko terminy / tylko ludzie, dodawanie, kolizje, montaż wielodniowy ----------
    r = await plan({ ids: [by['Leśna 2'].id], start: dni.addWorkdays(day(1), 6) }); eq(r.j.zmieniono, 1, 'sam termin');
    ok((await get(by['Leśna 2'].id)).w[0] === X.i && (await notes(X.u, 'montaz.zmiana_terminu')).length === 1, 'pracownik zostaje i dostaje nowy termin');
    r = await plan({ ids: [by['Leśna 2'].id], pracownicy: 'dodaj', worker_ids: [Y.i] }); eq((await get(by['Leśna 2'].id)).w.length, 2, 'dodanie obok dotychczasowego');
    const long = await add('Osiedle', s1, { planned_end: dni.addWorkdays(s1, 3) });
    r = await plan({ ids: [long, by['Leśna 10'].id], start: day(1), kolejnosc: 'termin', dziennie: 3, pracownicy: 'dodaj', worker_ids: [Y.i], podglad: true });
    const L = r.j.plan.find(p => p.id === long), o = r.j.plan.find(p => p.id !== long);
    eq([L.date, L.end, o.date], [s1, dni.addWorkdays(s1, 3), dni.addWorkdays(s1, 4)], 'montaż wielodniowy zachowuje długość, następny po nim');
    ok(L.kolizje.length === 2 && r.j.kolizje >= 1 && /MZ\//.test(L.kolizje[0]), 'kolizje z innymi montażami w podglądzie');
    r = await plan({ ids: [by['Toruńska 2'].id], pracownicy: 'zastap', worker_ids: [X.i] }); ok((await notes(Y.u, 'montaz.odwolanie')).length === 1, 'odwołany pracownik dostaje informację');

    // ---------- ochrona: cudza zmiana, montaż zakończony ----------
    eq((await plan({ ids: [long], start: day(3), wersje: { [long]: '2020-01-01T00:00:00Z' } })).s, 409, 'ktoś zmienił montaż w międzyczasie');
    await pool.query(`UPDATE installations SET status = 'wykonany' WHERE id = $1`, [long]);
    eq((await plan({ ids: [long, ids[0]], start: day(3) })).s, 409, 'zakończonego nie planuje się ponownie');

    // ---------- „Moje montaże” dla administratora z funkcją Monter; montaż po terminie nie znika ----------
    const old = await add('Dawna 1', day(-40), { worker_ids: [A.i, X.i] });
    ok((await call('me', null, A.c)).j.permissions.includes('field.own') && !(await call('me', null, K.c)).j.permissions.includes('field.own'), 'dostęp wynika z funkcji Monter, nie z roli');
    r = await call('moje/montaze', null, A.c); ok(r.s === 200 && r.j.length === 1 && r.j[0].id === old, 'administrator widzi swój montaż – i tylko swój');
    ok((await call('moje/montaze', null, X.c)).j.some(x => x.id === old), 'montaż 40 dni po terminie jest na liście');
    eq((await call('moje/montaze', null, K.c)).s, 403, 'kierownik bez funkcji – brak dostępu');
    eq((await call('moje/serwisy', null, A.c)).s, 403, 'bez funkcji Serwisant – brak „Moje serwisy”');
    await call('d1/instalatorzy/' + A.i, { is_monter: false }, A.c, 'PATCH');
    eq((await call('moje/montaze', null, A.c)).s, 403, 'odebranie funkcji odbiera dostęp');

    // ---------- przypomnienia: raz, o właściwej porze ----------
    const today = day(0), at = hh => new Date(new Date(today + 'T12:00:00Z').getTime() + (hh - 13) * 36e5);   // 12:00 UTC = 13:00/14:00 w Polsce
    const tm = await add('Jutrzejsza 1', day(1), { worker_ids: [X.i] }); await add('Jutrzejsza 2', day(1));
    await M.reminders(at(10)); eq((await notes(X.u, 'montaz.jutro')).length, 0, 'plan na jutro dopiero po południu');
    ok((await notes(X.u, 'montaz.po_terminie')).length === 1, 'pracownik: montaż po terminie');
    ok((await notes(K.u, 'montaz.bez_pracownikow')).some(n => /Jutrzejsza 2/.test(n.body)), 'biuro: jutro bez pracowników');
    await M.reminders(at(18)); await M.reminders(at(18));
    nx = await notes(X.u, 'montaz.jutro'); ok(nx.length === 1 && /^Jutro: /.test(nx[0].title) && /Jutrzejsza 1/.test(nx[0].body), 'plan na jutro – jedno powiadomienie');
    eq((await notes(X.u, 'montaz.po_terminie')).length, 1, 'bez powtórek'); ok(tm, 'montaż na jutro');

    console.log(`OK: testy planowania montaży przeszły (${passed} sprawdzeń)`);
  } catch (e) {
    console.error('BŁĄD:', e.message, (e.stack || '').split('\n').find(l => /planowanie\.js/.test(l)) || ''); process.exitCode = 1;
  } finally {
    const q = (sql, p) => pool.query(sql, p).catch(e => console.error('sprzątanie:', e.message.slice(0, 160)));
    await q(`DELETE FROM notifications WHERE related_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[]) OR kind IN ('montaz.bez_pracownikow','montaz.jutro') OR (kind = 'montaz.po_terminie' AND dedup_key LIKE 'mz:po:%')`, [installs, users]);
    await q('DELETE FROM installations WHERE id = ANY($1::uuid[])', [installs]);
    await q('DELETE FROM installers WHERE id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[])', [workers, users]);
    await q('DELETE FROM customers WHERE id = ANY($1::uuid[])', [customers]);
    await q('DELETE FROM sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    srv.kill(); await pool.end();
  }
})();
