'use strict';
// Zadania: powiadomienia i przypomnienia (jak przy montażach i serwisach).
// - przydział: przypisana osoba dostaje powiadomienie (dzwonek, push, e-mail – według ustawień konta);
// - przekazanie innej osobie: poprzednia osoba dostaje informację o odwołaniu;
// - zmiana statusu: druga strona (autor albo przypisana osoba) dostaje informację zwrotną;
// - termin: przypomnienie dzień przed i w dniu terminu, po terminie – przypisana osoba i autor (raz, bez powtórzeń).
const { pool } = require('../db');
const { notify } = require('./notify');

const STATUS = { nowe: 'Nowe', w_toku: 'W toku', zakonczone: 'Zakończone', anulowane: 'Anulowane' };
const RODZAJ = { montaz: 'Montaż', serwis: 'Serwis', odczyt: 'Odczyt', inne: 'Praca dodatkowa' };
const PRIO = { niski: 'niski', normalny: '', wysoki: 'wysoki priorytet', pilny: 'PILNE' };
const plDate = d => { const s = String(d instanceof Date ? d.toISOString() : d).slice(0, 10); return s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4); };
const link = t => '/zadania?z=' + t.id;
const isUser = t => t.assignee_type === 'user' && t.assignee_id;

async function details(t, client = pool) {
  const dep = t.department_id ? ((await client.query('SELECT name FROM departments WHERE id = $1', [t.department_id])).rows[0] || {}).name : '';
  const who = t.created_by ? ((await client.query(`SELECT coalesce(nullif(full_name, ''), login) AS n FROM users WHERE id = $1`, [t.created_by])).rows[0] || {}).n : '';
  const p = ((await client.query('SELECT value FROM system_settings WHERE key = $1', ['zadanie.praca:' + t.id])).rows[0] || {}).value;
  return [p ? RODZAJ[p.typ] + (Number(p.ilosc) !== 1 ? ': ' + String(p.ilosc).replace('.', ',') : '') : '', dep, PRIO[t.priority], t.due_date ? 'termin ' + plDate(t.due_date) : '', who ? 'zlecił(a): ' + who : ''].filter(Boolean).join(' · ');
}
const send = (ids, t, kind, title, body, dedup) => notify(ids, { kind, title, body, link: link(t), related_type: 'task', related_id: t.id, dedup });

// Nowe zadanie przypisane do osoby (nie do siebie samego i nie do agenta AI).
async function onCreate(t, actorId) {
  if (!isUser(t) || String(t.assignee_id) === String(actorId)) return 0;
  return send([t.assignee_id], t, 'zadanie.przydzial', `Nowe zadanie: ${t.title}`, await details(t));
}

// Zmiana zadania: przekazanie, status, termin.
async function onUpdate(before, after, actorId) {
  let n = 0;
  const me = String(actorId);
  if (String(before.assignee_id || '') !== String(after.assignee_id || '')) {
    if (isUser(after) && String(after.assignee_id) !== me) n += await send([after.assignee_id], after, 'zadanie.przydzial', `Nowe zadanie: ${after.title}`, await details(after));
    if (isUser(before) && String(before.assignee_id) !== me) n += await send([before.assignee_id], after, 'zadanie.odwolanie', `Zadanie przekazane innej osobie: ${after.title}`, await details(after));
  }
  if (before.status !== after.status) {
    // informacja zwrotna: autor i przypisana osoba – bez osoby, która zmieniła status
    // Zakończone zlecenie z rodzajem: administratorzy dostają pytanie o protokół (lib/protokol.js), więc bez drugiego powiadomienia.
    const typed = after.status === 'zakonczone' && (await pool.query('SELECT 1 FROM system_settings WHERE key = $1', ['zadanie.praca:' + after.id])).rows.length;
    const adm = typed ? await require('./protokol').deciders() : [];
    const to = [after.created_by, isUser(after) ? after.assignee_id : null].filter(id => id && String(id) !== me && !adm.includes(id));
    if (to.length) n += await send(to, after, 'zadanie.status', `Zadanie „${after.title}”: ${STATUS[after.status] || after.status}`, await details(after));
  } else if (String(before.due_date || '') !== String(after.due_date || '') && isUser(after) && String(after.assignee_id) !== me && after.due_date) {
    n += await send([after.assignee_id], after, 'zadanie.termin', `Zmiana terminu zadania: ${after.title}`, await details(after));
  }
  return n;
}

// Przypomnienia o terminach (uruchamiane co kilka minut; klucze deduplikacji – każde przypomnienie raz).
async function reminders() {
  const q = await pool.query(`SELECT t.*, (t.due_date - (now() AT TIME ZONE 'Europe/Warsaw')::date) AS left_days FROM tasks t
    WHERE t.status IN ('nowe', 'w_toku') AND t.due_date IS NOT NULL AND t.assignee_type = 'user'
      AND t.due_date - (now() AT TIME ZONE 'Europe/Warsaw')::date <= 1 AND t.due_date >= (now() AT TIME ZONE 'Europe/Warsaw')::date - 30`);
  let sent = 0;
  for (const t of q.rows) {
    const d = t.left_days, due = plDate(t.due_date), body = await details(t);
    if (d >= 0) sent += await send([t.assignee_id], t, 'zadanie.termin', `Termin zadania ${d ? 'jutro' : 'dziś'}: ${t.title}`, body, `task:${t.id}:termin:${d}:${due}`);
    else {
      sent += await send([t.assignee_id], t, 'zadanie.po_terminie', `Po terminie: ${t.title}`, `${body} · termin minął ${due}`, `task:${t.id}:po:${due}`);
      if (t.created_by && String(t.created_by) !== String(t.assignee_id))
        sent += await send([t.created_by], t, 'zadanie.po_terminie', `Zadanie po terminie: ${t.title}`, `${body} · termin minął ${due}`, `task:${t.id}:po:${due}`);
    }
  }
  return sent;
}

module.exports = { onCreate, onUpdate, reminders };
