'use strict';
// Pracownicy terenowi – „Moje montaże” (rola monter, uprawnienie field.own).
// Monter widzi wyłącznie montaże ekipy, do której jest przypisany (lib/scope.js), i tylko dane potrzebne do pracy:
// termin, adres, zakres, urządzenia, materiały, skład ekipy. Bez finansów, wartości kontraktów i danych innych ekip.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const { crewsOfUser } = require('../lib/scope');
const { wrap, idParam, bad, UUID } = require('./_util');
const M = require('../lib/montaz');
const Z = require('../lib/zarobki'), P = require('../lib/protokol');
const { plToday } = require('../lib/dzis');

const r = express.Router();
const field = requirePerm('field.own');
const DEV_LABEL = { podzielnik: 'Podzielnik kosztów', wodomierz: 'Wodomierz', cieplomierz: 'Ciepłomierz', modul_radiowy: 'Moduł radiowy', inny: 'Inne' };

// Tylko pola potrzebne monterowi (świadomie bez kolumn finansowych i bez project.value_net).
const FIELDS = `x.id, x.number, x.status, x.planned_date, x.planned_end, x.scope, x.devices_planned, x.materials, x.notes, x.accepted_at,
  coalesce(nullif(x.site_name, ''), b.name) AS building_name, coalesce(nullif(replace(x.addresses, E'\n', '; '), ''), b.address) AS address, CASE WHEN x.site_name <> '' THEN '' ELSE b.city END AS city,
  b.postal_code, b.units_count, x.buildings_count, b.heating_type, coalesce(cx.name, c.name) AS customer_name, cr.name AS crew_name,
  (SELECT count(*)::int FROM devices d WHERE d.installation_id = x.id) AS devices_installed,
  x.addresses, x.site_name, b.address AS building_address,
  (SELECT count(*)::int FROM installation_buildings_done bd WHERE bd.installation_id = x.id AND bd.cancelled_at IS NULL) AS buildings_done`;
const FROM = `FROM installations x LEFT JOIN buildings b ON b.id = x.building_id LEFT JOIN customers cx ON cx.id = x.customer_id LEFT JOIN customers c ON c.id = b.customer_id LEFT JOIN crews cr ON cr.id = x.crew_id`;
// Montaże widoczne dla pracownika: ekipy, do której należy, albo przydzielone mu imiennie.
const MINE = (crewParam, userParam) => `(x.crew_id = ANY(${crewParam}::uuid[]) OR EXISTS (SELECT 1 FROM installation_workers w JOIN installers i ON i.id = w.installer_id WHERE w.installation_id = x.id AND i.user_id = ${userParam} AND i.is_active))`;

// Profil: z jakim instalatorem i ekipą powiązane jest konto.
r.get('/', field, wrap(async (req, res) => {
  const q = await pool.query(`SELECT i.id, i.name, i.phone, i.crew_id, c.name AS crew_name, c.leader, c.phone AS crew_phone
    FROM installers i LEFT JOIN crews c ON c.id = i.crew_id WHERE i.user_id = $1 AND i.is_active`, [req.user.id]);
  const me = q.rows[0] || null;
  const team = me && me.crew_id ? (await pool.query('SELECT name, phone FROM installers WHERE crew_id = $1 AND is_active ORDER BY name', [me.crew_id])).rows : [];
  res.json({ installer: me, team });
}));

// Lista: wszystko, co jest do zrobienia, także po terminie (domyślnie) albo ostatnie 90 dni + przyszłe (zakres=wszystkie).
r.get('/montaze', field, wrap(async (req, res) => {
  const crews = await crewsOfUser(req.user.id);
  const all = req.query.zakres === 'wszystkie';
  const q = await pool.query(`SELECT ${FIELDS} ${FROM} WHERE ${MINE('$1', '$2')} AND ${all
      ? `(x.planned_date >= current_date - 90 OR x.status IN ('zaplanowany', 'w_toku'))`
      : `x.status IN ('zaplanowany', 'w_toku')`}
    ORDER BY x.planned_date ${all ? 'DESC' : 'ASC'}, x.number LIMIT 200`, [crews, req.user.id]);
  res.json(q.rows.map(x => ({ ...x, buildings_total: M.totalOf(x) })));
}));

r.get('/montaze/:id', idParam, field, wrap(async (req, res) => {
  const crews = await crewsOfUser(req.user.id);
  const x = (await pool.query(`SELECT ${FIELDS}, x.crew_id, ${MINE('$2', '$3')} AS mine ${FROM} WHERE x.id = $1`, [req.params.id, crews, req.user.id])).rows[0];
  // Cudzy montaż: ta sama odpowiedź co dla nieistniejącego (nie zdradza, że istnieje) + wpis w rejestrze.
  if (!x || !x.mine) {
    if (x) await audit(req, 'odmowa_dostepu', { status: 'odmowa', resource: 'GET /api/moje/montaze/:id', resourceId: req.params.id, details: { powod: 'montaż innej ekipy' } });
    throw bad(404, 'Nie znaleziono montażu.');
  }
  const [team, dev] = await Promise.all([
    pool.query(`SELECT i.name, i.phone FROM installation_workers w JOIN installers i ON i.id = w.installer_id WHERE w.installation_id = $1
      UNION SELECT name, phone FROM installers WHERE crew_id = $2 AND is_active ORDER BY name`, [x.id, x.crew_id]),
    pool.query('SELECT type, serial_no, model, location, status FROM devices WHERE installation_id = $1 ORDER BY location, serial_no', [x.id])
  ]);
  const ids = await Z.teamOf(x.id);
  delete x.crew_id; delete x.mine;
  res.json({ ...x, protokol_stan: ['wykonany', 'odebrany'].includes(x.status) ? (await P.state(pool, x.id)).stan : null, team: team.rows, devices: dev.rows.map(d => ({ ...d, type_label: DEV_LABEL[d.type] || d.type })),
    buildings_total: M.totalOf(x), buildings: M.suggestions(x), people: await Z.crew(ids.length ? ids : [req.user.id]), devices_required: await Z.perDevice([...ids, req.user.id], plToday()), progress: await M.list(pool, x.id, req.user.id), back_days: M.BACK_DAYS });
}));

// ---------- zakończenie montażu na budynku (montaż na osiedlu kończy się budynek po budynku) ----------
// Montaż pracownika zablokowany do końca transakcji; cudzy – jak nieistniejący (404) + wpis w rejestrze.
async function lockMine(client, req) {
  const crews = await crewsOfUser(req.user.id);
  const x = (await client.query(`SELECT x.*, coalesce(nullif(x.site_name, ''), b.name) AS building_name, b.address AS building_address, ${MINE('$2', '$3')} AS mine
    FROM installations x LEFT JOIN buildings b ON b.id = x.building_id WHERE x.id = $1 FOR UPDATE OF x`, [req.params.id, crews, req.user.id])).rows[0];
  if (!x || !x.mine) {
    if (x) await audit(req, 'odmowa_dostepu', { status: 'odmowa', resource: req.method + ' /api/moje/montaze/:id/budynki', resourceId: req.params.id, details: { powod: 'montaż innej ekipy' } });
    throw bad(404, 'Nie znaleziono montażu.');
  }
  return x;
}
async function tx(fn) {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
  catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}
r.post('/montaze/:id/budynki', idParam, field, wrap(async (req, res) => {
  const out = await tx(async c => M.finishBuilding(c, req, await lockMine(c, req), req.body || {}));
  res.status(201).json({ ...out, protokol: out.status === 'wykonany' ? await P.after('montaz', req.params.id, req.user.id) : null });
}));
r.post('/montaze/:id/zakoncz', idParam, field, wrap(async (req, res) => {
  const out = await tx(async c => M.finishAll(c, req, await lockMine(c, req), req.body));
  res.json({ ...out, protokol: await P.after('montaz', req.params.id, req.user.id) });
}));
r.delete('/montaze/:id/budynki/:bid', idParam, field, wrap(async (req, res) => {
  if (!UUID.test(req.params.bid)) throw bad(404, 'Nie znaleziono wpisu.');
  const out = await tx(async c => M.undoBuilding(c, req, await lockMine(c, req), req.params.bid, { own: true }));
  if (out.status !== 'wykonany') await P.after('montaz', req.params.id, req.user.id, false);
  res.json(out);
}));

module.exports = r;
