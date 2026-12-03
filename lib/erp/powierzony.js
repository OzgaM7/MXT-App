'use strict';
// Magazyn materiału powierzonego (dział Ciepłomierze i podzielniki): zleceniodawca → projekt (podmagazyn) → pracownik.
// Stan liczony z dokumentów (zatwierdzonych):
//   na magazynie projektu = PRZ − WYD + ZWR − ZWZ + KOR
//   u pracownika          = WYD − ZWR − ZUZ        (per pracownik)
//   zużyto (zamontowano)  = ZUZ
// Każdy dokument i anulowanie sprawdzają stany w tej samej transakcji, z blokadą projektu (brak ujemnych stanów
// przy równoczesnych wydaniach). Reguła „pozycja tylko swojego zleceniodawcy” jest dodatkowo wymuszana w bazie.
const { pool } = require('../../db');
const docs = require('../docs');

const KINDS = {
  PRZ: { label: 'Przyjęcie od zleceniodawcy', worker: false },
  WYD: { label: 'Wydanie pracownikowi', worker: true },
  ZWR: { label: 'Zwrot od pracownika', worker: true },
  ZUZ: { label: 'Zużycie (zamontowano)', worker: true },
  ZWZ: { label: 'Zwrot do zleceniodawcy', worker: false },
  KOR: { label: 'Korekta stanu (inwentaryzacja)', worker: false }
};
const DEP = 'podzielniki-i-montaze';
const r3 = n => Math.round((Number(n) || 0) * 1000) / 1000;
const err = (status, msg) => Object.assign(new Error(msg), { status });

// Sumy ruchów na pozycję (i opcjonalnie pracownika) – warunki w SQL jako fragment WHERE na aliasie d (cm_docs).
const SUMS = `
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'PRZ'), 0)::float AS przyjeto,
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'WYD'), 0)::float AS wydano,
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'ZWR'), 0)::float AS zwroty,
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'ZUZ'), 0)::float AS zuzyto,
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'ZWZ'), 0)::float AS zwrot_zl,
  coalesce(sum(l.qty) FILTER (WHERE d.kind = 'KOR'), 0)::float AS korekty`;
const balance = x => ({ ...x, magazyn: r3(x.przyjeto - x.wydano + x.zwroty - x.zwrot_zl + x.korekty), u_pracownikow: r3(x.wydano - x.zwroty - x.zuzyto) });

// Stany projektów zleceniodawcy (albo jednego projektu): pozycje + pracownicy. asOf – stan na koniec dnia (raporty).
async function stock({ customerId, projectId, asOf } = {}, client = pool) {
  const p = [], w = [`d.status = 'zatwierdzony'`];
  if (customerId) { p.push(customerId); w.push(`d.customer_id = $${p.length}`); }
  if (projectId) { p.push(projectId); w.push(`d.project_id = $${p.length}`); }
  if (asOf) { p.push(asOf); w.push(`d.doc_date <= $${p.length}`); }
  const items = (await client.query(`SELECT d.project_id, l.item_id, i.symbol, i.name, i.unit, ${SUMS}
      FROM cm_lines l JOIN cm_docs d ON d.id = l.doc_id JOIN cm_items i ON i.id = l.item_id WHERE ${w.join(' AND ')}
      GROUP BY 1, 2, 3, 4, 5 ORDER BY lower(i.symbol)`, p)).rows.map(balance);
  const workers = (await client.query(`SELECT d.project_id, d.installer_id, ins.name AS worker, l.item_id, i.symbol, i.name, i.unit,
        (coalesce(sum(l.qty) FILTER (WHERE d.kind = 'WYD'), 0) - coalesce(sum(l.qty) FILTER (WHERE d.kind IN ('ZWR', 'ZUZ')), 0))::float AS ilosc,
        coalesce(sum(l.qty) FILTER (WHERE d.kind = 'ZUZ'), 0)::float AS zuzyto
      FROM cm_lines l JOIN cm_docs d ON d.id = l.doc_id JOIN cm_items i ON i.id = l.item_id JOIN installers ins ON ins.id = d.installer_id
      WHERE ${w.join(' AND ')} AND d.installer_id IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY ins.name, lower(i.symbol)`, p)).rows
    .map(x => ({ ...x, ilosc: r3(x.ilosc) }));
  return { items, workers };
}

// Saldo pozycji w projekcie (magazyn albo u pracownika) – w transakcji, po zablokowaniu projektu.
async function itemBalances(client, projectId, itemIds, installerId) {
  const rows = (await client.query(`SELECT l.item_id, ${SUMS},
      (coalesce(sum(l.qty) FILTER (WHERE d.kind = 'WYD' AND d.installer_id = $3), 0) - coalesce(sum(l.qty) FILTER (WHERE d.kind IN ('ZWR', 'ZUZ') AND d.installer_id = $3), 0))::float AS u_pracownika
    FROM cm_lines l JOIN cm_docs d ON d.id = l.doc_id WHERE d.status = 'zatwierdzony' AND d.project_id = $1 AND l.item_id = ANY($2::uuid[])
    GROUP BY l.item_id`, [projectId, itemIds, installerId || null])).rows;
  const out = {};
  for (const id of itemIds) { const x = rows.find(r => r.item_id === id); out[id] = x ? { ...balance(x), u_pracownika: r3(x.u_pracownika) } : { magazyn: 0, u_pracownikow: 0, u_pracownika: 0 }; }
  return out;
}

async function create(user, b) {
  const kind = String(b.kind || '').toUpperCase();
  if (!KINDS[kind]) throw err(400, 'Nieznany rodzaj dokumentu.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.doc_date || '')) ? b.doc_date : null;
  const lines = new Map();
  for (const l of Array.isArray(b.lines) ? b.lines : []) {
    const q = Number(l && l.qty);
    if (!l || !/^[0-9a-f-]{36}$/i.test(String(l.item_id))) continue;
    if (!Number.isFinite(q) || q === 0 || Math.abs(q) > 1e7) throw err(400, 'Nieprawidłowa ilość.');
    if (q < 0 && kind !== 'KOR') throw err(400, 'Ilość musi być dodatnia.');
    lines.set(l.item_id, r3((lines.get(l.item_id) || 0) + q));
  }
  for (const [k, v] of lines) if (!v) lines.delete(k);
  if (!lines.size) throw err(400, 'Dodaj co najmniej jedną pozycję z ilością.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Blokada projektu: równoczesne dokumenty tego podmagazynu idą po kolei.
    const pr = (await client.query(`SELECT id, number, title, customer_id, department_id, status FROM projects WHERE id = $1 FOR UPDATE`, [b.project_id])).rows[0];
    if (!pr || pr.department_id !== DEP) throw err(400, 'Wybierz projekt działu Ciepłomierze i podzielniki.');
    if (!pr.customer_id) throw err(400, 'Projekt nie ma zleceniodawcy – uzupełnij klienta w kontrakcie.');
    if (!(await client.query('SELECT 1 FROM cm_clients WHERE customer_id = $1', [pr.customer_id])).rows[0]) throw err(400, 'Klient projektu nie jest zleceniodawcą magazynu – dodaj go w zakładce Magazyn materiału.');
    if (b.customer_id && b.customer_id !== pr.customer_id) throw err(400, 'Projekt należy do innego zleceniodawcy.');
    if (kind === 'PRZ' && pr.status === 'anulowany') throw err(400, 'Projekt jest anulowany.');
    let installer = null;
    if (KINDS[kind].worker) {
      installer = (await client.query('SELECT id, name, is_active FROM installers WHERE id = $1', [b.installer_id])).rows[0];
      if (!installer) throw err(400, 'Wybierz pracownika.');
      if (kind === 'WYD' && !installer.is_active) throw err(400, 'Pracownik jest nieaktywny.');
    }
    const ids = [...lines.keys()];
    const items = (await client.query('SELECT id, symbol, name, unit, customer_id, is_active FROM cm_items WHERE id = ANY($1::uuid[])', [ids])).rows;
    if (items.length !== ids.length) throw err(400, 'Nie znaleziono pozycji.');
    const foreign = items.find(i => i.customer_id !== pr.customer_id);
    if (foreign) throw err(400, `Pozycja ${foreign.symbol} należy do innego zleceniodawcy – nie można jej użyć w tym projekcie.`);
    if (kind === 'PRZ') { const off = items.find(i => !i.is_active); if (off) throw err(400, `Pozycja ${off.symbol} jest wycofana.`); }
    // Kontrola stanów: wydanie i zwrot do zleceniodawcy – z magazynu projektu; zwrot i zużycie – z tego, co ma pracownik.
    const bal = await itemBalances(client, pr.id, ids, installer && installer.id);
    for (const i of items) {
      const q = lines.get(i.id), x = bal[i.id];
      if (['WYD', 'ZWZ'].includes(kind) && q > x.magazyn) throw err(409, `Za mało ${i.symbol} na magazynie projektu ${pr.number}: jest ${x.magazyn} ${i.unit}, potrzeba ${q}.`);
      if (kind === 'KOR' && q < 0 && -q > x.magazyn) throw err(409, `Korekta ${i.symbol}: na magazynie jest tylko ${x.magazyn} ${i.unit}.`);
      if (['ZWR', 'ZUZ'].includes(kind) && q > x.u_pracownika) throw err(409, `${installer.name} ma tylko ${x.u_pracownika} ${i.unit} ${i.symbol} z projektu ${pr.number}.`);
    }
    const number = await docs.nextNumber(client, 'MP-' + kind);
    const d = (await client.query(`INSERT INTO cm_docs (number, kind, doc_date, customer_id, project_id, installer_id, ext_no, note, created_by)
      VALUES ($1, $2, coalesce($3::date, (now() AT TIME ZONE 'Europe/Warsaw')::date), $4, $5, $6, $7, $8, $9) RETURNING *`,
      [number, kind, date, pr.customer_id, pr.id, installer && installer.id, String(b.ext_no || '').trim().slice(0, 80), String(b.note || '').trim().slice(0, 1000), user.id])).rows[0];
    for (const [item, q] of lines) await client.query('INSERT INTO cm_lines (doc_id, item_id, qty) VALUES ($1, $2, $3)', [d.id, item, q]);
    await client.query('COMMIT');
    return d;
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

// Anulowanie: dokument zostaje w historii (status „anulowany”); nie można anulować, gdyby stan zszedł poniżej zera
// (np. przyjęcie, z którego już wydano materiał).
async function cancel(user, id, reason) {
  reason = String(reason || '').trim().slice(0, 500);
  if (reason.length < 3) throw err(400, 'Podaj powód anulowania (min. 3 znaki).');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const d0 = (await client.query('SELECT project_id FROM cm_docs WHERE id = $1', [id])).rows[0];
    if (!d0) throw err(404, 'Nie znaleziono dokumentu.');
    await client.query('SELECT 1 FROM projects WHERE id = $1 FOR UPDATE', [d0.project_id]);
    const d = (await client.query('SELECT * FROM cm_docs WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (d.status === 'anulowany') throw err(409, 'Dokument jest już anulowany.');
    await client.query(`UPDATE cm_docs SET status = 'anulowany', cancel_reason = $2, cancelled_at = now(), cancelled_by = $3 WHERE id = $1`, [id, reason, user.id]);
    const ids = (await client.query('SELECT item_id FROM cm_lines WHERE doc_id = $1', [id])).rows.map(x => x.item_id);
    const { items, workers } = await stock({ projectId: d.project_id }, client);
    const bad = items.find(x => ids.includes(x.item_id) && (x.magazyn < -1e-9 || x.u_pracownikow < -1e-9)) || workers.find(x => ids.includes(x.item_id) && x.ilosc < -1e-9);
    if (bad) throw err(409, `Nie można anulować – stan ${bad.symbol} zszedłby poniżej zera (materiał został już wydany, zwrócony albo zużyty). Najpierw anuluj późniejsze dokumenty.`);
    await client.query('COMMIT');
    return { ...d, status: 'anulowany' };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

// Raport za okres (tydzień): ruchy pogrupowane wg rodzaju, wydania wg pracownika, stan na koniec okresu.
async function report({ customerId, projectId, from, to }) {
  const p = [customerId, from, to], w = ['d.customer_id = $1', 'd.doc_date BETWEEN $2 AND $3', `d.status = 'zatwierdzony'`];
  if (projectId) { p.push(projectId); w.push(`d.project_id = $${p.length}`); }
  const moves = (await pool.query(`SELECT d.id AS doc_id, d.number, d.kind, d.doc_date, d.ext_no, d.project_id, pr.number AS project_number, pr.title AS project_title,
      ins.name AS worker, i.symbol, i.name, i.unit, l.qty::float AS qty
    FROM cm_docs d JOIN cm_lines l ON l.doc_id = d.id JOIN cm_items i ON i.id = l.item_id JOIN projects pr ON pr.id = d.project_id
    LEFT JOIN installers ins ON ins.id = d.installer_id WHERE ${w.join(' AND ')} ORDER BY pr.number, d.doc_date, d.number, lower(i.symbol)`, p)).rows;
  const st = await stock({ customerId, projectId, asOf: to });
  const customer = (await pool.query('SELECT id, name FROM customers WHERE id = $1', [customerId])).rows[0];
  const projects = (await pool.query(`SELECT id, number, title FROM projects WHERE customer_id = $1 AND department_id = $2 ${projectId ? 'AND id = $3' : ''} ORDER BY number`,
    projectId ? [customerId, DEP, projectId] : [customerId, DEP])).rows;
  return { customer, projects, from, to, moves, stock: st };
}

module.exports = { KINDS, stock, create, cancel, report, DEP };
