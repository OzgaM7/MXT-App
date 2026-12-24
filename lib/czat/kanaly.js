'use strict';
// Kanały firmowe tworzone z istniejących działów, projektów i zleceń. Skład wynika z uprawnień i przydziałów i jest wyrównywany
// automatycznie: kto traci przydział, od razu traci kanał, a następna wiadomość dostaje nowy klucz (public/e2e.js).
// Właściciel (i administrator z pełnymi uprawnieniami) jest jawnym uczestnikiem każdej rozmowy firmowej od jej utworzenia.
// Rozmów prywatnych ten moduł nie dotyka.
const { pool } = require('../../db');
const S = require('../bezp/sesje'), D = require('../bezp/dostep'), { can } = require('../rbac'), { deptHidden } = require('../ukryte');
const W = require('./wspolne'), ws = require('./ws');

const DEPT = 'podzielniki-i-montaze', INS = 'ubezpieczenia';
const cut = (s, n = 78) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

/** Kanały, które powinny teraz istnieć: { key, name, pisza, ids, aktywny }. */
async function wanted(c = pool) {
  const users = (await c.query(`SELECT ${S.USER}, ${W.LIVE} AS live, EXISTS (SELECT 1 FROM installers i WHERE i.user_id = u.id AND i.is_active AND i.department_id = '${DEPT}') AS w_dziale FROM users u WHERE u.is_active`)).rows
    .filter(u => u.live && can(u, 'chat.use'));
  const full = users.filter(D.full), pick = f => users.filter(u => D.full(u) || f(u)).map(u => u.id), known = new Set(users.map(u => u.id)), out = [];
  const add = (key, name, ids, more = {}) => out.push({ key, name: cut(name), pisza: 'wszyscy', aktywny: true, ids: [...new Set([...full.map(u => u.id), ...ids])].filter(id => known.has(id)), ...more });
  const field = u => u.is_monter || u.is_serwisant || u.w_dziale || ['monter', 'serwisant'].includes(u.role);
  add('ogloszenia', 'MXT – Ogłoszenia', users.map(u => u.id), { pisza: 'admin' });
  add('ogolny', 'MXT – Ogólny', users.map(u => u.id));
  add('zarzad', 'MXT – Zarząd', pick(u => u.role === 'administrator'));
  if (!deptHidden(DEPT)) {
    add('podzielniki', 'MXT – Ciepłomierze i podzielniki', pick(u => D.may(u, 'podzielniki', 'edycja') || field(u)));
    add('serwisy', 'MXT – Serwisy', pick(u => D.may(u, 'serwis', 'podglad') || u.is_serwisant || u.role === 'serwisant'));
    add('odczyty', 'MXT – Odczyty', pick(u => D.may(u, 'odczyty', 'podglad')));
  }
  if (!deptHidden(INS)) add('ubezpieczenia', 'MXT – Ubezpieczenia', pick(u => D.may(u, 'ubezpieczenia', 'podglad')));

  // Projekty: kierownik projektu, dopisany zespół oraz osoby przydzielone do montaży i serwisów projektu.
  const pr = (await c.query(`SELECT p.id, p.number, p.title, p.status, array_remove(array_agg(DISTINCT x.user_id), NULL) AS ids FROM projects p LEFT JOIN LATERAL (
      SELECT p.manager_id AS user_id UNION SELECT m.user_id FROM project_members m WHERE m.project_id = p.id
      UNION SELECT i.user_id FROM installations z JOIN installation_workers w ON w.installation_id = z.id JOIN installers i ON i.id = w.installer_id AND i.is_active WHERE z.project_id = p.id AND z.status <> 'anulowany'
      UNION SELECT i.user_id FROM installations z JOIN installers i ON i.crew_id = z.crew_id AND i.is_active WHERE z.project_id = p.id AND z.status <> 'anulowany'
      UNION SELECT s.assigned_to FROM service_orders s WHERE s.project_id = p.id AND s.status <> 'anulowane') x ON true
    WHERE p.status <> 'oferta' GROUP BY p.id`)).rows;
  // Zlecenia bez projektu, przy których pracuje więcej niż jedna osoba.
  const zl = (await c.query(`SELECT z.id, z.number, z.status, coalesce(nullif(z.site_name, ''), b.name, '') AS miejsce, array_remove(array_agg(DISTINCT i.user_id), NULL) AS ids
    FROM installations z LEFT JOIN buildings b ON b.id = z.building_id LEFT JOIN installation_workers w ON w.installation_id = z.id LEFT JOIN installers i ON i.is_active AND (i.id = w.installer_id OR i.crew_id = z.crew_id)
    WHERE z.project_id IS NULL GROUP BY z.id, b.name`)).rows;
  const fullIds = new Set(full.map(u => u.id)), team = ids => ids.filter(id => known.has(id) && !fullIds.has(id)).length;
  for (const p of pr) add('projekt:' + p.id, `${p.number} – ${p.title}`, p.ids, { aktywny: p.status === 'w_realizacji', zespol: team(p.ids) >= 1 });
  for (const z of zl) add('montaz:' + z.id, `${z.number}${z.miejsce ? ' – ' + z.miejsce : ''}`, z.ids, { aktywny: ['zaplanowany', 'w_toku'].includes(z.status), zespol: team(z.ids) >= 2 });
  return { list: out, full: full.map(u => u.id), known };
}

let last = 0, running = null, again = false;
/** Wyrównanie kanałów. maxAge: pomiń, jeśli było wykonane niedawno (ms). */
function sync(maxAge = 0) {
  if (maxAge && Date.now() - last < maxAge) return running || Promise.resolve();
  if (running) { again = true; return running.then(() => running || undefined); }
  running = run().finally(() => { running = null; if (again) { again = false; return sync(); } });
  return running;
}
async function run() {
  const c = await pool.connect(), touched = new Set();
  try {
    await c.query('BEGIN'); await c.query(`SELECT pg_advisory_xact_lock(hashtext('mxt-czat-kanaly'))`);
    const { list, full, known } = await wanted(c), names = new Map((await c.query(`SELECT u.id, ${W.NAME} AS n FROM users u`)).rows.map(x => [x.id, x.n]));
    const rooms = new Map((await c.query(`SELECT r.* FROM chat_rooms r WHERE r.strefa = 'firmowa'`)).rows.map(x => [x.auto_key || x.id, x]));
    const mem = (await c.query(`SELECT m.room_id, m.user_id, m.zrodlo FROM chat_room_members m JOIN chat_rooms r ON r.id = m.room_id WHERE r.strefa = 'firmowa'`)).rows;
    const exc = (await c.query('SELECT room_id, user_id FROM chat_room_excluded')).rows;
    for (const w of list) {
      let x = rooms.get(w.key), fresh = false;
      if (!x) {
        // Bez pustych kanałów: potrzebne są co najmniej dwie osoby, a w projekcie i zleceniu – przydzielony zespół.
        if (!w.aktywny || w.ids.length < 2 || w.zespol === false) continue;
        x = (await c.query(`INSERT INTO chat_rooms (kind, strefa, name, auto_key, pisza) VALUES ('kanal', 'firmowa', $1, $2, $3) RETURNING *`, [w.name, w.key, w.pisza])).rows[0]; fresh = true;
      } else if (x.name !== w.name) await c.query('UPDATE chat_rooms SET name = $2, updated_at = now() WHERE id = $1', [x.id, w.name]);
      if (!w.aktywny && !x.archived_at && !x.reopened_at) {
        await c.query(`UPDATE chat_rooms SET archived_at = now(), archived_why = 'auto' WHERE id = $1`, [x.id]); x.archived_at = new Date();
        await W.system(c, x.id, { co: 'archiwum' }); touched.add(x.id);
      } else if (w.aktywny && x.archived_at && x.archived_why === 'auto') {
        await c.query(`UPDATE chat_rooms SET archived_at = NULL, archived_why = '', reopened_at = NULL WHERE id = $1`, [x.id]); x.archived_at = null;
        await W.system(c, x.id, { co: 'otwarcie' }); touched.add(x.id);
      }
      // Archiwum zachowuje skład z chwili zamknięcia – poza osobami, które straciły konto.
      await members(c, x, w.ids, { fresh, names, mem, exc, full, touched, frozen: !!x.archived_at, known });
      rooms.delete(w.key);
    }
    // Pozostałe rozmowy firmowe: utworzone ręcznie albo bez źródła (usunięty projekt) – pilnujemy właściciela i nieaktywnych kont.
    for (const x of rooms.values()) await members(c, x, null, { fresh: false, names, mem, exc, full, touched, known });
    await c.query('COMMIT'); last = Date.now();
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  for (const id of touched) ws.signal((await pool.query('SELECT user_id FROM chat_room_members WHERE room_id = $1', [id])).rows.map(x => x.user_id), { t: 'l', r: id });
}
async function members(c, x, ids, { fresh, names, mem, exc, full, touched, frozen, known }) {
  const now = mem.filter(m => m.room_id === x.id), has = new Set(now.map(m => m.user_id)), out = new Set(exc.filter(e => e.room_id === x.id && !full.includes(e.user_id)).map(e => e.user_id));
  const want = new Set([...(ids && !frozen ? ids.filter(id => !out.has(id)) : []), ...full]);
  const add = [...want].filter(id => !has.has(id));
  const drop = now.filter(m => !known.has(m.user_id) || (ids && !frozen && m.zrodlo === 'auto' && !want.has(m.user_id))).map(m => m.user_id);
  if (add.length) await join(c, x.id, add, { zrodlo: 'auto' });
  if (drop.length) await c.query('DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, drop]);
  if (!fresh && has.size) { if (add.length) await W.system(c, x.id, { co: 'dodano', kto: add.map(id => names.get(id)) }); if (drop.length) await W.system(c, x.id, { co: 'usunieto', kto: drop.map(id => names.get(id)) }); }
  if (add.length || drop.length || fresh) { touched.add(x.id); ws.signal(drop, { t: 'l', r: x.id }); }
}
/** Dopisanie osób. Rozmowa firmowa: dostają też klucze wcześniejszych ustaleń; prywatna: widzą tylko nowe wiadomości. */
async function join(c, roomId, ids, { zrodlo = 'reczny', by = null } = {}) {
  await c.query(`INSERT INTO chat_room_members (room_id, user_id, zrodlo, added_by, od_id, last_id, historia)
    SELECT r.id, x.id, $3, $4, CASE WHEN r.strefa = 'prywatna' THEN greatest(m.id, 1) ELSE 0 END, coalesce(m.id, 0), CASE WHEN r.strefa = 'firmowa' AND m.n > 0 THEN 'potrzebna' ELSE '' END
    FROM chat_rooms r CROSS JOIN unnest($2::uuid[]) AS x(id) CROSS JOIN LATERAL (SELECT coalesce(max(e.id), 0) AS id, count(*) FILTER (WHERE e.typ = 'wiadomosc') AS n FROM chat_events e WHERE e.room_id = r.id) m
    WHERE r.id = $1 ON CONFLICT DO NOTHING`, [roomId, ids, zrodlo, by]);
  await c.query('INSERT INTO chat_room_reads (room_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [roomId, ids]);
}

/** Porządki co kilka minut: znikające wiadomości, retencja, osierocone pliki i przesyłki. */
async function tick() {
  await sync();
  const s = await W.settings(), gone = [];
  const del = async (where, p = []) => gone.push(...(await pool.query(`DELETE FROM chat_events WHERE ${where} RETURNING room_id`, p)).rows.map(x => x.room_id));
  await del('expires_at < now()');
  if (s.firmowe_mies) await del(`created_at < now() - make_interval(months => $1) AND room_id IN (SELECT id FROM chat_rooms WHERE strefa = 'firmowa')`, [s.firmowe_mies]);
  if (s.prywatne_dni) await del(`created_at < now() - make_interval(days => $1) AND room_id IN (SELECT id FROM chat_rooms WHERE strefa = 'prywatna')`, [s.prywatne_dni]);
  await pool.query(`DELETE FROM chat_files WHERE (event_id IS NULL AND dla IS NULL AND created_at < now() - interval '1 day') OR (dla IS NOT NULL AND created_at < now() - interval '14 days')
    OR event_id IN (SELECT id FROM chat_events WHERE raz AND created_at < now() - interval '14 days')`);
  // Paczka kluczy, której nikt nie odebrał w porę, wraca do kolejki.
  await pool.query(`UPDATE chat_room_members m SET historia = 'potrzebna' WHERE historia = 'wyslana' AND NOT EXISTS (SELECT 1 FROM chat_files f WHERE f.room_id = m.room_id AND f.dla = m.user_id)`);
  await pool.query(`DELETE FROM chat_todevice WHERE created_at < now() - interval '60 days'`);
  // Urządzenia nieużywane od pół roku i porzucone rejestracje.
  const old = (await pool.query(`DELETE FROM chat_devices WHERE last_seen_at < now() - interval '180 days' OR (keys IS NULL AND created_at < now() - interval '2 days') RETURNING user_id`)).rows;
  for (const id of new Set(old.map(x => x.user_id))) await W.bumpDevices(id);
  return { usunieto: gone.length };
}

module.exports = { sync, tick, join, wanted };
