'use strict';
// Komunikator: rozmowy prywatne (1:1, grupy) i firmowe (kanały działów, projektów i zleceń). Wszystkie nowe wiadomości i pliki
// są szyfrowane end-to-end na urządzeniu nadawcy (public/e2e.js) – serwer przyjmuje wyłącznie szyfrogramy, a baza odrzuca treść jawną.
// Rozmowę widzą tylko jej uczestnicy. W rozmowach firmowych właściciel jest zawsze jawnym uczestnikiem; do prywatnych nikt nie jest dopisywany.
// Wiadomości sprzed wprowadzenia E2EE (chat_messages, szyfrowane kluczem serwera) są tylko do odczytu – GET /pokoje/:id/starsze.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, can, ROLES } = require('../lib/rbac');
const { notify } = require('../lib/notify');
const Old = require('../lib/czat-szyfr'), presence = require('../lib/obecnosc');
const W = require('../lib/czat/wspolne'), K = require('../lib/czat/kanaly'), ws = require('../lib/czat/ws'), D = require('../lib/bezp/dostep'), A = require('../lib/bezp/alerty');
const { wrap, bad } = require('./_util');
const { UUID, err, NAME, who } = W;

const r = express.Router();
const use = requirePerm('chat.use');
const tx = async fn => { const c = await pool.connect(); try { await c.query('BEGIN'); const x = await fn(c); await c.query('COMMIT'); return x; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); } };
const membersOf = async (id, c = pool) => (await c.query('SELECT user_id FROM chat_room_members WHERE room_id = $1', [id])).rows.map(x => x.user_id);
const poke = async (id, m = { t: 'r', r: id }) => ws.signal(await membersOf(id), m);
const numId = v => { if (!/^\d{1,18}$/.test(String(v))) throw bad(400, 'Nieprawidłowy identyfikator.'); return String(v); };

// Kto jest teraz w aplikacji (Zespół) – bez osób, które ukryły swoją aktywność. Działa także przy wyłączonym komunikatorze.
r.get('/online', use, wrap(async (req, res) => res.json({ ids: await presence.visibleIds() })));

// Awaryjne wyłączenie i blokada osoby (Strefa bezpieczeństwa → Komunikator).
async function gate(req, res, next) {
  try {
    const s = await W.settings(); req.czat = s;
    if (s.wylaczony) return res.status(503).json({ error: 'Komunikator jest wyłączony przez administratora.', code: 'czat_wylaczony' });
    const p = (await pool.query('SELECT * FROM chat_prefs WHERE user_id = $1', [req.user.id])).rows[0] || { potwierdzenia: true, aktywnosc: true, ukryj_nadawce: false, blokada_min: 5 };
    if (p.blocked_at) return res.status(403).json({ error: 'Administrator wstrzymał Ci dostęp do komunikatora.', code: 'czat_zablokowany' });
    req.prefs = p; next();
  } catch (e) { next(e); }
}

// ---------- licznik w górnym pasku ----------
const unreadSql = `(SELECT count(*)::int FROM chat_events e WHERE e.room_id = c.id AND e.typ = 'wiadomosc' AND e.id > greatest(m.last_id, m.od_id) AND e.sender_id <> $1 AND e.deleted_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now()))`;
// Nieprzeczytane sprzed E2EE.
const oldUnreadSql = `(CASE WHEN c.kind = 'para' THEN (SELECT count(*)::int FROM chat_messages x WHERE x.recipient_id = $1 AND x.read_at IS NULL AND x.sender_id::text = ANY(string_to_array(c.pair_key, ':')))
  WHEN c.auto_key = 'ogloszenia' THEN (SELECT count(*)::int FROM chat_messages x JOIN users me ON me.id = $1 WHERE x.recipient_id IS NULL AND x.room_id IS NULL AND x.sender_id <> $1 AND x.created_at >= me.created_at
    AND NOT EXISTS (SELECT 1 FROM chat_broadcast_reads b WHERE b.message_id = x.id AND b.user_id = $1))
  WHEN m.od_id > 0 THEN 0 ELSE (SELECT count(*)::int FROM chat_messages x WHERE x.room_id = c.id AND x.sender_id <> $1
    AND x.created_at > coalesce((SELECT rr.last_read_at FROM chat_room_reads rr WHERE rr.room_id = c.id AND rr.user_id = $1), m.joined_at)) END)`;
r.get('/nieprzeczytane', use, wrap(async (req, res) => {
  if ((await W.settings()).wylaczony) return res.json({ razem: 0, wylaczony: true });
  const q = await pool.query(`SELECT coalesce(sum(${unreadSql} + ${oldUnreadSql}), 0)::int AS n FROM chat_rooms c JOIN chat_room_members m ON m.room_id = c.id AND m.user_id = $1
    WHERE m.wyciszona_do IS NULL OR m.wyciszona_do < now()`, [req.user.id]);
  res.json({ razem: q.rows[0].n });
}));

r.use(use, gate);
r.use('/e2e', require('./czat-e2e'));

// ---------- zdarzenia ----------
const LIVE_EV = `e.deleted_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())`;
const COLS = `e.id, e.sender_id AS od, e.device_id, e.typ, e.target_id AS cel, e.txn, e.tresc, e.meta, e.wazna, e.raz, e.pliki, e.pinned_at AS przypieta, e.created_at AS at, e.expires_at AS wygasa, e.deleted_at AS usunieta, e.rev,
  CASE WHEN e.raz THEN (SELECT jsonb_agg(o.user_id) FROM chat_file_opens o JOIN chat_files f ON f.id = o.file_id WHERE f.event_id = e.id) END AS otwarli`;
const ev = x => { const y = { ...x, id: Number(x.id), cel: x.cel && Number(x.cel), rev: Number(x.rev) }; for (const k of Object.keys(y)) if (y[k] == null || y[k] === false) delete y[k]; return y; };
const NOT_EXPIRED = '(e.expires_at IS NULL OR e.expires_at > now())';

// ---------- lista rozmów ----------
r.get('/', wrap(async (req, res) => {
  const me = req.user.id; await K.sync(15000);
  const [rooms, people] = await Promise.all([pool.query(`
    SELECT c.id, c.strefa, c.kind, c.name, c.auto_key, c.pair_key, c.pisza, c.znikanie_s, c.archived_at, m.role AS my_role, m.przypieta_at, m.wyciszona_do, ${unreadSql} + ${oldUnreadSql} AS unread,
      (SELECT count(*)::int FROM chat_room_members x WHERE x.room_id = c.id) AS members_n, to_jsonb(l) AS last, to_jsonb(ed) AS last_edit
    FROM chat_rooms c JOIN chat_room_members m ON m.room_id = c.id AND m.user_id = $1
    LEFT JOIN LATERAL (SELECT ${COLS} FROM chat_events e WHERE e.room_id = c.id AND e.id > m.od_id AND e.typ IN ('wiadomosc', 'system') AND ${NOT_EXPIRED} ORDER BY e.id DESC LIMIT 1) l ON true
    LEFT JOIN LATERAL (SELECT ${COLS} FROM chat_events e WHERE e.target_id = l.id AND e.typ = 'edycja' ORDER BY e.id DESC LIMIT 1) ed ON true`, [me]),
  pool.query(`SELECT u.id, ${NAME} AS name, u.login, u.role, u.is_owner, ${W.LIVE} AS live, EXISTS (SELECT 1 FROM chat_identity i WHERE i.user_id = u.id) AS e2e FROM users u WHERE u.is_active ORDER BY 2`)]);
  await presence.mark(people.rows);
  // Ostatnia starsza wiadomość, gdy w rozmowie nie ma jeszcze nowych.
  const out = [];
  for (const x of rooms.rows) {
    let old = null;
    if (!x.last) { old = (await legacy(x, me, 1))[0] || null; if (old) old = { at: old.created_at, od: old.sender_id, txt: old.body.slice(0, 140) }; }
    const peer = x.kind === 'para' ? x.pair_key.split(':').find(i => i !== me) : null;
    out.push({ id: x.id, strefa: x.strefa, kind: x.kind, name: x.name, auto: x.auto_key ? x.auto_key.split(':')[0] : null, peer, pisza: W.canWrite(x, req.user), zarzadza: W.canManage(x, req.user), znikanie_s: x.znikanie_s, archiwum: !!x.archived_at, osob: x.members_n,
      przypieta: !!x.przypieta_at, wyciszona: !!x.wyciszona_do && new Date(x.wyciszona_do) > new Date(), unread: x.unread, last: x.last ? ev(x.last) : null, last_edit: x.last_edit ? ev(x.last_edit) : null, old });
  }
  const s = req.czat, adm = can(req.user, 'chat.broadcast');
  res.json({ me: { id: me, name: who(req.user) }, prawa: { ogloszenia: adm, firmowe: W.manages(req.user), grupy: s.grupy_prywatne === 'wszyscy' || adm, pliki: s.pliki && !req.prefs.bez_plikow, glosowe: s.pliki && s.glosowe && !req.prefs.bez_plikow, plik_mb: s.plik_mb, usuwanie_min: s.usuwanie_min, moderuje: adm },
    moje: { potwierdzenia: req.prefs.potwierdzenia, aktywnosc: req.prefs.aktywnosc, ukryj_nadawce: req.prefs.ukryj_nadawce, pin: !!req.prefs.pin_hash, blokada_min: req.prefs.blokada_min },
    osoby: people.rows.map(p => ({ id: p.id, name: p.name, login: p.login, rola: p.is_owner ? 'Właściciel' : ROLES[p.role] || p.role, wlasciciel: p.is_owner || undefined, online: p.online && p.live, last_seen: p.last_seen, e2e: p.e2e, wylaczone: !p.live || undefined })), rozmowy: out });
}));

// ---------- starsze wiadomości (przed E2EE) – tylko odczyt ----------
async function legacy(x, me, limit = 200) {
  if (x.od_id > 0 && x.kind !== 'para') return [];
  const where = x.kind === 'para' ? ['m.recipient_id IS NOT NULL AND least(m.sender_id, m.recipient_id) = $1::uuid AND greatest(m.sender_id, m.recipient_id) = $2::uuid', x.pair_key.split(':')]
    : x.auto_key === 'ogloszenia' ? ['m.recipient_id IS NULL AND m.room_id IS NULL', []] : ['m.room_id = $1', [x.id]];
  const q = await pool.query(`SELECT * FROM (SELECT m.id, m.sender_id, ${NAME} AS sender_name, m.body, m.created_at FROM chat_messages m JOIN users u ON u.id = m.sender_id WHERE ${where[0]} ORDER BY m.created_at DESC, m.id DESC LIMIT ${+limit}) y ORDER BY created_at, id`, where[1]);
  return Old.decRows(q.rows);
}
r.get('/pokoje/:id/starsze', wrap(async (req, res) => {
  const me = req.user.id, x = await W.room(req.params.id, me), rows = await legacy(x, me);
  if (x.kind === 'para') await pool.query('UPDATE chat_messages SET read_at = now() WHERE recipient_id = $1 AND read_at IS NULL AND sender_id::text = ANY($2)', [me, x.pair_key.split(':')]);
  else if (x.auto_key === 'ogloszenia') await pool.query(`INSERT INTO chat_broadcast_reads (message_id, user_id) SELECT m.id, $1 FROM chat_messages m WHERE m.recipient_id IS NULL AND m.room_id IS NULL AND m.sender_id <> $1 ON CONFLICT DO NOTHING`, [me]);
  else await pool.query(`INSERT INTO chat_room_reads (room_id, user_id, last_read_at) VALUES ($1, $2, now()) ON CONFLICT (room_id, user_id) DO UPDATE SET last_read_at = now()`, [x.id, me]);
  res.json(rows);
}));

// ---------- rozmowa ----------
r.get('/pokoje/:id', wrap(async (req, res) => {
  const me = req.user.id; let x = await W.room(req.params.id, me);
  if (x.strefa === 'firmowa') { await K.sync(1000); x = await W.room(x.id, me); }
  const od = x.od_id, rev = req.query.rev === undefined ? null : numId(req.query.rev), przed = req.query.przed === undefined ? null : numId(req.query.przed);
  const maxRev = Number((await pool.query('SELECT coalesce(max(rev), 0) AS m FROM chat_events WHERE room_id = $1', [x.id])).rows[0].m);
  let list, more = false;
  if (rev !== null) list = (await pool.query(`SELECT ${COLS} FROM chat_events e WHERE e.room_id = $1 AND e.id > $2 AND e.rev > $3 AND ${NOT_EXPIRED} ORDER BY e.id LIMIT 1000`, [x.id, od, rev])).rows;
  else {
    const n = 60, flt = req.query.filtr === 'pliki' ? ' AND e.pliki' : req.query.filtr === 'przypiete' ? ' AND e.pinned_at IS NOT NULL' : req.query.filtr === 'wazne' ? ' AND e.wazna' : '';
    const top = (await pool.query(`SELECT ${COLS} FROM chat_events e WHERE e.room_id = $1 AND e.id > $2 AND ($3::bigint IS NULL OR e.id < $3) AND e.typ IN ('wiadomosc', 'system') AND ${NOT_EXPIRED}${flt} ORDER BY e.id DESC LIMIT ${n + 1}`, [x.id, od, przed])).rows;
    more = top.length > n; const page = top.slice(0, n);
    const rel = page.length ? (await pool.query(`SELECT ${COLS} FROM chat_events e WHERE e.target_id = ANY($1::bigint[]) ORDER BY e.id`, [page.map(e => e.id)])).rows : [];
    list = [...page.reverse(), ...rel];
  }
  const L = await W.layout(x.id), live = new Set(L.ids);
  const mem = (await pool.query(`SELECT u.id, ${NAME} AS name, u.role, u.is_owner, m.role AS member_role, m.zrodlo, m.last_id, m.read_at, coalesce(p.potwierdzenia, true) AS potw, EXISTS (SELECT 1 FROM chat_identity i WHERE i.user_id = u.id) AS e2e
    FROM chat_room_members m JOIN users u ON u.id = m.user_id LEFT JOIN chat_prefs p ON p.user_id = u.id WHERE m.room_id = $1 ORDER BY u.is_owner DESC, m.role = 'wlasciciel' DESC, 2`, [x.id])).rows;
  await presence.mark(mem);
  // Potwierdzenia odczytu: w rozmowach firmowych zawsze, w prywatnych – gdy obie strony ich nie wyłączyły.
  const show = m => x.strefa === 'firmowa' || (req.prefs.potwierdzenia && m.potw);
  res.json({
    pokoj: { id: x.id, strefa: x.strefa, kind: x.kind, name: x.name, auto: x.auto_key ? x.auto_key.split(':')[0] : null, peer: x.kind === 'para' ? x.pair_key.split(':').find(i => i !== me) : null, pisza: W.canWrite(x, req.user), tylko_admin: x.pisza === 'admin', zarzadza: W.canManage(x, req.user),
      my_role: x.my_role, znikanie_s: x.znikanie_s, archiwum: x.archived_at, last_id: Number(x.last_id) },
    uczestnicy: mem.map(m => ({ id: m.id, name: m.name, rola: m.is_owner ? 'Właściciel' : ROLES[m.role] || m.role, wlasciciel: m.is_owner || undefined, zalozyl: m.member_role === 'wlasciciel' || undefined, auto: m.zrodlo === 'auto' || undefined, online: m.online && live.has(m.id), last_seen: m.last_seen, e2e: m.e2e,
      nieaktywne: !live.has(m.id) || undefined, ...(show(m) ? { do: Number(m.last_id), kiedy: m.read_at } : {}) })),
    zdarzenia: list.map(ev), wiecej: more, rev: maxRev, uklad: L.uklad, odbiorcy: L.ids
  });
}));
r.get('/pokoje/:id/uklad', wrap(async (req, res) => {
  const x = await W.room(req.params.id, req.user.id);
  if (x.strefa === 'firmowa') { await K.sync(1000); await W.room(x.id, req.user.id); }
  const L = await W.layout(x.id); res.json({ uklad: L.uklad, odbiorcy: L.ids, strefa: x.strefa });
}));

// Rozmowa 1:1: tworzona przy pierwszym otwarciu, zawsze tylko dla dwóch osób.
r.post('/para', wrap(async (req, res) => {
  const me = req.user.id, id = String((req.body || {}).user_id || '').toLowerCase();
  if (!UUID.test(id)) throw bad(400, 'Nieprawidłowy odbiorca.');
  if (id === me) throw bad(400, 'Nie możesz pisać do siebie.');
  const u = (await pool.query('SELECT id FROM users WHERE id = $1', [id])).rows[0]; if (!u) throw bad(404, 'Nie znaleziono osoby.');
  const key = [me, id].sort().join(':');
  const x = await tx(async c => {
    await c.query(`INSERT INTO chat_rooms (kind, strefa, name, pair_key, created_by) VALUES ('para', 'prywatna', 'Rozmowa', $1, $2) ON CONFLICT DO NOTHING`, [key, me]);
    const y = (await c.query('SELECT id FROM chat_rooms WHERE pair_key = $1', [key])).rows[0];
    await c.query('INSERT INTO chat_room_members (room_id, user_id) VALUES ($1, $2), ($1, $3) ON CONFLICT DO NOTHING', [y.id, me, id]); return y;
  });
  res.status(201).json({ id: x.id });
}));

// ---------- wysyłanie: tylko szyfrogram ----------
const FIELDS = ['algorithm', 'ciphertext', 'device_id', 'sender_key', 'session_id'];
function cipher(t, dev) {
  if (!t || typeof t !== 'object' || Array.isArray(t) || t.algorithm !== 'm.megolm.v1.aes-sha2' || typeof t.ciphertext !== 'string' || !/^[A-Za-z0-9+/]{40,200000}$/.test(t.ciphertext)
    || Object.keys(t).some(k => !FIELDS.includes(k) || typeof t[k] !== 'string') || (t.session_id || '').length > 100 || (t.sender_key || '').length > 100) throw err(400, 'Wiadomość nie jest zaszyfrowana. Nic nie wysłano.', 'nieszyfrowana');
  if (t.device_id && t.device_id !== dev.device_id) throw err(400, 'Wiadomość pochodzi z innego urządzenia.', 'urzadzenie');
  return JSON.stringify(t);
}
r.post('/pokoje/:id/wiadomosci', wrap(async (req, res) => {
  const me = req.user.id, b = req.body || {}, dev = await require('./czat-e2e').device(req);
  let x = await W.room(req.params.id, me);
  if (x.strefa === 'firmowa') { await K.sync(); x = await W.room(x.id, me); }   // wysyłka: zawsze aktualny skład
  const typ = String(b.typ || 'wiadomosc'); if (!['wiadomosc', 'edycja', 'reakcja'].includes(typ)) throw bad(400, 'Nieznany rodzaj wiadomości.');
  if (x.archived_at) throw err(409, 'Rozmowa jest w archiwum.');
  if (!W.canWrite(x, req.user) && typ !== 'reakcja') throw err(403, 'W tym kanale piszą tylko administratorzy.');
  if (!UUID.test(String(b.txn || ''))) throw bad(400, 'Brak identyfikatora wiadomości.');
  const body = cipher(b.tresc, dev), files = [...new Set(Array.isArray(b.pliki) ? b.pliki.map(String) : [])];
  if (files.length > 10 || files.some(f => !UUID.test(f))) throw bad(400, 'Najwyżej 10 plików w wiadomości.');
  if (A.hit('czat:' + me, 60e3) > 90) throw err(429, 'Za dużo wiadomości naraz. Odczekaj chwilę.');
  const out = await tx(async c => {
    const dup = (await c.query(`SELECT ${COLS} FROM chat_events e WHERE e.sender_id = $1 AND e.txn = $2`, [me, b.txn])).rows[0]; if (dup) return { row: dup, dup: true };
    await c.query('SELECT 1 FROM chat_rooms WHERE id = $1 FOR UPDATE', [x.id]);
    const L = await W.layout(x.id, c);
    if (b.uklad !== L.uklad) throw err(409, 'Zmienił się skład rozmowy. Wiadomość zostanie zaszyfrowana ponownie.', 'uklad');
    let target = null;
    if (typ !== 'wiadomosc') {
      target = (await c.query(`SELECT e.* FROM chat_events e WHERE e.id = $1 AND e.room_id = $2 AND e.id > $3 AND e.typ = 'wiadomosc' AND ${LIVE_EV}`, [numId(b.cel), x.id, x.od_id])).rows[0];
      if (!target) throw err(404, 'Nie znaleziono wiadomości.');
      if (typ === 'edycja' && (target.sender_id !== me || target.raz)) throw err(403, 'Edytować można tylko własną wiadomość.');
      if (typ === 'reakcja') await c.query(`DELETE FROM chat_events WHERE target_id = $1 AND sender_id = $2 AND typ = 'reakcja'`, [target.id, me]);
      // Rozmowa prywatna: poprzednie wersje znikają. Firmowa: zostają w historii ustaleń.
      if (typ === 'edycja' && x.strefa === 'prywatna') {
        await c.query(`DELETE FROM chat_events WHERE target_id = $1 AND typ = 'edycja'`, [target.id]);
        await c.query(`UPDATE chat_events SET tresc = NULL, rev = nextval('chat_rev_seq') WHERE id = $1`, [target.id]);
      }
    } else if (files.length) {
      const n = (await c.query('SELECT count(*)::int AS n FROM chat_files WHERE id = ANY($1::uuid[]) AND room_id = $2 AND owner_id = $3 AND event_id IS NULL AND dla IS NULL', [files, x.id, me])).rows[0].n;
      if (n !== files.length) throw err(409, 'Plik nie jest już dostępny. Dodaj go ponownie.');
    }
    const raz = typ === 'wiadomosc' && b.raz === true && files.length > 0;
    const row = (await c.query(`INSERT INTO chat_events AS e (room_id, sender_id, device_id, typ, target_id, txn, tresc, wazna, raz, pliki, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $11::timestamptz IS NOT NULL THEN $11::timestamptz WHEN $12 > 0 AND $4 = 'wiadomosc' THEN now() + make_interval(secs => $12) END) RETURNING ${COLS}`,
    [x.id, me, dev.device_id, typ, target && target.id, b.txn, body, typ === 'wiadomosc' && b.wazna === true, raz, typ === 'wiadomosc' && files.length > 0, target && target.expires_at, x.znikanie_s])).rows[0];
    if (files.length && typ === 'wiadomosc') await c.query('UPDATE chat_files SET event_id = $1 WHERE id = ANY($2::uuid[])', [row.id, files]);
    if (typ === 'wiadomosc') { await c.query('UPDATE chat_room_members SET last_id = $3, read_at = now() WHERE room_id = $1 AND user_id = $2', [x.id, me, row.id]); await c.query('UPDATE chat_rooms SET updated_at = now() WHERE id = $1', [x.id]); }
    return { row, ids: L.ids };
  });
  if (!out.dup) { poke(x.id).catch(() => {}); if (typ === 'wiadomosc') tell(x, req.user, out).catch(e => console.error('czat – powiadomienie:', e.message)); }
  res.status(201).json(ev(out.row));
}));
// Powiadomienie bez treści (serwer jej nie zna). Jedno na serię nieprzeczytanych; ważna wiadomość powiadamia zawsze.
async function tell(x, from, { row, ids }) {
  const q = (await pool.query(`SELECT m.user_id, coalesce(p.ukryj_nadawce, false) AS ukryj FROM chat_room_members m LEFT JOIN chat_prefs p ON p.user_id = m.user_id
    WHERE m.room_id = $1 AND m.user_id <> $2 AND m.user_id = ANY($3::uuid[]) AND (m.wyciszona_do IS NULL OR m.wyciszona_do < now())
      AND ($5 OR NOT EXISTS (SELECT 1 FROM chat_events e WHERE e.room_id = $1 AND e.typ = 'wiadomosc' AND e.id <> $4 AND e.sender_id <> m.user_id AND e.id > greatest(m.last_id, m.od_id) AND e.deleted_at IS NULL))`, [x.id, from.id, ids, row.id, row.wazna || x.auto_key === 'ogloszenia'])).rows;
  const title = x.auto_key === 'ogloszenia' ? 'Nowe ogłoszenie' : x.kind === 'para' ? `Wiadomość od: ${who(from)}` : `${x.name}: ${row.wazna ? 'ważna' : 'nowa'} wiadomość`;
  const kind = x.auto_key === 'ogloszenia' ? 'czat.komunikat' : x.kind === 'para' ? 'czat.wiadomosc' : 'czat.grupa', link = '/komunikacja?r=' + x.id;
  await notify(q.filter(m => !m.ukryj).map(m => m.user_id), { kind, title, body: x.kind === 'para' ? 'Otwórz Komunikator, aby przeczytać.' : `Od: ${who(from)}`, link });
  await notify(q.filter(m => m.ukryj).map(m => m.user_id), { kind, title: 'Nowa wiadomość', body: 'Otwórz Komunikator, aby przeczytać.', link });
}

r.post('/pokoje/:id/przeczytane', wrap(async (req, res) => {
  const me = req.user.id, x = await W.room(req.params.id, me), id = numId((req.body || {}).id);
  const q = await pool.query('UPDATE chat_room_members SET last_id = least($3::bigint, (SELECT coalesce(max(id), 0) FROM chat_events WHERE room_id = $1)), read_at = now() WHERE room_id = $1 AND user_id = $2 AND last_id < $3::bigint', [x.id, me, id]);
  await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND link = $2 AND read_at IS NULL', [me, '/komunikacja?r=' + x.id]);
  if (q.rowCount) poke(x.id, { t: 'o', r: x.id }).catch(() => {});
  res.json({ ok: true });
}));

// Oznaczenie jako ważna, przypięcie (metadane – bez treści).
r.patch('/wiadomosci/:id', wrap(async (req, res) => {
  const me = req.user.id, b = req.body || {}, m = (await pool.query(`SELECT e.* FROM chat_events e WHERE e.id = $1 AND e.typ = 'wiadomosc' AND ${LIVE_EV}`, [numId(req.params.id)])).rows[0];
  const x = m && await W.room(m.room_id, me).catch(() => null);
  if (!x || Number(m.id) <= Number(x.od_id)) throw bad(404, 'Nie znaleziono wiadomości.');
  if (x.archived_at) throw err(409, 'Rozmowa jest w archiwum.'); if (!W.canWrite(x, req.user)) throw err(403, 'W tym kanale zmiany wprowadzają administratorzy.');
  if (typeof b.wazna === 'boolean') await pool.query(`UPDATE chat_events SET wazna = $2, rev = nextval('chat_rev_seq') WHERE id = $1`, [m.id, b.wazna]);
  if (typeof b.przypieta === 'boolean') await pool.query(`UPDATE chat_events SET pinned_at = CASE WHEN $2 THEN now() END, pinned_by = CASE WHEN $2 THEN $3::uuid END, rev = nextval('chat_rev_seq') WHERE id = $1`, [m.id, b.przypieta, me]);
  await poke(x.id); res.json({ ok: true });
}));

// Usunięcie: prywatna – autor (w grupie także jej założyciel). Firmowa – autor przez kilka minut, potem tylko administrator; ślad zostaje.
r.delete('/wiadomosci/:id', wrap(async (req, res) => {
  const me = req.user.id, m = (await pool.query('SELECT * FROM chat_events WHERE id = $1', [numId(req.params.id)])).rows[0], x = m && m.typ !== 'system' && !m.deleted_at && await W.room(m.room_id, me).catch(() => null);
  if (!x || Number(m.id) <= Number(x.od_id)) throw bad(404, 'Nie znaleziono wiadomości.');
  const mine = m.sender_id === me;
  if (m.typ === 'reakcja') { if (!mine) throw bad(404, 'Nie znaleziono wiadomości.'); }
  else if (m.typ !== 'wiadomosc') throw bad(404, 'Nie znaleziono wiadomości.');
  else if (x.strefa === 'prywatna') { if (!mine && x.my_role !== 'wlasciciel') throw err(403, 'Usunąć można tylko własną wiadomość.'); }
  else if (!can(req.user, 'chat.broadcast')) {
    if (!mine) throw err(403, 'Wiadomości w rozmowach firmowych usuwa administrator.');
    if (Date.now() - new Date(m.created_at) > req.czat.usuwanie_min * 60e3) throw err(403, req.czat.usuwanie_min ? `Własną wiadomość w rozmowie firmowej można wycofać przez ${req.czat.usuwanie_min} min. Później usuwa ją administrator.` : 'Wiadomości w rozmowach firmowych usuwa administrator.');
  }
  await tx(async c => {
    await c.query(`UPDATE chat_events SET tresc = NULL, deleted_at = now(), deleted_by = $2, pinned_at = NULL, wazna = false, pliki = false, rev = nextval('chat_rev_seq') WHERE id = $1`, [m.id, me]);
    await c.query('DELETE FROM chat_events WHERE target_id = $1', [m.id]); await c.query('DELETE FROM chat_files WHERE event_id = $1', [m.id]);
    if (m.typ === 'wiadomosc') await audit(req, 'czat.wiadomosc_usunieta', { resource: 'chat_events', resourceId: String(m.id), details: { rozmowa: x.strefa === 'firmowa' ? x.name : 'prywatna', wlasna: mine }, client: c });
  });
  await poke(x.id); res.json({ ok: true });
}));

// ---------- pliki: zaszyfrowane na urządzeniu, serwer zna tylko rozmiar ----------
r.post('/pokoje/:id/pliki', wrap(async (req, res) => {
  const me = req.user.id, x = await W.room(req.params.id, me), s = req.czat, dla = req.query.dla ? String(req.query.dla) : null;
  await require('./czat-e2e').device(req);
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad(400, 'Brak pliku.');
  if (dla) {   // paczka kluczy wcześniejszych ustaleń dla nowej osoby w kanale firmowym
    if (x.strefa !== 'firmowa' || !(await pool.query(`SELECT 1 FROM chat_room_members WHERE room_id = $1 AND user_id = $2 AND historia = 'potrzebna' AND historia_od = $3`, [x.id, dla, me])).rows[0]) throw err(409, 'Ta osoba ma już historię rozmowy.');
    await pool.query('DELETE FROM chat_files WHERE room_id = $1 AND dla = $2', [x.id, dla]);
  } else {
    if (!s.pliki || req.prefs.bez_plikow) throw err(403, 'Wysyłanie plików jest wyłączone przez administratora.');
    if (x.archived_at || !W.canWrite(x, req.user)) throw err(403, 'W tej rozmowie nie możesz wysyłać plików.');
    if (req.body.length > s.plik_mb * 1048576 + 1024) throw err(413, `Plik może mieć najwyżej ${s.plik_mb} MB.`);
    if (A.hit('czat-plik:' + me, 36e5) > 200) throw err(429, 'Za dużo plików w ciągu godziny.');
  }
  const f = (await pool.query('INSERT INTO chat_files (room_id, owner_id, dla, size, data) VALUES ($1, $2, $3, $4, $5) RETURNING id', [x.id, me, dla, req.body.length, req.body])).rows[0];
  res.status(201).json({ id: f.id });
}));
r.get('/pliki/:id', wrap(async (req, res) => {
  const me = req.user.id; if (!UUID.test(req.params.id)) throw bad(404, 'Nie znaleziono pliku.');
  const f = (await pool.query(`SELECT f.id, f.room_id, f.dla, f.owner_id, f.event_id, e.raz, e.sender_id, e.deleted_at, e.expires_at, m.od_id FROM chat_files f JOIN chat_room_members m ON m.room_id = f.room_id AND m.user_id = $2 LEFT JOIN chat_events e ON e.id = f.event_id WHERE f.id = $1`, [req.params.id, me])).rows[0];
  if (!f || (f.dla ? f.dla !== me : !f.event_id || Number(f.event_id) <= Number(f.od_id) || f.deleted_at || (f.expires_at && new Date(f.expires_at) <= new Date()))) throw bad(404, 'Nie znaleziono pliku.');
  let data = null;
  if (f.raz) {
    if (f.sender_id === me) throw err(403, 'To plik jednorazowego wyświetlenia. Nadawca nie otwiera go ponownie.');
    data = await tx(async c => {
      const d = (await c.query('SELECT data FROM chat_files WHERE id = $1 FOR UPDATE', [f.id])).rows[0];
      const seen = (await c.query('INSERT INTO chat_file_opens (file_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING file_id', [f.id, me])).rows[0];
      // Przerwane pobieranie można ponowić przez 30 s; potem plik jest niedostępny.
      if (!seen && !(await c.query(`SELECT 1 FROM chat_file_opens WHERE file_id = $1 AND user_id = $2 AND opened_at > now() - interval '30 seconds'`, [f.id, me])).rows[0]) throw err(410, 'Ten plik został już wyświetlony.');
      if (!d || !d.data.length) throw err(410, 'Ten plik nie jest już dostępny.');
      if (seen) await c.query(`UPDATE chat_events SET rev = nextval('chat_rev_seq') WHERE id = $1`, [f.event_id]);
      return d.data;
    });
    // Wszyscy odbiorcy otworzyli: zaszyfrowana treść znika z serwera.
    setTimeout(() => pool.query(`UPDATE chat_files f SET data = '' WHERE f.id = $1 AND NOT EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = f.room_id AND m.user_id <> $2 AND NOT EXISTS (SELECT 1 FROM chat_file_opens o WHERE o.file_id = f.id AND o.user_id = m.user_id))`, [f.id, f.sender_id]).catch(() => {}), 31000).unref();
    poke(f.room_id).catch(() => {});
  } else data = (await pool.query('SELECT data FROM chat_files WHERE id = $1', [f.id])).rows[0].data;
  res.set({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment' }).send(data);
}));

// ---------- grupy prywatne i kanały firmowe ----------
async function pickUsers(list, me) {
  const ids = [...new Set((Array.isArray(list) ? list : []).map(x => String(x).toLowerCase()).filter(x => UUID.test(x) && x !== me))];
  return ids.length ? (await pool.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) AND is_active', [ids])).rows.map(x => x.id) : [];
}
r.post('/grupy', wrap(async (req, res) => {
  const b = req.body || {}, me = req.user.id, firm = b.strefa === 'firmowa', name = String(b.name || '').trim().slice(0, 80);
  if (firm ? !W.manages(req.user) : !(req.czat.grupy_prywatne === 'wszyscy' || can(req.user, 'chat.broadcast'))) throw err(403, firm ? 'Kanały firmowe tworzy administrator lub kierownik.' : 'Grupy tworzy administrator.');
  if (!name) throw bad(400, 'Podaj nazwę grupy.');
  const ids = await pickUsers(b.members, me);
  if (!ids.length) throw bad(400, 'Dodaj co najmniej jedną osobę do grupy.'); if (ids.length > 200) throw bad(400, 'Grupa może mieć najwyżej 200 osób.');
  const g = await tx(async c => {
    const x = (await c.query(`INSERT INTO chat_rooms (kind, strefa, name, created_by) VALUES ($1, $2, $3, $4) RETURNING id, name, strefa`, [firm ? 'kanal' : 'grupa', firm ? 'firmowa' : 'prywatna', name, me])).rows[0];
    await c.query(`INSERT INTO chat_room_members (room_id, user_id, role, added_by) VALUES ($1, $2, 'wlasciciel', $2)`, [x.id, me]);
    await K.join(c, x.id, ids, { by: me });
    // Właściciel jest uczestnikiem kanału firmowego od pierwszej chwili, w tej samej transakcji.
    if (firm) await K.join(c, x.id, (await c.query(`SELECT u.id FROM users u WHERE u.is_active AND ${D.FULL_SQL}`)).rows.map(u => u.id), { zrodlo: 'auto', by: me });
    await audit(req, 'czat.grupa_utworzenie', { resource: 'chat_rooms', resourceId: x.id, details: { rodzaj: x.strefa, ...(firm ? { nazwa: name } : {}), osoby: ids.length + 1 }, client: c }); return x;
  });
  await notify(ids, { kind: 'czat.grupa', title: `Dodano Cię do rozmowy „${name}”`, body: `Dodał(a): ${who(req.user)}`, link: '/komunikacja?r=' + g.id }).catch(e => console.error('czat – grupa:', e.message));
  await poke(g.id, { t: 'l', r: g.id }); res.status(201).json(g);
}));
r.patch('/grupy/:id', wrap(async (req, res) => {
  const me = req.user.id, x = await W.room(req.params.id, me), b = req.body || {};
  const ttl = b.znikanie_s === undefined ? null : Number(b.znikanie_s);
  if (x.kind === 'para' ? (b.name !== undefined || b.add || b.remove || b.tylko_admin !== undefined) : !W.canManage(x, req.user)) throw err(403, x.strefa === 'firmowa' ? 'Kanałem zarządza administrator lub kierownik.' : 'Grupą zarządza osoba, która ją założyła.');
  if (ttl !== null && ![0, 3600, 86400, 604800, 2592000, 7776000].includes(ttl)) throw bad(400, 'Nieprawidłowy czas znikania.');
  if (ttl && x.strefa === 'firmowa' && !can(req.user, 'chat.broadcast')) throw err(403, 'Znikające wiadomości w rozmowie firmowej włącza administrator.');
  const name = b.name === undefined ? null : String(b.name || '').trim().slice(0, 80); if (name === '') throw bad(400, 'Podaj nazwę.');
  if (name && x.auto_key && name !== x.name) throw bad(400, 'Nazwa tego kanału wynika z działu, projektu lub zlecenia.');
  if (x.archived_at) throw err(409, 'Rozmowa jest w archiwum. Najpierw otwórz ją ponownie.');
  const add = await pickUsers(b.add, me), rem = (Array.isArray(b.remove) ? b.remove : []).map(String).filter(id => UUID.test(id) && id !== me);
  if (rem.length && x.strefa === 'firmowa' && (await pool.query(`SELECT 1 FROM users u WHERE u.id = ANY($1::uuid[]) AND ${D.FULL_SQL}`, [rem])).rows[0]) throw err(403, 'Właściciel jest uczestnikiem wszystkich rozmów firmowych i nie można go usunąć.');
  if (add.length && ['ogloszenia', 'zarzad'].includes(x.auto_key) && !can(req.user, 'chat.broadcast')) throw err(403, 'Skład tego kanału zmienia administrator.');
  const done = await tx(async c => {
    const names = async ids => (await c.query(`SELECT ${NAME} AS n FROM users u WHERE u.id = ANY($1::uuid[]) ORDER BY 1`, [ids])).rows.map(y => y.n), cur = new Set(await membersOf(x.id, c));
    const a = add.filter(id => !cur.has(id)), d = rem.filter(id => cur.has(id));
    if (name && name !== x.name) await c.query('UPDATE chat_rooms SET name = $2, updated_at = now() WHERE id = $1', [x.id, name]);
    if (typeof b.tylko_admin === 'boolean' && x.strefa === 'firmowa') { if (!can(req.user, 'chat.broadcast')) throw err(403, 'To ustawienie zmienia administrator.'); await c.query('UPDATE chat_rooms SET pisza = $2 WHERE id = $1', [x.id, b.tylko_admin ? 'admin' : 'wszyscy']); }
    if (ttl !== null && ttl !== x.znikanie_s) { await c.query('UPDATE chat_rooms SET znikanie_s = $2 WHERE id = $1', [x.id, ttl]); await W.system(c, x.id, { co: 'znikanie', s: ttl, przez: who(req.user) }); }
    if (a.length) { await K.join(c, x.id, a, { by: me }); await c.query('DELETE FROM chat_room_excluded WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, a]); await W.system(c, x.id, { co: 'dodano', kto: await names(a), przez: who(req.user) }); }
    if (d.length) {
      await c.query('DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, d]); await c.query('DELETE FROM chat_room_reads WHERE room_id = $1 AND user_id = ANY($2::uuid[])', [x.id, d]);
      if (x.auto_key) await c.query('INSERT INTO chat_room_excluded (room_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [x.id, d]);
      await W.system(c, x.id, { co: 'usunieto', kto: await names(d), przez: who(req.user) });
    }
    if (x.kind !== 'para' && (await membersOf(x.id, c)).length < 2) throw bad(400, 'W grupie musi zostać co najmniej jedna osoba oprócz Ciebie.');
    await audit(req, 'czat.grupa_zmiana', { resource: 'chat_rooms', resourceId: x.id, details: { rodzaj: x.strefa, ...(x.strefa === 'firmowa' ? { nazwa: name || x.name } : {}), dodano: a.length, usunieto: d.length, ...(ttl !== null ? { znikanie_s: ttl } : {}) }, client: c });
    return { a, d };
  });
  if (done.a.length) await notify(done.a, { kind: 'czat.grupa', title: `Dodano Cię do rozmowy „${name || x.name}”`, body: `Dodał(a): ${who(req.user)}`, link: '/komunikacja?r=' + x.id }).catch(() => {});
  ws.signal(done.d, { t: 'l', r: x.id }); await poke(x.id, { t: 'l', r: x.id }); res.json({ ok: true });
}));
r.post('/pokoje/:id/archiwum', wrap(async (req, res) => {
  const x = await W.room(req.params.id, req.user.id), on = (req.body || {}).archiwum === true;
  if (x.kind === 'para' || !W.canManage(x, req.user)) throw err(403, 'Archiwum tej rozmowy zmienia osoba, która nią zarządza.');
  if (['ogloszenia', 'ogolny', 'zarzad'].includes(x.auto_key)) throw bad(400, 'Tego kanału nie można zarchiwizować.');
  if (on === !!x.archived_at) return res.json({ ok: true });
  await tx(async c => {
    await c.query(on ? `UPDATE chat_rooms SET archived_at = now(), archived_by = $2, archived_why = 'reczne', reopened_at = NULL WHERE id = $1` : `UPDATE chat_rooms SET archived_at = NULL, archived_by = $2, archived_why = '', reopened_at = now() WHERE id = $1`, [x.id, req.user.id]);
    await W.system(c, x.id, { co: on ? 'archiwum' : 'otwarcie', przez: who(req.user) });
    await audit(req, on ? 'czat.archiwizacja' : 'czat.ponowne_otwarcie', { resource: 'chat_rooms', resourceId: x.id, details: x.strefa === 'firmowa' ? { nazwa: x.name } : { rodzaj: 'prywatna' }, client: c });
  });
  await poke(x.id, { t: 'l', r: x.id }); res.json({ ok: true });
}));
r.post('/grupy/:id/opusc', wrap(async (req, res) => {
  const me = req.user.id, x = await W.room(req.params.id, me);
  if (x.kind !== 'grupa') throw bad(400, x.strefa === 'firmowa' ? 'Skład rozmowy firmowej wynika z przydziałów. Osobę usuwa administrator.' : 'Tej rozmowy nie można opuścić.');
  await tx(async c => {
    await c.query('DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = $2', [x.id, me]); await c.query('DELETE FROM chat_room_reads WHERE room_id = $1 AND user_id = $2', [x.id, me]);
    const left = (await c.query('SELECT user_id, role FROM chat_room_members WHERE room_id = $1 ORDER BY joined_at, user_id', [x.id])).rows;
    if (!left.length) await c.query('DELETE FROM chat_rooms WHERE id = $1', [x.id]);
    else { if (!left.some(y => y.role === 'wlasciciel')) await c.query(`UPDATE chat_room_members SET role = 'wlasciciel' WHERE room_id = $1 AND user_id = $2`, [x.id, left[0].user_id]); await W.system(c, x.id, { co: 'wyjscie', kto: [who(req.user)] }); }
    await audit(req, 'czat.grupa_opuszczenie', { resource: 'chat_rooms', resourceId: x.id, details: { usunieta: !left.length }, client: c });
  });
  await poke(x.id, { t: 'l', r: x.id }); res.json({ ok: true });
}));
r.delete('/grupy/:id', wrap(async (req, res) => {
  const x = await W.room(req.params.id, req.user.id);
  if (x.kind !== 'grupa') throw bad(400, 'Rozmowy firmowej nie można usunąć. Możesz ją zarchiwizować.');
  if (x.my_role !== 'wlasciciel') throw err(403, 'Grupę usuwa osoba, która ją założyła.');
  const ids = await membersOf(x.id); await pool.query('DELETE FROM chat_messages WHERE room_id = $1', [x.id]); await pool.query('DELETE FROM chat_rooms WHERE id = $1', [x.id]);
  await audit(req, 'czat.grupa_usuniecie', { resource: 'chat_rooms', resourceId: x.id, details: { rodzaj: 'prywatna' } });
  ws.signal(ids, { t: 'l', r: x.id }); res.json({ ok: true });
}));

// ---------- moje ustawienia ----------
r.patch('/pokoje/:id/moje', wrap(async (req, res) => {
  const x = await W.room(req.params.id, req.user.id), b = req.body || {}, h = b.wycisz_h;
  if (typeof b.przypieta === 'boolean') await pool.query('UPDATE chat_room_members SET przypieta_at = CASE WHEN $3 THEN now() END WHERE room_id = $1 AND user_id = $2', [x.id, req.user.id, b.przypieta]);
  if (h !== undefined) { if (![0, 1, 8, 24, 168, 87600].includes(h)) throw bad(400, 'Nieprawidłowy czas.'); await pool.query('UPDATE chat_room_members SET wyciszona_do = CASE WHEN $3 > 0 THEN now() + make_interval(hours => $3) END WHERE room_id = $1 AND user_id = $2', [x.id, req.user.id, h]); }
  res.json({ ok: true });
}));
r.put('/ustawienia', wrap(async (req, res) => {
  const b = req.body || {}, p = req.prefs, flag = k => typeof b[k] === 'boolean' ? b[k] : p[k], min = b.blokada_min === undefined ? p.blokada_min : Number(b.blokada_min);
  if (![1, 5, 15, 60, 240].includes(min)) throw bad(400, 'Nieprawidłowy czas blokady.');
  await pool.query(`INSERT INTO chat_prefs (user_id, potwierdzenia, aktywnosc, ukryj_nadawce, blokada_min) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (user_id) DO UPDATE SET potwierdzenia = excluded.potwierdzenia, aktywnosc = excluded.aktywnosc, ukryj_nadawce = excluded.ukryj_nadawce, blokada_min = excluded.blokada_min`, [req.user.id, flag('potwierdzenia'), flag('aktywnosc'), flag('ukryj_nadawce'), min]);
  presence.resetHidden(); res.json({ ok: true });
}));

// Szyfrowanie wiadomości sprzed 2 grudnia zapisanych jeszcze jawnie – raz, w tle, po starcie serwera.
setTimeout(() => Old.encryptLegacy().then(n => { if (n) console.log(`Komunikator: zaszyfrowano ${n} starszych wiadomości.`); }).catch(e => console.error('czat – starsze wiadomości:', e.message)), 3000).unref();

module.exports = r;
