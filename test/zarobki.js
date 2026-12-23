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
  const users = [], inst = [], ids = { customers: [], installs: [], orders: [], buildings: [], schedules: [] }, PASS = 'Zarobki-Test-2026x', tk = [];
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mk = async (login, role, fn) => {
      const id = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $4, false) RETURNING id`, [login, hash, role, T + ' ' + login])).rows[0].id; users.push(id);
      let w = null; if (fn) { w = (await pool.query(`INSERT INTO installers (name, user_id, is_monter, is_serwisant) VALUES ($1, $2, $3, $4) RETURNING id`, [T + ' ' + login, id, fn.includes('m'), fn.includes('s')])).rows[0].id; inst.push(w); }
      const l = await call('login', { login, password: PASS }); return { id, w, c: l.c, perms: l.j.permissions };
    };
    const A = await mk('tza.admin', 'administrator', 'ms'), A2 = await mk('tza.admin2', 'wlasciciel'), K = await mk('tza.kier', 'kierownik'), M1 = await mk('tza.m1', 'pracownik', 'm'), M2 = await mk('tza.m2', 'pracownik', 'm'), S1 = await mk('tza.s1', 'pracownik', 's'), P = await mk('tza.prac', 'pracownik');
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
    // ---------- zadania z rodzajem: Montaż, Serwis, Odczyt, Praca dodatkowa ----------
    {
      await call('zarobki/ustawienia', { podzial: 'rowno' }, A.c, 'PUT');
      const nots = async (u, k, id) => (await pool.query('SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = $2 AND related_id = $3', [u.id, k, id])).rows;
      const mk1 = async (b, c = A.c) => { const q = await call('tasks', { title: T + ' Odczyt MSM', assignee_id: M1.id, ...b }, c); eq(q.s, 201, 'zadanie dodane: ' + JSON.stringify(q.j).slice(0, 200)); tk.push(q.j.id); return q.j; };
      const sum = async u => (await me(u)).razem, before = await sum(M1);
      const v = (await call('zarobki/stawki/' + M1.w, null, A.c)).j.wersje.at(-1);
      let t = await mk1({ praca_typ: 'odczyt', praca_ilosc: 120, praca_stawka: '1.5', priority: 'pilny' });
      ok(t.praca.typ === 'odczyt' && t.praca.ilosc === 120 && t.praca.stawka === 1.5, 'rodzaj, ilość i stawka zapisane');
      const n = await nots(M1, 'zadanie.przydzial', t.id); ok(n.length === 1 && n[0].link === '/zadania?z=' + t.id && /Odczyt: 120/.test(n[0].body) && !/1[.,]5/.test(n[0].body), 'pracownik dostaje powiadomienie z rodzajem i ilością');
      // Pracownik otwiera zadanie z powiadomienia; widzi tylko swoje.
      ok((await call('me', null, M1.c)).j.permissions.includes('tasks.own') && !(await call('me', null, M1.c)).j.permissions.includes('tasks.use'));
      let l = (await call('tasks', null, M1.c)).j; ok(l.length === 1 && l[0].id === t.id && l[0].praca.stawka === 1.5, 'pracownik widzi swoje zadanie i stawkę');
      eq((await call('tasks', null, M2.c)).j.length, 0, 'cudzego nie widzi'); eq((await call('tasks/' + t.id, null, M2.c)).s, 404); eq((await call('tasks/' + t.id, { status: 'zakonczone' }, M2.c, 'PATCH')).s, 403);
      for (const b of [{ title: 'x' }, { status: 'w_toku', praca_stawka: 99 }, { status: 'w_toku', praca_typ: 'montaz' }, { status: 'anulowane' }, { status: 'w_toku', assignee_id: M2.id }, { praca_ilosc: 500 }]) eq((await call('tasks/' + t.id, b, M1.c, 'PATCH')).s, 403, 'pracownik nie zmienia: ' + JSON.stringify(b));
      eq((await call('tasks', { title: 'x' }, M1.c)).s, 403, 'pracownik nie zleca zadań'); eq((await call('tasks/' + t.id, null, M1.c, 'DELETE')).s, 403);
      const kv = (await call('tasks/' + t.id, null, K.c)).j; ok(kv.praca && !('stawka' in kv.praca), 'kierownik nie widzi stawki');
      eq((await call('tasks', { title: 'x', praca_typ: 'odczyt', praca_stawka: 5 }, K.c)).s, 403, 'kierownik nie ustala stawki'); eq((await call('tasks', { title: 'x', praca_typ: 'inny' }, A.c)).s, 400); eq((await call('tasks', { title: 'x', praca_typ: 'odczyt', praca_ilosc: 0 }, A.c)).s, 400);
      eq((await call('tasks/' + t.id, { status: 'w_toku' }, M1.c, 'PATCH')).s, 200); eq(await sum(M1), before, 'przed zakończeniem nic się nie dolicza');
      l = (await call('tasks?status=otwarte&rodzaj=odczyt', null, A.c)).j; ok(l.some(x => x.id === t.id) && l.every(x => x.praca.typ === 'odczyt'), 'filtr rodzaju dla działu');
      // Zakończenie: ile, kiedy, kto.
      ok((await call('tasks/' + t.id, null, M1.c)).j.people.find(p => p.id === M1.w).on, 'wykonawca zaznaczony');
      eq((await call('tasks/' + t.id, { status: 'zakonczone', wykonano_dnia: day(1) }, M1.c, 'PATCH')).s, 400, 'nie w przyszłości'); eq((await call('tasks/' + t.id, { status: 'zakonczone', wykonano_dnia: day(-90) }, M1.c, 'PATCH')).s, 400); eq((await call('tasks/' + t.id, { status: 'zakonczone', kto: [] }, M1.c, 'PATCH')).s, 400);
      eq((await call('tasks/' + t.id, null, M1.c)).j.status, 'w_toku', 'odrzucone zakończenie niczego nie zapisuje');
      eq((await call('tasks/' + t.id, { status: 'zakonczone', praca_ilosc: 100, wykonano_dnia: day(0), kto: [M1.w] }, M1.c, 'PATCH')).s, 200);
      eq(await sum(M1), Math.round((before + 150) * 100) / 100, 'odczyt: 100 × 1,50 doliczone'); eq((await nots(A, 'zadanie.status', t.id)).length > 0, true, 'zlecający dostaje informację o zakończeniu');
      const poz = (await call('zarobki/osoba/' + M1.w, null, A.c)).j.pozycje.find(x => x.id === t.id); ok(poz.zadanie && poz.typ === 'odczyt' && poz.kwota === 150);
      const b2 = await sum(M2); eq((await call('zarobki/kto/' + t.id, { osoby: [M1.w, M2.w] }, A.c, 'PUT')).s, 200); eq(await sum(M1), Math.round((before + 75) * 100) / 100, 'we dwóch po połowie'); eq(await sum(M2), Math.round((b2 + 75) * 100) / 100);
      eq((await call('tasks/' + t.id, { title: T + ' po zmianie', praca_typ: 'odczyt', praca_ilosc: 100 }, A.c, 'PATCH')).s, 200); eq(await sum(M2), Math.round((b2 + 75) * 100) / 100, 'zmiana tytułu zachowuje stawkę i osoby');
      eq((await call('tasks/' + t.id, { status: 'w_toku' }, A.c, 'PATCH')).s, 200); eq(await sum(M1), before, 'ponownie otwarte: kwota znika'); eq(await sum(M2), b2);
      // Bez stawki w zadaniu: stawka z konta.
      const acc = async (b, want, msg) => { const x = await mk1({ ...b }), s0 = await sum(M1); eq((await call('tasks/' + x.id, { status: 'zakonczone' }, M1.c, 'PATCH')).s, 200); eq(await sum(M1), Math.round((s0 + want) * 100) / 100, msg); return x; };
      if (v.odczyt != null) await acc({ praca_typ: 'odczyt', praca_ilosc: 2 }, 2 * v.odczyt, 'odczyt po stawce z konta');
      if (v.serwis != null) await acc({ praca_typ: 'serwis' }, v.serwis, 'serwis po stawce z konta');
      if (v.montaz) await acc({ praca_typ: 'montaz', praca_ilosc: 10 }, 10 * v.montaz.kwota, 'montaż po stawce z konta');
      await acc({ praca_typ: 'inne', praca_stawka: 40, praca_ilosc: 3 }, 120, 'praca dodatkowa z ręczną stawką'); const no = await acc({ praca_typ: 'inne' }, 0, 'praca dodatkowa bez stawki: na liście, bez kwoty');
      eq((await me(M1)).pozycje.find(x => x.id === no.id).brak, 'stawka'); await acc({}, 0, 'zwykłe zadanie nie wchodzi do zarobków');
      const mine0 = await call('tasks/' + no.id, null, A.c, 'DELETE'); eq(mine0.s, 200); eq((await pool.query('SELECT 1 FROM system_settings WHERE key LIKE $1', ['%' + no.id])).rows.length, 0, 'usunięcie zadania usuwa jego zapis');
      ok(!(await pool.query(`SELECT details::text t FROM audit_logs WHERE action LIKE 'zadanie.%' AND actor_id = $1`, [A.id])).rows.some(x => /stawka|1\.5/.test(x.t)), 'rejestr zadań bez kwot');
    }

    // ---------- protokoły wykonanych zleceń ----------
    {
      const P = require('../lib/protokol'), { execFileSync } = require('child_process');
      const pdfText = async (p, c) => { const q = await fetch(base + '/api/protokoly/' + p, { headers: { Cookie: c } }); if (q.status !== 200) return q.status; eq(q.headers.get('content-type'), 'application/pdf');
        return execFileSync('pdftotext', ['-layout', '-', '-'], { input: Buffer.from(await q.arrayBuffer()) }).toString().replace(/\u00a0/g, ' '); };
      const D2 = async (u, b, c) => call('protokoly/' + u + '/decyzja', b, c), yes = async u => { const q = await D2(u, { generuj: true }, A.c); eq(q.s, 200, JSON.stringify(q.j)); ok(q.j.stan === 'tak' && !q.j.juz && q.j.number, 'decyzja „tak” daje numer'); return q.j.number; };
      const who = c => Object.values({ A, A2, K, M1 }).find(q => q.c === c).id, asks = async (c, id, kind = 'protokol.decyzja') => (await pool.query('SELECT * FROM notifications WHERE user_id = $1 AND kind = $2 AND related_id = $3', [who(c), kind, id])).rows, docsOf = async id => (await pool.query(`SELECT count(*)::int n FROM documents WHERE related_id = $1`, [id])).rows[0].n;
      const mk1 = async b => { const q = await call('tasks', { title: T + ' Odczyt protokół', assignee_id: M1.id, ...b }, A.c); eq(q.s, 201, JSON.stringify(q.j).slice(0, 200)); tk.push(q.j.id); return q.j; };
      eq((await call('tasks', { title: 'x', praca_typ: 'odczyt', praca_przychod: 5 }, K.c)).s, 403, 'przychód wpisuje administrator');
      eq((await call('tasks', { title: 'x', praca_typ: 'odczyt', praca_klient: 'abc' }, A.c)).s, 400, 'nieznany zlecający');
      const t = await mk1({ praca_typ: 'odczyt', praca_ilosc: 100, praca_stawka: 2, praca_klient: cust, praca_miejsce: 'Lipowa 5, Toruń', praca_przychod: 777.5, description: 'Odczyt wodomierzy' });
      ok(t.praca.przychod === 777.5 && t.praca.klient === T + ' Zleceniodawca' && t.protokol === null, 'zadanie: zlecający, miejsce i przychód');
      const seen = JSON.stringify([(await call('tasks/' + t.id, null, M1.c)).j, (await call('tasks/' + t.id, null, K.c)).j]); ok(!/777/.test(seen) && /Lipowa 5/.test(seen), 'pracownik i kierownik nie widzą przychodu');
      eq((await call('protokoly/zadanie/' + t.id, null, A.c)).s, 409, 'przed zakończeniem nie ma protokołu');
      r = await call('tasks/' + t.id, { status: 'zakonczone', praca_ilosc: 80, wykonano: 'Odczytano 80 wodomierzy', wykonano_dnia: day(0), kto: [M1.w, M2.w] }, M1.c, 'PATCH'); eq(r.s, 200);
      const u = 'zadanie/' + t.id; ok(r.j.protokol.stan === 'czeka' && !r.j.protokol.number && r.j.protokol.decyduje === false, 'zakończenie: czeka na decyzję'); eq(await docsOf(t.id), 0, 'przed decyzją nie ma dokumentu');
      // Pytanie dostają obaj administratorzy, nikt poza nimi; wystarczy jedna decyzja.
      for (const c of [A.c, A2.c]) { const n = await asks(c, t.id); ok(n.length === 1 && !n[0].read_at && /Wygenerować protokół/.test(n[0].title) && n[0].link.endsWith('p=zadanie.' + t.id) && !/777|2,00|zł/.test(n[0].title + n[0].body), 'pytanie o protokół, bez kwot ' + JSON.stringify(n)); eq((await asks(c, t.id, 'zadanie.status')).length, 0, 'bez drugiego powiadomienia o tym samym'); }
      for (const c of [K.c, M1.c]) { eq((await asks(c, t.id)).length, 0, 'inni nie dostają pytania'); eq((await D2(u, { generuj: true }, c)).s, 403, 'decyduje tylko administrator'); }
      for (const c of [A.c, M1.c, K.c]) eq(await pdfText(u + '/pdf', c), 409, 'przed decyzją nie ma PDF'); eq((await D2(u, {}, A.c)).s, 400);
      ok((await call('protokoly?stan=czeka', null, A2.c)).j.some(q => q.id === t.id && !q.number), 'lista „do decyzji”'); r = await call('protokoly/' + u, null, A.c); ok(r.s === 200 && r.j.stan === 'czeka' && r.j.kwoty.przychod === 777.5, 'administrator widzi dane przed decyzją');
      eq((await call('zarobki/moje', null, M1.c)).j.pozycje.find(q => q.id === t.id).protokol, null, 'zarobki liczą się od razu, link do protokołu po decyzji');
      const [d1, d2] = await Promise.all([D2(u, { generuj: true }, A.c), D2(u, { generuj: false }, A2.c)]), first = [d1.j, d2.j].find(q => !q.juz), late = [d1.j, d2.j].find(q => q.juz);
      ok(first && late && first.stan === late.stan && first.kto === late.kto, 'dwie naraz: liczy się pierwsza, druga osoba dostaje jej wynik');
      if (first.stan === 'nie') { eq(await docsOf(t.id), 0, '„nie”: bez dokumentu'); eq((await D2(u, { generuj: true }, A.c)).j.stan, 'nie', 'zwykła odpowiedź nie zmienia decyzji'); eq((await D2(u, { generuj: true, zmien: true }, A.c)).j.stan, 'tak', '„Wygeneruj jednak”'); }
      const nr = (await call('protokoly/' + u, null, A.c)).j.number; ok(/^PW\/\d{4}\/\d+$/.test(nr), 'numer PW po decyzji');
      for (const c of [A.c, A2.c]) { eq((await asks(c, t.id)).length, 0); const n = await asks(c, t.id, 'protokol.status'); ok(n.length === 1 && n[0].read_at && /Zdecydował/.test(n[0].body), 'u obu powiadomienie zmieniło treść i jest przeczytane'); }
      eq((await call('protokoly?stan=czeka', null, A2.c)).j.some(q => q.id === t.id), false, 'zniknęło z „do decyzji” u drugiej osoby');
      let x = await pdfText(u + '/pdf', A.c);
      for (const s of [nr, T + ' Zleceniodawca', 'Lipowa 5', 'Odczytano 80 wodomierzy', 'tza.m1', 'tza.m2', '2,00 zł', '80,00 zł', '160,00 zł', '777,50 zł', '617,50 zł']) ok(x.includes(s), 'pełny protokół zawiera: ' + s + '\n' + x);
      for (const [c, p, who] of [[A.c, '/pdf?wersja=klient', 'wersja dla klienta'], [K.c, '/pdf', 'kierownik']]) { x = await pdfText(u + p, c); ok(x.includes('Odczytano 80') && !/zł|777|Wynagrodzenie|WYNAGRODZENIE|WYNIK/.test(x), who + ': bez kwot'); }
      x = await pdfText(u + '/pdf', M1.c); ok(x.includes('80,00 zł') && !/777|617|160,00/.test(x), 'pracownik: własne wynagrodzenie, bez przychodu i cudzych kwot'); eq((x.match(/80,00 zł/g) || []).length, 1);
      eq(await pdfText(u + '/pdf', M2.c) !== 404, true, 'drugi wykonawca ma dostęp'); eq(await pdfText(u + '/pdf', S1.c), 404, 'obca osoba nie'); eq((await call('protokoly', null, M1.c)).s, 403, 'rejestr tylko dla biura');
      const doc = (await pool.query(`SELECT d.id, v.content FROM documents d JOIN document_versions v ON v.document_id = d.id WHERE d.related_type = 'task' AND d.related_id = $1`, [t.id])).rows; ok(doc.length === 1 && !/777|stawka|kwot/.test(doc[0].content), 'zapisany dokument bez kwot, jedna wersja mimo wielu otwarć');
      r = await call('protokoly?q=' + encodeURIComponent('Lipowa 5'), null, A.c); const it = r.j.find(q => q.id === t.id); ok(it && it.number === nr && it.przychod === 777.5 && it.typ === 'odczyt', 'rejestr z numerem i przychodem');
      ok(!('przychod' in (await call('protokoly', null, K.c)).j[0]), 'kierownik: rejestr bez kwot'); ok((await call('protokoly?typ=serwis', null, A.c)).j.every(q => q.typ === 'serwis'), 'filtr rodzaju'); eq((await call('protokoly?q=%25%25', null, A.c)).j.length, 0, 'znak % jest zwykłym znakiem');
      eq((await call(`protokoly/${u}/przychod`, { kwota: 1 }, K.c, 'PUT')).s, 403); eq((await call(`protokoly/${u}/przychod`, { kwota: -1 }, A.c, 'PUT')).s, 400); r = await call(`protokoly/${u}/przychod`, { kwota: 1000 }, A.c, 'PUT'); eq(r.j.wynik, 840, 'zmiana przychodu przelicza wynik');
      ok(!(await pool.query(`SELECT details::text t FROM audit_logs WHERE action = 'protokol.przychod' AND actor_id = $1`, [A.id])).rows.some(q => /1000/.test(q.t)), 'rejestr zdarzeń bez kwoty');
      // Ponowne otwarcie zdejmuje protokół z rejestru; ponowne zakończenie zachowuje numer.
      eq((await call('tasks/' + t.id, { status: 'w_toku' }, A.c, 'PATCH')).s, 200); ok(!(await call('protokoly', null, A.c)).j.some(q => q.id === t.id), 'ponownie otwarte znika z rejestru');
      r = await call('tasks/' + t.id, { status: 'zakonczone', wykonano: 'Poprawka' }, M1.c, 'PATCH'); ok(r.j.protokol.stan === 'czeka', 'ponowne zakończenie pyta jeszcze raz'); eq((await asks(A2.c, t.id)).length, 1); eq(await pdfText(u + '/pdf', M1.c), 409, 'stary protokół nie jest wydawany');
      r = await call('tasks/' + t.id, { status: 'w_toku' }, A.c, 'PATCH'); eq((await asks(A2.c, t.id)).length, 0, 'cofnięte zakończenie: pytanie znika'); eq((await D2(u, { generuj: true }, A.c)).s, 409, 'niezakończonego nie da się zatwierdzić');
      r = await call('tasks/' + t.id, { status: 'zakonczone', wykonano: 'Poprawka' }, M1.c, 'PATCH'); eq(await yes(u), nr, 'ten sam numer po ponownym zakończeniu');
      r = await call('tasks/' + t.id, { description: 'Dopisek administratora' }, A.c, 'PATCH'); ok(r.j.protokol.stan === 'tak' && r.j.protokol.number === nr && !(await asks(A2.c, t.id)).length, 'edycja zakończonego zadania nie pyta ponownie');
      ok(!(await pool.query(`SELECT details::text t FROM audit_logs WHERE action = 'protokol.decyzja' AND actor_id = ANY($1)`, [[A.id, A2.id]])).rows.some(q => /777|zł/.test(q.t)), 'decyzja w rejestrze bez kwot');
      eq((await call('tasks/' + t.id, null, A.c, 'DELETE')).s, 200); eq((await pool.query('SELECT 1 FROM documents WHERE related_id = $1 UNION ALL SELECT 1 FROM system_settings WHERE key LIKE $2', [t.id, '%' + t.id])).rows.length, 0, 'usunięte zadanie: bez protokołu i kwot');
      // Zwykłe zadanie nie ma protokołu.
      const z0 = await mk1({}); r = await call('tasks/' + z0.id, { status: 'zakonczone' }, M1.c, 'PATCH'); ok(r.s === 200 && r.j.protokol === null, 'zwykłe zadanie bez protokołu');

      // Montaż: „Zakończ zlecenie” przed ostatnim budynkiem wymaga powodu; numer PO zostaje po odbiorze.
      const Y = await inst2('Protokolna 1\nProtokolna 2\nProtokolna 3', [M1.w, M2.w]);
      eq((await call(`moje/montaze/${Y.id}/zakoncz`, { powod: 'brak dostępu' }, M1.c)).s, 409, 'bez żadnego budynku nie można zakończyć');
      r = await call(`moje/montaze/${Y.id}/budynki`, { building: 'Protokolna 1', work_date: day(0), devices_count: 40, kto: [M1.w] }, M1.c); ok(r.s === 201 && r.j.protokol === null, 'budynek w trakcie: jeszcze bez protokołu');
      eq((await call(`moje/montaze/${Y.id}/zakoncz`, {}, M1.c)).s, 400, 'powód wymagany'); eq((await call(`moje/montaze/${Y.id}/zakoncz`, { powod: 'brak dostępu' }, S1.c)).s >= 403, true, 'obca osoba nie kończy');
      r = await call(`moje/montaze/${Y.id}/zakoncz`, { powod: 'brak zgody na wejście' }, M1.c); ok(r.s === 200 && r.j.status === 'wykonany' && r.j.protokol.stan === 'czeka', 'montaż zakończony, czeka na decyzję'); ok((await asks(A.c, Y.id)).length === 1 && (await asks(A2.c, Y.id)).length === 1 && !(await asks(A2.c, Y.id, 'montaz.wykonany')).length, 'montaż: jedno pytanie do każdego administratora'); eq((await call('moje/montaze/' + Y.id, null, M1.c)).j.protokol_stan, 'czeka'); const po = await yes('montaz/' + Y.id); ok(/^PO\//.test(po)); eq((await call('moje/montaze/' + Y.id, null, M1.c)).j.protokol_stan, 'tak', 'pracownik widzi gotowy protokół');
      eq((await call(`moje/montaze/${Y.id}/zakoncz`, { powod: 'drugi raz' }, M1.c)).s, 409);
      x = await pdfText(`montaz/${Y.id}/pdf`, A.c); ok(/Protokolna 1/.test(x) && /brak zgody na wejście/.test(x) && /do odbioru/.test(x) && /nie wpisano/.test(x), 'montaż: budynki, powód, przychód do wpisania');
      await call('finanse', null, A.c); await pool.query(`INSERT INTO finance (department_id, kind, category, description, amount, currency, rate_pln, amount_pln, entry_date, installation_id, created_by) VALUES ('podzielniki-i-montaze', 'przychod', 'usluga', $1, 5000, 'PLN', 1, 5000, $2, $3, $4)`, [T, day(0), Y.id, A.id]);
      r = await call('protokoly/montaz/' + Y.id, null, A.c); ok(r.j.kwoty.przychod === 5000 && r.j.kwoty.zrodlo === 'finanse' && r.j.kwoty.praca.length === 1, 'przychód z Finansów, praca tylko tej osoby, która montowała'); eq((await call(`protokoly/montaz/${Y.id}/przychod`, { kwota: 1 }, A.c, 'PUT')).s, 409);
      r = await call(`d1/montaze/${Y.id}/protokol`, { accepted_by: 'Anna Odbiorowa' }, A.c); ok(r.s === 201 && r.j.number === po && r.j.version >= 2, 'odbiór: ten sam numer, nowa wersja'); x = await pdfText(`montaz/${Y.id}/pdf?wersja=klient`, A.c); ok(/Anna Odbiorowa/.test(x) && !/5 000|WYNIK/.test(x));
      ok((await call('zarobki/moje', null, M1.c)).j.pozycje.some(q => q.protokol === 'montaz/' + Y.id), 'Moje zarobki: link do protokołu');
      // Odbiór przez biuro przed decyzją: montaż odebrany, protokół czeka na administratora.
      { const V = await inst2('Odbiorowa 1', [M1.w]); r = await call(`moje/montaze/${V.id}/budynki`, { building: 'Odbiorowa 1', work_date: day(0), devices_count: 5 }, M1.c); eq(r.j.protokol.stan, 'czeka'); eq((await D2('montaz/' + V.id, { generuj: false }, A2.c)).j.stan, 'nie');
        r = await call(`d1/montaze/${V.id}/protokol`, { accepted_by: 'Jan Zarządca', notes: 'Bez uwag klienta' }, K.c); ok(r.s === 201 && r.j.stan === 'czeka' && !r.j.number, 'odbiór przez kierownika nie generuje protokołu'); eq((await asks(A.c, V.id)).length, 1, 'po „nie” odbiór pyta ponownie'); await yes('montaz/' + V.id);
        x = await pdfText(`montaz/${V.id}/pdf`, K.c); ok(/Jan Zarządca/.test(x) && /Bez uwag klienta/.test(x) && !/zł/.test(x), 'protokół odbioru: odbierający i uwagi'); await pool.query('UPDATE installations SET protocol_document_id = NULL WHERE id = $1', [V.id]); }
      // Status ustawiony w biurze też pyta; cofnięcie zdejmuje pytanie.
      { const W = await inst2('Biurowa 1', [M1.w]); await call('d1/montaze/' + W.id, { status: 'wykonany' }, K.c, 'PATCH'); eq((await asks(A.c, W.id)).length, 1, 'zakończenie w biurze: pytanie'); await call('d1/montaze/' + W.id, { status: 'w_toku' }, K.c, 'PATCH'); eq((await asks(A.c, W.id)).length, 0, 'cofnięte w biurze: pytanie znika'); }
      // Skrót: dziś i bieżący miesiąc.
      { const q = (await call('zarobki/moje/skrot', null, M1.c)).j, m = (await call('zarobki/moje', null, M1.c)).j, sum = m.pozycje.filter(v => !v.czeka && v.data === day(0)).reduce((s, v) => s + (v.kwota || 0), 0); ok(q.miesiac.kwota === m.razem && Math.abs(q.dzis.kwota - sum) < 0.01 && q.dzis.prace > 0, 'dziś i w tym miesiącu: ' + JSON.stringify(q)); eq((await call('zarobki/moje/skrot', null, K.c)).s, 403); }
      await pool.query('DELETE FROM finance WHERE installation_id = $1', [Y.id]); await pool.query('UPDATE installations SET protocol_document_id = NULL WHERE id = $1', [Y.id]);

      // Serwis i odczyt z wcześniejszych kroków też są w rejestrze.
      const reg = (await call('protokoly', null, A.c)).j; for (const [k, re] of [['serwis', /^PS|^PW/], ['odczyt', /^PW/]]) { const q = reg.find(v => v.kind === k && [...ids.orders].concat(k === 'odczyt' ? [v.id] : []).includes(v.id)); ok(q && q.stan === 'czeka' && !q.number, 'rejestr: ' + k + ' ' + JSON.stringify(q)); q.number = await yes(k + '/' + q.id); ok(re.test(q.number), 'numer ' + k); ok((await pdfText(`${k}/${q.id}/pdf`, A.c)).includes(q.number)); }
      eq((await call('protokoly/polisa/' + t.id, null, A.c)).s, 404); eq((await call('protokoly/montaz/' + t.id, null, A.c)).s, 404); ok(P.numberOf('Protokół odbioru PO/2026/012') === 'PO/2026/012');
    }

    console.log(`Zarobki: ${passed} sprawdzeń OK`);
  } catch (e) { console.error('BŁĄD:', e.message, e.stack.split('\n').find(l => l.includes('zarobki.js'))); process.exitCode = 1; }
  finally {
    try {
      const all = [...users, ...inst];
      await pool.query('DELETE FROM tasks WHERE id = ANY($1)', [tk]); await pool.query('DELETE FROM system_settings WHERE key = ANY($1)', [tk.flatMap(i => ['zadanie.praca:' + i, 'zarobki.kto:' + i])]);
      await pool.query(`DELETE FROM system_settings WHERE key LIKE 'protokol.%' AND split_part(key, ':', 2) = ANY($1)`, [[...tk, ...ids.installs, ...ids.orders, ...(await pool.query('SELECT id FROM readings WHERE created_by = ANY($1)', [users])).rows.map(q => q.id)]]);
      await pool.query(`DELETE FROM system_settings WHERE key = 'zarobki' OR key = ANY($1) OR (key LIKE 'zarobki.praca:%' AND value->>'osoba' = ANY($2))`, [all.map(i => 'stawki:' + i), all]);
      if (cfg) await pool.query(`INSERT INTO system_settings (key, value) VALUES ('zarobki', $1)`, [JSON.stringify(cfg.value)]);
      await pool.query(`DELETE FROM system_settings WHERE key LIKE 'zarobki.kto:%' AND value->'osoby' ?| $1`, [all]); await pool.query('DELETE FROM documents WHERE id = ANY($1)', [ids.docs || []]);
      await pool.query('DELETE FROM readings WHERE schedule_id = ANY($1)', [ids.schedules]); await pool.query('DELETE FROM reading_schedules WHERE id = ANY($1)', [ids.schedules]);
      await pool.query('DELETE FROM service_orders WHERE id = ANY($1)', [ids.orders]); await pool.query('DELETE FROM installations WHERE id = ANY($1)', [ids.installs]);
      await pool.query('DELETE FROM buildings WHERE id = ANY($1)', [ids.buildings]); await pool.query('DELETE FROM customers WHERE id = ANY($1)', [ids.customers]);
      await pool.query('DELETE FROM installers WHERE id = ANY($1)', [inst]); await pool.query('DELETE FROM documents WHERE created_by = ANY($1)', [users]); await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
    } catch (e) { console.error('sprzątanie:', e.message); process.exitCode = 1; }
    await restore(); srv.kill(); await pool.end();
  }
})();
