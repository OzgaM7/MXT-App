'use strict';
// Protokoły wykonanych zleceń: rejestr działu, karta i PDF. Reguły i dane: lib/protokol.js.
// Biuro: rejestr i wersja bez kwot. Administrator: decyzja o protokole, stawki, przychód i wynik. Pracownik: protokoły swoich prac z własnym wynagrodzeniem.
const express = require('express');
const { pool } = require('../../db');
const { audit } = require('../../lib/audit');
const { requirePerm, can } = require('../../lib/rbac');
const { wrap, bad, idParam, V, sendPdf, listLimit } = require('../_util');
const Z = require('../../lib/zarobki'), P = require('../../lib/protokol');

const r = express.Router();
const office = u => can(u, 'tasks.use'), full = u => can(u, 'employees.manage');

r.get('/protokoly', requirePerm('tasks.use'), wrap(async (req, res) => {
  const rows = await P.list({ typ: req.query.typ, stan: req.query.stan, q: V.str(req.query.q, 100), limit: listLimit(req, 100) });
  if (full(req.user) && rows.length) {
    const inc = (await pool.query(`SELECT i.id, coalesce((SELECT sum(f.amount_pln) FROM finance f WHERE f.kind = 'przychod' AND i.id IN (f.installation_id, f.service_order_id, f.reading_id)), (SELECT (s.value->>'kwota')::numeric FROM system_settings s WHERE s.key = '${P.INCOME}' || i.id))::float AS przychod
      FROM unnest($1::uuid[]) AS i(id)`, [rows.map(x => x.id)])).rows, by = new Map(inc.map(x => [x.id, x.przychod]));
    for (const x of rows) x.przychod = by.get(x.id);
  }
  res.json(rows);
}));

// Dostęp do jednego protokołu. Cudze zlecenie: ta sama odpowiedź co dla nieistniejącego.
async function load(req) {
  const { kind, id } = req.params, d = P.KINDS[kind] ? await P.build(pool, kind, id) : null;
  const me = ((await Z.people()).by.get(req.user.id) || {}).id, mine = !!d && [...d.osoby, ...d.przydzieleni].includes(me);
  if (!d || !(office(req.user) || mine || (kind === 'odczyt' && can(req.user, 'readings.manage')))) throw bad(404, 'Nie znaleziono protokołu.');
  if (!d.gotowe) throw bad(409, 'Zlecenie nie jest zakończone, więc nie ma protokołu.');
  return { d, me, mine };
}
r.get('/protokoly/:kind/:id', idParam, requirePerm('tasks.own'), wrap(async (req, res) => {
  const { d, me, mine } = await load(req), p = await P.ensure(d.kind, d.id, req.user.id), s = await P.state(pool, d.id), f = full(req.user) || mine ? await P.finance(pool, d) : null;
  res.json({ ...P.contentOf(d), number: p ? p.number : '', dokument_id: p ? p.id : null, ...s, pelny: full(req.user), kwoty: full(req.user) ? f : mine ? { moje: true, praca: f.praca.filter(x => x.id === me) } : null });
}));
r.get('/protokoly/:kind/:id/pdf', idParam, requirePerm('tasks.own'), wrap(async (req, res) => {
  const { d, me, mine } = await load(req);
  const widok = req.query.wersja === 'klient' ? 'klient' : full(req.user) ? 'pelny' : mine ? me : 'klient';
  const { buf, name } = await P.file(d.kind, d.id, widok, req.user.id);
  sendPdf(res, buf, name, req.query.pobierz !== '1');
}));
// „Wygenerować protokół?” – decyduje jedna osoba, druga dostaje gotowy wynik.
r.post('/protokoly/:kind/:id/decyzja', idParam, requirePerm('employees.manage'), wrap(async (req, res) => {
  const { d } = await load(req), b = req.body || {};
  if (typeof b.generuj !== 'boolean') throw bad(400, 'Wybierz: generować protokół czy nie.');
  const s = await P.decide(d.kind, d.id, req.user.id, { generuj: b.generuj, zmien: b.zmien === true });
  if (!s.juz) await audit(req, 'protokol.decyzja', { resource: P.KINDS[d.kind], resourceId: d.id, details: { zlecenie: d.zlecenie, decyzja: s.stan, ...(s.number ? { protokol: s.number } : {}) } });
  res.json(s);
}));
r.put('/protokoly/:kind/:id/przychod', idParam, requirePerm('employees.manage'), wrap(async (req, res) => {
  const { d } = await load(req), v = (req.body || {}).kwota, kwota = v === '' || v == null ? null : Z.r2(V.num(v, 0, 100000000, 'Przychód'));
  await P.setIncome(pool, d.kind, d.id, kwota);
  await audit(req, 'protokol.przychod', { resource: P.KINDS[d.kind], resourceId: d.id, details: { zlecenie: d.zlecenie, wpisano: kwota != null } });
  res.json(await P.finance(pool, d));
}));

module.exports = r;
