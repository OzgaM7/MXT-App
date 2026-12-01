'use strict';
// Communication Hub – komunikator pracowników:
// - wiadomości prywatne 1:1 (widzą je wyłącznie nadawca i odbiorca – także administrator nie czyta cudzych rozmów),
// - komunikaty do wszystkich pracowników (wysyła administrator / właściciel).
// Powiadomienie (dzwonek, push) dostaje odbiorca przy pierwszej nieprzeczytanej wiadomości od danej osoby – bez zasypywania.
const express = require('express');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm, can, ROLES } = require('../lib/rbac');
const { notify } = require('../lib/notify');
const { wrap, bad } = require('./_util');

const r = express.Router();
const use = requirePerm('chat.use'), broadcast = requirePerm('chat.broadcast');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = `coalesce(nullif(u.full_name, ''), u.login)`;
const text = v => {
  const t = String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
  if (!t) throw bad(400, 'Wpisz treść wiadomości.');
  if (t.length > 4000) throw bad(400, 'Wiadomość może mieć najwyżej 4000 znaków.');
  return t;
};
const preview = t => t.length > 140 ? t.slice(0, 139) + '…' : t;
async function peer(id) {
  if (!UUID.test(String(id || ''))) throw bad(400, 'Nieprawidłowy odbiorca.');
  const u = (await pool.query(`SELECT u.id, ${NAME} AS name, u.login, u.role, u.is_active FROM users u WHERE u.id = $1`, [id])).rows[0];
  if (!u) { const e = new Error('Nie znaleziono osoby.'); e.status = 404; throw e; }
  return u;
}

// Lista osób z ostatnią wiadomością i liczbą nieprzeczytanych + stan komunikatów.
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
  const b = (await pool.query(`SELECT count(*)::int AS n,
      count(*) FILTER (WHERE m.sender_id <> $1 AND NOT EXISTS (SELECT 1 FROM chat_broadcast_reads r WHERE r.message_id = m.id AND r.user_id = $1))::int AS unread,
      max(m.created_at) AS last_at,
      (SELECT body FROM chat_messages WHERE recipient_id IS NULL ORDER BY created_at DESC, id DESC LIMIT 1) AS last_body
    FROM chat_messages m WHERE m.recipient_id IS NULL`, [me])).rows[0];
  res.json({
    me: { id: me }, can_broadcast: can(req.user, 'chat.broadcast'),
    people: people.map(p => ({ ...p, role_label: ROLES[p.role] || p.role, last_body: p.last_body ? preview(p.last_body) : null })),
    broadcasts: { n: b.n, unread: b.unread, last_at: b.last_at, last_body: b.last_body ? preview(b.last_body) : null }
  });
}));

// Liczba nieprzeczytanych (znaczek w menu).
r.get('/nieprzeczytane', use, wrap(async (req, res) => {
  const me = req.user.id;
  const q = await pool.query(`SELECT
      (SELECT count(*)::int FROM chat_messages WHERE recipient_id = $1 AND read_at IS NULL) AS prywatne,
      (SELECT count(*)::int FROM chat_messages m WHERE m.recipient_id IS NULL AND m.sender_id <> $1
         AND NOT EXISTS (SELECT 1 FROM chat_broadcast_reads r WHERE r.message_id = m.id AND r.user_id = $1)) AS komunikaty`, [me]);
  res.json(q.rows[0]);
}));

// Rozmowa z osobą (ostatnie 200 wiadomości); otwarcie oznacza wiadomości od tej osoby jako przeczytane.
r.get('/z/:id', use, wrap(async (req, res) => {
  const me = req.user.id, p = await peer(req.params.id);
  if (String(p.id) === String(me)) throw bad(400, 'Nie możesz pisać do siebie.');
  await pool.query('UPDATE chat_messages SET read_at = now() WHERE recipient_id = $1 AND sender_id = $2 AND read_at IS NULL', [me, p.id]);
  const q = await pool.query(`SELECT * FROM (SELECT id, sender_id, recipient_id, body, created_at, read_at FROM chat_messages
      WHERE (sender_id = $1 AND recipient_id = $2) OR (sender_id = $2 AND recipient_id = $1) ORDER BY created_at DESC, id DESC LIMIT 200) x ORDER BY created_at, id`, [me, p.id]);
  res.json({ peer: { id: p.id, name: p.name, login: p.login, role_label: ROLES[p.role] || p.role, is_active: p.is_active }, messages: q.rows });
}));

r.post('/z/:id', use, wrap(async (req, res) => {
  const me = req.user.id, p = await peer(req.params.id), body = text((req.body || {}).body);
  if (String(p.id) === String(me)) throw bad(400, 'Nie możesz pisać do siebie.');
  if (!p.is_active) throw bad(400, 'To konto jest wyłączone.');
  const earlier = (await pool.query('SELECT count(*)::int n FROM chat_messages WHERE recipient_id = $1 AND sender_id = $2 AND read_at IS NULL', [p.id, me])).rows[0].n;
  const m = (await pool.query('INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, $2, $3) RETURNING *', [me, p.id, body])).rows[0];
  // Jedno powiadomienie na serię nieprzeczytanych wiadomości od tej samej osoby.
  if (!earlier) await notify([p.id], { kind: 'czat.wiadomosc', title: `Wiadomość od: ${req.user.full_name || req.user.login}`, body: preview(body), link: '/komunikacja?z=' + me })
    .catch(e => console.error('czat – powiadomienie:', e.message));
  res.status(201).json(m);
}));

// Komunikaty do wszystkich – czytają wszyscy, wysyła administrator / właściciel.
r.get('/komunikaty', use, wrap(async (req, res) => {
  const me = req.user.id;
  const q = await pool.query(`SELECT m.id, m.sender_id, ${NAME} AS sender_name, m.body, m.created_at,
      (SELECT count(*)::int FROM chat_broadcast_reads r WHERE r.message_id = m.id) AS read_count
    FROM chat_messages m JOIN users u ON u.id = m.sender_id WHERE m.recipient_id IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 100`);
  if (q.rows.length) await pool.query(`INSERT INTO chat_broadcast_reads (message_id, user_id) SELECT unnest($1::bigint[]), $2 ON CONFLICT DO NOTHING`,
    [q.rows.filter(x => String(x.sender_id) !== String(me)).map(x => x.id), me]);
  const admin = can(req.user, 'chat.broadcast');
  const total = admin ? (await pool.query('SELECT count(*)::int n FROM users WHERE is_active')).rows[0].n - 1 : null;
  res.json(q.rows.reverse().map(x => ({ ...x, read_count: admin ? x.read_count : undefined, recipients: total })));
}));

r.post('/komunikaty', use, broadcast, wrap(async (req, res) => {
  const body = text((req.body || {}).body);
  const m = (await pool.query('INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, NULL, $2) RETURNING *', [req.user.id, body])).rows[0];
  const ids = (await pool.query('SELECT id FROM users WHERE is_active AND id <> $1', [req.user.id])).rows.map(x => x.id);
  const sent = await notify(ids, { kind: 'czat.komunikat', title: `Komunikat: ${preview(body).slice(0, 120)}`, body: `${req.user.full_name || req.user.login} – do wszystkich pracowników`, link: '/komunikacja?k=1' })
    .catch(e => { console.error('czat – komunikat:', e.message); return 0; });
  await audit(req, 'czat.komunikat', { resource: 'chat_messages', resourceId: String(m.id), details: { odbiorcy: ids.length } });
  res.status(201).json({ ...m, recipients: ids.length, notified: sent });
}));

r.delete('/komunikaty/:id', use, broadcast, wrap(async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) throw bad(400, 'Nieprawidłowy identyfikator.');
  const q = await pool.query('DELETE FROM chat_messages WHERE id = $1 AND recipient_id IS NULL RETURNING body', [req.params.id]);
  if (!q.rows[0]) { const e = new Error('Nie znaleziono komunikatu.'); e.status = 404; throw e; }
  await audit(req, 'czat.komunikat_usuniety', { resource: 'chat_messages', resourceId: req.params.id, details: { tresc: preview(q.rows[0].body) } });
  res.json({ ok: true });
}));

module.exports = r;
