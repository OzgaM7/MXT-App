'use strict';
// Komunikator – katalog kluczy publicznych i skrzynka przesyłek między urządzeniami. Szyfrowanie: Olm/Megolm z biblioteki
// matrix-sdk-crypto (public/e2e.js). Klucze prywatne nigdy nie trafiają na serwer w postaci jawnej: kopia kluczy sesji jest
// zaszyfrowana kluczem użytkownika, a ten – kodem odzyskiwania, którego serwer nie zna. Serwer sam sprawdza podpisy urządzeń,
// ale nie jest źródłem zaufania: każdy klient sprawdza je ponownie u siebie.
const express = require('express'), crypto = require('crypto'), bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { audit } = require('../lib/audit');
const { notify } = require('../lib/notify');
const secrets = require('../lib/secrets'), K = require('../lib/bezp/klient'), A = require('../lib/bezp/alerty'), T = require('../lib/bezp/dwa');
const W = require('../lib/czat/wspolne'), ws = require('../lib/czat/ws');
const { wrap, bad } = require('./_util');
const { err } = W;

const r = express.Router();
const uid = id => `@${id}:mxt`, idOf = u => (/^@([0-9a-f-]{36}):mxt$/.exec(String(u)) || [])[1] || null, roomOf = x => (/^!([0-9a-f-]{36}):mxt$/.exec(String(x)) || [])[1] || null;
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const B64 = /^[A-Za-z0-9+/]{43}$/, DEV = /^[A-Z0-9]{10}$/;

// ---------- podpisy ----------
const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v);
function verify(o, sig, pub) {
  try {
    const { signatures, unsigned, ...rest } = o;
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pub, 'base64')]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(canon(rest)), key, Buffer.from(sig, 'base64'));
  } catch (e) { return false; }
}
const keyOf = x => Object.values(obj(obj(x).keys))[0] || '';
const sigOf = (o, me, k) => obj(obj(obj(o).signatures)[uid(me)])['ed25519:' + k];

// ---------- urządzenie ----------
/** Urządzenie, z którego przychodzi żądanie (nagłówek X-Mxt-Urzadzenie: id.znacznik). full: wymagane potwierdzone urządzenie. */
async function device(req, full = true) {
  const [id, token] = String(req.get('x-mxt-urzadzenie') || '').split('.');
  const d = DEV.test(id || '') && token ? (await pool.query('SELECT * FROM chat_devices WHERE user_id = $1 AND device_id = $2 AND token_hash = $3', [req.user.id, id, secrets.sha(token)])).rows[0] : null;
  if (!d) throw err(401, 'To urządzenie nie jest zarejestrowane w komunikatorze.', 'urzadzenie');
  if (full && !d.potwierdzone) throw err(403, 'To urządzenie czeka na potwierdzenie.', 'niepotwierdzone');
  if (Date.now() - new Date(d.last_seen_at) > 60e3 || d.user_device_id !== req.user.device_id) await pool.query('UPDATE chat_devices SET last_seen_at = now(), user_device_id = coalesce($3, user_device_id) WHERE user_id = $1 AND device_id = $2', [req.user.id, id, req.user.device_id || null]);
  return d;
}
r.post('/urzadzenie', wrap(async (req, res) => {
  const me = req.user.id, n = (await pool.query('SELECT count(*)::int AS n FROM chat_devices WHERE user_id = $1', [me])).rows[0].n;
  if (n >= 20) throw err(409, 'Masz już 20 urządzeń w komunikatorze. Usuń nieużywane.');
  if (A.hit('czat-urz:' + me, 36e5) > 10) throw err(429, 'Za dużo nowych urządzeń. Spróbuj za godzinę.');
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', id = Array.from({ length: 10 }, () => abc[crypto.randomInt(36)]).join(''), token = crypto.randomBytes(32).toString('base64url'), key = crypto.randomBytes(32).toString('base64');
  const c = K.deviceOf(req.get('user-agent'));
  await pool.query('INSERT INTO chat_devices (user_id, device_id, token_hash, store_key, label, kind, user_device_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [me, id, secrets.sha(token), await secrets.encrypt(key), c.label, c.kind, req.user.device_id || null]);
  await audit(req, 'czat.urzadzenie_nowe', { resource: 'chat_devices', details: { urzadzenie: c.label } });
  res.status(201).json({ device_id: id, token, klucz: key });
}));
// Klucz lokalnej bazy tego urządzenia (chroni klucze zapisane w przeglądarce). Przy włączonej blokadzie – dopiero po PIN-ie lub biometrii.
r.post('/odblokuj/opcje', wrap(async (req, res) => { if (!req.prefs.blokada_klucz) throw bad(400, 'Odblokowanie biometrią jest wyłączone.'); res.json(await T.authOptions(req, 'czat', req.user.id)); }));
r.post('/odblokuj', wrap(async (req, res) => {
  const me = req.user.id, d = await device(req, false), p = req.prefs, b = req.body || {}, key = 'czat-pin:' + me;
  if (p.pin_hash || p.blokada_klucz) {
    if (A.count(key, 15 * 60e3) >= 5) throw err(429, 'Za dużo błędnych prób. Spróbuj za 15 minut albo wyłącz blokadę w ustawieniach konta, podając hasło.', 'blokada');
    if (!b.pin && !b.odpowiedz) throw err(423, 'Czat jest zablokowany.', 'blokada');
    const ok = b.odpowiedz ? p.blokada_klucz && (await T.authenticate(req, 'czat', b.odpowiedz)) === me : p.pin_hash && await bcrypt.compare(String(b.pin).slice(0, 20), p.pin_hash);
    if (!ok) { if (A.hit(key, 15 * 60e3) === 5) await audit(req, 'czat.blokada_proby', { status: 'odmowa' }); throw err(403, b.odpowiedz ? 'Nie udało się potwierdzić.' : 'Nieprawidłowy PIN.', 'blokada'); }
    A.forget(key);
  }
  res.json({ klucz: await secrets.decrypt(d.store_key) });
}));
// Włączenie blokady wymaga odblokowanego urządzenia, a wyłączenie lub zmiana – dotychczasowego PIN-u, biometrii albo potwierdzenia hasłem.
r.put('/blokada', wrap(async (req, res) => {
  const me = req.user.id, b = req.body || {}, p = req.prefs, on = !!(p.pin_hash || p.blokada_klucz), key = 'czat-pin:' + me;
  if (on && !req.user.reauth) {
    if (A.count(key, 15 * 60e3) >= 5) throw err(429, 'Za dużo błędnych prób. Spróbuj za 15 minut.');
    const ok = b.odpowiedz ? p.blokada_klucz && (await T.authenticate(req, 'czat', b.odpowiedz)) === me : p.pin_hash && b.stary && await bcrypt.compare(String(b.stary).slice(0, 20), p.pin_hash);
    if (!ok) { if (b.stary || b.odpowiedz) { A.hit(key, 15 * 60e3); throw err(403, 'Nieprawidłowy PIN.'); } throw err(403, 'Potwierdź, że to Ty.', 'potwierdz'); }
  }
  const pin = b.pin ? String(b.pin) : ''; if (pin && !/^\d{4,12}$/.test(pin)) throw bad(400, 'PIN ma od 4 do 12 cyfr.');
  if (pin && (/^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin))) throw bad(400, 'Ten PIN jest zbyt prosty.');
  const bio = b.biometria === true; if (bio && !(await pool.query('SELECT 1 FROM passkeys WHERE user_id = $1 LIMIT 1', [me])).rows[0]) throw bad(400, 'Najpierw dodaj klucz dostępu w „Moje konto”.');
  const hash = pin ? await bcrypt.hash(pin, 11) : b.zostaw_pin && !b.wylacz ? p.pin_hash : null;
  await pool.query(`INSERT INTO chat_prefs (user_id, pin_hash, blokada_klucz) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET pin_hash = excluded.pin_hash, blokada_klucz = excluded.blokada_klucz`, [me, b.wylacz ? null : hash, !b.wylacz && bio]);
  A.forget(key); await audit(req, 'czat.blokada', { details: { wlaczona: !b.wylacz && !!(hash || bio) } }); res.json({ ok: true });
}));

r.get('/stan', wrap(async (req, res) => {
  const me = req.user.id, d = await device(req, false).catch(() => null);
  const [i, k, o, u, pk] = await Promise.all([pool.query('SELECT master FROM chat_identity WHERE user_id = $1', [me]), pool.query('SELECT version, public_key FROM chat_backup WHERE user_id = $1', [me]), pool.query('SELECT created_at FROM chat_recovery WHERE user_id = $1', [me]),
    pool.query(`SELECT device_id AS id, label, kind, potwierdzone, created_at, last_seen_at FROM chat_devices WHERE user_id = $1 AND keys IS NOT NULL ORDER BY last_seen_at DESC`, [me]), pool.query('SELECT count(*)::int AS n FROM passkeys WHERE user_id = $1', [me])]);
  res.json({ urzadzenie: d ? { id: d.device_id, potwierdzone: d.potwierdzone, klucze: !!d.keys } : null, tozsamosc: i.rows[0] ? keyOf(i.rows[0].master) : null, kopia: k.rows[0] || null, odzyskiwanie: o.rows[0] ? o.rows[0].created_at : null, urzadzenia: u.rows,
    blokada: { pin: !!req.prefs.pin_hash, biometria: req.prefs.blokada_klucz, min: req.prefs.blokada_min, klucze: pk.rows[0].n } });
}));
r.delete('/urzadzenia/:id', wrap(async (req, res) => {
  const id = String(req.params.id), mine = String(req.get('x-mxt-urzadzenie') || '').split('.')[0] === id;
  const d = DEV.test(id) && await W.dropDevice(req.user.id, id, { sessions: !mine }); if (!d) throw bad(404, 'Nie znaleziono urządzenia.');
  await audit(req, 'czat.urzadzenie_usuniecie', { resource: 'chat_devices', details: { urzadzenie: d.label, wlasne: true } });
  ws.signal(await W.peers(req.user.id), { t: 'k' }); res.json({ ok: true });
}));

// ---------- klucze ----------
r.post('/klucze', wrap(async (req, res) => {
  const me = req.user.id, d = await device(req, false), b = obj(req.body), k = b.device_keys;
  if (k) {
    const fp = obj(k.keys)['ed25519:' + d.device_id];
    if (k.user_id !== uid(me) || k.device_id !== d.device_id || !B64.test(fp || '') || !verify(k, sigOf(k, me, d.device_id), fp)) throw bad(400, 'Nieprawidłowe klucze urządzenia.');
    if (d.keys && obj(d.keys.keys)['ed25519:' + d.device_id] !== fp) throw err(409, 'Klucze urządzenia nie mogą się zmienić. Zarejestruj urządzenie ponownie.', 'urzadzenie');
    // Zachowaj podpisy złożone wcześniej przez właściciela.
    const old = d.keys ? obj(obj(d.keys.signatures)[uid(me)]) : {}, keys = { ...k, signatures: { [uid(me)]: { ...old, ...obj(obj(k.signatures)[uid(me)]) } } };
    await pool.query('UPDATE chat_devices SET keys = $3 WHERE user_id = $1 AND device_id = $2', [me, d.device_id, JSON.stringify(keys)]);
    await signed(me, d.device_id); await W.bumpDevices(me); ws.signal(await W.peers(me), { t: 'k' });
  }
  const otk = Object.entries(obj(b.one_time_keys)).slice(0, 200);
  if (otk.some(([id, v]) => !/^signed_curve25519:[\w+/=-]{1,60}$/.test(id) || JSON.stringify(v).length > 1000)) throw bad(400, 'Nieprawidłowe klucze jednorazowe.');
  if (otk.length) await pool.query(`INSERT INTO chat_otk (user_id, device_id, key_id, key) SELECT $1, $2, x.k, x.v::jsonb FROM unnest($3::text[], $4::text[]) AS x(k, v)
    WHERE (SELECT count(*) FROM chat_otk WHERE user_id = $1 AND device_id = $2) < 500 ON CONFLICT DO NOTHING`, [me, d.device_id, otk.map(x => x[0]), otk.map(x => JSON.stringify(x[1]))]);
  if (b.fallback_keys && Object.keys(obj(b.fallback_keys)).length) { if (JSON.stringify(b.fallback_keys).length > 2000) throw bad(400, 'Nieprawidłowe klucze.'); await pool.query('UPDATE chat_devices SET fallback = $3, fallback_uzyty = false WHERE user_id = $1 AND device_id = $2', [me, d.device_id, JSON.stringify(b.fallback_keys)]); }
  res.json({ one_time_key_counts: { signed_curve25519: await otkCount(me, d.device_id) } });
}));
const otkCount = async (u, d) => (await pool.query('SELECT count(*)::int AS n FROM chat_otk WHERE user_id = $1 AND device_id = $2', [u, d])).rows[0].n;
/** Czy klucze urządzenia mają prawidłowy podpis tożsamości swojego właściciela. */
async function signed(user, dev) {
  const x = (await pool.query('SELECT d.keys, i.self_signing FROM chat_devices d JOIN chat_identity i ON i.user_id = d.user_id WHERE d.user_id = $1 AND d.device_id = $2', [user, dev])).rows[0];
  const pub = x && keyOf(x.self_signing), ok = !!(x && x.keys && pub && verify(x.keys, sigOf(x.keys, user, pub), pub));
  const q = await pool.query('UPDATE chat_devices SET potwierdzone = $3 WHERE user_id = $1 AND device_id = $2 AND potwierdzone <> $3 RETURNING label', [user, dev, ok]);
  return ok && q.rows[0] ? q.rows[0] : null;
}
r.post('/zapytanie', wrap(async (req, res) => {
  const me = req.user.id, ok = await W.peers(me), want = Object.keys(obj((req.body || {}).device_keys)).map(idOf).filter(id => id && ok.has(id)).slice(0, 500);
  const out = { device_keys: {}, master_keys: {}, self_signing_keys: {}, user_signing_keys: {}, failures: {} };
  for (const id of want) out.device_keys[uid(id)] = {};
  for (const d of (await pool.query('SELECT user_id, device_id, keys FROM chat_devices WHERE user_id = ANY($1::uuid[]) AND keys IS NOT NULL', [want])).rows) out.device_keys[uid(d.user_id)][d.device_id] = d.keys;
  for (const i of (await pool.query('SELECT * FROM chat_identity WHERE user_id = ANY($1::uuid[])', [want])).rows) { out.master_keys[uid(i.user_id)] = i.master; out.self_signing_keys[uid(i.user_id)] = i.self_signing; if (i.user_id === me) out.user_signing_keys[uid(me)] = i.user_signing; }
  res.json(out);
}));
r.post('/pobierz', wrap(async (req, res) => {
  const me = req.user.id; await device(req, false); const ok = await W.peers(me), out = {};
  for (const [u, devs] of Object.entries(obj((req.body || {}).one_time_keys)).slice(0, 500)) {
    const id = idOf(u); if (!id || !ok.has(id)) continue;
    for (const dev of Object.keys(obj(devs)).slice(0, 30)) {
      if (!DEV.test(dev)) continue;
      const k = (await pool.query(`DELETE FROM chat_otk WHERE (user_id, device_id, key_id) = (SELECT user_id, device_id, key_id FROM chat_otk WHERE user_id = $1 AND device_id = $2 LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING key_id, key`, [id, dev])).rows[0];
      let v = k ? { [k.key_id]: k.key } : null;
      if (!v) { const f = (await pool.query('UPDATE chat_devices SET fallback_uzyty = true WHERE user_id = $1 AND device_id = $2 AND fallback IS NOT NULL RETURNING fallback', [id, dev])).rows[0]; v = f && f.fallback; }
      if (v) (out[u] = out[u] || {})[dev] = v;
    }
  }
  res.json({ one_time_keys: out, failures: {} });
}));

// Podpisy: urządzenie potwierdzone na innym urządzeniu albo kodem odzyskiwania. Przyjmowane tylko prawidłowe i tylko dla własnych kluczy.
r.post('/podpisy', wrap(async (req, res) => {
  const me = req.user.id; await device(req, false);
  const mine = obj(obj(req.body)[uid(me)]), i = (await pool.query('SELECT * FROM chat_identity WHERE user_id = $1', [me])).rows[0]; if (!i) return res.json({ failures: {} });
  const ssk = keyOf(i.self_signing), msk = keyOf(i.master); let changed = false;
  for (const [k, o] of Object.entries(mine).slice(0, 30)) {
    if (k === msk) {   // podpis tożsamości kluczem urządzenia
      for (const [name, sig] of Object.entries(obj(obj(obj(o).signatures)[uid(me)]))) {
        const dev = (await pool.query('SELECT keys FROM chat_devices WHERE user_id = $1 AND device_id = $2', [me, name.replace('ed25519:', '')])).rows[0], pub = dev && dev.keys && dev.keys.keys[name];
        if (pub && verify(i.master, sig, pub)) { await pool.query(`UPDATE chat_identity SET master = jsonb_set(master, $2, coalesce(master #> $2, '{}'::jsonb) || $3::jsonb) WHERE user_id = $1`, [me, ['signatures', uid(me)], JSON.stringify({ [name]: sig })]).catch(() => {}); changed = true; }
      }
      continue;
    }
    const d = (await pool.query('SELECT keys, label FROM chat_devices WHERE user_id = $1 AND device_id = $2', [me, k])).rows[0], sig = sigOf(o, me, ssk);
    if (!d || !d.keys || !sig || !verify(d.keys, sig, ssk)) continue;
    await pool.query('UPDATE chat_devices SET keys = jsonb_set(keys, $3, (keys #> $3) || $4::jsonb) WHERE user_id = $1 AND device_id = $2', [me, k, ['signatures', uid(me)], JSON.stringify({ ['ed25519:' + ssk]: sig })]);
    changed = true;
    if (await signed(me, k)) {
      const n = (await pool.query('SELECT count(*)::int AS n FROM chat_devices WHERE user_id = $1 AND potwierdzone', [me])).rows[0].n;
      await audit(req, 'czat.urzadzenie_potwierdzone', { resource: 'chat_devices', details: { urzadzenie: d.label } });
      if (n > 1) await notify([me], { kind: 'bezpieczenstwo.urzadzenie', title: 'Komunikator: potwierdzono nowe urządzenie', body: `${d.label}. Jeśli to nie Ty, usuń je w ustawieniach komunikatora i zmień hasło.`, link: '/komunikacja?u=1', dedup: 'czat-urz-' + k }).catch(() => {});
    }
  }
  if (changed) { await W.bumpDevices(me); ws.signal(await W.peers(me), { t: 'k' }); }
  res.json({ failures: {} });
}));
// Tożsamość powstaje raz. Nową można utworzyć dopiero po resecie, który wymaga potwierdzenia hasłem.
r.post('/tozsamosc', wrap(async (req, res) => {
  const me = req.user.id; await device(req, false); const b = obj(req.body), m = b.master_key, s = b.self_signing_key, u = b.user_signing_key;
  const mk = keyOf(m);
  for (const [x, use] of [[m, 'master'], [s, 'self_signing'], [u, 'user_signing']]) if (!x || x.user_id !== uid(me) || !Array.isArray(x.usage) || x.usage[0] !== use || !B64.test(keyOf(x)) || (use !== 'master' && !verify(x, sigOf(x, me, mk), mk))) throw bad(400, 'Nieprawidłowe klucze tożsamości.');
  const q = await pool.query('INSERT INTO chat_identity (user_id, master, self_signing, user_signing) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING user_id', [me, m, s, u].map((x, i) => i ? JSON.stringify(x) : x));
  if (!q.rowCount) {
    const old = (await pool.query('SELECT master, self_signing FROM chat_identity WHERE user_id = $1', [me])).rows[0];
    if (keyOf(old.master) !== mk || keyOf(old.self_signing) !== keyOf(s)) throw err(409, 'Komunikator jest już skonfigurowany na innym urządzeniu. Potwierdź to urządzenie.', 'tozsamosc');
    return res.json({ ok: true });
  }
  // Rozmowy firmowe z wcześniejszymi ustaleniami: ich klucze przekaże zaszyfrowane urządzenie innego uczestnika.
  await pool.query(`UPDATE chat_room_members m SET historia = 'potrzebna', historia_od = NULL, historia_at = NULL FROM chat_rooms c WHERE c.id = m.room_id AND c.strefa = 'firmowa' AND m.user_id = $1 AND EXISTS (SELECT 1 FROM chat_events e WHERE e.room_id = c.id AND e.typ = 'wiadomosc')`, [me]);
  await audit(req, 'czat.tozsamosc', { resource: 'chat_identity' });
  await W.bumpDevices(me); ws.signal(await W.peers(me), { t: 'k' }); res.status(201).json({ ok: true });
}));
r.post('/reset', wrap(async (req, res) => {
  const me = req.user.id; if (!req.user.reauth) throw err(403, 'Potwierdź, że to Ty.', 'potwierdz');
  for (const t of ['chat_identity', 'chat_backup', 'chat_backup_keys', 'chat_recovery', 'chat_devices']) await pool.query(`DELETE FROM ${t} WHERE user_id = $1`, [me]);
  await audit(req, 'czat.tozsamosc_reset', { resource: 'chat_identity' });
  await A.raise({ kind: 'czat_klucze', level: 'uwaga', userId: me, dedup: me, title: `${W.who(req.user)}: nowe klucze komunikatora`, details: { konto: req.user.login } });
  await notify([me], { kind: 'bezpieczenstwo.urzadzenie', title: 'Komunikator: utworzono nowe klucze', body: 'Jeśli to nie Ty, zmień hasło i powiadom administratora.', link: '/komunikacja?u=1' }).catch(() => {});
  await W.bumpDevices(me); ws.signal(await W.peers(me), { t: 'k' }); res.json({ ok: true });
}));

// ---------- przesyłki między urządzeniami ----------
const OWN = /^(m\.key\.verification\.[a-z_.]+|m\.secret\.request)$/, ANY = new Set(['m.room.encrypted', 'm.room_key.withheld', 'org.matrix.room_key.withheld', 'm.dummy']);
r.post('/przesylki', wrap(async (req, res) => {
  const me = req.user.id, dev = await device(req, false), b = req.body || {}, type = String(b.typ || ''), msgs = obj(b.messages);
  if (!OWN.test(type) && !ANY.has(type)) throw err(400, 'Ta przesyłka nie jest zaszyfrowana. Nic nie wysłano.', 'nieszyfrowana');
  const ok = await W.peers(me), to = [];
  for (const [u, devs] of Object.entries(msgs).slice(0, 500)) {
    const id = idOf(u); if (!id || !ok.has(id) || (OWN.test(type) && id !== me)) continue;
    for (const [d, c] of Object.entries(obj(devs)).slice(0, 30)) {
      const content = JSON.stringify(c); if (content.length > 100000 || !c || typeof c !== 'object') throw bad(400, 'Nieprawidłowa przesyłka.');
      if (type === 'm.room.encrypted' && !['m.olm.v1.curve25519-aes-sha2', 'm.olm.v2.curve25519-aes-sha2'].includes(c.algorithm)) throw err(400, 'Ta przesyłka nie jest zaszyfrowana. Nic nie wysłano.', 'nieszyfrowana');
      to.push([id, d, content]);
    }
  }
  if (to.length) await pool.query(`INSERT INTO chat_todevice (user_id, device_id, sender_id, type, content) SELECT d.user_id, d.device_id, $1, $2, x.c::jsonb FROM unnest($3::uuid[], $4::text[], $5::text[]) AS x(u, d, c)
    JOIN chat_devices d ON d.user_id = x.u AND d.keys IS NOT NULL AND (d.device_id = x.d OR (x.d = '*' AND NOT (d.user_id = $1 AND d.device_id = $6)))`, [me, type, to.map(x => x[0]), to.map(x => x[1]), to.map(x => x[2]), dev.device_id]);
  ws.signal(to.map(x => x[0]), { t: 'k' }); res.json({});
}));
r.post('/sync', wrap(async (req, res) => {
  const me = req.user.id, d = await device(req, false), b = req.body || {}, num = v => /^\d{1,18}$/.test(String(v)) ? String(v) : '0';
  if (num(b.ack) !== '0') await pool.query('DELETE FROM chat_todevice WHERE user_id = $1 AND device_id = $2 AND id <= $3', [me, d.device_id, num(b.ack)]);
  const od = num(b.od), ok = [...await W.peers(me)];
  const [td, ch, n, pk] = await Promise.all([pool.query(`SELECT id, type, '@' || sender_id || ':mxt' AS sender, content FROM chat_todevice WHERE user_id = $1 AND device_id = $2 ORDER BY id LIMIT 200`, [me, d.device_id]),
    pool.query('SELECT user_id, seq FROM chat_devlist WHERE user_id = ANY($1::uuid[]) AND seq > $2 ORDER BY seq', [ok, od]), otkCount(me, d.device_id),
    pool.query('SELECT id, room_id AS pokoj, owner_id AS od FROM chat_files WHERE dla = $1', [me])]);
  res.json({ przesylki: td.rows.map(x => ({ ...x, id: Number(x.id) })), zmiany: ch.rows.map(x => x.user_id), od: ch.rows.length ? Number(ch.rows[ch.rows.length - 1].seq) : Number(od), otk: n, zapas: !!d.fallback && !d.fallback_uzyty, potwierdzone: d.potwierdzone, osoby: ok, paczki: pk.rows, wiecej: td.rows.length === 200 });
}));

// ---------- kopia kluczy sesji i kod odzyskiwania ----------
r.post('/kopia', wrap(async (req, res) => {
  const me = req.user.id; await device(req); const pub = String((req.body || {}).public_key || ''); if (!B64.test(pub)) throw bad(400, 'Nieprawidłowy klucz.');
  await pool.query('INSERT INTO chat_backup (user_id, version, public_key) VALUES ($1, 1, $2) ON CONFLICT DO NOTHING', [me, pub]);
  const x = (await pool.query('SELECT version, public_key FROM chat_backup WHERE user_id = $1', [me])).rows[0];
  if (x.public_key !== pub) throw err(409, 'Kopia kluczy już istnieje.', 'kopia'); res.json({ version: x.version });
}));
r.put('/kopia/klucze', wrap(async (req, res) => {
  const me = req.user.id; await device(req); const x = (await pool.query('SELECT version FROM chat_backup WHERE user_id = $1', [me])).rows[0];
  if (!x || String(x.version) !== String(req.query.version)) throw err(409, 'Kopia kluczy się zmieniła.', 'kopia');
  const rows = []; for (const [rid, v] of Object.entries(obj(obj(req.body).rooms))) for (const [sid, s] of Object.entries(obj(obj(v).sessions))) {
    const t = obj(s.session_data); if (!roomOf(rid) || sid.length > 100 || !t.ephemeral || !t.mac || !t.ciphertext || Object.keys(t).length !== 3 || !Number.isInteger(s.first_message_index)) throw bad(400, 'Nieprawidłowa kopia klucza.');
    rows.push([roomOf(rid), sid, JSON.stringify({ first_message_index: s.first_message_index, forwarded_count: +s.forwarded_count || 0, is_verified: !!s.is_verified, session_data: t })]);
  }
  if (rows.length) await pool.query(`INSERT INTO chat_backup_keys AS b (user_id, room_id, session_id, data) SELECT $1, c.id, x.s, x.d::jsonb FROM unnest($2::uuid[], $3::text[], $4::text[]) AS x(r, s, d) JOIN chat_rooms c ON c.id = x.r
    ON CONFLICT (user_id, room_id, session_id) DO UPDATE SET data = excluded.data WHERE (excluded.data->>'first_message_index')::int < (b.data->>'first_message_index')::int`, [me, rows.map(x => x[0]), rows.map(x => x[1]), rows.map(x => x[2])]);
  res.json({ etag: String(Date.now()), count: (await pool.query('SELECT count(*)::int AS n FROM chat_backup_keys WHERE user_id = $1', [me])).rows[0].n });
}));
r.get('/kopia/klucze', wrap(async (req, res) => {
  const me = req.user.id; await device(req); const rooms = {};
  const od = String(req.query.po || ''), q = await pool.query('SELECT room_id, session_id, data FROM chat_backup_keys WHERE user_id = $1 AND session_id > $2 ORDER BY session_id LIMIT 1000', [me, od]);
  for (const x of q.rows) (rooms[`!${x.room_id}:mxt`] = rooms[`!${x.room_id}:mxt`] || { sessions: {} }).sessions[x.session_id] = x.data;
  res.json({ rooms, po: q.rows.length === 1000 ? q.rows[999].session_id : null });
}));
r.put('/odzyskiwanie', wrap(async (req, res) => {
  const me = req.user.id; await device(req); const b = obj((req.body || {}).blob);
  if (b.v !== 1 || !['sol', 'iv', 'dane'].every(k => typeof b[k] === 'string' && /^[A-Za-z0-9+/=]{16,8000}$/.test(b[k])) || Object.keys(b).length !== 4) throw bad(400, 'Nieprawidłowe dane.');
  await pool.query('INSERT INTO chat_recovery (user_id, blob) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET blob = excluded.blob, created_at = now()', [me, JSON.stringify(b)]);
  await audit(req, 'czat.kod_odzyskiwania'); res.json({ ok: true });
}));
r.get('/odzyskiwanie', wrap(async (req, res) => {
  await device(req, false); const x = (await pool.query('SELECT blob FROM chat_recovery WHERE user_id = $1', [req.user.id])).rows[0];
  if (!x) throw bad(404, 'Kod odzyskiwania nie został zapisany.'); res.json(x);
}));

// ---------- wcześniejsze ustalenia dla nowych osób w kanałach firmowych ----------
r.get('/historia', wrap(async (req, res) => {
  await device(req); res.json((await pool.query(`SELECT m.room_id AS pokoj, m.user_id AS osoba FROM chat_room_members m JOIN chat_rooms c ON c.id = m.room_id AND c.strefa = 'firmowa' JOIN users u ON u.id = m.user_id
      JOIN chat_room_members ja ON ja.room_id = m.room_id AND ja.user_id = $1 AND ja.historia = ''
    WHERE m.historia = 'potrzebna' AND m.user_id <> $1 AND (m.historia_at IS NULL OR m.historia_at < now() - interval '2 minutes') AND ${W.LIVE} AND EXISTS (SELECT 1 FROM chat_devices d WHERE d.user_id = m.user_id AND d.potwierdzone) LIMIT 20`, [req.user.id])).rows);
}));
r.post('/historia', wrap(async (req, res) => {
  const me = req.user.id, b = req.body || {}, x = await W.room(b.pokoj, me), co = b.co; await device(req);
  if (x.strefa !== 'firmowa') throw bad(400, 'Wcześniejsze wiadomości rozmowy prywatnej widzą tylko jej ówcześni uczestnicy.');
  let ok = false;
  if (co === 'wez') ok = (await pool.query(`UPDATE chat_room_members SET historia_od = $3, historia_at = now() WHERE room_id = $1 AND user_id = $2 AND historia = 'potrzebna' AND (historia_at IS NULL OR historia_at < now() - interval '2 minutes' OR historia_od = $3) RETURNING user_id`, [x.id, b.osoba, me])).rowCount > 0;
  else if (co === 'wyslana') ok = (await pool.query(`UPDATE chat_room_members SET historia = 'wyslana' WHERE room_id = $1 AND user_id = $2 AND historia = 'potrzebna' AND historia_od = $3`, [x.id, b.osoba, me])).rowCount > 0;
  else if (co === 'odebrana') { ok = (await pool.query(`UPDATE chat_room_members SET historia = '', historia_od = NULL WHERE room_id = $1 AND user_id = $2`, [x.id, me])).rowCount > 0; await pool.query('DELETE FROM chat_files WHERE room_id = $1 AND dla = $2', [x.id, me]); }
  else if (co === 'popros') { ok = A.hit(`czat-hist:${me}:${x.id}`, 10 * 60e3) <= 3 && (await pool.query(`UPDATE chat_room_members SET historia = 'potrzebna', historia_od = NULL, historia_at = NULL WHERE room_id = $1 AND user_id = $2 AND historia <> 'potrzebna'`, [x.id, me])).rowCount > 0; }
  else throw bad(400, 'Nieznana operacja.');
  if (co === 'popros' && ok) ws.signal(await W.peers(me), { t: 'k' });
  res.json({ ok });
}));

module.exports = r;
module.exports.device = device;
