// Testy regresyjne poprawek po audycie produkcyjnym (24.11.2026).
// N1 serwer przeżywa zerwanie połączeń z bazą; N2 finanse: uprawnienia, podwójny przychód, zaokrąglenia;
// N3 klienci: NIP, duplikaty, archiwum, usuwanie bez historii, anonimizacja RODO;
// N4 pracownicy, budynki, polisy, dokumenty magazynowe, zamówienia zakupu; N5 błędy 400/413, HSTS, dokumenty polis,
// konflikty równoczesnej edycji; N6 stronicowanie list. Dane robocze [T-AUD] są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), assert = require('assert/strict'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.equal(a, b, m); passed++; };

// Poprawne NIP-y (suma kontrolna) – wyłącznie do testów.
const NIP = ['7110079199', '7110158384', '7110316765', '7110395954'];

(async () => {
  const PORT = require('./_setup').testPort(7600, 300);
  const base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', PGAPPNAME: 'mxt-test-audyt-' + PORT }, stdio: ['ignore', 'ignore', 'inherit'] });
  const raw = (p, opt = {}) => fetch(base + '/api/' + p, opt);
  const call = async (p, body, cookie, method) => {
    const r = await raw(p, { method: method || (body ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get('content-type') || '';
    return { s: r.status, h: r.headers, j: ct.includes('json') ? await r.json().catch(() => ({})) : {} };
  };
  const restoreFlags = await require('./_setup').relaxPasswordFlags(pool);
  const users = [], PASS = 'Audyt-Test-2026x', T = { customers: [], finance: [], buildings: [], policies: [], items: [], docs: [], pos: [], suppliers: [], installations: [], crews: [] };
  const { warsawDay } = require('./_setup'), today = warsawDay();
  try {
    for (let i = 0; i < 60; i++) { try { await raw('health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mk = async (login, role) => {
      const id = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $4, false) RETURNING id`, [login, hash, role, '[T-AUD] ' + login])).rows[0].id;
      users.push(id);
      const r = await raw('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password: PASS }) });
      return { id, c: (r.headers.get('set-cookie') || '').split(';')[0] };
    };
    const AD = await mk('taud.admin', 'administrator'), KR = await mk('taud.kierownik', 'kierownik'), UZ = await mk('taud.biuro', 'uzytkownik'),
      KS = await mk('taud.ksiegowa', 'ksiegowosc'), MG = await mk('taud.magazyn', 'magazynier'), RZ = await mk('taud.rozlicza', 'rozliczajacy');
    await require('./_setup').grant(pool, UZ.id, 'ubezpieczenia.finanse');

    // ---------- N1: zerwanie połączeń z bazą nie zatrzymuje serwera ----------
    ok(pool.listenerCount('error') > 0, 'pula połączeń ma obsługę zdarzenia „error”');
    await call('klienci?q=x', null, UZ.c);   // serwer ma otwarte połączenia w puli
    // tylko połączenia serwera tego testu (application_name) – inne procesy na tej bazie nie są ruszane
    const killed = (await pool.query(`SELECT count(pg_terminate_backend(pid))::int n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1`, ['mxt-test-audyt-' + PORT])).rows[0].n;
    ok(killed > 0, 'zerwano połączenia serwera testowego (' + killed + ')');
    await new Promise(r => setTimeout(r, 400));
    let r = await call('klienci?q=x', null, UZ.c);
    eq(r.s, 200, 'po zerwaniu połączeń serwer działa i odpowiada z bazy');

    // ---------- N2: finanse – uprawnienia, podwójny przychód, zaokrąglenia ----------
    for (const p of ['finanse', 'finanse/podsumowanie', 'bi', 'd1/rentownosc', 'eksport/d1/finanse', 'eksport/d1/rentownosc']) eq((await call(p, null, UZ.c)).s, 403, 'biuro bez finance.view: ' + p);
    eq((await call('finanse', { department_id: 'podzielniki-i-montaze', kind: 'koszt', amount: 1 }, UZ.c)).s, 403, 'biuro nie dodaje wpisów finansowych');
    eq((await call('finanse', null, KS.c)).s, 200, 'księgowość widzi finanse');
    const inv = 'FV/T-AUD/' + Date.now();
    const fin = { department_id: 'podzielniki-i-montaze', kind: 'przychod', amount: 33.335, currency: 'PLN', description: '[T-AUD] przychód', invoice_no: inv };
    r = await call('finanse', fin, KS.c); eq(r.s, 201, 'przychód zapisany'); T.finance.push(r.j.id);
    eq(Number(r.j.amount), 33.34, 'kwota zaokrąglona do grosza'); eq(Number(r.j.amount_pln), 33.34, 'kwota PLN spójna z kwotą');
    r = await call('finanse', { ...fin, invoice_no: ' ' + inv.toLowerCase() + ' ' }, KS.c);
    ok(r.s === 409 && r.j.duplikat, 'ta sama faktura drugi raz – ostrzeżenie o duplikacie (409)');
    r = await call('finanse', { ...fin, potwierdz_duplikat: true }, KS.c); eq(r.s, 201, 'świadome potwierdzenie zapisuje drugi wpis'); T.finance.push(r.j.id);
    r = await call('finanse', { ...fin, kind: 'koszt', invoice_no: inv }, KS.c); eq(r.s, 201, 'koszt z tym numerem faktury nie jest blokowany'); T.finance.push(r.j.id);

    // ---------- N3: klienci ----------
    eq((await call('klienci', { kind: 'firma', name: '[T-AUD] Zły NIP', tax_id: '1234567890' }, UZ.c)).s, 400, 'NIP z błędną sumą kontrolną odrzucony');
    r = await call('klienci', { kind: 'firma', name: '[T-AUD] Firma NIP', tax_id: 'PL ' + NIP[0].replace(/(\d{3})(\d{3})(\d{2})(\d{2})/, '$1-$2-$3-$4') }, UZ.c);
    eq(r.s, 201, 'poprawny NIP z prefiksem i myślnikami przyjęty'); const C1 = r.j; T.customers.push(C1.id);
    eq((await call('klienci', { kind: 'klient_zagraniczny', country: 'DE', name: '[T-AUD] GmbH', tax_id: 'DE123456789' }, UZ.c)).s, 201, 'zagraniczny VAT ID bez kontroli sumy');
    T.customers.push((await pool.query(`SELECT id FROM customers WHERE name = '[T-AUD] GmbH'`)).rows[0].id);
    r = await call('klienci', { kind: 'firma', name: '[T-AUD] Inna nazwa', tax_id: NIP[0] }, UZ.c);
    ok(r.s === 409 && r.j.duplikat && r.j.istniejacy.id === C1.id, 'ten sam NIP – ostrzeżenie o istniejącym kliencie');
    const P = { kind: 'osoba_prywatna', name: '[T-AUD] Jan Odświeżony', phone: '601 222 333' };
    r = await call('klienci', P, UZ.c); eq(r.s, 201, 'klient prywatny'); const C2 = r.j; T.customers.push(C2.id);
    r = await call('klienci', { ...P, phone: '+48 601-222-333' }, UZ.c); ok(r.s === 409 && r.j.duplikat, 'ponowny zapis po odświeżeniu strony – ostrzeżenie zamiast duplikatu');
    r = await call('klienci', { ...P, potwierdz_duplikat: true }, UZ.c); eq(r.s, 201, 'potwierdzony duplikat (np. imiennik) zapisany'); const C3 = r.j; T.customers.push(C3.id);
    eq((await call('klienci/' + C1.id, { name: '[T-AUD] Firma NIP – zmiana' }, UZ.c, 'PATCH')).s, 200, 'edycja klienta przez biuro');

    // usuwanie: klient bez historii (kierownik), klient z historią – 409, biuro – 403
    eq((await call('klienci/' + C3.id, null, UZ.c, 'DELETE')).s, 403, 'biuro nie usuwa klientów');
    eq((await call('klienci/' + C3.id + '/powiazania', null, UZ.c)).j.length, 0, 'klient bez historii – brak powiązań');
    eq((await call('klienci/' + C3.id, null, KR.c, 'DELETE')).s, 200, 'kierownik usuwa klienta bez historii');
    eq((await pool.query('SELECT count(*)::int n FROM customers WHERE id = $1', [C3.id])).rows[0].n, 0, 'klient usunięty z bazy');
    r = await call('d1/budynki', { name: '[T-AUD] Blok klienta', address: 'ul. Audytowa 1', city: 'Testowo', customer_id: C1.id }, AD.c); eq(r.s, 201, 'budynek klienta'); T.buildings.push(r.j.id);
    const B1 = r.j;
    r = await call('klienci/' + C1.id, null, KR.c, 'DELETE'); ok(r.s === 409 && /budynki: 1/.test(r.j.error), 'klient z historią nie jest kasowany (409, lista powiązań)');

    // archiwum: znika z listy i wyszukiwarki, wraca po przywróceniu
    eq((await call('klienci/' + C2.id + '/archiwizuj', { powod: 'nieaktywny' }, UZ.c)).s, 200, 'archiwizacja przez biuro');
    ok(!(await call('klienci?q=' + encodeURIComponent('Jan Odświeżony'), null, UZ.c)).j.some(c => c.id === C2.id), 'zarchiwizowany klient nie jest na liście');
    ok((await call('klienci?archiwum=1&q=' + encodeURIComponent('Jan Odświeżony'), null, UZ.c)).j.some(c => c.id === C2.id), 'zarchiwizowany klient jest w archiwum');
    const g = (await call('szukaj?q=' + encodeURIComponent('Jan Odświeżony'), null, UZ.c)).j.groups || [];
    ok(!g.some(x => (x.items || []).some(i => String(i.url || i.href || '').includes(C2.id) || i.id === C2.id)), 'zarchiwizowany klient nie jest w wyszukiwarce');
    eq((await call('klienci/' + C2.id + '/archiwizuj', {}, UZ.c)).s, 409, 'ponowna archiwizacja – 409 (już w archiwum)');
    eq((await call('klienci/' + C2.id + '/przywroc', {}, UZ.c)).s, 200, 'przywrócenie z archiwum');
    ok((await call('klienci?q=' + encodeURIComponent('Jan Odświeżony'), null, UZ.c)).j.some(c => c.id === C2.id), 'przywrócony klient wraca na listę');

    // anonimizacja RODO: dane osobowe usunięte, dokumenty zostają
    await pool.query(`INSERT INTO communications (customer_id, channel, subject, body, created_by) VALUES ($1, 'notatka', '[T-AUD]', 'rozmowa z klientem', $2)`, [C1.id, AD.id]);
    eq((await call('klienci/' + C1.id + '/anonimizuj', { powod: 'x' }, UZ.c)).s, 403, 'biuro nie anonimizuje');
    eq((await call('klienci/' + C1.id + '/anonimizuj', {}, KR.c)).s, 400, 'anonimizacja wymaga podstawy');
    eq((await call('klienci/' + C1.id + '/anonimizuj', { powod: 'żądanie klienta' }, KR.c)).s, 200, 'anonimizacja przez kierownika');
    const an = (await pool.query('SELECT * FROM customers WHERE id = $1', [C1.id])).rows[0];
    ok(/^Klient zanonimizowany /.test(an.name) && an.tax_id === '' && an.phone === '' && an.email === '' && an.address === '' && an.anonymized_at && an.archived_at, 'dane osobowe usunięte, klient w archiwum');
    eq((await pool.query('SELECT count(*)::int n FROM communications WHERE customer_id = $1', [C1.id])).rows[0].n, 0, 'historia kontaktów usunięta');
    eq((await pool.query('SELECT count(*)::int n FROM buildings WHERE id = $1 AND customer_id = $2', [B1.id, C1.id])).rows[0].n, 1, 'budynek i powiązania zostają');
    eq((await call('klienci/' + C1.id + '/przywroc', {}, KR.c)).s, 409, 'zanonimizowanego klienta nie można przywrócić');
    ok((await pool.query(`SELECT count(*)::int n FROM audit_logs WHERE action = 'klient.anonimizacja' AND resource_id = $1`, [String(C1.id)])).rows[0].n === 1, 'anonimizacja w dzienniku zdarzeń');

    // ---------- N4a: pracownicy – konto bez historii można usunąć, z historią tylko wyłączyć ----------
    r = await call('konta', { login: 'taud.pomylka', full_name: '[T-AUD] Pomyłka', role: 'monter' }, AD.c); eq(r.s, 201, 'konto założone'); const ACC = r.j.id; users.push(ACC);
    eq((await call('konta/' + ACC, null, KR.c, 'DELETE')).s, 403, 'kierownik nie usuwa kont');
    eq((await call('konta/' + ACC + '/historia', null, AD.c)).j.length, 0, 'nowe konto bez historii');
    eq((await call('konta/' + ACC, null, AD.c, 'DELETE')).s, 200, 'administrator usuwa konto bez historii');
    eq((await pool.query('SELECT count(*)::int n FROM users WHERE id = $1', [ACC])).rows[0].n, 0, 'konto usunięte z bazy');
    eq((await call('konta/' + AD.id, null, AD.c, 'DELETE')).s, 400, 'nie można usunąć własnego konta');
    r = await call('konta/' + UZ.id, null, AD.c, 'DELETE'); ok(r.s === 409 && /klienci/.test(r.j.error), 'konto z historią (założeni klienci) – 409 z listą, zamiast usunięcia');
    r = await call('konta/' + KS.id, { is_active: false }, AD.c, 'PATCH'); eq(r.s, 200, 'wyłączenie konta'); ok(r.j.is_active === false, 'konto wyłączone');
    eq((await call('finanse', null, KS.c)).s, 401, 'wyłączone konto zostało wylogowane');
    ok((await call('pracownicy', null, AD.c)).j.rows.some(x => x.id === KS.id && !x.is_active), 'kartoteka pokazuje wyłączone konto (filtr w interfejsie)');

    // ---------- N4b: budynki – duplikat adresu, archiwum, usuwanie bez historii, finanse tylko z uprawnieniem ----------
    const BD = { name: '[T-AUD] Blok A', address: 'ul. Kontrolna 7', city: 'Testowo' };
    r = await call('d1/budynki', BD, UZ.c); eq(r.s, 201, 'budynek'); const B2 = r.j; T.buildings.push(B2.id);
    r = await call('d1/budynki', { ...BD, name: '[T-AUD] Blok A2', address: 'UL. KONTROLNA 7.' }, UZ.c); ok(r.s === 409 && r.j.duplikat && r.j.istniejacy.id === B2.id, 'ten sam adres – ostrzeżenie o duplikacie');
    r = await call('d1/budynki', { ...BD, name: '[T-AUD] Blok A – klatka B', potwierdz_duplikat: true }, UZ.c); eq(r.s, 201, 'potwierdzony drugi budynek pod tym adresem'); const B3 = r.j; T.buildings.push(B3.id);
    ok(!('przychod' in ((await call('d1/budynki?q=' + encodeURIComponent('[T-AUD] Blok A'), null, UZ.c)).j[0] || {})), 'biuro bez finance.view – lista budynków bez przychodów i kosztów');
    ok((await call('klienci/' + C1.id, null, UZ.c)).j.finance === null && typeof (await call('klienci/' + C1.id, null, AD.c)).j.finance.koszt === 'number', 'karta klienta: przychód i koszt tylko dla ról finansowych');
    r = await call('d1/budynki/' + B1.id, null, UZ.c); ok(!('przychod' in r.j) && r.j.finance.length === 0, 'karta budynku bez finansów dla biura');
    ok(!('przychod' in (await call('d1/budynki/' + B1.id, null, KR.c)).j), 'kierownik bez finansów budynku (uproszczone role)');
    ok('przychod' in (await call('d1/budynki/' + B1.id, null, AD.c)).j, 'administrator / właściciel widzi finanse budynku');
    eq((await call('d1/budynki/' + B3.id, null, UZ.c, 'DELETE')).s, 200, 'budynek bez historii usunięty');
    await pool.query(`INSERT INTO units (building_id, number, created_by) VALUES ($1, '1', $2)`, [B2.id, AD.id]);
    r = await call('d1/budynki/' + B2.id, null, UZ.c, 'DELETE'); ok(r.s === 409 && /lokale: 1/.test(r.j.error), 'budynek z lokalami – 409');
    eq((await call('d1/budynki/' + B2.id + '/archiwizuj', {}, UZ.c)).s, 200, 'archiwizacja budynku');
    ok(!(await call('d1/budynki?q=Kontrolna', null, UZ.c)).j.some(b => b.id === B2.id), 'zarchiwizowany budynek nie jest na liście');
    ok((await call('d1/budynki?archiwum=1&q=Kontrolna', null, UZ.c)).j.some(b => b.id === B2.id), 'zarchiwizowany budynek w archiwum');
    ok(!((await call('szukaj?q=Kontrolna', null, UZ.c)).j.groups || []).some(g => g.key === 'budynki' && g.items.some(i => i.id === B2.id)), 'zarchiwizowany budynek nie jest w wyszukiwarce');
    eq((await call('d1/budynki/' + B2.id + '/przywroc', {}, UZ.c)).s, 200, 'przywrócenie budynku');

    // ---------- N4c: polisy – anulowanie błędnego wpisu (poza sumami, wynikami i przypomnieniami) ----------
    const PCUST = (await call('klienci', { kind: 'osoba_prywatna', name: '[T-AUD] Ubezpieczony', phone: '600 700 800' }, UZ.c)).j; T.customers.push(PCUST.id);
    const inDays = n => warsawDay(n);
    const pol = (number, extra = {}) => call('polisy', { number, customer_id: PCUST.id, insurer: '[T-AUD] TU', insurance_type: 'Mieszkanie / dom', signed_at: today, start_date: today, end_date: inDays(20), total_amount: '1000.00', margin_pct: '10', ...extra }, UZ.c);
    const sum0 = (await call('polisy/podsumowanie?towarzystwo=' + encodeURIComponent('[T-AUD] TU'), null, UZ.c)).j;
    r = await pol('T-AUD/1'); eq(r.s, 201, 'polisa 1'); const P1 = r.j; T.policies.push(P1.id);
    r = await pol('T-AUD/2', { odnawia: P1.id, start_date: inDays(20), end_date: inDays(385) }); eq(r.s, 201, 'polisa 2 odnawia polisę 1'); const P2 = r.j; T.policies.push(P2.id);
    r = await pol('T-AUD/3'); const P3 = r.j; T.policies.push(P3.id);
    let sum = (await call('polisy/podsumowanie?towarzystwo=' + encodeURIComponent('[T-AUD] TU'), null, UZ.c)).j;
    eq(sum.liczba - (sum0.liczba || 0), 3, 'trzy polisy w podsumowaniu');
    eq((await call('polisy/' + P1.id + '/anuluj', { powod: 'pomyłka' }, UZ.c)).s, 409, 'polisy z odnowieniem nie anuluje się przed anulowaniem odnowienia');
    eq((await call('polisy/' + P3.id + '/anuluj', { powod: 'x' }, UZ.c)).s, 400, 'anulowanie wymaga powodu (min. 3 znaki)');
    eq((await call('polisy/' + P3.id + '/anuluj', { powod: 'wpisana dwa razy' }, UZ.c)).s, 200, 'polisa 3 anulowana');
    eq((await call('polisy/' + P2.id + '/anuluj', { powod: 'odnowienie nie doszło do skutku' }, UZ.c)).s, 200, 'odnowienie (polisa 2) anulowane');
    sum = (await call('polisy/podsumowanie?towarzystwo=' + encodeURIComponent('[T-AUD] TU'), null, UZ.c)).j;
    eq(sum.liczba - (sum0.liczba || 0), 1, 'anulowane polisy nie wchodzą do sum'); eq(Math.round((sum.zysk - (sum0.zysk || 0)) * 100) / 100, 100, 'zysk tylko z polisy 1 (10% z 1000 zł)');
    r = await call('polisy/' + P1.id, null, UZ.c); ok(!r.j.renewed_by && r.j.status === 'konczy_sie', 'polisa 1 znów czeka na odnowienie');
    ok((await call('polisy/do-odnowienia', null, UZ.c)).j.some(x => x.id === P1.id) && !(await call('polisy/do-odnowienia', null, UZ.c)).j.some(x => x.id === P3.id), 'lista do odnowienia: polisa 1 tak, anulowana 3 nie');
    ok(!(await call('polisy?q=T-AUD', null, UZ.c)).j.some(x => x.id === P3.id), 'anulowana polisa nie jest na domyślnej liście');
    ok((await call('polisy?status=anulowana&q=T-AUD', null, UZ.c)).j.some(x => x.id === P3.id && x.status === 'anulowana'), 'anulowana polisa w filtrze „Anulowana”');
    eq((await call('polisy/' + P3.id, { notes: 'x' }, UZ.c, 'PATCH')).s, 409, 'anulowanej polisy nie edytuje się');
    await require('../lib/erp/policies').tick(new Date());
    eq((await pool.query(`SELECT count(*)::int n FROM policy_reminders WHERE policy_id = ANY($1::uuid[])`, [[P2.id, P3.id]])).rows[0].n, 0, 'brak przypomnień o anulowanych polisach');
    ok((await pool.query(`SELECT count(*)::int n FROM policy_reminders WHERE policy_id = $1`, [P1.id])).rows[0].n === 1, 'przypomnienie o polisie 1 (koniec za 20 dni)');
    r = await call('finanse-erp/wyniki?od=' + today + '&do=' + today, null, AD.c);
    ok(r.s === 200, 'wyniki działów liczą się bez anulowanych polis');
    eq((await call('polisy/' + P2.id + '/przywroc', {}, UZ.c)).s, 200, 'cofnięcie anulowania polisy 2');
    r = await call('polisy/' + P1.id, null, UZ.c); eq(r.j.renewed_by, P2.id, 'po przywróceniu polisa 2 znów odnawia polisę 1');

    // ---------- N4d: dokumenty magazynowe – anulowanie z cofnięciem stanów; N4e: edycja szkicu zamówienia zakupu ----------
    const W = (await call('magazyn/magazyny', null, MG.c)).j.find(w => w.code === 'MAG');
    r = await call('magazyn/pozycje', { sku: 'T-AUD-1', name: '[T-AUD] Kabel', kind: 'material', department_id: 'podzielniki-i-montaze', purchase_price: 10 }, MG.c); eq(r.s, 201, 'pozycja magazynowa'); const IT = r.j; T.items.push(IT.id);
    const lvl = async () => (await pool.query('SELECT qty::float q FROM stock_levels WHERE item_id = $1 AND warehouse_id = $2', [IT.id, W.id])).rows[0].q;
    const avg = async () => (await pool.query('SELECT avg_cost::float a FROM stock_items WHERE id = $1', [IT.id])).rows[0].a;
    r = await call('magazyn/dokumenty', { kind: 'PZ', warehouse_id: W.id, lines: [{ item_id: IT.id, qty: 10, unit_cost: 10 }] }, MG.c); eq(r.s, 201, 'PZ 10 × 10 zł'); const PZ1 = r.j;
    r = await call('magazyn/dokumenty', { kind: 'PZ', warehouse_id: W.id, lines: [{ item_id: IT.id, qty: 10, unit_cost: 20 }] }, MG.c); const PZ2 = r.j;
    eq(await lvl(), 20, 'stan 20'); eq(await avg(), 15, 'średni koszt 15 zł');
    eq((await call('magazyn/dokumenty/' + PZ2.id + '/anuluj', { powod: 'zła cena' }, UZ.c)).s, 403, 'biuro nie anuluje PZ');
    r = await call('magazyn/dokumenty/' + PZ2.id + '/anuluj', { powod: 'pomyłka w cenie' }, MG.c); ok(r.s === 200 && r.j.status === 'anulowany', 'PZ anulowany');
    eq(await lvl(), 10, 'stan wrócił do 10'); eq(await avg(), 10, 'średni koszt bez anulowanej dostawy (10 zł)');
    eq((await call('magazyn/dokumenty/' + PZ2.id + '/anuluj', { powod: 'drugi raz' }, MG.c)).s, 409, 'drugie anulowanie – 409');
    r = await call('magazyn/dokumenty', { kind: 'WZ', warehouse_id: W.id, lines: [{ item_id: IT.id, qty: 8 }] }, MG.c); eq(r.s, 201, 'wydanie 8 szt.'); const WZ1 = r.j;
    r = await call('magazyn/dokumenty/' + PZ1.id + '/anuluj', { powod: 'pomyłka' }, MG.c); ok(r.s === 409 && /wydany/.test(r.j.error), 'PZ z towarem już wydanym nie anuluje się (stan nie spadnie poniżej zera)');
    eq(await lvl(), 2, 'stan bez zmian po odrzuconym anulowaniu');
    eq((await call('magazyn/dokumenty/' + WZ1.id + '/anuluj', { powod: 'wydanie wpisane omyłkowo' }, MG.c)).s, 200, 'WZ anulowany');
    eq(await lvl(), 10, 'towar wrócił na stan');
    eq((await pool.query(`SELECT count(*)::int n FROM cost_ledger WHERE description LIKE $1`, [WZ1.number + ' ·%'])).rows[0].n, 0, 'anulowane wydanie nie liczy się do kosztów');
    r = await call('magazyn/pozycje/' + IT.id, null, MG.c); ok(!r.j.moves || !r.j.moves.some(m => m.number === PZ2.number), 'historia ruchów bez anulowanego dokumentu');
    r = await call('magazyn/dostawcy', { name: '[T-AUD] Hurtownia', payment_days: 14 }, MG.c); const SUP = r.j; T.suppliers.push(SUP.id);
    r = await call('zakupy', { supplier_id: SUP.id, lines: [{ item_id: IT.id, qty: 5, unit_price: 10 }] }, MG.c); eq(r.s, 201, 'szkic zamówienia zakupu'); const PO = r.j; T.pos.push(PO.id);
    r = await call('zakupy/' + PO.id, { lines: [{ item_id: IT.id, qty: 7, unit_price: 11 }], note: 'poprawione', expected_date: inDays(7) }, MG.c, 'PUT');
    ok(r.s === 200 && r.j.lines[0].qty === 7 && Number(r.j.total_net) === 77 && r.j.note === 'poprawione', 'edycja szkicu: ilość, cena, uwagi, suma');
    await call('zakupy/' + PO.id + '/zamow', {}, MG.c);
    eq((await call('zakupy/' + PO.id, { lines: [{ item_id: IT.id, qty: 1, unit_price: 1 }] }, MG.c, 'PUT')).s, 409, 'wysłanego zamówienia nie edytuje się');

    // ---------- N4f: montaż – usuwanie z harmonogramu (bez historii), z historią tylko anulowanie ----------
    const mkInst = async extra => { const x = await call('d1/montaze', { building_id: B2.id, planned_date: inDays(5), devices_planned: 2, ...extra }, UZ.c); T.installations.push(x.j.id); return x; };
    r = await mkInst(); eq(r.s, 201, 'montaż w harmonogramie'); const M1 = r.j;
    eq((await call('d1/montaze/' + M1.id + '/powiazania', null, UZ.c)).j.length, 0, 'nowy montaż bez historii');
    eq((await call('d1/montaze/' + M1.id, null, MG.c, 'DELETE')).s, 403, 'magazynier nie usuwa montaży');
    eq((await call('d1/montaze/' + M1.id, null, UZ.c, 'DELETE')).s, 200, 'biuro usuwa montaż wpisany przez pomyłkę');
    eq((await pool.query('SELECT count(*)::int n FROM installations WHERE id = $1', [M1.id])).rows[0].n, 0, 'montaż usunięty z bazy');
    eq((await call('d1/montaze/' + M1.id, null, UZ.c)).s, 404, 'usunięty montaż – 404');
    r = await mkInst(); const M2 = r.j;
    r = await call('d1/urzadzenia', { serials: ['TAUD-DEV-' + Date.now().toString().slice(-6)], type: 'podzielnik', building_id: B2.id, installation_id: M2.id }, UZ.c); eq(r.s, 201, 'urządzenie zamontowane w ramach montażu');
    r = await call('d1/montaze/' + M2.id, null, UZ.c, 'DELETE'); ok(r.s === 409 && /urządzenia/.test(r.j.error) && /Anulowany/.test(r.j.error), 'montaż z zamontowanym urządzeniem – 409 z podpowiedzią „Anulowany”');
    r = await mkInst(); const M3 = r.j;
    eq((await call('d1/montaze/' + M3.id, { status: 'anulowany' }, UZ.c, 'PATCH')).s, 200, 'montaż anulowany');
    eq((await call('d1/montaze/' + M3.id, null, UZ.c, 'DELETE')).s, 200, 'anulowany montaż bez historii można usunąć');
    r = await mkInst(); const M4 = r.j;
    await call('d1/montaze/' + M4.id, { status: 'wykonany' }, UZ.c, 'PATCH');
    r = await call('d1/montaze/' + M4.id, null, UZ.c, 'DELETE'); ok(r.s === 409 && /Zakończony/.test(r.j.error), 'wykonany montaż nie jest usuwany (409)');
    ok((await pool.query(`SELECT count(*)::int n FROM audit_logs WHERE action = 'montaz.usuniecie' AND resource_id = ANY($1::text[])`, [[M1.id, M3.id]])).rows[0].n === 2, 'usunięcia montaży w dzienniku zdarzeń');

    // ---------- N4g: usuwanie wpisów bez historii we wszystkich modułach (lib/usun.js); z historią – 409 z podpowiedzią ----------
    const del = (u, who = AD.c) => call(u, null, who, 'DELETE'), sfx = Date.now().toString().slice(-6);
    const pair = async (label, u, hist, who = AD.c) => {
      const p = await call(u + '/powiazania', null, who); ok(p.s === 200 && Array.isArray(p.j), label + ': lista powiązań');
      if (hist) { r = await del(u, who); ok(r.s === 409 && /historię/.test(r.j.error), label + ': z historią – 409 (' + (r.j.error || r.s).toString().slice(0, 60) + ')'); }
      else { r = await del(u, who); eq(r.s, 200, label + ': bez historii – usunięty'); }
    };
    // ekipy, instalatorzy, urządzenia, lokale, kontrakty
    let x = (await call('d1/ekipy', { name: '[T-AUD] Ekipa pusta' }, UZ.c)).j; await pair('ekipa', 'd1/ekipy/' + x.id, false, UZ.c);
    const CR = (await call('d1/ekipy', { name: '[T-AUD] Ekipa z montażem' }, UZ.c)).j; T.crews.push(CR.id);
    await mkInst({ crew_id: CR.id }); await pair('ekipa z montażem', 'd1/ekipy/' + CR.id, true, UZ.c);
    x = (await call('d1/instalatorzy', { name: '[T-AUD] Instalator', crew_id: CR.id }, UZ.c)).j; await pair('instalator', 'd1/instalatorzy/' + x.id, false, UZ.c);
    await call('d1/urzadzenia', { serials: ['TAUD-A' + sfx, 'TAUD-B' + sfx], type: 'wodomierz', building_id: B2.id }, UZ.c);
    const devA = (await pool.query('SELECT id FROM devices WHERE serial_no = $1', ['TAUD-A' + sfx])).rows[0].id, devB = (await pool.query('SELECT id FROM devices WHERE serial_no = $1', ['TAUD-B' + sfx])).rows[0].id;
    await pair('urządzenie', 'd1/urzadzenia/' + devA, false, UZ.c);
    await call('reklamacje', { department_id: 'podzielniki-i-montaze', serial_no: 'TAUD-B' + sfx, title: '[T-AUD] Usterka' }, UZ.c);
    await pair('urządzenie z reklamacją', 'd1/urzadzenia/' + devB, true, UZ.c);
    const CPL = (await pool.query('SELECT id FROM complaints WHERE device_id = $1', [devB])).rows[0].id; T.complaints = [CPL];
    x = (await call('d1/budynki/' + B2.id + '/lokale', { number: 'T' + sfx }, UZ.c)).j; await pair('lokal', 'd1/lokale/' + x.id, false, UZ.c);
    x = (await call('d1/budynki/' + B2.id + '/lokale', { number: 'U' + sfx }, UZ.c)).j; const UN = x.id;
    await pool.query('UPDATE devices SET unit_id = $2 WHERE id = $1', [devB, UN]); await pair('lokal z urządzeniem', 'd1/lokale/' + UN, true, UZ.c);
    x = (await call('d1/kontrakty', { customer_id: PCUST.id, title: '[T-AUD] Kontrakt pusty' }, UZ.c)).j; await pair('kontrakt', 'd1/kontrakty/' + x.id, false, UZ.c);
    const KT = (await call('d1/kontrakty', { customer_id: PCUST.id, title: '[T-AUD] Kontrakt z montażem' }, UZ.c)).j; T.projects = [KT.id];
    await mkInst({ project_id: KT.id }); await pair('kontrakt z montażem', 'd1/kontrakty/' + KT.id, true, UZ.c);
    // reklamacja, zlecenie serwisowe, harmonogram odczytów
    x = (await call('reklamacje', { department_id: 'podzielniki-i-montaze', title: '[T-AUD] Reklamacja pomyłka', customer_id: PCUST.id }, UZ.c)).j; await pair('reklamacja', 'reklamacje/' + x.id, false, UZ.c);
    x = (await call('serwisy', { customer_id: PCUST.id, building_id: B2.id, client_name: '[T-AUD] Lokator', address: 'ul. Kontrolna 7', description: '[T-AUD] pomyłka' }, AD.c)).j;
    await pair('zlecenie serwisowe (nowe)', 'serwisy/' + x.id, false);
    x = (await call('serwisy', { customer_id: PCUST.id, building_id: B2.id, client_name: '[T-AUD] Lokator', address: 'ul. Kontrolna 7', description: '[T-AUD] w realizacji' }, AD.c)).j; T.orders = [x.id];
    await pool.query(`UPDATE service_orders SET status = 'w_realizacji', assigned_to = $2 WHERE id = $1`, [x.id, AD.id]); await pair('zlecenie w realizacji', 'serwisy/' + x.id, true);
    x = (await call('odczyty', { building_id: B2.id, scope: 'wszystkie', method: 'radiowy', cycle_months: 12, next_due: inDays(30) }, AD.c)).j; await pair('harmonogram odczytów', 'odczyty/' + x.id, false);
    // magazyn: pozycja, dostawca, magazyn; zakupy; części
    x = (await call('magazyn/pozycje', { sku: 'TAUD-P' + sfx, name: '[T-AUD] Pomyłka', kind: 'material' }, MG.c)).j; await pair('pozycja magazynowa', 'magazyn/pozycje/' + x.id, false, MG.c);
    await pair('pozycja z ruchami', 'magazyn/pozycje/' + IT.id, true, MG.c);
    x = (await call('magazyn/dostawcy', { name: '[T-AUD] Dostawca pomyłka' }, MG.c)).j; await pair('dostawca', 'magazyn/dostawcy/' + x.id, false, MG.c);
    await pair('dostawca z zamówieniem', 'magazyn/dostawcy/' + SUP.id, true, MG.c);
    x = (await call('magazyn/magazyny', { code: 'TA' + sfx, name: '[T-AUD] Magazyn', kind: 'samochod' }, MG.c)).j; await pair('magazyn', 'magazyn/magazyny/' + x.id, false, MG.c);
    await pair('magazyn główny MAG', 'magazyn/magazyny/' + W.id, true, MG.c);
    x = (await call('zakupy', { supplier_id: SUP.id, lines: [{ item_id: IT.id, qty: 1, unit_price: 1 }] }, MG.c)).j; await pair('szkic zamówienia zakupu', 'zakupy/' + x.id, false, MG.c);
    await pair('wysłane zamówienie zakupu', 'zakupy/' + PO.id, true, MG.c);
    x = (await call('czesci/zamowienia', { customer_id: PCUST.id, lines: [{ item_id: IT.id, qty: 1 }] }, AD.c)).j; await pair('nowe zamówienie części', 'czesci/zamowienia/' + x.id, false);
    x = (await call('czesci/zamowienia', { customer_id: PCUST.id, lines: [{ item_id: IT.id, qty: 1 }] }, AD.c)).j; T.porders = [x.id];
    await call('czesci/zamowienia/' + x.id + '/potwierdz', {}, AD.c); await pair('potwierdzone zamówienie części', 'czesci/zamowienia/' + x.id, true);
    eq((await del('magazyn/pozycje/' + IT.id, UZ.c)).s, 403, 'biuro nie usuwa pozycji magazynowych');
    ok((await pool.query(`SELECT count(DISTINCT action)::int n FROM audit_logs WHERE action LIKE '%.usuniecie' AND actor_id = ANY($1::text[])`, [users.map(String)])).rows[0].n >= 12, 'usunięcia w dzienniku zdarzeń');


    // ---------- N8: montaż na osiedlu (firma zlecająca, adresy, liczba budynków) i przydział pracowników (migracja 023) ----------
    {
      T.workers = [];
      const MT = await mk('taud.monter', 'monter');
      r = await call('d1/instalatorzy', { name: '[T-AUD] Pracownik zły e-mail', email: 'bez-malpy' }, UZ.c); eq(r.s, 400, 'pracownik: nieprawidłowy e-mail – 400');
      r = await call('d1/instalatorzy', { name: '[T-AUD] Jan Monter', department_id: 'podzielniki-i-montaze', position: 'Monter instalacji', phone: '600 100 200', email: 'jan.monter@example.invalid' }, UZ.c);
      eq(r.s, 201, 'pracownik dodany (imię i nazwisko, dział, stanowisko, telefon, e-mail)'); const W1 = r.j; T.workers.push(W1.id);
      eq(W1.position, 'Monter instalacji', 'stanowisko zapisane'); eq(W1.email, 'jan.monter@example.invalid', 'e-mail zapisany');
      await pool.query('UPDATE installers SET user_id = $2 WHERE id = $1', [W1.id, MT.id]);   // konto pracownika (jak w „Konta i role”)
      const W2 = (await call('d1/instalatorzy', { name: '[T-AUD] Anna Pomocnik', position: 'Pomocnik' }, UZ.c)).j; T.workers.push(W2.id);
      r = await call('d1/pracownicy-dzialu', null, UZ.c); ok(r.s === 200 && r.j.some(w => w.id === W1.id && w.user_login === 'taud.monter' && w.department_id === 'podzielniki-i-montaze'), 'lista pracowników z kontem i działem');
      eq((await call('d1/montaze', { site_name: '[T-AUD] Osiedle', planned_date: inDays(9) }, UZ.c)).s, 400, 'montaż bez firmy zlecającej – 400');
      eq((await call('d1/montaze', { customer_id: PCUST.id, planned_date: inDays(9) }, UZ.c)).s, 400, 'montaż bez nazwy osiedla – 400');
      const site = { customer_id: PCUST.id, site_name: '[T-AUD] Osiedle Słoneczne', addresses: 'Słoneczna 1-15\n\n  Leśna 2, 4  \n', buildings_count: 12, planned_date: inDays(9), planned_end: inDays(11), devices_planned: 400 };
      r = await call('d1/montaze', { ...site, worker_ids: [W1.id] }, UZ.c); eq(r.s, 201, 'montaż na osiedlu z przydziałem pracownika'); const MO = r.j; T.installations.push(MO.id);
      ok(MO.building_id === null && MO.buildings_count === 12 && MO.addresses === 'Słoneczna 1-15\nLeśna 2, 4', 'montaż bez budynku z ewidencji: liczba budynków, adresy (puste linie usunięte)');
      r = await call('d1/montaze/' + MO.id, null, UZ.c);
      ok(r.s === 200 && r.j.building_name === site.site_name && r.j.address === 'Słoneczna 1-15; Leśna 2, 4' && r.j.customer_name === PCUST.name, 'karta montażu: osiedle, adresy, firma zlecająca');
      ok(r.j.workers.length === 1 && r.j.workers[0].id === W1.id, 'karta montażu: przydzieleni pracownicy');
      ok((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'montaz.przydzial' AND related_id = $2`, [MT.id, MO.id])).rows[0].n === 1, 'pracownik z kontem dostał powiadomienie o przydziale');
      r = await call('moje/montaze', null, MT.c); ok(r.s === 200 && r.j.some(x => x.id === MO.id && x.building_name === site.site_name), '„Moje montaże”: montaż przydzielony pracownikowi');
      r = await call('moje/montaze/' + MO.id, null, MT.c); ok(r.s === 200 && r.j.buildings_count === 12 && r.j.team.some(t => t.name === W1.name), '„Moje montaże”: karta z liczbą budynków i składem');
      r = await call('d1/montaze', { ...site, site_name: '[T-AUD] Osiedle 2', worker_ids: [W1.id] }, UZ.c); ok(r.s === 409 && /nakładanie/.test(r.j.error) && r.j.error.includes(W1.name), 'kolizja terminu pracownika – 409');
      r = await call('d1/montaze', { ...site, site_name: '[T-AUD] Osiedle 2', worker_ids: [W1.id], allow_clash: true }, UZ.c); eq(r.s, 201, 'nakładanie potwierdzone'); T.installations.push(r.j.id);
      const seen = (await call('d1/montaze/' + MO.id, null, UZ.c)).j.updated_at;
      r = await call('d1/montaze/' + MO.id, { worker_ids: [W2.id], updated_at: seen }, UZ.c, 'PATCH'); eq(r.s, 200, 'zmiana przydziału pracowników');
      ok((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'montaz.odwolanie' AND related_id = $2`, [MT.id, MO.id])).rows[0].n === 1, 'odwołany pracownik dostał powiadomienie');
      eq((await call('moje/montaze/' + MO.id, null, MT.c)).s, 404, 'po odwołaniu pracownik nie widzi montażu');
      eq((await call('d1/montaze/' + MO.id, { worker_ids: [W1.id], updated_at: seen }, UZ.c, 'PATCH')).s, 409, 'przydział ze starej wersji formularza – 409');
      r = await call('d1/montaze?pracownik=' + W2.id, null, UZ.c); ok(r.s === 200 && r.j.some(x => x.id === MO.id) && r.j.every(x => x.workers.some(w => w.id === W2.id)), 'harmonogram: filtr pracownika');
      const wo = (await pool.query(`SELECT * FROM work_orders WHERE id = $1`, [MO.id])).rows[0];
      ok(wo && wo.object_name === site.site_name && wo.assignee_name === W2.name && wo.status === 'zaplanowane' && wo.customer_id === PCUST.id, 'rejestr zleceń: osiedle, wykonawca, firma zlecająca');
      r = await call('d1/montaze', { ...site, site_name: '[T-AUD] Osiedle bez ludzi', planned_date: inDays(20), planned_end: null }, UZ.c); T.installations.push(r.j.id);
      eq((await pool.query(`SELECT status FROM work_orders WHERE id = $1`, [r.j.id])).rows[0].status, 'do_przydzielenia', 'montaż bez pracowników – do przydzielenia');
      eq((await raw('eksport/d1/montaze?pracownik=' + W2.id, { headers: { Cookie: UZ.c } })).status, 200, 'eksport montaży pracownika');
      r = await call('szukaj?q=' + encodeURIComponent('Osiedle Słoneczne'), null, UZ.c); ok(r.s === 200, 'wyszukiwarka działa z montażami bez budynku');
      r = await call('d1/instalatorzy/' + W2.id, null, UZ.c, 'DELETE'); ok(r.s === 409 && /przydziały/.test(r.j.error), 'pracownik z przydziałem – 409 (zostaje w historii)');
      r = await call('d1/montaze/' + MO.id, { status: 'anulowany', updated_at: (await call('d1/montaze/' + MO.id, null, UZ.c)).j.updated_at }, UZ.c, 'PATCH'); eq(r.s, 200, 'anulowanie montażu na osiedlu');
      const legacy = (await call('d1/montaze', { building_id: B2.id, planned_date: inDays(30) }, UZ.c)); eq(legacy.s, 201, 'montaż z budynkiem z ewidencji (import, starsze wpisy) nadal działa'); T.installations.push(legacy.j.id);
      eq((await call('d1/montaze/' + legacy.j.id, null, UZ.c)).j.building_name, B2.name, 'starszy montaż: nazwa z budynku');
    }

    // ---------- N9: nowa pozycja magazynowa – nazwa, dział, ilość, cena zakupu netto, opis; indeks nadawany automatycznie ----------
    {
      const WL = await mk('taud.wlasciciel', 'wlasciciel');
      eq((await call('magazyn/pozycje', { name: '', qty: 1 }, MG.c)).s, 400, 'nowa pozycja bez nazwy – 400');
      r = await call('magazyn/pozycje', { name: '[T-AUD] Podzielnik szybki', department_id: 'podzielniki-i-montaze', qty: 5, purchase_price: 12.5, description: '[T-AUD] opis' }, MG.c);
      eq(r.s, 201, 'nowa pozycja z ilością (magazyn)'); T.items.push(r.j.id);
      ok(/^POZ-\d{5}$/.test(r.j.sku) && /^PZ\//.test(r.j.stock_doc || ''), 'indeks nadany automatycznie (' + r.j.sku + '), ilość przyjęta dokumentem ' + r.j.stock_doc);
      const N1 = r.j, card = (await call('magazyn/pozycje/' + N1.id, null, MG.c)).j;
      ok(card.qty === 5 && Number(card.avg_cost) === 12.5 && card.description === '[T-AUD] opis' && card.department_id === 'podzielniki-i-montaze', 'stan 5 szt., koszt 12,50 zł, opis i dział zapisane');
      ok(card.moves.length === 1 && Number(card.moves[0].qty) === 5, 'przyjęcie widoczne w ruchach magazynowych');
      r = await call('magazyn/pozycje', { name: '[T-AUD] Pozycja bez ilości', purchase_price: 3 }, MG.c); eq(r.s, 201, 'nowa pozycja bez ilości'); T.items.push(r.j.id);
      ok(r.j.stock_doc === null && Number(r.j.sku.slice(4)) === Number(N1.sku.slice(4)) + 1, 'kolejny indeks automatyczny, bez dokumentu');
      eq((await call('magazyn/pozycje', { name: '[T-AUD] Właściciel ilość', qty: 2 }, WL.c)).s, 403, 'ilość na stan tylko z uprawnieniami magazynu');
      r = await call('magazyn/pozycje', { name: '[T-AUD] Właściciel bez ilości' }, WL.c); eq(r.s, 201, 'zakupy mogą dodać pozycję bez ilości'); T.items.push(r.j.id);
      r = await call('magazyn/pozycje', { sku: 'TAUD-SKU-' + Date.now().toString().slice(-6), name: '[T-AUD] Własny indeks' }, MG.c); ok(r.s === 201 && r.j.sku.startsWith('TAUD-SKU-'), 'własny indeks nadal możliwy (import, API)'); T.items.push(r.j.id);
    }

    // ---------- N10: sprzęt wydany pracownikom (Ewidencja → Sprzęt, migracja 024) ----------
    {
      const EW = (await call('d1/instalatorzy', { name: '[T-AUD] Pracownik ze sprzętem', position: 'Monter' }, UZ.c)).j; T.workers.push(EW.id);
      eq((await call('d1/sprzet', { name: '' }, UZ.c)).s, 400, 'sprzęt bez nazwy – 400');
      eq((await call('d1/sprzet', { name: '[T-AUD] Wkrętarka', installer_id: '00000000-0000-0000-0000-000000000000' }, UZ.c)).s, 400, 'nieistniejący pracownik – 400');
      r = await call('d1/sprzet', { name: '[T-AUD] Wkrętarka', installer_id: EW.id, quantity: 2, serial_no: 'INW-T1', notes: '[T-AUD]' }, UZ.c);
      ok(r.s === 201 && r.j.worker_name === EW.name && r.j.quantity === 2 && r.j.issued_at === today, 'sprzęt wydany pracownikowi (2 szt., dzisiejsza data)'); const E1 = r.j; T.equipment = [E1.id];
      r = await call('d1/sprzet', { name: '[T-AUD] Drabina' }, UZ.c); ok(r.s === 201 && r.j.installer_id === null, 'sprzęt bez pracownika (na stanie)'); T.equipment.push(r.j.id);
      r = await call('d1/sprzet?pracownik=' + EW.id, null, UZ.c); ok(r.s === 200 && r.j.length === 1 && r.j[0].id === E1.id, 'lista sprzętu pracownika');
      ok((await call('d1/sprzet?pracownik=brak&q=Drabina', null, UZ.c)).j.some(x => x.name === '[T-AUD] Drabina'), 'filtr: sprzęt na stanie');
      ok((await call('d1/pracownicy-dzialu', null, UZ.c)).j.find(w => w.id === EW.id).equipment === 2, 'Pracownicy: liczba wydanego sprzętu');
      eq((await call('d1/sprzet', { name: '[T-AUD] x' }, MG.c)).s, 403, 'magazynier bez dostępu do sprzętu działu');
      r = await call('d1/sprzet/' + E1.id, { installer_id: null, updated_at: '2000-01-01T00:00:00.000Z' }, UZ.c, 'PATCH'); eq(r.s, 409, 'zmiana ze starej wersji – 409');
      r = await call('d1/sprzet/' + E1.id, { notes: 'zwrot', updated_at: E1.updated_at }, UZ.c, 'PATCH'); ok(r.s === 200 && r.j.notes === 'zwrot', 'edycja sprzętu');
      r = await call('d1/instalatorzy/' + EW.id, null, UZ.c, 'DELETE'); ok(r.s === 409 && /wydany sprzęt/.test(r.j.error), 'pracownik z wydanym sprzętem – 409');
      eq((await call('d1/sprzet/' + E1.id, null, UZ.c, 'DELETE')).s, 200, 'usunięcie sprzętu');
      eq((await call('d1/instalatorzy/' + EW.id, null, UZ.c, 'DELETE')).s, 200, 'po usunięciu sprzętu pracownika można usunąć');
    }

    // ---------- N11: zlecenie serwisowe uproszczone – serwisant z listy Pracownicy, 5 statusów (migracja 026) ----------
    {
      const MS = await mk('taud.monter2', 'monter');
      const SW = (await call('d1/instalatorzy', { name: '[T-AUD] Serwisant bez konta' }, UZ.c)).j; T.workers.push(SW.id);
      const SA = (await call('d1/instalatorzy', { name: '[T-AUD] Serwisant z kontem' }, UZ.c)).j; T.workers.push(SA.id);
      await pool.query('UPDATE installers SET user_id = $2 WHERE id = $1', [SA.id, MS.id]);
      T.orders = T.orders || [];
      r = await call('serwisy/pracownicy', null, AD.c); ok(r.s === 200 && r.j.some(w => w.id === SW.id && w.otwarte === 0) && r.j.some(w => w.id === SA.id && w.user_login === 'taud.monter2'), 'lista serwisantów z Pracowników');
      const base = { client_name: '[T-AUD] Klient serwisu', address: 'Leśna 4/12, Zielona Góra', contact_phone: '600 100 200', description: '[T-AUD] podzielnik nie pokazuje odczytu' };
      r = await call('serwisy', { ...base, priority: 'pilny', worker_id: SW.id }, AD.c);
      ok(r.s === 201 && r.j.status === 'przypisane' && r.j.worker_id === SW.id && r.j.assigned_to === null && r.j.priority === 'pilny', 'zlecenie przydzielone pracownikowi bez konta'); const Z1 = r.j; T.orders.push(Z1.id);
      r = await call('serwisy/' + Z1.id, null, AD.c); eq(r.j.assigned_name, SW.name, 'karta: serwisant = pracownik');
      ok((await call('serwisy?widok=zaplanowane', null, AD.c)).j.some(x => x.id === Z1.id), 'widok „Zaplanowane”');
      ok((await call('serwisy?serwisant=' + SW.id, null, AD.c)).j.some(x => x.id === Z1.id), 'filtr serwisanta (pracownik)');
      eq((await pool.query('SELECT assignee_name FROM work_orders WHERE id = $1', [Z1.id])).rows[0].assignee_name, SW.name, 'rejestr zleceń: wykonawca = pracownik');
      r = await call('serwisy', { ...base, worker_id: SA.id, planned_date: inDays(3) }, AD.c);
      ok(r.s === 201 && r.j.status === 'zaplanowane' && r.j.assigned_to === MS.id, 'pracownik z kontem: zlecenie na jego koncie'); const Z2 = r.j; T.orders.push(Z2.id);
      ok((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'serwis.przydzial' AND related_id = $2`, [MS.id, Z2.id])).rows[0].n === 1, 'powiadomienie o przydziale');
      r = await call('moje/serwisy', null, MS.c); ok(r.s === 200 && r.j.some(x => x.id === Z2.id), '„Moje serwisy” dla montera z przydziałem');
      r = await call('serwisy/' + Z2.id + '/przydziel', { worker_id: SW.id }, AD.c); ok(r.s === 200 && r.j.worker_id === SW.id && r.j.assigned_to === null, 'zmiana serwisanta na pracownika bez konta');
      ok((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'serwis.odwolanie' AND related_id = $2`, [MS.id, Z2.id])).rows[0].n === 1, 'poprzedni serwisant dostał odwołanie');
      eq((await call('moje/serwisy/' + Z2.id, null, MS.c)).s, 404, 'po zmianie – zlecenie znika z „Moje serwisy”');
      r = await call('serwisy/' + Z2.id + '/odbierz', { powod: 'zmiana planu' }, AD.c); ok(r.s === 200 && r.j.status === 'oczekuje' && r.j.worker_id === null, 'odebranie przydziału czyści pracownika');
      ok((await call('serwisy?widok=do_przydzielenia', null, AD.c)).j.some(x => x.id === Z2.id), 'widok „Do przydzielenia”');
      r = await call('serwisy/' + Z1.id + '/protokol', { czynnosci: 'wymiana baterii', potwierdzajacy: 'Jan Lokator' }, AD.c); ok(r.s === 201 || r.s === 200, 'biuro wpisuje protokół za pracownika bez konta');
      ok((await call('serwisy?widok=wykonane', null, AD.c)).j.some(x => x.id === Z1.id), 'widok „Wykonane”');
      r = await call('serwisy/podsumowanie', null, AD.c); ok(['otwarte', 'wykonane', 'rozliczone', 'anulowane', 'nieprzypisane'].every(k => typeof r.j[k] === 'number'), 'liczniki 5 statusów');
      eq((await call('serwisy', { ...base, worker_id: '00000000-0000-0000-0000-000000000000' }, AD.c)).s, 400, 'nieistniejący pracownik – 400');
    }

    // ---------- N12: jedna lista pracowników (migracja 027) i uproszczone role (migracja 028) ----------
    {
      const sfx3 = Date.now().toString().slice(-6);
      const inst = async uid => (await pool.query('SELECT * FROM installers WHERE user_id = $1', [uid])).rows[0];
      const user = async uid => (await pool.query('SELECT role, extra_roles, full_name, phone FROM users WHERE id = $1', [uid])).rows[0];
      const M = (await call('meta', null, AD.c)).j;
      ok(JSON.stringify(M.roleKeys) === JSON.stringify(['administrator', 'kierownik', 'ksiegowosc', 'agent_ubezp', 'monter', 'serwisant', 'pracownik']) && M.roles.administrator === 'Administrator', 'role nadawane: 7');
      r = await call('konta', { login: 'taud.prac' + sfx3, full_name: '[T-AUD] Nowy Pracownik ' + sfx3, phone: '600 300 400' }, AD.c);
      eq(r.s, 201, 'nowe konto (domyślnie rola Pracownik)'); const U1 = r.j.id; users.push(U1);
      eq((await user(U1)).role, 'pracownik', 'rola Pracownik');
      let w = await inst(U1); ok(w && w.name === '[T-AUD] Nowy Pracownik ' + sfx3 && w.phone === '600 300 400' && !w.is_monter && !w.is_serwisant, 'konto automatycznie na liście Pracownicy (funkcje do zaznaczenia)'); T.workers.push(w.id);
      await pool.query('UPDATE users SET must_change_password = false, password_hash = (SELECT password_hash FROM users WHERE id = $2) WHERE id = $1', [U1, AD.id]);
      const pc = (await raw('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'taud.prac' + sfx3, password: PASS }) })).headers.get('set-cookie').split(';')[0];
      const me = (await call('me', null, pc)).j;
      ok(me.permissions.includes('field.own') && me.permissions.includes('service.own') && !me.permissions.includes('departments.view') && !me.permissions.includes('finance.view'), 'Pracownik: tylko „Moje montaże” i „Moje serwisy”, bez danych firmy');
      ok(!(await call('me', null, KR.c)).j.permissions.includes('finance.view'), 'Kierownik: bez finansów');
      r = await call('d1/instalatorzy/' + w.id, { is_serwisant: true, is_monter: true, updated_at: w.updated_at }, UZ.c, 'PATCH'); ok(r.s === 200 && r.j.is_serwisant && r.j.is_monter, 'pracownik: funkcje Monter i Serwisant');
      const u1 = await user(U1); ok(u1.role === 'pracownik' && u1.extra_roles.length === 0, 'funkcje nie zmieniają roli konta');
      ok((await call('serwisy/pracownicy', null, AD.c)).j.some(x => x.id === w.id && x.is_serwisant), 'pracownik na liście serwisantów');
      w = await inst(U1);
      r = await call('d1/instalatorzy/' + w.id, { name: '[T-AUD] Pracownik Zmieniony ' + sfx3, updated_at: w.updated_at }, UZ.c, 'PATCH'); eq(r.s, 200, 'zmiana danych pracownika');
      eq((await user(U1)).full_name, '[T-AUD] Pracownik Zmieniony ' + sfx3, 'zmiana imienia i nazwiska pracownika → na koncie');
      // istniejący pracownik bez konta + nowe konto z tym samym imieniem i nazwiskiem → powiązanie, bez duplikatu
      const P0 = (await call('d1/instalatorzy', { name: '[T-AUD] Anna Serwis ' + sfx3, is_monter: false, is_serwisant: true }, UZ.c)).j; T.workers.push(P0.id);
      ok(P0.is_serwisant && !P0.is_monter, 'nowy pracownik z funkcją Serwisant (bez konta)');
      r = await call('konta', { login: 'taud.anna' + sfx3, full_name: '[T-AUD] Anna Serwis ' + sfx3, role: 'pracownik' }, AD.c); const U2 = r.j.id; users.push(U2);
      const w2 = await inst(U2);
      ok(w2 && w2.id === P0.id && w2.is_serwisant, 'konto powiązane z istniejącym pracownikiem (bez duplikatu, funkcje zostają)');
      eq((await pool.query('SELECT count(*)::int n FROM installers WHERE name = $1', ['[T-AUD] Anna Serwis ' + sfx3])).rows[0].n, 1, 'jedna osoba na liście');
      // konto z dawną rolą „monter” (API, zgodność) → funkcja Monter
      r = await call('konta', { login: 'taud.mont' + sfx3, full_name: '[T-AUD] Dawny Monter ' + sfx3, role: 'monter' }, AD.c); users.push(r.j.id);
      ok((await inst(r.j.id)).is_monter, 'dawna rola Monter włącza funkcję Monter');
    }

    // ---------- N13: zadania – powiadomienia (przydział, przekazanie, status) i przypomnienia o terminie ----------
    {
      const nots = async (uid, kind, tid) => (await pool.query('SELECT * FROM notifications WHERE user_id = $1 AND kind = $2 AND related_id = $3', [uid, kind, tid])).rows;
      r = await call('tasks', { title: '[T-AUD] Rozliczenie projektu', department_id: 'podzielniki-i-montaze', priority: 'pilny', assignee_id: UZ.id, due_date: inDays(5) }, AD.c);
      eq(r.s, 201, 'zadanie przypisane'); const TK = r.j;
      let n = await nots(UZ.id, 'zadanie.przydzial', TK.id);
      ok(n.length === 1 && n[0].link === '/zadania?z=' + TK.id && /PILNE/.test(n[0].body) && /termin/.test(n[0].body), 'przypisana osoba: powiadomienie z linkiem, priorytetem i terminem');
      eq((await nots(AD.id, 'zadanie.przydzial', TK.id)).length, 0, 'autor nie dostaje powiadomienia o własnym zadaniu');
      r = await call('tasks/' + TK.id, { status: 'w_toku' }, UZ.c, 'PATCH'); eq(r.s, 200, 'przypisana osoba zmienia status');
      n = await nots(AD.id, 'zadanie.status', TK.id); ok(n.length === 1 && /W toku/.test(n[0].title), 'autor: informacja zwrotna „W toku”');
      eq((await nots(UZ.id, 'zadanie.status', TK.id)).length, 0, 'osoba zmieniająca status nie dostaje powiadomienia o własnej zmianie');
      r = await call('tasks/' + TK.id, { assignee_id: KR.id }, AD.c, 'PATCH'); eq(r.s, 200, 'przekazanie zadania');
      ok((await nots(KR.id, 'zadanie.przydzial', TK.id)).length === 1 && (await nots(UZ.id, 'zadanie.odwolanie', TK.id)).length === 1, 'nowa osoba – przydział, poprzednia – odwołanie');
      await pool.query(`UPDATE tasks SET due_date = (now() AT TIME ZONE 'Europe/Warsaw')::date + 1 WHERE id = $1`, [TK.id]);
      await require('../lib/zadania').reminders(); await require('../lib/zadania').reminders();
      n = await nots(KR.id, 'zadanie.termin', TK.id); ok(n.length === 1 && /jutro/.test(n[0].title), 'przypomnienie dzień przed terminem (raz)');
      await pool.query(`UPDATE tasks SET due_date = (now() AT TIME ZONE 'Europe/Warsaw')::date - 2 WHERE id = $1`, [TK.id]);
      await require('../lib/zadania').reminders(); await require('../lib/zadania').reminders();
      ok((await nots(KR.id, 'zadanie.po_terminie', TK.id)).length === 1 && (await nots(AD.id, 'zadanie.po_terminie', TK.id)).length === 1, 'po terminie: przypisana osoba i autor (raz)');
      r = await call('tasks/' + TK.id, { status: 'zakonczone' }, KR.c, 'PATCH'); eq(r.s, 200, 'zakończenie zadania');
      ok((await nots(AD.id, 'zadanie.status', TK.id)).some(x => /Zakończone/.test(x.title)), 'autor: informacja o zakończeniu');
      const before = (await pool.query('SELECT count(*)::int n FROM notifications WHERE related_id = $1', [TK.id])).rows[0].n;
      await require('../lib/zadania').reminders();
      eq((await pool.query('SELECT count(*)::int n FROM notifications WHERE related_id = $1', [TK.id])).rows[0].n, before, 'zakończone zadanie – bez przypomnień');
      r = await call('tasks', { title: '[T-AUD] Zadanie dla siebie', assignee_id: AD.id }, AD.c); eq((await nots(AD.id, 'zadanie.przydzial', r.j.id)).length, 0, 'zadanie przypisane sobie – bez powiadomienia');
    }

    // ---------- N14: Approval Center – wnioski wszystkich pracowników, priorytet, odpowiedź pisemna, usuwanie ----------
    {
      const PR = await mk('taud.pracownik', 'pracownik');
      let r = await call('approvals', { title: '[T-AUD] Urlop 10–14.12', description: 'Urlop wypoczynkowy', priority: 'pilny' }, PR.c);
      eq(r.s, 201, 'Pracownik składa wniosek (rola Pracownik ma dostęp)');
      const W1 = r.j;
      ok(W1.operation_type === 'wniosek' && W1.status === 'oczekuje' && W1.payload.priorytet === 'pilny', 'wniosek: typ „wniosek”, oczekuje, priorytet pilny');
      const nAd = (await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND kind = 'wniosek.nowy' AND related_id = $2`, [AD.id, W1.id])).rows;
      ok(nAd.length === 1 && /PILNY/.test(nAd[0].title) && nAd[0].link === '/akceptacje', 'administrator dostaje powiadomienie o pilnym wniosku');
      r = await call('approvals', { title: '[T-AUD] Zakup wiertarki', amount: 450 }, PR.c); eq(r.s, 201, 'drugi wniosek (normalny, z kwotą)');
      const W2 = r.j; eq(W2.payload.priorytet, 'normalny', 'domyślny priorytet: normalny');
      r = await call('approvals?status=oczekuje', null, AD.c);
      const iP = r.j.findIndex(x => x.id === W1.id), iN = r.j.findIndex(x => x.id === W2.id);
      ok(iP >= 0 && iN >= 0 && iP < iN, 'administrator: pilne na górze listy oczekujących');
      ok(r.j.find(x => x.id === W1.id).requested_by_label === '[T-AUD] taud.pracownik', 'lista pokazuje imię i nazwisko zgłaszającego');
      eq((await call('approvals?status=oczekuje', null, PR.c)).s, 403, 'pracownik nie widzi cudzych wniosków');
      eq((await call('approvals/' + W1.id + '/decyzja', { decision: 'zatwierdz', version: W1.version }, PR.c)).s, 403, 'pracownik nie zatwierdza');
      eq((await call('approvals/' + W1.id + '/decyzja', { decision: 'zatwierdz', version: W1.version }, KR.c)).s, 403, 'kierownik nie zatwierdza (tylko administrator / właściciel)');
      r = await call('approvals/' + W2.id, { priority: 'pilny', title: '[T-AUD] Zakup wiertarki Bosch' }, PR.c, 'PATCH');
      ok(r.s === 200 && r.j.payload.priorytet === 'pilny' && r.j.version === 2, 'zgłaszający zmienia wniosek i priorytet (nowa wersja)');
      r = await call('approvals/' + W1.id + '/decyzja', { decision: 'zatwierdz', version: W1.version, note: 'Zgoda, miłego urlopu.' }, AD.c);
      ok(r.s === 200 && r.j.status === 'zatwierdzona' && r.j.decision_note === 'Zgoda, miłego urlopu.', 'administrator akceptuje z odpowiedzią pisemną');
      const nPr = (await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND kind = 'wniosek.decyzja' AND related_id = $2`, [PR.id, W1.id])).rows;
      ok(nPr.length === 1 && /zaakceptowany/.test(nPr[0].title) && /miłego urlopu/.test(nPr[0].body), 'pracownik dostaje odpowiedź (powiadomienie z treścią)');
      r = await call('approvals/' + W2.id + '/decyzja', { decision: 'odrzuc', version: 2, note: 'Mamy wiertarkę w magazynie.' }, AD.c); eq(r.j.status, 'odrzucona', 'odrzucenie z odpowiedzią');
      r = await call('approvals/moje', null, PR.c);
      ok(r.j.some(x => x.id === W2.id && x.decision_note === 'Mamy wiertarkę w magazynie.' && x.decided_by_name), 'pracownik widzi odpowiedź i kto zdecydował');
      eq((await call('approvals/' + W2.id, null, PR.c, 'DELETE')).s, 403, 'pracownik nie usuwa wniosków');
      eq((await call('approvals/' + W2.id, null, KR.c, 'DELETE')).s, 403, 'kierownik nie usuwa wniosków');
      r = await call('approvals/' + W2.id, null, AD.c, 'DELETE'); eq(r.s, 200, 'administrator usuwa wniosek');
      eq((await pool.query('SELECT count(*)::int n FROM approvals WHERE id = $1', [W2.id])).rows[0].n, 0, 'wniosek usunięty z bazy (razem z historią)');
      ok((await pool.query(`SELECT 1 FROM audit_logs WHERE action = 'operacja.usuniecie' AND resource_id = $1`, [W2.id])).rows.length === 1, 'usunięcie zapisane w dzienniku audytu');
      eq((await call('approvals/' + W2.id, null, AD.c, 'DELETE')).s, 404, 'ponowne usunięcie: 404');
      const M = (await call('me', null, PR.c)).j;
      ok(M.permissions.includes('approvals.request') && M.permissions.includes('chat.use') && !M.permissions.includes('chat.broadcast'), 'Pracownik: wnioski i komunikator, bez komunikatów do wszystkich');
      T.pr = PR;
    }

    // ---------- N15: Communication Hub – wiadomości prywatne i komunikaty do wszystkich ----------
    {
      const PR = T.pr;
      let r = await call('czat', null, PR.c);
      ok(r.s === 200 && r.j.people.some(p => p.id === AD.id) && !r.j.people.some(p => p.id === PR.id) && r.j.can_broadcast === false, 'lista osób (bez siebie), pracownik bez komunikatów');
      r = await call('czat/z/' + AD.id, { body: '[T-AUD] Dzień dobry, czy jutro jest montaż?' }, PR.c); eq(r.s, 201, 'pracownik pisze do administratora');
      r = await call('czat/z/' + AD.id, { body: '[T-AUD] I jeszcze pytanie o klucze.' }, PR.c); eq(r.s, 201, 'druga wiadomość');
      eq((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'czat.wiadomosc' AND link = $2`, [AD.id, '/komunikacja?z=' + PR.id])).rows[0].n, 1,
        'jedno powiadomienie na serię nieprzeczytanych wiadomości');
      r = await call('czat', null, AD.c); const me = r.j.people.find(p => p.id === PR.id);
      ok(me && me.unread === 2 && /klucze/.test(me.last_body) && r.j.people[0].id === PR.id, 'odbiorca: 2 nieprzeczytane, ostatnia wiadomość, rozmowa na górze listy');
      r = await call('czat/z/' + PR.id, null, AD.c);
      ok(r.s === 200 && r.j.messages.length === 2 && r.j.messages[0].body.includes('Dzień dobry'), 'rozmowa: wiadomości w kolejności');
      eq((await call('czat', null, AD.c)).j.people.find(p => p.id === PR.id).unread, 0, 'po otwarciu rozmowy – przeczytane');
      r = await call('czat/z/' + PR.id, { body: '[T-AUD] Tak, o 8:00.' }, AD.c); eq(r.s, 201, 'odpowiedź administratora');
      r = await call('czat/z/' + PR.id, null, KR.c);
      ok(r.s === 200 && r.j.messages.length === 0, 'osoba trzecia (kierownik) nie widzi cudzej rozmowy');
      eq((await call('czat/z/' + PR.id, { body: '   ' }, AD.c)).s, 400, 'pusta wiadomość: 400');
      eq((await call('czat/z/' + AD.id, { body: 'x'.repeat(4001) }, PR.c)).s, 400, 'za długa wiadomość: 400');
      eq((await call('czat/z/' + PR.id, { body: 'do siebie' }, PR.c)).s, 400, 'nie można pisać do siebie');
      eq((await call('czat/z/not-a-uuid', { body: 'x' }, PR.c)).s, 400, 'nieprawidłowy odbiorca: 400');
      eq((await call('czat/komunikaty', { body: '[T-AUD] Komunikat' }, PR.c)).s, 403, 'pracownik nie wysyła komunikatów do wszystkich');
      eq((await call('czat/komunikaty', { body: '[T-AUD] Komunikat' }, KR.c)).s, 403, 'kierownik nie wysyła komunikatów do wszystkich');
      r = await call('czat/komunikaty', { body: '[T-AUD] Jutro zebranie o 7:30 w biurze.' }, AD.c);
      ok(r.s === 201 && r.j.recipients > 0, 'administrator wysyła komunikat do wszystkich');
      const BC = r.j;
      ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'czat.komunikat' AND link = '/komunikacja?k=1'`, [PR.id])).rows.length === 1, 'pracownik dostaje powiadomienie o komunikacie');
      eq((await call('czat/nieprzeczytane', null, PR.c)).j.komunikaty >= 1, true, 'nieprzeczytany komunikat');
      r = await call('czat/komunikaty', null, PR.c);
      ok(r.j.some(x => x.id === BC.id && x.sender_name) && r.j.every(x => x.read_count === undefined), 'pracownik czyta komunikat (bez statystyk odczytu)');
      eq((await call('czat/nieprzeczytane', null, PR.c)).j.komunikaty, 0, 'po otwarciu – komunikaty przeczytane');
      r = await call('czat/komunikaty', null, AD.c); ok(r.j.find(x => x.id === BC.id).read_count >= 1, 'administrator widzi liczbę odczytów');
      eq((await call('czat/komunikaty/' + BC.id, null, PR.c, 'DELETE')).s, 403, 'pracownik nie usuwa komunikatu');
      eq((await call('czat/komunikaty/' + BC.id, null, AD.c, 'DELETE')).s, 200, 'administrator usuwa komunikat');
      eq((await pool.query('SELECT count(*)::int n FROM chat_messages WHERE id = $1', [BC.id])).rows[0].n, 0, 'komunikat usunięty');
    }

    // ---------- N16: czaty grupowe, kanał publiczny „Ogólny”, szyfrowanie treści w bazie ----------
    {
      const PR = T.pr;
      // szyfrowanie: wiadomość 1:1 w bazie zaszyfrowana, w API jawna, powiadomienie bez treści
      let r = await call('czat/z/' + KR.id, { body: '[T-AUD] tajne: kod do bramy 4711' }, PR.c); eq(r.s, 201, 'wiadomość 1:1');
      const raw1 = (await pool.query('SELECT body FROM chat_messages WHERE id = $1', [r.j.id])).rows[0].body;
      ok(raw1.startsWith('enc1:') && !raw1.includes('4711'), 'treść wiadomości w bazie zaszyfrowana (enc1:)');
      ok((await call('czat/z/' + PR.id, null, KR.c)).j.messages.some(m => m.body === '[T-AUD] tajne: kod do bramy 4711'), 'odbiorca czyta treść jawnie');
      ok((await pool.query(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'czat.wiadomosc' ORDER BY id DESC LIMIT 1`, [KR.id])).rows.every(n => !n.body.includes('4711')), 'powiadomienie bez treści wiadomości');
      // starsze jawne wiadomości są szyfrowane przy starcie
      const leg = (await pool.query(`INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, $2, '[T-AUD] stara jawna') RETURNING id`, [PR.id, KR.id])).rows[0].id;
      await require('../lib/czat-szyfr').encryptLegacy();
      ok((await pool.query('SELECT body FROM chat_messages WHERE id = $1', [leg])).rows[0].body.startsWith('enc1:'), 'starsze jawne wiadomości zaszyfrowane');
      ok((await call('czat/z/' + KR.id, null, PR.c)).j.messages.some(m => m.body === '[T-AUD] stara jawna'), 'zaszyfrowana starsza wiadomość nadal czytelna w aplikacji');
      // kanał publiczny
      r = await call('czat', null, PR.c); const pub = r.j.rooms.find(x => x.kind === 'publiczny');
      ok(pub && pub.name === 'Ogólny', 'kanał publiczny „Ogólny” na liście każdego pracownika');
      r = await call('czat/pokoje/' + pub.id, { body: '[T-AUD] Dzień dobry wszystkim' }, PR.c); eq(r.s, 201, 'pracownik pisze w kanale publicznym'); const PM = r.j.id;
      r = await call('czat', null, KR.c); ok(r.j.rooms.find(x => x.id === pub.id).unread >= 1, 'inni widzą nieprzeczytaną wiadomość w kanale');
      r = await call('czat/pokoje/' + pub.id, null, KR.c); ok(r.j.messages.some(m => m.id === PM && m.sender_name), 'kanał: wiadomości z nadawcą');
      eq((await call('czat', null, KR.c)).j.rooms.find(x => x.id === pub.id).unread, 0, 'po otwarciu kanału – przeczytane');
      eq((await call('czat/wiadomosci/' + PM, null, KR.c, 'DELETE')).s, 404, 'kierownik nie usuwa cudzej wiadomości w kanale');
      eq((await call('czat/wiadomosci/' + PM, null, AD.c, 'DELETE')).s, 200, 'administrator usuwa wiadomość w kanale publicznym');
      eq((await call('czat/grupy/' + pub.id, null, AD.c, 'DELETE')).s, 400, 'kanału publicznego nie można usunąć');
      // grupa
      eq((await call('czat/grupy', { name: '[T-AUD] Pusta', members: [] }, PR.c)).s, 400, 'grupa bez członków: 400');
      r = await call('czat/grupy', { name: '[T-AUD] Ekipa Solec', members: [KR.id, UZ.id] }, PR.c); eq(r.s, 201, 'pracownik tworzy grupę'); const G = r.j;
      ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'czat.grupa' AND link = $2`, [KR.id, '/komunikacja?r=' + G.id])).rows.length === 1, 'członkowie dostają powiadomienie o dodaniu do grupy');
      eq((await call('czat/pokoje/' + G.id, null, AD.c)).s, 404, 'administrator spoza grupy nie widzi jej rozmowy');
      ok(!(await call('czat', null, AD.c)).j.rooms.some(x => x.id === G.id), 'grupa niewidoczna na liście osoby spoza grupy');
      r = await call('czat/pokoje/' + G.id, { body: '[T-AUD] Jutro start o 7:00' }, PR.c); eq(r.s, 201, 'wiadomość w grupie');
      r = await call('czat/pokoje/' + G.id, { body: '[T-AUD] I zabierzcie plomby' }, PR.c); eq(r.s, 201, 'druga wiadomość w grupie');
      eq((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id = $1 AND kind = 'czat.grupa' AND title LIKE '%nowa wiadomość%' AND link = $2`, [KR.id, '/komunikacja?r=' + G.id])).rows[0].n, 1, 'jedno powiadomienie na serię nieprzeczytanych w grupie');
      ok((await pool.query(`SELECT body FROM chat_messages WHERE room_id = $1`, [G.id])).rows.every(x => x.body.startsWith('enc1:')), 'wiadomości grupy zaszyfrowane w bazie');
      r = await call('czat/pokoje/' + G.id, null, KR.c); ok(r.j.members.length === 3 && r.j.messages.length === 2 && r.j.can_moderate === false, 'członek: wiadomości i lista członków');
      eq((await call('czat/grupy/' + G.id, { name: 'x' }, KR.c, 'PATCH')).s, 403, 'członek nie zarządza grupą');
      r = await call('czat/grupy/' + G.id, { name: 'Nie zapisze się', remove: [KR.id, UZ.id] }, PR.c, 'PATCH'); eq(r.s, 400, 'nie można usunąć wszystkich');
      r = await call('czat/pokoje/' + G.id, null, PR.c); ok(r.j.members.length === 3 && r.j.room.name === '[T-AUD] Ekipa Solec', 'odrzucona zmiana niczego nie zmienia');
      r = await call('czat/grupy/' + G.id, { name: '[T-AUD] Ekipa Solec Kujawski', add: [MG.id], remove: [UZ.id] }, PR.c, 'PATCH');
      ok(r.s === 200 && r.j.members.some(m => m.id === MG.id) && !r.j.members.some(m => m.id === UZ.id), 'właściciel: zmiana nazwy, dodanie i usunięcie osoby');
      eq((await call('czat/pokoje/' + G.id, null, UZ.c)).s, 404, 'usunięta osoba nie widzi już grupy');
      const msg2 = (await call('czat/pokoje/' + G.id, null, PR.c)).j.messages[1].id;
      eq((await call('czat/wiadomosci/' + msg2, null, KR.c, 'DELETE')).s, 404, 'członek nie usuwa cudzej wiadomości w grupie');
      eq((await call('czat/wiadomosci/' + msg2, null, PR.c, 'DELETE')).s, 200, 'autor usuwa swoją wiadomość');
      // właściciel wychodzi → właścicielem zostaje kolejna osoba
      eq((await call('czat/grupy/' + G.id + '/opusc', {}, PR.c)).s, 200, 'właściciel opuszcza grupę');
      r = await call('czat/pokoje/' + G.id, null, KR.c); ok(r.j.members.some(m => m.member_role === 'wlasciciel'), 'nowy właściciel grupy');
      const owner = r.j.members.find(m => m.member_role === 'wlasciciel');
      const OC = owner.id === KR.id ? KR.c : MG.c;
      eq((await call('czat/grupy/' + G.id, null, owner.id === KR.id ? MG.c : KR.c, 'DELETE')).s, 403, 'zwykły członek nie usuwa grupy');
      eq((await call('czat/grupy/' + G.id, null, OC, 'DELETE')).s, 200, 'właściciel usuwa grupę');
      eq((await pool.query('SELECT count(*)::int n FROM chat_messages WHERE room_id = $1', [G.id])).rows[0].n, 0, 'wiadomości grupy usunięte razem z nią');
      // Kolejka: zadanie przerwane restartem wraca samo; e-mail, którego nie udało się wysłać, widać w Centrum firmy.
      const jb = (await pool.query(`INSERT INTO jobs (kind, payload, status, locked_at, run_at) VALUES ('t-aud', '{}', 'w_toku', now() - interval '11 minutes', now() + interval '1 day'), ('t-aud', '{}', 'w_toku', now(), now() + interval '1 day'), ('mail', '{}', 'blad', now(), now()) RETURNING id`)).rows.map(x => x.id);
      await require('../lib/jobs').recover();
      const js = (await pool.query('SELECT status FROM jobs WHERE id = ANY($1) ORDER BY id', [jb])).rows.map(x => x.status).join();
      eq(js, 'oczekuje,w_toku,blad', 'przerwane zadanie wraca do kolejki, bieżące zostaje');
      ok((await call('command-center', null, AD.c)).j.alerts.some(a => /E-maile, których nie udało się wysłać/.test(a.text) && a.link === '/automatyzacje'), 'alert o niewysłanych e-mailach');
      await pool.query('DELETE FROM jobs WHERE id = ANY($1)', [jb]);
      r = await call('czat/nieprzeczytane', null, KR.c); ok(Number.isInteger(r.j.pokoje), 'licznik nieprzeczytanych obejmuje grupy i kanał');
    }

    // ---------- N5: błędy klienta 400/413 zamiast 500, HSTS, dokumenty polis, konflikty równoczesnej edycji ----------
    const post = (p, body, cookie) => raw(p, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body });
    eq((await post('klienci', '{"name": "x",', UZ.c)).status, 400, 'uszkodzony JSON – 400');
    eq((await post('klienci', JSON.stringify({ kind: 'firma', name: 'x'.repeat(300000) }), UZ.c)).status, 413, 'za duże dane – 413');
    eq((await post('klienci', JSON.stringify({ kind: 'firma', name: '[T-AUD] N\u0000UL' }), UZ.c)).status, 400, 'znak NUL – 400');
    r = await call('klienci?q=x', null, UZ.c); ok(r.s === 200, 'serwer działa po błędnych żądaniach');
    const hs = await raw('health', { headers: { 'X-Forwarded-Proto': 'https' } });
    ok(/max-age=31536000/.test(hs.headers.get('strict-transport-security') || ''), 'HSTS na połączeniu HTTPS');
    ok(!(await raw('health')).headers.get('strict-transport-security') || process.env.COOKIE_SECURE === '1', 'bez HSTS na zwykłym HTTP (lokalnie)');
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF').toString('base64');
    r = await call('polisy/' + P1.id + '/dokument', { plik: pdf, nazwa: 'polisa.pdf' }, UZ.c); eq(r.s, 201, 'dokument polisy załączony'); const PDOC = r.j.document_id;
    eq((await raw('dokumenty/' + PDOC + '/plik', { headers: { Cookie: UZ.c } })).status, 200, 'dział ubezpieczeń otwiera dokument polisy');
    eq((await raw('dokumenty/' + PDOC + '/plik', { headers: { Cookie: RZ.c } })).status, 403, 'rozliczający (bez Ubezpieczeń) nie otworzy dokumentu polisy po identyfikatorze');
    // konflikt: formularz otwarty przed zmianą zapisaną przez inną osobę
    for (const [label, url, get] of [['klient', 'klienci/' + C2.id, 'klienci/' + C2.id], ['budynek', 'd1/budynki/' + B2.id, 'd1/budynki/' + B2.id], ['polisa', 'polisy/' + P1.id, 'polisy/' + P1.id]]) {
      const seen = (await call(get, null, KR.c)).j.updated_at;
      eq((await call(url, { notes: 'zmiana kolegi', updated_at: seen }, KR.c, 'PATCH')).s, 200, label + ': pierwszy zapis z aktualnej wersji');
      r = await call(url, { notes: 'moja zmiana', updated_at: seen }, UZ.c, 'PATCH'); ok(r.s === 409 && /zmienił/.test(r.j.error), label + ': zapis ze starej wersji – 409 zamiast nadpisania');
      const now = (await call(get, null, UZ.c)).j;
      eq(now.notes, 'zmiana kolegi', label + ': zmiana kolegi nie została nadpisana');
      eq((await call(url, { notes: 'moja zmiana', updated_at: now.updated_at }, UZ.c, 'PATCH')).s, 200, label + ': zapis po odświeżeniu');
    }

    // ---------- N5b: konflikt równoczesnej edycji we wszystkich formularzach (migracja 022: wersja każdego wpisu) ----------
    {
      const sfx2 = Date.now().toString().slice(-5);
      const crew = (await call('d1/ekipy', { name: '[T-AUD] Ekipa wersja' }, UZ.c)).j; T.crews.push(crew.id);
      const inst = (await call('d1/instalatorzy', { name: '[T-AUD] Instalator wersja', crew_id: crew.id }, UZ.c)).j;
      const unit = (await call('d1/budynki/' + B2.id + '/lokale', { number: 'W' + sfx2 }, UZ.c)).j;
      const task = (await call('tasks', { title: '[T-AUD] Zadanie wersja' }, UZ.c)).j;
      const sup = (await call('magazyn/dostawcy', { name: '[T-AUD] Dostawca wersja' }, MG.c)).j; T.suppliers.push(sup.id);
      const kt = (await call('d1/kontrakty', { customer_id: PCUST.id, title: '[T-AUD] Kontrakt wersja' }, UZ.c)).j; T.projects.push(kt.id);
      const cases = [
        ['ekipa', 'd1/ekipy/' + crew.id, async () => (await call('d1/ekipy', null, UZ.c)).j.find(c => c.id === crew.id), { leader: 'A' }, { leader: 'B' }, UZ.c],
        ['instalator', 'd1/instalatorzy/' + inst.id, async () => (await call('d1/ekipy', null, UZ.c)).j.flatMap(c => c.installers).find(i => i.id === inst.id), { phone: '1' }, { phone: '2' }, UZ.c],
        ['lokal', 'd1/lokale/' + unit.id, async () => (await call('d1/budynki/' + B2.id + '/lokale', null, UZ.c)).j.find(u => u.id === unit.id), { number: 'W' + sfx2, notes: 'A' }, { number: 'W' + sfx2, notes: 'B' }, UZ.c],
        ['zadanie', 'tasks/' + task.id, async () => (await call('tasks', null, UZ.c)).j.find(t => t.id === task.id), { title: '[T-AUD] Zadanie A' }, { title: '[T-AUD] Zadanie B' }, UZ.c],
        ['dostawca', 'magazyn/dostawcy/' + sup.id, async () => (await call('magazyn/dostawcy', null, MG.c)).j.find(x => x.id === sup.id), { name: '[T-AUD] Dostawca A' }, { name: '[T-AUD] Dostawca B' }, MG.c],
        ['pozycja magazynowa', 'magazyn/pozycje/' + IT.id, async () => (await call('magazyn/pozycje/' + IT.id, null, MG.c)).j, { location: 'A1' }, { location: 'B1' }, MG.c],
        ['magazyn', 'magazyn/magazyny/' + W.id, async () => (await call('magazyn/magazyny', null, MG.c)).j.find(x => x.id === W.id), { name: W.name }, { name: W.name }, MG.c],
        ['kontrakt', 'd1/projekty/' + kt.id, async () => (await call('d1/projekty/' + kt.id, null, KR.c)).j, { title: '[T-AUD] Kontrakt A' }, { title: '[T-AUD] Kontrakt B' }, KR.c],
        ['pracownik (kartoteka)', 'pracownicy/' + UZ.id, async () => (await call('pracownicy', null, AD.c)).j.rows.find(x => x.id === UZ.id), { position: 'A' }, { position: 'B' }, AD.c],
        ['konto', 'konta/' + MG.id, async () => (await call('konta', null, AD.c)).j.find(x => x.id === MG.id), { phone: '111' }, { phone: '222' }, AD.c],
      ];
      for (const [label, url, load, bodyA, bodyB, who] of cases) {
        const seen = (await load()).updated_at;
        ok(!!seen, label + ': formularz dostaje wersję wpisu');
        eq((await call(url, { ...bodyA, updated_at: seen }, who, url.startsWith('tasks') ? 'PATCH' : 'PATCH')).s, 200, label + ': zapis z aktualnej wersji');
        r = await call(url, { ...bodyB, updated_at: seen }, who, 'PATCH');
        ok(r.s === 409 && /zmienił/.test(r.j.error), label + ': zapis ze starej wersji – 409 zamiast nadpisania');
      }
      const before = (await pool.query('SELECT updated_at FROM stock_items WHERE id = $1', [IT.id])).rows[0].updated_at;
      await call('magazyn/dokumenty', { kind: 'PZ', warehouse_id: W.id, lines: [{ item_id: IT.id, qty: 1, unit_cost: 12 }] }, MG.c);
      ok((await pool.query('SELECT updated_at FROM stock_items WHERE id = $1', [IT.id])).rows[0].updated_at > before, 'zmiana systemowa (przyjęcie PZ) też zmienia wersję pozycji');
    }

    // ---------- N6: długie listy – „Pokazano X z Y” (total_count) i większa porcja na żądanie ----------
    for (const u of ['klienci', 'd1/budynki', 'polisy', 'magazyn/dokumenty', 'magazyn/pozycje', 'zakupy', 'tasks', 'czesci/zamowienia']) {
      const who = ['polisy', 'czesci/zamowienia', 'klienci', 'd1/budynki', 'tasks'].includes(u) ? AD.c : MG.c;
      const one = await call(u + '?limit=1', null, who);
      ok(one.s === 200 && one.j.length <= 1 && (one.j.length === 0 || Number.isInteger(one.j[0].total_count)), u + ': porcja z limitem i liczbą wszystkich wyników');
    }
    r = await call('klienci?limit=1', null, AD.c); ok(r.j[0].total_count >= 2, 'CRM: lista wie, że wyników jest więcej niż pokazano');
    r = await call('finanse?limit=1', null, AD.c); ok(r.s === 200 && r.j.length === 1 && r.j[0].total_count >= 3, 'Finance Intelligence: porcja i suma wyników');
    eq((await call('klienci?limit=999999', null, AD.c)).s, 200, 'limit z górną granicą (bez błędu)');

    // ---------- wylogowanie wyłącza push tej osoby na tym urządzeniu (tylko tym) ----------
    const lg = await raw('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'taud.kierownik', password: PASS }) });
    const K2 = (lg.headers.get('set-cookie') || '').split(';')[0], ep = n => 'https://push.example.test/taud-' + PORT + '-' + n, pk = { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) };
    for (const n of ['a', 'b']) eq((await call('powiadomienia/push', { endpoint: ep(n), keys: pk }, K2)).s, 201, 'urządzenie z push');
    ok((await call('powiadomienia/ustawienia', null, K2)).j.devices.some(d => d.endpoint === ep('a')), 'aplikacja wie, które urządzenie jest włączone na koncie');
    r = await call('logout', { push_endpoint: ep('b') }, UZ.c); ok(r.s === 200 && r.j.push === false, 'cudzego urządzenia wylogowanie nie wypisuje');
    r = await call('logout', { push_endpoint: ep('a') }, K2); ok(r.s === 200 && r.j.push === true, 'wylogowanie wypisuje to urządzenie');
    eq((await pool.query('SELECT string_agg(endpoint, $2) e FROM push_subscriptions WHERE user_id = $1', [KR.id, ','])).rows[0].e, ep('b'), 'inne urządzenia osoby zostają');
    eq((await call('me', null, K2)).s, 401, 'sesja zakończona');

    console.log(`OK – testy poprawek po audycie: ${passed} sprawdzeń.`);
  } catch (e) { console.error('BŁĄD:', e.message); console.error(e.stack.split('\n').slice(1, 3).join('\n')); process.exitCode = 1; }
  finally {
    // sprzątanie danych roboczych (kolejność: zależne rekordy najpierw)
    const q = (sql, p) => pool.query(sql, p).catch(e => console.error('sprzątanie:', e.message));
    await q(`UPDATE part_order_lines SET reservation_id = NULL WHERE order_id IN (SELECT id FROM part_orders WHERE created_by = ANY($1::uuid[]))`, [users]);
    await q('DELETE FROM stock_reservations WHERE created_by = ANY($1::uuid[])', [users]);
    await q('DELETE FROM part_orders WHERE created_by = ANY($1::uuid[])', [users]);
    await q('DELETE FROM finance WHERE id = ANY($1::uuid[])', [T.finance]);
    await q('DELETE FROM purchase_orders WHERE id = ANY($1::uuid[]) OR supplier_id = ANY($2::uuid[])', [T.pos, T.suppliers]);
    await q('DELETE FROM stock_reservations WHERE item_id = ANY($1::uuid[])', [T.items]);
    await q('DELETE FROM stock_moves WHERE item_id = ANY($1::uuid[])', [T.items]);
    await q('DELETE FROM stock_docs d WHERE NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.doc_id = d.id) AND d.created_by = ANY($1::uuid[])', [users]);
    await q('DELETE FROM stock_levels WHERE item_id = ANY($1::uuid[])', [T.items]);
    await q('DELETE FROM stock_items WHERE id = ANY($1::uuid[])', [T.items]);
    await q('DELETE FROM suppliers WHERE id = ANY($1::uuid[])', [T.suppliers]);
    await q('DELETE FROM notifications WHERE related_type = $1 AND related_id = ANY($2::uuid[])', ['policy', T.policies]);
    await q('UPDATE policies SET renewed_by = NULL, previous_id = NULL WHERE id = ANY($1::uuid[])', [T.policies]);
    await q('DELETE FROM policies WHERE id = ANY($1::uuid[])', [T.policies]);
    await q(`DELETE FROM documents WHERE related_type = 'policy' AND related_id = ANY($1::uuid[])`, [T.policies]);
    await q(`UPDATE service_orders SET protocol_document_id = NULL WHERE id = ANY($1::uuid[])`, [T.orders || []]);
    await q(`DELETE FROM documents WHERE related_type = 'service_order' AND related_id = ANY($1::uuid[])`, [T.orders || []]);
    await q('DELETE FROM service_orders WHERE id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])', [T.orders || [], T.buildings]);
    await q('DELETE FROM complaints WHERE id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])', [T.complaints || [], T.buildings]);
    await q('DELETE FROM reading_schedules WHERE building_id = ANY($1::uuid[])', [T.buildings]);
    await q('DELETE FROM devices WHERE building_id = ANY($1::uuid[])', [T.buildings]);
    await q('DELETE FROM installations WHERE id = ANY($1::uuid[]) OR building_id = ANY($2::uuid[])', [T.installations, T.buildings]);
    await q('DELETE FROM projects WHERE id = ANY($1::uuid[])', [T.projects || []]);
    await q('DELETE FROM equipment WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])', [T.equipment || [], users]);
    await q('UPDATE installers SET user_id = NULL WHERE user_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM installers WHERE crew_id = ANY($1::uuid[]) OR id = ANY($2::uuid[])', [T.crews, T.workers || []]);
    await q('DELETE FROM crews WHERE id = ANY($1::uuid[])', [T.crews]);
    await q('DELETE FROM units WHERE building_id = ANY($1::uuid[])', [T.buildings]);
    await q('DELETE FROM buildings WHERE id = ANY($1::uuid[])', [T.buildings]);
    await q('DELETE FROM customers WHERE id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])', [T.customers, users]);
    await q('DELETE FROM notifications WHERE user_id = ANY($1::uuid[])', [users]);
    await q(`DELETE FROM notifications WHERE kind = 'czat.komunikat' AND title LIKE 'Komunikat: [T-AUD]%'`);
    await q(`DELETE FROM notifications WHERE related_type = 'approval' AND related_id IN (SELECT id FROM approvals WHERE requested_by_type = 'user' AND requested_by = ANY($1::text[]))`, [users]);
    await q(`DELETE FROM approvals WHERE requested_by_type = 'user' AND requested_by = ANY($1::text[])`, [users]);
    await q(`DELETE FROM chat_rooms WHERE kind = 'grupa' AND (created_by = ANY($1::uuid[]) OR name LIKE '[T-AUD]%')`, [users]);
    await q('DELETE FROM chat_messages WHERE sender_id = ANY($1::uuid[]) OR recipient_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM tasks WHERE created_by = ANY($1::uuid[])', [users]);
    await q('DELETE FROM sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await restoreFlags();
    srv.kill(); await pool.end();
  }
})();
