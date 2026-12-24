'use strict';
// API modułów MXT Business OS (etap 1). req.user jest ustawiony przez server.js; uprawnienia – requirePerm().
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, can, PERMISSIONS, ROLES, ROLE_KEYS, ROLE_HELP } = require('../lib/rbac');
const ops = require('../lib/operations');
const catalog = require('../lib/ai/catalog');
const { listLimit, withTotal, fresh } = require('./_util');

const r = express.Router();
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(e => {
  if (e instanceof ops.PolicyError) return res.status(e.status).json({ error: e.message });
  if (e && e.code === '22P02') return res.status(400).json({ error: 'Nieprawidłowy identyfikator.' });
  if (e && e.code === '23514') return res.status(400).json({ error: 'Nieprawidłowe dane.' });
  if (e && e.code === '23503') return res.status(400).json({ error: 'Nieprawidłowe powiązanie (np. dział).' });
  next(e);
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idParam = (req, res, next) => UUID.test(req.params.id) ? next() : res.status(404).json({ error: 'Nie znaleziono.' });

// ---------- słowniki ----------
r.get('/meta', requirePerm('departments.view'), wrap(async (req, res) => {
  const [d, u, ag] = await Promise.all([
    pool.query('SELECT id, name FROM departments ORDER BY sort_order'),
    pool.query('SELECT id, login, full_name, role, extra_roles, is_active FROM users ORDER BY is_active DESC, login'),
    pool.query(`SELECT a.id, s.display_name, a.title, a.department_id, s.is_active FROM agents a JOIN agent_settings s ON s.agent_id = a.id ORDER BY a.sort_order`).catch(() => ({ rows: [] }))
  ]);
  res.json({
    // Role i loginy innych osób widzi tylko zarządzający kontami – pozostałym wystarczy lista nazwisk do wyboru.
    departments: d.rows, users: can(req.user, 'users.manage') ? u.rows : u.rows.map(({ id, login, full_name, is_active }) => ({ id, login: full_name || login, full_name, is_active })), roles: ROLES, roleKeys: ROLE_KEYS, roleHelp: ROLE_HELP, agents: ag.rows.map(a => ({ ...a, hidden: require('../lib/ukryte').deptHidden(a.department_id) })),
    permissions: Object.fromEntries(Object.entries(PERMISSIONS).map(([k, v]) => [k, { label: v.label, roles: v.roles }])),
    levels: ops.LEVELS,
    operations: Object.fromEntries(Object.entries(ops.OPERATIONS).map(([k, v]) => [k, { ...v, requestable: ops.REQUESTABLE_BY_USER.includes(k) }]))
  });
}));

// ---------- zadania ----------
const plany = require('../lib/asystent/plany');   // rejestruje też obsługę decyzji o planach
const TASK_STATUS = ['nowe', 'w_toku', 'zakonczone', 'anulowane'], PRIORITY = ['niski', 'normalny', 'wysoki', 'pilny'];
function taskInput(b, partial) {
  const o = {};
  if (!partial || b.title !== undefined) { o.title = String(b.title || '').trim().slice(0, 200); if (!o.title) throw new ops.PolicyError(400, 'Podaj tytuł zadania.'); }
  if (b.description !== undefined) o.description = String(b.description || '').slice(0, 5000);
  if (b.department_id !== undefined) o.department_id = b.department_id || null;
  if (b.status !== undefined) { if (!TASK_STATUS.includes(b.status)) throw new ops.PolicyError(400, 'Nieznany status.'); o.status = b.status; }
  if (b.priority !== undefined) { if (!PRIORITY.includes(b.priority)) throw new ops.PolicyError(400, 'Nieznany priorytet.'); o.priority = b.priority; }
  if (b.due_date !== undefined) { if (b.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(b.due_date)) throw new ops.PolicyError(400, 'Nieprawidłowy termin.'); o.due_date = b.due_date || null; }
  if (b.assignee_id !== undefined) {
    const v = b.assignee_id ? String(b.assignee_id) : null;
    if (v && !UUID.test(v) && !catalog.byId(v)) throw new ops.PolicyError(400, 'Nieznana osoba lub agent.');
    o.assignee_type = v ? (UUID.test(v) ? 'user' : 'agent') : null; o.assignee_id = v;
  }
  return o;
}
// Rodzaj zlecenia (Montaż, Serwis, Odczyt, Praca dodatkowa), ilość i stawka zadania: system_settings `zadanie.praca:<id>` (bez zmian w bazie).
// Stawkę ustala i widzi administrator; widzi ją też osoba, do której zadanie jest przypisane.
const Z = require('../lib/zarobki'), { tx } = require('../lib/erp/stock'), { plToday } = require('../lib/dzis');
const P = require('../lib/protokol'), RODZAJE = Object.keys(P.TYP);
const pays = u => can(u, 'employees.manage'), allTasks = u => can(u, 'tasks.use');
const taskOut = ({ przychod, klient_nazwa, ...t }, u) => { const p = t.praca; return { ...t, praca: p ? { typ: p.typ, ilosc: Number(p.ilosc), dzien: p.dzien || null, klient_id: p.klient_id || null, klient: klient_nazwa || '', miejsce: p.miejsce || '', wykonano: p.wykonano || '', ...(pays(u) ? { przychod: przychod == null ? null : Number(przychod) } : {}), ...(pays(u) || t.assignee_id === String(u.id) ? { stawka: p.stawka ?? null } : {}) } : null }; };
const amount = (v, name, max, min = 0) => { const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || n < min || n > max) throw new ops.PolicyError(400, name + ': nieprawidłowa wartość.'); return Z.r2(n); };
/** Zapis rodzaju, ilości, stawki i wykonania. b: praca_typ, praca_ilosc, praca_stawka, praca_klient, praca_miejsce, praca_przychod, wykonano, wykonano_dnia, kto. Zwraca opis zmian do rejestru (bez kwot). */
async function saveWork(c, t, b, user, before) {
  const key = Z.TASK + t.id, old = ((await c.query('SELECT value FROM system_settings WHERE key = $1 FOR UPDATE', [key])).rows[0] || {}).value || null;
  const typ = b.praca_typ === undefined ? old && old.typ : b.praca_typ || null;
  if (typ && !RODZAJE.includes(typ)) throw new ops.PolicyError(400, 'Nieznany rodzaj zlecenia.');
  if (!typ) { if (old) { await c.query('DELETE FROM system_settings WHERE key = $1', [key]); await Z.clearWho(c, t.id); await P.drop(c, 'zadanie', t.id); } return old ? { rodzaj: 'bez wynagrodzenia' } : {}; }
  const v = { ...(old || { ilosc: 1, stawka: null }), typ }, set = x => x !== undefined && x !== null && x !== '';
  if (set(b.praca_ilosc)) v.ilosc = amount(b.praca_ilosc, 'Ilość', 100000, 0.01);
  if (b.praca_stawka !== undefined) {
    if (pays(user)) v.stawka = set(b.praca_stawka) ? amount(b.praca_stawka, 'Stawka', 100000) : null;
    else if (set(b.praca_stawka)) throw new ops.PolicyError(403, 'Stawkę ustala administrator.');
  }
  // Dane do protokołu: zlecający, miejsce, co zostało zrobione; przychód ze zlecenia tylko administrator.
  if (b.praca_klient !== undefined) {
    if (set(b.praca_klient) && !(UUID.test(b.praca_klient) && (await c.query('SELECT 1 FROM customers WHERE id = $1', [b.praca_klient])).rows[0])) throw new ops.PolicyError(400, 'Zlecający: wybierz klienta z listy.');
    v.klient_id = set(b.praca_klient) ? b.praca_klient : null;
  }
  if (b.praca_miejsce !== undefined) v.miejsce = String(b.praca_miejsce || '').trim().slice(0, 300);
  if (b.wykonano !== undefined) v.wykonano = String(b.wykonano || '').trim().slice(0, 4000);
  if (b.praca_przychod !== undefined) {
    if (pays(user)) await P.setIncome(c, 'zadanie', t.id, set(b.praca_przychod) ? amount(b.praca_przychod, 'Przychód', 100000000) : null);
    else if (set(b.praca_przychod)) throw new ops.PolicyError(403, 'Przychód ze zlecenia wpisuje administrator.');
  }
  if (t.status === 'zakonczone') {
    if (set(b.wykonano_dnia)) {
      const d = String(b.wykonano_dnia);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new ops.PolicyError(400, 'Dzień wykonania: nieprawidłowa data.');
      if (d > plToday()) throw new ops.PolicyError(400, 'Dzień wykonania nie może być w przyszłości.');
      if (!allTasks(user) && (new Date(plToday()) - new Date(d)) / 864e5 > 62) throw new ops.PolicyError(400, 'Dzień wykonania może być najwyżej 62 dni wstecz.');
      v.dzien = d;
    } else if (!v.dzien) v.dzien = plToday();
  } else delete v.dzien;
  // Ponownie otwarte albo przekazane komuś innemu: zapis „kto wykonał” przestaje obowiązywać.
  if (before && (t.status !== 'zakonczone' || String(before.assignee_id || '') !== String(t.assignee_id || ''))) await Z.clearWho(c, t.id);
  const who = t.status === 'zakonczone' ? await Z.setWho(c, t.id, b.kto) : null;
  await c.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(v)]);
  return { rodzaj: v.typ, ilosc: v.ilosc, ...(who ? { kto: who.map(p => p.name).join(', ') } : {}) };
}
const TASK_SELECT = `SELECT t.*, pr.value AS praca, kl.name AS klient_nazwa, inc.value->>'kwota' AS przychod, CASE WHEN pr.key IS NOT NULL AND t.status = 'zakonczone' THEN ${P.STAN('t.id')} END AS protokol_stan, coalesce(nullif(au.full_name, ''), au.login, ags.display_name) AS assignee_name, d.name AS department_name, cu.login AS created_by_login, coalesce(nullif(cu.full_name, ''), cu.login) AS created_by_name, coalesce(au.login, ags.display_name) AS assignee_login,
  (t.due_date < current_date AND t.status IN ('nowe','w_toku')) AS overdue
  FROM tasks t LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN users cu ON cu.id = t.created_by
  LEFT JOIN users au ON t.assignee_type = 'user' AND au.id::text = t.assignee_id
  LEFT JOIN agent_settings ags ON t.assignee_type = 'agent' AND ags.agent_id = t.assignee_id
  LEFT JOIN system_settings pr ON pr.key = '${Z.TASK}' || t.id LEFT JOIN customers kl ON kl.id::text = pr.value->>'klient_id' LEFT JOIN system_settings inc ON inc.key = '${P.INCOME}' || t.id`;

r.get('/tasks', requirePerm('tasks.own'), wrap(async (req, res) => {
  const w = [], p = [];
  if (!allTasks(req.user)) { p.push(String(req.user.id)); w.push(`t.assignee_type = 'user' AND t.assignee_id = $${p.length}`); }   // pracownik: tylko przypisane do niego
  if (RODZAJE.includes(req.query.rodzaj)) { p.push(req.query.rodzaj); w.push(`pr.value->>'typ' = $${p.length}`); }
  if (req.query.scope === 'moje') { p.push(String(req.user.id)); w.push(`(t.assignee_id = $${p.length} OR t.created_by::text = $${p.length})`); }
  if (TASK_STATUS.includes(req.query.status)) { p.push(req.query.status); w.push(`t.status = $${p.length}`); }
  else if (req.query.status === 'otwarte') w.push(`t.status IN ('nowe','w_toku')`);
  if (req.query.department) { p.push(String(req.query.department)); w.push(`t.department_id = $${p.length}`); }
  const q = await pool.query(withTotal(TASK_SELECT) + (w.length ? ' WHERE ' + w.join(' AND ') : '') +
    ` ORDER BY (t.status IN ('zakonczone','anulowane')), t.due_date NULLS LAST, array_position(ARRAY['pilny','wysoki','normalny','niski'], t.priority), t.created_at DESC LIMIT ${listLimit(req, 300)}`, p);
  res.json(q.rows.map(t => taskOut(t, req.user)));
}));

const taskById = async (id, user) => taskOut((await pool.query(TASK_SELECT + ' WHERE t.id = $1', [id])).rows[0], user);
const told = p => p.catch(e => console.error('zadanie – powiadomienie:', e.message));
r.post('/tasks', requirePerm('tasks.use'), wrap(async (req, res) => {
  const b = req.body || {}, o = taskInput(b, false);
  const t = await tx(async c => {
    const x = (await c.query(
      `INSERT INTO tasks (title, description, department_id, status, priority, due_date, assignee_type, assignee_id, created_by, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $4 = 'zakonczone' THEN now() END) RETURNING *`,
      [o.title, o.description || '', o.department_id || null, o.status || 'nowe', o.priority || 'normalny', o.due_date || null, o.assignee_type || null, o.assignee_id || null, req.user.id])).rows[0];
    const work = await saveWork(c, x, b, req.user, null);
    await audit(req, 'zadanie.utworzenie', { resource: 'tasks', resourceId: x.id, details: { tytul: o.title, ...work }, client: c });
    return x;
  });
  require('../lib/events').emit('zadanie.utworzone', { tytul: o.title, dzial: o.department_id || '', priorytet: o.priority || 'normalny' });
  // Powiadomienie dla przypisanej osoby (dzwonek, push, e-mail).
  await told(require('../lib/zadania').onCreate(t, req.user.id));
  res.status(201).json({ ...await taskById(t.id, req.user), protokol: t.status === 'zakonczone' ? await P.after('zadanie', t.id, req.user.id) : null });
}));

// Jedno zadanie z listą osób do zaznaczenia, kto je wykonał (dla zleceń z rodzajem).
r.get('/tasks/:id', idParam, requirePerm('tasks.own'), wrap(async (req, res) => {
  const t = (await pool.query(TASK_SELECT + ' WHERE t.id = $1', [req.params.id])).rows[0];
  if (!t || (!allTasks(req.user) && t.assignee_id !== String(req.user.id))) throw new ops.PolicyError(404, 'Nie znaleziono zadania.');
  const who = ((await pool.query('SELECT value FROM system_settings WHERE key = $1', [Z.WHO + t.id])).rows[0] || {}).value;
  res.json({ ...taskOut(t, req.user), people: t.praca && t.assignee_type === 'user' ? await Z.crew(who ? who.osoby : [t.assignee_id]) : null });
}));

async function loadTaskFor(req, mode) {
  const t = (await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id])).rows[0];
  if (!t) throw new ops.PolicyError(404, 'Nie znaleziono zadania.');
  const mine = String(t.created_by) === String(req.user.id) || t.assignee_id === String(req.user.id);
  const allowed = req.user.role === 'administrator' || (mode === 'edit' ? mine : String(t.created_by) === String(req.user.id));
  if (!allowed) {
    await audit(req, 'odmowa_dostepu', { status: 'odmowa', resource: 'tasks', resourceId: t.id, details: { operacja: mode } });
    throw new ops.PolicyError(403, mode === 'edit' ? 'Zadanie może zmienić autor, osoba przypisana albo administrator.' : 'Zadanie może usunąć autor albo administrator.');
  }
  return t;
}

const WORK_KEYS = ['praca_typ', 'praca_ilosc', 'praca_stawka', 'praca_klient', 'praca_miejsce', 'praca_przychod', 'wykonano', 'wykonano_dnia', 'kto'];
r.patch('/tasks/:id', idParam, requirePerm('tasks.own'), fresh('tasks'), wrap(async (req, res) => {
  const before = await loadTaskFor(req, 'edit'), b = req.body || {};
  // Pracownik (bez dostępu do działów) zmienia tylko status przypisanego zadania i podaje, co wykonał.
  if (!allTasks(req.user) && (Object.keys(b).some(k => !['status', 'updated_at', 'praca_ilosc', 'wykonano', 'wykonano_dnia', 'kto'].includes(k)) || b.status === 'anulowane' || !b.status))
    throw new ops.PolicyError(403, 'Możesz zmienić tylko status zadania. Resztę zmienia osoba, która je zleciła.');
  const o = taskInput(b, true), keys = Object.keys(o);
  if (!keys.length && !WORK_KEYS.some(k => b[k] !== undefined)) throw new ops.PolicyError(400, 'Brak zmian.');
  const after = await tx(async c => {
    const sets = keys.map((k, i) => `${k} = $${i + 2}`);
    if (o.status) sets.push(`completed_at = ${o.status === 'zakonczone' ? 'coalesce(completed_at, now())' : 'NULL'}`);
    const t = (await c.query(`UPDATE tasks SET ${[...sets, 'updated_at = now()'].join(', ')} WHERE id = $1 RETURNING *`, [req.params.id, ...keys.map(k => o[k])])).rows[0];
    const work = await saveWork(c, t, b, req.user, before);
    await audit(req, 'zadanie.zmiana', { resource: 'tasks', resourceId: t.id, details: { ...o, ...work }, client: c });
    return t;
  });
  // Przekazanie, zmiana statusu (informacja zwrotna dla drugiej strony), zmiana terminu.
  await told(require('../lib/zadania').onUpdate(before, after, req.user.id));
  res.json({ ...await taskById(after.id, req.user), protokol: before.status === 'zakonczone' || after.status === 'zakonczone' ? await P.after('zadanie', after.id, req.user.id, before.status !== 'zakonczone') : null });
}));

r.delete('/tasks/:id', idParam, requirePerm('tasks.use'), wrap(async (req, res) => {
  const t = await loadTaskFor(req, 'delete');
  await tx(async c => {
    await require('../lib/bezp/kosz').keep(c, 'tasks', t.id, t.title, req, [...[Z.TASK, Z.WHO].map(k => ({ t: 'system_settings', col: 'key', id: k + t.id })), ...P.trash(t.id)]);
    await c.query('DELETE FROM tasks WHERE id = $1', [t.id]);
    await c.query('DELETE FROM system_settings WHERE key = ANY($1)', [[Z.TASK + t.id, Z.WHO + t.id]]);
    await P.drop(c, 'zadanie', t.id);
    await audit(req, 'zadanie.usuniecie', { resource: 'tasks', resourceId: t.id, details: { tytul: t.title }, client: c });
  });
  res.json({ ok: true });
}));

// ---------- Approval Center ----------
const AP_SELECT = `SELECT a.*, d.name AS department_name, du.login AS decided_by_login, coalesce(nullif(du.full_name, ''), du.login) AS decided_by_name,
  CASE WHEN a.requested_by_type = 'user' THEN coalesce(nullif(ru.full_name, ''), ru.login) ELSE a.requested_by END AS requested_by_label
  FROM approvals a LEFT JOIN departments d ON d.id = a.department_id LEFT JOIN users du ON du.id = a.decided_by
  LEFT JOIN users ru ON a.requested_by_type = 'user' AND ru.id::text = a.requested_by`;
const withHistory = async rows => {
  if (!rows.length) return rows;
  const ev = await pool.query('SELECT * FROM approval_events WHERE approval_id = ANY($1) ORDER BY ts, id', [rows.map(x => x.id)]);
  return rows.map(a => ({ ...a, history: ev.rows.filter(e => e.approval_id === a.id) }));
};

// Wnioski zgłoszone przez zalogowanego użytkownika (dostępne dla wszystkich ról).
r.get('/approvals/moje', requirePerm('approvals.request'), wrap(async (req, res) => {
  const q = await pool.query(AP_SELECT + ` WHERE a.requested_by_type = 'user' AND a.requested_by = $1 ORDER BY (a.status = 'oczekuje') DESC, a.created_at DESC LIMIT 100`, [String(req.user.id)]);
  res.json(await withHistory(q.rows));
}));
r.post('/approvals', requirePerm('approvals.request'), wrap(async (req, res) => {
  const b = req.body || {};
  const a = await ops.requestOperation(req.user, { operation_type: 'wniosek', ...b }, req);
  await require('../lib/wnioski').onCreate(a, req.user).catch(e => console.error('wniosek – powiadomienie:', e.message));
  res.status(201).json(a);
}));
r.patch('/approvals/:id', idParam, requirePerm('approvals.request'), wrap(async (req, res) => {
  res.json(await ops.updateOperation(req.user, req.params.id, req.body || {}, req));
}));
r.post('/approvals/:id/wycofaj', idParam, requirePerm('approvals.request'), wrap(async (req, res) => {
  res.json(await ops.withdraw(req.user, req.params.id, req));
}));
r.post('/approvals/:id/wykonaj', idParam, requirePerm('approvals.request'), wrap(async (req, res) => {
  const ap = (await pool.query('SELECT operation_type, payload FROM approvals WHERE id = $1', [req.params.id])).rows[0];
  if (ap && ap.operation_type === 'asystent.plan') {   // ponowienie po błędzie: te same zasady co „Zatwierdź” na karcie planu
    if (!can(req.user, 'approvals.decide')) return res.status(403).json({ error: 'Plan wykonuje administrator.' });
    return res.json({ plan: await plany.view(req.user, await plany.run(req, ap.payload.plan_id)) });
  }
  res.json(await ops.execute(req.user, req.params.id, req));
}));

// Pełne Approval Center – tylko administratorzy.
r.get('/approvals', requirePerm('approvals.decide'), wrap(async (req, res) => {
  const st = ['oczekuje', 'zatwierdzona', 'odrzucona', 'wykonana', 'wycofana'];
  const q = st.includes(req.query.status)
    ? await pool.query(AP_SELECT + ` WHERE a.status = $1 ORDER BY (a.status = 'oczekuje' AND a.payload->>'priorytet' = 'pilny') DESC, a.created_at DESC LIMIT 200`, [req.query.status])
    : req.query.status === 'historia'
      ? await pool.query(AP_SELECT + ` WHERE a.status <> 'oczekuje' ORDER BY a.updated_at DESC LIMIT 200`)
      : await pool.query(AP_SELECT + ' ORDER BY a.created_at DESC LIMIT 200');
  res.json(await withHistory(q.rows));
}));
r.post('/approvals/:id/decyzja', idParam, requirePerm('approvals.decide'), wrap(async (req, res) => {
  const a = await ops.decide(req.user, req.params.id, req.body || {}, req);
  require('../lib/events').emit('operacja.decyzja', { tytul: a.title, typ: a.operation_type, status: a.status, administrator: req.user.login });
  // Odpowiedź dla zgłaszającego (decyzja i komentarz administratora).
  await require('../lib/wnioski').onDecision(a, req.user).catch(e => console.error('wniosek – powiadomienie:', e.message));
  // Plan Asystenta AI: po zgodzie od razu się wykonuje (z uprawnieniami osoby, która zatwierdziła).
  if (a.operation_type === 'asystent.plan' && a.status === 'zatwierdzona') return res.json({ ...a, plan: await plany.view(req.user, await plany.run(req, a.payload.plan_id)) });
  res.json(a);
}));
r.delete('/approvals/:id', idParam, requirePerm('approvals.decide'), wrap(async (req, res) => {
  await ops.remove(req.user, req.params.id, req);
  res.json({ ok: true });
}));

r.get('/approval-rules', requirePerm('approvals.decide'), wrap(async (req, res) => {
  const q = await pool.query(`SELECT r.*, u.login AS created_by_login,
    (SELECT count(*)::int FROM approvals a WHERE a.auto_rule_id = r.id) AS used_total,
    (SELECT count(*)::int FROM approvals a WHERE a.auto_rule_id = r.id AND a.created_at >= date_trunc('day', now())) AS used_today
    FROM approval_rules r JOIN users u ON u.id = r.created_by ORDER BY r.is_active DESC, r.created_at DESC`);
  res.json(q.rows);
}));
r.post('/approval-rules', requirePerm('approvals.decide'), wrap(async (req, res) => {
  ops.assertHumanAdmin(req.user);
  const b = req.body || {}, def = ops.OPERATIONS[b.operation_type];
  if (!def || def.level < 2) throw new ops.PolicyError(400, 'Wybierz typ operacji wymagającej zgody.');
  if (!def.reversible) throw new ops.PolicyError(400, 'Poziom 3 jest dostępny tylko dla operacji odwracalnych.');
  const max = Number(b.max_amount), perDay = parseInt(b.max_per_day, 10);
  if (!(max > 0 && max <= 1e8)) throw new ops.PolicyError(400, 'Podaj limit kwoty większy od zera.');
  if (!(perDay >= 1 && perDay <= 100)) throw new ops.PolicyError(400, 'Limit dzienny: od 1 do 100 operacji.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.valid_until || '')) throw new ops.PolicyError(400, 'Podaj datę ważności reguły.');
  const days = (new Date(b.valid_until) - new Date()) / 864e5;
  if (days < 0 || days > 366) throw new ops.PolicyError(400, 'Reguła może obowiązywać najwyżej rok od dziś.');
  const q = await pool.query(`INSERT INTO approval_rules (operation_type, description, max_amount, currency, max_per_day, valid_until, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [b.operation_type, String(b.description || '').slice(0, 500), max, String(b.currency || 'PLN').toUpperCase().slice(0, 3), perDay, b.valid_until, req.user.id]);
  await audit(req, 'regula_poziomu3.utworzenie', { resource: 'approval_rules', resourceId: q.rows[0].id, details: { typ: b.operation_type, max, perDay, do: b.valid_until } });
  res.status(201).json(q.rows[0]);
}));
r.post('/approval-rules/:id/wylacz', idParam, requirePerm('approvals.decide'), wrap(async (req, res) => {
  const q = await pool.query('UPDATE approval_rules SET is_active = false WHERE id = $1 RETURNING *', [req.params.id]);
  if (!q.rows[0]) throw new ops.PolicyError(404, 'Nie znaleziono reguły.');
  await audit(req, 'regula_poziomu3.wylaczenie', { resource: 'approval_rules', resourceId: req.params.id });
  res.json(q.rows[0]);
}));

// ---------- Command Center ----------
r.get('/command-center', requirePerm('command.view'), wrap(async (req, res) => {
  const admin = can(req.user, 'approvals.decide'), uid = String(req.user.id);
  const [t, mine, pend, stopped, denied, recentTasks, pendList, decided] = await Promise.all([
    pool.query(`SELECT count(*) FILTER (WHERE status IN ('nowe','w_toku'))::int AS otwarte,
      count(*) FILTER (WHERE status IN ('nowe','w_toku') AND due_date < current_date)::int AS po_terminie,
      count(*) FILTER (WHERE status = 'zakonczone' AND completed_at >= now() - interval '7 days')::int AS zakonczone_7d,
      count(*) FILTER (WHERE status IN ('nowe','w_toku') AND priority = 'pilny')::int AS pilne FROM tasks`),
    pool.query(`SELECT count(*)::int AS n FROM tasks WHERE status IN ('nowe','w_toku') AND assignee_id = $1`, [uid]),
    admin ? pool.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE created_at < now() - interval '24 hours')::int AS stare FROM approvals WHERE status = 'oczekuje'`)
      : pool.query(`SELECT count(*)::int AS n, 0 AS stare FROM approvals WHERE status = 'oczekuje' AND requested_by_type = 'user' AND requested_by = $1`, [uid]),
    ops.agentsStopped(),
    admin ? pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE status = 'odmowa' AND ts >= now() - interval '24 hours'`) : Promise.resolve({ rows: [{ n: null }] }),
    pool.query(TASK_SELECT + ` WHERE t.status IN ('nowe','w_toku') AND (t.assignee_id = $1 OR t.created_by::text = $1)
      ORDER BY t.due_date NULLS LAST, array_position(ARRAY['pilny','wysoki','normalny','niski'], t.priority) LIMIT 6`, [uid]),
    admin ? pool.query(AP_SELECT + ` WHERE a.status = 'oczekuje' ORDER BY a.created_at LIMIT 6`)
      : pool.query(AP_SELECT + ` WHERE a.requested_by_type = 'user' AND a.requested_by = $1 AND a.status IN ('oczekuje','zatwierdzona') ORDER BY a.created_at DESC LIMIT 6`, [uid]),
    admin ? pool.query(`SELECT count(*)::int AS n FROM approvals WHERE decided_at >= now() - interval '7 days'`) : Promise.resolve({ rows: [{ n: null }] })
  ]);
  const k = t.rows[0], alerts = [];
  if (stopped) alerts.push({ level: 'krytyczny', text: 'Wszyscy agenci AI są zatrzymani wyłącznikiem bezpieczeństwa.', link: admin ? '/bezpieczenstwo' : null });
  if (k.po_terminie) alerts.push({ level: 'ostrzezenie', text: `Zadania po terminie: ${k.po_terminie}.`, link: '/zadania' });
  if (k.pilne) alerts.push({ level: 'info', text: `Otwarte zadania pilne: ${k.pilne}.`, link: '/zadania' });
  if (admin && pend.rows[0].stare) alerts.push({ level: 'ostrzezenie', text: `Decyzje czekające ponad 24 godziny: ${pend.rows[0].stare}.`, link: '/akceptacje' });
  // Ubezpieczenia: polisy kończące się w ciągu 30 dni (bez odnowienia) – w głównym panelu dla osób obsługujących polisy.
  if (can(req.user, 'insurance.manage')) {
    const pol = (await pool.query(`SELECT count(*)::int n, count(*) FILTER (WHERE days_left <= 7)::int pilne FROM policies_v WHERE status = 'konczy_sie'`)).rows[0];
    if (pol.n) alerts.push({ level: pol.pilne ? 'ostrzezenie' : 'info', text: `Polisy kończące się w ciągu 30 dni: ${pol.n}${pol.pilne ? ` (w tym ${pol.pilne} w ciągu 7 dni)` : ''}.`, link: '/dzial/ubezpieczenia?tab=odnowienia' });
  }
  const d3 = (await pool.query(`SELECT
      (SELECT count(*)::int FROM finance WHERE kind = 'przychod' AND invoice_no <> '' AND paid_at IS NULL AND due_date < current_date) AS faktury_po_terminie,
      (SELECT count(*)::int FROM complaints WHERE status NOT IN ('rozwiazana','odrzucona')) AS reklamacje,
      (SELECT count(*)::int FROM installations WHERE status = 'wykonany') AS do_odbioru,
      (SELECT count(*)::int FROM installations WHERE status IN ('zaplanowany','w_toku') AND current_date BETWEEN planned_date AND greatest(planned_date, coalesce(planned_end, planned_date))) AS montaze_dzis,
      (SELECT count(*)::int FROM installations WHERE status IN ('zaplanowany','w_toku') AND greatest(planned_date, coalesce(planned_end, planned_date)) < current_date) AS montaze_po_terminie,
      (SELECT count(*)::int FROM installations x WHERE status IN ('zaplanowany','w_toku') AND planned_date BETWEEN current_date AND current_date + 3 AND crew_id IS NULL AND NOT EXISTS (SELECT 1 FROM installation_workers w WHERE w.installation_id = x.id)) AS montaze_bez`).catch(() => ({ rows: [{}] }))).rows[0];
  if (d3.faktury_po_terminie && can(req.user, 'finance.view')) alerts.push({ level: 'ostrzezenie', text: `Faktury po terminie płatności: ${d3.faktury_po_terminie}.`, link: '/finanse?tab=naleznosci' });
  if (d3.reklamacje) alerts.push({ level: 'info', text: `Otwarte reklamacje: ${d3.reklamacje}.`, link: '/dzial/podzielniki-i-montaze' });
  if (d3.montaze_po_terminie) alerts.push({ level: 'ostrzezenie', text: `Montaże po terminie: ${d3.montaze_po_terminie} – zaplanuj ponownie.`, link: '/dzial/podzielniki-i-montaze?tab=harmonogram' });
  if (d3.montaze_bez) alerts.push({ level: 'ostrzezenie', text: `Montaże w ciągu 3 dni bez pracowników: ${d3.montaze_bez}.`, link: '/dzial/podzielniki-i-montaze?tab=harmonogram' });
  if (d3.do_odbioru) alerts.push({ level: 'info', text: `Zakończone montaże do odbioru przez zlecającego: ${d3.do_odbioru}.`, link: '/dzial/podzielniki-i-montaze?tab=harmonogram' });
  if (d3.montaze_dzis) alerts.push({ level: 'info', text: `Montaże zaplanowane na dziś: ${d3.montaze_dzis}.`, link: '/dzial/podzielniki-i-montaze?tab=harmonogram' });
  // Wiadomości, których po wszystkich próbach nie udało się wysłać – administrator ponawia je w Automatyzacjach.
  if (can(req.user, 'automations.manage')) {
    const m = (await pool.query(`SELECT count(*)::int n FROM jobs WHERE kind = 'mail' AND status = 'blad' AND created_at >= now() - interval '14 days'`)).rows[0].n;
    if (m) alerts.push({ level: 'ostrzezenie', text: `E-maile, których nie udało się wysłać: ${m} – sprawdź i ponów.`, link: '/automatyzacje' });
  }
  if (can(req.user, 'security.audit')) {
    const z = (await pool.query(`SELECT count(*)::int n, count(*) FILTER (WHERE level = 'krytyczny')::int k FROM security_alerts WHERE status <> 'zamkniety' AND level <> 'info'`)).rows[0];
    if (z.n) alerts.push({ level: z.k ? 'krytyczny' : 'ostrzezenie', text: `Alerty bezpieczeństwa: ${z.n}.`, link: '/bezpieczenstwo?tab=historia' });
  }
  res.json({
    admin, kpi: { ...k, moje: mine.rows[0].n, oczekujace: pend.rows[0].n, decyzje_7d: decided.rows[0].n, odmowy_24h: denied.rows[0].n, agenci_zatrzymani: stopped },
    alerts, tasks: recentTasks.rows, pending: pendList.rows
  });
}));

// ---------- Security & Audit ----------
r.use('/', require('./bezpieczenstwo'));   // Strefa bezpieczeństwa: przegląd, uprawnienia, sesje, dziennik, alerty, ochrona, kopie, tryb awaryjny
// Konta pracowników i reset hasła: routes/konta.js (uprawnienie users.manage).
r.use('/konta', require('./konta'));
// Powiadomienia (każde konto, tylko własne) i widok pracowników terenowych (monter: tylko montaże własnej ekipy).
r.use('/powiadomienia', require('./powiadomienia'));
// Zlecenia serwisowe: biuro (service.manage) i serwisant (service.own – tylko zlecenia przypisane do niego).
r.use('/serwisy', require('./serwisy').office);
r.use('/moje/serwisy', require('./serwisy').own);
r.use('/moje', require('./teren'));
// Harmonogram montaży: import z Excela i wczytanie z umowy / harmonogramu (PDF, skan, zdjęcie).
r.use('/d1/import', require('./importy'));
// Odczyty: terminy i wykonanie (role biurowe i „Obsługa odczytów”).
r.use('/odczyty', require('./odczyty'));
// Eksport do Excela (XLSX) – zestawienia działu Podzielniki i Montaże.
r.use('/eksport', require('./eksport'));
// Asystent telefoniczny: panel rozmów i zgłoszeń z telefonu (webhook bota – server.js).
r.use('/asystent', require('./asystent').office);
// Asystent AI każdego pracownika: odpowiedzi z materiałów szkoleniowych, przekazanie pytania administratorom.
r.use('/pomocnik', require('./pomocnik'));
// Strefa GHOST: osobne hasło wejścia, odblokowanie w bieżącej sesji (routes/ghost.js).
r.use('/ghost', require('./ghost'));
// ERP: globalne wyszukiwanie i zapisane widoki list (routes/szukaj.js).
r.use('/', require('./szukaj'));

r.get('/security/agents-stop', requirePerm('security.audit'), wrap(async (req, res) => {
  const q = await pool.query(`SELECT s.value, s.updated_at, u.login AS updated_by_login FROM system_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE key = 'agents_stopped'`);
  const row = q.rows[0] || { value: { stopped: false } };
  res.json({ stopped: !!row.value.stopped, reason: row.value.reason || '', updated_at: row.updated_at || null, updated_by: row.updated_by_login || null });
}));
r.post('/security/agents-stop', requirePerm('security.audit'), wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.stopped !== 'boolean') throw new ops.PolicyError(400, 'Brak decyzji o zatrzymaniu.');
  const reason = String(b.reason || '').slice(0, 500);
  await pool.query(`INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('agents_stopped', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
    [JSON.stringify({ stopped: b.stopped, reason }), req.user.id]);
  await audit(req, b.stopped ? 'agenci.zatrzymanie' : 'agenci.wznowienie', { resource: 'system_settings', resourceId: 'agents_stopped', details: { powod: reason } });
  res.json({ stopped: b.stopped, reason });
}));

// ---------- warstwa AI (etap 2): routes/ai.js ----------
r.use('/ai', require('./ai'));

// ---------- ERP: rejestr zleceń, projekty, lokale, urządzenia, odczyty per urządzenie, magazyn, pracownicy ----------
r.use('/d1', require('./erp/obiekty'));   // przed ./dzial1: PATCH /d1/urzadzenia/:id z historią zmian
r.use('/d1', require('./erp/zlecenia'));
r.use('/d1', require('./erp/rozliczenia'));   // Rozliczenie projektów (finanse projektu)
r.use('/d1', require('./erp/powierzony'));     // Magazyn materiału powierzonego (zleceniodawcy, podmagazyny projektów)
r.use('/magazyn', require('./erp/magazyn'));
r.use('/', require('./erp/pracownicy'));
r.use('/', require('./erp/zarobki'));      // stawki za prace, Moje zarobki
r.use('/', require('./erp/protokoly'));    // protokoły wykonanych zleceń
r.use('/', require('./erp/polisy'));
r.use('/', require('./erp/czesci'));
r.use('/', require('./erp/finanse').router);
r.use('/', require('./erp/wlasciciel'));

// ---------- etap 3: działy, CRM, finanse, Knowledge Base, platforma szkoleniowa ----------
r.use('/d1', require('./dzial1'));

// ---------- etap 4: automatyzacje, Communication Hub, Business Intelligence ----------
r.use('/automatyzacje', require('./automatyzacje'));
r.use('/komunikacja', require('./komunikacja'));
r.use('/bezpieczenstwo/komunikator', require('./bezp-komunikator'));
r.use('/czat', require('./czat'));
r.use('/faktury', require('./faktury'));   // import faktur (PDF / skan) do finansów działu   // Communication Hub – komunikator pracowników
r.get('/bi', requirePerm('finance.view'), wrap(async (req, res) => res.json(await require('../lib/bi').analytics())));
r.use('/szkolenia', require('./szkolenia').router);
r.use('/', require('./biznes').router);

module.exports = r;
