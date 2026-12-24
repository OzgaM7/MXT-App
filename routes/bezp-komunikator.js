'use strict';
// Strefa bezpieczeństwa → Komunikator. Administrator widzi stan szyfrowania, urządzenia i kanały firmowe – nigdy treść rozmów
// ani listy i nazw rozmów prywatnych (tylko ich liczbę). Dodawanie osób do kanału firmowego jest jawne: pokazuje je wpis w rozmowie.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const { wrap, bad, idParam } = require('./_util');
const D = require('../lib/bezp/dostep'), H = require('../lib/bezp/konta'), A = require('../lib/bezp/alerty');
const W = require('../lib/czat/wspolne'), K = require('../lib/czat/kanaly'), ws = require('../lib/czat/ws');
const { NAME } = W;

const r = express.Router(), zone = requirePerm('security.audit');
const confirmed = (req, res, next) => req.user.reauth ? next() : res.status(403).json({ error: 'Potwierdź, że to Ty.', code: 'potwierdz' });

r.get('/', zone, wrap(async (req, res) => {
  await K.sync(5000);
  const one = async (q, p) => (await pool.query(q, p)).rows[0], rows = async (q, p) => (await pool.query(q, p)).rows;
  const [s, st, osoby, urz, kan, zd] = [await W.settings(), ...await Promise.all([
    one(`SELECT (SELECT count(*)::int FROM chat_events WHERE typ <> 'system' AND tresc IS NOT NULL) AS szyfrowane, (SELECT count(*)::int FROM chat_events WHERE typ <> 'system' AND tresc IS NOT NULL AND tresc->>'algorithm' IS DISTINCT FROM 'm.megolm.v1.aes-sha2') AS jawne,
      (SELECT count(*)::int FROM chat_messages) AS starsze, (SELECT count(*)::int FROM chat_messages WHERE body NOT LIKE 'enc1:%') AS starsze_jawne, (SELECT count(*)::int FROM chat_files WHERE dla IS NULL) AS pliki, (SELECT coalesce(sum(size), 0)::bigint FROM chat_files) AS pliki_b,
      (SELECT count(*)::int FROM chat_rooms c WHERE strefa = 'prywatna' AND (EXISTS (SELECT 1 FROM chat_events e WHERE e.room_id = c.id) OR EXISTS (SELECT 1 FROM chat_messages m WHERE m.room_id = c.id) OR c.kind = 'grupa')) AS prywatne`),
    rows(`SELECT u.id, ${NAME} AS name, u.login, u.is_owner, u.role, EXISTS (SELECT 1 FROM chat_identity i WHERE i.user_id = u.id) AS e2e, EXISTS (SELECT 1 FROM chat_recovery i WHERE i.user_id = u.id) AS kod, (SELECT count(*)::int FROM chat_devices d WHERE d.user_id = u.id AND d.potwierdzone) AS urzadzenia,
      (SELECT max(d.last_seen_at) FROM chat_devices d WHERE d.user_id = u.id) AS ostatnio, p.blocked_at AS zablokowana, coalesce(p.bez_plikow, false) AS bez_plikow FROM users u LEFT JOIN chat_prefs p ON p.user_id = u.id WHERE u.is_active ORDER BY u.is_owner DESC, 2`),
    rows(`SELECT d.device_id AS id, d.user_id AS osoba_id, ${NAME} AS osoba, d.label, d.kind, d.potwierdzone, d.created_at, d.last_seen_at, x.ip FROM chat_devices d JOIN users u ON u.id = d.user_id LEFT JOIN user_devices x ON x.id = d.user_device_id WHERE d.keys IS NOT NULL ORDER BY d.last_seen_at DESC LIMIT 300`),
    rows(`SELECT c.id, c.name, split_part(c.auto_key, ':', 1) AS auto, c.pisza, c.znikanie_s, c.archived_at, c.archived_why, (SELECT max(e.created_at) FROM chat_events e WHERE e.room_id = c.id AND e.typ = 'wiadomosc') AS ostatnia, (SELECT count(*)::int FROM chat_events e WHERE e.room_id = c.id AND e.typ = 'wiadomosc') AS wiadomosci,
      (SELECT json_agg(json_build_object('id', u.id, 'name', ${NAME}, 'wlasciciel', u.is_owner, 'staly', (${D.FULL_SQL}), 'auto', m.zrodlo = 'auto') ORDER BY u.is_owner DESC, ${NAME}) FROM chat_room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = c.id) AS osoby
      FROM chat_rooms c WHERE c.strefa = 'firmowa' ORDER BY c.archived_at IS NOT NULL, c.auto_key LIKE '%:%', c.name`),
    rows(`SELECT id, ts, actor_label, action, status, details FROM audit_logs WHERE action LIKE 'czat.%' ORDER BY id DESC LIMIT 40`)])];
  res.json({ ustawienia: s, domyslne: W.DEFAULTS, limity: W.LIMITS, pelne: D.full(req.user), szyfrowanie: { ...st, pliki_b: Number(st.pliki_b), protokol: 'Olm / Megolm', biblioteka: 'matrix-sdk-crypto ' + require('../lib/krypto').VERSION }, na_zywo: ws.count(), osoby, urzadzenia: urz, kanaly: kan, zdarzenia: zd });
}));

r.put('/ustawienia', zone, confirmed, wrap(async (req, res) => {
  const b = req.body || {}, old = await W.settings(), v = { ...old };
  for (const k of ['wylaczony', 'pliki', 'glosowe']) if (typeof b[k] === 'boolean') v[k] = b[k];
  if (b.grupy_prywatne !== undefined) { if (!['wszyscy', 'admin'].includes(b.grupy_prywatne)) throw bad(400, 'Nieprawidłowe ustawienie.'); v.grupy_prywatne = b.grupy_prywatne; }
  for (const [k, [min, max]] of Object.entries(W.LIMITS)) if (b[k] !== undefined) { const n = Number(b[k]); if (!Number.isInteger(n) || n < min || n > max) throw bad(400, `Podaj liczbę od ${min} do ${max}.`); v[k] = n; }
  // Trwałe kasowanie historii i wyłączenie komunikatora: tylko właściciel lub pełne uprawnienia.
  if ((v.firmowe_mies !== old.firmowe_mies || v.prywatne_dni !== old.prywatne_dni || v.wylaczony !== old.wylaczony) && !D.full(req.user)) throw bad(403, 'To ustawienie zmienia właściciel.');
  const zmiany = Object.fromEntries(Object.keys(v).filter(k => v[k] !== old[k]).map(k => [k, v[k]])); if (!Object.keys(zmiany).length) return res.json({ ok: true });
  await W.saveSettings(v, req.user.id); await audit(req, 'czat.ustawienia', { details: zmiany });
  if ('wylaczony' in zmiany) { if (v.wylaczony) ws.close(); await A.raise({ kind: 'czat_wylaczony', level: v.wylaczony ? 'uwaga' : 'info', title: `Komunikator ${v.wylaczony ? 'wyłączony' : 'włączony ponownie'}: ${W.who(req.user)}` }); }
  res.json({ ok: true });
}));
const osoba = async (req, id) => { const u = (await pool.query('SELECT id, login, role, is_owner FROM users WHERE id = $1', [id])).rows[0]; if (!u) throw bad(404, 'Nie znaleziono osoby.'); H.assertManage(req.user, u); return u; };
r.post('/osoby/:id', zone, idParam, wrap(async (req, res) => {
  const u = await osoba(req, req.params.id), b = req.body || {};
  if (u.is_owner && b.blokada) throw bad(400, 'Właściciela nie można zablokować.'); if (u.id === req.user.id && b.blokada) throw bad(400, 'Nie możesz zablokować siebie.');
  await pool.query('INSERT INTO chat_prefs (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [u.id]);
  if (typeof b.blokada === 'boolean') { await pool.query('UPDATE chat_prefs SET blocked_at = CASE WHEN $2 THEN now() END, blocked_by = CASE WHEN $2 THEN $3::uuid END WHERE user_id = $1', [u.id, b.blokada, req.user.id]); if (b.blokada) ws.close([u.id]); await K.sync(); }
  if (typeof b.bez_plikow === 'boolean') await pool.query('UPDATE chat_prefs SET bez_plikow = $2 WHERE user_id = $1', [u.id, b.bez_plikow]);
  await audit(req, typeof b.blokada === 'boolean' ? (b.blokada ? 'czat.blokada_osoby' : 'czat.odblokowanie_osoby') : 'czat.pliki_osoby', { resource: 'users', resourceId: u.id, details: { konto: u.login, ...(typeof b.bez_plikow === 'boolean' ? { bez_plikow: b.bez_plikow } : {}) } });
  res.json({ ok: true });
}));
r.delete('/urzadzenia/:id/:dev', zone, idParam, wrap(async (req, res) => {
  const u = await osoba(req, req.params.id), d = await W.dropDevice(u.id, String(req.params.dev)); if (!d) throw bad(404, 'Nie znaleziono urządzenia.');
  await audit(req, 'czat.urzadzenie_usuniecie', { resource: 'users', resourceId: u.id, details: { konto: u.login, urzadzenie: d.label } });
  ws.signal(await W.peers(u.id), { t: 'k' }); res.json({ ok: true });
}));
// Kanał firmowy: archiwum, skład, kto pisze. Każda zmiana zostawia widoczny wpis w rozmowie.
r.post('/kanaly/:id', zone, idParam, wrap(async (req, res) => {
  const x = (await pool.query(`SELECT * FROM chat_rooms WHERE id = $1 AND strefa = 'firmowa'`, [req.params.id])).rows[0], b = req.body || {}; if (!x) throw bad(404, 'Nie znaleziono kanału.');
  const who = W.who(req.user), names = async ids => (await pool.query(`SELECT ${NAME} AS n FROM users u WHERE u.id = ANY($1::uuid[]) ORDER BY 1`, [ids])).rows.map(y => y.n);
  const ids = l => [...new Set((Array.isArray(l) ? l : []).map(String).filter(i => W.UUID.test(i)))], add = (await pool.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) AND is_active AND NOT EXISTS (SELECT 1 FROM chat_room_members m WHERE m.user_id = users.id AND m.room_id = $2)', [ids(b.dodaj), x.id])).rows.map(y => y.id), rem = ids(b.usun);
  if (rem.length && (await pool.query(`SELECT 1 FROM users u WHERE u.id = ANY($1::uuid[]) AND ${D.FULL_SQL}`, [rem])).rows[0]) throw bad(403, 'Właściciel jest uczestnikiem wszystkich rozmów firmowych i nie można go usunąć.');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (typeof b.archiwum === 'boolean' && b.archiwum !== !!x.archived_at) {
      if (['ogloszenia', 'ogolny', 'zarzad'].includes(x.auto_key)) throw bad(400, 'Tego kanału nie można zarchiwizować.');
      await c.query(b.archiwum ? `UPDATE chat_rooms SET archived_at = now(), archived_by = $2, archived_why = 'reczne', reopened_at = NULL WHERE id = $1` : `UPDATE chat_rooms SET archived_at = NULL, archived_by = $2, archived_why = '', reopened_at = now() WHERE id = $1`, [x.id, req.user.id]);
      await W.system(c, x.id, { co: b.archiwum ? 'archiwum' : 'otwarcie', przez: who });
    }
    if (typeof b.tylko_admin === 'boolean') { if (x.auto_key === 'ogloszenia') throw bad(400, 'Ogłoszenia publikują tylko administratorzy.'); await c.query('UPDATE chat_rooms SET pisza = $2 WHERE id = $1', [x.id, b.tylko_admin ? 'admin' : 'wszyscy']); }
    if (add.length) { await K.join(c, x.id, add, { by: req.user.id }); await c.query('DELETE FROM chat_room_excluded WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, add]); await W.system(c, x.id, { co: 'dodano', kto: await names(add), przez: who }); }
    if (rem.length) {
      await c.query('DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, rem]);
      if (x.auto_key) await c.query('INSERT INTO chat_room_excluded (room_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [x.id, rem]);
      await W.system(c, x.id, { co: 'usunieto', kto: await names(rem), przez: who });
    }
    await audit(req, 'czat.kanal_zmiana', { resource: 'chat_rooms', resourceId: x.id, details: { nazwa: x.name, ...(typeof b.archiwum === 'boolean' ? { archiwum: b.archiwum } : {}), ...(typeof b.tylko_admin === 'boolean' ? { pisze_tylko_admin: b.tylko_admin } : {}), dodano: add.length, usunieto: rem.length }, client: c });
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  ws.signal([...(await pool.query('SELECT user_id FROM chat_room_members WHERE room_id = $1', [x.id])).rows.map(y => y.user_id), ...rem], { t: 'l', r: x.id }); res.json({ ok: true });
}));
module.exports = r;
