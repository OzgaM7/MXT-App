'use strict';
// API magazynu materiału powierzonego (/api/d1/mp/...): zleceniodawcy, katalog pozycji, stany podmagazynów projektów,
// dokumenty (przyjęcie, wydanie pracownikowi, zwrot, zużycie, zwrot do zleceniodawcy, korekta), protokoły PDF, raport tygodniowy.
// Podgląd: stock.view; dokumenty i katalog: stock.manage (administrator, kierownik, magazynier).
const express = require('express');
const { pool } = require('../../db');
const { audit } = require('../../lib/audit');
const { requirePerm } = require('../../lib/rbac');
const MP = require('../../lib/erp/powierzony');
const pdf = require('../../lib/pdf');
const { wrap, idParam, V, bad, sendPdf } = require('../_util');

const r = express.Router();
const view = requirePerm('stock.view'), manage = requirePerm('stock.manage');
const DEP = MP.DEP;
const uuidQ = (v, name) => v ? V.uuid(v, name) : null;
const weekOf = d => { const x = new Date(d + 'T12:00:00Z'), dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); const from = x.toISOString().slice(0, 10); x.setUTCDate(x.getUTCDate() + 6); return [from, x.toISOString().slice(0, 10)]; };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());

// Zleceniodawcy: klienci jawnie dodani do magazynu (np. Mertona, Apator Powogaz) – nie każdy klient działu.
r.get('/mp/zleceniodawcy', view, wrap(async (req, res) => {
  const q = await pool.query(`SELECT c.id, c.name,
      (SELECT count(*)::int FROM projects p WHERE p.customer_id = c.id AND p.department_id = $1 AND p.status <> 'anulowany') AS projekty,
      (SELECT count(*)::int FROM cm_items i WHERE i.customer_id = c.id AND i.is_active) AS pozycje,
      (SELECT count(*)::int FROM cm_docs d WHERE d.customer_id = c.id AND d.status = 'zatwierdzony') AS dokumenty
    FROM cm_clients z JOIN customers c ON c.id = z.customer_id ORDER BY lower(c.name)`, [DEP]);
  res.json(q.rows);
}));
// Klienci, których można dodać jako zleceniodawców (najpierw ci z projektami w dziale).
r.get('/mp/klienci', manage, wrap(async (req, res) => {
  res.json((await pool.query(`SELECT c.id, c.name, (SELECT count(*)::int FROM projects p WHERE p.customer_id = c.id AND p.department_id = $1) AS projekty
    FROM customers c WHERE c.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM cm_clients z WHERE z.customer_id = c.id)
    ORDER BY 3 DESC, lower(c.name) LIMIT 500`, [DEP])).rows);
}));
r.post('/mp/zleceniodawcy', manage, wrap(async (req, res) => {
  const c = V.uuid((req.body || {}).customer_id, 'Klient', true);
  const cu = (await pool.query('SELECT id, name FROM customers WHERE id = $1 AND archived_at IS NULL', [c])).rows[0];
  if (!cu) throw bad(400, 'Nie znaleziono klienta.');
  const q = await pool.query('INSERT INTO cm_clients (customer_id, created_by) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING customer_id', [c, req.user.id]);
  if (!q.rows[0]) throw bad(409, `${cu.name} jest już zleceniodawcą magazynu.`);
  await audit(req, 'magazyn_powierzony.zleceniodawca', { resource: 'customers', resourceId: c, details: { nazwa: cu.name } });
  res.status(201).json(cu);
}));
// Usunięcie z listy – tylko zleceniodawca bez pozycji i dokumentów (pomyłkowo dodany).
r.delete('/mp/zleceniodawcy/:id', idParam, manage, wrap(async (req, res) => {
  const used = (await pool.query('SELECT (SELECT count(*) FROM cm_items WHERE customer_id = $1) + (SELECT count(*) FROM cm_docs WHERE customer_id = $1) AS n', [req.params.id])).rows[0];
  if (Number(used.n)) throw bad(409, 'Zleceniodawca ma pozycje lub dokumenty – nie można go usunąć z magazynu.');
  const q = await pool.query('DELETE FROM cm_clients WHERE customer_id = $1 RETURNING customer_id', [req.params.id]);
  if (!q.rows[0]) throw bad(404, 'Nie znaleziono zleceniodawcy.');
  await audit(req, 'magazyn_powierzony.zleceniodawca_usuniety', { resource: 'customers', resourceId: req.params.id });
  res.json({ ok: true });
}));

// Projekty (podmagazyny) zleceniodawcy.
r.get('/mp/projekty', view, wrap(async (req, res) => {
  const c = V.uuid(req.query.klient, 'Zleceniodawca', true);
  const q = await pool.query(`SELECT p.id, p.number, p.title, p.status, p.start_date, p.end_date FROM projects p
    WHERE p.customer_id = $1 AND p.department_id = $2 ORDER BY p.status = 'anulowany', p.number`, [c, DEP]);
  res.json(q.rows);
}));

// Pracownicy, którym można wydać materiał (lista Pracownicy działu).
r.get('/mp/pracownicy', view, wrap(async (req, res) => {
  res.json((await pool.query(`SELECT id, name, phone, is_active, is_monter, is_serwisant FROM installers WHERE is_active ORDER BY name`)).rows);
}));

// ---------- katalog pozycji zleceniodawcy ----------
r.get('/mp/pozycje', view, wrap(async (req, res) => {
  const c = V.uuid(req.query.klient, 'Zleceniodawca', true);
  res.json((await pool.query(`SELECT * FROM cm_items WHERE customer_id = $1 ORDER BY is_active DESC, lower(symbol)`, [c])).rows);
}));
r.post('/mp/pozycje', manage, wrap(async (req, res) => {
  const b = req.body || {};
  const c = V.uuid(b.customer_id, 'Zleceniodawca', true);
  if (!(await pool.query('SELECT 1 FROM cm_clients WHERE customer_id = $1', [c])).rows[0]) throw bad(400, 'Klient nie jest zleceniodawcą magazynu.');
  const symbol = V.str(b.symbol, 60, true, 'Oznaczenie'), name = V.str(b.name, 200, true, 'Nazwa');
  if (name.length < 2) throw bad(400, 'Nazwa: co najmniej 2 znaki.');
  try {
    const q = await pool.query(`INSERT INTO cm_items (customer_id, symbol, name, unit, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [c, symbol, name, V.str(b.unit, 10) || 'szt.', V.str(b.notes, 500), req.user.id]);
    await audit(req, 'magazyn_powierzony.pozycja', { resource: 'cm_items', resourceId: q.rows[0].id, details: { oznaczenie: symbol } });
    res.status(201).json(q.rows[0]);
  } catch (e) { if (e.code === '23505') throw bad(409, `Oznaczenie ${symbol} już istnieje u tego zleceniodawcy.`); throw e; }
}));
r.patch('/mp/pozycje/:id', idParam, manage, wrap(async (req, res) => {
  const b = req.body || {}, f = [], p = [req.params.id];
  const used = (await pool.query('SELECT count(*)::int n FROM cm_lines WHERE item_id = $1', [req.params.id])).rows[0].n;
  if (b.symbol !== undefined) { if (used) throw bad(409, 'Oznaczenia pozycji z ruchami nie można zmienić.'); p.push(V.str(b.symbol, 60, true, 'Oznaczenie')); f.push(`symbol = $${p.length}`); }
  if (b.name !== undefined) { p.push(V.str(b.name, 200, true, 'Nazwa')); f.push(`name = $${p.length}`); }
  if (b.unit !== undefined) { p.push(V.str(b.unit, 10) || 'szt.'); f.push(`unit = $${p.length}`); }
  if (b.notes !== undefined) { p.push(V.str(b.notes, 500)); f.push(`notes = $${p.length}`); }
  if (b.is_active !== undefined) { p.push(!!b.is_active); f.push(`is_active = $${p.length}`); }
  if (!f.length) throw bad(400, 'Brak zmian.');
  try {
    const q = await pool.query(`UPDATE cm_items SET ${f.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, p);
    if (!q.rows[0]) throw bad(404, 'Nie znaleziono pozycji.');
    await audit(req, 'magazyn_powierzony.pozycja_zmiana', { resource: 'cm_items', resourceId: req.params.id, details: Object.keys(b) });
    res.json(q.rows[0]);
  } catch (e) { if (e.code === '23505') throw bad(409, 'Takie oznaczenie już istnieje u tego zleceniodawcy.'); throw e; }
}));

// ---------- stany ----------
r.get('/mp/stany', view, wrap(async (req, res) => {
  const c = V.uuid(req.query.klient, 'Zleceniodawca', true), p = uuidQ(req.query.projekt, 'Projekt');
  res.json(await MP.stock({ customerId: c, projectId: p }));
}));

// ---------- dokumenty ----------
const DOC_SELECT = `SELECT d.*, c.name AS customer_name, pr.number AS project_number, pr.title AS project_title, ins.name AS installer_name,
    coalesce(nullif(u.full_name, ''), u.login) AS created_by_name,
    (SELECT count(*)::int FROM cm_lines l WHERE l.doc_id = d.id) AS lines_n,
    (SELECT coalesce(sum(abs(l.qty)), 0)::float FROM cm_lines l WHERE l.doc_id = d.id) AS qty_sum
  FROM cm_docs d JOIN customers c ON c.id = d.customer_id JOIN projects pr ON pr.id = d.project_id
  LEFT JOIN installers ins ON ins.id = d.installer_id LEFT JOIN users u ON u.id = d.created_by`;
r.get('/mp/dokumenty', view, wrap(async (req, res) => {
  const p = [V.uuid(req.query.klient, 'Zleceniodawca', true)], w = ['d.customer_id = $1'];
  const add = (v, sql) => { p.push(v); w.push(sql.replace('?', '$' + p.length)); };
  if (req.query.projekt) add(V.uuid(req.query.projekt, 'Projekt'), 'd.project_id = ?');
  if (req.query.pracownik) add(V.uuid(req.query.pracownik, 'Pracownik'), 'd.installer_id = ?');
  if (MP.KINDS[req.query.rodzaj]) add(req.query.rodzaj, 'd.kind = ?');
  if (req.query.od) add(V.date(req.query.od, 'Od'), 'd.doc_date >= ?');
  if (req.query.do) add(V.date(req.query.do, 'Do'), 'd.doc_date <= ?');
  res.json((await pool.query(`${DOC_SELECT} WHERE ${w.join(' AND ')} ORDER BY d.doc_date DESC, d.created_at DESC LIMIT 500`, p)).rows);
}));
async function docFull(id) {
  const d = (await pool.query(`${DOC_SELECT} WHERE d.id = $1`, [id])).rows[0];
  if (!d) throw bad(404, 'Nie znaleziono dokumentu.');
  d.lines = (await pool.query(`SELECT l.item_id, l.qty::float AS qty, i.symbol, i.name, i.unit FROM cm_lines l JOIN cm_items i ON i.id = l.item_id WHERE l.doc_id = $1 ORDER BY l.id`, [id])).rows;
  return d;
}
r.get('/mp/dokumenty/:id', idParam, view, wrap(async (req, res) => res.json(await docFull(req.params.id))));
r.get('/mp/dokumenty/:id/pdf', idParam, view, wrap(async (req, res) => {
  const d = await docFull(req.params.id);
  sendPdf(res, await pdf.mpDoc(d), d.number.replace(/\//g, '-') + '.pdf');
}));
r.post('/mp/dokumenty', manage, wrap(async (req, res) => {
  const b = req.body || {};
  V.uuid(b.project_id, 'Projekt', true); if (b.installer_id) V.uuid(b.installer_id, 'Pracownik'); if (b.customer_id) V.uuid(b.customer_id, 'Zleceniodawca');
  if (b.doc_date) V.date(b.doc_date, 'Data');
  const d = await MP.create(req.user, { ...b, ext_no: V.str(b.ext_no, 60), note: V.str(b.note, 1000) });
  await audit(req, 'magazyn_powierzony.dokument', { resource: 'cm_docs', resourceId: d.id, details: { numer: d.number, rodzaj: d.kind } });
  res.status(201).json(await docFull(d.id));
}));
r.post('/mp/dokumenty/:id/anuluj', idParam, manage, wrap(async (req, res) => {
  const d = await MP.cancel(req.user, req.params.id, (req.body || {}).powod);
  await audit(req, 'magazyn_powierzony.anulowanie', { resource: 'cm_docs', resourceId: d.id, details: { numer: d.number, powod: d.cancel_reason } });
  res.json({ ok: true });
}));

// ---------- raport tygodniowy (domyślnie bieżący tydzień pn–nd) ----------
function period(q) {
  const [wf, wt] = weekOf(q.tydzien && /^\d{4}-\d{2}-\d{2}$/.test(q.tydzien) ? q.tydzien : today());
  const from = q.od ? V.date(q.od, 'Od') : wf, to = q.do ? V.date(q.do, 'Do') : wt;
  if (from > to) throw bad(400, 'Data „od” jest późniejsza niż „do”.');
  return { from, to };
}
r.get('/mp/raport', view, wrap(async (req, res) => {
  const c = V.uuid(req.query.klient, 'Zleceniodawca', true), { from, to } = period(req.query);
  res.json(await MP.report({ customerId: c, projectId: uuidQ(req.query.projekt, 'Projekt'), from, to }));
}));
r.get('/mp/raport.pdf', view, wrap(async (req, res) => {
  const c = V.uuid(req.query.klient, 'Zleceniodawca', true), { from, to } = period(req.query);
  const rep = await MP.report({ customerId: c, projectId: uuidQ(req.query.projekt, 'Projekt'), from, to });
  if (!rep.customer) throw bad(404, 'Nie znaleziono zleceniodawcy.');
  await audit(req, 'magazyn_powierzony.raport_pdf', { resource: 'customers', resourceId: c, details: { od: from, do: to } });
  const safe = rep.customer.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 40);
  sendPdf(res, await pdf.mpWeekly(rep), `Raport_wydan_${safe}_${from}_${to}.pdf`);
}));

module.exports = r;
