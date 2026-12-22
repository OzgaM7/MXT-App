'use strict';
// JEDNORAZOWE usunięcie wpisanych danych (polecenie właściciela 22.12.2026: „skasuj wszystkie wpisane dane… Zostaw tylko pracowników
// i firmy w crm Metrona i Apator”). Kopia → podgląd liczb → usunięcie w jednej transakcji. Znacznik w mxt_maintenance: drugi raz się nie wykona.
const zlib = require('zlib');
const { pool } = require('../db');

const KEY = 'czyszczenie-danych-2026-12-22';
// Zostaje: osoby i konta, konfiguracja systemu i agentów, materiały szkoleniowe, rejestr zdarzeń (bezpieczeństwo).
const KEEP = ['users', 'installers', 'departments', 'agents', 'agent_settings', 'agent_prompt_versions', 'approval_rules', 'automations', 'system_settings', 'sessions', 'push_subscriptions', 'user_views',
  'integration_tokens', 'ghost_accounts', 'mxt_maintenance', 'audit_logs', 'currency_rates', 'courses', 'modules', 'lessons', 'quizzes', 'user_progress', 'quiz_results', 'certificates', 'scheduled_runs'];
// Zostaje częściowo (warunek wierszy do usunięcia; $1 = klienci, którzy zostają).
const KB = `kind IN ('wiedza', 'procedura') OR EXISTS (SELECT 1 FROM lessons l WHERE l.document_id = documents.id)`;
const PART = { customers: 'NOT (id = ANY($1::uuid[]))', cm_clients: 'NOT (customer_id = ANY($1::uuid[]))', chat_rooms: `kind <> 'publiczny' AND $1::uuid[] IS NOT NULL`, warehouses: `code <> 'MAG' AND $1::uuid[] IS NOT NULL`,
  documents: `NOT (${KB}) AND $1::uuid[] IS NOT NULL`, document_versions: `document_id IN (SELECT id FROM documents WHERE NOT (${KB})) AND $1::uuid[] IS NOT NULL` };
const WIPE = ['absences', 'agent_feedback', 'agent_memory', 'agent_runs', 'approval_events', 'approvals', 'board_contributions', 'board_meetings', 'board_reports', 'buildings', 'chat_broadcast_reads', 'chat_messages', 'chat_room_members',
  'chat_room_reads', 'cm_docs', 'cm_imports', 'cm_items', 'cm_lines', 'communications', 'complaints', 'crews', 'decisions', 'device_events', 'device_readings', 'devices', 'doc_counters', 'doc_imports', 'equipment', 'export_documents',
  'finance', 'finance_cancelled', 'installation_buildings_done', 'installation_workers', 'installations', 'jobs', 'mail_outbox', 'monthly_plans', 'notifications', 'offers', 'part_order_lines', 'part_orders', 'part_returns', 'phone_calls',
  'phone_requests', 'policies', 'policy_events', 'policy_reminders', 'project_budget', 'project_events', 'project_members', 'projects', 'purchase_order_lines', 'purchase_orders', 'reading_schedules', 'readings', 'sales_history',
  'service_events', 'service_orders', 'service_photos', 'stock_docs', 'stock_items', 'stock_levels', 'stock_moves', 'stock_reservations', 'suppliers', 'tasks', 'time_entries', 'units'];
const err = (status, m) => Object.assign(new Error(m), { status });

async function tables(c) {
  const t = (await c.query(`SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1`)).rows.map(r => r.relname);
  const unknown = t.filter(x => !KEEP.includes(x) && !PART[x] && !WIPE.includes(x));
  if (unknown.length) throw err(409, 'Tabele bez decyzji (nic nie usunięto): ' + unknown.join(', '));
  return t;
}
const done = async c => (await c.query('SELECT done_at, details FROM mxt_maintenance WHERE key = $1', [KEY])).rows[0] || null;
async function preview(keep, c = pool) {
  const t = await tables(c), usun = {}, zostaje = {};
  for (const x of t) {
    const all = (await c.query(`SELECT count(*)::int AS n FROM "${x}"`)).rows[0].n;
    const del = WIPE.includes(x) ? all : PART[x] ? (await c.query(`SELECT count(*)::int AS n FROM "${x}" WHERE ${PART[x]}`, [keep])).rows[0].n : 0;
    if (del) usun[x] = del; if (all - del) zostaje[x] = all - del;
  }
  return { usun, zostaje, klienci: (await c.query('SELECT id, name, id = ANY($1::uuid[]) AS zostaje FROM customers ORDER BY name', [keep])).rows, wykonano: await done(c) };
}
// Kopia: wszystkie wiersze poza tajemnicami (hasła, sesje, tokeny, klucze push). Pliki jako base64.
async function backup() {
  const SECRET = ['sessions', 'push_subscriptions', 'integration_tokens', 'ghost_accounts'], out = { utworzono: new Date().toISOString(), tabele: {} };
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const t of await tables(c)) {
      if (SECRET.includes(t)) continue;
      const cols = (await c.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [t])).rows.filter(x => !(t === 'users' && x.column_name === 'password_hash'));
      const sel = cols.map(x => x.data_type === 'bytea' ? `encode("${x.column_name}", 'base64') AS "${x.column_name}"` : `"${x.column_name}"`).join(', ');
      out.tabele[t] = (await c.query(`SELECT coalesce(json_agg(x), '[]')::text AS j FROM (SELECT ${sel} FROM "${t}"${t === 'system_settings' ? ` WHERE key <> 'vapid'` : ''}) x`)).rows.map(r => JSON.parse(r.j))[0];
    }
    await c.query('COMMIT');
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  return zlib.gzipSync(JSON.stringify(out));
}
async function wipe(keep, expected, userId) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(20261222)');
    if (await done(c)) throw err(409, 'To czyszczenie zostało już wykonane.');
    const p = await preview(keep, c), names = p.klienci.filter(k => k.zostaje).map(k => k.name);
    if (names.length !== 2 || !names.some(n => /metrona/i.test(n)) || !names.some(n => /apator/i.test(n))) throw err(400, 'Mają zostać dokładnie dwie firmy: Metrona i Apator.');
    // Usuwane jest tylko to, co było w podglądzie i w kopii: inna liczba wierszy (nowy wpis w międzyczasie) zatrzymuje całość.
    const diff = Object.keys({ ...p.usun, ...expected }).filter(t => !['jobs', 'notifications'].includes(t) && (p.usun[t] || 0) !== (expected[t] || 0));
    if (diff.length) throw err(409, 'Dane zmieniły się od podglądu: ' + diff.join(', ') + '. Zrób nową kopię.');
    await c.query('UPDATE installers SET crew_id = NULL WHERE crew_id IS NOT NULL');
    // Kolejność wynika z powiązań: tabela, od której coś jeszcze zależy, czeka na następny przebieg.
    let left = [...WIPE, 'document_versions', 'documents', 'cm_clients', 'customers', 'chat_rooms', 'warehouses'];
    while (left.length) {
      const next = [];
      for (const t of left) {
        await c.query('SAVEPOINT s');
        try { await c.query(`DELETE FROM "${t}"${PART[t] ? ' WHERE ' + PART[t] : ''}`, PART[t] ? [keep] : []); await c.query('RELEASE SAVEPOINT s'); }
        catch (e) { if (e.code !== '23503' && e.code !== '23502' && e.code !== '23514') throw e; await c.query('ROLLBACK TO SAVEPOINT s'); next.push(t); }
      }
      if (next.length === left.length) throw err(500, 'Powiązania nie pozwalają usunąć: ' + next.join(', '));
      left = next;
    }
    const after = await preview(keep, c);
    if (Object.keys(after.usun).length) throw err(500, 'Coś zostało: ' + JSON.stringify(after.usun));
    for (const [t, n] of Object.entries(p.zostaje)) if (!['audit_logs', 'sessions'].includes(t) && after.zostaje[t] !== n) throw err(500, `Zmieniła się tabela, która miała zostać: ${t}`);
    await c.query('INSERT INTO mxt_maintenance (key, details) VALUES ($1, $2)', [KEY, JSON.stringify({ usunieto: p.usun, kto: userId })]);
    await c.query('COMMIT');
    return { usunieto: p.usun, zostalo: after.zostaje };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
module.exports = { preview, backup, wipe };
