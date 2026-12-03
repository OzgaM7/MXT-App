// Testy magazynu materiału powierzonego: zleceniodawcy z osobnymi katalogami, podmagazyny projektów, wydania pracownikom,
// zwroty i zużycie, brak przesunięć między projektami i zleceniodawcami (API i baza), stany, anulowanie, protokół PDF,
// raport tygodniowy PDF, uprawnienia. Dane robocze z prefiksem [T-MP] są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), path = require('path'), http = require('http'), assert = require('assert/strict');
const ExcelJS = require('exceljs'), PDFDocument = require('pdfkit');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { relaxPasswordFlags, testPort, warsawDay } = require('./_setup');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
const T = '[T-MP]', TAG = Date.now().toString().slice(-6), DEP = 'podzielniki-i-montaze';

// Atrapa API Claude dla odczytu dokumentu z towarem (drugi serwer z DOC_AI=live).
let nextDoc = null;
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const body = JSON.parse(b || '{}');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'msg_mp', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(nextDoc) }],
      stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 300 } }));
  });
});
const pdfOf = text => new Promise(res => { const d = new PDFDocument(); const c = []; d.on('data', x => c.push(x)); d.on('end', () => res(Buffer.concat(c))); d.text(text); d.end(); });

(async () => {
  await new Promise(r => mock.listen(0, r));
  const P = testPort(6900, 200), P2 = P + 211;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: P, WORKERS: '0', AI_MODE: 'test', ANTHROPIC_API_KEY: '', DOC_AI: '' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: P2, WORKERS: '0', AI_MODE: 'test', DOC_AI: 'live', ANTHROPIC_API_KEY: 'sk-ant-test',
    ANTHROPIC_BASE_URL: 'http://localhost:' + mock.address().port }, stdio: ['ignore', 'ignore', 'inherit'] });
  const base = 'http://localhost:' + P, base2 = 'http://localhost:' + P2;
  const call = async (p, body, cookie, method) => {
    const r = await fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.clone().json().catch(() => ({})), h: r.headers, buf: async () => Buffer.from(await r.arrayBuffer()) };
  };
  const restoreFlags = await relaxPasswordFlags(pool);
  const users = [], custs = [], projects = [], insts = [], PASS = 'Mp-Test-2026x';
  try {
    for (const b of [base, base2]) for (let i = 0; i < 80; i++) { try { await fetch(b + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4);
    const mkUser = async (login, role) => {
      users.push((await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [login, hash, role, T + ' ' + login])).rows[0].id);
      return (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password: PASS }) })).headers.get('set-cookie').split(';')[0];
    };
    const A = await mkUser('tmp.admin' + TAG, 'administrator'), KS = await mkUser('tmp.ksieg' + TAG, 'ksiegowosc'), PR = await mkUser('tmp.prac' + TAG, 'pracownik');
    const cust = async n => { const id = (await pool.query(`INSERT INTO customers (kind, name, departments) VALUES ('firma', $1, '{${DEP}}') RETURNING id`, [`${T} ${n} ${TAG}`])).rows[0].id; custs.push(id); return id; };
    const proj = async (c, n, status = 'w_realizacji') => { const id = (await pool.query(`INSERT INTO projects (number, department_id, customer_id, title, status) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [`TMP/${TAG}/${n}`, DEP, c, `${T} projekt ${n}`, status])).rows[0].id; projects.push(id); return id; };
    const MER = await cust('Mertona'), APA = await cust('Apator Powogaz');
    const M1 = await proj(MER, 'M1'), M2 = await proj(MER, 'M2'), AP1 = await proj(APA, 'A1');
    const W1 = (await pool.query(`INSERT INTO installers (name, is_monter) VALUES ($1, true) RETURNING id`, [T + ' Jan Monter'])).rows[0].id;
    const W2 = (await pool.query(`INSERT INTO installers (name, is_monter) VALUES ($1, true) RETURNING id`, [T + ' Adam Monter'])).rows[0].id;
    insts.push(W1, W2);

    // ---------- zleceniodawcy i katalogi ----------
    const OTHER = await cust('Wspólnota bez materiału'); await proj(OTHER, 'W1');
    let r = await call('d1/mp/klienci', null, A); ok(r.s === 200 && [MER, APA, OTHER].every(id => r.j.some(c => c.id === id)), 'lista klientów do dodania');
    eq((await call('d1/mp/pozycje', { customer_id: MER, symbol: 'X1', name: 'Przed dodaniem' }, A)).s, 400, 'katalog tylko dla zleceniodawcy magazynu');
    for (const c of [MER, APA]) eq((await call('d1/mp/zleceniodawcy', { customer_id: c }, A)).s, 201, 'dodanie zleceniodawcy');
    eq((await call('d1/mp/zleceniodawcy', { customer_id: MER }, A)).s, 409, 'ponowne dodanie: 409');
    eq((await call('d1/mp/zleceniodawcy', { customer_id: OTHER }, KS)).s, 403, 'księgowość nie dodaje zleceniodawców');
    eq((await call('d1/mp/zleceniodawcy', { customer_id: OTHER }, A)).s, 201, 'dodanie trzeciego (pomyłka)');
    eq((await call('d1/mp/zleceniodawcy/' + OTHER, null, A, 'DELETE')).s, 200, 'usunięcie nieużywanego zleceniodawcy');
    r = await call('d1/mp/zleceniodawcy', null, A);
    ok(!r.j.some(z => z.id === OTHER), 'klient działu bez rejestracji nie jest zleceniodawcą magazynu');
    ok(r.s === 200 && r.j.some(z => z.id === MER && z.projekty === 2) && r.j.some(z => z.id === APA && z.projekty === 1), 'zleceniodawcy z liczbą projektów');
    r = await call('d1/mp/projekty?klient=' + MER, null, A); ok(r.j.length === 2 && r.j.every(p => [M1, M2].includes(p.id)), 'projekty (podmagazyny) Mertony');
    const item = async (c, symbol, name) => { const x = await call('d1/mp/pozycje', { customer_id: c, symbol, name }, A); eq(x.s, 201, 'pozycja ' + symbol); return x.j.id; };
    const MI = await item(MER, 'E-ITN 30.51', 'Podzielnik radiowy'), MR = await item(MER, 'RM-1', 'Moduł radiowy');
    const AI = await item(APA, 'AT-WMB', 'Wodomierz Apator');
    eq((await call('d1/mp/pozycje', { customer_id: MER, symbol: 'e-itn 30.51 ', name: 'Duplikat' }, A)).s, 409, 'to samo oznaczenie u zleceniodawcy: 409');
    eq((await call('d1/mp/pozycje', { customer_id: APA, symbol: 'E-ITN 30.51', name: 'Inny zleceniodawca' }, A)).s, 201, 'to samo oznaczenie u innego zleceniodawcy: dozwolone (osobne katalogi)');
    r = await call('d1/mp/pozycje?klient=' + MER, null, A); ok(r.j.length === 2 && !r.j.some(i => i.id === AI), 'katalog Mertony bez pozycji Apatora');

    // ---------- przyjęcie, wydanie, zwrot, zużycie ----------
    const doc = (b, c = A) => call('d1/mp/dokumenty', b, c);
    const day = warsawDay(0);
    r = await doc({ kind: 'PRZ', project_id: M1, doc_date: day, ext_no: 'WZ/' + TAG, lines: [{ item_id: MI, qty: 100 }, { item_id: MR, qty: 20 }] });
    ok(r.s === 201 && /^MP-PRZ\//.test(r.j.number) && r.j.lines.length === 2 && r.j.ext_no === 'WZ/' + TAG, 'przyjęcie od Mertony na projekt M1');
    const PRZ1 = r.j.id;
    r = await doc({ kind: 'PRZ', project_id: M1, lines: [{ item_id: AI, qty: 5 }] }); ok(r.s === 400 && /innego zleceniodawcy/.test(r.j.error), 'pozycja Apatora w projekcie Mertony: odmowa');
    r = await doc({ kind: 'PRZ', project_id: AP1, lines: [{ item_id: MI, qty: 5 }] }); eq(r.s, 400, 'pozycja Mertony w projekcie Apatora: odmowa');
    r = await doc({ kind: 'PRZ', project_id: M1, customer_id: APA, lines: [{ item_id: MI, qty: 5 }] }); eq(r.s, 400, 'projekt podany z innym zleceniodawcą: odmowa');
    r = await doc({ kind: 'WYD', project_id: M1, lines: [{ item_id: MI, qty: 5 }] }); eq(r.s, 400, 'wydanie bez pracownika: 400');
    r = await doc({ kind: 'WYD', project_id: M1, installer_id: W1, lines: [{ item_id: MI, qty: 30 }, { item_id: MR, qty: 5 }] }); ok(r.s === 201 && r.j.installer_name === T + ' Jan Monter', 'wydanie pracownikowi');
    const WYD1 = r.j.id;
    r = await doc({ kind: 'WYD', project_id: M1, installer_id: W2, lines: [{ item_id: MI, qty: 71 }] }); ok(r.s === 409 && /Za mało/.test(r.j.error), 'wydanie ponad stan magazynu projektu: 409');
    r = await doc({ kind: 'WYD', project_id: M2, installer_id: W1, lines: [{ item_id: MI, qty: 1 }] }); eq(r.s, 409, 'materiał projektu M1 niedostępny w projekcie M2 (osobny podmagazyn)');
    r = await doc({ kind: 'ZUZ', project_id: M1, installer_id: W1, lines: [{ item_id: MI, qty: 20 }] }); eq(r.s, 201, 'zużycie (zamontowano) 20');
    r = await doc({ kind: 'ZWR', project_id: M1, installer_id: W1, lines: [{ item_id: MI, qty: 11 }] }); ok(r.s === 409 && /ma tylko 10/.test(r.j.error), 'zwrot ponad to, co ma pracownik: 409');
    r = await doc({ kind: 'ZWR', project_id: M1, installer_id: W2, lines: [{ item_id: MI, qty: 1 }] }); eq(r.s, 409, 'zwrot od pracownika, który nic nie dostał: 409');
    r = await doc({ kind: 'ZUZ', project_id: M2, installer_id: W1, lines: [{ item_id: MI, qty: 1 }] }); eq(r.s, 409, 'zużycie materiału z M1 w projekcie M2: odmowa');
    r = await doc({ kind: 'ZWR', project_id: M1, installer_id: W1, lines: [{ item_id: MI, qty: 4 }] }); eq(r.s, 201, 'zwrot 4 od pracownika');
    r = await doc({ kind: 'ZWZ', project_id: M1, lines: [{ item_id: MR, qty: 15 }] }); eq(r.s, 201, 'zwrot do zleceniodawcy 15 modułów');
    r = await doc({ kind: 'KOR', project_id: M1, lines: [{ item_id: MI, qty: -2 }] }); eq(r.s, 201, 'korekta −2 (inwentaryzacja)');
    r = await doc({ kind: 'KOR', project_id: M1, lines: [{ item_id: MI, qty: -1000 }] }); eq(r.s, 409, 'korekta poniżej zera: 409');
    r = await doc({ kind: 'WYD', project_id: M1, installer_id: W1, lines: [{ item_id: MI, qty: -3 }] }); eq(r.s, 400, 'ujemna ilość w wydaniu: 400');
    r = await doc({ kind: 'PRZ', project_id: 'xyz', lines: [{ item_id: MI, qty: 1 }] }); eq(r.s, 400, 'nieprawidłowy projekt: 400');
    const OTHER_P = projects[projects.length - 1];
    r = await doc({ kind: 'PRZ', project_id: OTHER_P, lines: [{ item_id: MI, qty: 1 }] }); ok(r.s === 400 && /nie jest zleceniodawcą/.test(r.j.error), 'projekt klienta spoza magazynu: odmowa');
    eq((await call('d1/mp/zleceniodawcy/' + MER, null, A, 'DELETE')).s, 409, 'nie można usunąć zleceniodawcy z ruchami');

    // ---------- stany ----------
    // MI: przyjęto 100, wydano 30, zużyto 20, zwrot 4, korekta −2 → magazyn 100−30+4−2 = 72, u pracownika 30−20−4 = 6.
    // MR: przyjęto 20, wydano 5, zwrot do zlec. 15 → magazyn 0, u pracownika 5.
    r = await call('d1/mp/stany?klient=' + MER, null, A);
    const s = id => r.j.items.find(x => x.item_id === id && x.project_id === M1);
    ok(s(MI).magazyn === 72 && s(MI).u_pracownikow === 6 && s(MI).zuzyto === 20 && s(MI).przyjeto === 100, 'stan podzielników: magazyn 72, u pracowników 6, zużyto 20');
    ok(s(MR).magazyn === 0 && s(MR).u_pracownikow === 5 && s(MR).zwrot_zl === 15, 'stan modułów: magazyn 0, u pracownika 5, zwrot do zlec. 15');
    ok(r.j.workers.some(w => w.installer_id === W1 && w.item_id === MI && w.ilosc === 6), 'stan pracownika Jan: 6 podzielników');
    ok(!r.j.items.some(x => x.project_id === M2), 'projekt M2 bez materiału (brak przesunięć)');
    r = await call('d1/mp/stany?klient=' + APA, null, A); ok(!r.j.items.length, 'Apator: osobne stany, bez materiału Mertony');

    // ---------- reguły w bazie (niezależnie od API) ----------
    await assert.rejects(pool.query(`INSERT INTO cm_lines (doc_id, item_id, qty) VALUES ($1, $2, 1)`, [PRZ1, AI]), /innego zleceniodawcy/); passed++;
    await assert.rejects(pool.query(`INSERT INTO cm_docs (number, kind, customer_id, project_id) VALUES ($1, 'PRZ', $2, $3)`, ['TMP-X-' + TAG, APA, M1]), /nie należy/); passed++;
    await assert.rejects(pool.query(`INSERT INTO cm_lines (doc_id, item_id, qty) VALUES ($1, $2, -1)`, [PRZ1, MI]), /dodatnia/); passed++;

    // ---------- dokumenty, PDF, anulowanie ----------
    r = await call('d1/mp/dokumenty?klient=' + MER + '&rodzaj=WYD', null, A); ok(r.j.length === 1 && r.j[0].id === WYD1 && r.j[0].qty_sum === 35, 'lista wydań z filtrem');
    r = await call('d1/mp/dokumenty?klient=' + MER + '&pracownik=' + W1, null, A); eq(r.j.length, 3, 'filtr pracownika: WYD, ZUZ, ZWR (odmowy nie zapisują dokumentów)');
    r = await call('d1/mp/dokumenty/' + WYD1 + '/pdf', null, A);
    ok(r.s === 200 && r.h.get('content-type') === 'application/pdf' && (await r.buf()).subarray(0, 5).toString() === '%PDF-', 'protokół wydania PDF');
    r = await call('d1/mp/dokumenty/' + PRZ1 + '/anuluj', { powod: 'test anulowania' }, A); ok(r.s === 409 && /poniżej zera/.test(r.j.error), 'anulowanie przyjęcia, z którego wydano: 409');
    r = await doc({ kind: 'PRZ', project_id: M2, lines: [{ item_id: MI, qty: 3 }] }); const PRZ2 = r.j.id;
    r = await call('d1/mp/dokumenty/' + PRZ2 + '/anuluj', { powod: 'x' }, A); eq(r.s, 400, 'anulowanie bez powodu: 400');
    r = await call('d1/mp/dokumenty/' + PRZ2 + '/anuluj', { powod: 'pomyłka – zły projekt' }, A); eq(r.s, 200, 'anulowanie błędnego przyjęcia');
    eq((await call('d1/mp/dokumenty/' + PRZ2 + '/anuluj', { powod: 'drugi raz' }, A)).s, 409, 'ponowne anulowanie: 409');
    r = await call('d1/mp/stany?klient=' + MER + '&projekt=' + M2, null, A); ok(!r.j.items.length || r.j.items.every(x => x.magazyn === 0), 'anulowany dokument nie liczy się do stanu');

    // ---------- raport tygodniowy ----------
    r = await call(`d1/mp/raport?klient=${MER}&tydzien=${day}`, null, A);
    ok(r.s === 200 && r.j.from <= day && r.j.to >= day && new Date(r.j.from + 'T12:00:00Z').getUTCDay() === 1, 'raport: tydzień od poniedziałku');
    ok(r.j.moves.filter(m => m.kind === 'WYD').length === 2 && !r.j.moves.some(m => m.doc_id === PRZ2), 'raport: wydania, bez anulowanych');
    ok(r.j.stock.items.find(x => x.item_id === MI && x.project_id === M1).magazyn === 72, 'raport: stan na koniec tygodnia');
    r = await call(`d1/mp/raport?klient=${MER}&od=2020-01-06&do=2020-01-12`, null, A); ok(!r.j.moves.length && !r.j.stock.items.length, 'raport za stary tydzień: pusty, stan na tamten dzień 0');
    eq((await call(`d1/mp/raport?klient=${MER}&od=2026-12-10&do=2026-12-01`, null, A)).s, 400, 'raport: od > do: 400');
    r = await call(`d1/mp/raport.pdf?klient=${MER}&tydzien=${day}`, null, A);
    ok(r.s === 200 && /Raport_wydan_/.test(r.h.get('content-disposition')) && (await r.buf()).length > 2000, 'raport tygodniowy PDF');
    r = await call(`d1/mp/raport.pdf?klient=${MER}&projekt=${M1}&tydzien=${day}`, null, A); eq(r.s, 200, 'raport PDF dla jednego projektu');

    // ---------- edycja dokumentu ----------
    r = await call('d1/mp/dokumenty/' + WYD1 + '/pdf', null, A); eq(r.s, 200, 'PDF przed edycją');
    r = await call('d1/mp/dokumenty/' + WYD1, { lines: [{ item_id: MI, qty: 25 }, { item_id: MR, qty: 5 }], note: 'poprawiona ilość' }, A, 'PATCH');
    ok(r.s === 200 && r.j.lines.find(l => l.item_id === MI).qty === 25 && r.j.note === 'poprawiona ilość' && r.j.updated_at, 'edycja ilości w wydaniu');
    r = await call('d1/mp/stany?klient=' + MER + '&projekt=' + M1, null, A);
    ok(r.j.items.find(x => x.item_id === MI).magazyn === 77 && r.j.workers.find(w => w.installer_id === W1 && w.item_id === MI).ilosc === 1, 'po edycji: magazyn 77, u pracownika 1');
    r = await call('d1/mp/dokumenty/' + WYD1, { lines: [{ item_id: MI, qty: 20 }, { item_id: MR, qty: 5 }] }, A, 'PATCH');
    ok(r.s === 409 && /poniżej zera|miałby/.test(r.j.error), 'edycja, po której pracownik miałby ujemny stan (już zamontował): 409');
    r = await call('d1/mp/dokumenty/' + WYD1, { project_id: AP1 }, A, 'PATCH'); eq(r.s, 400, 'edycja: projekt innego zleceniodawcy – odmowa');
    r = await call('d1/mp/dokumenty/' + WYD1, { lines: [{ item_id: AI, qty: 1 }] }, A, 'PATCH'); eq(r.s, 400, 'edycja: pozycja innego zleceniodawcy – odmowa');
    r = await call('d1/mp/dokumenty/' + WYD1, { installer_id: W2 }, A, 'PATCH'); eq(r.s, 409, 'edycja: zmiana pracownika, gdy materiał jest już rozliczony – 409');
    r = await call('d1/mp/dokumenty/' + WYD1, { doc_date: '2026-11-30' }, A, 'PATCH'); ok(r.s === 200 && String(r.j.doc_date).startsWith('2026-11'), 'edycja daty');
    eq((await call('d1/mp/dokumenty/' + WYD1, { lines: [] }, A, 'PATCH')).s, 400, 'edycja: dokument bez pozycji – 400');
    eq((await call('d1/mp/dokumenty/' + WYD1, { note: 'x' }, KS, 'PATCH')).s, 403, 'księgowość nie edytuje dokumentów');

    // ---------- usuwanie dokumentu ----------
    eq((await call('d1/mp/dokumenty/' + PRZ1, null, A, 'DELETE')).s, 409, 'usunięcie przyjęcia, z którego wydano: 409');
    r = await doc({ kind: 'WYD', project_id: M1, installer_id: W2, lines: [{ item_id: MI, qty: 7 }] }); const WYD2 = r.j.id;
    r = await call('d1/mp/dokumenty/' + WYD2, null, A, 'DELETE'); eq(r.s, 200, 'usunięcie błędnego wydania');
    eq((await call('d1/mp/dokumenty/' + WYD2, null, A)).s, 404, 'usunięty dokument nie istnieje');
    r = await call('d1/mp/stany?klient=' + MER + '&projekt=' + M1, null, A);
    ok(r.j.items.find(x => x.item_id === MI).magazyn === 77 && !r.j.workers.some(w => w.installer_id === W2 && w.ilosc), 'po usunięciu stan wraca');
    ok((await pool.query(`SELECT 1 FROM audit_logs WHERE action = 'magazyn_powierzony.usuniecie' AND resource_id = $1`, [WYD2])).rows.length, 'usunięcie zapisane w dzienniku audytu');
    eq((await call('d1/mp/dokumenty/' + PRZ2, null, A, 'DELETE')).s, 200, 'usunięcie anulowanego dokumentu');

    // ---------- usuwanie pozycji ----------
    eq((await call('d1/mp/pozycje/' + MI, null, A, 'DELETE')).s, 409, 'pozycji z ruchami nie można usunąć');
    const UNUSED = (await call('d1/mp/pozycje', { customer_id: MER, symbol: 'DO-USUN', name: 'Pomyłka' }, A)).j.id;
    eq((await call('d1/mp/pozycje/' + UNUSED, null, A, 'DELETE')).s, 200, 'usunięcie nieużywanej pozycji');

    // ---------- wczytanie dokumentu z towarem: CSV / Excel ----------
    const b64 = b => Buffer.from(b).toString('base64');
    const csv = 'Lp.;Oznaczenie;Nazwa;Ilość;J.m.\n1;e-itn 30.51;Podzielnik;10;szt.\n2;NOWY-' + TAG + ';Nowy element montażowy;5,5;kpl.\nRazem;;;15,5;\n';
    r = await call('d1/mp/odczyt', { klient: MER, plik: b64(csv), nazwa: 'wz.csv' }, A);
    ok(r.s === 201 && r.j.tryb === 'arkusz' && r.j.propozycja.lines.length === 2, 'CSV: dwie pozycje (bez wiersza „Razem”)');
    const L = r.j.propozycja.lines;
    ok(L[0].item_id === MI && !L[0].nowa && L[0].qty === 10, 'CSV: oznaczenie dopasowane do katalogu (wielkość liter bez znaczenia)');
    ok(L[1].nowa && L[1].symbol === 'NOWY-' + TAG && L[1].qty === 5.5 && L[1].unit === 'kpl.', 'CSV: nowa pozycja z ilością dziesiętną i jednostką');
    const IMP1 = r.j.id;
    r = await doc({ kind: 'PRZ', project_id: M1, ext_no: 'WZ-CSV', import_id: IMP1, lines: [{ item_id: MI, qty: 10 }], new_items: [{ symbol: L[1].symbol, name: L[1].name, unit: L[1].unit, qty: 5.5 }] });
    ok(r.s === 201 && r.j.lines.length === 2 && r.j.plik && r.j.plik.id === IMP1, 'przyjęcie z dokumentu: nowa pozycja w katalogu, plik dołączony');
    r = await call('d1/mp/pozycje?klient=' + MER, null, A); ok(r.j.some(i => i.symbol === 'NOWY-' + TAG && i.unit === 'kpl.'), 'nowa pozycja w katalogu zleceniodawcy');
    r = await call('d1/mp/odczyt/' + IMP1 + '/plik', null, A); ok(r.s === 200 && /attachment/.test(r.h.get('content-disposition')), 'pobranie wczytanego pliku');
    r = await call('d1/mp/odczyt', { klient: MER, plik: b64(csv), nazwa: 'wz.csv' }, A); ok(/był już przyjęty/.test(r.j.duplikat), 'ten sam plik drugi raz: ostrzeżenie o duplikacie');
    r = await call('d1/mp/odczyt', { klient: MER, plik: b64(csv), nazwa: 'wz.csv' }, KS); eq(r.s, 403, 'księgowość nie wczytuje dokumentów');
    r = await call('d1/mp/odczyt', { klient: MER, plik: b64('a;b\n1;2'), nazwa: 'x.csv' }, A); ok(r.s === 400 && /nagłówków/.test(r.j.error), 'CSV bez nagłówków: 400');
    r = await doc({ kind: 'WYD', project_id: M1, installer_id: W1, new_items: [{ symbol: 'X', name: 'Xx', qty: 1 }] }); eq(r.s, 400, 'nowe pozycje tylko przy przyjęciu');
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('WZ');
    ws.addRow(['Wydanie zewnętrzne WZ 77']); ws.addRow([]); ws.addRow(['Indeks', 'Nazwa towaru', 'J.m.', 'Ilość']); ws.addRow(['RM-1', 'Moduł radiowy', 'szt.', 3]);
    r = await call('d1/mp/odczyt', { klient: MER, plik: (await wb.xlsx.writeBuffer()).toString('base64'), nazwa: 'wz.xlsx' }, A);
    ok(r.s === 201 && r.j.tryb === 'arkusz' && r.j.propozycja.lines.length === 1 && r.j.propozycja.lines[0].item_id === MR && r.j.propozycja.lines[0].qty === 3, 'Excel: nagłówek w 3. wierszu, pozycja dopasowana po oznaczeniu');
    r = await call('d1/mp/odczyt', { klient: MER, plik: (await pdfOf('WZ')).toString('base64'), nazwa: 'wz.pdf' }, A);
    ok(r.s === 201 && r.j.tryb === 'reczny' && r.j.propozycja === null && /wyłączony/.test(r.j.uwaga), 'PDF bez AI: plik zapisany, pozycje do wpisania ręcznie');

    // ---------- odczyt PDF przez AI (atrapa): WZ i harmonogram (inny dokument) ----------
    const A2 = (await fetch(base2 + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'tmp.admin' + TAG, password: PASS }) })).headers.get('set-cookie').split(';')[0];
    const call2 = async (pth, body) => { const x = await fetch(base2 + '/api/' + pth, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: A2 }, body: JSON.stringify(body) }); return { s: x.status, j: await x.json() }; };
    nextDoc = { document_type: 'wz', document_number: 'WZ 1187/11/2026', document_date: '2026-11-24', issuer: 'Mertona Sp. z o.o.', recipient: 'MXT', project_hint: 'SM Rubinkowo',
      items: [{ symbol: 'E-ITN 30.51', name: 'Podzielnik', quantity: 240, unit: 'szt.' }, { symbol: 'PL-10', name: 'Plomba', quantity: 300, unit: 'szt.' }], uncertain: '' };
    r = await call2('d1/mp/odczyt', { klient: MER, plik: (await pdfOf('WZ 1187')).toString('base64'), nazwa: 'wz-1187.pdf' });
    ok(r.s === 201 && r.j.tryb === 'ai' && r.j.propozycja.ext_no === 'WZ 1187/11/2026' && r.j.propozycja.doc_date === '2026-11-24' && !r.j.propozycja.ostrzezenie, 'AI: WZ odczytany (numer, data)');
    ok(r.j.propozycja.lines[0].item_id === MI && r.j.propozycja.lines[1].nowa, 'AI: pozycja z katalogu dopasowana, nieznana jako nowa');
    nextDoc = { document_type: 'harmonogram', document_number: '', document_date: '', issuer: 'Mertona', recipient: '', project_hint: '', items: [], uncertain: '' };
    r = await call2('d1/mp/odczyt', { klient: MER, plik: (await pdfOf('Harmonogram')).toString('base64'), nazwa: 'harmonogram.pdf' });
    ok(r.s === 201 && /harmonogram montaży/i.test(r.j.propozycja.ostrzezenie) && !r.j.propozycja.lines.length, 'AI: harmonogram rozpoznany jako inny dokument – odesłanie do zakładki Harmonogram');

    // ---------- uprawnienia ----------
    eq((await call('d1/mp/stany?klient=' + MER, null, KS)).s, 200, 'księgowość: podgląd stanów');
    eq((await call(`d1/mp/raport.pdf?klient=${MER}`, null, KS)).s, 200, 'księgowość: raport PDF');
    eq((await doc({ kind: 'PRZ', project_id: M1, lines: [{ item_id: MI, qty: 1 }] }, KS)).s, 403, 'księgowość nie wystawia dokumentów');
    eq((await call('d1/mp/pozycje', { customer_id: MER, symbol: 'X', name: 'Xx' }, KS)).s, 403, 'księgowość nie zmienia katalogu');
    eq((await call('d1/mp/stany?klient=' + MER, null, PR)).s, 403, 'pracownik: brak dostępu do magazynu');
    eq((await call('d1/mp/zleceniodawcy')).s, 401, 'bez logowania: 401');

    // ---------- katalog: zmiana pozycji ----------
    eq((await call('d1/mp/pozycje/' + MI, { symbol: 'NOWE' }, A, 'PATCH')).s, 409, 'oznaczenia pozycji z ruchami nie można zmienić');
    r = await call('d1/mp/pozycje/' + MR, { is_active: false }, A, 'PATCH'); ok(r.s === 200 && r.j.is_active === false, 'wycofanie pozycji');
    eq((await doc({ kind: 'PRZ', project_id: M1, lines: [{ item_id: MR, qty: 1 }] })).s, 400, 'przyjęcie wycofanej pozycji: 400');
    eq((await doc({ kind: 'ZUZ', project_id: M1, installer_id: W1, lines: [{ item_id: MR, qty: 5 }] })).s, 201, 'wycofana pozycja: zużycie tego, co ma pracownik – dozwolone');

    console.log(`OK: testy magazynu materiału powierzonego przeszły (${passed} sprawdzeń)`);
  } finally {
    const qq = (s, p) => pool.query(s, p).catch(e => console.error('sprzątanie:', e.message));
    await qq('DELETE FROM cm_imports WHERE customer_id = ANY($1::uuid[])', [custs]);
    await qq('DELETE FROM cm_docs WHERE project_id = ANY($1::uuid[])', [projects]);
    await qq('DELETE FROM cm_items WHERE customer_id = ANY($1::uuid[])', [custs]);
    await qq('DELETE FROM cm_clients WHERE customer_id = ANY($1::uuid[])', [custs]);
    await qq('DELETE FROM projects WHERE id = ANY($1::uuid[])', [projects]);
    await qq('DELETE FROM installers WHERE id = ANY($1::uuid[])', [insts]);
    await qq('DELETE FROM customers WHERE id = ANY($1::uuid[])', [custs]);
    await qq('DELETE FROM sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await qq('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await restoreFlags();
    srv.kill(); srv2.kill(); mock.close(); await pool.end();
  }
})().catch(e => { console.error('BŁĄD:', e.message); process.exitCode = 1; });
