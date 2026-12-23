'use strict';
// Komunikator – komunikator pracowników:
// - wiadomości prywatne 1:1 (widzą je wyłącznie nadawca i odbiorca – także administrator nie czyta cudzych rozmów),
// - czaty grupowe (tworzy każdy pracownik; widzą je tylko członkowie, zarządza właściciel grupy),
// - kanał publiczny „Ogólny” (wszyscy pracownicy; administrator może usuwać wiadomości),
// - komunikaty do wszystkich pracowników (wysyła administrator / właściciel).
// Treść wiadomości jest w bazie zaszyfrowana (lib/czat-szyfr.js). Powiadomienia nie zawierają treści – tylko nadawcę.
// Powiadomienie (dzwonek, push) przychodzi przy pierwszej nieprzeczytanej wiadomości w danej rozmowie – bez zasypywania.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, can, ROLES } = require('../lib/rbac');
const { notify } = require('../lib/notify');
const S = require('../lib/czat-szyfr');
const presence = require('../lib/obecnosc');
const { wrap, bad } = require('./_util');

const r = express.Router();
const use = requirePerm('chat.use'), broadcast = requirePerm('chat.broadcast');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = `coalesce(nullif(u.full_name, ''), u.login)`;
const notFound = m => Object.assign(new Error(m), { status: 404 });
const text = v => {
  const t = String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
  if (!t) throw bad(400, 'Wpisz treść wiadomości.');
  if (t.length > 4000) throw bad(400, 'Wiadomość może mieć najwyżej 4000 znaków.');
  return t;
};
const preview = t => t.length > 140 ? t.slice(0, 139) + '…' : t;
const who = u => u.full_name || u.login;
async function peer(id) {
  if (!UUID.test(String(id || ''))) throw bad(400, 'Nieprawidłowy odbiorca.');
  const u = (await pool.query(`SELECT u.id, ${NAME} AS name, u.login, u.role, u.is_active FROM users u WHERE u.id = $1`, [id])).rows[0];
  if (!u) throw notFound('Nie znaleziono osoby.');
  return u;
}
// Pokój dostępny dla osoby: kanał publiczny – każdy; grupa – tylko członek (dla pozostałych „nie istnieje”).
async function room(id, userId, client = pool) {
  if (!UUID.test(String(id || ''))) throw notFound('Nie znaleziono rozmowy.');
  const x = (await client.query(`SELECT c.*, m.role AS my_role FROM chat_rooms c LEFT JOIN chat_room_members m ON m.room_id = c.id AND m.user_id = $2 WHERE c.id = $1`, [id, userId])).rows[0];
  if (!x || (x.kind === 'grupa' && !x.my_role)) throw notFound('Nie znaleziono rozmowy.');
  return x;
}
const members = async id => (await pool.query(`SELECT u.id, ${NAME} AS name, u.login, u.role, u.is_active, m.role AS member_role FROM chat_room_members m JOIN users u ON u.id = m.user_id
  WHERE m.room_id = $1 ORDER BY m.role = 'wlasciciel' DESC, ${NAME}`, [id]).then(q => presence.mark(q.rows))).map(x => ({ ...x, role_label: ROLES[x.role] || x.role }));
const unreadSql = `(SELECT count(*)::int FROM chat_messages x WHERE x.room_id = c.id AND x.sender_id <> $1
  AND x.created_at > coalesce((SELECT rr.last_read_at FROM chat_room_reads rr WHERE rr.room_id = c.id AND rr.user_id = $1), m0.joined_at, '-infinity'::timestamptz))`;

// Lista: kanał publiczny, grupy (moje), osoby z ostatnią wiadomością i liczbą nieprzeczytanych + stan komunikatów.
r.get('/', use, wrap(async (req, res) => {
  const me = req.user.id;
  const people = (await pool.query(`
    SELECT u.id, ${NAME} AS name, u.login, u.role,
      lm.body AS last_body, lm.created_at AS last_at, (lm.sender_id = $1) AS last_mine,
      (SELECT count(*)::int FROM chat_messages m WHERE m.recipient_id = $1 AND m.sender_id = u.id AND m.read_at IS NULL) AS unread
    FROM users u
    LEFT JOIN LATERAL (SELECT m.body, m.created_at, m.sender_id FROM chat_messages m
      WHERE m.recipient_id IS NOT NULL AND ((m.sender_id = $1 AND m.recipient_id = u.id) OR (m.sender_id = u.id AND m.recipient_id = $1))
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true
    WHERE u.is_active AND u.id <> $1
    ORDER BY lm.created_at DESC NULLS LAST, ${NAME}`, [me])).rows;
  const rooms = (await pool.query(`
    SELECT c.id, c.kind, c.name, c.created_by, m0.role AS my_role,
      (SELECT count(*)::int FROM chat_room_members mm WHERE mm.room_id = c.id) AS members_n,
      lm.body AS last_body, lm.created_at AS last_at, lm.sender_name AS last_sender, (lm.sender_id = $1) AS last_mine, ${unreadSql} AS unread
    FROM chat_rooms c LEFT JOIN chat_room_members m0 ON m0.room_id = c.id AND m0.user_id = $1
    LEFT JOIN LATERAL (SELECT x.body, x.created_at, x.sender_id, ${NAME} AS sender_name FROM chat_messages x JOIN users u ON u.id = x.sender_id
      WHERE x.room_id = c.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) lm ON true
    WHERE c.kind = 'publiczny' OR m0.user_id IS NOT NULL
    ORDER BY c.kind = 'publiczny' DESC, lm.created_at DESC NULLS LAST, c.name`, [me])).rows;
  const b = (await pool.query(`SELECT count(*)::int AS n,
      count(*) FILTER (WHERE m.sender_id <> $1 AND NOT EXISTS (SELECT 1 FROM chat_broadcast_reads r WHERE r.message_id = m.id AND r.user_id = $1))::int AS unread,
      max(m.created_at) AS last_at,
      (SELECT body FROM chat_messages WHERE recipient_id IS NULL AND room_id IS NULL ORDER BY created_at DESC, id DESC LIMIT 1) AS last_body
    FROM chat_messages m WHERE m.recipient_id IS NULL AND m.room_id IS NULL`, [me])).rows[0];
  await presence.mark(people);
  await S.decRows(people, ['last_body']); await S.decRows(rooms, ['last_body']);
  res.json({
    me: { id: me }, can_broadcast: can(req.user, 'chat.broadcast'),
    people: people.map(p => ({ ...p, role_label: ROLES[p.role] || p.role, last_body: p.last_body ? preview(p.last_body) : null })),
    rooms: rooms.map(x => ({ ...x, last_body: x.last_body ? preview(x.last_body) : null })),
    broadcasts: { n: b.n, unread: b.unread, last_at: b.last_at, last_body: b.last_body ? preview(await S.dec(b.last_body)) : null }
  });
}));

// Kto jest teraz w aplikacji (Zespół).
r.get('/online', use, wrap(async (req, res) => res.json({ ids: presence.onlineIds() })));

// Liczba nieprzeczytanych (znaczek w menu).
r.get('/nieprzeczytane', use, wrap(async (req, res) => {
  const me = req.user.id;
  const q = await pool.query(`SELECT
      (SELECT count(*)::int FROM chat_messages WHERE recipient_id = $1 AND read_at IS NULL) AS prywatne,
      (SELECT count(*)::int FROM chat_messages m WHERE m.recipient_id IS NULL AND m.room_id IS NULL AND m.sender_id <> $1
         AND NOT EXISTS (SELECT 1 FROM chat_broadcast_reads r WHERE r.message_id = m.id AND r.user_id = $1)) AS komunikaty,
      (SELECT coalesce(sum(${unreadSql}), 0)::int FROM chat_rooms c LEFT JOIN chat_room_members m0 ON m0.room_id = c.id AND m0.user_id = $1
         WHERE c.kind = 'publiczny' OR m0.user_id IS NOT NULL) AS pokoje`, [me]);
  res.json(q.rows[0]);
}));

// ---------- rozmowy 1:1 ----------
r.get('/z/:id', use, wrap(async (req, res) => {
  const me = req.user.id, p = await peer(req.params.id);
  if (String(p.id) === String(me)) throw bad(400, 'Nie możesz pisać do siebie.');
  await pool.query('UPDATE chat_messages SET read_at = now() WHERE recipient_id = $1 AND sender_id = $2 AND read_at IS NULL', [me, p.id]);
  const q = await pool.query(`SELECT * FROM (SELECT id, sender_id, recipient_id, body, created_at, read_at FROM chat_messages
      WHERE (sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1) ORDER BY created_at DESC, id DESC LIMIT 200) x ORDER BY created_at, id`, [me, p.id]);
  await presence.mark([p]);
  res.json({ peer: { id: p.id, name: p.name, login: p.login, role_label: ROLES[p.role] || p.role, is_active: p.is_active, online: p.is_active && p.online, last_seen: p.last_seen }, messages: await S.decRows(q.rows) });
}));

r.post('/z/:id', use, wrap(async (req, res) => {
  const me = req.user.id, p = await peer(req.params.id), body = text((req.body || {}).body);
  if (String(p.id) === String(me)) throw bad(400, 'Nie możesz pisać do siebie.');
  if (!p.is_active) throw bad(400, 'To konto jest wyłączone.');
  const earlier = (await pool.query('SELECT count(*)::int n FROM chat_messages WHERE recipient_id = $1 AND sender_id = $2 AND read_at IS NULL', [p.id, me])).rows[0].n;
  const m = (await pool.query('INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, $2, $3) RETURNING id, sender_id, recipient_id, created_at', [me, p.id, await S.enc(body)])).rows[0];
  // Jedno powiadomienie na serię nieprzeczytanych wiadomości od tej samej osoby (bez treści – treść tylko w aplikacji).
  if (!earlier) await notify([p.id], { kind: 'czat.wiadomosc', title: `Wiadomość od: ${who(req.user)}`, body: 'Otwórz Komunikator, aby przeczytać.', link: '/komunikacja?z=' + me })
    .catch(e => console.error('czat – powiadomienie:', e.message));
  res.status(201).json({ ...m, body });
}));

// ---------- czaty grupowe i kanał publiczny ----------
async function userIds(list, me) {
  const ids = [...new Set((Array.isArray(list) ? list : []).map(String).filter(x => UUID.test(x) && x !== String(me)))];
  if (!ids.length) return [];
  return (await pool.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) AND is_active', [ids])).rows.map(x => x.id);
}
r.post('/grupy', use, wrap(async (req, res) => {
  const b = req.body || {}, me = req.user.id;
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw bad(400, 'Podaj nazwę grupy.');
  const ids = await userIds(b.members, me);
  if (!ids.length) throw bad(400, 'Dodaj co najmniej jedną osobę do grupy.');
  if (ids.length > 100) throw bad(400, 'Grupa może mieć najwyżej 100 osób.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const g = (await client.query(`INSERT INTO chat_rooms (kind, name, created_by) VALUES ('grupa', $1, $2) RETURNING *`, [name, me])).rows[0];
    await client.query(`INSERT INTO chat_room_members (room_id, user_id, role, added_by) VALUES ($1, $2, 'wlasciciel', $2)`, [g.id, me]);
    await client.query(`INSERT INTO chat_room_members (room_id, user_id, added_by) SELECT $1, unnest($2::uuid[]), $3`, [g.id, ids, me]);
    await audit(req, 'czat.grupa_utworzenie', { resource: 'chat_rooms', resourceId: g.id, details: { nazwa: name, osoby: ids.length + 1 }, client });
    await client.query('COMMIT');
    await notify(ids, { kind: 'czat.grupa', title: `Dodano Cię do grupy „${name}”`, body: `${who(req.user)} utworzył(a) czat grupowy.`, link: '/komunikacja?r=' + g.id })
      .catch(e => console.error('czat – grupa:', e.message));
    res.status(201).json(g);
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}));

r.get('/pokoje/:id', use, wrap(async (req, res) => {
  const me = req.user.id, x = await room(req.params.id, me);
  await pool.query(`INSERT INTO chat_room_reads (room_id, user_id, last_read_at) VALUES ($1, $2, now()) ON CONFLICT (room_id, user_id) DO UPDATE SET last_read_at = now()`, [x.id, me]);
  const q = await pool.query(`SELECT * FROM (SELECT m.id, m.sender_id, ${NAME} AS sender_name, m.body, m.created_at FROM chat_messages m JOIN users u ON u.id = m.sender_id
      WHERE m.room_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 200) y ORDER BY created_at, id`, [x.id]);
  res.json({ room: { id: x.id, kind: x.kind, name: x.name, my_role: x.my_role, created_by: x.created_by },
    members: x.kind === 'grupa' ? await members(x.id) : null,
    can_moderate: x.kind === 'publiczny' ? can(req.user, 'chat.broadcast') : x.my_role === 'wlasciciel',
    messages: await S.decRows(q.rows) });
}));

r.post('/pokoje/:id', use, wrap(async (req, res) => {
  const me = req.user.id, x = await room(req.params.id, me), body = text((req.body || {}).body);
  const m = (await pool.query('INSERT INTO chat_messages (sender_id, room_id, body) VALUES ($1, $2, $3) RETURNING id, sender_id, room_id, created_at', [me, x.id, await S.enc(body)])).rows[0];
  await pool.query(`INSERT INTO chat_room_reads (room_id, user_id, last_read_at) VALUES ($1, $2, now()) ON CONFLICT (room_id, user_id) DO UPDATE SET last_read_at = now()`, [x.id, me]);
  // Grupa: powiadomienie dla członków, którzy nie mają jeszcze nieprzeczytanych wiadomości w tej grupie. Kanał publiczny – bez powiadomień.
  if (x.kind === 'grupa') {
    const to = (await pool.query(`SELECT m0.user_id FROM chat_room_members m0 WHERE m0.room_id = $1 AND m0.user_id <> $2
      AND NOT EXISTS (SELECT 1 FROM chat_messages y WHERE y.room_id = $1 AND y.id <> $3 AND y.sender_id <> m0.user_id
        AND y.created_at > coalesce((SELECT rr.last_read_at FROM chat_room_reads rr WHERE rr.room_id = $1 AND rr.user_id = m0.user_id), m0.joined_at))`, [x.id, me, m.id])).rows.map(y => y.user_id);
    if (to.length) await notify(to, { kind: 'czat.grupa', title: `${x.name}: nowa wiadomość`, body: `Od: ${who(req.user)}`, link: '/komunikacja?r=' + x.id })
      .catch(e => console.error('czat – grupa:', e.message));
  }
  res.status(201).json({ ...m, body });
}));

// Zarządzanie grupą (właściciel): nazwa, dodawanie i usuwanie osób.
r.patch('/grupy/:id', use, wrap(async (req, res) => {
  const me = req.user.id, x = await room(req.params.id, me), b = req.body || {};
  if (x.kind !== 'grupa') throw bad(400, 'To nie jest czat grupowy.');
  if (x.my_role !== 'wlasciciel') throw bad(403, 'Grupą zarządza jej właściciel.');
  const name = b.name === undefined ? null : String(b.name || '').trim().slice(0, 80);
  if (name === '') throw bad(400, 'Podaj nazwę grupy.');
  const add = await userIds(b.add, me), rem = (Array.isArray(b.remove) ? b.remove : []).map(String).filter(id => UUID.test(id) && id !== String(me));
  let added = [];
  const client = await pool.connect();   // wszystko albo nic: odrzucona zmiana nie może usunąć osób z grupy
  try {
    await client.query('BEGIN');
    if (name) await client.query('UPDATE chat_rooms SET name = $2, updated_at = now() WHERE id = $1', [x.id, name]);
    if (add.length) added = (await client.query(`INSERT INTO chat_room_members (room_id, user_id, added_by) SELECT $1, unnest($2::uuid[]), $3 ON CONFLICT DO NOTHING RETURNING user_id`, [x.id, add, me])).rows.map(y => y.user_id);
    if (rem.length) await client.query(`DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = ANY($2::uuid[])`, [x.id, rem]);
    if ((await client.query('SELECT count(*)::int n FROM chat_room_members WHERE room_id = $1', [x.id])).rows[0].n < 2) throw bad(400, 'W grupie musi zostać co najmniej jedna osoba oprócz Ciebie.');
    await audit(req, 'czat.grupa_zmiana', { resource: 'chat_rooms', resourceId: x.id, details: { nazwa: b.name !== undefined, dodano: add.length, usunieto: rem.length }, client });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  added = added.filter(id => !rem.includes(String(id)));
  if (added.length) await notify(added, { kind: 'czat.grupa', title: `Dodano Cię do grupy „${name || x.name}”`, body: `Dodał(a): ${who(req.user)}`, link: '/komunikacja?r=' + x.id }).catch(() => {});
  res.json({ ok: true, members: await members(x.id) });
}));

// Opuszczenie grupy; gdy wychodzi właściciel – właścicielem zostaje najdłużej obecna osoba; pusta grupa jest usuwana.
r.post('/grupy/:id/opusc', use, wrap(async (req, res) => {
  const me = req.user.id, x = await room(req.params.id, me);
  if (x.kind !== 'grupa') throw bad(400, 'Z kanału publicznego nie można wyjść.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM chat_room_members WHERE room_id = $1 AND user_id = $2', [x.id, me]);
    await client.query('DELETE FROM chat_room_reads WHERE room_id = $1 AND user_id = $2', [x.id, me]);
    const left = (await client.query(`SELECT user_id, role FROM chat_room_members WHERE room_id = $1 ORDER BY joined_at, user_id`, [x.id])).rows;
    if (!left.length) await client.query('DELETE FROM chat_rooms WHERE id = $1', [x.id]);
    else if (!left.some(y => y.role === 'wlasciciel')) await client.query(`UPDATE chat_room_members SET role = 'wlasciciel' WHERE room_id = $1 AND user_id = $2`, [x.id, left[0].user_id]);
    await audit(req, 'czat.grupa_opuszczenie', { resource: 'chat_rooms', resourceId: x.id, details: { usunieta: !left.length }, client });
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
}));

r.delete('/grupy/:id', use, wrap(async (req, res) => {
  const me = req.user.id, x = await room(req.params.id, me);
  if (x.kind !== 'grupa') throw bad(400, 'Kanału publicznego nie można usunąć.');
  if (x.my_role !== 'wlasciciel') throw bad(403, 'Grupę usuwa jej właściciel.');
  await pool.query('DELETE FROM chat_rooms WHERE id = $1', [x.id]);   // wiadomości, członkowie i odczyty – kaskadowo
  await audit(req, 'czat.grupa_usuniecie', { resource: 'chat_rooms', resourceId: x.id, details: { nazwa: x.name } });
  res.json({ ok: true });
}));

// Usunięcie wiadomości: autor – swoją; w kanale publicznym także administrator; w grupie także właściciel grupy.
r.delete('/wiadomosci/:id', use, wrap(async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw bad(400, 'Nieprawidłowy identyfikator.');
  const me = req.user.id;
  const m = (await pool.query('SELECT id, sender_id, recipient_id, room_id FROM chat_messages WHERE id = $1', [req.params.id])).rows[0];
  if (!m) throw notFound('Nie znaleziono wiadomości.');
  let allowed = String(m.sender_id) === String(me) && (m.room_id || m.recipient_id);
  if (!allowed && m.room_id) {
    const x = await room(m.room_id, me).catch(() => null);
    allowed = x && (x.kind === 'publiczny' ? can(req.user, 'chat.broadcast') : x.my_role === 'wlasciciel');
  }
  if (!allowed) throw notFound('Nie znaleziono wiadomości.');
  await pool.query('DELETE FROM chat_messages WHERE id = $1', [m.id]);
  await audit(req, 'czat.wiadomosc_usunieta', { resource: 'chat_messages', resourceId: String(m.id), details: { pokoj: m.room_id, wlasna: String(m.sender_id) === String(me) } });
  res.json({ ok: true });
}));

// ---------- komunikaty do wszystkich – czytają wszyscy, wysyła administrator / właściciel ----------
r.get('/komunikaty', use, wrap(async (req, res) => {
  const me = req.user.id;
  const q = await pool.query(`SELECT m.id, m.sender_id, ${NAME} AS sender_name, m.body, m.created_at,
      (SELECT count(*)::int FROM chat_broadcast_reads r WHERE r.message_id = m.id) AS read_count
    FROM chat_messages m JOIN users u ON u.id = m.sender_id WHERE m.recipient_id IS NULL AND m.room_id IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 100`);
  if (q.rows.length) await pool.query(`INSERT INTO chat_broadcast_reads (message_id, user_id) SELECT unnest($1::bigint[]), $2 ON CONFLICT DO NOTHING`,
    [q.rows.filter(x => String(x.sender_id) !== String(me)).map(x => x.id), me]);
  const admin = can(req.user, 'chat.broadcast');
  const total = admin ? (await pool.query('SELECT count(*)::int n FROM users WHERE is_active')).rows[0].n - 1 : null;
  await S.decRows(q.rows);
  res.json(q.rows.reverse().map(x => ({ ...x, read_count: admin ? x.read_count : undefined, recipients: total })));
}));

r.post('/komunikaty', use, broadcast, wrap(async (req, res) => {
  const body = text((req.body || {}).body);
  const m = (await pool.query('INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, NULL, $2) RETURNING id, sender_id, created_at', [req.user.id, await S.enc(body)])).rows[0];
  const ids = (await pool.query('SELECT id FROM users WHERE is_active AND id <> $1', [req.user.id])).rows.map(x => x.id);
  // Komunikat do wszystkich ma pokazać się od razu – tytuł z początkiem treści (komunikaty firmowe, nie prywatne).
  const sent = await notify(ids, { kind: 'czat.komunikat', title: `Komunikat: ${preview(body).slice(0, 120)}`, body: `${who(req.user)} – do wszystkich pracowników`, link: '/komunikacja?k=1' })
    .catch(e => { console.error('czat – komunikat:', e.message); return 0; });
  await audit(req, 'czat.komunikat', { resource: 'chat_messages', resourceId: String(m.id), details: { odbiorcy: ids.length } });
  res.status(201).json({ ...m, body, recipients: ids.length, notified: sent });
}));

r.delete('/komunikaty/:id', use, broadcast, wrap(async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw bad(400, 'Nieprawidłowy identyfikator.');
  const q = await pool.query('DELETE FROM chat_messages WHERE id = $1 AND recipient_id IS NULL AND room_id IS NULL RETURNING id', [req.params.id]);
  if (!q.rows[0]) throw notFound('Nie znaleziono komunikatu.');
  await audit(req, 'czat.komunikat_usuniety', { resource: 'chat_messages', resourceId: req.params.id });
  res.json({ ok: true });
}));

// Szyfrowanie wiadomości zapisanych przed włączeniem szyfrowania – raz, w tle, po starcie serwera.
setTimeout(() => S.encryptLegacy().then(n => { if (n) console.log(`Komunikator: zaszyfrowano ${n} starszych wiadomości.`); })
  .catch(e => console.error('czat – szyfrowanie starszych wiadomości:', e.message)), 3000).unref();

module.exports = r;
