'use strict';
// Rozkład wielu montaży na pracowników i dni robocze. Jedna funkcja dla „Zaplanuj zbiorczo” (routes/dzial1.js) i podglądu
// planu Asystenta AI, więc podgląd zawsze zgadza się z zapisem.
const dni = require('./dni');
const byAddress = new Intl.Collator('pl', { numeric: true, sensitivity: 'base' });

// rows: { planned_date, planned_end, sort_address, had: [id pracowników] }. mode: bez_zmian | zastap | dodaj; split: razem | rowno.
// Kolejka od dnia startu, `perDay` montaży dziennie; montaż wielodniowy zachowuje liczbę dni roboczych.
function rozloz(rows, { start, perDay = 1, sat = false, order = 'adres', split = 'razem', wids = [], mode = 'bez_zmian' }) {
  const xs = [...rows].sort(order === 'adres' ? (x, y) => byAddress.compare(x.sort_address, y.sort_address) || x.planned_date.localeCompare(y.planned_date)
    : (x, y) => x.planned_date.localeCompare(y.planned_date) || byAddress.compare(x.sort_address, y.sort_address));
  // Kolejki: jedna wspólna albo po jednej na pracownika (sąsiednie adresy razem).
  const byWorker = split === 'rowno' && wids.length > 1;
  const queues = byWorker ? wids.map((w, i) => ({ workers: [w], xs: xs.slice(Math.round(i * xs.length / wids.length), Math.round((i + 1) * xs.length / wids.length)) })) : [{ workers: wids, xs }];
  const plan = [];
  for (const q of queues) {
    let day = start ? dni.nextWorkday(start, sat) : null, used = 0;
    for (const x of q.xs) {
      const end0 = x.planned_end && x.planned_end > x.planned_date ? x.planned_end : x.planned_date;
      const p = { x, date: x.planned_date, end: x.planned_end, workers: mode === 'bez_zmian' ? x.had : mode === 'dodaj' ? [...new Set([...x.had, ...q.workers])] : q.workers };
      if (start) {
        const len = end0 === x.planned_date ? 1 : Math.max(1, dni.workdaysBetween(x.planned_date, end0, sat));
        const next = d => dni.nextWorkday(dni.addDays(d, 1), sat);
        if (used && (len > 1 || used >= perDay)) { day = next(day); used = 0; }
        p.date = day; p.end = len > 1 ? dni.addWorkdays(day, len, sat) : null;
        if (len > 1) { day = next(p.end); used = 0; } else used++;
      }
      plan.push(p);
    }
  }
  return plan;
}
module.exports = { rozloz, byAddress };
