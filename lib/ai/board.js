'use strict';
// AI Board: posiedzenie prowadzone przez CEO → stanowiska CFO, COO, CSO → rekomendacja CEO → decyzja administratora.
// Przebieg to stały graf kroków (orkiestracja w kodzie). Rekomendacja trafia do modułu Wnioski jako operacja poziomu 2
// zgłoszona przez agenta CEO – zatwierdza ją lub odrzuca wyłącznie administrator. Protokół zapisywany w bazie.
const { pool } = require('../../db');
const { audit } = require('../audit');
const ops = require('../operations');
const runner = require('./runner');
const provider = require('./provider');
const { plToday } = require('../dzis');

const MEMBERS = ['cfo', 'coo', 'cso'];
const running = new Map();       // meetingId -> Promise (do testów i podglądu)

async function addContribution(meetingId, seq, agentId, stage, content, r) {
  await pool.query(`INSERT INTO board_contributions (meeting_id, seq, agent_id, stage, content, prompt_version, run_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [meetingId, seq, agentId, stage, content, r && typeof r.promptVersion === 'number' ? r.promptVersion : null, r ? r.run.id : null]);
}

async function convene(user, { topic, context }, req) {
  topic = String(topic || '').trim().slice(0, 300); context = String(context || '').trim().slice(0, 4000);
  if (topic.length < 3) throw new runner.AgentError(400, 'Podaj temat posiedzenia (min. 3 znaki).');
  if (await ops.agentsStopped()) throw new runner.AgentError(423, 'Agenci AI są zatrzymani wyłącznikiem bezpieczeństwa.');
  const ceo = await runner.loadAgent('ceo');
  if (!ceo.settings.is_active) throw new runner.AgentError(409, 'CEO jest wyłączony w Ustawieniach AI – posiedzenie nie może się odbyć.');
  const m = (await pool.query(`INSERT INTO board_meetings (topic, context, convened_by, mode) VALUES ($1, $2, $3, $4) RETURNING *`,
    [topic, context, user.id, provider.mode()])).rows[0];
  await audit(req, 'zarzad.zwolanie_posiedzenia', { resource: 'board_meetings', resourceId: m.id, details: { temat: topic, tryb: m.mode } });
  const p = conduct(m, user).catch(e => console.error('posiedzenie', e)).finally(() => running.delete(m.id));
  running.set(m.id, p);
  return m;
}

// Opinia o planie Asystenta AI: to samo posiedzenie, ale decyzja zapada na wniosku planu (bez osobnej rekomendacji we Wnioskach).
async function consult(user, { topic, context, approvalId }) {
  const ceo = await runner.loadAgent('ceo');
  if (!ceo.settings.is_active || await ops.agentsStopped()) return null;
  const m = (await pool.query(`INSERT INTO board_meetings (topic, context, convened_by, mode, approval_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [String(topic).slice(0, 300), String(context).slice(0, 4000), user.id, provider.mode(), approvalId])).rows[0];
  running.set(m.id, conduct(m, user).catch(e => console.error('posiedzenie', e)).finally(() => running.delete(m.id)));
  return m;
}

async function conduct(m, user) {
  const base = { kind: 'posiedzenie', user, topic: m.topic, context: m.context, meetingId: m.id };
  try {
    const open = await runner.run('ceo', { ...base, stage: 'otwarcie' });
    await addContribution(m.id, 1, 'ceo', 'otwarcie', open.text, open);
    const positions = await Promise.all(MEMBERS.map(async (id, i) => {
      const a = await runner.loadAgent(id);
      if (!a.settings.is_active) {
        const note = `${a.settings.display_name} jest wyłączony w Ustawieniach AI – brak stanowiska.`;
        await addContribution(m.id, 2 + i, id, 'pominiete', note, null);
        return null;
      }
      try {
        const r = await runner.run(id, { ...base, stage: 'stanowisko', prior: [{ agent: 'CEO – otwarcie', content: open.text }] });
        await addContribution(m.id, 2 + i, id, 'stanowisko', r.text, r);
        return { agent: a.settings.display_name, content: r.text };
      } catch (e) {
        await addContribution(m.id, 2 + i, id, 'pominiete', `${a.settings.display_name}: ${e.message}`, null);
        return null;
      }
    }));
    const prior = [{ agent: 'CEO – otwarcie', content: open.text }, ...positions.filter(Boolean)];
    const rec = await runner.run('ceo', { ...base, stage: 'rekomendacja', prior });
    await addContribution(m.id, 5, 'ceo', 'rekomendacja', rec.text, rec);
    if (m.approval_id) {
      await pool.query(`UPDATE board_meetings b SET recommendation = $2, finished_at = now(),
        status = CASE WHEN (SELECT a.status FROM approvals a WHERE a.id = b.approval_id) = 'oczekuje' THEN 'oczekuje_decyzji' ELSE 'zakonczone' END WHERE b.id = $1`, [m.id, rec.text]);
      return;
    }
    const ap = await ops.requestOperation({ type: 'agent', id: 'ceo', name: 'CEO' }, {
      operation_type: 'zarzad.rekomendacja', title: 'Rekomendacja Zarządu AI: ' + m.topic, description: rec.text, payload: { meeting_id: m.id }
    });
    await pool.query(`UPDATE board_meetings SET status = 'oczekuje_decyzji', recommendation = $2, approval_id = $3, finished_at = now() WHERE id = $1`, [m.id, rec.text, ap.id]);
  } catch (e) {
    await pool.query(`UPDATE board_meetings SET status = 'blad', error = $2, finished_at = now() WHERE id = $1`, [m.id, e.message]);
  }
}

// Decyzja administratora w module Wnioski zamyka posiedzenie i trafia do pamięci korporacyjnej.
async function recordDecision(client, ap, actor) {
  let meetingId = ap.payload && ap.payload.meeting_id;
  if (ap.operation_type === 'asystent.plan') {
    meetingId = ((await client.query('SELECT id FROM board_meetings WHERE approval_id = $1', [ap.id])).rows[0] || {}).id;
    if (!meetingId) return;   // plan bez opinii Zarządu – nic do protokołu
  }
  const m = meetingId ? (await client.query('SELECT * FROM board_meetings WHERE id = $1', [meetingId])).rows[0] : null;
  const ok = ap.status === 'zatwierdzona';
  await client.query(`INSERT INTO decisions (meeting_id, approval_id, title, status, decided_by, note) VALUES ($1, $2, $3, $4, $5, $6)`,
    [m ? m.id : null, ap.id, ap.title, ap.status, actor.id, ap.decision_note]);
  if (m && m.status !== 'w_toku') await client.query(`UPDATE board_meetings SET status = 'zakonczone' WHERE id = $1`, [m.id]);
  await client.query(`INSERT INTO agent_memory (scope, content, source, created_by) VALUES ('korporacyjna', $1, 'decyzja_zarzadu', $2)`,
    [`Decyzja administratora ${actor.login} (${plToday()}): rekomendacja „${(m ? m.topic : ap.title).slice(0, 200)}” – ${ok ? 'ZATWIERDZONA' : 'ODRZUCONA'}.` +
      (ap.decision_note ? ` Uzasadnienie: ${ap.decision_note.slice(0, 500)}` : ''), actor.login]);
}
ops.onDecision('zarzad.rekomendacja', recordDecision);
ops.onDecision('asystent.plan', recordDecision);

// Raport CEO dla administratorów – na żądanie albo dzienny (harmonogram, bez zalogowanego użytkownika).
async function report(user, req, { daily = false } = {}) {
  const bi = await require('../bi').summary();
  const r = await runner.run('ceo', { kind: 'raport', user, topic: daily ? 'Dzienny raport Zarządu AI' : 'Raport Zarządu AI', context: 'Wskaźniki z modułu Analizy (JSON): ' + JSON.stringify(bi) });
  const title = (daily ? 'Dzienny raport Zarządu AI – ' : 'Raport Zarządu AI – ') + new Date().toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' });
  const row = (await pool.query(`INSERT INTO board_reports (title, content, agent_id, mode, run_id, created_by) VALUES ($1, $2, 'ceo', $3, $4, $5) RETURNING *`,
    [title, r.text, r.run.mode, r.run.id, user ? user.id : null])).rows[0];
  await audit(req || {}, daily ? 'zarzad.raport_dzienny' : 'zarzad.raport', { actor: user ? null : { type: 'system', id: 'harmonogram', login: 'harmonogram' }, resource: 'board_reports', resourceId: row.id });
  return row;
}

// Usunięcie posiedzenia (tylko administrator, nie w trakcie): protokół, rekomendacja z modułu Wnioski, decyzja i jej wpis
// w pamięci korporacyjnej agentów oraz uruchomienia agentów w trybie testowym. Uruchomienia w trybie rzeczywistym zostają
// (koszty agentów i limity miesięczne muszą się zgadzać). Wpis w dzienniku audytu zostaje.
async function remove(id, req) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const m = (await client.query('SELECT * FROM board_meetings WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!m) throw new runner.AgentError(404, 'Nie znaleziono posiedzenia.');
    if (m.status === 'w_toku' && running.has(m.id)) throw new runner.AgentError(409, 'Posiedzenie jeszcze trwa – usuń je po zakończeniu.');
    let ap = null;
    if (m.approval_id) {
      ap = (await client.query('SELECT id, status, operation_type FROM approvals WHERE id = $1', [m.approval_id])).rows[0];
      await client.query('DELETE FROM decisions WHERE approval_id = $1 OR meeting_id = $2', [m.approval_id, m.id]);
      await client.query(`DELETE FROM agent_memory WHERE source = 'decyzja_zarzadu' AND content LIKE $1`, ['%rekomendacja „' + m.topic.slice(0, 200).replace(/[%_\\]/g, '\\$&') + '”%']);
    }
    await client.query('DELETE FROM board_meetings WHERE id = $1', [m.id]);   // protokół (board_contributions) – kaskadowo
    if (ap && ap.operation_type !== 'asystent.plan') await client.query('DELETE FROM approvals WHERE id = $1', [ap.id]);   // historia zdarzeń rekomendacji – kaskadowo
    const runs = await client.query(`DELETE FROM agent_runs WHERE meeting_id = $1 AND mode = 'test' RETURNING id`, [m.id]);
    await audit(req, 'zarzad.usuniecie_posiedzenia', { resource: 'board_meetings', resourceId: m.id,
      details: { temat: m.topic, tryb: m.mode, rekomendacja: ap ? ap.status : null, uruchomienia_testowe: runs.rowCount }, client });
    await client.query('COMMIT');
    return { ok: true };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}

module.exports = { convene, consult, report, remove, running };
