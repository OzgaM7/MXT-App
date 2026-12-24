'use strict';
// Kto jest teraz w aplikacji. Otwarta aplikacja odzywa się co minutę (liczniki w górnym pasku), więc konto jest „online”,
// gdy ostatnie żądanie było najwyżej 90 s temu. Stan jest tylko w pamięci serwera (jedna instancja); po restarcie
// „ostatnio” uzupełnia dziennik zdarzeń.
const { pool } = require('../db');

const ONLINE_MS = 90 * 1000;
const seen = new Map();          // id konta → czas ostatniej aktywności (ms)
let older = null;                // ostatnia aktywność sprzed startu serwera (z dziennika), odczytywana raz

const touch = id => { seen.set(String(id), Date.now()); };
const leave = id => { const t = seen.get(String(id)); if (t) seen.set(String(id), Math.min(t, Date.now() - ONLINE_MS - 1)); };
const isOnline = id => Date.now() - (seen.get(String(id)) || 0) <= ONLINE_MS;

async function history() {
  if (!older) {
    older = pool.query(`SELECT actor_id, max(ts) AS ts FROM audit_logs WHERE actor_type = 'user' AND status = 'ok' AND ts > now() - interval '60 days' GROUP BY actor_id`)
      .then(r => new Map(r.rows.map(x => [String(x.actor_id), new Date(x.ts).getTime()])));
    older.catch(() => { older = null; });
  }
  return older;
}
// Dopisuje do wierszy z polem `id`: online (tak/nie) i last_seen (data albo null).
async function mark(rows) {
  const h = await history().catch(() => new Map()), hid = await hiddenIds();
  for (const x of rows) {
    if (hid.has(String(x.id))) { x.online = false; x.last_seen = null; continue; }
    x.online = isOnline(x.id);
    const t = seen.get(String(x.id)) || h.get(String(x.id));
    x.last_seen = t ? new Date(t).toISOString() : null;
  }
  return rows;
}
// Osoby, które ukryły swoją aktywność (Komunikator → Prywatność).
let hidden = null, hiddenAt = 0;
async function hiddenIds() {
  if (!hidden || Date.now() - hiddenAt > 15000) { hidden = new Set((await pool.query('SELECT user_id FROM chat_prefs WHERE NOT aktywnosc')).rows.map(x => String(x.user_id))); hiddenAt = Date.now(); }
  return hidden;
}
const resetHidden = () => { hidden = null; };
const onlineIds = () => [...seen.keys()].filter(isOnline);

const visibleIds = async () => { const h = await hiddenIds(); return onlineIds().filter(id => !h.has(id)); };

module.exports = { touch, leave, isOnline, mark, onlineIds, visibleIds, resetHidden, ONLINE_MS };
