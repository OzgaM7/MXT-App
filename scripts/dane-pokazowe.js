// Dane pokazowe do oglądania i testowania interfejsu na LOKALNEJ bazie (nigdy na produkcji – skrypt odmawia pracy z serwerem zdalnym).
// Użycie: DATABASE_URL=postgresql://postgres@localhost:5433/mxt_shot node scripts/dane-pokazowe.js
// Konta: pokaz.admin, pokaz.kierownik, pokaz.ksiegowa, pokaz.monter, pokaz.monter2 – hasło Pokaz-2026-x
'use strict';
const host = (() => { try { return new URL(process.env.DATABASE_URL).hostname; } catch (e) { return ''; } })();
if (!['localhost', '127.0.0.1', '::1'].includes(host)) { console.error('Dane pokazowe tylko na lokalnej bazie.'); process.exit(2); }
const { spawn } = require('child_process'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const PASS = 'Pokaz-2026-x', PORT = 7980 + Math.floor(Math.random() * 15), BASE = 'http://localhost:' + PORT;
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }); };
(async () => {
  if ((await pool.query("SELECT 1 FROM users WHERE login = 'pokaz.admin'")).rowCount) { console.log('Dane pokazowe już są w bazie.'); return pool.end(); }
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  let cookie = '';
  const call = async (p, body, method) => {
    const r = await fetch(BASE + '/api/' + p, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (r.status >= 400) throw new Error(`${p}: ${r.status} ${j.error || ''}`); return j;
  };
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(BASE + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const h = await bcrypt.hash(PASS, 6), U = {};
    for (const [l, role, name, phone] of [['pokaz.admin', 'administrator', 'Adam Właściciel', '600 100 100'], ['pokaz.kierownik', 'kierownik', 'Katarzyna Kierownik', '600 100 200'],
      ['pokaz.ksiegowa', 'ksiegowosc', 'Ewa Księgowa', '600 100 300'], ['pokaz.monter', 'pracownik', 'Filip Monterski', '600 100 400'], ['pokaz.monter2', 'pracownik', 'Jan Serwisowy', '600 100 500']])
      U[l] = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, phone, must_change_password) VALUES ($1,$2,$3,$4,$5,false) RETURNING id`, [l, h, role, name, phone])).rows[0].id;
    const lg = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'pokaz.admin', password: PASS }) });
    cookie = (lg.headers.get('set-cookie') || '').split(';')[0];
    // pracownicy: konta mają wpis automatycznie albo go tworzymy
    const W = {};
    for (const [l, m, s] of [['pokaz.admin', true, false], ['pokaz.monter', true, true], ['pokaz.monter2', true, true]]) {
      let i = (await pool.query('SELECT id FROM installers WHERE user_id = $1', [U[l]])).rows[0];
      if (!i) i = (await pool.query(`INSERT INTO installers (name, user_id) SELECT full_name, id FROM users WHERE id = $1 RETURNING id`, [U[l]])).rows[0];
      await pool.query('UPDATE installers SET is_monter = $2, is_serwisant = $3 WHERE id = $1', [i.id, m, s]); W[l] = i.id;
    }
    W.brygada = (await call('d1/instalatorzy', { name: 'Piotr Podwykonawca', position: 'Monter', phone: '600 100 600' })).id;
    const D1 = ['podzielniki-i-montaze'];
    const C = {
      metrona: await call('klienci', { kind: 'firma', name: '"METRONA POLSKA POMIARY I ROZLICZENIA" SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ', email: 'biuro@metrona.example', departments: D1 }),
      apator: await call('klienci', { kind: 'firma', name: 'APATOR POWOGAZ SPÓŁKA AKCYJNA', departments: D1 }),
      sm: await call('klienci', { kind: 'spoldzielnia', name: 'SM Transportowiec w Solcu Kujawskim', phone: '52 387 00 00', address: 'Toruńska 50, Solec Kujawski', departments: D1 }),
      wm: await call('klienci', { kind: 'wspolnota', name: 'Wspólnota Mieszkaniowa Leśna 4', phone: '601 222 333', departments: D1 }),
      warsztat: await call('klienci', { kind: 'firma', name: 'Auto-Serwis Nowak', phone: '602 333 444', departments: ['sprzedaz-czesci-i-eksport'] })
    };
    const K = await call('d1/kontrakty', { customer_id: C.metrona.id, title: 'Harmonogram wymiany podzielników i montażu ciepłomierzy – 34 budynki (Centrum, Toruńska, Bydgoska)', value_net: 186000, start_date: day(-20), end_date: day(40) });
    const K2 = await call('d1/kontrakty', { customer_id: C.apator.id, title: 'Wodomierze – Osiedle Leśne', value_net: 42000, start_date: day(-5), end_date: day(60) });
    const adr = ['23 Stycznia 26', '23 Stycznia 26A', 'Toruńska 50D', 'H. Sienkiewicza 8B', 'Boh. Września 7', 'A. Mickiewicza 3A', 'Toruńska 52C', 'Boh. Września 4A', '23 Stycznia 17B', 'Toruńska 50A', 'Toruńska 50', 'Toruńska 54A', 'H. Sienkiewicza 2',
      'Toruńska 50B', 'Toruńska 50C', 'Toruńska 52D', '23 Stycznia 17A', 'Toruńska 50E', 'Dworcowa 13A', 'Toruńska 52', 'Boh. Września 15', 'Toruńska 52A', 'Bydgoska 27', 'Bydgoska 27A', 'Bydgoska 29', 'Bydgoska 29A', 'Bydgoska 31', 'Leśna 2', 'Leśna 4', 'Leśna 6'];
    const M = [];
    for (const [i, a] of adr.entries()) {
      const b = await call('d1/budynki', { customer_id: C.sm.id, name: a, address: a, city: 'Solec Kujawski', units_count: 20 + i % 5 * 6 });
      M.push(await call('d1/montaze', { building_id: b.id, project_id: K.id, planned_date: day(i < 20 ? -18 + Math.floor(i / 2) : 1 + Math.floor((i - 20) / 3)), devices_planned: 60 + i % 4 * 20, scope: 'Wymiana podzielników, montaż ciepłomierza', worker_ids: i === 3 ? [W['pokaz.admin']] : i > 25 ? [W['pokaz.monter']] : [], allow_clash: true }));
    }
    const os = await call('d1/montaze', { customer_id: C.apator.id, project_id: K2.id, site_name: 'Osiedle Leśne, Bydgoszcz', addresses: 'Leśna 10\nLeśna 12\nLeśna 14\nLeśna 16', buildings_count: 4, planned_date: day(-1), planned_end: day(4), devices_planned: 240, scope: 'Montaż wodomierzy z modułem radiowym', worker_ids: [W['pokaz.monter'], W['pokaz.monter2']], allow_clash: true });
    await call('d1/montaze/' + os.id, { status: 'w_toku' }, 'PATCH');
    // serwisy, odczyty
    for (const [n, a, d] of [['Anna Kowalska', 'Słoneczna 5 m. 12', 'Podzielnik nie wyświetla odczytu'], ['Marek Zieliński', 'Toruńska 50A m. 3', 'Cieknący wodomierz'], ['Zofia Lis', 'Leśna 4 m. 7', 'Wymiana plomby']])
      await call('serwisy', { contact_name: n, contact_phone: '603 444 555', address: a, city: 'Bydgoszcz', description: d, customer_id: C.wm.id, client_name: n }).catch(e => console.log('serwis:', e.message));
    // magazyn materiału powierzonego
    for (const c of [C.apator, C.metrona]) await call('d1/mp/zleceniodawcy', { customer_id: c.id, klient: c.id });
    const it = [];
    for (const [s, n] of [['MTR-HCA-5R', 'Podzielnik kosztów ciepła radiowy'], ['MTR-ADP-02', 'Adapter montażowy'], ['MTR-PL-10', 'Plomba numerowana']]) it.push(await call('d1/mp/pozycje', { klient: C.metrona.id, customer_id: C.metrona.id, symbol: s, name: n, unit: 'szt.' }));
    const doc = (kind, lines, x = {}) => call('d1/mp/dokumenty', { kind, project_id: K.id, doc_date: day(-3), lines, ...x });
    await doc('PRZ', [{ item_id: it[0].id, qty: 1200 }, { item_id: it[1].id, qty: 1200 }, { item_id: it[2].id, qty: 1500 }], { ext_no: 'WZ 1187/12/2026' });
    await doc('WYD', [{ item_id: it[0].id, qty: 240 }, { item_id: it[1].id, qty: 240 }], { installer_id: W['pokaz.monter'] });
    await doc('ZUZ', [{ item_id: it[0].id, qty: 90 }], { installer_id: W['pokaz.monter'] });
    // finanse
    for (const [kind, amt, desc, cat, due] of [['przychod', 48000, 'Etap I – Solec Kujawski', 'usługi', 14], ['przychod', 12500, 'Wodomierze – zaliczka', 'usługi', -6], ['koszt', 8600, 'Paliwo i noclegi', 'transport', 7], ['koszt', 15400, 'Podwykonawca – grudzień', 'podwykonawcy', 10]])
      await call('finanse', { kind, amount: amt, currency: 'PLN', description: desc, category: cat, entry_date: day(-8), due_date: day(due), invoice_no: `FV/${kind[0].toUpperCase()}/${amt}/12`, department_id: 'podzielniki-i-montaze', project_id: kind === 'przychod' && amt === 12500 ? K2.id : K.id, customer_id: kind === 'przychod' ? (amt === 12500 ? C.apator.id : C.metrona.id) : null }).catch(e => console.log('finanse:', e.message));
    for (const [t, p, d, a] of [['Zamówić plomby numerowane', 'wysoki', 2, U['pokaz.kierownik']], ['Umówić odbiór budynku Bydgoska 27', 'normalny', 5, U['pokaz.admin']], ['Uzupełnić umowę z podwykonawcą', 'pilny', -1, U['pokaz.admin']]])
      await call('tasks', { title: t, priority: p, due_date: day(d), assignee_id: a, department_id: 'podzielniki-i-montaze' });
    console.log('Dane pokazowe gotowe: montaży', M.length + 1);
  } finally { srv.kill(); await pool.end(); }
})().catch(e => { console.error(e); process.exit(1); });
