'use strict';
// Zarobki pracowników: ilość wykonanych prac × stawka z konta. Jedno miejsce reguł dla „Moje zarobki” i Zespół → Zarobki.
//  • Montaż: budynek zakończony w „Zakończ montaż na budynku” (dzień zakończenia); stawka za budynek albo za urządzenie.
//    Montaż oznaczony przez biuro jako wykonany bez zgłoszonych budynków liczy się w całości w dniu planowanego zakończenia.
//  • Kto wykonał: osoby zaznaczone przy kończeniu budynku albo w protokole serwisu (`zarobki.kto:<praca>`), poprawia administrator.
//    Bez zaznaczenia: przydzieleni do montażu, serwisant ze zlecenia, osoba z odczytu. Jedna osoba dostaje całość,
//    kilka dzieli się po równo (domyślnie) albo każda liczy się w całości (ustawienie `podzial`).
//  • Serwis: zlecenie wykonane (protokół), dzień wykonania. Odczyt: wykonany i niecofnięty, dzień odczytu.
//  • Zadanie z rodzajem (Montaż, Serwis, Odczyt, Praca dodatkowa) liczy się po zakończeniu: ilość × stawka wpisana w zadaniu,
//    a bez niej stawka z konta (`zadanie.praca:<zadanie>`). Zwykłe zadanie nie wchodzi do zarobków.
//  • Inne prace: wpis z nazwą, ilością i stawką. Zgłoszenie pracownika liczy się dopiero po potwierdzeniu przez administratora.
// Stawka obowiązuje od daty: zmiana nie przelicza prac sprzed tej daty.
// Zapis w system_settings (bez zmian w bazie): `stawki:<osoba>`, `zarobki.praca:<id>`, `zarobki`. Osoba = pracownik (installers),
// a gdy konto nie ma pracownika – konto (users).
const { pool } = require('../db');

const RATE = 'stawki:', JOB = 'zarobki.praca:', WHO = 'zarobki.kto:', TASK = 'zadanie.praca:', CFG = 'zarobki';
const bad = (s, m) => new (require('./operations').PolicyError)(s, m);
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const TYPES = ['montaz', 'serwis', 'odczyt', 'inne'];

/** Osoby: pracownik z kontem to jedna osoba. id = pracownik, a bez pracownika – konto. */
async function people(db = pool) {
  const q = await db.query(`SELECT i.id AS wid, i.user_id AS uid, i.name, i.is_active AS on, i.is_monter, i.is_serwisant FROM installers i
    UNION ALL SELECT NULL, u.id, coalesce(nullif(u.full_name, ''), u.login), u.is_active, false, false FROM users u WHERE NOT EXISTS (SELECT 1 FROM installers i WHERE i.user_id = u.id)`);
  const list = q.rows.map(p => ({ ...p, id: p.wid || p.uid })), by = new Map();
  for (const p of list) { by.set(p.id, p); if (p.uid) by.set(p.uid, p); }
  return { list, by };
}

const keysOf = p => [p.wid, p.uid].filter(Boolean).map(i => RATE + i);
/** Stawki osoby: { od (wersja zapisu), wersje: [{ od, montaz: { kwota, za }, serwis, odczyt, inne: [{ nazwa, stawka }] }] } – od najstarszej. */
async function rates(p, db = pool) {
  const q = await db.query(`SELECT key, value, updated_at FROM system_settings WHERE key = ANY($1)`, [keysOf(p)]);
  const row = q.rows.find(r => r.key === RATE + p.id) || q.rows[0];
  return { updated_at: row ? row.updated_at : null, wersje: row ? row.value.wersje || [] : [] };
}
const rateAt = (wersje, day) => wersje.filter(v => !v.od || v.od <= day).pop() || null;

/** Nowe stawki od dnia `od` zastępują wszystko od tego dnia; bez daty – wszystkie poprzednie. Pierwszy zapis obowiązuje także wstecz (od = null). */
async function saveRates(client, p, v, od, by) {
  const cur = await rates(p, client), keep = cur.wersje.length && od ? cur.wersje.filter(x => !x.od || x.od < od) : [];
  const wersje = [...keep, { ...v, od: keep.length ? od : null }];
  const empty = !keep.length && !v.montaz && v.serwis == null && v.odczyt == null && !v.inne.length;
  await client.query('DELETE FROM system_settings WHERE key = ANY($1) AND (key <> $2 OR $3)', [keysOf(p), RATE + p.id, empty]);
  if (empty) return [];
  await client.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [RATE + p.id, JSON.stringify({ wersje, zmienil: by })]);
  return wersje;
}

const config = async (db = pool) => ({ podzial: 'rowno', ...(((await db.query('SELECT value FROM system_settings WHERE key = $1', [CFG])).rows[0] || {}).value || {}) });
const saveConfig = v => pool.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [CFG, JSON.stringify(v)]);

// Osoby na montażu: przydzielone imiennie i z ekipy; bez przydziału – osoba, która zgłosiła budynek.
const TEAM = `(SELECT coalesce(array_agg(DISTINCT i.id), '{}') FROM installers i WHERE EXISTS (SELECT 1 FROM installation_workers w WHERE w.installation_id = x.id AND w.installer_id = i.id) OR (x.crew_id IS NOT NULL AND i.crew_id = x.crew_id))`;
const SITE = `coalesce(nullif(x.site_name, ''), b.name, '')`;

/** Wykonane prace w okresie [from, to): [{ typ, id, data, numer, opis, urzadzenia, osoby: [id], … }]. */
async function works(from, to, db = pool) {
  const [m, whole, s, o, i, zad] = await Promise.all([
    db.query(`SELECT d.id, d.work_date AS data, x.number AS numer, d.building AS opis, d.devices_count AS urzadzenia, 1 AS budynki, ${TEAM} AS osoby, d.created_by, CASE WHEN x.status IN ('wykonany', 'odebrany') THEN x.id END AS zlecenie
      FROM installation_buildings_done d JOIN installations x ON x.id = d.installation_id
      WHERE d.cancelled_at IS NULL AND x.status <> 'anulowany' AND d.work_date >= $1 AND d.work_date < $2`, [from, to]),
    db.query(`SELECT x.id, coalesce(x.planned_end, x.planned_date) AS data, x.number AS numer, ${SITE} AS opis, x.addresses, x.buildings_count, ${TEAM} AS osoby, NULL AS created_by, x.id AS zlecenie,
        coalesce(nullif((SELECT count(*)::int FROM devices v WHERE v.installation_id = x.id), 0), x.devices_planned) AS urzadzenia
      FROM installations x LEFT JOIN buildings b ON b.id = x.building_id WHERE x.status IN ('wykonany', 'odebrany') AND coalesce(x.planned_end, x.planned_date) >= $1 AND coalesce(x.planned_end, x.planned_date) < $2
        AND NOT EXISTS (SELECT 1 FROM installation_buildings_done d WHERE d.installation_id = x.id AND d.cancelled_at IS NULL)`, [from, to]),
    db.query(`SELECT o.id, to_char(o.completed_at AT TIME ZONE 'Europe/Warsaw', 'YYYY-MM-DD') AS data, o.number AS numer, concat_ws(', ', nullif(o.address, ''), nullif(o.city, '')) AS opis, o.status, coalesce(o.worker_id, o.assigned_to) AS kto
      FROM service_orders o WHERE o.status IN ('wykonane', 'zatwierdzone', 'rozliczone', 'zamkniete') AND (o.completed_at AT TIME ZONE 'Europe/Warsaw')::date >= $1 AND (o.completed_at AT TIME ZONE 'Europe/Warsaw')::date < $2`, [from, to]),
    db.query(`SELECT r.id, r.done_at AS data, concat_ws(', ', nullif(b.name, ''), nullif(b.address, '')) AS opis, r.result, r.done_by AS kto
      FROM readings r JOIN reading_schedules s ON s.id = r.schedule_id LEFT JOIN buildings b ON b.id = s.building_id WHERE r.cancelled_at IS NULL AND r.done_at >= $1 AND r.done_at < $2`, [from, to]),
    db.query(`SELECT value FROM system_settings WHERE key LIKE '${JOB}%' AND value->>'data' >= $1 AND value->>'data' < $2`, [from, to]),
    db.query(`SELECT * FROM (SELECT t.id, t.title, t.assignee_id, s.value AS v, coalesce(s.value->>'dzien', to_char(t.completed_at AT TIME ZONE 'Europe/Warsaw', 'YYYY-MM-DD')) AS data
      FROM system_settings s JOIN tasks t ON s.key = '${TASK}' || t.id WHERE s.key LIKE '${TASK}%' AND t.status = 'zakonczone' AND t.assignee_type = 'user') x WHERE data >= $1 AND data < $2`, [from, to])
  ]);
  const totalOf = require('./montaz').totalOf, day = v => String(v).slice(0, 10);
  const mont = x => ({ typ: 'montaz', id: x.id, data: day(x.data), numer: x.numer, opis: x.opis, budynki: x.budynki || totalOf(x), urzadzenia: x.urzadzenia, osoby: x.osoby.length ? x.osoby : [x.created_by].filter(Boolean), protokol: x.zlecenie && 'montaz/' + x.zlecenie });
  const list = [...m.rows.map(mont), ...whole.rows.map(mont),
    ...s.rows.map(x => ({ typ: 'serwis', protokol: 'serwis/' + x.id, id: x.id, data: x.data, numer: x.numer, opis: x.opis, osoby: [x.kto], uwaga: x.status === 'wykonane' ? 'czeka na zatwierdzenie protokołu' : '' })),
    ...o.rows.map(x => ({ typ: 'odczyt', protokol: 'odczyt/' + x.id, id: x.id, data: day(x.data), numer: '', opis: x.opis, osoby: [x.kto], uwaga: x.result === 'czesciowy' ? 'odczyt częściowy' : '' })),
    ...i.rows.map(({ value: v }) => ({ typ: 'inne', id: v.id, data: v.data, numer: '', opis: v.opis || '', nazwa: v.nazwa, ilosc: Number(v.ilosc), stawka: Number(v.stawka), czeka: v.stan !== 'potwierdzona', osoby: [v.osoba] })),
    ...zad.rows.map(x => ({ typ: x.v.typ, protokol: 'zadanie/' + x.id, id: x.id, data: x.data, numer: 'Zadanie', opis: x.v.typ === 'inne' ? '' : x.title, nazwa: x.title, zadanie: true, ilosc: Number(x.v.ilosc), stawka: x.v.stawka == null ? null : Number(x.v.stawka), osoby: [x.assignee_id] }))];
  const who = new Map((await db.query('SELECT key, value FROM system_settings WHERE key = ANY($1)', [list.map(w => WHO + w.id)])).rows.map(r => [r.key.slice(WHO.length), r.value.osoby]));
  const P = require('./protokol'), ok = await P.ready(db, list.filter(w => w.protokol).map(w => w.protokol.split('/')[1]));
  for (const w of list) { if (who.has(w.id)) w.osoby = who.get(w.id); if (w.protokol && !ok.has(w.protokol.split('/')[1])) w.protokol = null; }
  return list;
}

/** Zapis, kto wykonał pracę (budynek, montaż, serwis, odczyt). Brak listy = zostaje przydział. Zwraca imiona. */
async function setWho(client, workId, ids) {
  if (ids === undefined || ids === null) return null;
  const { by } = await people(client), ps = [...new Set((Array.isArray(ids) ? ids : []).map(i => by.get(String(i))))];
  if (!ps.length) throw bad(400, 'Zaznacz, kto wykonał pracę.');
  if (ps.length > 10 || ps.includes(undefined)) throw bad(400, 'Kto wykonał pracę: wybierz pracowników z listy.');
  await client.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [WHO + workId, JSON.stringify({ osoby: ps.map(p => p.id) })]);
  return ps;
}
const clearWho = (client, workId) => client.query('DELETE FROM system_settings WHERE key = $1', [WHO + workId]);
/** Lista do zaznaczenia: aktywni monterzy i serwisanci; on = domyślnie zaznaczeni (przydzieleni). */
async function crew(ids, db = pool) {
  const { list, by } = await people(db), on = new Set(ids.map(i => by.get(i)).filter(Boolean));
  return list.filter(p => p.on && (on.has(p) || p.is_monter || p.is_serwisant)).map(p => ({ id: p.id, name: p.name, on: on.has(p) })).sort((a, b) => b.on - a.on || a.name.localeCompare(b.name, 'pl'));
}
const teamOf = async (installationId, db = pool) => ((await db.query(`SELECT ${TEAM} AS osoby FROM installations x WHERE x.id = $1`, [installationId])).rows[0] || { osoby: [] }).osoby;

/** Stawka z konta dla rodzaju pracy; praca dodatkowa: pozycja o tej samej nazwie z „Innych prac”. */
function accountRate(v, typ, nazwa = '') {
  if (!v) return null;
  if (typ === 'montaz') return v.montaz ? v.montaz.kwota : null;
  if (typ === 'inne') { const m = (v.inne || []).find(i => i.nazwa.trim().toLowerCase() === String(nazwa).trim().toLowerCase()); return m ? m.stawka : null; }
  return v[typ] ?? null;
}

/** Rozliczenie jednej osoby z listy prac: pozycje z kwotą i sumy. Pozycja bez stawki albo bez liczby urządzeń ma kwotę null i `brak`. */
function settle(p, wersje, list, by, cfg) {
  const poz = [], sumy = Object.fromEntries(TYPES.map(t => [t, { prace: 0, ilosc: 0, kwota: 0 }]));
  for (const w of list) {
    const team = [...new Set(w.osoby.map(i => by.get(i)).filter(Boolean))];
    if (!team.includes(p)) continue;
    const v = rateAt(wersje, w.data), x = { typ: w.typ, id: w.id, data: w.data, numer: w.numer, opis: w.opis, uwaga: w.uwaga || '', protokol: w.protokol || null, osoby: team.map(t => t.id), z: team.filter(t => t !== p).map(t => t.name) }, n = cfg.podzial === 'calosc' ? 1 : team.length;
    if (w.zadanie) {
      const za = w.typ === 'montaz' && w.stawka == null && v && v.montaz ? v.montaz.za : undefined;
      Object.assign(x, { zadanie: true, nazwa: w.nazwa, za, razem: w.ilosc, osob: n, ilosc: w.ilosc / n, stawka: w.stawka != null ? w.stawka : accountRate(v, w.typ, w.nazwa) });
    } else if (w.typ === 'inne') Object.assign(x, { nazwa: w.nazwa, ilosc: w.ilosc, stawka: w.stawka, czeka: w.czeka });
    else if (w.typ === 'montaz') {
      const za = v && v.montaz ? v.montaz.za : 'budynek', all = za === 'urzadzenie' ? w.urzadzenia : w.budynki;
      Object.assign(x, { za, stawka: v && v.montaz ? v.montaz.kwota : null, razem: all, osob: n, ilosc: all == null ? null : all / n, urzadzenia: w.urzadzenia });
    } else Object.assign(x, { stawka: v && v[w.typ] != null ? v[w.typ] : null, razem: 1, osob: n, ilosc: 1 / n });
    x.brak = x.stawka == null ? 'stawka' : x.ilosc == null ? 'urzadzenia' : null;
    x.kwota = x.brak ? null : r2(x.ilosc * x.stawka);
    poz.push(x);
    if (x.czeka) continue;
    const s = sumy[w.typ]; s.prace++; s.ilosc += x.ilosc || 0; s.kwota = r2(s.kwota + (x.kwota || 0));
  }
  for (const t of TYPES) sumy[t].ilosc = r2(sumy[t].ilosc);
  poz.sort((a, b) => b.data.localeCompare(a.data) || a.typ.localeCompare(b.typ));
  return { pozycje: poz, sumy, razem: r2(TYPES.reduce((s, t) => s + sumy[t].kwota, 0)), czeka: r2(poz.filter(x => x.czeka).reduce((s, x) => s + x.kwota, 0)), braki: poz.filter(x => x.brak).length };
}

/** Czy któraś z osób ma w danym dniu stawkę za urządzenie (wtedy liczba urządzeń jest potrzebna przy zgłaszaniu budynku). */
async function perDevice(ids, day, db = pool) {
  const { by } = await people(db);
  for (const p of new Set(ids.map(i => by.get(i)).filter(Boolean))) { const v = rateAt((await rates(p, db)).wersje, day); if (v && v.montaz && v.montaz.za === 'urzadzenie') return true; }
  return false;
}

module.exports = { TYPES, JOB, RATE, WHO, TASK, r2, people, rates, rateAt, saveRates, config, saveConfig, works, settle, perDevice, setWho, clearWho, crew, teamOf };
