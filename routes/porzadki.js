'use strict';
// JEDNORAZOWE: usunięcie dwóch zleceń testowych z 23.12.2026 razem z ich protokołami (polecenie właściciela). Do skasowania zaraz po użyciu.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const { wrap, bad } = require('./_util');
const P = require('../lib/protokol');
const LISTA = [
  { kind: 'montaz', id: 'f05dc6b3-5c9f-4ef4-a0c1-5febb3fc38d1', number: 'MZ/2026/002' },
  { kind: 'serwis', id: '155e1828-5dad-42bd-89ce-d158f639b7fd', number: 'SR/2026/002' }
];
const T = { montaz: { table: 'installations', name: 'site_name', st: 'anulowany' }, serwis: { table: 'service_orders', name: 'client_name', st: 'anulowane' } };
/** Usuwa tylko anulowane zlecenie o podanym numerze i nazwie „TEST (do usunięcia)…”, bez innej historii niż jeden protokół. Zwraca kopię usuniętych wierszy. */
async function usunTest(c, { kind, id, number }) {
  const t = T[kind], x = (await c.query(`SELECT * FROM ${t.table} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!x) throw bad(404, `Nie ma zlecenia ${number}.`);
  if (x.number !== number || x.status !== t.st || !String(x[t.name] || '').startsWith('TEST (do usunięcia)')) throw bad(409, `${number}: to nie jest anulowane zlecenie testowe.`);
  const docs = (await c.query('SELECT id, title, kind FROM documents WHERE related_id = $1 OR id = $2', [id, x.protocol_document_id])).rows;
  if (docs.length !== 1 || docs[0].kind !== 'protokol') throw bad(409, `${number}: oczekiwany dokładnie jeden protokół, jest ${docs.length}.`);
  // Wszystko, co wskazuje na zlecenie bez kaskady i bez SET NULL, zatrzymuje usuwanie.
  const rel = P.KINDS[kind], n = (await c.query(`SELECT (SELECT count(*)::int FROM finance WHERE ${kind === 'montaz' ? 'installation_id' : 'service_order_id'} = $1) + (SELECT count(*)::int FROM time_entries WHERE related_type = $2 AND related_id = $1)
    + (SELECT count(*)::int FROM stock_docs WHERE related_type = $2 AND related_id = $1) + (SELECT count(*)::int FROM stock_reservations WHERE related_type = $2 AND related_id = $1) AS n`, [id, rel])).rows[0].n;
  if (n) throw bad(409, `${number}: ma inne powiązania (${n}).`);
  const prace = kind === 'montaz' ? (await c.query('SELECT id FROM installation_buildings_done WHERE installation_id = $1', [id])).rows.map(r => r.id) : [];
  await c.query(`UPDATE ${t.table} SET protocol_document_id = NULL WHERE id = $1`, [id]);
  await P.drop(c, kind, id);
  await c.query('DELETE FROM system_settings WHERE key = ANY($1)', [[id, ...prace].map(i => 'zarobki.kto:' + i)]);
  await c.query(`DELETE FROM ${t.table} WHERE id = $1`, [id]);
  return { zlecenie: x, protokol: docs[0].title };
}
const r = express.Router();
r.post('/porzadki/test-2026-12-23', requirePerm('employees.manage'), wrap(async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); const out = [];
    for (const x of LISTA) { const o = await usunTest(c, x); out.push(o); await audit(req, x.kind === 'montaz' ? 'montaz.usuniecie' : 'serwis.usuniecie', { resource: T[x.kind].table, resourceId: x.id, details: { numer: x.number, protokol: o.protokol, powod: 'zlecenie testowe' }, client: c }); }
    await c.query('COMMIT'); res.json(out);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}));
module.exports = r; module.exports.usunTest = usunTest;
