'use strict';
// Protokoły wykonanych zleceń (dział Ciepłomierze i podzielniki → Protokoły): montaż, serwis, odczyt i zadanie z rodzajem.
// Jedno miejsce reguł: skąd biorą się dane, kiedy protokół powstaje i kto widzi kwoty.
//  • Protokół powstaje po zakończeniu zlecenia. Numer: PO – montaż, PS – serwis, PW – odczyt i zadanie. Jedno zlecenie = jeden numer;
//    ponowne zakończenie albo zmiana danych dodaje wersję tego samego dokumentu.
//  • W dokumencie zapisuje się wersja BEZ kwot (dla klienta). Pełny protokół (stawki, zarobki, przychód, wynik) powstaje w chwili otwarcia
//    z aktualnych danych i jest tylko dla administratora. Pracownik dostaje protokół z własnym wynagrodzeniem.
//  • Przychód: faktury i wpisy przypisane do zlecenia w Finansach, a gdy ich nie ma – kwota wpisana ręcznie (`zlecenie.przychod:<id>`).
//    Koszt pracy liczy lib/zarobki.js. Materiały i inne koszty: księga kosztów bez ewidencji czasu (praca nie liczy się dwa razy).
const { pool } = require('../db');
const docs = require('./docs');
const Z = require('./zarobki');
const { addDays } = require('./dni');

const DEP = 'podzielniki-i-montaze', INCOME = 'zlecenie.przychod:';
// Nazwa w adresie → rodzaj powiązania w dokumentach.
const KINDS = { montaz: 'installation', serwis: 'service_order', odczyt: 'reading', zadanie: 'task' };
const TITLE = { montaz: ['Protokół odbioru', 'PO'], serwis: ['Protokół serwisowy', 'PS'], odczyt: ['Protokół wykonania', 'PW'], zadanie: ['Protokół wykonania', 'PW'] };
const TYP = { montaz: 'Montaż', serwis: 'Serwis', odczyt: 'Odczyt', inne: 'Praca dodatkowa' };
const FIN = { montaz: 'installation_id', serwis: 'service_order_id', odczyt: 'reading_id' };
const DEV = { podzielnik: 'Podzielnik kosztów', wodomierz: 'Wodomierz', cieplomierz: 'Ciepłomierz', modul_radiowy: 'Moduł radiowy', inny: 'Inne' };
const SRV_DONE = ['wykonane', 'zatwierdzone', 'rozliczone', 'zamkniete'];
const NUMBER = /[A-Z]{2}\/\d{4}\/\d+/;
const bad = (s, m) => new (require('./operations').PolicyError)(s, m);
const day = v => v ? String(v).slice(0, 10) : null;
const join = (...a) => a.filter(Boolean).join(', ');
const PLDAY = c => `to_char(${c} AT TIME ZONE 'Europe/Warsaw', 'YYYY-MM-DD')`;

const docOf = async (db, kind, id, own) => (await db.query(`SELECT d.id, d.title, d.current_version, v.content FROM documents d LEFT JOIN document_versions v ON v.document_id = d.id AND v.version = d.current_version
  WHERE d.id = $1 OR (d.kind = 'protokol' AND d.related_type = $2 AND d.related_id = $3) ORDER BY (d.id = $1) DESC NULLS LAST, d.created_at LIMIT 1`, [own || null, KINDS[kind], id])).rows[0] || null;

// Materiały wydane z magazynu firmy na zlecenie (wydania minus zwroty).
const stock = async (db, kind, id) => (await db.query(`SELECT i.name AS nazwa, (-sum(m.qty))::float AS ilosc, i.unit AS jm FROM stock_moves m JOIN stock_docs d ON d.id = m.doc_id JOIN stock_items i ON i.id = m.item_id
  WHERE d.related_type = $1 AND d.related_id = $2 AND d.kind IN ('RW', 'ZW') AND d.status = 'zatwierdzony' GROUP BY i.name, i.unit HAVING sum(m.qty) <> 0 ORDER BY i.name`, [KINDS[kind], id])).rows;

/** Dane protokołu bez kwot. over (serwis w trakcie zapisu): { content, podpis }. null = nie ma takiego zlecenia. */
async function build(db, kind, id, over = {}) {
  const who = await Z.people(db), names = ids => [...new Set(ids.map(i => who.by.get(i)).filter(Boolean))];
  const whoOf = async (work, def) => { const w = (await db.query('SELECT value FROM system_settings WHERE key = $1', [Z.WHO + work])).rows[0]; return w ? w.value.osoby : def.filter(Boolean); };
  const base = { kind, id, kontakt: '', projekt: '', zakres: '', wykonano: '', uwagi: '', ilosc: null, budynki: [], urzadzenia: [], materialy: [], zdjecia: 0, odebral: '', prace: [id] };
  let d, ids;
  if (kind === 'montaz') {
    const x = (await db.query(`SELECT x.*, ${PLDAY('x.created_at')} AS zlecono, coalesce(nullif(x.site_name, ''), b.name) AS obiekt, coalesce(nullif(replace(x.addresses, E'\n', '; '), ''), concat_ws(', ', nullif(b.address, ''), nullif(b.city, ''))) AS adres,
        coalesce(cx.name, cb.name, cp.name) AS klient, p.number AS p_nr, p.title AS p_t FROM installations x LEFT JOIN buildings b ON b.id = x.building_id LEFT JOIN customers cx ON cx.id = x.customer_id
        LEFT JOIN customers cb ON cb.id = b.customer_id LEFT JOIN projects p ON p.id = x.project_id LEFT JOIN customers cp ON cp.id = p.customer_id WHERE x.id = $1`, [id])).rows[0];
    if (!x) return null;
    const bs = (await require('./montaz').list(db, id)).reverse(), team = await Z.teamOf(id, db), all = [];
    const budynki = [];
    for (const b of bs) { const w = await whoOf(b.id, team.length ? team : [b.created_by]); all.push(...w); budynki.push({ building: b.building, work_date: day(b.work_date), devices_count: b.devices_count, notes: b.notes || '', kto: names(w).map(p => p.name).join(', ') }); }
    const dev = (await db.query('SELECT type, serial_no, model, location FROM devices WHERE installation_id = $1 ORDER BY location, serial_no', [id])).rows.map(v => ({ ...v, type: DEV[v.type] || v.type }));
    const counted = budynki.filter(b => b.devices_count != null), last = budynki.map(b => b.work_date).sort().pop();
    ids = bs.length ? all : await whoOf(id, team);
    d = { ...base, typ: 'montaz', zlecenie: x.number, gotowe: ['wykonany', 'odebrany'].includes(x.status), staly: x.status === 'odebrany', zlecono: x.zlecono, termin: day(x.planned_end || x.planned_date), data: last || day(x.planned_end || x.planned_date),
      klient: x.klient || '', miejsce: [x.obiekt, x.adres].filter((v, i, a) => v && a.indexOf(v) === i).join('\n'), projekt: x.p_nr ? `${x.p_nr} – ${x.p_t}` : '', zakres: x.scope || '', uwagi: x.notes || '',
      budynki, urzadzenia: dev, ilosc: counted.length ? { n: counted.reduce((s, b) => s + b.devices_count, 0), co: 'zamontowane urządzenia' } : dev.length ? { n: dev.length, co: 'zamontowane urządzenia' } : null,
      wykonano: budynki.length ? `Montaż urządzeń. Zakończone budynki: ${budynki.length} z ${Math.max(require('./montaz').totalOf(x), budynki.length)}.` : x.scope || 'Montaż urządzeń.',
      materialy: [...(Array.isArray(x.materials) ? x.materials : []).filter(m => m && m.nazwa).map(m => ({ nazwa: m.nazwa, ilosc: m.ilosc, jm: m.jm || 'szt.' })), ...await stock(db, kind, id)],
      odebral: x.accepted_by || '', odebrano: x.accepted_at ? day(x.accepted_at instanceof Date ? x.accepted_at.toISOString() : x.accepted_at) : null, prace: bs.length ? bs.map(b => b.id) : [id], przydzieleni: team, _doc: x.protocol_document_id };
  } else if (kind === 'serwis') {
    const x = (await db.query(`SELECT o.*, ${PLDAY('coalesce(o.completed_at, now())')} AS dzien, c.name AS klient, p.number AS p_nr, p.title AS p_t, (SELECT count(*)::int FROM service_photos f WHERE f.order_id = o.id) AS zdjecia
      FROM service_orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN projects p ON p.id = o.project_id WHERE o.id = $1`, [id])).rows[0];
    if (!x) return null;
    let c = over.content; if (!c) { const v = await docOf(db, kind, id, x.protocol_document_id); try { c = JSON.parse(v.content); } catch (e) { c = {}; } }
    ids = await whoOf(id, [x.worker_id || x.assigned_to]);
    d = { ...base, typ: 'serwis', zlecenie: x.number, gotowe: SRV_DONE.includes(x.status), staly: !!x.protocol_document_id, zlecono: day(x.received_at), termin: day(x.due_date), data: x.dzien, klient: x.klient || x.client_name || '',
      miejsce: join(x.klient && x.client_name && x.client_name !== x.klient ? x.client_name : '', x.address, x.unit ? 'lok. ' + x.unit : '', x.city), kontakt: join(x.contact_name, x.contact_phone), projekt: x.p_nr ? `${x.p_nr} – ${x.p_t}` : '',
      zakres: x.description || '', wykonano: c.works || '', czesci: c.parts || '', uwagi: c.notes || '', zdjecia: x.zdjecia, odebral: c.confirmer || '', podpis: over.podpis !== undefined ? over.podpis : x.signature_png || null,
      materialy: await stock(db, kind, id), przydzieleni: [x.worker_id, x.assigned_to], _doc: x.protocol_document_id };
  } else if (kind === 'odczyt') {
    const x = (await db.query(`SELECT r.*, s.scope, s.method, s.contact, b.name, b.address, b.city, b.units_count, coalesce(c.name, cb.name) AS klient, p.number AS p_nr, p.title AS p_t FROM readings r JOIN reading_schedules s ON s.id = r.schedule_id
      LEFT JOIN buildings b ON b.id = s.building_id LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN customers cb ON cb.id = b.customer_id LEFT JOIN projects p ON p.id = s.project_id WHERE r.id = $1`, [id])).rows[0];
    if (!x) return null;
    const R = require('./readings'); ids = await whoOf(id, [x.done_by]);
    d = { ...base, typ: 'odczyt', zlecenie: 'Odczyt · ' + x.name, gotowe: !x.cancelled_at, termin: day(x.due_date), data: day(x.done_at), klient: x.klient || '', miejsce: join(x.name, x.address !== x.name ? x.address : '', x.city), kontakt: x.contact || '',
      projekt: x.p_nr ? `${x.p_nr} – ${x.p_t}` : '', zakres: `Odczyt urządzeń: ${(R.SCOPE[x.scope] || x.scope).toLowerCase()}. Sposób: ${(R.METHOD[x.method] || x.method).toLowerCase()}.`,
      wykonano: x.result === 'czesciowy' ? `Odczyt częściowy${x.missing_units ? `. Lokale bez odczytu: ${x.missing_units}` : ''}.` : 'Odczyt pełny, wszystkie lokale.', uwagi: x.note || '', ilosc: x.units_count ? { n: x.units_count, co: 'lokale w budynku' } : null,
      nastepny: day(x.next_due), materialy: await stock(db, kind, id), przydzieleni: [x.done_by] };
  } else if (kind === 'zadanie') {
    const x = (await db.query(`SELECT t.*, ${PLDAY('t.created_at')} AS zlecono, ${PLDAY('t.completed_at')} AS koniec, s.value AS v, c.name AS klient FROM tasks t JOIN system_settings s ON s.key = '${Z.TASK}' || t.id LEFT JOIN customers c ON c.id::text = s.value->>'klient_id' WHERE t.id = $1`, [id])).rows[0];
    if (!x) return null;
    ids = x.assignee_type === 'user' ? await whoOf(id, [x.assignee_id]) : [];
    d = { ...base, typ: x.v.typ, zlecenie: x.title, gotowe: x.status === 'zakonczone', zlecono: x.zlecono, termin: day(x.due_date), data: x.v.dzien || x.koniec, klient: x.klient || '', miejsce: x.v.miejsce || '', zakres: x.description || x.title,
      wykonano: x.v.wykonano || x.description || x.title, ilosc: { n: Number(x.v.ilosc), co: 'wykonana ilość' }, przydzieleni: [x.assignee_id] };
  } else throw bad(404, 'Nie znaleziono protokołu.');
  const ps = names(ids);
  return { ...d, osoby: ps.map(p => p.id), wykonawcy: ps.map(p => p.name), przydzieleni: names(d.przydzieleni.filter(Boolean)).map(p => p.id) };
}

/** Rozliczenie zlecenia: praca osób (ilość × stawka), przychód, koszty i wynik. */
async function finance(db, d) {
  const [{ by }, cfg] = await Promise.all([Z.people(db), Z.config(db)]);
  const days = d.budynki.length ? d.budynki.map(b => b.work_date).sort() : [d.data], set = new Set(d.prace);
  const list = (await Z.works(days[0], addDays(days[days.length - 1], 1), db)).filter(w => set.has(w.id));
  const praca = [];
  for (const id of d.osoby) {
    const p = by.get(id), rows = new Map();
    for (const x of Z.settle(p, (await Z.rates(p, db)).wersje, list, by, cfg).pozycje) {
      const k = [x.stawka, x.za, x.brak].join('|'), r = rows.get(k) || { osoba: p.name, id: p.id, za: x.za || '', ilosc: 0, stawka: x.stawka, kwota: x.brak ? null : 0, brak: x.brak || null };
      r.ilosc += x.ilosc || 0; if (r.kwota != null) r.kwota = Z.r2(r.kwota + x.kwota); rows.set(k, r);
    }
    praca.push(...[...rows.values()].map(r => ({ ...r, ilosc: Z.r2(r.ilosc) })));
  }
  const col = FIN[d.kind], manual = (await db.query('SELECT value FROM system_settings WHERE key = $1', [INCOME + d.id])).rows[0];
  const f = col ? (await db.query(`SELECT count(*)::int AS n, coalesce(sum(amount_pln), 0)::float AS s FROM finance WHERE kind = 'przychod' AND ${col} = $1`, [d.id])).rows[0] : { n: 0, s: 0 };
  const k = col ? (await db.query(`SELECT coalesce(sum(amount) FILTER (WHERE category = 'materialy'), 0)::float AS mat, coalesce(sum(amount) FILTER (WHERE category <> 'materialy'), 0)::float AS inne FROM cost_ledger WHERE source <> 'czas' AND ${col} = $1`, [d.id])).rows[0] : { mat: 0, inne: 0 };
  const koszt_pracy = Z.r2(praca.reduce((s, x) => s + (x.kwota || 0), 0)), przychod = f.n ? Z.r2(f.s) : manual ? Number(manual.value.kwota) : null;
  return { praca, koszt_pracy, braki: praca.some(x => x.brak), przychod, zrodlo: f.n ? 'finanse' : manual ? 'recznie' : null, materialy: Z.r2(k.mat), inne: Z.r2(k.inne), wynik: przychod == null ? null : Z.r2(przychod - koszt_pracy - k.mat - k.inne) };
}

async function setIncome(db, kind, id, kwota) {
  const col = FIN[kind];
  if (col && (await db.query(`SELECT 1 FROM finance WHERE kind = 'przychod' AND ${col} = $1 LIMIT 1`, [id])).rows[0]) throw bad(409, 'Przychód tego zlecenia pochodzi z wpisów w Finansach. Zmień go tam.');
  if (kwota == null) return db.query('DELETE FROM system_settings WHERE key = $1', [INCOME + id]);
  return db.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [INCOME + id, JSON.stringify({ kwota })]);
}

const numberOf = title => (String(title || '').match(NUMBER) || [''])[0];
// Zapisywana treść: dane bez identyfikatorów osób i obrazu podpisu.
const contentOf = ({ podpis, osoby, przydzieleni, prace, _doc, staly, gotowe, ...d }) => ({ ...d, podpisano: !!podpis });

/** Dokument protokołu zakończonego zlecenia: tworzy brakujący, dopisuje wersję po zmianie danych. Zwraca { id, number } albo null (zlecenie niezakończone). */
async function ensure(kind, id, userId = null) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['protokol:' + id]);
    const d = await build(c, kind, id), old = d && d.gotowe ? await docOf(c, kind, id, d._doc) : null;
    if (!d || !d.gotowe) { await c.query('ROLLBACK'); return null; }
    let doc = old;
    const content = JSON.stringify(contentOf(d));
    // Protokół serwisu i odebranego montażu ma już podpis klienta – nie zmienia się sam.
    if (!old || (!d.staly && old.content !== content)) {
      const [name, prefix] = TITLE[kind], number = old ? numberOf(old.title) : await docs.nextNumber(c, prefix);
      if (!old) doc = await docs.createDocument(c, { kind: 'protokol', title: `${name} ${number}`, department_id: DEP, related_type: KINDS[kind], related_id: id, userId });
      await docs.addVersion(c, doc.id, { content, file: await require('./pdf').workProtocol({ ...d, tytul: name, number }), fileName: number.replace(/\//g, '-') + '.pdf', mime: 'application/pdf', note: old ? 'Aktualizacja danych' : 'Zlecenie zakończone', userId });
    }
    await c.query('COMMIT');
    return { id: doc.id, number: numberOf(doc.title) };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
/** Po zakończeniu zlecenia: protokół dla odpowiedzi serwera. Błąd generowania nie cofa zakończenia (protokół powstanie przy otwarciu). */
const after = (kind, id, userId) => ensure(kind, id, userId).then(p => p && { kind, id, number: p.number }).catch(e => { console.error('protokół:', e.message); return null; });

/** Plik PDF. widok: 'pelny' (kwoty i wynik), 'klient' (bez kwot), id osoby (tylko jej wynagrodzenie). */
async function file(kind, id, widok, userId) {
  const p = await ensure(kind, id, userId);
  if (!p) throw bad(404, 'Zlecenie nie jest zakończone, więc nie ma protokołu.');
  if (widok === 'klient') { const v = await docs.getVersion(p.id); return { buf: v.file_data, name: v.file_name }; }
  const d = await build(pool, kind, id), f = await finance(pool, d);
  const kwoty = widok === 'pelny' ? f : { moje: true, praca: f.praca.filter(x => x.id === widok) };
  return { buf: await require('./pdf').workProtocol({ ...d, tytul: TITLE[kind][0], number: p.number, kwoty }), name: p.number.replace(/\//g, '-') + (widok === 'pelny' ? '-pelny' : '') + '.pdf' };
}

// Zakończone zlecenia wszystkich rodzajów (rejestr). Cofnięte i ponownie otwarte same z niego znikają.
const LIST = `
  SELECT 'montaz' AS kind, x.id, 'montaz' AS typ, coalesce((SELECT max(d.work_date) FROM installation_buildings_done d WHERE d.installation_id = x.id AND d.cancelled_at IS NULL), x.planned_end, x.planned_date) AS data, x.number AS zlecenie,
    coalesce(cx.name, cb.name) AS klient, coalesce(nullif(x.site_name, ''), b.name, '') AS miejsce, x.status = 'wykonany' AS do_odbioru, x.updated_at AS ts FROM installations x LEFT JOIN buildings b ON b.id = x.building_id LEFT JOIN customers cx ON cx.id = x.customer_id LEFT JOIN customers cb ON cb.id = b.customer_id
    WHERE x.status IN ('wykonany', 'odebrany')
  UNION ALL SELECT 'serwis', o.id, 'serwis', (coalesce(o.completed_at, o.updated_at) AT TIME ZONE 'Europe/Warsaw')::date, o.number, coalesce(c.name, nullif(o.client_name, '')), concat_ws(', ', nullif(o.address, ''), nullif(o.city, '')), false, o.updated_at
    FROM service_orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.status IN ('${SRV_DONE.join("','")}')
  UNION ALL SELECT 'odczyt', r.id, 'odczyt', r.done_at, 'Odczyt', coalesce(c.name, cb.name), concat_ws(', ', nullif(b.name, ''), nullif(b.address, '')), false, r.created_at FROM readings r JOIN reading_schedules s ON s.id = r.schedule_id
    LEFT JOIN buildings b ON b.id = s.building_id LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN customers cb ON cb.id = b.customer_id WHERE r.cancelled_at IS NULL
  UNION ALL SELECT 'zadanie', t.id, s.value->>'typ', coalesce((s.value->>'dzien')::date, (t.completed_at AT TIME ZONE 'Europe/Warsaw')::date), t.title, c.name, coalesce(s.value->>'miejsce', ''), false, coalesce(t.completed_at, t.updated_at)
    FROM system_settings s JOIN tasks t ON s.key = '${Z.TASK}' || t.id LEFT JOIN customers c ON c.id::text = s.value->>'klient_id' WHERE s.key LIKE '${Z.TASK}%' AND t.status = 'zakonczone'`;
async function list({ typ, q, limit }, userId) {
  const w = [], p = [];
  if (TYP[typ]) { p.push(typ); w.push(`l.typ = $${p.length}`); }
  if (q) { p.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%'); w.push(`concat_ws(' ', d.title, l.zlecenie, l.klient, l.miejsce) ILIKE $${p.length}`); }
  p.push(limit);
  const rows = (await pool.query(`SELECT l.*, d.title AS doc, count(*) OVER ()::int AS total_count FROM (${LIST}) l
    LEFT JOIN LATERAL (SELECT title FROM documents d WHERE d.kind = 'protokol' AND d.related_id = l.id AND d.related_type = CASE l.kind WHEN 'montaz' THEN 'installation' WHEN 'serwis' THEN 'service_order' WHEN 'odczyt' THEN 'reading' ELSE 'task' END ORDER BY d.created_at LIMIT 1) d ON true
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY l.data DESC, l.ts DESC LIMIT $${p.length}`, p)).rows;
  // Zlecenia zakończone inną drogą (np. zmiana statusu w biurze, prace sprzed tej funkcji) dostają numer przy pierwszym wyświetleniu.
  let made = 0;
  for (const r of rows) { r.number = numberOf(r.doc); if (!r.number && made++ < 40) r.number = ((await after(r.kind, r.id, userId)) || {}).number || ''; delete r.doc; r.data = day(r.data); }
  return rows;
}
/** Usunięte zadanie zabiera ze sobą protokół i wpisany przychód. */
async function drop(db, kind, id) {
  await db.query(`DELETE FROM documents WHERE kind = 'protokol' AND related_type = $1 AND related_id = $2`, [KINDS[kind], id]);
  await db.query('DELETE FROM system_settings WHERE key = $1', [INCOME + id]);
}

module.exports = { KINDS, TYP, INCOME, build, finance, setIncome, ensure, after, file, list, drop, contentOf, numberOf };
