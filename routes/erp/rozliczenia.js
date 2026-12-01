'use strict';
// Rozliczenie projektów (dział Ciepłomierze i podzielniki): lista projektów z przychodem netto, kosztami i zyskiem
// oraz panel rozliczeniowy projektu (koszty wg kategorii, fakturowanie i płatności, zestawienie finansowe, dokumenty, eksport XLSX).
// Liczby z lib/erp/projekt.js – te same co w karcie projektu, kontraktach, rentowności i eksportach. Tylko role z dostępem do finansów.
const express = require('express');
const { pool } = require('../../db');
const { audit } = require('../../lib/audit');
const { requirePerm } = require('../../lib/rbac');
const xlsx = require('../../lib/xlsx');
const P = require('../../lib/erp/projekt');
const { wrap, idParam, bad } = require('../_util');

const r = express.Router();
const fin = requirePerm('finance.view');
const DEP = 'podzielniki-i-montaze';
const ST = { oferta: 'Oferta', w_realizacji: 'W realizacji', zakonczony: 'Zakończony', rozliczony: 'Rozliczony', anulowany: 'Anulowany' };
const SRC = { faktura_sprzedazy: 'Faktura sprzedaży', przychod: 'Przychód', faktura_kosztowa: 'Faktura kosztowa', koszt: 'Koszt', magazyn: 'Materiał z magazynu', czas: 'Czas pracy' };

const withMoney = (x, m) => ({ ...x, money: { ...m, do_zafakturowania: Math.max(0, P.r2(x.value_net - m.zafakturowano)),
  realizacja_pct: x.value_net > 0 ? P.r2(m.zafakturowano / x.value_net * 100) : null } });

r.get('/rozliczenie-projektow', fin, wrap(async (req, res) => {
  const rows = (await pool.query(`SELECT p.id, p.number, p.title, p.status, p.start_date, p.end_date, p.value_net::float AS value_net, p.created_at, p.updated_at,
      c.name AS customer_name, coalesce(nullif(u.full_name, ''), u.login) AS manager_name,
      (SELECT count(*)::int FROM work_orders wo WHERE wo.project_id = p.id) AS orders
    FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.manager_id
    WHERE p.department_id = $1 ORDER BY p.status = 'w_realizacji' DESC, p.created_at DESC LIMIT 500`, [DEP])).rows;
  const m = await P.projectMoney(pool, rows.map(x => x.id));
  res.json(rows.map(x => withMoney(x, m[x.id])));
}));

async function detail(id) {
  const p = (await pool.query(`SELECT p.*, p.value_net::float AS value_net, c.name AS customer_name, c.tax_id AS customer_tax_id, coalesce(nullif(u.full_name, ''), u.login) AS manager_name
    FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN users u ON u.id = p.manager_id WHERE p.id = $1 AND p.department_id = $2`, [id, DEP])).rows[0];
  if (!p) throw bad(404, 'Nie znaleziono projektu.');
  const [m, lines, docs, orders] = await Promise.all([
    P.projectMoney(pool, [id]), P.ledger(id),
    pool.query(`SELECT id, kind, title, current_version, created_at FROM documents WHERE related_type = 'project' AND related_id = $1 ORDER BY created_at DESC`, [id]),
    pool.query(`SELECT type, count(*)::int n, count(*) FILTER (WHERE status IN ('wykonane', 'rozliczone', 'zamkniete'))::int done FROM work_orders WHERE project_id = $1 GROUP BY 1`, [id])
  ]);
  return { ...withMoney(p, m[id]), ledger: lines, documents: docs.rows, orders: orders.rows, categories: P.CAT_LABEL, sources: SRC };
}

r.get('/rozliczenie-projektow/:id', idParam, fin, wrap(async (req, res) => res.json(await detail(req.params.id))));

r.get('/rozliczenie-projektow/:id/xlsx', idParam, fin, wrap(async (req, res) => {
  const d = await detail(req.params.id), m = d.money;
  const kv = [['Projekt', null, `${d.number} – ${d.title}`], ['Klient', null, d.customer_name || '–'], ['Status', null, ST[d.status] || d.status],
    ['Wartość umowy netto', d.value_net], ['Przychód netto', m.przychod], ['Koszty', m.koszt], ['Zysk', m.marza], ['Marża %', m.marza_pct],
    ['Zafakturowano', m.zafakturowano], ['Zapłacono', m.zaplacono], ['Nieopłacone', m.nieoplacone], ['Do zafakturowania', m.do_zafakturowania],
    ...Object.entries(m.cost).map(([k, v]) => ['Koszty – ' + (P.CAT_LABEL[k] || k), v])];
  const buf = await xlsx.build([
    { name: 'Podsumowanie', columns: [{ header: 'Pozycja', key: 'k', width: 28 }, { header: 'Kwota (zł) / %', key: 'v', type: 'num', width: 18 }, { header: 'Opis', key: 't', width: 50 }],
      rows: kv.map(([k, v, t]) => ({ k, v, t: t || '' })) },
    { name: 'Zestawienie', columns: [{ header: 'Data', key: 'data', type: 'date' }, { header: 'Rodzaj', key: 'rodzaj', width: 10 }, { header: 'Źródło', key: 'zrodlo', width: 20 },
      { header: 'Kategoria', key: 'kat', width: 14 }, { header: 'Opis', key: 'description', width: 40 }, { header: 'Dokument', key: 'invoice_no', width: 18 },
      { header: 'Kontrahent', key: 'kontrahent', width: 26 }, { header: 'Zlecenie', key: 'zlecenie', width: 14 }, { header: 'Kwota netto PLN', key: 'kwota', type: 'pln', width: 16 },
      { header: 'Zapłacono', key: 'paid_at', type: 'date' }],
    rows: d.ledger.map(x => ({ ...x, rodzaj: x.typ === 'przychod' ? 'Przychód' : 'Koszt', zrodlo: SRC[x.zrodlo] || x.zrodlo, kat: P.CAT_LABEL[x.kategoria] || x.kategoria,
      kwota: x.typ === 'koszt' ? -x.kwota : x.kwota })) }
  ], { title: `MXT – Rozliczenie projektu ${d.number}` });
  await audit(req, 'eksport.xlsx', { resource: 'rozliczenie-projektow', resourceId: d.id, details: { projekt: d.number, wiersze: d.ledger.length } });
  xlsx.send(res, buf, 'Rozliczenie_' + d.number);
}));

module.exports = r;
