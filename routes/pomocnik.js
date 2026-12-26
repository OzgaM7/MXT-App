'use strict';
// Asystent AI pracownika (lib/pomocnik.js): pytanie, ręczne przekazanie pytania administratorom, ustawienia (administrator).
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, can } = require('../lib/rbac');
const P = require('../lib/pomocnik'), plany = require('../lib/asystent/plany');
const Z = require('../lib/asystent/zlecenia'), { full } = require('../lib/bezp/dostep');
const { wrap, bad } = require('./_util');

const r = express.Router();
const use = requirePerm('chat.use'), admin = requirePerm('ai.settings');
const name = u => u.full_name || u.login;

r.get('/', use, wrap(async (req, res) => {
  const [st, to, mats, pending] = await Promise.all([P.settings(), P.recipients(req.user.id), P.materials(req.user), plany.pending(req.user)]);
  res.json({ enabled: st.enabled, recipients: to.map(name), materials: mats.length, pending, ...(can(req.user, 'ai.settings') ? { admin: { limit_usd: Number(st.limit_usd), ...(await P.usage()) } } : {}) });
}));
r.post('/', use, wrap(async (req, res) => {
  const b = req.body || {};
  try { res.json(await P.ask(req, b.message, b.history, b.files)); }
  catch (e) { if (!e.status) throw e; res.status(e.status).json({ error: e.message, can_forward: !!e.can_forward }); }
}));
// ---------- plany asystenta: podgląd, zatwierdzenie (wykonanie), odrzucenie ----------
const one = async (req, p) => { const v = await plany.view(req.user, p); if (!v) throw bad(404, 'Nie znaleziono planu.'); return v; };
r.get('/plany/:id', use, wrap(async (req, res) => { res.json(await one(req, await plany.get(req.params.id))); }));
r.post('/plany/:id/zatwierdz', use, wrap(async (req, res) => { res.json(await one(req, await plany.approve(req, req.params.id))); }));
r.post('/plany/:id/odrzuc', use, wrap(async (req, res) => { res.json(await one(req, await plany.reject(req, req.params.id, String((req.body || {}).note || '').slice(0, 1000)))); }));

// ---------- zlecenia dla Agenta AI (praca w tle, tylko pełne uprawnienia) ----------
const pelne = wrap(async (req, res, next) => { if (!full(req.user)) throw bad(403, 'Zadania Agentowi AI zleca właściciel albo administrator z pełnymi uprawnieniami.'); next(); });
r.get('/zlecenia', use, pelne, wrap(async (req, res) => { res.json(await Z.list(req.user)); }));
r.post('/zlecenia', use, pelne, wrap(async (req, res) => { const b = req.body || {}; res.status(201).json(await Z.start(req, { tekst: b.tekst, files: b.files, po: b.po })); }));
r.get('/zlecenia/:id', use, pelne, wrap(async (req, res) => { res.json(await Z.one(req.user, req.params.id)); }));
r.post('/zlecenia/:id/stop', use, pelne, wrap(async (req, res) => { res.json(await Z.stop(req, req.params.id)); }));

r.post('/przekaz', use, wrap(async (req, res) => {
  const q = String((req.body || {}).message || '').trim();
  if (!q) throw bad(400, 'Wpisz pytanie.');
  const n = (await pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'pomocnik.przekazanie' AND actor_id = $1 AND ts >= now() - interval '24 hours'`, [String(req.user.id)])).rows[0].n;
  if (n >= 30) throw bad(429, 'Dzisiaj wysłano już 30 pytań. Napisz bezpośrednio w Komunikatorze.');
  const z = await P.escalate(req.user, q);
  await audit(req, 'pomocnik.przekazanie', { details: { odbiorcy: z.osoby.length } });
  res.json({ przekaz: z });
}));
r.put('/ustawienia', admin, wrap(async (req, res) => {
  const b = req.body || {}, limit = Number(b.limit_usd);
  if (typeof b.enabled !== 'boolean') throw bad(400, 'Zaznacz, czy asystent ma być włączony.');
  if (!Number.isFinite(limit) || limit < 0 || limit > 1000) throw bad(400, 'Limit: od 0 do 1000 USD.');
  await pool.query(`INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('pomocnik', $1, $2, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`, [JSON.stringify({ enabled: b.enabled, limit_usd: limit }), req.user.id]);
  await audit(req, 'pomocnik.ustawienia', { resource: 'system_settings', resourceId: 'pomocnik', details: { wlaczony: b.enabled, limit_usd: limit } });
  res.json({ ok: true });
}));
module.exports = r;
