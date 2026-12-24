'use strict';
// Dziennik zdarzeń: każda zmiana w API zostawia wpis (z wartościami przed i po), każde pobranie pliku też.
// Wpisów nie da się zmienić ani usunąć (wyzwalacz w bazie), a pieczęcie wykrywają zmianę zrobioną z pominięciem aplikacji.
const crypto = require('crypto');
const { pool } = require('../../db');
const A = require('./alerty'), U = require('./ustawienia'), M = require('./maska');

const TABLES = [['/d1/budynki', 'buildings'], ['/d1/kontrakty', 'projects'], ['/d1/projekty', 'projects'], ['/d1/montaze', 'installations'], ['/d1/urzadzenia', 'devices'], ['/d1/lokale', 'units'], ['/d1/ekipy', 'crews'],
  ['/d1/instalatorzy', 'installers'], ['/d1/sprzet', 'equipment'], ['/d1/mp/pozycje', 'cm_items'], ['/d1/mp/dokumenty', 'cm_docs'], ['/klienci', 'customers'], ['/oferty', 'offers'], ['/reklamacje', 'complaints'],
  ['/serwisy', 'service_orders'], ['/odczyty', 'reading_schedules'], ['/polisy', 'policies'], ['/finanse', 'finance'], ['/tasks', 'tasks'], ['/konta', 'users'], ['/pracownicy', 'users'], ['/magazyn/pozycje', 'stock_items'],
  ['/magazyn/dostawcy', 'suppliers'], ['/magazyn/magazyny', 'warehouses'], ['/zakupy', 'purchase_orders'], ['/czesci/zamowienia', 'part_orders']];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SECRET = /password|hash|secret|token|signature|file_|totp|code|vapid/i, NOISE = /^(updated_at|total_count|reauth_at|last_.*|avatar.*|.*_tsv)$/;
// Dane osobowe: dziennik pokazuje, że pole zmieniono, ale nie powtarza treści (minimalizacja – wpisu nie da się później usunąć na żądanie klienta).
const PERSONAL = { customers: /^(name|tax_id|address|email|phone|contacts|notes|contact.*)$/, users: /^(full_name|email|phone|hr_notes|hourly_rate)$/, installers: /^(name|email|phone)$/, service_orders: /^(client_name|contact.*|address|unit|description|notes)$/, suppliers: /^(email|phone|contact.*)$/, policies: /^(description|notes)$/ };
const row = async (db, table, id) => (await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0] || null;   // nazwa tabeli wyłącznie ze stałej listy TABLES
const short = v => v == null ? null : Buffer.isBuffer(v) ? '(plik)' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : typeof v === 'string' ? M.text(v).slice(0, 200) : v;
function diff(table, a, b) {
  const before = {}, after = {}, P = PERSONAL[table];
  for (const k of Object.keys(b || a || {})) {
    if (NOISE.test(k) || SECRET.test(k)) continue;
    const x = a ? a[k] : undefined, y = b ? b[k] : undefined;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (P && P.test(k)) { before[k] = '(ukryte)'; after[k] = '(zmienione)'; } else { before[k] = short(x); after[k] = short(y); }
  }
  return Object.keys(after).length ? { before, after } : null;
}
/** Wywoływane przez lib/audit.js: różnica wpisu, którego dotyczy bieżące żądanie. */
async function change(req, resource, id, client) {
  const z = req && req.zmiana;
  if (!z || z.table !== resource || z.id !== String(id) || z.done) return null;
  z.done = true;
  return diff(z.table, z.row, await row(client, z.table, z.id));
}

const min10 = 10 * 60e3, who = u => u.full_name || u.login;
// Numery PESEL i dokumentów tożsamości zasłonięte w odpowiedziach z danymi klientów (odsłonięcie: POST /klienci/:id/odslon).
const MASK = new Set(['klienci', 'ubezpieczenia', 'serwis', 'czesci', 'zadania']);
async function track(req, res, next) {
  if (MASK.has(req.obszar) || req.path === '/szukaj') { const json = res.json.bind(res); res.json = b => json(res.jawne ? b : M.deep(b)); }
  const u = req.user, write = !['GET', 'HEAD'].includes(req.method), area = req.obszar, act = req.czynnosc;
  try {
    const m = new RegExp(`^(.*?)/(${UUID})(/|$)`, 'i').exec(req.path), t = m && TABLES.find(([p]) => p === m[1].toLowerCase());
    if (write && t && req.method !== 'DELETE') {
      req.zmiana = { table: t[1], id: m[2].toLowerCase(), row: await row(pool, t[1], m[2]) };
      const bad = M.restore(req.body, req.zmiana.row);
      if (bad.length) return res.status(400).json({ error: 'Pole zawiera zasłonięty numer. Wpisz pełny numer albo zostaw pole bez zmian.' });
    } else if (write && M.restore(req.body, null).length) return res.status(400).json({ error: 'Pole zawiera zasłonięty numer. Wpisz pełny numer.' });
    if (act === 'pobieranie' && !require('./dostep').full(u)) {
      const { u: st } = await U.get();
      if (A.count('plik:' + u.id, 36e5) >= st.pobrania_h) {
        await A.raise({ kind: 'limit_pobran', level: 'uwaga', userId: u.id, dedup: u.id, title: `${who(u)}: przekroczony limit pobierania dokumentów (${st.pobrania_h} na godzinę)`, details: { konto: u.login } });
        return refuse(req, res, 429, 'Osiągnięto limit pobierania dokumentów. Spróbuj ponownie za godzinę albo poproś właściciela o zmianę limitu.');
      }
    }
  } catch (e) { return next(e); }
  const path = req.path, rid = (new RegExp(UUID, 'i').exec(path) || [])[0] || null;
  res.on('finish', () => { after(req, res, { u, write, area, act, path, rid }).catch(e => console.error('dziennik', e.message)); });
  next();
}
async function after(req, res, { u, write, area, act, path, rid }) {
  if (res.statusCode >= 400) return;
  const { audit } = require('../audit'), log = (action, details = {}) => audit(req, action, { resource: path, resourceId: rid, details });
  if (act === 'pobieranie') {
    if (!req.wpis) await log('dokument.pobranie');
    const n = A.hit('plik:' + u.id, 36e5), recent = A.count('plik:' + u.id, min10);
    if (n && recent === 30 && !u.is_owner) await A.raise({ kind: 'masowe_pobieranie', level: 'krytyczny', userId: u.id, dedup: u.id, title: `${who(u)}: masowe pobieranie dokumentów`, details: { konto: u.login, pliki_10_min: recent } });
  } else if (act === 'eksport') { if (!req.wpis) await log('eksport.xlsx'); }
  else if (write) {
    if (!req.wpis && (!['wlasne'].includes(area) || /^\/moje\//.test(path)) && !/\/(kalkulacja|propozycje|przelicz)$/.test(path))
      await log(act === 'usuwanie' ? 'rekord.usuniecie' : act === 'dodawanie' ? 'rekord.dodanie' : 'rekord.zmiana');
    if (req.method === 'DELETE' && area !== 'wlasne' && A.hit('kasowanie:' + u.id, min10) === 10)
      await A.raise({ kind: 'masowe_usuwanie', level: 'krytyczny', userId: u.id, dedup: u.id, title: `${who(u)}: masowe usuwanie wpisów`, details: { konto: u.login, usuniete_10_min: 10 } });
  } else if (rid && (/^\/(klienci|polisy)\/[^/]+$/.test(path) || /^\/zarobki\/(osoba|stawki)\//.test(path))) {
    // Wgląd w dane szczególnie chronione (klienci, polisy, wynagrodzenia): jeden wpis na osobę i rekord w ciągu 30 minut.
    if (A.hit(`wglad:${u.id}:${rid}`, 30 * 60e3) === 1) {
      await log('dane.wglad');
      if (A.hit('karty:' + u.id, min10) === 60 && !u.is_owner) await A.raise({ kind: 'masowe_pobieranie', level: 'krytyczny', userId: u.id, dedup: u.id, title: `${who(u)}: masowe przeglądanie danych klientów`, details: { konto: u.login, karty_10_min: 60 } });
    }
  }
}
/** Odmowa przy pobieraniu: strona z komunikatem, gdy plik otwiera się w nowej karcie; JSON dla aplikacji. */
function refuse(req, res, status, message, code) {
  res.status(status);
  if (req.method === 'GET' && /text\/html/.test(req.get('accept') || '')) return res.type('html').send(`<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>MXT App</title><p>${message.replace(/[<&]/g, '')}</p><p><a href="/">Wróć do aplikacji</a></p></html>`);
  return res.json({ error: message, ...(code ? { code } : {}) });
}

// ---------- pieczęcie i retencja ----------
const LINE = `md5(concat_ws('|', id, extract(epoch FROM ts), actor_type, actor_id, actor_label, action, resource, resource_id, status, ip, details::text, module, old_value::text, new_value::text))`;
const digest = async (db, a, b) => (await db.query(`SELECT count(*)::int AS n, coalesce(string_agg(${LINE}, '' ORDER BY id), '') AS s FROM audit_logs WHERE id BETWEEN $1 AND $2`, [a, b])).rows[0];
// Klucz serwera w pieczęci: kto ma dostęp do samej bazy, nie przeliczy jej po zmianie wpisu.
const link = (prev, x) => crypto.createHmac('sha256', 'mxt-dziennik|' + (process.env.MXT_SECRET_KEY || '')).update(prev + '|' + x.n + '|' + x.s).digest('hex');
/** Pieczętuje wpisy starsze niż 5 minut (młodsze mogą należeć do niezakończonej transakcji), porcjami po 2000. */
async function seal() {
  for (let i = 0; i < 50; i++) {
    const last = (await pool.query('SELECT to_id, hash FROM audit_seals ORDER BY id DESC LIMIT 1')).rows[0] || { to_id: 0, hash: '' };
    const r = (await pool.query(`SELECT min(id) AS a, max(id) AS b, count(*)::int AS n FROM (SELECT id FROM audit_logs WHERE id > $1
      AND id < coalesce((SELECT min(id) FROM audit_logs WHERE ts > now() - interval '5 minutes' AND id > $1), 9223372036854775807) ORDER BY id LIMIT 2000) x`, [last.to_id])).rows[0];
    if (!r.n) return;
    const x = await digest(pool, r.a, r.b);
    await pool.query('INSERT INTO audit_seals (from_id, to_id, rows, hash, prev_hash) VALUES ($1, $2, $3, $4, $5)', [r.a, r.b, x.n, link(last.hash, x), last.hash]);
    if (r.n < 2000) return;
  }
}
/** Sprawdza wszystkie pieczęcie. Zwraca { ok, wpisy, od_id – pierwsza niezgodna porcja }. */
async function verify() {
  const seals = (await pool.query('SELECT * FROM audit_seals ORDER BY id')).rows;
  let prev = '', rows = 0, bad = null;
  for (const s of seals) {
    if (s.prev_hash !== prev && prev !== '') { bad = s; break; }
    prev = s.hash;
    if (s.purged_at) continue;
    const x = await digest(pool, s.from_id, s.to_id);
    if (x.n !== s.rows || link(s.prev_hash, x) !== s.hash) { bad = s; break; }
    rows += x.n;
  }
  return { ok: !bad, wpisy: rows, porcje: seals.length, ...(bad ? { od_id: Number(bad.from_id), do_id: Number(bad.to_id) } : {}) };
}
/** Sprawdzenie z zapisem wyniku (Przegląd) i alertem przy niezgodności. */
async function check() {
  await seal();
  const x = { ...await verify(), kiedy: new Date().toISOString() };
  await U.save('bezp.dziennik', x);
  if (!x.ok) await A.raise({ kind: 'dziennik_naruszony', level: 'krytyczny', dedup: 'dziennik', title: 'Dziennik zdarzeń został zmieniony poza aplikacją', details: { wpisy_od: x.od_id, wpisy_do: x.do_id } });
  return x;
}
async function retention() {
  const { u } = await U.get(), months = Math.max(12, u.dziennik_mies), c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query(`SELECT set_config('mxt.retencja', 'tak', true)`);
    // Całymi zapieczętowanymi porcjami – pozostałe pieczęcie nadal się zgadzają.
    const s = (await c.query(`SELECT s.id, s.from_id, s.to_id FROM audit_seals s WHERE purged_at IS NULL AND (SELECT max(ts) FROM audit_logs WHERE id BETWEEN s.from_id AND s.to_id) < least(now() - make_interval(months => $1), now() - interval '366 days') ORDER BY id LIMIT 100`, [months])).rows;
    let n = 0;
    for (const x of s) { n += (await c.query('DELETE FROM audit_logs WHERE id BETWEEN $1 AND $2', [x.from_id, x.to_id])).rowCount; await c.query('UPDATE audit_seals SET purged_at = now() WHERE id = $1', [x.id]); }
    await c.query('COMMIT');
    if (n) await require('../audit').audit({ user: { type: 'system', id: 'retencja', login: 'retencja' } }, 'dziennik.retencja', { details: { usunieto: n, starsze_niz_mies: months } });
    return n;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

module.exports = { track, change, refuse, seal, verify, check, retention };
