'use strict';
// JEDNORAZOWE (polecenie właściciela, 23.12.2026): powiadomienia o zleceniach testowych i liczniki numerów po ich usunięciu. Do skasowania zaraz po użyciu.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const { wrap } = require('./_util');
const IDS = ['f05dc6b3-5c9f-4ef4-a0c1-5febb3fc38d1', '155e1828-5dad-42bd-89ce-d158f639b7fd', 'cbecc59c-a64a-432b-9e00-e0179116b959'];
// Licznik wraca do najwyższego numeru, który naprawdę istnieje w bazie (brak wpisów = następny numer to 001).
const NUMERY = { MZ: 'SELECT number AS n FROM installations', SR: 'SELECT number AS n FROM service_orders', PO: 'SELECT title AS n FROM documents', PS: 'SELECT title AS n FROM documents', PW: 'SELECT title AS n FROM documents' };
async function porzadki(c, wykonaj) {
  const W = `created_at >= '2026-12-23T00:00:00Z' AND (related_id = ANY($1::uuid[]) OR title || ' ' || coalesce(body, '') LIKE '%TEST (do usunięcia)%')`;
  const pow = (await c.query(`SELECT n.id, u.login, n.kind, n.title FROM (SELECT * FROM notifications WHERE ${W}) n JOIN users u ON u.id = n.user_id ORDER BY n.id`, [IDS])).rows, liczniki = {};
  if (wykonaj && pow.length) await c.query('DELETE FROM notifications WHERE id = ANY($1)', [pow.map(x => x.id)]);
  for (const [p, sql] of Object.entries(NUMERY)) {
    const k = p + '/2026', jest = (await c.query('SELECT n FROM doc_counters WHERE k = $1 FOR UPDATE', [k])).rows[0];
    const max = (await c.query(`SELECT coalesce(max(substring(n FROM '${p}/2026/([0-9]+)')::int), 0) AS m FROM (${sql}) t`)).rows[0].m;
    liczniki[k] = [jest ? Number(jest.n) : 0, max];
    if (wykonaj && jest && Number(jest.n) > max) await c.query('UPDATE doc_counters SET n = $2 WHERE k = $1', [k, max]);
  }
  return { powiadomienia: pow, liczniki };
}
const r = express.Router();
r.post('/porzadki/powiadomienia-2026-12-23', requirePerm('employees.manage'), wrap(async (req, res) => {
  const c = await pool.connect(), wykonaj = (req.body || {}).wykonaj === true;
  try {
    await c.query('BEGIN');
    const out = await porzadki(c, wykonaj);
    if (wykonaj) await audit(req, 'porzadki.test', { resource: 'notifications', details: { powiadomienia: out.powiadomienia.length, liczniki: out.liczniki }, client: c });
    await c.query('COMMIT'); res.json(out);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}));
module.exports = r; module.exports.porzadki = porzadki;
