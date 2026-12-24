'use strict';
// Kosz: usuwany wpis (razem z wierszami, które baza usuwa kaskadowo) jest zapisywany i można go przywrócić.
// Po terminie (kosz_dni) kopia znika. Anonimizacja klienta usuwa też jego dane z kosza.
const { pool } = require('../../db');
const U = require('./ustawienia');

const NAMES = { customers: 'Klient', buildings: 'Budynek', projects: 'Projekt', installations: 'Montaż', service_orders: 'Serwis', reading_schedules: 'Odczyt', devices: 'Urządzenie', units: 'Lokal', crews: 'Ekipa', installers: 'Pracownik',
  equipment: 'Sprzęt', offers: 'Oferta', complaints: 'Reklamacja', part_orders: 'Zamówienie części', purchase_orders: 'Zamówienie zakupu', stock_items: 'Pozycja magazynu', suppliers: 'Dostawca', warehouses: 'Magazyn',
  tasks: 'Zadanie', cm_docs: 'Dokument magazynu', cm_items: 'Pozycja materiału', time_entries: 'Czas pracy', absences: 'Nieobecność', courses: 'Kurs', modules: 'Moduł kursu', lessons: 'Lekcja', quizzes: 'Test', installation_buildings_done: 'Zakończony budynek' };
const quote = s => '"' + String(s).replace(/"/g, '""') + '"';
async function refs(c, table, kind) {
  // Kluczem SET NULL zajmujemy się tylko w tabelach z kolumną id (po niej przywracane jest powiązanie).
  return (await c.query(`SELECT c.conrelid::regclass::text AS t, a.attname AS col, (SELECT f.attname FROM pg_attribute f WHERE f.attrelid = c.confrelid AND f.attnum = c.confkey[1]) AS key
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.confrelid = $1::regclass AND c.contype = 'f' AND c.confdeltype = $2 AND array_length(c.conkey, 1) = 1
      AND ($2 <> 'n' OR EXISTS (SELECT 1 FROM pg_attribute i WHERE i.attrelid = c.conrelid AND i.attname = 'id')) ORDER BY 1, 2`, [table, kind])).rows;
}
/** Zapis wpisu przed usunięciem – w tej samej transakcji. extra: [{ t, col, id }] – wiersze usuwane osobno przez moduł. */
async function keep(c, table, id, label, userId, extra = []) {
  if (typeof userId === 'object' && userId) userId = userId.user ? userId.user.id : userId.id;
  const rows = [], links = [], seen = new Set();
  const add = async (t, col, v, depth) => {
    const found = (await c.query(`SELECT to_jsonb(x) AS r FROM ${t} x WHERE ${quote(col)} = $1`, [v])).rows;
    for (const { r } of found) {
      const k = t + JSON.stringify(r.id || r); if (seen.has(k) || depth > 4) continue; seen.add(k); rows.push({ t, r });
      for (const f of await refs(c, t, 'c')) await add(f.t, f.col, r[f.key], depth + 1);
      for (const f of await refs(c, t, 'n')) for (const x of (await c.query(`SELECT id FROM ${f.t} WHERE ${quote(f.col)} = $1 LIMIT 500`, [r[f.key]])).rows) links.push({ t: f.t, col: f.col, id: x.id, v: r[f.key] });
    }
  };
  await add(table, 'id', id, 0);
  for (const x of extra) await add(x.t, x.col, x.id, 1);
  if (!rows.length) return null;
  return (await c.query('INSERT INTO deleted_records (table_name, record_id, label, rows, links, deleted_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [table, String(id), String(label || '').slice(0, 200), JSON.stringify(rows), JSON.stringify(links), userId || null])).rows[0].id;
}
const cols = new Map();
async function columns(c, t) {
  if (!cols.has(t)) cols.set(t, (await c.query(`SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`, [t])).rows.map(x => x.attname));
  return cols.get(t);
}
async function restore(c, id, userId) {
  const x = (await c.query('SELECT * FROM deleted_records WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!x) throw Object.assign(new Error('Nie znaleziono wpisu w koszu.'), { status: 404 });
  if (x.restored_at) throw Object.assign(new Error('Ten wpis został już przywrócony.'), { status: 409 });
  // Kolejność wynika z kluczy obcych: wiersz, któremu brakuje jeszcze powiązanego wpisu, czeka na następną rundę.
  let todo = x.rows, last = null;
  while (todo.length) {
    const wait = [];
    for (const w of todo) {
      const list = (await columns(c, w.t)).filter(k => k in w.r).map(quote).join(', ');
      await c.query('SAVEPOINT kosz');
      try { await c.query(`INSERT INTO ${w.t} (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM jsonb_populate_record(NULL::${w.t}, $1::jsonb)`, [JSON.stringify(w.r)]); await c.query('RELEASE SAVEPOINT kosz'); }
      catch (e) { await c.query('ROLLBACK TO SAVEPOINT kosz'); if (e.code !== '23503') { if (e.code === '23505') throw Object.assign(new Error('Nie można przywrócić: taki wpis (np. o tym samym numerze) już istnieje.'), { status: 409 }); throw e; } last = e; wait.push(w); }
    }
    if (wait.length === todo.length) throw Object.assign(new Error('Nie można przywrócić: brakuje wpisu, z którym był powiązany. Najpierw przywróć tamten wpis.'), { status: 409, cause: last });
    todo = wait;
  }
  for (const l of x.links) await c.query(`UPDATE ${l.t} SET ${quote(l.col)} = $2 WHERE id = $1 AND ${quote(l.col)} IS NULL`, [l.id, l.v]);
  await c.query('UPDATE deleted_records SET restored_at = now(), restored_by = $2 WHERE id = $1', [id, userId]);
  return x;
}
/** Usunięcie danych klienta z kosza (anonimizacja RODO). */
const forget = (c, customerId) => c.query(`DELETE FROM deleted_records WHERE (table_name = 'customers' AND record_id = $1) OR rows @> jsonb_build_array(jsonb_build_object('r', jsonb_build_object('customer_id', $1::text)))`, [String(customerId)]);
async function purge() { const { u } = await U.get(); return (await pool.query('DELETE FROM deleted_records WHERE deleted_at < now() - make_interval(days => $1)', [u.kosz_dni])).rowCount; }

module.exports = { NAMES, keep, restore, forget, purge };
