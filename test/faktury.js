// Testy importu faktur (PDF / skan): tryb ręczny (bez AI), odczyt przez Claude (atrapa API – postać zapytania, propozycja kosztu
// i sprzedaży z dopasowaniem klienta po NIP), zapis wpisu z plikiem, jednorazowość importu, duplikaty, uprawnienia, kafelki działu.
// Dane robocze z prefiksem [T-FV] są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), http = require('http'), path = require('path'), assert = require('assert/strict');
const bcrypt = require('bcryptjs'), PDFDocument = require('pdfkit');
const { pool } = require('../db');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
const T = '[T-FV]', TAG = Date.now().toString().slice(-6);

const COST = { document_type: 'faktura', invoice_number: `FV/${TAG}/K`, issue_date: '2026-11-20', sale_date: '2026-11-20', due_date: '2026-12-04',
  seller: { name: T + ' Hurtownia Ciepła Sp. z o.o.', tax_id: '521-000-11-22', address: 'ul. Hurtowa 1, Warszawa' },
  buyer: { name: 'MXT Marcel Ozga', tax_id: '1234567890', address: 'Toruń' }, mxt_role: 'nabywca', currency: 'PLN',
  total_net: 1000, total_vat: 230, total_gross: 1230, paid: 'nie', paid_date: '', items: [{ name: 'Podzielnik E-ITN 30', quantity: 50, unit: 'szt.', net: 1000 }],
  summary: 'Podzielniki E-ITN 30, 50 szt.', uncertain: '' };
const SALE = { ...COST, invoice_number: `FV/${TAG}/S`, mxt_role: 'sprzedawca', seller: COST.buyer,
  buyer: { name: T + ' Spółdzielnia Testowa', tax_id: '9990001122', address: 'Toruń' }, total_net: 5000, total_vat: 400, total_gross: 5400, paid: 'tak', paid_date: '2026-11-25',
  summary: 'Montaż podzielników – listopad' };
let next = COST;
const seen = [];
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const body = JSON.parse(b || '{}'); seen.push(body);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_fv', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(next) }],
      stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 400 } }));
  });
});
const pdf = text => new Promise(res => { const d = new PDFDocument(); const c = []; d.on('data', x => c.push(x)); d.on('end', () => res(Buffer.concat(c))); d.text(text); d.end(); });

(async () => {
  await new Promise(r => mock.listen(0, r));
  const P1 = require('./_setup').testPort(6600, 100), P2 = P1 + 150;
  const start = (port, env) => spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: port, WORKERS: '0', ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
  const s1 = start(P1, { AI_MODE: 'test', ANTHROPIC_API_KEY: '', DOC_AI: '' });
  const s2 = start(P2, { AI_MODE: 'test', DOC_AI: 'live', ANTHROPIC_API_KEY: 'sk-ant-test', ANTHROPIC_BASE_URL: 'http://localhost:' + mock.address().port });
  const mk = base => async (p, body, cookie, method) => {
    const r = await fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.clone().json().catch(() => ({})), h: r.headers, buf: async () => Buffer.from(await r.arrayBuffer()) };
  };
  const call = mk('http://localhost:' + P1), live = mk('http://localhost:' + P2);
  const restoreFlags = await require('./_setup').relaxPasswordFlags(pool);
  const users = [], PASS = 'Fv-Test-2026x';
  let cust = null, cust2 = null, m2 = null;
  const projects = [], insts = [];
  try {
    for (const p of [P1, P2]) for (let i = 0; i < 80; i++) { try { await fetch(`http://localhost:${p}/api/health`); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mkUser = async (login, role) => {
      users.push((await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [login, hash, role, T + ' ' + login])).rows[0].id);
      const c = async base => (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password: PASS }) })).headers.get('set-cookie').split(';')[0];
      return { c1: await c('http://localhost:' + P1), c2: await c('http://localhost:' + P2) };
    };
    const A = await mkUser('tfv.admin' + TAG, 'administrator'), K = await mkUser('tfv.kier' + TAG, 'kierownik');
    const DEP = 'podzielniki-i-montaze';
    const file = async t => ({ plik: (await pdf(t)).toString('base64'), nazwa: 'faktura-' + TAG + '.pdf' });

    // ---------- tryb ręczny (bez AI) ----------
    let r = await call('faktury/dostepnosc', null, A.c1); eq(r.j.ai, false, 'bez klucza: odczyt AI wyłączony');
    r = await call('faktury/odczyt', await file('FAKTURA reczna ' + TAG), A.c1);
    ok(r.s === 201 && r.j.tryb === 'reczny' && r.j.propozycja === null && /ręcznie/.test(r.j.uwaga), 'tryb ręczny: plik zapisany, dane do uzupełnienia');
    const M1 = r.j.id;
    r = await call('faktury/' + M1 + '/plik', null, A.c1); ok(r.s === 200 && (await r.buf()).subarray(0, 5).toString() === '%PDF-', 'podgląd PDF faktury');
    eq((await call('faktury/' + M1 + '/plik', null, K.c1)).s, 403, 'kierownik (bez finansów) nie widzi pliku faktury');
    eq((await call('d1/import/dokument/' + M1 + '/plik', null, K.c1)).s, 404, 'plik faktury niedostępny przez import montaży');
    eq((await call('faktury/odczyt', { plik: Buffer.from('to nie jest pdf').toString('base64'), nazwa: 'x.txt' }, A.c1)).s, 400, 'nieobsługiwany plik: 400');
    eq((await call('faktury/odczyt', await file('x'), K.c1)).s, 403, 'kierownik nie importuje faktur');
    const base = { department_id: DEP, kind: 'koszt', invoice_no: `FV/${TAG}/R`, entry_date: '2026-11-18', amount: 250, amount_gross: 307.5, counterparty: T + ' Sklep', counterparty_tax_id: '111-222-33-44', description: T + ' materiały' };
    r = await call('finanse', { ...base, import_id: M1 }, A.c1);
    ok(r.s === 201 && r.j.invoice_file_id === M1 && r.j.counterparty === T + ' Sklep' && r.j.counterparty_tax_id === '1112223344' && Number(r.j.amount_gross) === 307.5, 'zapis wpisu z plikiem, kontrahentem i brutto');
    eq((await pool.query('SELECT status FROM doc_imports WHERE id = $1', [M1])).rows[0].status, 'zatwierdzony', 'import oznaczony jako zapisany');
    r = await call('finanse', { ...base, invoice_no: `FV/${TAG}/R2`, import_id: M1 }, A.c1); eq(r.s, 409, 'ten sam import drugi raz: 409');
    r = await call('finanse', { ...base }, A.c1); ok(r.s === 409 && r.j.duplikat, 'koszt z tym samym numerem i NIP: ostrzeżenie o duplikacie');
    r = await call('finanse', { ...base, counterparty_tax_id: '9998887766' }, A.c1); eq(r.s, 201, 'ten sam numer od innego dostawcy: zapis');
    r = await call('finanse?dzial=' + DEP + '&rodzaj=koszt', null, A.c1); ok(r.j.some(x => x.invoice_file_id === M1), 'lista finansów zwraca plik faktury');

    // ---------- odczyt przez Claude (atrapa) ----------
    r = await live('faktury/dostepnosc', null, A.c2); eq(r.j.ai, true, 'z kluczem i DOC_AI=live: odczyt AI włączony');
    next = COST; seen.length = 0;
    const fc = await file('FAKTURA kosztowa ' + TAG);
    r = await live('faktury/odczyt', fc, A.c2);
    const P = r.j.propozycja;
    ok(r.s === 201 && r.j.tryb === 'ai' && P.kind === 'koszt' && P.invoice_no === COST.invoice_number && P.amount === 1000 && P.amount_gross === 1230
      && P.counterparty === COST.seller.name && P.counterparty_tax_id === '5210001122' && P.due_date === '2026-12-04' && P.paid_at === '' && P.duplikat === '', 'propozycja kosztu: sprzedawca, NIP, kwoty, termin');
    const q = seen[0];
    ok(q && q.messages[0].content[0].type === 'document' && /MXT/.test(q.system) && JSON.stringify(q.output_config.format.schema).includes('invoice_number'), 'zapytanie: PDF jako dokument, schemat faktury');
    r = await live('finanse', { department_id: DEP, import_id: r.j.id, ...Object.fromEntries(['kind', 'invoice_no', 'entry_date', 'due_date', 'counterparty', 'counterparty_tax_id', 'amount', 'amount_gross', 'description'].map(k => [k, P[k]])) }, A.c2);
    eq(r.s, 201, 'zapis faktury kosztowej z odczytu');
    r = await live('faktury/odczyt', fc, A.c2);
    ok(/już zapisana/.test(r.j.propozycja.duplikat) && /Ten plik był już zapisany/.test(r.j.propozycja.duplikat), 'ponowny import tej samej faktury: ostrzeżenie (numer i plik)');
    // sprzedaż: klient dopasowany po NIP
    cust = (await pool.query(`INSERT INTO customers (kind, name, tax_id, departments) VALUES ('spoldzielnia', $1, '999-000-11-22', '{podzielniki-i-montaze}') RETURNING id`, [SALE.buyer.name])).rows[0].id;
    next = SALE;
    r = await live('faktury/odczyt', await file('FAKTURA sprzedazy ' + TAG), A.c2);
    const S = r.j.propozycja;
    ok(S.kind === 'przychod' && S.customer_id === cust && S.counterparty === SALE.buyer.name && S.paid_at === '2026-11-25' && S.amount === 5000, 'propozycja sprzedaży: nabywca z CRM po NIP, zapłacona');
    r = await live('finanse', { department_id: DEP, import_id: r.j.id, kind: 'przychod', invoice_no: S.invoice_no, entry_date: S.entry_date, amount: S.amount, customer_id: S.customer_id, paid_at: S.paid_at,
      counterparty: S.counterparty, counterparty_tax_id: S.counterparty_tax_id }, A.c2);
    eq(r.s, 201, 'zapis faktury sprzedaży');
    // nieznana rola MXT → koszt z uwagą
    next = { ...COST, invoice_number: `FV/${TAG}/N`, mxt_role: 'nieznana', total_net: null };
    r = await live('faktury/odczyt', await file('FAKTURA ? ' + TAG), A.c2);
    ok(/sprawdź rodzaj/.test(r.j.propozycja.uwagi) && /kwoty netto/.test(r.j.propozycja.uwagi) && r.j.propozycja.amount === null, 'niepewny odczyt: uwagi dla użytkownika');

    // ---------- kafelki działu ----------
    r = await call('faktury/podsumowanie?dzial=' + DEP, null, A.c1);
    ok(r.s === 200 && typeof r.j.sprzedaz_mies === 'number' && Number.isInteger(r.j.nieoplacone_n), 'kafelki zakładki Faktury');
    eq((await call('faktury/podsumowanie?dzial=' + DEP, null, K.c1)).s, 403, 'kafelki finansowe: kierownik 403');

    // ---------- Rozliczenie projektów: przychód netto, koszty wg kategorii, zysk, zestawienie – spójnie z kartą projektu, kontraktami i rentownością ----------
    {
      cust2 = (await pool.query(`INSERT INTO customers (kind, name, departments) VALUES ('firma', $1, '{podzielniki-i-montaze}') RETURNING id`, [T + ' Zleceniodawca ' + TAG])).rows[0].id;
      r = await call('d1/kontrakty', { customer_id: cust2, title: T + ' Projekt rozliczenia ' + TAG, value_net: 20000 }, A.c1); eq(r.s, 201, 'nowy projekt'); const PR = r.j; projects.push(PR.id);
      const inst = (await pool.query(`INSERT INTO installations (number, planned_date, project_id) VALUES ($1, current_date, $2) RETURNING id`, ['TFV-M-' + TAG, PR.id])).rows[0].id; insts.push(inst);
      const add = b => call('finanse', { department_id: DEP, entry_date: '2026-11-10', ...b }, A.c1);
      eq((await add({ kind: 'przychod', invoice_no: `FV/${TAG}/P1`, amount: 12000, project_id: PR.id, due_date: '2026-11-24', paid_at: '2026-11-20' })).s, 201, 'przychód 1 (faktura, zapłacona)');
      eq((await add({ kind: 'przychod', invoice_no: `FV/${TAG}/P2`, amount: 3000, installation_id: inst, due_date: '2026-11-15' })).s, 201, 'przychód 2 przez montaż projektu (nieopłacony, po terminie)');
      eq((await add({ kind: 'koszt', category: 'transport', amount: 800, project_id: PR.id, invoice_no: `FV/${TAG}/K1`, counterparty_tax_id: '1231231231' })).s, 201, 'koszt: transport');
      eq((await add({ kind: 'koszt', category: 'Podwykonawcy', amount: 4000, installation_id: inst, invoice_no: `FV/${TAG}/K2`, counterparty_tax_id: '3213213213' })).s, 201, 'koszt: podwykonawcy (przez montaż)');
      await pool.query(`INSERT INTO time_entries (user_id, work_date, hours, rate, cost, project_id) VALUES ($1, '2026-11-12', 10, 70, 700, $2)`, [users[0], PR.id]);
      eq((await add({ kind: 'koszt', category: 'inne', amount: 999, invoice_no: `FV/${TAG}/X` })).s, 201, 'koszt spoza projektu');
      r = await call('d1/rozliczenie-projektow/' + PR.id, null, A.c1);
      const m = r.j.money;
      ok(r.s === 200 && m.przychod === 15000 && m.koszt === 5500 && m.marza === 9500 && m.marza_pct === 63.33, 'panel: przychód netto 15 000, koszty 5 500, zysk 9 500, marża 63,33%');
      ok(m.cost.transport === 800 && m.cost.podwykonawcy === 4000 && m.cost.robocizna === 700, 'koszty wg kategorii (transport, podwykonawcy, robocizna z czasu pracy)');
      ok(m.zafakturowano === 15000 && m.zaplacono === 12000 && m.nieoplacone === 3000 && m.po_terminie === 3000 && m.do_zafakturowania === 5000 && m.realizacja_pct === 75, 'fakturowanie i płatności, do zafakturowania 5 000 (75% umowy)');
      ok(r.j.ledger.length === 5 && r.j.ledger.some(x => x.zrodlo === 'czas' && x.kategoria === 'robocizna') && r.j.ledger.filter(x => x.typ === 'przychod').length === 2
        && !r.j.ledger.some(x => x.invoice_no === `FV/${TAG}/X`), 'zestawienie: 2 przychody, 3 koszty (w tym czas pracy), bez wpisów spoza projektu');
      const L = (await call('d1/rozliczenie-projektow', null, A.c1)).j.find(x => x.id === PR.id);
      const KT = (await call('d1/kontrakty', null, A.c1)).j.find(x => x.id === PR.id);
      const C = (await call('d1/projekty/' + PR.id, null, A.c1)).j.money;
      const R = (await call('d1/rentownosc', null, A.c1)).j.projects.find(x => x.id === PR.id);
      ok(L.money.marza === 9500 && KT.marza === 9500 && KT.koszt === 5500 && C.marza === 9500 && R.marza === 9500 && R.koszt === 5500,
        'te same liczby: Rozliczenie projektów, Kontrakty, karta projektu, Rentowność');
      r = await call('d1/rozliczenie-projektow/' + PR.id + '/xlsx', null, A.c1);
      ok(r.s === 200 && /spreadsheetml/.test(r.h.get('content-type')), 'eksport rozliczenia do Excela');
      eq((await call('d1/rozliczenie-projektow', null, K.c1)).s, 403, 'kierownik (bez finansów): brak dostępu do rozliczenia');
      // nowy koszt → wartości przeliczają się od razu
      eq((await add({ kind: 'koszt', category: 'materiały', amount: 500, project_id: PR.id })).s, 201, 'dodatkowy koszt materiałów');
      m2 = (await call('d1/rozliczenie-projektow/' + PR.id, null, A.c1)).j.money;
      ok(m2.koszt === 6000 && m2.marza === 9000 && m2.cost.materialy === 500, 'po dodaniu kosztu: koszty 6 000, zysk 9 000 (przeliczone automatycznie)');
    }

    console.log(`OK: testy importu faktur przeszły (${passed} sprawdzeń)`);
  } catch (e) { console.error('BŁĄD:', e.message); process.exitCode = 1; }
  finally {
    const qq = (sql, p) => pool.query(sql, p).catch(e => console.error('sprzątanie:', e.message));
    await qq('DELETE FROM finance WHERE created_by = ANY($1::uuid[])', [users]);
    await qq('DELETE FROM time_entries WHERE project_id = ANY($1::uuid[])', [projects]);
    await qq('DELETE FROM installations WHERE id = ANY($1::uuid[])', [insts]);
    await qq('DELETE FROM project_events WHERE project_id = ANY($1::uuid[])', [projects]);
    await qq('DELETE FROM projects WHERE id = ANY($1::uuid[])', [projects]);
    if (cust2) await qq('DELETE FROM customers WHERE id = $1', [cust2]);
    await qq('DELETE FROM doc_imports WHERE created_by = ANY($1::uuid[])', [users]);
    if (cust) await qq('DELETE FROM customers WHERE id = $1', [cust]);
    await qq('DELETE FROM sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await qq('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await restoreFlags();
    s1.kill(); s2.kill(); mock.close(); await pool.end();
  }
})();
