'use strict';
// Protokoły wykonanych zleceń (dział Ciepłomierze i podzielniki → Protokoły): montaż, serwis, odczyt i zadanie z rodzajem.
// Jedno miejsce reguł: skąd biorą się dane, kiedy protokół powstaje i kto widzi kwoty.
//  • Po każdym zakończeniu zlecenia administratorzy dostają pytanie „Wygenerować protokół?” (`protokol.decyzja:<id>`: czeka / tak / nie).
//    Wystarczy decyzja jednej osoby: u pozostałych powiadomienie zmienia treść i przestaje być nowe. Przed „tak” nie ma dokumentu ani numeru.
//    Ponowne zakończenie pyta jeszcze raz; „nie” można później zmienić na „tak”. Zarobki nie zależą od tej decyzji.
//  • Numer: PO – montaż, PS – serwis, PW – odczyt i zadanie. Jedno zlecenie = jeden numer;
//    ponowne zakończenie albo zmiana danych dodaje wersję tego samego dokumentu.
//  • W dokumencie zapisuje się wersja BEZ kwot (dla klienta). Pełny protokół (stawki, zarobki, przychód, wynik) powstaje w chwili otwarcia
//    z aktualnych danych i jest tylko dla administratora. Pracownik dostaje protokół z własnym wynagrodzeniem.
//  • Przychód: faktury i wpisy przypisane do zlecenia w Finansach, a gdy ich nie ma – kwota wpisana ręcznie (`zlecenie.przychod:<id>`).
//    Koszt pracy liczy lib/zarobki.js. Materiały i inne koszty: księga kosztów bez ewidencji czasu (praca nie liczy się dwa razy).
const { pool } = require('../db');
const docs = require('./docs');
const Z = require('./zarobki');
const { addDays } = require('./dni');

const { notify } = require('./notify');
const jobs = require('./jobs');

const DEP = 'podzielniki-i-montaze', INCOME = 'zlecenie.przychod:', DECISION = 'protokol.decyzja:', DRAFT = 'protokol.tresc:', ASK = 'protokol.decyzja';
// Stan protokołu zakończonego zlecenia: bez zapisanej decyzji „tak” oznacza dokument sprzed tej funkcji, w innym razie zlecenie czeka.
const STAN = id => `coalesce((SELECT value->>'stan' FROM system_settings WHERE key = '${DECISION}' || ${id}), CASE WHEN EXISTS (SELECT 1 FROM documents pd WHERE pd.kind = 'protokol' AND pd.related_id = ${id}) THEN 'tak' ELSE 'czeka' END)`;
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

/** Dane protokołu bez kwot. null = nie ma takiego zlecenia. */
async function build(db, kind, id) {
  const who = await Z.people(db), names = ids => [...new Set(ids.map(i => who.by.get(i)).filter(Boolean))];
  const whoOf = async (work, def) => { const w = (await db.query('SELECT value FROM system_settings WHERE key = $1', [Z.WHO + work])).rows[0]; return w ? w.value.osoby : def.filter(Boolean); };
  const base = { kind, id, kontakt: '', projekt: '', zakres: '', wykonano: '', uwagi: '', ilosc: null, budynki: [], urzadzenia: [], materialy: [], zdjecia: 0, odebral: '', prace: [id] };
  const tresc = ((await db.query('SELECT value FROM system_settings WHERE key = $1', [DRAFT + id])).rows[0] || {}).value;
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
      klient: x.klient || '', miejsce: [x.obiekt, x.adres].filter((v, i, a) => v && a.indexOf(v) === i).join('\n'), projekt: x.p_nr ? `${x.p_nr} – ${x.p_t}` : '', zakres: x.scope || '', uwagi: (tresc && tresc.uwagi) || x.notes || '',
      budynki, urzadzenia: dev, ilosc: counted.length ? { n: counted.reduce((s, b) => s + b.devices_count, 0), co: 'zamontowane urządzenia' } : dev.length ? { n: dev.length, co: 'zamontowane urządzenia' } : null,
      wykonano: budynki.length ? `Montaż urządzeń. Zakończone budynki: ${budynki.length} z ${Math.max(require('./montaz').totalOf(x), budynki.length)}.` : x.scope || 'Montaż urządzeń.',
      materialy: [...(Array.isArray(x.materials) ? x.materials : []).filter(m => m && m.nazwa).map(m => ({ nazwa: m.nazwa, ilosc: m.ilosc, jm: m.jm || 'szt.' })), ...await stock(db, kind, id)],
      odebral: x.accepted_by || '', odebrano: x.accepted_at ? day(x.accepted_at instanceof Date ? x.accepted_at.toISOString() : x.accepted_at) : null, prace: bs.length ? bs.map(b => b.id) : [id], przydzieleni: team, _doc: x.protocol_document_id };
  } else if (kind === 'serwis') {
    const x = (await db.query(`SELECT o.*, ${PLDAY('coalesce(o.completed_at, now())')} AS dzien, c.name AS klient, p.number AS p_nr, p.title AS p_t, (SELECT count(*)::int FROM service_photos f WHERE f.order_id = o.id) AS zdjecia
      FROM service_orders o LEFT JOIN customers c ON c.id = o.customer_id LEFT JOIN projects p ON p.id = o.project_id WHERE o.id = $1`, [id])).rows[0];
    if (!x) return null;
    let c = tresc; if (!c) { const v = await docOf(db, kind, id, x.protocol_document_id); try { c = JSON.parse(v.content); } catch (e) { c = {}; } }
    ids = await whoOf(id, [x.worker_id || x.assigned_to]);
    d = { ...base, typ: 'serwis', zlecenie: x.number, gotowe: SRV_DONE.includes(x.status), staly: !!x.protocol_document_id, zlecono: day(x.received_at), termin: day(x.due_date), data: x.dzien, klient: x.klient || x.client_name || '',
      miejsce: join(x.klient && x.client_name && x.client_name !== x.klient ? x.client_name : '', x.address, x.unit ? 'lok. ' + x.unit : '', x.city), kontakt: join(x.contact_name, x.contact_phone), projekt: x.p_nr ? `${x.p_nr} – ${x.p_t}` : '',
      zakres: x.description || '', wykonano: c.works || '', czesci: c.parts || '', uwagi: c.notes || '', zdjecia: x.zdjecia, odebral: c.confirmer || '', podpis: x.signature_png || null,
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

const setting = (c, key, v) => c.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(v)]);
const label = d => d.kind === 'odczyt' ? d.zlecenie : `${TYP[d.typ]} · ${d.zlecenie}`;
const nameOf = async (c, id) => id ? ((await c.query(`SELECT coalesce(nullif(full_name, ''), login) AS n FROM users WHERE id = $1`, [id])).rows[0] || {}).n || '' : '';
/** Osoby, które decydują o protokole: te same konta, które widzą stawki i przychód. */
const deciders = async (c = pool) => (await c.query(`SELECT id FROM users WHERE is_active AND role = ANY('{administrator,wlasciciel}')`)).rows.map(x => x.id);
/** { stan: czeka | tak | nie, kto, kiedy } */
async function state(db, id) {
  const x = (await db.query(`SELECT ${STAN('$1::uuid')} AS stan, (SELECT value FROM system_settings WHERE key = $2) AS v`, [id, DECISION + id])).rows[0];
  return { stan: x.stan, kto: (x.v && x.v.kto) || '', kiedy: (x.v && x.v.kiedy) || null };
}
/** Załatwione pytanie: u wszystkich nowa treść i „przeczytane”; na telefonach pozostałych osób powiadomienie podmienia się na wynik. */
async function closeAsk(c, id, title, body, { by = null, link, push = false } = {}) {
  const q = await c.query(`UPDATE notifications SET kind = 'protokol.status', title = left($2, 200), body = $3, link = coalesce($4, link), read_at = coalesce(read_at, now()) WHERE kind = '${ASK}' AND related_id = $1 RETURNING id, user_id`, [id, title, body, link ?? null]);
  if (push) for (const n of q.rows) if (n.user_id !== by) await jobs.enqueue('powiadomienie', { id: n.id, zmiana: true }, { client: c, maxAttempts: 2 });
}
async function locked(id, fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['protokol:' + id]); const out = await fn(c); await c.query('COMMIT'); return out; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// Dokument: tworzy brakujący, dopisuje wersję po zmianie danych. Protokół serwisu i odebranego montażu ma podpis klienta – zmienia się tylko po nowej decyzji (force).
async function write(c, d, userId, { force = false, note } = {}) {
  const { kind, id } = d, [name, prefix] = TITLE[kind], old = await docOf(c, kind, id, d._doc), content = JSON.stringify(contentOf(d));
  let doc = old, version = old && old.current_version;
  if (!old || ((force || !d.staly) && old.content !== content)) {
    const number = old ? numberOf(old.title) : await docs.nextNumber(c, prefix);
    if (!old) doc = await docs.createDocument(c, { kind: 'protokol', title: `${name} ${number}`, department_id: DEP, related_type: KINDS[kind], related_id: id, userId });
    version = await docs.addVersion(c, doc.id, { content, file: await require('./pdf').workProtocol({ ...d, tytul: name, number }), fileName: number.replace(/\//g, '-') + '.pdf', mime: 'application/pdf', note: note || (old ? 'Aktualizacja danych' : 'Zlecenie zakończone'), userId });
  }
  if (!d._doc && (kind === 'serwis' || (kind === 'montaz' && d.staly))) await c.query(`UPDATE ${kind === 'serwis' ? 'service_orders' : 'installations'} SET protocol_document_id = $2 WHERE id = $1`, [id, doc.id]);
  return { id: doc.id, number: numberOf(doc.title), version };
}
/** Aktualny dokument zlecenia z decyzją „tak”: { id, number }; null = zlecenie niezakończone albo bez zgody na protokół. */
const ensure = (kind, id, userId = null) => locked(id, async c => {
  const d = await build(c, kind, id);
  return d && d.gotowe && (await state(c, id)).stan === 'tak' ? write(c, d, userId) : null;
});

/** Zgoda na protokół w transakcji wywołującego: zapis decyzji, dokument i zmiana powiadomień. */
async function approve(c, kind, id, userId, note) {
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['protokol:' + id]);
  const d = await build(c, kind, id), kto = await nameOf(c, userId);
  await setting(c, DECISION + id, { stan: 'tak', kto, kto_id: userId, kiedy: new Date().toISOString() });
  const p = await write(c, d, userId, { force: true, note });
  await closeAsk(c, id, `Protokół ${p.number}: ${label(d)}`, `Wygenerowany. Zdecydował(a): ${kto}`, { by: userId, push: true });
  return p;
}
/** Decyzja administratora. Gdy ktoś zdecydował wcześniej, zwraca jego decyzję (juz: true); zmien pozwala zamienić „nie” na „tak”. */
const decide = (kind, id, userId, { generuj, zmien = false }) => locked(id, async c => {
  const d = await build(c, kind, id);
  if (!d || !d.gotowe) throw bad(409, 'Zlecenie nie jest zakończone, więc nie ma protokołu.');
  const s = await state(c, id);
  if (s.stan !== 'czeka' && !(s.stan === 'nie' && generuj && zmien)) return { ...s, juz: true, number: s.stan === 'tak' ? (await write(c, d, userId)).number : '', zlecenie: d.zlecenie };
  let number = '';
  if (generuj) number = (await approve(c, kind, id, userId)).number;
  else {
    const kto = await nameOf(c, userId);
    await setting(c, DECISION + id, { stan: 'nie', kto, kto_id: userId, kiedy: new Date().toISOString() });
    await closeAsk(c, id, `Bez protokołu: ${label(d)}`, `Zdecydował(a): ${kto}`, { by: userId, push: true });
  }
  return { ...await state(c, id), juz: false, number, zlecenie: d.zlecenie };
});

/**
 * Po zmianie statusu zlecenia. zamkniete = właśnie je zakończono: pytanie do administratorów. Ponownie otwarte: pytanie znika.
 * Zwraca { kind, id, stan, number, decyduje } dla okna po zakończeniu albo null. Błąd nie cofa zakończenia (zlecenie i tak czeka na liście „Do decyzji”).
 */
const after = (kind, id, userId, zamkniete = true) => locked(id, async c => {
  const d = await build(c, kind, id);
  if (!d) return null;
  const hasDoc = !!await docOf(c, kind, id, d._doc), saved = (await c.query('SELECT 1 FROM system_settings WHERE key = $1', [DECISION + id])).rows.length > 0;
  if (!d.gotowe) {
    if (hasDoc) await setting(c, DECISION + id, { stan: 'czeka' }); else await c.query('DELETE FROM system_settings WHERE key = $1', [DECISION + id]);
    await closeAsk(c, id, `Cofnięto zakończenie: ${label(d)}`, 'Pytanie o protokół wróci po ponownym zakończeniu.');
    return null;
  }
  const who = await deciders(c), base = { kind, id, decyduje: who.includes(userId) };
  if (zamkniete || (!saved && !hasDoc)) {
    await closeAsk(c, id, `Zakończono ponownie: ${label(d)}`, 'Decyzja jest w nowym powiadomieniu.');
    await setting(c, DECISION + id, { stan: 'czeka', od: new Date().toISOString() });
    await notify(who, { kind: ASK, title: `Wygenerować protokół? ${label(d)}`, body: [`Zakończył(a): ${await nameOf(c, userId)}`, d.miejsce.split('\n')[0], d.klient].filter(Boolean).join(' · '),
      link: `/dzial/${DEP}?tab=protokoly&p=${kind}.${id}`, related_type: KINDS[kind], related_id: id }, { client: c });
    return { ...base, stan: 'czeka', number: '' };
  }
  const { stan } = await state(c, id);
  return { ...base, stan, number: stan === 'tak' ? (await write(c, d, userId)).number : '' };
}).catch(e => { console.error('protokół:', e.message); return null; });

const WHY = { czeka: 'Protokół czeka na decyzję administratora.', nie: 'Administrator zdecydował, że to zlecenie jest bez protokołu.' };
/** Plik PDF. widok: 'pelny' (kwoty i wynik), 'klient' (bez kwot), id osoby (tylko jej wynagrodzenie). */
async function file(kind, id, widok, userId) {
  const p = await ensure(kind, id, userId);
  if (!p) throw bad(409, WHY[(await state(pool, id)).stan] || 'Zlecenie nie jest zakończone, więc nie ma protokołu.');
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
async function list({ typ, stan, q, limit }) {
  const w = [], p = [];
  if (TYP[typ]) { p.push(typ); w.push(`l.typ = $${p.length}`); }
  if (['czeka', 'tak', 'nie'].includes(stan)) { p.push(stan); w.push(`${STAN('l.id')} = $${p.length}`); }
  if (q) { p.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%'); w.push(`concat_ws(' ', d.title, l.zlecenie, l.klient, l.miejsce) ILIKE $${p.length}`); }
  p.push(limit);
  const rows = (await pool.query(`SELECT l.*, ${STAN('l.id')} AS stan, dz.value->>'kto' AS kto, d.title AS doc, count(*) OVER ()::int AS total_count FROM (${LIST}) l
    LEFT JOIN LATERAL (SELECT title FROM documents d WHERE d.kind = 'protokol' AND d.related_id = l.id AND d.related_type = CASE l.kind WHEN 'montaz' THEN 'installation' WHEN 'serwis' THEN 'service_order' WHEN 'odczyt' THEN 'reading' ELSE 'task' END ORDER BY d.created_at LIMIT 1) d ON true LEFT JOIN system_settings dz ON dz.key = '${DECISION}' || l.id
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY l.data DESC, l.ts DESC LIMIT $${p.length}`, p)).rows;
  for (const r of rows) { r.number = r.stan === 'tak' ? numberOf(r.doc) : ''; r.kto = r.kto || ''; delete r.doc; r.data = day(r.data); }
  return rows;
}
/** Usunięte zadanie zabiera ze sobą protokół, decyzję i wpisany przychód. */
async function drop(db, kind, id) {
  await db.query(`DELETE FROM documents WHERE kind = 'protokol' AND related_type = $1 AND related_id = $2`, [KINDS[kind], id]);
  await db.query('DELETE FROM system_settings WHERE key = ANY($1)', [[INCOME + id, DECISION + id, DRAFT + id]]);
  await closeAsk(db, id, 'Zlecenie usunięte', 'Protokół nie jest już potrzebny.', { link: '' });
}
/** Które z podanych zleceń mają protokół (decyzja „tak”). */
const ready = async (db, ids) => new Set((await db.query(`SELECT i.id FROM unnest($1::uuid[]) AS i(id) WHERE ${STAN('i.id')} = 'tak'`, [ids])).rows.map(x => x.id));

/** Wiersze protokołu zlecenia, które trafiają do kosza razem z nim. */
const trash = id => [{ t: 'documents', col: 'related_id', id }, ...[INCOME, DECISION, DRAFT].map(k => ({ t: 'system_settings', col: 'key', id: k + id }))];

module.exports = { trash, KINDS, TYP, INCOME, DRAFT, STAN, WHY, build, finance, setIncome, setting, state, deciders, ensure, approve, decide, after, file, list, drop, ready, contentOf, numberOf };
