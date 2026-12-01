'use strict';
// Finanse projektu (kontraktu) – jedno źródło liczb dla: Rozliczenia projektów, karty projektu, listy kontraktów, rentowności i eksportów.
// Przychód netto: wpisy finansowe „przychód” (kwota netto w PLN, bez VAT).
// Koszty: księga kosztów `cost_ledger` – koszty z finansów (faktury kosztowe) + materiały wydane z magazynu (RW − ZW) + robocizna z czasu pracy.
// Wpis należy do projektu, gdy ma przypisany projekt albo dotyczy zlecenia (montaż, serwis, odczyt), które należy do projektu.
const { pool } = require('../../db');

// Projekt wpisu (alias tabeli finance albo cost_ledger) – bezpośrednio albo przez zlecenie.
const PID = a => `coalesce(${a}.project_id,
  (SELECT i.project_id FROM installations i WHERE i.id = ${a}.installation_id),
  (SELECT s.project_id FROM service_orders s WHERE s.id = ${a}.service_order_id),
  (SELECT rs.project_id FROM readings r JOIN reading_schedules rs ON rs.id = r.schedule_id WHERE r.id = ${a}.reading_id))`;

const CATS = ['montaz', 'serwis', 'odczyty', 'materialy', 'robocizna', 'transport', 'podwykonawcy', 'inne'];
const CAT_LABEL = { montaz: 'Montaże', serwis: 'Serwisy', odczyty: 'Odczyty', materialy: 'Materiały', robocizna: 'Robocizna', transport: 'Transport', podwykonawcy: 'Podwykonawcy', inne: 'Inne' };
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
// Kategorie wpisów finansowych są tekstem dowolnym (np. „Materiały”, „faktura kosztowa”) – sprowadzone do kategorii budżetu, reszta = „inne”.
const norm = c => String(c || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const ALIAS = { material: 'materialy', 'materialy montazowe': 'materialy', podwykonawca: 'podwykonawcy', paliwo: 'transport', dojazd: 'transport', 'czas pracy': 'robocizna', montaze: 'montaz', serwisy: 'serwis', odczyt: 'odczyty' };
const cat = c => { const s = norm(c); return CATS.includes(s) ? s : ALIAS[s] || 'inne'; };
const costCat = (source, category) => source === 'magazyn' ? 'materialy' : source === 'czas' ? 'robocizna' : cat(category);

// Liczby wielu projektów naraz: przychód, koszty (z podziałem na kategorie), zysk, marża, budżet, fakturowanie i płatności.
async function projectMoney(c, ids) {
  ids = [...new Set(ids)];
  const out = Object.fromEntries(ids.map(id => [id, { przychod: 0, koszt: 0, budzet_przychod: 0, budzet_koszt: 0, rev: {}, cost: {}, plan: {},
    zafakturowano: 0, zaplacono: 0, nieoplacone: 0, po_terminie: 0, faktury: 0 }]));
  if (!ids.length) return out;
  const [rev, cost, bud] = await Promise.all([
    c.query(`SELECT pid, category, sum(amount_pln)::float s,
        coalesce(sum(amount_pln) FILTER (WHERE invoice_no <> ''), 0)::float fv, coalesce(sum(amount_pln) FILTER (WHERE paid_at IS NOT NULL), 0)::float paid,
        coalesce(sum(amount_pln) FILTER (WHERE invoice_no <> '' AND paid_at IS NULL), 0)::float unpaid,
        coalesce(sum(amount_pln) FILTER (WHERE invoice_no <> '' AND paid_at IS NULL AND due_date < (now() AT TIME ZONE 'Europe/Warsaw')::date), 0)::float late,
        count(*) FILTER (WHERE invoice_no <> '')::int n
      FROM (SELECT f.*, ${PID('f')} AS pid FROM finance f WHERE f.kind = 'przychod') x WHERE pid = ANY($1::uuid[]) GROUP BY 1, 2`, [ids]),
    c.query(`SELECT pid, source, category, sum(amount)::float s FROM (SELECT l.*, ${PID('l')} AS pid FROM cost_ledger l) x WHERE pid = ANY($1::uuid[]) GROUP BY 1, 2, 3`, [ids]),
    c.query(`SELECT project_id, kind, category, amount::float a FROM project_budget WHERE project_id = ANY($1::uuid[])`, [ids])
  ]);
  for (const x of rev.rows) {
    const o = out[x.pid], k = cat(x.category);
    o.przychod += x.s; o.rev[k] = r2((o.rev[k] || 0) + x.s);
    o.zafakturowano += x.fv; o.zaplacono += x.paid; o.nieoplacone += x.unpaid; o.po_terminie += x.late; o.faktury += x.n;
  }
  for (const x of cost.rows) { const o = out[x.pid], k = costCat(x.source, x.category); o.koszt += x.s; o.cost[k] = r2((o.cost[k] || 0) + x.s); }
  for (const x of bud.rows) { const o = out[x.project_id]; if (x.kind === 'przychod') o.budzet_przychod += x.a; else o.budzet_koszt += x.a; o.plan[x.kind + ':' + x.category] = x.a; }
  for (const o of Object.values(out)) {
    for (const k of ['przychod', 'koszt', 'budzet_przychod', 'budzet_koszt', 'zafakturowano', 'zaplacono', 'nieoplacone', 'po_terminie']) o[k] = r2(o[k]);
    o.marza = r2(o.przychod - o.koszt);
    o.marza_pct = o.przychod > 0 ? r2(o.marza / o.przychod * 100) : null;
    o.wykorzystanie_budzetu_pct = o.budzet_koszt > 0 ? r2(o.koszt / o.budzet_koszt * 100) : null;
  }
  return out;
}

// Zestawienie finansowe projektu: przychody i koszty (faktury, materiały, czas pracy) w jednej liście, z dokumentami.
async function ledger(id, c = pool) {
  const q = await c.query(`
    SELECT 'przychod' AS typ, 'faktura' AS zrodlo, f.id::text, f.entry_date AS data, f.category, f.description, f.invoice_no, f.invoice_file_id,
      f.amount_pln::float AS kwota, f.amount::float AS kwota_waluta, f.currency, f.due_date, f.paid_at, coalesce(cu.name, nullif(f.counterparty, '')) AS kontrahent,
      coalesce(i.number, so.number) AS zlecenie
    FROM (SELECT f.*, ${PID('f')} AS pid FROM finance f WHERE f.kind = 'przychod') f
      LEFT JOIN customers cu ON cu.id = f.customer_id LEFT JOIN installations i ON i.id = f.installation_id LEFT JOIN service_orders so ON so.id = f.service_order_id
    WHERE f.pid = $1
    UNION ALL
    SELECT 'koszt', l.source, l.id::text, l.cost_date, l.category, l.description, f.invoice_no, f.invoice_file_id,
      l.amount::float, f.amount::float, f.currency, f.due_date, f.paid_at, nullif(f.counterparty, ''), coalesce(i.number, so.number)
    FROM (SELECT l.*, ${PID('l')} AS pid FROM cost_ledger l) l LEFT JOIN finance f ON l.source = 'finanse' AND f.id = l.id
      LEFT JOIN installations i ON i.id = l.installation_id LEFT JOIN service_orders so ON so.id = l.service_order_id
    WHERE l.pid = $1
    ORDER BY data DESC, typ, kwota DESC LIMIT 2000`, [id]);
  const rows = q.rows.map(x => ({ ...x, kategoria: x.typ === 'koszt' ? costCat(x.zrodlo, x.category) : cat(x.category),
    zrodlo: x.typ === 'przychod' ? (x.invoice_no ? 'faktura_sprzedazy' : 'przychod') : x.zrodlo === 'finanse' ? (x.invoice_no ? 'faktura_kosztowa' : 'koszt') : x.zrodlo }));
  // Czas pracy: jedna pozycja na miesiąc (suma godzin i kosztu) zamiast wpisu za każdy dzień.
  const MON = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
  const iso = d => d instanceof Date ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : String(d).slice(0, 10);
  const time = {}, out = [];
  for (const x of rows) {
    if (x.zrodlo !== 'czas') { out.push(x); continue; }
    const m = iso(x.data).slice(0, 7), h = parseFloat(String(x.description).replace(/[^\d.]/g, '')) || 0;
    const g = time[m] || (time[m] = { ...x, id: 'czas-' + m, data: iso(x.data), kwota: 0, godziny: 0, wpisy: 0 });
    g.kwota = r2(g.kwota + x.kwota); g.godziny += h; g.wpisy++; if (iso(x.data) > g.data) g.data = iso(x.data);
  }
  for (const [m, g] of Object.entries(time)) {
    g.description = `Czas pracy – ${MON[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}: ${String(Math.round(g.godziny * 100) / 100).replace('.', ',')} h (${g.wpisy} ${g.wpisy === 1 ? 'wpis' : 'wpisów'})`;
    out.push(g);
  }
  return out.sort((a, b) => String(iso(b.data)).localeCompare(String(iso(a.data))) || (a.typ === b.typ ? b.kwota - a.kwota : a.typ === 'przychod' ? -1 : 1));
}

module.exports = { PID, CATS, CAT_LABEL, cat, costCat, projectMoney, ledger, r2 };
