'use strict';
// API magazynu materiału powierzonego (/api/d1/mp/...): zleceniodawcy, katalog pozycji, stany podmagazynów projektów,
// dokumenty (przyjęcie, wydanie pracownikowi, zwrot, zużycie, zwrot do zleceniodawcy, korekta), protokoły PDF, raport tygodniowy.
// Podgląd: stock.view; dokumenty i katalog: stock.manage (administrator, kierownik, magazynier).
const express = require('express');
const { pool } = require('../../db');
const { audit } = require('../../lib/audit');
const { tx } = require('../../lib/erp/stock');
const kosz = require('../../lib/bezp/kosz');
const { requirePerm } = require('../../lib/rbac');
const crypto = require('crypto');
const MP = require('../../lib/erp/powierzony');
const mpread = require('../../lib/erp/mpread');
const docread = require('../../lib/docread');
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

// Usunięcie pozycji – tylko bez ruchów (pozycję z ruchami można wycofać).
r.delete('/mp/pozycje/:id', idParam, manage, wrap(async (req, res) => {
  const it = (await pool.query('SELECT id, symbol FROM cm_items WHERE id = $1', [req.params.id])).rows[0];
  if (!it) throw bad(404, 'Nie znaleziono pozycji.');
  if ((await pool.query('SELECT 1 FROM cm_lines WHERE item_id = $1 LIMIT 1', [it.id])).rows[0]) throw bad(409, `Pozycja ${it.symbol} ma ruchy na magazynie – nie można jej usunąć. Możesz ją wycofać (Edytuj → Aktywna).`);
  await tx(async c => { await kosz.keep(c, 'cm_items', it.id, it.symbol, req); await c.query('DELETE FROM cm_items WHERE id = $1', [it.id]); });
  await audit(req, 'magazyn_powierzony.pozycja_usunieta', { resource: 'cm_items', resourceId: it.id, details: { oznaczenie: it.symbol } });
  res.json({ ok: true });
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
  d.plik = (await pool.query('SELECT id, file_name, file_mime FROM cm_imports WHERE doc_id = $1 ORDER BY created_at DESC LIMIT 1', [id])).rows[0] || null;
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
  if (b.import_id) V.uuid(b.import_id, 'Plik dokumentu');
  const d = await MP.create(req.user, { ...b, ext_no: V.str(b.ext_no, 60), note: V.str(b.note, 1000) });
  await audit(req, 'magazyn_powierzony.dokument', { resource: 'cm_docs', resourceId: d.id, details: { numer: d.number, rodzaj: d.kind, z_pliku: !!b.import_id,
    nowe_pozycje: Array.isArray(b.new_items) ? b.new_items.length : 0 } });
  res.status(201).json(await docFull(d.id));
}));
// Edycja dokumentu (pomyłka w ilości, dacie, pracowniku, projekcie tego samego zleceniodawcy).
r.patch('/mp/dokumenty/:id', idParam, manage, wrap(async (req, res) => {
  const b = req.body || {};
  if (b.project_id !== undefined) V.uuid(b.project_id, 'Projekt', true);
  if (b.installer_id) V.uuid(b.installer_id, 'Pracownik');
  if (b.doc_date !== undefined) V.date(b.doc_date, 'Data', true);
  const before = await docFull(req.params.id);
  await MP.update(req.user, req.params.id, { ...b, ext_no: b.ext_no === undefined ? undefined : V.str(b.ext_no, 60), note: b.note === undefined ? undefined : V.str(b.note, 1000) });
  const after = await docFull(req.params.id);
  const sum = d => d.lines.map(l => `${l.symbol}: ${l.qty}`).join(', ');
  await audit(req, 'magazyn_powierzony.edycja', { resource: 'cm_docs', resourceId: after.id, details: { numer: after.number,
    przed: { data: before.doc_date, projekt: before.project_number, pracownik: before.installer_name, pozycje: sum(before) },
    po: { data: after.doc_date, projekt: after.project_number, pracownik: after.installer_name, pozycje: sum(after) } } });
  res.json(after);
}));
// Usunięcie dokumentu (trwałe; treść zostaje w dzienniku audytu).
r.delete('/mp/dokumenty/:id', idParam, manage, wrap(async (req, res) => {
  const full = await docFull(req.params.id);
  await MP.remove(req.user, req.params.id);
  await audit(req, 'magazyn_powierzony.usuniecie', { resource: 'cm_docs', resourceId: full.id, details: { numer: full.number, rodzaj: full.kind, data: full.doc_date,
    projekt: full.project_number, pracownik: full.installer_name, dok_zleceniodawcy: full.ext_no, pozycje: full.lines.map(l => `${l.symbol}: ${l.qty} ${l.unit}`).join(', ') } });
  res.json({ ok: true });
}));

// ---------- wczytanie dokumentu z towarem (WZ, protokół przekazania) – NIE harmonogram montaży ----------
r.get('/mp/dostepnosc', manage, wrap(async (req, res) => res.json(await docread.availability())));
const CSV_MAX = 10 * 1024 * 1024;
r.post('/mp/odczyt', manage, wrap(async (req, res) => {
  const b = req.body || {};
  const c = V.uuid(b.klient, 'Zleceniodawca', true);
  if (!(await pool.query('SELECT 1 FROM cm_clients WHERE customer_id = $1', [c])).rows[0]) throw bad(400, 'Klient nie jest zleceniodawcą magazynu.');
  const s = String(b.plik || '').replace(/^data:[^;]+;base64,/, '');
  if (!s) throw bad(400, 'Wybierz plik.');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(s)) throw bad(400, 'Nieprawidłowy plik.');
  const buf = Buffer.from(s, 'base64');
  if (!buf.length) throw bad(400, 'Plik jest pusty.');
  if (buf.length > Math.max(docread.MAX_BYTES, CSV_MAX)) throw bad(413, 'Plik jest za duży (maks. 10 MB).');
  const name = V.str(b.nazwa, 200) || 'dokument';
  const img = docread.sniff(buf);
  const sheet = !img && (mpread.isXlsx(buf) || /\.(csv|txt|xlsx)$/i.test(name) || !buf.subarray(0, 4096).includes(0));
  if (!img && !sheet) throw bad(400, 'Obsługiwane pliki: PDF, JPG, PNG (dokument, skan, zdjęcie) oraz Excel (.xlsx) i CSV.');
  let extracted = null, mode = 'reczny', model = null, usage = null, cost = null, note = '';
  let fileData = buf, fileMime = img || (mpread.isXlsx(buf) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  if (sheet) { extracted = await mpread.readSheet(buf); mode = 'arkusz'; }
  else {
    if (img !== 'application/pdf') { fileData = await docread.imageToPdf(buf); fileMime = 'application/pdf'; }
    const av = await docread.availability();
    if (!av.ai) note = 'Automatyczny odczyt jest wyłączony – wpisz pozycje ręcznie (plik zostanie dołączony do przyjęcia).';
    else {
      try { const x = await mpread.read(buf, img); extracted = x.data; mode = 'ai'; model = x.model; usage = x.usage; cost = x.cost; }
      catch (e) {
        note = 'Nie udało się odczytać dokumentu automatycznie: ' + docread.friendlyError(e).replace(/\.+$/, '') + '. Wpisz pozycje ręcznie.';
        if (e.usage) { usage = e.usage; cost = e.cost; }
        console.error('odczyt dokumentu magazynu:', e.message);
      }
    }
  }
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const imp = (await pool.query(`INSERT INTO cm_imports (customer_id, file_name, file_mime, file_data, file_size, sha256, mode, extracted, ai_model, ai_usage, ai_cost_usd, ai_note, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [c, name, fileMime, fileData, buf.length, sha, mode, extracted ? JSON.stringify(extracted) : null, model, usage ? JSON.stringify(usage) : null, cost, note, req.user.id])).rows[0];
  const same = (await pool.query(`SELECT d.number FROM cm_imports i JOIN cm_docs d ON d.id = i.doc_id WHERE i.customer_id = $1 AND i.sha256 = $2 AND i.id <> $3 LIMIT 1`, [c, sha, imp.id])).rows[0];
  await audit(req, 'magazyn_powierzony.odczyt', { resource: 'cm_imports', resourceId: imp.id, details: { plik: name, tryb: mode, model, tokeny: usage,
    koszt_usd: cost == null ? null : Math.round(cost * 10000) / 10000 } });
  const propozycja = extracted ? await mpread.propose(c, extracted) : null;
  res.status(201).json({ id: imp.id, plik: name, tryb: mode, uwaga: note, propozycja, duplikat: same ? `Ten plik był już przyjęty (${same.number}).` : '' });
}));
r.get('/mp/odczyt/:id/plik', idParam, view, wrap(async (req, res) => {
  const f = (await pool.query('SELECT file_name, file_mime, file_data FROM cm_imports WHERE id = $1', [req.params.id])).rows[0];
  if (!f) throw bad(404, 'Nie znaleziono pliku.');
  if (f.file_mime === 'application/pdf') return sendPdf(res, f.file_data, f.file_name.replace(/\.[a-z0-9]+$/i, '') + '.pdf');
  res.set({ 'Content-Type': f.file_mime, 'Content-Length': f.file_data.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename="${f.file_name.replace(/[^\w.-]+/g, '_')}"` });
  res.end(f.file_data);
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
