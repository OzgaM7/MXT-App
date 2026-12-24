// Test interfejsu ERP w przeglądarce (Playwright): uruchamia serwer na losowym porcie, zakłada własne konta i dane [T-UI],
// przechodzi przez procesy z formularzy (zamówienie części → rezerwacja → WZ → faktura → zwrot → zapłata; propozycja zakupu
// → zamówienie → przyjęcie PZ → zapłata zobowiązania; eksport XLSX; pulpit właściciela), klika wszystkie zakładki modułów ERP
// (bez błędów JS i odpowiedzi 5xx), sprawdza widok telefonu (bez przewijania w bok) i ograniczenia ról. Na końcu sprząta dane.
// Uruchomienie: npm run test:ui (wymaga Playwright z przeglądarką Chromium; bez niego test jest pomijany).
'use strict';
const { spawn } = require('child_process'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch (e) { console.log('POMINIĘTO: brak modułu playwright (test interfejsu wymaga Playwright i Chromium).'); process.exit(0); }

let passed = 0;
const fails = [], errs = [];
const ok = (c, m) => { if (c) passed++; else fails.push(m); };

(async () => {
  const PORT = require('./_setup').testPort(7600, 300), BASE = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, UKRYTE_MODULY: 'czesci,ghost', PORT, WORKERS: '0', MXT_SECRET_KEY: 'klucz-testowy-0123456789-abcdefghijkl' }, stdio: ['ignore', 'ignore', 'inherit'] });
  // Druga instancja z pokazanymi modułami odłożonymi na później: proces sprzedaży części z interfejsu ma działać także po ich włączeniu.
  const PORT2 = require('./_setup').testPort(7900, 90), FULL = 'http://localhost:' + PORT2;
  const srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, UKRYTE_MODULY: '', PORT: PORT2, WORKERS: '0' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const call = async (p, body, cookie, method) => {
    const r = await fetch(BASE + '/api/' + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status >= 400) throw new Error(`${p}: ${r.status} ${j.error || ''}`);
    return j;
  };
  const restoreFlags = await require('./_setup').relaxPasswordFlags(pool);
  const users = [], PASS = 'Ui-Test-2026x', tag = Date.now().toString().slice(-6), T = { items: [], suppliers: [], customers: [], buildings: [], crews: [] };
  let browser;
  try {
    for (const b of [BASE, FULL]) for (let i = 0; i < 80; i++) { try { await fetch(b + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mk = async (login, role) => {
      users.push((await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1, $2, $3, $4, false) RETURNING id`, [login, hash, role, '[T-UI] ' + login])).rows[0].id);
      const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password: PASS }) });
      return (r.headers.get('set-cookie') || '').split(';')[0];
    };
    const AC = await mk('tui.admin' + tag, 'administrator');
    await mk('tui.magazyn' + tag, 'magazynier');
    await mk('tui.prac' + tag, 'monter');   // pracownik do edycji i wyłączenia z interfejsu

    // ---------- dane robocze przez API ----------
    const W = (await call('magazyn/magazyny', null, AC)).find(w => w.code === 'MAG');
    const SUP = await call('magazyn/dostawcy', { name: '[T-UI] Hurtownia ' + tag, payment_days: 14 }, AC); T.suppliers.push(SUP.id);
    const I1 = await call('magazyn/pozycje', { sku: 'TUI-KL-' + tag, name: '[T-UI] Klocki hamulcowe', kind: 'czesc', department_id: 'sprzedaz-czesci-i-eksport', manufacturer: 'Bosch',
      catalog_no: 'TUI ' + tag, replacement_nos: 'ZAM' + tag, sale_price: 180, purchase_price: 100, min_qty: 3, supplier_id: SUP.id }, AC); T.items.push(I1.id);
    const I2 = await call('magazyn/pozycje', { sku: 'TUI-FO-' + tag, name: '[T-UI] Filtr oleju', kind: 'czesc', department_id: 'sprzedaz-czesci-i-eksport', sale_price: 45, purchase_price: 25, min_qty: 20, supplier_id: SUP.id }, AC); T.items.push(I2.id);
    await call('magazyn/dokumenty', { kind: 'PZ', warehouse_id: W.id, supplier_id: SUP.id, lines: [{ item_id: I1.id, qty: 10, unit_cost: 100 }, { item_id: I2.id, qty: 5, unit_cost: 25 }] }, AC);
    const CUST = await call('klienci', { kind: 'firma', name: '[T-UI] Warsztat ' + tag }, AC); T.customers.push(CUST.id);

    browser = await chromium.launch();
    const watch = (pg, who) => {
      pg.on('pageerror', e => errs.push(`${who}: ${e.message}`));
      pg.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`${who}: HTTP ${r.status()} ${r.url().replace(BASE, '')}`); });
    };
    // Po zalogowaniu czekamy na pasek użytkownika (przycisk Menu) – zmiana adresu w aplikacji jednostronicowej bywa wcześniejsza niż oczekiwanie.
    const login = async (pg, l) => {
      await pg.goto(BASE + '/'); await pg.waitForSelector('#login-submit');
      await pg.fill('#login', l); await pg.fill('#password', PASS); await pg.click('#login-submit');
      await pg.waitForSelector('#menu-toggle', { state: 'visible', timeout: 20000 });
    };
    const p = await (await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true })).newPage();
    watch(p, 'komputer'); await login(p, 'tui.admin' + tag);
    const modal = () => p.textContent('#modal-box');
    const flat = s => (s || '').replace(/\s/g, '');

    // ---------- sprzedaż części: pełny proces z formularzy ----------
    await p.goto(FULL + '/dzial/sprzedaz-czesci-i-eksport'); await p.waitForSelector('#zf');
    await p.click('#zo-new'); await p.waitForSelector('#oc-q');
    await p.fill('#oc-q', 'Warsztat ' + tag); await p.waitForSelector('#oc-res [data-cid]'); await p.click('#oc-res [data-cid]');
    ok((await p.$$eval('#modal-box .is-line', l => l.filter(x => !x.hidden).length)) === 1, 'nowe zamówienie: jeden wiersz na początek');
    await p.selectOption('#ol-i0', I1.id); await p.fill('#ol-q0', '2'); await p.fill('#ol-d0', '10');
    await p.selectOption('#ol-i1', I2.id); await p.fill('#ol-q1', '3');
    ok(flat(await p.textContent('#oc-sum')) === '459,00zł', 'suma zamówienia w formularzu: 2 × 180 − 10% + 3 × 45 = 459 zł');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.fill('#zq', 'Warsztat ' + tag); await p.press('#zq', 'Enter'); await p.waitForSelector('tbody [data-o]');
    await p.click('tbody [data-o]'); await p.waitForSelector('[data-a="confirm"]');
    await p.click('[data-a="confirm"]'); await p.waitForSelector('[data-a="issue"]');
    ok((await call('magazyn/pozycje/' + I1.id, null, AC)).reserved == 2, 'potwierdzenie rezerwuje towar');
    await p.click('[data-a="issue"]'); await p.waitForSelector('[data-a="invoice"]');
    ok(flat(await modal()).includes('275,00zł') && flat(await modal()).includes('184,00zł'), 'po wydaniu: koszt 275 zł, marża 184 zł');
    await p.click('[data-a="invoice"]'); await p.waitForSelector('#iv-n'); await p.fill('#iv-n', 'FV/TUI/' + tag); await p.click('#modal-box [type=submit]'); await p.waitForSelector('[data-a="paid"]');
    ok((await modal()).includes('nieopłacona'), 'faktura zapisana jako nieopłacona');
    await p.click('[data-a="return"]'); await p.waitForSelector('#rt-r');
    await p.fill('#modal-box input[name^="q:"] >> nth=0', '1'); await p.fill('#rt-r', 'Za dużo zamówione'); await p.click('#modal-box [type=submit]');
    await p.waitForSelector('#modal-box h3:has-text("Zwroty")');
    ok(true, 'zwrot przyjęty');
    await p.click('[data-a="paid"]'); await p.waitForSelector('#pd-d'); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal-box :text("zapłacona")');
    ok(true, 'zapłata zapisana');
    await p.keyboard.press('Escape');

    // ---------- produkty, analityka, wyszukiwanie ----------
    await p.goto(FULL + '/dzial/sprzedaz-czesci-i-eksport?tab=produkty'); await p.waitForSelector('#prf');
    await p.fill('#prq', 'ZAM' + tag); await p.press('#prq', 'Enter'); await p.waitForLoadState('networkidle');
    ok((await p.textContent('.mod-body')).includes('44,44%'), 'produkty: wyszukiwanie po zamienniku i marża 44,44%');
    await p.goto(FULL + '/dzial/sprzedaz-czesci-i-eksport?tab=analityka'); await p.waitForSelector('#anf'); await p.waitForLoadState('networkidle');
    ok((await p.textContent('.mod-body')).includes('[T-UI] Klocki'), 'analityka: produkt wśród najlepiej sprzedających się');

    // ---------- zakupy: propozycja z minimów → zamówienie → przyjęcie ----------
    await p.goto(BASE + '/magazyn?tab=zakupy'); await p.waitForSelector('#po-prop');
    await p.click('#po-prop'); await p.waitForSelector(`tbody tr:has-text("Hurtownia ${tag}") [data-po]`);
    await p.click(`tbody tr:has-text("Hurtownia ${tag}") [data-po]`); await p.waitForSelector('[data-a="order"]');
    await p.click('[data-a="order"]'); await p.waitForSelector('[data-a="receive"]');
    await p.click('[data-a="receive"]'); await p.waitForSelector('#rc-f'); await p.fill('#rc-f', 'FV/TUI/Z/' + tag); await p.click('#modal-box [type=submit]');
    await p.waitForSelector('#modal-box h3:has-text("Przyjęcia (PZ)")');
    ok(true, 'propozycja, zamówienie i przyjęcie dostawy');
    await p.keyboard.press('Escape');

    // ---------- finanse firmy ----------
    await p.goto(BASE + '/finanse?tab=zobowiazania'); await p.waitForSelector(`tbody tr:has-text("FV/TUI/Z/${tag}") [data-pay]`);
    await p.click(`tbody tr:has-text("FV/TUI/Z/${tag}") [data-pay]`); await p.waitForSelector('#pay-d'); await p.click('#modal-box [type=submit]');
    await p.waitForSelector(`tbody tr:has-text("FV/TUI/Z/${tag}")`, { state: 'detached' });
    ok(true, 'zapłata zobowiązania znika z listy');
    await p.goto(BASE + '/finanse'); await p.waitForSelector('.fin-note');
    ok((await p.textContent('.fin-note')).includes('nie jest przychodem MXT'), 'wyniki: kwota polis oznaczona jako nie-przychód');
    await p.goto(BASE + '/finanse?tab=eksport'); await p.waitForSelector('a[href^="/api/finanse-erp/eksport"]');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('a[href^="/api/finanse-erp/eksport"]')]);
    ok(/\.xlsx$/.test(dl.suggestedFilename()), 'eksport dla księgowości: plik XLSX');

    // ---------- pulpit właściciela ----------
    await p.goto(BASE + '/pulpit-wlasciciela'); await p.waitForSelector('.ow-stat');
    ok((await p.$$('.ow-stat')).length === 11, 'wyniki firmy: kafelki montaży i serwisów oraz polis');
    await p.click('[data-pp="rok"]'); await p.waitForSelector('[data-pp="rok"][aria-pressed="true"]'); ok(true, 'filtr okresu');

    // ---------- CRM: edycja z listy, archiwum, usuwanie (zgłoszenie: „nie mogę edytować i kasować klientów”) ----------
    const C0 = await call('klienci', { kind: 'firma', name: '[T-UI] Do usunięcia ' + tag }, AC); T.customers.push(C0.id);
    await p.goto(BASE + '/crm'); await p.waitForSelector('#crm-f');
    await p.fill('#crm-f input[name=q]', tag); await p.press('#crm-q', 'Enter'); await p.waitForSelector(`tbody tr:has-text("Warsztat ${tag}") [data-cedit]`);
    await p.click(`tbody tr:has-text("Warsztat ${tag}") [data-cedit]`); await p.waitForSelector('#c-name');
    await p.fill('#c-name', '[T-UI] Warsztat ' + tag + ' – edycja'); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`tbody :text("Warsztat ${tag} – edycja")`);
    ok(true, 'CRM: „Edytuj” w wierszu listy zapisuje zmianę klienta');
    await p.click('table.table thead th:has-text("Klient")');
    ok(await p.getAttribute('table.table thead th:has-text("Klient")', 'aria-sort') === 'ascending', 'tabela sortuje się po kliknięciu nagłówka');
    await p.click(`tbody tr:has-text("Warsztat ${tag}") [data-cust] >> nth=0`); await p.waitForSelector('#cc-del');
    ok(!!(await p.$('#cc-arch')) && !!(await p.$('#cc-anon')), 'karta klienta: Archiwizuj, Usuń, Anonimizuj');
    await p.click('#cc-del'); await p.waitForSelector('#toast:has-text("ma historię")');
    ok(true, 'klient z historią (zamówienia): komunikat zamiast usunięcia');
    await p.keyboard.press('Escape'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.click(`tbody tr:has-text("Do usunięcia ${tag}") [data-cust] >> nth=0`); await p.waitForSelector('#cc-del');
    await p.click('#cc-del'); await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`tbody tr:has-text("Do usunięcia ${tag}")`, { state: 'detached' });
    ok(!(await pool.query('SELECT 1 FROM customers WHERE id = $1', [C0.id])).rows.length, 'klient bez historii usunięty z interfejsu');

    // ---------- Pracownicy: jedna karta osoby – edycja, wyłączenie konta, usunięcie ----------
    const shut = async () => { await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger'); await p.waitForSelector('#modal', { state: 'hidden' }); };
    await p.goto(BASE + '/pracownicy'); await p.click(`tbody tr:has-text("tui.prac${tag}") [data-e]`); await p.waitForSelector('#e-tog');
    await p.fill('#w-n', '[T-UI] Jan Edytowany ' + tag); await p.fill('#e-r', '41.5'); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`tbody :text("Jan Edytowany ${tag}")`);
    ok((await pool.query('SELECT hourly_rate::float AS r FROM users WHERE login = $1', ['tui.prac' + tag])).rows[0].r === 41.5, 'Pracownicy: jeden zapis zmienia nazwisko konta i dane kadrowe');
    await p.click(`tbody tr:has-text("Jan Edytowany ${tag}") [data-e]`); await p.waitForSelector('#e-tog'); await p.click('#e-tog'); await p.waitForSelector('#modal-box .btn-danger'); await shut();
    await p.waitForSelector(`tbody tr:has-text("Jan Edytowany ${tag}")`, { state: 'detached' });
    ok(true, 'wyłączone konto znika z listy (domyślnie tylko aktywne)');
    await p.check('#e-off'); await p.waitForSelector(`tbody tr.row-off:has-text("Jan Edytowany ${tag}")`);
    ok(true, '„Pokaż nieaktywnych” pokazuje wyłączone konto');
    await p.click(`tbody tr:has-text("Jan Edytowany ${tag}") [data-e]`); await p.waitForSelector('#e-del'); await p.click('#e-del'); await p.waitForSelector('#modal-box .btn-danger:has-text("Usuń konto")'); await shut();
    await p.waitForSelector(`tbody tr:has-text("Jan Edytowany ${tag}"):has-text("bez konta")`);
    ok(!(await pool.query('SELECT 1 FROM users WHERE login = $1', ['tui.prac' + tag])).rows.length, 'konto bez historii usunięte, osoba zostaje na liście bez konta');
    await p.click(`tbody tr:has-text("Jan Edytowany ${tag}") [data-e]`); await p.click('#modal-box [data-usun^="d1/instalatorzy/"]'); await shut();
    await p.waitForSelector(`tbody tr:has-text("Jan Edytowany ${tag}")`, { state: 'detached' }); ok(true, 'osoba bez historii usunięta');

    // ---------- Harmonogram: usuwanie montażu wpisanego przez pomyłkę (zgłoszenie: „nie mogę usunąć montażu”) ----------
    const BLD = await call('d1/budynki', { name: '[T-UI] Blok ' + tag, address: 'ul. Interfejsowa ' + tag, city: 'Test', potwierdz_duplikat: true }, AC); T.buildings.push(BLD.id);
    const MON = await call('d1/montaze', { building_id: BLD.id, planned_date: require('./_setup').warsawDay(2) }, AC);
    // Widok uproszczony: wiersz otwiera montaż, usuwanie i status – w oknie montażu.
    await p.goto(BASE + '/dzial/podzielniki-i-montaze'); await p.waitForSelector(`.hs-main[data-ie="${MON.id}"]`);
    ok(!(await p.$('.hm-kpis')) && !(await p.$('.hm-attn')) && !(await p.$('.hm-crews')) && (await p.$$('.hs-chip')).length === 4, 'harmonogram uproszczony: bez kafelków i paneli, 4 filtry');
    await p.click(`.hs-main[data-ie="${MON.id}"]`); await p.waitForSelector('#i-st'); await p.selectOption('#i-st', 'w_toku');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`.hs-row.hs-w_toku .hs-main[data-ie="${MON.id}"]`);
    ok((await pool.query('SELECT status FROM installations WHERE id = $1', [MON.id])).rows[0].status === 'w_toku', 'status zmieniany w oknie montażu');
    await p.click(`.hs-main[data-ie="${MON.id}"]`); await p.waitForSelector('#i-del'); await p.click('#i-del');
    await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`[data-ie="${MON.id}"]`, { state: 'detached' });
    ok(!(await pool.query('SELECT 1 FROM installations WHERE id = $1', [MON.id])).rows.length, 'harmonogram: montaż bez historii usunięty z okna montażu');
    await p.click('[data-fl="bez"]'); await p.waitForSelector('[data-fl="bez"].hs-on');
    await p.click('.hs-views [data-v="kalendarz"]'); await p.waitForSelector('.hm-month'); ok(true, 'filtr „Bez pracowników” i widok kalendarza');
    await p.click('.hs-views [data-v="lista"]'); await p.waitForSelector('.hs-chips'); await p.click('[data-fl="nadchodzace"]');
    const MON2 = await call('d1/montaze', { building_id: BLD.id, planned_date: require('./_setup').warsawDay(3) }, AC);
    await p.goto(BASE + '/dzial/podzielniki-i-montaze'); await p.waitForSelector(`.hs-main[data-ie="${MON2.id}"]`);
    await p.click(`.hs-main[data-ie="${MON2.id}"]`); await p.waitForSelector('#i-del'); await p.click('#i-del');
    await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger'); await p.waitForSelector('#modal', { state: 'hidden' });
    ok(!(await pool.query('SELECT 1 FROM installations WHERE id = $1', [MON2.id])).rows.length, 'okno edycji montażu: „Usuń montaż”');

    // ---------- Pracownicy: dodanie (dane + funkcje Monter / Serwisant, opcjonalnie od razu konto), edycja, usunięcie ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=ekipy'); await p.waitForSelector('#w-new');
    ok(new URL(p.url()).pathname === '/pracownicy', 'dawna zakładka działu „Pracownicy” → jedna lista osób');
    await p.click('#w-new'); await p.waitForSelector('#w-n');
    ok((await p.$$eval('#modal-box [name]', x => x.filter(y => !y.closest('[hidden]')).map(y => y.name).join(','))) === 'name,phone,email,position,department_id,is_monter,is_serwisant,acc', 'formularz osoby: dane, funkcje Monter / Serwisant, konto');
    await p.check('#modal-box [name=is_monter]'); await p.check('#modal-box [name=is_serwisant]');
    await p.fill('#w-n', '[T-UI] Pracownik ' + tag); await p.fill('#w-s', 'Monter instalacji'); await p.fill('#w-p', '600 111 222'); await p.fill('#w-e', 'pracownik' + tag + '@example.invalid');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' }); await p.waitForSelector(`text=[T-UI] Pracownik ${tag}`);
    const WK = (await pool.query('SELECT * FROM installers WHERE name = $1', ['[T-UI] Pracownik ' + tag])).rows[0];
    ok(WK && WK.is_monter && WK.is_serwisant && WK.position === 'Monter instalacji' && WK.email === 'pracownik' + tag + '@example.invalid' && WK.department_id === 'podzielniki-i-montaze' && !WK.user_id, 'osoba zapisana z działem, stanowiskiem i e-mailem, bez konta');
    await p.click(`[data-e="${WK.id}"]`); await p.waitForSelector('#w-s'); await p.fill('#w-s', 'Brygadzista');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' }); await p.waitForSelector('td:has-text("Brygadzista")');
    ok(true, 'Pracownicy: edycja z listy');
    // osoba i konto w jednym kroku: login podpowiadany z nazwiska, hasło tymczasowe pokazane raz
    await p.click('#w-new'); await p.waitForSelector('#w-n'); await p.fill('#w-n', 'Zofia Łąka' + tag.replace(/\W/g, '')); await p.check('#w-acc');
    ok(/^z\.laka/.test(await p.inputValue('#a-login')), 'podpowiedź loginu z imienia i nazwiska'); await p.fill('#a-login', 'tui.nowa' + tag); await p.selectOption('#a-role', 'kierownik');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector(`#modal-box :text("tui.nowa${tag}")`);
    const NW = (await pool.query('SELECT u.id, u.role, u.must_change_password, w.id AS wid FROM users u JOIN installers w ON w.user_id = u.id WHERE u.login = $1', ['tui.nowa' + tag])).rows[0];
    ok(NW && NW.role === 'kierownik' && NW.must_change_password, 'nowa osoba od razu z kontem i hasłem tymczasowym'); if (NW) users.push(NW.id);
    await p.keyboard.press('Escape');
    const WK2 = await call('d1/instalatorzy', { name: '[T-UI] Do usunięcia ' + tag }, AC);
    await p.goto(BASE + '/pracownicy?p=' + WK2.id); await p.waitForSelector(`#modal-box [data-usun="d1/instalatorzy/${WK2.id}"]`);
    await p.click(`#modal-box [data-usun="d1/instalatorzy/${WK2.id}"]`); await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger');
    await p.waitForSelector(`[data-e="${WK2.id}"]`, { state: 'detached' });
    ok(!(await pool.query('SELECT 1 FROM installers WHERE id = $1', [WK2.id])).rows.length, 'Pracownicy: usunięcie osoby bez historii');

    // ---------- Dodaj montaż: firma zlecająca, osiedle, adresy, liczba budynków, pracownicy (bez kontraktu, ekipy i budynku) ----------
    const FZ = await call('klienci', { kind: 'firma', name: '[T-UI] Spółdzielnia ' + tag }, AC); T.customers.push(FZ.id);
    await p.goto(BASE + '/dzial/podzielniki-i-montaze'); await p.waitForSelector('#i-new', { state: 'attached' });
    await p.evaluate(() => document.querySelector('#i-new').click()); await p.waitForSelector('#i-cust');
    ok(!(await p.$('#modal-box [name=project_id]')) && !(await p.$('#modal-box [name=crew_id]')) && !(await p.$('#modal-box [name=building_id]')), 'formularz montażu bez kontraktu, ekipy i budynku');
    await p.selectOption('#i-cust', FZ.id); await p.fill('#i-site', '[T-UI] Osiedle ' + tag); await p.fill('#i-addr', 'Słoneczna 1\nSłoneczna 3\nLeśna 7');
    await p.fill('#i-bc', '14'); await p.fill('#i-d', require('./_setup').warsawDay(4)); await p.check(`#modal-box [name=worker][value="${WK.id}"]`);
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' }); await p.waitForSelector(`text=[T-UI] Osiedle ${tag}`);
    const MOS = (await pool.query('SELECT x.*, (SELECT array_agg(installer_id) FROM installation_workers w WHERE w.installation_id = x.id) AS ws FROM installations x WHERE site_name = $1', ['[T-UI] Osiedle ' + tag])).rows[0];
    ok(MOS && MOS.customer_id === FZ.id && MOS.buildings_count === 14 && MOS.addresses.split('\n').length === 3 && MOS.building_id === null && MOS.ws && MOS.ws[0] === WK.id, 'montaż zapisany: firma, osiedle, 3 adresy, 14 budynków, pracownik');
    ok(await p.$(`.hs-row:has-text("[T-UI] Osiedle ${tag}") .wk-chips`) !== null, 'harmonogram: pracownik przy montażu');
    // „Przydziel pracowników” w wierszu montażu bez przydziału
    const MNP = await call('d1/montaze', { customer_id: FZ.id, site_name: '[T-UI] Osiedle bez ludzi ' + tag, planned_date: require('./_setup').warsawDay(6) }, AC);
    await p.goto(BASE + '/dzial/podzielniki-i-montaze'); await p.waitForSelector(`button.hm-assign[data-iw="${MNP.id}"]`);
    await p.click(`button.hm-assign[data-iw="${MNP.id}"]`); await p.waitForSelector(`#modal-box [name=worker][value="${WK.id}"]`);
    await p.check(`#modal-box [name=worker][value="${WK.id}"]`); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`button.hm-assign[data-iw="${MNP.id}"]`, { state: 'detached' });
    ok((await pool.query('SELECT 1 FROM installation_workers WHERE installation_id = $1 AND installer_id = $2', [MNP.id, WK.id])).rows.length === 1, 'harmonogram: „Przydziel pracowników” zapisuje przydział');

    // ---------- Dział 1: bez zakładki „Budynki i lokale”; agenci AI na Pulpicie działu ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze'); await p.waitForSelector('#i-new', { state: 'attached' });
    ok(!(await p.$('text=Budynki i lokale')), 'menu działu bez „Budynki i lokale”');
    await p.waitForTimeout(300); ok(!(await p.$('.agents-strip')), 'harmonogram bez paska agentów AI');
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=pulpit'); await p.waitForSelector('.agents-strip', { timeout: 15000 });
    ok(true, 'agenci AI działu na Pulpicie działu');
    const BLC = await call('d1/budynki', { name: '[T-UI] Karta ' + tag, address: 'ul. Kartowa ' + tag, city: 'Test', potwierdz_duplikat: true }, AC); T.buildings.push(BLC.id);
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?b=' + BLC.id); await p.waitForSelector(`#modal-box :text("[T-UI] Karta ${tag}")`);
    ok(true, 'link do budynku (wyszukiwarka) otwiera kartę budynku'); await p.keyboard.press('Escape');

    // ---------- Ewidencja → Sprzęt (zamiast Urządzeń), bez Reklamacji ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=sprzet'); await p.waitForSelector('#eq-new');
    ok(!(await p.$('.ws-nav >> text=Urządzenia')) && !(await p.$('text=Reklamacje')), 'menu działu: „Sprzęt” zamiast „Urządzenia”, bez „Reklamacje”');
    await p.click('#eq-new'); await p.waitForSelector('#eq-n');
    ok((await p.$$eval('#modal-box [name]', x => x.map(y => y.name).join(','))) === 'name,installer_id,quantity,serial_no,issued_at,notes', 'formularz: nazwa, pracownik, ilość, nr, data, uwagi');
    await p.fill('#eq-n', '[T-UI] Laptop ' + tag); await p.selectOption('#eq-w', WK.id); await p.fill('#eq-s', 'INW-' + tag);
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' }); await p.waitForSelector(`text=[T-UI] Laptop ${tag}`);
    const EQ = (await pool.query('SELECT * FROM equipment WHERE name = $1', ['[T-UI] Laptop ' + tag])).rows[0];
    ok(EQ && EQ.installer_id === WK.id && EQ.serial_no === 'INW-' + tag && EQ.quantity === 1, 'sprzęt wydany wybranemu pracownikowi');
    await p.goto(BASE + '/pracownicy'); await p.waitForSelector(`[data-weq="${WK.id}"]`); await p.click(`[data-weq="${WK.id}"]`);
    await p.waitForSelector(`#eqw >> option[value="${WK.id}"]:checked`, { state: 'attached' }); await p.waitForSelector(`text=[T-UI] Laptop ${tag}`);
    ok(true, 'Pracownicy → kolumna „Sprzęt” otwiera sprzęt pracownika');
    await p.click(`[data-eq="${EQ.id}"].linkish`); await p.waitForSelector(`#modal-box [data-usun="d1/sprzet/${EQ.id}"]`);
    await p.click(`#modal-box [data-usun="d1/sprzet/${EQ.id}"]`); await p.waitForSelector('#modal-box .btn-danger'); await p.click('#modal-box .btn-danger');
    await p.waitForSelector(`[data-eq="${EQ.id}"]`, { state: 'detached' });
    ok(!(await pool.query('SELECT 1 FROM equipment WHERE id = $1', [EQ.id])).rows.length, 'sprzęt usunięty przyciskiem „Usuń”');

    // ---------- Klienci: dawna zakładka działu prowadzi do jednej listy ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=klienci'); await p.waitForSelector('#crm-f');
    ok(new URL(p.url()).pathname === '/crm' && await p.$('#crm-new') !== null, 'dawna zakładka „Klienci” → Klienci');
    await p.evaluate(() => document.querySelector('#crm-new').click()); await p.waitForSelector('#c-name');
    await p.fill('#c-name', '[T-UI] Klient działu ' + tag); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`[data-cust]:has-text("[T-UI] Klient działu ${tag}")`);
    const KD = (await pool.query('SELECT id, departments FROM customers WHERE name = $1', ['[T-UI] Klient działu ' + tag])).rows[0]; if (KD) T.customers.push(KD.id);
    ok(!!KD, 'klient dodany');
    await p.click(`[data-cust].linkish:has-text("[T-UI] Klient działu ${tag}")`); await p.waitForSelector('#cc-note'); await p.keyboard.press('Escape');
    ok(true, 'karta klienta otwiera się z listy');

    // ---------- Serwisy: 5 statusów, krótki formularz, serwisant z listy Pracownicy ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=serwisy'); await p.waitForSelector('.hs-chips [data-view="do_przydzielenia"]');
    ok((await p.$$eval('.hs-chips [data-view]', x => x.map(y => y.dataset.view).join(','))) === 'aktywne,do_przydzielenia,zaplanowane,wykonane,rozliczone,anulowane', 'serwisy: Otwarte + 5 statusów');
    ok(!(await p.$('.kpis')), 'serwisy: bez kafelków');
    await p.evaluate(() => document.querySelector('#s-new').click()); await p.waitForSelector('#o-cl');
    ok((await p.$$eval('#modal-box [name]', x => x.filter(y => !y.closest('details')).map(y => y.name).join(','))) === 'customer_id,client_name,address,contact_phone,description,pilne,worker_id,planned_date', 'formularz: zleceniodawca, osoba pod adresem, adres, telefon, opis, pilne, serwisant');
    await p.fill('#o-cl', 'x'); await p.fill('#o-a', 'y'); await p.fill('#o-d', 'zzz'); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal-box .form-error:not([hidden])');
    ok(/zleceniodawc/.test(await p.textContent('#modal-box .form-error')), 'bez zleceniodawcy – komunikat, zlecenie nie zapisane');
    await p.selectOption('#o-cust', FZ.id); await p.fill('#o-cl', '[T-UI] Serwis prosty ' + tag); await p.fill('#o-a', 'Krótka 1/2, Test ' + tag); await p.fill('#o-cp', '600 700 800'); await p.fill('#o-d', '[T-UI] nie działa podzielnik');
    await p.check('#modal-box [name=pilne]'); await p.selectOption('#o-t', WK.id); await p.waitForSelector('#o-pdw:not([hidden])');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    const SO = (await pool.query('SELECT * FROM service_orders WHERE client_name = $1', ['[T-UI] Serwis prosty ' + tag])).rows[0];
    ok(SO && SO.customer_id === FZ.id && SO.contact_name === '[T-UI] Serwis prosty ' + tag && SO.worker_id === WK.id && SO.priority === 'pilny' && SO.address === 'Krótka 1/2, Test ' + tag && SO.status === 'przypisane', 'zlecenie przyjęte i przydzielone pracownikowi (pilne)');
    await p.click('[data-view="zaplanowane"]'); await p.waitForSelector(`td:has-text("[T-UI] Serwis prosty ${tag}")`);
    ok(true, 'zlecenie widoczne w „Zaplanowane”');

    // ---------- Magazyn → Nowa pozycja: tylko nazwa, dział, ilość sztuk, cena zakupu netto, opis ----------
    await p.goto(BASE + '/magazyn'); await p.waitForSelector('#it-new'); await p.click('#it-new'); await p.waitForSelector('#if-n');
    ok((await p.$$eval('#modal-box input, #modal-box select, #modal-box textarea', x => x.map(y => y.name).join(','))) === 'name,dept,qty,purchase_price,description', 'nowa pozycja: nazwa, dział, ilość, cena zakupu netto, opis');
    await p.fill('#if-n', '[T-UI] Pozycja ' + tag); await p.selectOption('#if-d', 'podzielniki-i-montaze'); await p.fill('#if-q', '7'); await p.fill('#if-pp', '4.5'); await p.fill('#if-o', 'Opis ' + tag);
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    const NI = (await pool.query(`SELECT i.*, (SELECT sum(qty)::float FROM stock_levels l WHERE l.item_id = i.id) AS q FROM stock_items i WHERE name = $1`, ['[T-UI] Pozycja ' + tag])).rows[0];
    if (NI) T.items.push(NI.id);
    ok(NI && /^POZ-\d{5}$/.test(NI.sku) && NI.q === 7 && Number(NI.purchase_price) === 4.5 && NI.description === 'Opis ' + tag && NI.department_id === 'podzielniki-i-montaze', 'nowa pozycja zapisana: indeks automatyczny, 7 szt. na stanie');

    // ---------- Wszystkie zlecenia: „Dodaj zlecenie” – montaż, serwis albo odczyt z jednego miejsca ----------
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=zlecenia'); await p.waitForSelector('#zl-new');
    await p.click('#zl-new'); await p.waitForSelector('[data-new="serwis"]');
    ok((await p.$$eval('[data-new]', x => x.map(y => y.dataset.new).join(','))) === 'montaz,serwis,odczyt', 'Dodaj zlecenie: wybór montaż / serwis / odczyt');
    await p.click('[data-new="montaz"]'); await p.waitForSelector('#i-cust'); ok(true, 'Dodaj zlecenie → formularz montażu (firma zlecająca)');
    await p.keyboard.press('Escape'); await p.click('#zl-new'); await p.click('[data-new="odczyt"]'); await p.waitForSelector('#modal-box #o-b'); ok(true, 'Dodaj zlecenie → formularz obiektu odczytów');
    await p.keyboard.press('Escape'); await p.click('#zl-new'); await p.click('[data-new="serwis"]'); await p.waitForSelector('#o-cl');
    await p.selectOption('#o-cust', FZ.id); await p.fill('#o-cl', '[T-UI] Klient serwisu ' + tag); await p.fill('#o-a', 'ul. Serwisowa ' + tag); await p.fill('#o-d', '[T-UI] Wymiana podzielnika ' + tag);
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(`text=ul. Serwisowa ${tag}`);
    ok(true, 'Dodaj zlecenie → serwis zapisany i widoczny w rejestrze');

    // ---------- Asystent AI: pytanie ze Start, odpowiedź, rozmowa zostaje po odświeżeniu i znika po „Nowa rozmowa” ----------
    await p.goto(BASE + '/start'); await p.fill('#st-q', 'Pokaż moje zadania'); await p.click('#st-ask button'); await p.waitForSelector('.pm-a .cz-bubble');
    const an = await p.textContent('.pm-a .cz-bubble'); ok(/Do zrobienia/.test(an) && !/q=/.test(p.url()), `pytanie ze Start → odpowiedź asystenta (${an.slice(0, 80)}; ${p.url()})`);
    await p.reload(); await p.waitForSelector('.pm-a .cz-bubble'); ok((await p.$$('.cz-mine')).length === 1, 'po odświeżeniu rozmowa zostaje, pytanie nie wysyła się drugi raz');
    await p.fill('#pm-text', 'dodaj klienta: [T-UI] Plan ' + tag); await p.click('#pm-form [type=submit]'); await p.waitForSelector('.pl [data-plok]');
    ok(!(await pool.query(`SELECT 1 FROM customers WHERE name = $1`, ['[T-UI] Plan ' + tag])).rows.length, 'plan asystenta: przed zatwierdzeniem nic nie zapisano');
    await p.click('.pl [data-plok]'); await p.waitForSelector('.pl-gotowe'); ok((await pool.query(`DELETE FROM customers WHERE name = $1`, ['[T-UI] Plan ' + tag])).rowCount === 1, 'plan asystenta: „Zatwierdź” zapisuje klienta');
    await p.reload(); await p.waitForSelector('.pl-gotowe'); ok(!(await p.$('.pl [data-plok]')), 'po odświeżeniu karta pokazuje wykonany plan');
    await p.click('#pm-new'); await p.waitForSelector('.pm-hello'); ok(!(await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('mxt-pomocnik:') && localStorage[k] !== '[]'))).length, 'nowa rozmowa usuwa poprzednią');
    await p.goto(BASE + '/aplikacja'); await p.waitForSelector('.app-steps'); ok(/iPhone/.test(await p.textContent('.mod-body')) && /Android/.test(await p.textContent('.mod-body')), 'strona instalacji aplikacji');

    // ---------- przycisk instalacji: jedno kliknięcie, znika po instalacji; bez zgody przeglądarki – instrukcja ----------
    await p.goto(BASE + '/start'); await p.click('.top-ins'); await p.waitForSelector('.app-get'); ok(p.url().endsWith('/aplikacja'), 'komputer: przycisk otwiera stronę instalacji');
    for (const [name, ua] of [['Android', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'], ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1']]) {
      const c2 = await p.context().browser().newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ua, serviceWorkers: 'block', storageState: await p.context().storageState() }), t = await c2.newPage();
      await t.goto(BASE + '/start'); await t.waitForSelector('.ins-bar');
      if (name === 'Android') {
        await t.evaluate(() => setTimeout(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__inst = (window.__inst || 0) + 1; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); }, 600));
        await t.tap('.ins-bar [data-install]'); await t.waitForFunction(() => window.__inst === 1); ok(true, 'Android: przycisk uruchamia okno instalacji, także gdy przeglądarka zgłosi się chwilę później');
        await t.evaluate(() => window.dispatchEvent(new Event('appinstalled'))); ok(!(await t.isVisible('.ins-bar')), 'Android: po instalacji przycisk znika');
      } else {
        await t.tap('.ins-bar [data-install]'); await t.waitForSelector('#modal:not([hidden]) .app-steps'); ok(/Do ekranu początkowego/.test(await t.textContent('#modal')), 'iPhone: przycisk pokazuje instrukcję'); await t.click('#modal [data-close]');
        await t.tap('[data-install-later]'); ok(!(await t.isVisible('.ins-bar')), 'pasek można ukryć'); await t.reload(); await t.waitForSelector('.ws-title'); ok(!(await t.isVisible('.ins-bar')), 'ukryty także po odświeżeniu');
      }
      await c2.close();
    }

    // ---------- wszystkie zakładki modułów ERP: bez błędów JS i 5xx ----------
    const pages = ['/dzial/podzielniki-i-montaze', '/dzial/ubezpieczenia', '/magazyn', '/finanse', '/pracownicy', '/moj-czas', '/szkolenia', '/start', '/crm', '/zadania', '/ai-workforce', '/bezpieczenstwo', '/dzial/asystent-telefoniczny', '/pomocnik', '/aplikacja'];
    let tabs = 0;
    for (const url of pages) {
      await p.goto(BASE + url); await p.waitForSelector('.mod-body'); await p.waitForLoadState('networkidle');
      ok(!(await p.$('.mod-body > p.loading:only-child')), `${url}: strona wczytana`);
      const wait = async () => { await p.waitForLoadState('networkidle'); await p.waitForFunction(() => !document.querySelector('.mod-body .loading, .ws-hold'), null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(100); if (await p.isVisible('#modal:not([hidden])')) await p.keyboard.press('Escape'); };
      // Wygląd: żaden przycisk z tekstem nie może być ściśnięty ani mieć tekstu wychodzącego poza obrys.
      const look = async name => {
        const squeezed = await p.$$eval('button, .btn, .hs-chip, .seg-b', els => els.filter(e => {
          const r = e.getBoundingClientRect(), t = (e.innerText || '').trim(), s = getComputedStyle(e);
          return t.length > 1 && r.width > 0 && s.clipPath === 'none' && !e.closest('[hidden]') && (r.width < 18 || (s.overflowX === 'visible' && e.scrollWidth > e.clientWidth + 3));
        }).map(e => (e.innerText || '').trim().slice(0, 30)));
        if (squeezed.length) ok(false, `${url} → ${name}: ściśnięte przyciski: ${squeezed.join(', ')}`);
        if (await p.$('.mod-body .notice-error')) ok(false, `${url} → ${name}: ${await p.textContent('.mod-body .notice-error')}`);
        tabs++;
      };
      const keys = await p.$$eval('.ws-side [data-dtab]', b => b.map(x => x.dataset.dtab));
      for (const k of keys.length ? keys : ['']) {
        if (k) { await p.click(`.ws-side [data-dtab="${k}"]`); await wait(); }
        await look(k);
        const views = await p.$$eval('.ws-views [data-view-tab]:not(.on)', b => b.map(x => x.dataset.viewTab));
        for (const v of views) { await p.click(`.ws-views [data-view-tab="${v}"]`); await wait(); ok(await p.isVisible(`.ws-views [data-view-tab="${v}"].on`), `${url} → ${k} → ${v}: widok włączony`); await look(k + '/' + v); }
      }
    }
    ok(tabs >= 45, `przejście przez zakładki modułów ERP (${tabs})`);

    // ---------- przyciski nagłówka: „Mój czas pracy” i kliknięcie, zanim wczytają się dane ----------
    await p.goto(BASE + '/moj-czas'); await p.click('.ws-actions #t-new'); await p.waitForSelector('#modal:not([hidden]) form'); ok(true, 'Mój czas pracy: przycisk dodawania w nagłówku otwiera formularz'); await p.keyboard.press('Escape');
    for (const [url, sel, api] of [['/crm', '#crm-new', '**/api/klienci*'], ['/wiedza', '#kb-new', '**/api/wiedza*']]) {
      let slow = 0; await p.route(api, async r => { slow++; await new Promise(z => setTimeout(z, 900)); await r.continue(); });
      await p.goto(BASE + url); await p.click(sel); ok(!(await p.isVisible('#modal:not([hidden])')), `${url}: kliknięcie przed wczytaniem czeka na dane`);
      await p.waitForSelector('#modal:not([hidden]) form', { timeout: 5000 }); ok(slow > 0, `${url}: wczesne kliknięcie otwiera formularz po wczytaniu`);
      await p.keyboard.press('Escape'); await p.unroute(api);
    }

    // ---------- logo aplikacji: logowanie, menu, ikony na telefon i komputer ----------
    {
      const q = await (await browser.newContext()).newPage(); await q.goto(BASE + '/'); await q.waitForSelector('#login', { state: 'visible' });
      const l = await q.evaluate(() => { const i = document.querySelector('[data-screen=login] .logo'), s = document.querySelector('[data-screen=login]'); return [i.getAttribute('src'), i.naturalWidth, getComputedStyle(s).backgroundColor, document.querySelector('meta[name=theme-color]').content]; });
      ok(l[0].startsWith('/logo-app.png') && l[1] === 840 && l[2] === 'rgb(4, 18, 37)' && l[3] === '#041225', 'logowanie: oficjalne logo MXT App na granatowym tle (' + l + ')');
      const mf = await (await fetch(BASE + '/manifest.webmanifest')).json(), html = await (await fetch(BASE + '/')).text();
      const files = [...mf.icons.map(i => i.src), ...[...html.matchAll(/href="(\/icons\/[^"]+)"/g)].map(m => m[1]), '/icons/mxt-app-badge-96.png'];
      const types = await Promise.all(files.map(u => fetch(BASE + u).then(r => r.status + ' ' + r.headers.get('content-type'))));
      ok(mf.short_name === 'MXT App' && files.length === 7 && types.every(t => t === '200 image/png'), 'ikony aplikacji: wszystkie pliki dostępne (' + types + ')');
      await q.close(); await p.goto(BASE + '/start'); await p.waitForSelector('.ws-side .ws-logo-app'); ok(await p.isVisible('.ws-side .ws-logo-app'), 'menu: logo MXT App');
    }

    // ---------- moduły odłożone na później (Części samochodowe, GHOST): nigdzie ich nie widać, stare adresy prowadzą na Start ----------
    {
      const BAN = /express parts|części samochodowe|sprzedaż części|zamówienia części|zapytanie o części|\bghost\b/i;
      // Opis wpisu finansowego z faktury za części („Sprzedaż części – zamówienie …”) to treść dokumentu sprzed ukrycia, a nie element aplikacji.
      const seen = async name => { const t = (await p.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('option')].map(o => o.textContent).join(' ') + ' ' + [...document.images].map(i => i.alt).join(' '))).replace(/Sprzedaż części – zamówienie/g, '');
        ok(!BAN.test(t), `${name}: bez ukrytych modułów (${(t.match(BAN) || [''])[0]})`); };
      for (const u of ['/dzial/sprzedaz-czesci-i-eksport', '/dzial/sprzedaz-czesci-i-eksport?tab=analityka', '/ghost']) {
        await p.goto(BASE + u); await p.waitForSelector('.ws-title'); ok(new URL(p.url()).pathname === '/start', `${u} → Start (${p.url().replace(BASE, '')})`);
      }
      for (const u of ['/start', '/zadania', '/finanse', '/finanse?tab=analizy', '/finanse?tab=wpisy', '/magazyn', '/crm', '/pracownicy', '/ai-workforce', '/ai-board', '/karta-wynikow', '/ustawienia-ai', '/automatyzacje', '/bezpieczenstwo', '/dzial/asystent-telefoniczny', '/dzial/asystent-telefoniczny?tab=integracja']) {
        await p.goto(BASE + u); await p.waitForSelector('.mod-body'); await p.waitForLoadState('networkidle'); await seen(u);
      }
      for (const [u, btn, wait] of [['/finanse?tab=wpisy', '#fi-new', '#f-amount'], ['/finanse?tab=wpisy', '#fi-imp', '#fv-files'], ['/crm', '#crm-new', '#c-notes'], ['/magazyn', '#it-new', '#if-n'], ['/pracownicy', '[data-ws-actions] .btn-primary, .ws-actions .btn-primary', '#modal-box form']]) {
        await p.goto(BASE + u); await p.waitForSelector(btn); await p.click(btn); await p.waitForSelector(wait, { state: 'attached' }); await seen(`${u} → ${btn}`); await p.keyboard.press('Escape');
      }
      await p.click('#menu-toggle'); await seen('Menu'); await p.keyboard.press('Escape');
      const groups = await p.$$eval('.ws-side .ws-group', g => g.map(x => [(x.querySelector('.ws-gname') || {}).textContent || '', [...x.querySelectorAll('.ws-i')].map(i => i.innerText.trim())]));
      const of = n => (groups.find(x => x[0] === n) || [0, []])[1];
      ok(of('Działy').join() === 'Ciepłomierze i podzielniki,Ubezpieczenia' && of('Firma').includes('Asystent telefoniczny'), 'menu: dwa działy, Asystent telefoniczny w grupie Firma (' + JSON.stringify(groups) + ')');
      const found = await p.evaluate(t => fetch('/api/szukaj?q=' + t).then(r => r.json()), 'TUI-KL-' + tag);
      ok(found.groups.every(g => !/części/i.test(g.label) && g.items.every(i => !i.link.includes('sprzedaz-czesci'))), 'wyszukiwarka: bez grup i linków ukrytego działu');
    }

    // ---------- telefon ----------
    const m = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage(); watch(m, 'telefon');
    await login(m, 'tui.admin' + tag);
    for (const url of ['/start', '/zadania', '/pracownicy', '/crm', '/dzial/podzielniki-i-montaze?tab=projekty', '/dzial/podzielniki-i-montaze?tab=magazyn', '/finanse', '/finanse?tab=naleznosci', '/magazyn?tab=zakupy', '/dzial/ubezpieczenia', '/dzial/podzielniki-i-montaze?tab=zlecenia']) {
      await m.goto(BASE + url); await m.waitForSelector('.ws-title'); await m.waitForLoadState('networkidle');
      ok((await m.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) - screen.width)) <= 0, `telefon ${url}: bez przewijania w bok`);
    }

    // ---------- ograniczenia ról: magazynier ----------
    const g = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); watch(g, 'magazynier');
    await login(g, 'tui.magazyn' + tag);
    await g.waitForSelector('.ws-side .ws-i');
    const menu = await g.textContent('.ws-side');
    ok(menu.includes('Magazyn') && !menu.includes('Finanse') && !menu.includes('Start') && !menu.includes('Zespół'), 'menu magazyniera: magazyn tak, finanse/Start/zespół nie');
    const st = await g.evaluate(async () => Promise.all(['wlasciciel', 'finanse-erp/wyniki', 'polisy', 'pracownicy'].map(u => fetch('/api/' + u).then(r => r.status))));
    ok(st.every(s => s === 403), 'magazynier: API pulpitu, finansów, polis i pracowników → 403 (' + st + ')');

    // ---------- dział: zakładka Faktury – import faktury z pliku (tryb ręczny, bez AI) → zapis z PDF ----------
    {
      const PDFDocument = require('pdfkit');
      const buf = await new Promise(res => { const d = new PDFDocument(); const c = []; d.on('data', x => c.push(x)); d.on('end', () => res(Buffer.concat(c))); d.text('FAKTURA [T-UI] ' + tag); d.end(); });
      await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=faktury'); await p.waitForSelector('#fv-imp');
      ok(await p.isVisible('.fv-tiles') && (await p.$$('.hs-chips [data-fvf]')).length === 5, 'Faktury: kafelki i filtry');
      await p.click('#fv-imp'); await p.waitForSelector('#fv-files', { state: 'attached' });
      await p.setInputFiles('#fv-files', { name: 'fv-' + tag + '.pdf', mimeType: 'application/pdf', buffer: buf });
      await p.click('#modal-box [type=submit]'); await p.waitForSelector('.fv-card[data-i="0"]');
      await p.selectOption('.fv-card [name=kind]', 'koszt'); await p.fill('.fv-card [name=invoice_no]', 'FV/TUI/IMP/' + tag);
      await p.fill('.fv-card [name=entry_date]', new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date()));
      await p.fill('.fv-card [name=counterparty]', '[T-UI] Dostawca ' + tag); await p.fill('.fv-card [name=amount]', '123.45');
      await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
      await p.waitForSelector(`#fv-rows tr:has-text("FV/TUI/IMP/${tag}") a[href^="/api/faktury/"]`);
      ok(true, 'import faktury z pliku → wpis z podglądem PDF w zakładce Faktury');
      await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=rozliczenia'); await p.waitForSelector('#k-new');
      ok(await p.isVisible('.ws-side [data-dtab="projekty"].on'), 'dawny adres „Projekty i rozliczenia” → Projekty');
    }

    // ---------- dział: Rozliczenie projektów – lista, filtr, panel projektu z KPI, kategoriami i zestawieniem ----------
    {
      const PRJ = await call('d1/kontrakty', { customer_id: CUST.id, title: '[T-UI] Projekt rozliczenia ' + tag, value_net: 10000 }, AC); T.projects = [PRJ.id];
      await call('finanse', { department_id: 'podzielniki-i-montaze', kind: 'przychod', amount: 6000, invoice_no: 'FV/TUI/RP/' + tag, project_id: PRJ.id }, AC);
      await call('finanse', { department_id: 'podzielniki-i-montaze', kind: 'koszt', category: 'transport', amount: 1500, project_id: PRJ.id }, AC);
      await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=rozliczenie'); await p.waitForSelector('#rp-kpis .rp-kpi');
      ok(await p.isVisible('.ws-side [data-dtab="projekty"].on') && !!(await p.$('#k-new')), 'dawny adres „Rozliczenie projektów” → Projekty (lista, wyniki i „Nowy projekt” razem)');
      await p.fill('#rp-q', 'Projekt rozliczenia ' + tag); await p.waitForSelector(`.rp-row[data-p="${PRJ.id}"]`);
      ok((await p.$$('.rp-row')).length === 1 && (await p.textContent('#rp-kpis')).replace(/[\s\u00a0\u202f]/g, '').includes('6000,00zł'), 'wyszukiwanie: jeden projekt, podsumowanie przeliczone');
      await p.click(`.rp-row[data-p="${PRJ.id}"]`); await p.waitForSelector('#rp-back');
      const kp = (await p.textContent('.rp-kpis-4')).replace(/[\s\u00a0\u202f]/g, '');
      ok(kp.includes('6000,00zł') && kp.includes('1500,00zł') && kp.includes('4500,00zł') && kp.includes('75%'), 'panel: przychód 6000, koszty 1500, zysk 4500, marża 75%: ' + kp.slice(0, 160));
      ok(/Transport/.test(await p.textContent('.rp-cats')) && (await p.$$('#rp-ledger tbody tr')).length === 2, 'koszty wg kategorii i zestawienie (2 pozycje)');
      await p.click('[data-lf="koszt"]'); await p.waitForFunction(() => document.querySelectorAll('#rp-ledger tbody tr').length === 1);
      ok(true, 'filtr zestawienia: koszty');
      await p.click('#rp-back'); await p.waitForSelector('#rp-q');
    }

    // ---------- Wnioski (wniosek pracownika → odpowiedź → usunięcie), komunikator, Finanse, Agenci AI ----------
    await mk('tui.wn' + tag, 'pracownik'); const WN_ID = users[users.length - 1], AD_ID = users[0];
    const w = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); watch(w, 'pracownik');
    await login(w, 'tui.wn' + tag);
    await w.waitForSelector('.ws-side .ws-i');
    const wm = await w.textContent('.ws-side');
    ok(wm.includes('Wnioski') && !wm.includes('Komunikator') && await w.isVisible('#chat-open') && !wm.includes('Działy') && !wm.includes('Finanse'), 'menu pracownika: Wnioski, Komunikator w górnym pasku, bez działów i finansów');
    await w.goto(BASE + '/akceptacje'); await w.waitForSelector('#ac-new');
    await w.click('#ac-new'); await w.waitForSelector('#f-title');
    await w.fill('#f-title', '[T-UI] Urlop ' + tag); await w.fill('#f-desc', 'Proszę o urlop 10–14.12'); await w.click('.ap-prio label:has-text("Pilny")');
    await w.click('#modal-box [type=submit]'); await w.waitForSelector('#modal', { state: 'hidden' });
    await w.waitForSelector(`.ap-card:has-text("[T-UI] Urlop ${tag}") .chip-pilny`);
    ok(true, 'pracownik: wniosek „Pilny” wysłany z Wniosków');
    await p.goto(BASE + '/akceptacje'); const card = `.ap-card:has-text("[T-UI] Urlop ${tag}")`; await p.waitForSelector(card);
    ok(!(await p.$('text=Reguły poziomu 3')) && !(await p.$('text=Poziomy uprawnień')) && !(await p.$(card + ' .chip-lvl2')), 'Wnioski bez reguł i poziomów');
    await p.click(card + ' [data-act="ok"]'); await p.waitForSelector('#f-note'); await p.fill('#f-note', 'Zgoda – udanego wypoczynku.');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await w.reload(); await w.waitForSelector(`${card} .ap-note:has-text("udanego wypoczynku")`);
    ok(await w.isVisible(`${card} .chip-zatwierdzona`), 'pracownik widzi decyzję i odpowiedź pisemną');
    await p.click('[data-tab="historia"]'); await p.waitForSelector(card);
    await p.click(card + ' [data-act="del"]'); await p.waitForSelector('#modal-box'); await p.click('#modal-box [type=submit]'); await p.waitForSelector('#modal', { state: 'hidden' });
    await p.waitForSelector(card, { state: 'detached' });
    ok(true, 'administrator usuwa wniosek');
    // komunikator
    // Zarobki: stawka w karcie osoby i zestawienie administratora
    await p.goto(BASE + '/pracownicy'); await p.waitForSelector('[data-e]'); await p.click('#w-new'); await p.waitForSelector('#zr-m'); await p.fill('#w-n', '[T-UI] Stawka ' + tag); await p.fill('#zr-m', '4.5'); await p.selectOption('#zr-z', 'urzadzenie');
    await p.click('#zr-add'); await p.fill('.za-row .za-n', 'Demontaż'); await p.fill('.za-row .za-s', '12'); await p.click('#modal-box [type=submit]'); await p.waitForSelector(`[data-e]:has-text("Stawka ${tag}")`);
    await p.click(`[data-e]:has-text("Stawka ${tag}")`); await p.waitForSelector('#zr-d'); ok(await p.inputValue('#zr-m') === '4.5' && await p.inputValue('#zr-z') === 'urzadzenie' && await p.inputValue('.za-row .za-s') === '12', 'karta osoby: stawki zapisane przy dodawaniu osoby');
    await p.goto(BASE + '/pracownicy?tab=zarobki'); await p.click(`[data-zo]:has-text("Stawka ${tag}")`); await p.click('#za-add'); await p.fill('#zj-n', 'Demontaż'); await p.fill('#zj-i', '3'); ok(await p.inputValue('#zj-s') === '12' && /36,00/.test(await p.textContent('#zj-k')), 'inna praca: stawka z konta i kwota');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector('[data-zed]'); ok(/36,00/.test(await p.textContent('.za-sum')), 'zarobki osoby: 3 × 12 zł');
    { const wid = (await pool.query(`SELECT id FROM installers WHERE name = $1`, ['[T-UI] Stawka ' + tag])).rows[0].id; await pool.query(`DELETE FROM system_settings WHERE key = $1 OR (key LIKE 'zarobki.praca:%' AND value->>'osoba' = $2)`, ['stawki:' + wid, wid]); await pool.query('DELETE FROM installers WHERE id = $1', [wid]); }
    await w.goto(BASE + '/komunikacja'); await w.waitForSelector('#cz-q');
    await w.fill('#cz-q', 'tui.admin' + tag); await w.click(`[data-sel="z:${AD_ID}"]`); await w.waitForSelector('#cz-text');
    await w.fill('#cz-text', '[T-UI] Dzień dobry ' + tag); await w.click('#cz-form [type=submit]');
    await w.waitForSelector(`.cz-mine:has-text("[T-UI] Dzień dobry ${tag}")`);
    await p.goto(BASE + '/komunikacja?z=' + WN_ID); await p.waitForSelector(`.cz-their:has-text("[T-UI] Dzień dobry ${tag}")`);
    ok(true, 'wiadomość prywatna: pracownik → administrator');
    await p.click('[data-sel="k"]'); await p.waitForSelector('#cz-text');
    await p.fill('#cz-text', '[T-UI] Komunikat ' + tag); await p.click('#cz-form [type=submit]'); await p.waitForSelector('#modal-box');
    await p.click('#modal-box [type=submit]'); await p.waitForSelector(`.cz-bc:has-text("[T-UI] Komunikat ${tag}")`);
    await w.goto(BASE + '/komunikacja?k=1'); await w.waitForSelector(`.cz-bc:has-text("[T-UI] Komunikat ${tag}")`);
    ok(!(await w.$('#cz-form')), 'komunikat do wszystkich: wysyła administrator, pracownik tylko czyta');
    // menu administratora: połączone moduły
    for (const [old, now] of [['/command-center', '/start'], ['/pulpit-wlasciciela', '/start'], ['/dzialy', '/start'], ['/konta', '/pracownicy'], ['/bi', '/finanse'], ['/moje-wnioski', '/akceptacje']]) {
      await p.goto(BASE + old); await p.waitForSelector('.ws-title'); await p.waitForLoadState('networkidle'); ok(new URL(p.url()).pathname === now, `dawny adres ${old} → ${now}: ${p.url()}`); }
    const am = await p.$$eval('.ws-side .ws-i', b => b.map(x => x.textContent.trim()));
    ok(new Set(am).size === am.length && ['Start', 'Zadania', 'Wnioski', 'Klienci', 'Finanse', 'Magazyn firmy', 'Zespół', 'Agenci AI', 'Ustawienia'].every(x => am.includes(x)) && am.length <= 17, 'menu administratora: jedna lista bez powtórek: ' + am.join(', '));
    await p.click('#menu-toggle'); await p.waitForSelector('#menu .menu-out'); ok(!(await p.isVisible('#menu .menu-nav')), '„Menu” na komputerze: tylko konto (nawigacja jest z lewej)'); await p.keyboard.press('Escape');
    await p.goto(BASE + '/ai-board'); await p.waitForSelector('.ws-side [data-dtab="/ai-board"].on');
    await p.click('.ws-side [data-dtab="/karta-wynikow"]'); await p.waitForSelector('.ws-side [data-dtab="/karta-wynikow"].on'); ok(new URL(p.url()).pathname === '/karta-wynikow', 'Agenci AI: podstrony w menu z własnym adresem');
    // filtr działa po wyborze i w trakcie pisania, bez przycisku „Szukaj”; kursor zostaje w polu
    await p.goto(BASE + '/crm'); await p.waitForSelector('#crm-q'); await p.click('#crm-q'); await p.keyboard.type('Klient działu ' + tag, { delay: 45 });
    await p.waitForFunction(t => { const r = document.querySelectorAll('#mod-body tbody tr'); return r.length === 1 && r[0].textContent.includes(t); }, 'Klient działu ' + tag, { timeout: 8000 });
    ok(await p.inputValue('#crm-q') === 'Klient działu ' + tag && await p.evaluate(() => document.activeElement.id === 'crm-q'), 'wyszukiwanie w trakcie pisania: wynik, tekst i kursor na miejscu');
    await p.selectOption('#crm-a', '1'); await p.waitForFunction(() => /Archiwum jest puste/.test(document.querySelector('#mod-body').textContent)); ok(true, 'filtr działa od razu po wyborze');
    await p.selectOption('#crm-a', ''); await p.waitForSelector('#mod-body tbody tr'); await p.fill('#crm-q', ''); await p.waitForFunction(() => document.querySelectorAll('#mod-body tbody tr').length > 1);
    // adres zakładki: odświeżenie i „Wstecz” zostają na miejscu
    await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=faktury'); await p.waitForSelector('#fv-imp'); await p.click('.ws-side [data-dtab="serwisy"]'); await p.waitForSelector('.ws-title:has-text("Serwisy")'); await p.waitForFunction(() => location.search === '?tab=serwisy');
    await p.reload(); await p.waitForSelector('.ws-side [data-dtab="serwisy"].on'); await p.goBack(); await p.waitForSelector('.ws-side [data-dtab="faktury"].on'); ok(true, 'zakładka ma własny adres: odświeżenie i „Wstecz”');
    await p.goto(BASE + '/finanse?tab=wpisy'); await p.waitForSelector('#fi-new');
    ok(await p.isVisible('#fi-f'), 'Finanse: zakładka „Przychody i koszty” z nowym wpisem i filtrami');
    await m.goto(BASE + '/komunikacja'); await m.waitForSelector('.cz'); await m.waitForLoadState('networkidle');
    ok((await m.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) - screen.width)) <= 0, 'telefon /komunikacja: bez przewijania w bok');
    await m.goto(BASE + '/akceptacje'); await m.waitForSelector('#ac-new'); await m.waitForLoadState('networkidle');
    ok((await m.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) - screen.width)) <= 0, 'telefon /akceptacje: bez przewijania w bok');

    // Magazyn materiału powierzonego: zleceniodawca, przyjęcie przez formularz, stan podmagazynu, raport tygodniowy.
    if (T.projects && T.projects[0]) {
      await call('d1/mp/zleceniodawcy', { customer_id: CUST.id }, AC);
      const MPI = await call('d1/mp/pozycje', { customer_id: CUST.id, symbol: 'TUI-' + tag, name: '[T-UI] Podzielnik powierzony' }, AC);
      await p.goto(BASE + '/dzial/podzielniki-i-montaze?tab=magazyn'); await p.waitForSelector(`.mp-zl [data-k="${CUST.id}"]`);
      await p.click(`.mp-zl [data-k="${CUST.id}"]`); await p.waitForSelector(`.mp-zl [data-k="${CUST.id}"].hs-on`);
      await p.click('[data-new="PRZ"]'); await p.waitForSelector('#mf-p');
      await p.selectOption('#mf-p', T.projects[0]); await p.selectOption('#ml-i0', MPI.id); await p.fill('#ml-q0', '12');
      await p.fill('#mf-x', 'WZ/TUI/' + tag); await p.click('#modal .modal-actions [type=submit]');
      await p.waitForSelector('.mp-proj'); await p.waitForTimeout(500);
      ok(flat(await p.textContent('.mp-proj')).includes('TUI-' + tag) && flat(await p.textContent('.mp-proj')).includes('12szt.'), 'magazyn: przyjęcie z formularza widoczne w stanie podmagazynu projektu');
      ok((await p.textContent('.ws-nav, nav').catch(() => '')).includes('Magazyn') && !(await p.textContent('body')).includes('Magazyn materiału'), 'zakładka nazywa się „Magazyn”');
      // Edycja i usunięcie dokumentu z okna dokumentu
      await p.click('[data-v="dokumenty"]'); await p.waitForSelector('[data-o]'); await p.click('[data-o]'); await p.waitForSelector('#mp-edit');
      await p.click('#mp-edit'); await p.waitForSelector('#ml-q0'); await p.fill('#ml-q0', '15'); await p.click('#modal .modal-actions [type=submit]');
      await p.waitForFunction(() => document.getElementById('modal').hidden); await p.waitForTimeout(400);
      ok((await pool.query(`SELECT l.qty::float q FROM cm_lines l JOIN cm_docs d ON d.id = l.doc_id WHERE d.project_id = $1`, [T.projects[0]])).rows[0].q === 15, 'magazyn: edycja ilości w dokumencie');
      await p.click('[data-o]'); await p.waitForSelector('#mp-del'); await p.click('#mp-del'); await p.waitForSelector('#modal .btn-danger');
      await p.click('#modal .btn-danger'); await p.waitForFunction(() => document.getElementById('modal').hidden); await p.waitForTimeout(400);
      ok(!(await pool.query('SELECT 1 FROM cm_docs WHERE project_id = $1', [T.projects[0]])).rows.length, 'magazyn: usunięcie dokumentu');
      await p.click('#mp-imp'); await p.waitForSelector('#mi-file', { state: 'attached' });
      ok((await p.textContent('#modal')).includes('To nie jest import harmonogramu'), 'magazyn: wczytanie dokumentu z towarem osobno od harmonogramu');
      await p.setInputFiles('#mi-file', { name: 'wz.csv', mimeType: 'text/csv', buffer: Buffer.from('Oznaczenie;Nazwa;Ilość\nTUI-' + tag + ';X;4\nNOWE-' + tag + ';Nowa rzecz;2\n') });
      await p.click('#modal .modal-actions [type=submit]'); await p.waitForSelector('#ir-rows tr:nth-child(2)');
      ok((await p.textContent('#ir-sum')).includes('1 nowych'), 'magazyn: podgląd wczytanego dokumentu – nowa pozycja oznaczona');
      await p.click('#modal .modal-actions [type=submit]'); await p.waitForSelector('.mp-proj'); await p.waitForTimeout(400);
      ok((await pool.query('SELECT count(*)::int n FROM cm_items WHERE customer_id = $1', [CUST.id])).rows[0].n === 2, 'magazyn: przyjęcie z dokumentu dodaje nową pozycję do katalogu');
      await p.click('[data-v="raport"]'); await p.waitForSelector('#mw-pdf');
      ok((await p.getAttribute('#mw-pdf', 'href')).includes('klient=' + CUST.id) && (await p.textContent('.mod-body')).includes('Przyjęcie'), 'magazyn: raport tygodniowy z ruchem i linkiem PDF');
      await m.goto(BASE + '/dzial/podzielniki-i-montaze?tab=magazyn'); await m.waitForSelector('.mp-head'); await m.waitForLoadState('networkidle');
      ok((await m.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) - screen.width)) <= 0, 'telefon: magazyn materiału bez przewijania w bok');
    }

    ok(!errs.length, 'brak błędów JS i odpowiedzi 5xx: ' + errs.join(' | '));
    if (fails.length) { console.error('BŁĄD:', fails.join('\n  ')); process.exitCode = 1; }
    else console.log(`OK: test interfejsu ERP przeszedł (${passed} sprawdzeń, ${tabs} zakładek)`);
  } catch (e) {
    console.error('BŁĄD:', e.message, fails.length ? '\n  ' + fails.join('\n  ') : '', errs.length ? '\n  ' + errs.join('\n  ') : ''); process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    const q = (sql, p) => pool.query(sql, p).catch(e => console.error('sprzątanie:', e.message.slice(0, 160)));
    const orders = (await pool.query('SELECT id FROM part_orders WHERE customer_id = ANY($1::uuid[])', [T.customers]).catch(() => ({ rows: [] }))).rows.map(r => r.id);
    await q(`DELETE FROM complaints WHERE part_order_id = ANY($1::uuid[])`, [orders]);
    await q(`DELETE FROM part_returns WHERE order_id = ANY($1::uuid[])`, [orders]);
    await q(`UPDATE part_orders SET finance_id = NULL, sale_id = NULL, wz_doc_id = NULL WHERE id = ANY($1::uuid[])`, [orders]);
    await q(`DELETE FROM finance WHERE part_order_id = ANY($1::uuid[])`, [orders]);
    await q(`DELETE FROM finance WHERE created_by = ANY($1::uuid[]) AND invoice_no LIKE 'FV/TUI/IMP/%'`, [users]);
    await q(`DELETE FROM cm_imports WHERE customer_id = ANY($1::uuid[])`, [T.customers]);
    await q(`DELETE FROM cm_docs WHERE project_id = ANY($1::uuid[])`, [T.projects || []]);
    await q(`DELETE FROM cm_items WHERE customer_id = ANY($1::uuid[])`, [T.customers]);
    await q(`DELETE FROM cm_clients WHERE customer_id = ANY($1::uuid[])`, [T.customers]);
    await q(`DELETE FROM finance WHERE project_id = ANY($1::uuid[])`, [T.projects || []]);
    await q(`DELETE FROM project_events WHERE project_id = ANY($1::uuid[])`, [T.projects || []]);
    await q(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [T.projects || []]);
    await q(`DELETE FROM doc_imports WHERE created_by = ANY($1::uuid[]) AND purpose = 'faktura'`, [users]);
    await q(`DELETE FROM sales_history WHERE number IN (SELECT number FROM part_orders WHERE id = ANY($1::uuid[]))`, [orders]);
    await q(`UPDATE part_order_lines SET reservation_id = NULL WHERE order_id = ANY($1::uuid[])`, [orders]);
    await q(`DELETE FROM part_orders WHERE id = ANY($1::uuid[])`, [orders]);
    await q(`DELETE FROM purchase_orders WHERE supplier_id = ANY($1::uuid[])`, [T.suppliers]);
    await q(`DELETE FROM stock_reservations WHERE item_id = ANY($1::uuid[])`, [T.items]);
    await q(`DELETE FROM stock_moves WHERE item_id = ANY($1::uuid[])`, [T.items]);
    await q(`DELETE FROM stock_docs d WHERE NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.doc_id = d.id) AND d.created_by = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM stock_levels WHERE item_id = ANY($1::uuid[])`, [T.items]);
    await q(`DELETE FROM stock_items WHERE id = ANY($1::uuid[])`, [T.items]);
    await q(`DELETE FROM suppliers WHERE id = ANY($1::uuid[])`, [T.suppliers]);
    await q(`DELETE FROM installations WHERE building_id = ANY($1::uuid[]) OR created_by = ANY($2::uuid[])`, [T.buildings, users]);
    await q(`DELETE FROM service_events WHERE order_id IN (SELECT id FROM service_orders WHERE created_by = ANY($1::uuid[]))`, [users]);
    await q(`DELETE FROM service_orders WHERE created_by = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM equipment WHERE created_by = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM installers WHERE crew_id = ANY($1::uuid[]) OR (name LIKE '[T-UI]%' AND name LIKE '%' || $2)`, [T.crews, tag]);
    await q(`DELETE FROM crews WHERE id = ANY($1::uuid[])`, [T.crews]);
    await q(`DELETE FROM buildings WHERE id = ANY($1::uuid[])`, [T.buildings]);
    await q(`DELETE FROM customers WHERE id = ANY($1::uuid[])`, [T.customers]);
    await q(`DELETE FROM user_views WHERE user_id = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM sessions WHERE user_id = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM notifications WHERE kind = 'czat.komunikat' AND title LIKE 'Komunikat: [T-UI]%'`);
    await q(`DELETE FROM chat_messages WHERE sender_id = ANY($1::uuid[]) OR recipient_id = ANY($1::uuid[])`, [users]);
    await q(`DELETE FROM approvals WHERE requested_by_type = 'user' AND requested_by = ANY($1::text[])`, [users]);
    await q(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    await restoreFlags();
    srv.kill(); srv2.kill(); await pool.end();
  }
})();
