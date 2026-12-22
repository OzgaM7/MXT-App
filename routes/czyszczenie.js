'use strict';
// JEDNORAZOWE (lib/czyszczenie.js): podgląd, kopia i usunięcie wpisanych danych. Tylko administrator, usunięcie po ponownym podaniu hasła.
// Do usunięcia z kodu po wykonaniu.
const express = require('express'), bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { requirePerm } = require('../lib/rbac');
const C = require('../lib/czyszczenie');
const { wrap, bad } = require('./_util');
const r = express.Router();
r.use(requirePerm('users.manage'));
const ids = v => { const a = String(v || '').split(',').filter(Boolean); if (!a.every(x => /^[0-9a-f-]{36}$/i.test(x))) throw bad(400, 'Nieprawidłowy identyfikator.'); return a; };
r.get('/', wrap(async (req, res) => res.json(await C.preview(ids(req.query.klienci)))));
r.get('/kopia', wrap(async (req, res) => { const b = await C.backup(); await audit(req, 'dane.kopia', { details: { bajty: b.length } }); res.set({ 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store' }).end(b); }));
r.post('/', wrap(async (req, res) => {
  const b = req.body || {}, h = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id])).rows[0];
  if (!h || !await bcrypt.compare(String(b.password || ''), h.password_hash)) { await audit(req, 'dane.czyszczenie', { status: 'odmowa' }); throw bad(403, 'Nieprawidłowe hasło.'); }
  if (b.potwierdzam !== 'USUŃ WPISANE DANE') throw bad(400, 'Brak potwierdzenia.');
  const out = await C.wipe(ids(b.klienci), b.podglad || {}, req.user.id);
  await audit(req, 'dane.czyszczenie', { details: out.usunieto });
  res.json(out);
}));
module.exports = r;
