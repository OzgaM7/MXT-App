'use strict';
// Montaż na osiedlu kończony budynek po budynku: monter zgłasza „Zakończ montaż na budynku” w danym dniu.
// Jedno miejsce reguł dla montera (routes/teren.js) i biura (routes/dzial1.js):
//  • ile budynków ma montaż (liczba budynków z montażu → liczba adresów → 1 dla montażu jednego budynku z ewidencji),
//  • pierwszy zakończony budynek: „Zaplanowany” → „W toku”,
//  • wszystkie budynki zakończone: „W toku” → „Zakończony” + powiadomienie biura i pytanie o protokół,
//  • cofnięcie wpisu przy montażu „Zakończony”: z powrotem „W toku”.
const { audit } = require('./audit');
const { notify } = require('./notify');
const { pool } = require('../db');
const ops = require('./operations');
const Z = require('./zarobki');
const bad = (s, m) => new ops.PolicyError(s, m);

const TODAY = `(now() AT TIME ZONE 'Europe/Warsaw')::date`;
const BACK_DAYS = 14;          // zgłoszenie z opóźnieniem (np. zapomniał wczoraj) – najwyżej 14 dni wstecz
const OPEN = ['zaplanowany', 'w_toku', 'wykonany'];   // montaż, na którym można jeszcze kończyć / cofać budynki

const addressLines = x => String(x.addresses || '').split('\n').map(l => l.trim()).filter(Boolean);
// Liczba budynków do zakończenia: wpisana przez biuro, inaczej liczba adresów, inaczej 1 (montaż jednego budynku).
const totalOf = x => (x.buildings_count > 0 ? x.buildings_count : addressLines(x).length || 1);
// Podpowiedzi budynków dla montera: adresy montażu, a przy starszym montażu – adres budynku z ewidencji.
const suggestions = x => { const l = addressLines(x); return l.length ? l : [x.building_address || x.building_name].filter(Boolean); };
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

async function list(client, installationId, userId = null) {
  const q = await client.query(`SELECT d.id, d.building, to_char(d.work_date, 'YYYY-MM-DD') AS work_date, d.devices_count, d.notes, d.created_at, d.created_by,
      coalesce(i.name, nullif(u.full_name, ''), u.login) AS by_name
    FROM installation_buildings_done d LEFT JOIN users u ON u.id = d.created_by LEFT JOIN installers i ON i.user_id = d.created_by
    WHERE d.installation_id = $1 AND d.cancelled_at IS NULL ORDER BY d.work_date DESC, d.created_at DESC`, [installationId]);
  return q.rows.map(r => ({ ...r, mine: !!userId && r.created_by === userId }));
}
const doneCount = async (client, id) => (await client.query('SELECT count(*)::int n FROM installation_buildings_done WHERE installation_id = $1 AND cancelled_at IS NULL', [id])).rows[0].n;

// Osoby z biura powiadamiane o wykonanym montażu (administrator, kierownik).
async function managers(client) {
  return (await client.query(`SELECT u.id FROM users u WHERE u.is_active AND (u.role = ANY('{administrator,kierownik}') OR u.extra_roles && '{kierownik}')`)).rows.map(r => r.id);
}
const officeLink = id => `/dzial/podzielniki-i-montaze?tab=harmonogram&m=${id}`;
// Administratorzy dostają pytanie o protokół (lib/protokol.js), więc „do odbioru” idzie do pozostałych osób z biura.
const others = async (client, me) => { const adm = await require('./protokol').deciders(client); return (await managers(client)).filter(id => id !== me && !adm.includes(id)); };
const siteName = x => x.site_name || x.building_name || '';

async function setStatus(client, req, x, to, why) {
  await client.query('UPDATE installations SET status = $2, updated_at = now() WHERE id = $1', [x.id, to]);
  await audit(req, 'montaz.status', { resource: 'installations', resourceId: x.id, details: { numer: x.number, z: x.status, na: to, powod: why }, client });
  x.status = to;
}

// Zakończenie budynku. x – wiersz montażu (FOR UPDATE w transakcji wywołującego). Zwraca stan postępu.
async function finishBuilding(client, req, x, body) {
  if (!OPEN.includes(x.status)) throw bad(409, x.status === 'odebrany' ? 'Montaż jest już odebrany (protokół odbioru) – nie można dodawać budynków.' : 'Montaż jest anulowany.');
  const building = norm(body.building).slice(0, 200);
  if (!building) throw bad(400, 'Budynek: wybierz z listy albo wpisz adres.');
  const day = String(body.work_date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(day + 'T00:00:00Z').getUTCDate() !== Number(day.slice(8))) throw bad(400, 'Dzień: nieprawidłowa data.');
  const span = (await client.query(`SELECT $1::date > ${TODAY} AS future, $1::date < ${TODAY} - ${BACK_DAYS} AS too_old`, [day])).rows[0];
  if (span.future) throw bad(400, 'Dzień zakończenia nie może być w przyszłości.');
  if (span.too_old) throw bad(400, `Budynek można zgłosić najwyżej ${BACK_DAYS} dni wstecz. Starsze zgłoszenia wpisuje biuro.`);
  let devices = null;
  if (body.devices_count !== undefined && body.devices_count !== null && body.devices_count !== '') {
    devices = Number(body.devices_count);
    if (!Number.isInteger(devices) || devices < 0 || devices > 100000) throw bad(400, 'Liczba urządzeń: podaj liczbę całkowitą.');
  }
  const notes = String(body.notes || '').trim().slice(0, 1000);
  const dup = (await client.query(`SELECT to_char(d.work_date, 'DD.MM.YYYY') AS dzien, coalesce(nullif(u.full_name, ''), u.login) AS kto
    FROM installation_buildings_done d LEFT JOIN users u ON u.id = d.created_by
    WHERE d.installation_id = $1 AND d.cancelled_at IS NULL AND lower(btrim(d.building)) = lower($2)`, [x.id, building])).rows[0];
  if (dup) throw bad(409, `Budynek „${building}” jest już zakończony (${dup.dzien}${dup.kto ? ', ' + dup.kto : ''}).`);
  const row = (await client.query(`INSERT INTO installation_buildings_done (installation_id, building, work_date, devices_count, notes, created_by)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [x.id, building, day, devices, notes, req.user.id])).rows[0];
  const who = await Z.setWho(client, row.id, body.kto);
  if (who && devices === null && await Z.perDevice(who.map(p => p.id), day, client)) throw bad(400, 'Podaj liczbę zamontowanych urządzeń – od niej zależą zarobki.');
  await audit(req, 'montaz.budynek_zakonczony', { resource: 'installations', resourceId: x.id, details: { numer: x.number, budynek: building, dzien: day, urzadzenia: devices, ...(who ? { kto: who.map(p => p.name).join(', ') } : {}) }, client });

  const done = await doneCount(client, x.id), total = totalOf(x);
  if (x.status === 'zaplanowany') await setStatus(client, req, x, 'w_toku', 'pierwszy zakończony budynek');
  if (done >= total && x.status === 'w_toku') {
    await setStatus(client, req, x, 'wykonany', `zakończone wszystkie budynki (${done}/${total})`);
    await notify(await others(client, req.user.id), { kind: 'montaz.wykonany', title: `Montaż ${x.number} zakończony – do odbioru`,
      body: `${siteName(x)} · zakończone budynki: ${done}/${total}. `, link: officeLink(x.id),
      related_type: 'installation', related_id: x.id, dedup: `montaz:${x.id}:wykonany:${row.id}` }, { client });
  }
  return { id: row.id, done, total, status: x.status };
}

// „Zakończ zlecenie”, gdy nie wszystkie zaplanowane budynki będą robione (np. brak dostępu): wymaga powodu, który trafia do uwag i protokołu.
async function finishAll(client, req, x, body) {
  if (!['zaplanowany', 'w_toku'].includes(x.status)) throw bad(409, x.status === 'anulowany' ? 'Montaż jest anulowany.' : 'Ten montaż jest już zakończony.');
  const done = await doneCount(client, x.id), total = totalOf(x), why = String((body || {}).powod || '').trim().slice(0, 500);
  if (!done) throw bad(409, 'Najpierw zakończ co najmniej jeden budynek.');
  if (done < total && why.length < 3) throw bad(400, 'Napisz, dlaczego pozostałe budynki nie są zrobione.');
  if (done < total) await client.query(`UPDATE installations SET notes = concat_ws(E'\n', nullif(notes, ''), $2::text) WHERE id = $1`, [x.id, `Zakończono ${done} z ${total} budynków: ${why}`]);
  await setStatus(client, req, x, 'wykonany', `zakończone zlecenie (${done}/${total})${why ? ': ' + why : ''}`);
  await notify(await others(client, req.user.id), { kind: 'montaz.wykonany', title: `Montaż ${x.number} zakończony – do odbioru`, body: `${siteName(x)} · zakończone budynki: ${done}/${total}${why ? '. ' + why : ''}`,
    link: officeLink(x.id), related_type: 'installation', related_id: x.id, dedup: `montaz:${x.id}:wykonany:${done}:${Date.now()}` }, { client });
  return { done, total, status: x.status };
}

// Cofnięcie wpisu (pomyłka). own – monter może cofnąć tylko swój wpis; biuro dowolny.
async function undoBuilding(client, req, x, entryId, { own }) {
  if (!OPEN.includes(x.status)) throw bad(409, x.status === 'odebrany' ? 'Montaż jest już odebrany – zakończonych budynków nie można cofnąć.' : 'Montaż jest anulowany.');
  const e = (await client.query('SELECT id, building, created_by FROM installation_buildings_done WHERE id = $1 AND installation_id = $2 AND cancelled_at IS NULL', [entryId, x.id])).rows[0];
  if (!e) throw bad(404, 'Nie znaleziono wpisu (mógł zostać już cofnięty).');
  if (own && e.created_by !== req.user.id) throw bad(403, 'Możesz cofnąć tylko budynek zgłoszony przez siebie. Inne poprawia biuro.');
  await client.query('UPDATE installation_buildings_done SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1', [e.id, req.user.id]);
  await Z.clearWho(client, e.id);
  await audit(req, 'montaz.budynek_cofniety', { resource: 'installations', resourceId: x.id, details: { numer: x.number, budynek: e.building }, client });
  const done = await doneCount(client, x.id), total = totalOf(x);
  if (x.status === 'wykonany' && done < total) await setStatus(client, req, x, 'w_toku', `cofnięty budynek ${e.building} (${done}/${total})`);
  return { done, total, status: x.status };
}

// ---------- przypomnienia (co kilka minut z lib/scheduler.js; klucze dedup – każde najwyżej raz) ----------
//  • pracownik: dzień wcześniej od 16:00 jedno powiadomienie z planem na jutro; po terminie – raz na montaż,
//  • biuro: dzień wcześniej od 9:00 „jutro bez pracowników”, a raz w tygodniu (dzień roboczy od 8:00) liczba montaży po terminie.
const nMont = n => n + ' ' + (n === 1 ? 'montaż' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'montaże' : 'montaży');
async function reminders(now = new Date()) {
  const dni = require('./dni');
  const [today, hm] = now.toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).split(' '), hour = Number(hm.slice(0, 2));
  const tomorrow = dni.addDays(today, 1), pl = s => s.split('-').reverse().join('.');
  const q = await pool.query(`SELECT x.id, x.number, x.planned_date, greatest(x.planned_date, coalesce(x.planned_end, x.planned_date)) AS last_day, x.crew_id, coalesce(nullif(x.site_name, ''), b.name, '') AS name,
      coalesce((SELECT array_agg(i.user_id) FILTER (WHERE i.user_id IS NOT NULL) FROM installation_workers w JOIN installers i ON i.id = w.installer_id AND i.is_active WHERE w.installation_id = x.id), '{}') AS users,
      EXISTS (SELECT 1 FROM installation_workers w WHERE w.installation_id = x.id) AS has_workers
    FROM installations x LEFT JOIN buildings b ON b.id = x.building_id WHERE x.status IN ('zaplanowany','w_toku') AND x.planned_date <= $1::date ORDER BY x.planned_date, name`, [tomorrow]);
  const names = xs => xs.slice(0, 6).map(x => x.name).join(', ') + (xs.length > 6 ? ` i ${xs.length - 6} kolejnych` : '');
  const late = q.rows.filter(x => x.last_day < today), next = q.rows.filter(x => x.last_day >= tomorrow && (x.planned_date === tomorrow || dni.isWorkday(tomorrow)));
  let sent = 0;
  if (hour >= 16) {
    const by = new Map();
    for (const x of next) for (const u of new Set(x.users)) by.set(u, [...(by.get(u) || []), x]);
    for (const [u, xs] of by) sent += await notify([u], { kind: 'montaz.jutro', title: `Jutro: ${nMont(xs.length)}`, body: names(xs), link: xs.length === 1 ? '/moje-montaze?m=' + xs[0].id : '/moje-montaze', dedup: `mz:jutro:${tomorrow}` });
  }
  if (hour >= 8) for (const x of late) if (x.users.length) sent += await notify(x.users, { kind: 'montaz.po_terminie', title: `Montaż po terminie: ${x.name}`, body: `${x.number} · termin minął ${pl(x.last_day)}. Zgłoś zakończone budynki albo daj znać biuru.`,
    link: '/moje-montaze?m=' + x.id, related_type: 'installation', related_id: x.id, dedup: `mz:${x.id}:po:${x.last_day}` });
  const office = await require('./service').managers(), plan = '/dzial/podzielniki-i-montaze?tab=harmonogram';
  const bare = next.filter(x => x.planned_date === tomorrow && !x.has_workers && !x.crew_id);
  if (hour >= 9 && bare.length) sent += await notify(office, { kind: 'montaz.bez_pracownikow', title: `Jutro bez pracowników: ${nMont(bare.length)}`, body: names(bare), link: plan, dedup: `mz:bez:${tomorrow}` });
  if (hour >= 8 && late.length && dni.isWorkday(today)) {
    const mon = dni.addDays(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7));
    sent += await notify(office, { kind: 'montaz.po_terminie', title: `Po terminie: ${nMont(late.length)}`, body: `${names(late)}. W harmonogramie użyj „Zaplanuj ponownie”.`, link: plan, dedup: `mz:po:${mon}` });
  }
  return sent;
}

module.exports = { reminders, totalOf, suggestions, addressLines, list, doneCount, finishBuilding, finishAll, undoBuilding, BACK_DAYS };
