'use strict';
// Import faktur (PDF, skan, zdjęcie): odczyt przez Claude → propozycja do sprawdzenia → zapis jako wpis finansowy (POST /finanse z import_id).
// Uprawnienie jak dla finansów (finance.view). Plik faktury zostaje przy wpisie (podgląd PDF).
const express = require('express'), crypto = require('crypto');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const docread = require('../lib/docread');
const fvread = require('../lib/fvread');
const { wrap, idParam, V, bad, sendPdf } = require('./_util');

const r = express.Router();
const fin = requirePerm('finance.view');
const DEPTS = ['podzielniki-i-montaze', 'sprzedaz-czesci-i-eksport'];

r.get('/dostepnosc', fin, wrap(async (req, res) => res.json(await docread.availability())));

// Kafelki zakładki „Faktury” działu: sprzedaż i koszty w bieżącym miesiącu, nieopłacone i po terminie.
r.get('/podsumowanie', fin, wrap(async (req, res) => {
  const dep = V.oneOf(req.query.dzial, DEPTS, 'Dział');
  const q = await pool.query(`SELECT
      coalesce(sum(amount_pln) FILTER (WHERE kind = 'przychod' AND date_trunc('month', entry_date) = date_trunc('month', (now() AT TIME ZONE 'Europe/Warsaw')::date)), 0)::float AS sprzedaz_mies,
      coalesce(sum(amount_pln) FILTER (WHERE kind = 'koszt' AND date_trunc('month', entry_date) = date_trunc('month', (now() AT TIME ZONE 'Europe/Warsaw')::date)), 0)::float AS koszty_mies,
      coalesce(sum(amount_pln) FILTER (WHERE kind = 'przychod' AND invoice_no <> '' AND paid_at IS NULL), 0)::float AS nieoplacone,
      count(*) FILTER (WHERE kind = 'przychod' AND invoice_no <> '' AND paid_at IS NULL)::int AS nieoplacone_n,
      count(*) FILTER (WHERE kind = 'przychod' AND paid_at IS NULL AND due_date < (now() AT TIME ZONE 'Europe/Warsaw')::date)::int AS po_terminie_n
    FROM finance WHERE department_id = $1`, [dep]);
  res.json(q.rows[0]);
}));

// Odczyt jednej faktury. Bez AI (brak klucza, wyłącznik) – pusta propozycja do ręcznego uzupełnienia, plik i tak zostaje.
r.post('/odczyt', fin, wrap(async (req, res) => {
  const b = req.body || {};
  const s = String(b.plik || '').replace(/^data:[^;]+;base64,/, '');
  if (!s) throw bad(400, 'Wybierz plik.');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(s)) throw bad(400, 'Nieprawidłowy plik.');
  const buf = Buffer.from(s, 'base64');
  if (!buf.length) throw bad(400, 'Plik jest pusty.');
  if (buf.length > docread.MAX_BYTES) throw bad(413, 'Plik jest za duży (maks. 10 MB).');
  const name = V.str(b.nazwa, 200) || 'faktura';
  const mime = docread.sniff(buf);
  if (!mime) throw bad(400, 'Obsługiwane pliki: PDF, JPG, PNG (faktura, skan albo zdjęcie).');
  const pdfBuf = mime === 'application/pdf' ? buf : await docread.imageToPdf(buf);
  const av = await docread.availability();
  let extracted = null, model = null, usage = null, cost = null, note = av.ai ? '' : 'Automatyczny odczyt jest wyłączony – uzupełnij dane faktury ręcznie (plik zostanie dołączony).';
  if (av.ai) {
    try { const x = await fvread.read(buf, mime); extracted = x.data; model = x.model; usage = x.usage; cost = x.cost; }
    catch (e) {
      note = 'Nie udało się odczytać faktury automatycznie: ' + docread.friendlyError(e).replace(/\.+$/, '') + '. Uzupełnij dane ręcznie.';
      if (e.usage) { usage = e.usage; cost = e.cost; }
      console.error('odczyt faktury:', e.message);
    }
  }
  const imp = (await pool.query(`INSERT INTO doc_imports (purpose, file_name, mime, file_pdf, file_size, sha256, mode, extracted, ai_model, ai_usage, ai_cost_usd, ai_note, created_by)
    VALUES ('faktura',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, sha256`,
    [name, mime, pdfBuf, buf.length, crypto.createHash('sha256').update(buf).digest('hex'), extracted ? 'ai' : 'reczny', extracted ? JSON.stringify(extracted) : null,
      model, usage ? JSON.stringify(usage) : null, cost, note, req.user.id])).rows[0];
  // Ten sam plik wczytany i zapisany wcześniej – ostrzeżenie (niezależnie od numeru faktury).
  const same = (await pool.query(`SELECT f.invoice_no FROM doc_imports d JOIN finance f ON f.invoice_file_id = d.id WHERE d.sha256 = $1 AND d.id <> $2 LIMIT 1`, [imp.sha256, imp.id])).rows[0];
  await audit(req, 'faktura.odczyt', { resource: 'doc_imports', resourceId: imp.id, details: { plik: name, tryb: extracted ? 'ai' : 'reczny', model, tokeny: usage,
    koszt_usd: cost == null ? null : Math.round(cost * 10000) / 10000 } });
  const propozycja = extracted ? await fvread.propose(extracted) : null;
  if (same) {
    const msg = `Ten plik był już zapisany${same.invoice_no ? ' (faktura ' + same.invoice_no + ')' : ''}.`;
    if (propozycja) propozycja.duplikat = [propozycja.duplikat, msg].filter(Boolean).join(' '); else note = [note, msg].filter(Boolean).join(' ');
  }
  res.status(201).json({ id: imp.id, plik: name, tryb: extracted ? 'ai' : 'reczny', uwaga: note, propozycja });
}));

r.get('/:id/plik', idParam, fin, wrap(async (req, res) => {
  const d = (await pool.query(`SELECT file_name, file_pdf FROM doc_imports WHERE id = $1 AND purpose = 'faktura'`, [req.params.id])).rows[0];
  if (!d) throw bad(404, 'Nie znaleziono pliku faktury.');
  sendPdf(res, d.file_pdf, d.file_name.replace(/\.[a-z0-9]+$/i, '') + '.pdf');
}));

module.exports = r;
