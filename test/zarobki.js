// Testy: stawki za prace w karcie osoby, „Moje zarobki” (monter, serwisant) i Zespół → Zarobki.
// Ilość × stawka dla montażu (budynek / urządzenie, kilka osób), serwisu, odczytu i innych prac; stawka obowiązująca od daty,
// potwierdzanie zgłoszonych prac, uprawnienia (nikt poza administratorem nie widzi cudzych kwot), rejestr bez kwot.
// Dane robocze z prefiksem [T-ZA] i konta tza.* są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), assert = require('assert/strict'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
const T = '[T-ZA]', S = require('./_setup'), day = n => S.warsawDay(n);

(async () => {
  const PORT = S.testPort(9400, 300), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const call = async (p, body, cookie, method) => {
    const r = await fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json().catch(() => ({})), c: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const restore = await S.relaxPasswordFlags(pool);
  const cfg = (await pool.query(`SELECT value FROM system_settings WHERE key = 'zarobki'`)).rows[0];
  await pool.query(`DELETE FROM system_settings WHERE key = 'zarobki'`);
  const users = [], inst = [], ids = { customers: [], installs: [], orders: [], buildings: [], schedules: [] }, PASS = 'Zarobki-Test-2026x';
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mk = async (login, role, fn) => {
      const id = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $4, false) RETURNING id`, [login, hash, role, T + ' ' + login])).rows[0].id; users.push(id);
      let w = null; if (fn) { w = (await pool.query(`INSERT INTO installers (name, user_id, is_monter, is_serwisant) VALUES ($1, $2, $3, $4) RETURNING id`, [T + ' ' + login, id, fn.includes('m'), fn.includes('s')])).rows[0].id; inst.push(w); }
      const l = await call('login', { login, password: PASS }); return { id, w, c: l.c, perms: l.j.permissions };
    };
    const A = await mk('tza.admin', 'administrator', 'ms'), K = await mk('tza.kier', 'kierownik'), M1 = await mk('tza.m1', 'pracownik', 'm'), M2 = await mk('tza.m2', 'pracownik', 'm'), S1 = await mk('tza.s1', 'pracownik', 's'), P = await mk('tza.prac', 'pracownik');
    const me = async (u, q = '') => { const r = await call('zarobki/moje' + q, null, u.c); eq(r.s, 200, 'Moje zarobki: 200'); return r.j; };

    // ---------- uprawnienia ----------
    const perm = async u => (await call('me', null, u.c)).j.permissions.includes('earnings.own');
    ok(await perm(M1) && await perm(S1) && await perm(A), 'Moje zarobki: monter, serwisant i właściciel oznaczony jako Monter');
    ok(!await perm(P) && !await perm(K), 'bez funkcji Monter / Serwisant: brak Moich zarobków');
    ok(M1.perms.includes('earnings.own') && A.perms.includes('field.own') && S1.perms.includes('service.own'), 'uprawnienia z funkcji od razu po zalogowaniu, bez odświeżania strony');
    eq((await call('zarobki/moje', null, P.c)).s, 403); eq((await call('zarobki/moje')).s, 401);
    for (const u of [K, M1]) for (const [p, b, m] of [['zarobki'], ['zarobki/osoba/' + M2.w], ['zarobki/stawki/' + M1.w], ['zarobki/stawki/' + M1.w, { montaz: 1 }, 'PUT'], ['zarobki/ustawienia', { podzial: 'calosc' }, 'PUT'], [`zarobki/osoba/${M1.w}/prace`, { nazwa: 'x', stawka: 1, data: day(0) }]]) eq((await call(p, b, u.c, m)).s, 403, 'stawki i cudze kwoty tylko dla administratora: ' + p);

    // ---------- stawki ----------
    let r = await call('zarobki/stawki/' + M1.w, null, A.c); eq(r.s, 200); eq(r.j.wersje.length, 0, 'na początku brak stawek');
    eq((await call('zarobki/stawki/' + M1.w, { montaz: -1 }, A.c, 'PUT')).s, 400, 'stawka ujemna'); eq((await call('zarobki/stawki/' + M1.w, { montaz: 'abc' }, A.c, 'PUT')).s, 400, 'stawka – liczba');
    eq((await call('zarobki/stawki/' + M1.w, { inne: [{ nazwa: 'Demontaż' }] }, A.c, 'PUT')).s, 400, 'inna praca bez stawki'); eq((await call('zarobki/stawki/' + M1.w, { inne: [{ nazwa: 'A', stawka: 1 }, { nazwa: 'a', stawka: 2 }] }, A.c, 'PUT')).s, 400, 'inne prace: powtórzona nazwa');
    eq((await call('zarobki/stawki/00000000-0000-4000-8000-000000000000', { montaz: 1 }, A.c, 'PUT')).s, 404, 'nieznana osoba');
    r = await call('zarobki/stawki/' + M1.id, { montaz: '3.50', montaz_za: 'urzadzenie', serwis: 80, odczyt: 15.5, inne: [{ nazwa: 'Demontaż', stawka: 12.25 }] }, A.c, 'PUT');
    eq(r.s, 200, 'stawki zapisane (także po identyfikatorze konta)'); ok(r.j.wersje.length === 1 && r.j.wersje[0].od === null && r.j.wersje[0].montaz.kwota === 3.5, 'pierwszy zapis obowiązuje też wstecz');
    eq((await call('zarobki/stawki/' + M1.w, { montaz: 9 }, A.c, 'PUT')).s, 409, 'nadpisanie bez wersji formularza – odrzucone');
    eq((await call('zarobki/stawki/' + M2.w, { montaz: 100 }, A.c, 'PUT')).s, 200, 'stawka za budynek'); eq((await call('zarobki/stawki/' + S1.w, { serwis: 90 }, A.c, 'PUT')).s, 200);
    ok(!(await pool.query(`SELECT details::text t FROM audit_logs WHERE action LIKE 'zarobki.%' AND actor_id = $1`, [A.id])).rows.some(x => /3\.5|12\.25|kwota/.test(x.t)), 'rejestr zdarzeń bez kwot');

    // ---------- montaż: dwie osoby, zgłoszony budynek ----------
    r = await call('klienci', { kind: 'firma', name: T + ' Zleceniodawca' }, A.c); eq(r.s, 201); const cust = r.j.id; ids.customers.push(cust);
    const inst2 = async (addr, workers) => { const q = await call('d1/montaze', { customer_id: cust, site_name: T + ' Osiedle', addresses: addr, planned_date: day(0), worker_ids: workers, allow_clash: true }, A.c); eq(q.s, 201, 'montaż'); ids.installs.push(q.j.id); return q.j; };
    const X = await inst2('Słoneczna 1\nSłoneczna 3', [M1.w, M2.w]);
    eq((await call('moje/montaze/' + X.id, null, M2.c)).j.devices_required, true, 'stawka za urządzenie w ekipie: liczba urządzeń wymagana');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(0), devices_count: 101 }, M1.c)).s, 201);
    let a = await me(M1), b = await me(M2);
    ok(a.pozycje.length === 1 && a.pozycje[0].osob === 2 && a.pozycje[0].ilosc === 50.5, 'ilość dzielona po równo');
    eq(a.razem, 176.75, 'monter 1: 101 ÷ 2 × 3,50 zł'); eq(b.razem, 50, 'monter 2: 1 budynek ÷ 2 × 100 zł');
    eq((await call('zarobki/ustawienia', { podzial: 'x' }, A.c, 'PUT')).s, 400); eq((await call('zarobki/ustawienia', { podzial: 'calosc' }, A.c, 'PUT')).s, 200);
    eq((await me(M1)).razem, 353.5, 'liczone każdemu w całości'); eq((await me(M2)).razem, 100); await call('zarobki/ustawienia', { podzial: 'rowno' }, A.c, 'PUT');
    r = await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 3', work_date: day(0) }, M1.c); eq(r.s, 201);
    a = await me(M1); ok(a.braki === 1 && a.pozycje.some(x => x.brak === 'urzadzenia' && x.kwota === null) && a.razem === 176.75, 'bez liczby urządzeń: pozycja oznaczona i niedoliczona'); eq((await me(M2)).razem, 100, 'stawka za budynek nie potrzebuje liczby urządzeń');
    const bid = (await call('moje/montaze/' + X.id, null, M1.c)).j.progress.find(p => p.building === 'Słoneczna 3').id;
    eq((await call(`moje/montaze/${X.id}/budynki/${bid}`, null, M1.c, 'DELETE')).s, 200); a = await me(M1); ok(a.pozycje.length === 1 && a.braki === 0, 'cofnięty budynek znika z zarobków');

    // ---------- kto wykonał: raz sam, raz we dwóch ----------
    const D = (await call('moje/montaze/' + X.id, null, M1.c)).j; ok(D.people.filter(p => p.on).length === 2 && D.people.some(p => p.id === S1.w && !p.on) && !D.people.some(p => p.id === P.id), 'lista osób: przydzieleni zaznaczeni, reszta monterów i serwisantów do wyboru');
    const fin = (kto, dev) => call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 3', work_date: day(0), kto, ...(dev ? { devices_count: dev } : {}) }, M1.c), undo = async id => eq((await call(`moje/montaze/${X.id}/budynki/${id}`, null, M1.c, 'DELETE')).s, 200);
    eq((await fin([])).s, 400, 'trzeba zaznaczyć choć jedną osobę'); eq((await fin(['00000000-0000-4000-8000-000000000000'], 5)).s, 400, 'osoba spoza listy'); eq((await fin([M1.w])).s, 400, 'stawka za urządzenie: bez liczby urządzeń odrzucone');
    r = await fin([M1.w], 10); eq(r.s, 201); eq((await me(M1)).razem, 211.75, 'sam: całość, 176,75 + 10 × 3,50'); eq((await me(M2)).razem, 50, 'nieobecny kolega bez zmian');
    r = await call('zarobki/osoba/' + M1.w, null, A.c); const pz = r.j.pozycje.find(x => x.opis === 'Słoneczna 3'); eq(pz.osoby.join(), M1.w); ok(!('osoby' in (await me(M1)).pozycje[0]), 'pracownik nie dostaje identyfikatorów');
    eq((await call('zarobki/kto/' + pz.id, { osoby: [M1.w, M2.w] }, M1.c, 'PUT')).s, 403, 'poprawia tylko administrator'); eq((await call('zarobki/kto/' + pz.id, { osoby: [] }, A.c, 'PUT')).s, 400); eq((await call('zarobki/kto/' + M1.w, { osoby: [M1.w] }, A.c, 'PUT')).s, 404);
    eq((await call('zarobki/kto/' + pz.id, { osoby: [M1.w, M2.w] }, A.c, 'PUT')).s, 200); a = await me(M1); ok(a.razem === 194.25 && a.pozycje.find(x => x.id === pz.id).z[0].includes('tza.m2'), 'administrator poprawia na dwie osoby: po połowie, widać z kim'); eq((await me(M2)).razem, 100);
    await undo(pz.id); eq((await pool.query(`SELECT 1 FROM system_settings WHERE key = $1`, ['zarobki.kto:' + pz.id])).rows.length, 0, 'cofnięcie budynku usuwa zapis osób'); eq((await me(M1)).razem, 176.75);

    // ---------- montaż oznaczony przez biuro, anulowany ----------
    const Y = await inst2('Leśna 7', [M2.w]); eq((await call('d1/montaze/' + Y.id, { status: 'wykonany' }, A.c, 'PATCH')).s, 200);
    eq((await me(M2)).razem, 150, 'montaż wykonany przez biuro bez zgłoszonych budynków'); eq((await call('d1/montaze/' + Y.id, { status: 'anulowany' }, A.c, 'PATCH')).s, 200); eq((await me(M2)).razem, 50, 'anulowany montaż nie liczy się');

    // ---------- serwis ----------
    const so = async (status, w, u) => { const n = (await pool.query(`INSERT INTO service_orders (number, client_name, address, city, description, status, worker_id, assigned_to, completed_at, received_at, assign_due, due_date) VALUES ($1, $2, 'Polna 2', 'Toruń', 'Test', $3, $4, $5, now(), current_date, current_date, current_date) RETURNING id`, [T + Math.random().toString(36).slice(2, 9), T, status, w, u])).rows[0].id; ids.orders.push(n); return n; };
    await so('wykonane', S1.w, S1.id); await so('zatwierdzone', null, S1.id); await so('w_realizacji', S1.w, S1.id);
    a = await me(S1); ok(a.razem === 180 && a.sumy.serwis.prace === 2, 'serwis: dwa wykonane × 90 zł, trwający nie liczy się'); ok(a.pozycje.some(x => /zatwierdzenie/.test(x.uwaga)), 'niezatwierdzony protokół oznaczony');

    { const sid = a.pozycje[0].id; eq((await call('zarobki/kto/' + sid, { osoby: [S1.w, M1.w] }, A.c, 'PUT')).s, 200); eq((await me(S1)).razem, 135, 'serwis we dwóch: 90 + 45'); eq((await me(M1)).sumy.serwis.kwota, 40, 'kolega: pół zlecenia po swojej stawce'); eq((await call('zarobki/kto/' + sid, { osoby: [S1.w] }, A.c, 'PUT')).s, 200); }
    { const n = await so('w_realizacji', S1.w, S1.id), c = (await call('moje/serwisy/' + n, null, S1.c)).j; ok(c.people.find(p => p.id === S1.w).on, 'protokół: serwisant zaznaczony');
      eq((await call(`moje/serwisy/${n}/protokol`, { czynnosci: 'Wymiana baterii', kto: [] }, S1.c)).s, 400); eq((await call(`moje/serwisy/${n}/protokol`, { czynnosci: 'Wymiana baterii', kto: [S1.w, M1.w] }, S1.c)).s, 201); eq((await me(S1)).razem, 225, 'protokół z dwiema osobami: 180 + 45');
      ids.docs = [(await pool.query('SELECT protocol_document_id d FROM service_orders WHERE id = $1', [n])).rows[0].d]; await pool.query(`UPDATE service_orders SET status = 'anulowane', protocol_document_id = NULL WHERE id = $1`, [n]); eq((await me(M1)).razem, 176.75, 'anulowany serwis znika'); }

    // ---------- odczyt ----------
    const bl = (await pool.query(`INSERT INTO buildings (name, address, city, customer_id) VALUES ($1, 'Długa 5', 'Toruń', $2) RETURNING id`, [T + ' Budynek', cust])).rows[0].id; ids.buildings.push(bl);
    const sc = (await pool.query(`INSERT INTO reading_schedules (building_id, customer_id, next_due) VALUES ($1, $2, $3) RETURNING id`, [bl, cust, day(0)])).rows[0].id; ids.schedules.push(sc);
    eq((await call(`odczyty/${sc}/wykonano`, { done_at: day(0) }, A.c)).s, 201);
    a = await me(A); ok(a.pozycje.length === 1 && a.pozycje[0].brak === 'stawka' && a.razem === 0, 'odczyt bez stawki: pokazany, niedoliczony');
    eq((await call('zarobki/stawki/' + A.w, { odczyt: 15.5 }, A.c, 'PUT')).s, 200); eq((await me(A)).razem, 15.5, 'odczyt × stawka');

    // ---------- inne prace ----------
    eq((await call('zarobki/moje/prace', { nazwa: 'Demontaż', ilosc: 4, stawka: 12.25, data: day(1) }, M1.c)).s, 400, 'dzień w przyszłości'); eq((await call('zarobki/moje/prace', { nazwa: '', ilosc: 4, stawka: 1, data: day(0) }, M1.c)).s, 400); eq((await call('zarobki/moje/prace', { nazwa: 'x', ilosc: 1, stawka: 1, data: day(-90) }, M1.c)).s, 400, 'za dawno');
    eq((await call('zarobki/moje/prace', { nazwa: 'x', ilosc: 1, data: day(0) }, M1.c)).s, 400, 'stawka wymagana');
    r = await call('zarobki/moje/prace', { nazwa: 'Demontaż', ilosc: 4, stawka: 12.25, data: day(0), opis: 'Polna 1' }, M1.c); eq(r.s, 201); const J = r.j.id;
    a = await me(M1); ok(a.razem === 176.75 && a.czeka === 49, 'zgłoszona praca czeka, nie wchodzi do sumy');
    ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'zarobki.praca'`, [A.id])).rows.length === 1, 'administrator dostaje powiadomienie');
    eq((await call('zarobki/moje/prace/' + J, null, M2.c, 'DELETE')).s, 404, 'cudzego zgłoszenia nie można wycofać'); eq((await call('zarobki/prace/' + J, {}, M1.c, 'PUT')).s, 403, 'pracownik nie potwierdza sam');
    r = await call('zarobki', null, A.c); ok(r.j.do_potwierdzenia.some(x => x.id === J && x.name.includes('tza.m1')), 'lista do potwierdzenia');
    eq((await call('zarobki/prace/' + J, { ilosc: 3 }, A.c, 'PUT')).s, 200, 'administrator poprawia i potwierdza'); a = await me(M1); ok(a.razem === 213.5 && a.czeka === 0, 'po potwierdzeniu 176,75 + 3 × 12,25 zł');
    ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title LIKE 'Potwierdzono%'`, [M1.id])).rows.length === 1, 'pracownik wie o potwierdzeniu'); eq((await call('zarobki/moje/prace/' + J, null, M1.c, 'DELETE')).s, 409, 'potwierdzonej nie wycofa');
    r = await call('zarobki/moje/prace', { nazwa: 'Dojazd', ilosc: 1, stawka: 50, data: day(0) }, M1.c); eq((await call('zarobki/moje/prace/' + r.j.id, null, M1.c, 'DELETE')).s, 200, 'wycofanie zgłoszenia');
    r = await call('zarobki/moje/prace', { nazwa: 'Dojazd', ilosc: 1, stawka: 50, data: day(0) }, M1.c); eq((await call('zarobki/prace/' + r.j.id, null, A.c, 'DELETE')).s, 200, 'odrzucenie');
    r = await call(`zarobki/osoba/${S1.w}/prace`, { nazwa: 'Szkolenie', ilosc: 2, stawka: 100, data: day(0) }, A.c); eq(r.s, 201); eq((await me(S1)).razem, 380, 'praca dodana przez administratora liczy się od razu');

    // ---------- zmiana stawki od daty, miesiąc, zestawienie ----------
    await pool.query(`UPDATE installation_buildings_done SET work_date = $2 WHERE installation_id = $1`, [X.id, day(-3)]);
    const cur = (await call('zarobki/stawki/' + M2.w, null, A.c)).j; r = await call('zarobki/stawki/' + M2.w, { montaz: 200, od: day(-1), updated_at: cur.updated_at }, A.c, 'PUT'); eq(r.s, 200); eq(r.j.wersje.length, 2, 'historia stawek');
    // od początku / puste stawki
    let q = await call('zarobki/stawki/' + S1.w, null, A.c); q = await call('zarobki/stawki/' + S1.w, { serwis: 100, od: '', updated_at: q.j.updated_at }, A.c, 'PUT'); ok(q.j.wersje.length === 1 && q.j.wersje[0].serwis === 100 && (await me(S1)).razem === 400, 'bez daty: nowa stawka od początku');
    q = await call('zarobki/stawki/' + S1.w, { od: '', updated_at: q.j.updated_at }, A.c, 'PUT'); ok(q.s === 200 && !q.j.wersje.length && !q.j.updated_at && (await me(S1)).razem === 200, 'wyczyszczone stawki: brak wpisu');
    const mies = '?miesiac=' + day(-3).slice(0, 7); eq((await me(M2, mies)).razem, 50, 'praca sprzed zmiany – po starej stawce');
    r = await call('zarobki/stawki/' + M2.w, { montaz: 200, od: day(-5), updated_at: r.j.updated_at }, A.c, 'PUT'); eq(r.j.wersje.length, 2, 'nowsza data początku zastępuje późniejszą wersję'); eq((await me(M2, mies)).razem, 100, 'stawka z wcześniejszą datą przelicza pracę');
    eq((await call('zarobki/moje?miesiac=2026-13', null, M1.c)).s, 400); eq((await me(M1, '?miesiac=2025-01')).pozycje.length, 0, 'inny miesiąc: pusto');
    r = await call('zarobki' + mies, null, A.c); const row = r.j.rows.find(x => x.id === M2.w); ok(row && row.razem === 100 && row.ma_stawki, 'zestawienie = Moje zarobki'); eq((await call(`zarobki/osoba/${M2.w}${mies}`, null, A.c)).j.razem, 100, 'szczegóły osoby');
    console.log(`Zarobki: ${passed} sprawdzeń OK`);
  } catch (e) { console.error('BŁĄD:', e.message, e.stack.split('\n').find(l => l.includes('zarobki.js'))); process.exitCode = 1; }
  finally {
    try {
      const all = [...users, ...inst];
      await pool.query(`DELETE FROM system_settings WHERE key = 'zarobki' OR key = ANY($1) OR (key LIKE 'zarobki.praca:%' AND value->>'osoba' = ANY($2))`, [all.map(i => 'stawki:' + i), all]);
      if (cfg) await pool.query(`INSERT INTO system_settings (key, value) VALUES ('zarobki', $1)`, [JSON.stringify(cfg.value)]);
      await pool.query(`DELETE FROM system_settings WHERE key LIKE 'zarobki.kto:%' AND value->'osoby' ?| $1`, [all]); await pool.query('DELETE FROM documents WHERE id = ANY($1)', [ids.docs || []]);
      await pool.query('DELETE FROM readings WHERE schedule_id = ANY($1)', [ids.schedules]); await pool.query('DELETE FROM reading_schedules WHERE id = ANY($1)', [ids.schedules]);
      await pool.query('DELETE FROM service_orders WHERE id = ANY($1)', [ids.orders]); await pool.query('DELETE FROM installations WHERE id = ANY($1)', [ids.installs]);
      await pool.query('DELETE FROM buildings WHERE id = ANY($1)', [ids.buildings]); await pool.query('DELETE FROM customers WHERE id = ANY($1)', [ids.customers]);
      await pool.query('DELETE FROM installers WHERE id = ANY($1)', [inst]); await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
    } catch (e) { console.error('sprzątanie:', e.message); process.exitCode = 1; }
    await restore(); srv.kill(); await pool.end();
  }
})();
