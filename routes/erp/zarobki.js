'use strict';
// Zarobki: „Moje zarobki” (monter, serwisant – tylko własne) i Zespół → Zarobki (administrator: stawki, inne prace, zestawienie).
// Reguły obliczeń: lib/zarobki.js. Kwoty są danymi płacowymi – rejestr zdarzeń zapisuje je bez wartości.
const express = require('express');
const crypto = require('crypto');
const { pool } = require('../../db');
const { audit } = require('../../lib/audit');
const { notify } = require('../../lib/notify');
const { requirePerm } = require('../../lib/rbac');
const { tx } = require('../../lib/erp/stock');
const { wrap, bad, idParam, V, checkFresh } = require('../_util');
const { plToday } = require('../../lib/dzis');
const Z = require('../../lib/zarobki');

const r = express.Router();
const own = requirePerm('earnings.own'), mgr = requirePerm('employees.manage');
const MAX = 100000, OWN_BACK = 62;

function month(req) {
  const m = String(req.query.miesiac || plToday().slice(0, 7));
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) throw bad(400, 'Miesiąc: nieprawidłowa wartość.');
  const [y, n] = m.split('-').map(Number);
  return { miesiac: m, from: m + '-01', to: n === 12 ? `${y + 1}-01-01` : `${y}-${String(n + 1).padStart(2, '0')}-01` };
}
const money = (v, name) => v === '' || v == null ? null : Z.r2(V.num(v, 0, MAX, name));
async function person(id, by) {
  const p = (by || (await Z.people()).by).get(id);
  if (!p) throw bad(404, 'Nie znaleziono pracownika.');
  return p;
}
async function report(p, by, m, cfg, list) {
  const st = await Z.rates(p), now = Z.rateAt(st.wersje, plToday());
  return { osoba: { id: p.id, name: p.name }, miesiac: m.miesiac, podzial: cfg.podzial, stawki: now, ...Z.settle(p, st.wersje, list || await Z.works(m.from, m.to), by, cfg) };
}

// ---------- pracownik ----------
r.get('/zarobki/moje', own, wrap(async (req, res) => {
  const m = month(req), { by } = await Z.people();
  const d = await report(await person(req.user.id, by), by, m, await Z.config());
  res.json({ ...d, pozycje: d.pozycje.map(({ osoby, ...x }) => x), back_days: OWN_BACK });
}));
// Dziś i bieżący miesiąc – pasek nad „Moimi montażami”, „Moimi serwisami” i zadaniami.
r.get('/zarobki/moje/skrot', own, wrap(async (req, res) => {
  const m = month({ query: {} }), { by } = await Z.people(), today = plToday();
  const d = await report(await person(req.user.id, by), by, m, await Z.config()), done = d.pozycje.filter(x => !x.czeka), now = done.filter(x => x.data === today);
  res.json({ dzis: { kwota: Z.r2(now.reduce((s, x) => s + (x.kwota || 0), 0)), prace: now.length }, miesiac: { kwota: d.razem, prace: done.length }, braki: done.some(x => x.brak) });
}));

function jobFields(b) {
  const o = { nazwa: V.str(b.nazwa, 120, true, 'Rodzaj pracy'), ilosc: Z.r2(V.num(b.ilosc, 0.01, 10000, 'Ilość', 1)), data: V.date(b.data, 'Dzień', true), opis: V.str(b.opis, 500) };
  if (o.data > plToday()) throw bad(400, 'Dzień wykonania nie może być w przyszłości.');
  if (b.stawka === '' || b.stawka == null) throw bad(400, 'Stawka: pole wymagane.');
  o.stawka = Z.r2(V.num(b.stawka, 0, MAX, 'Stawka'));
  return o;
}
const saveJob = (c, v) => c.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [Z.JOB + v.id, JSON.stringify(v)]);
const lockJob = async (c, id) => {
  const v = ((await c.query('SELECT value FROM system_settings WHERE key = $1 FOR UPDATE', [Z.JOB + id])).rows[0] || {}).value;
  if (!v) throw bad(404, 'Nie znaleziono wpisu.');
  return v;
};
// Zgłoszenie innej pracy: czeka na potwierdzenie administratora, do tego czasu nie wchodzi do sumy.
r.post('/zarobki/moje/prace', own, wrap(async (req, res) => {
  const p = await person(req.user.id), o = jobFields(req.body || {});
  if ((new Date(plToday()) - new Date(o.data)) / 864e5 > OWN_BACK) throw bad(400, `Pracę można zgłosić najwyżej ${OWN_BACK} dni wstecz. Starsze wpisuje administrator.`);
  const v = { id: crypto.randomUUID(), osoba: p.id, ...o, stan: 'czeka', dodal: req.user.id, dodano: new Date().toISOString() };
  await saveJob(pool, v);
  await audit(req, 'zarobki.praca_zgloszenie', { resource: 'zarobki', resourceId: v.id, details: { praca: v.nazwa, dzien: v.data } });
  const admins = (await pool.query(`SELECT id FROM users WHERE is_active AND role = ANY('{administrator,wlasciciel}') AND id <> $1`, [req.user.id])).rows.map(x => x.id);
  await notify(admins, { kind: 'zarobki.praca', title: `Inna praca do potwierdzenia: ${p.name}`, body: `${v.nazwa} · ${v.data.split('-').reverse().join('.')}`, link: '/pracownicy?tab=zarobki', dedup: 'zarobki:' + v.id });
  res.status(201).json(v);
}));
r.delete('/zarobki/moje/prace/:id', idParam, own, wrap(async (req, res) => {
  const p = await person(req.user.id);
  await tx(async c => {
    const v = await lockJob(c, req.params.id);
    if (v.osoba !== p.id && v.osoba !== req.user.id) throw bad(404, 'Nie znaleziono wpisu.');
    if (v.stan === 'potwierdzona') throw bad(409, 'Praca jest już potwierdzona. Zmienić ją może administrator.');
    await c.query('DELETE FROM system_settings WHERE key = $1', [Z.JOB + v.id]);
    await audit(req, 'zarobki.praca_wycofanie', { resource: 'zarobki', resourceId: v.id, details: { praca: v.nazwa }, client: c });
  });
  res.json({ ok: true });
}));

// ---------- administrator ----------
r.get('/zarobki', mgr, wrap(async (req, res) => {
  const m = month(req), [{ list, by }, cfg, works] = await Promise.all([Z.people(), Z.config(), Z.works(m.from, m.to)]);
  const st = new Map((await pool.query(`SELECT key, value FROM system_settings WHERE key LIKE '${Z.RATE}%'`)).rows.map(x => [x.key.slice(Z.RATE.length), x.value.wersje || []]));
  const rows = list.map(p => {
    const wersje = st.get(p.wid) || st.get(p.uid) || [], s = Z.settle(p, wersje, works, by, cfg);
    return { id: p.id, name: p.name, on: p.on, teren: p.is_monter || p.is_serwisant, ma_stawki: !!wersje.length, prace: s.pozycje.length, sumy: s.sumy, razem: s.razem, czeka: s.czeka, braki: s.braki };
  }).filter(x => x.prace || (x.on && (x.teren || x.ma_stawki))).sort((a, b) => b.razem - a.razem || a.name.localeCompare(b.name, 'pl'));
  const wait = (await pool.query(`SELECT value FROM system_settings WHERE key LIKE '${Z.JOB}%' AND value->>'stan' = 'czeka' ORDER BY value->>'data'`)).rows.map(x => ({ ...x.value, name: (by.get(x.value.osoba) || {}).name || '–' }));
  res.json({ miesiac: m.miesiac, podzial: cfg.podzial, rows, razem: Z.r2(rows.reduce((s, x) => s + x.razem, 0)), do_potwierdzenia: wait });
}));
r.put('/zarobki/ustawienia', mgr, wrap(async (req, res) => {
  const v = { podzial: V.oneOf((req.body || {}).podzial, ['rowno', 'calosc'], 'Wspólny montaż') };
  await Z.saveConfig(v);
  await audit(req, 'zarobki.ustawienia', { resource: 'zarobki', details: v });
  res.json(v);
}));
r.get('/zarobki/osoba/:id', idParam, mgr, wrap(async (req, res) => {
  const m = month(req), { by } = await Z.people();
  res.json({ ...await report(await person(req.params.id, by), by, m, await Z.config()), ludzie: await Z.crew([]) });
}));
// Poprawka, kto wykonał budynek / montaż / serwis / odczyt.
r.put('/zarobki/kto/:id', idParam, mgr, wrap(async (req, res) => {
  const id = req.params.id;
  const x = (await pool.query(`SELECT x.number || ' · ' || d.building AS n FROM installation_buildings_done d JOIN installations x ON x.id = d.installation_id WHERE d.id = $1 AND d.cancelled_at IS NULL
    UNION ALL SELECT number FROM installations WHERE id = $1 UNION ALL SELECT number FROM service_orders WHERE id = $1 UNION ALL SELECT 'odczyt' FROM readings WHERE id = $1 AND cancelled_at IS NULL
    UNION ALL SELECT title FROM tasks WHERE id = $1 AND status = 'zakonczone'`, [id])).rows[0];
  if (!x) throw bad(404, 'Nie znaleziono pracy.');
  const osoby = await tx(async c => {
    const who = await Z.setWho(c, id, (req.body || {}).osoby || []);
    await audit(req, 'zarobki.kto', { resource: 'zarobki', resourceId: id, details: { praca: x.n, kto: who.map(p => p.name).join(', ') }, client: c });
    return who.map(p => p.id);
  });
  res.json({ osoby });
}));
r.get('/zarobki/stawki/:id', idParam, mgr, wrap(async (req, res) => res.json(await Z.rates(await person(req.params.id)))));
r.put('/zarobki/stawki/:id', idParam, mgr, wrap(async (req, res) => {
  const b = req.body || {}, p = await person(req.params.id), mont = money(b.montaz, 'Stawka za montaż');
  const inne = (Array.isArray(b.inne) ? b.inne : []).slice(0, 50).map(x => ({ nazwa: V.str(x && x.nazwa, 120, true, 'Inna praca – nazwa'), stawka: money(x.stawka, 'Inna praca – stawka') }));
  if (inne.some(x => x.stawka == null)) throw bad(400, 'Inna praca: podaj stawkę.');
  if (new Set(inne.map(x => x.nazwa.toLowerCase())).size < inne.length) throw bad(400, 'Inne prace: każda nazwa może być tylko raz.');
  const v = { montaz: mont == null ? null : { kwota: mont, za: V.oneOf(b.montaz_za, ['budynek', 'urzadzenie'], 'Montaż – za co', 'budynek') }, serwis: money(b.serwis, 'Stawka za serwis'), odczyt: money(b.odczyt, 'Stawka za odczyt'), inne };
  const od = V.date(b.od, 'Obowiązuje od');   // bez daty: od początku, zamiast wszystkich poprzednich
  await tx(async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [Z.RATE + p.id]);
    const cur = await Z.rates(p, c);
    if (cur.updated_at || b.updated_at) { if (!b.updated_at || !cur.updated_at) throw bad(409, 'Ktoś inny zmienił te stawki po otwarciu formularza. Zamknij okno i spróbuj ponownie.'); checkFresh(cur.updated_at, b.updated_at); }
    await Z.saveRates(c, p, v, od, req.user.id);
    await audit(req, 'zarobki.stawki', { resource: 'zarobki', resourceId: p.id, details: { pracownik: p.name, od: od || 'od początku' }, client: c });
  });
  res.json(await Z.rates(p));
}));
r.post('/zarobki/osoba/:id/prace', idParam, mgr, wrap(async (req, res) => {
  const p = await person(req.params.id), v = { id: crypto.randomUUID(), osoba: p.id, ...jobFields(req.body || {}), stan: 'potwierdzona', dodal: req.user.id, dodano: new Date().toISOString() };
  await saveJob(pool, v);
  await audit(req, 'zarobki.praca', { resource: 'zarobki', resourceId: v.id, details: { pracownik: p.name, praca: v.nazwa, dzien: v.data } });
  res.status(201).json(v);
}));
// Zapis administratora (poprawka albo samo potwierdzenie) zatwierdza zgłoszoną pracę.
r.put('/zarobki/prace/:id', idParam, mgr, wrap(async (req, res) => {
  const out = await tx(async c => {
    const old = await lockJob(c, req.params.id), v = { ...old, ...jobFields({ ...old, ...(req.body || {}) }), stan: 'potwierdzona' };
    await saveJob(c, v);
    await audit(req, 'zarobki.praca_potwierdzenie', { resource: 'zarobki', resourceId: v.id, details: { praca: v.nazwa, dzien: v.data }, client: c });
    if (old.stan === 'czeka' && old.dodal !== req.user.id) await notify([old.dodal], { kind: 'zarobki.praca', title: `Potwierdzono: ${v.nazwa}`, body: 'Praca jest doliczona do Twoich zarobków.', link: '/moje-zarobki', dedup: 'zarobki:ok:' + v.id }, { client: c });
    return v;
  });
  res.json(out);
}));
r.delete('/zarobki/prace/:id', idParam, mgr, wrap(async (req, res) => {
  await tx(async c => {
    const v = await lockJob(c, req.params.id);
    await c.query('DELETE FROM system_settings WHERE key = $1', [Z.JOB + v.id]);
    await audit(req, 'zarobki.praca_usuniecie', { resource: 'zarobki', resourceId: v.id, details: { praca: v.nazwa, dzien: v.data, stan: v.stan }, client: c });
    if (v.stan === 'czeka' && v.dodal !== req.user.id) await notify([v.dodal], { kind: 'zarobki.praca', title: `Odrzucono: ${v.nazwa}`, body: 'W razie pytań napisz do administratora.', link: '/moje-zarobki', dedup: 'zarobki:nie:' + v.id }, { client: c });
  });
  res.json({ ok: true });
}));

module.exports = r;
