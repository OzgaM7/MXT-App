'use strict';
// Kopie zapasowe całej bazy (dane i dokumenty – pliki są w bazie): spójny odczyt → NDJSON → gzip → AES-256-GCM.
// Kopia ma status „ok” dopiero po ponownym odczytaniu pliku, odszyfrowaniu i przeliczeniu wierszy każdej tabeli.
// Próba odtworzenia wstawia wszystkie wiersze do tabel tymczasowych i porównuje ich skróty z kopią (danych aplikacji nie dotyka).
// Pełne odtworzenie do pustej bazy: scripts/odtworz-kopie.js.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), zlib = require('zlib'), readline = require('readline');
const { pipeline } = require('stream/promises'), { Transform, PassThrough } = require('stream');
const { pool } = require('../../db');
const S3 = require('./s3'), U = require('./ustawienia'), A = require('./alerty');

const MAGIC = Buffer.from('MXTKOPIA1');
const SKIP = new Set(['sessions', 'auth_challenges', 'login_limits', 'chat_todevice']);   // stan chwilowy: po odtworzeniu każdy loguje się od nowa
const master = () => process.env.MXT_BACKUP_KEY || process.env.MXT_SECRET_KEY || '';
const ready = () => master().length >= 32;
const keyFor = salt => Buffer.from(crypto.hkdfSync('sha256', master(), salt, 'mxt-kopia', 32));
const dir = () => { const d = path.join(os.tmpdir(), 'mxt-kopie'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
const fileOf = id => path.join(dir(), id + '.mxtkopia');
const q = s => '"' + s.replace(/"/g, '""') + '"';
const xor = (acc, line) => { const h = crypto.createHash('sha256').update(line).digest(); for (let i = 0; i < 32; i++) acc[i] ^= h[i]; };
const tablesOf = async c => (await c.query(`SELECT c.relname AS t, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.atttypid = 'bytea'::regtype AND a.attnum > 0) AS files
  FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY 1`)).rows.filter(x => !SKIP.has(x.t));

/** Zapis kopii do pliku. Zwraca { size, sha256, tables, rows }. */
async function dump(file) {
  const c = await pool.connect(), salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(salt), iv), src = new PassThrough({ highWaterMark: 1 << 20 }), hash = crypto.createHash('sha256');
  let size = 0; const meter = () => new Transform({ transform(b, _, cb) { hash.update(b); size += b.length; cb(null, b); } });
  const out = fs.createWriteStream(file, { mode: 0o600 }), head = Buffer.concat([MAGIC, salt, iv]);
  // Nagłówek na początku i znacznik autentyczności (GCM) na końcu pliku.
  const wrap = new Transform({ transform(b, _, cb) { if (!this.on_) { this.on_ = true; this.push(head); } cb(null, b); }, flush(cb) { this.push(cipher.getAuthTag()); cb(); } });
  const done = pipeline(src, zlib.createGzip({ level: 6 }), cipher, wrap, meter(), out);
  done.catch(() => {});
  const write = async s => { if (!src.write(s + '\n')) await Promise.race([new Promise(ok => src.once('drain', ok)), done]); };
  let rows = 0, tables = 0;
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await write(JSON.stringify({ mxt: 1, utworzono: new Date().toISOString() }));
    for (const { t, files } of await tablesOf(c)) {
      const acc = Buffer.alloc(32); let n = 0;
      await write(JSON.stringify({ t }));
      await c.query(`DECLARE k NO SCROLL CURSOR FOR SELECT to_jsonb(x)::text AS r FROM ${q(t)} x`);
      for (;;) {
        const b = (await c.query(`FETCH ${files ? 5 : 500} FROM k`)).rows; if (!b.length) break;
        for (const { r } of b) { xor(acc, r); n++; await write(r); }
      }
      await c.query('CLOSE k');
      await write(JSON.stringify({ koniec: t, n, skrot: acc.toString('hex') })); rows += n; tables++;
    }
    await write(JSON.stringify({ mxt_koniec: true, tables, rows })); src.end(); await done;
  } catch (e) { src.destroy(e); await done.catch(() => {}); throw e; } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  return { size, sha256: hash.digest('hex'), tables, rows };
}

/** Odczyt kopii: wywołuje on.table(t), on.row(t, tekst), on.end(t, n, skrot). Rzuca błąd, gdy plik jest uszkodzony lub niepełny. */
async function read(file, on = {}, key = keyFor) {
  const size = fs.statSync(file).size, fd = fs.openSync(file, 'r'), head = Buffer.alloc(37), tag = Buffer.alloc(16);
  try { fs.readSync(fd, head, 0, 37, 0); fs.readSync(fd, tag, 0, 16, size - 16); } finally { fs.closeSync(fd); }
  if (!head.subarray(0, 9).equals(MAGIC)) throw new Error('To nie jest plik kopii MXT.');
  const d = crypto.createDecipheriv('aes-256-gcm', key(head.subarray(9, 25)), head.subarray(25, 37)); d.setAuthTag(tag);
  const gun = zlib.createGunzip(), text = new PassThrough();
  const run = pipeline(fs.createReadStream(file, { start: 37, end: size - 17 }), d, gun, text); run.catch(() => {});
  let t = null, n = 0, acc = null, rows = 0, tables = 0, end = null;
  const hash = [];
  for await (const line of readline.createInterface({ input: text, crlfDelay: Infinity })) {
    if (!t) {
      const h = JSON.parse(line);
      if (h.t) { t = h.t; n = 0; acc = Buffer.alloc(32); if (on.table) await on.table(t); } else if (h.mxt_koniec) end = h;
    } else if (line.startsWith('{"koniec":')) {
      const h = JSON.parse(line);
      if (h.koniec !== t || h.n !== n || h.skrot !== acc.toString('hex')) throw new Error(`Kopia uszkodzona: tabela ${t}.`);
      if (on.end) await on.end(t, n, h.skrot);
      hash.push(t); rows += n; tables++; t = null;
    } else { xor(acc, line); n++; if (on.row) await on.row(t, line); }
  }
  await run;   // tu wychodzi błąd odszyfrowania (podmieniony albo ucięty plik)
  if (!end || end.rows !== rows || end.tables !== tables) throw new Error('Kopia jest niepełna.');
  return { tables, rows };
}

/** Wstawianie wierszy porcjami przez jsonb_populate_record (bez kolumn wyliczanych). */
function inserter(c, schema = '') {
  const cols = new Map(); let buf = [], size = 0;
  const flush = async t => {
    if (!buf.length) return;
    if (!cols.has(t)) cols.set(t, (await c.query(`SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) AS l FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`, ['public.' + q(t)])).rows[0].l);
    const l = cols.get(t);
    await c.query(`INSERT INTO ${schema}${q(t)} (${l}) OVERRIDING SYSTEM VALUE SELECT ${l} FROM unnest($1::text[]) AS j, jsonb_populate_record(NULL::public.${q(t)}, j::jsonb)`, [buf]);
    buf = []; size = 0;
  };
  return { row: async (t, line) => { buf.push(line); size += line.length; if (buf.length >= 500 || size > 8e6) await flush(t); }, flush };
}
/** Próba odtworzenia: każda tabela trafia do tabeli tymczasowej i jest porównywana z kopią wiersz po wierszu. */
async function tryRestore(file) {
  const c = await pool.connect(), ins = inserter(c, 'pg_temp.');
  try {
    await c.query('BEGIN');
    await read(file, {
      table: t => c.query(`CREATE TEMP TABLE ${q(t)} (LIKE public.${q(t)} INCLUDING GENERATED INCLUDING IDENTITY) ON COMMIT DROP`),
      row: ins.row,
      end: async (t, n, want) => {
        await ins.flush(t);
        const acc = Buffer.alloc(32); let k = 0;
        await c.query(`DECLARE k NO SCROLL CURSOR FOR SELECT to_jsonb(x)::text AS r FROM pg_temp.${q(t)} x`);
        for (;;) { const b = (await c.query('FETCH 50 FROM k')).rows; if (!b.length) break; for (const { r } of b) { xor(acc, r); k++; } }
        await c.query('CLOSE k'); await c.query(`DROP TABLE pg_temp.${q(t)}`);
        if (k !== n || acc.toString('hex') !== want) throw new Error(`Odtworzona tabela ${t} różni się od kopii.`);
      }
    });
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
}

const row = id => pool.query('SELECT * FROM backups WHERE id = $1', [id]).then(r => r.rows[0]);
const drop = f => { try { fs.unlinkSync(f); } catch (e) { /* już usunięty */ } };
const system = { user: { type: 'system', id: 'kopie', login: 'kopie zapasowe' } };
const log = (req, action, o) => require('../audit').audit(req || system, action, { resource: 'backups', ...o });
let busy = false;

/** Wykonuje kopię. Bez zewnętrznego magazynu plik czeka godzinę na pobranie przez właściciela. */
async function make({ trigger = 'reczna', user = null, req = null } = {}) {
  if (!ready()) throw Object.assign(new Error('Kopie wymagają klucza szyfrowania: ustaw na serwerze MXT_SECRET_KEY albo MXT_BACKUP_KEY (co najmniej 32 znaki).'), { status: 409 });
  if (busy) throw Object.assign(new Error('Kopia jest właśnie wykonywana.'), { status: 409 });
  busy = true;
  const id = (await pool.query('INSERT INTO backups (trigger, created_by) VALUES ($1, $2) RETURNING id', [trigger, user && user.id]).catch(e => { busy = false; throw e; })).rows[0].id, file = fileOf(id), back = file + '.kontrola';
  try {
    const d = await dump(file), key = `mxt-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${id.slice(0, 8)}.mxtkopia`, out = S3.configured();
    if (out) {
      await S3.put(key, file, d.size, d.sha256);
      await pipeline(await S3.get(key), fs.createWriteStream(back, { mode: 0o600 }));   // sprawdzamy to, co naprawdę leży w magazynie
    }
    const seen = await read(out ? back : file);
    if (seen.rows !== d.rows) throw new Error('Odczytana kopia ma inną liczbę wierszy.');
    await pool.query(`UPDATE backups SET status = 'ok', finished_at = now(), verified_at = now(), place = $2, object_key = $3, size_bytes = $4, sha256 = $5, tables = $6, rows = $7 WHERE id = $1`,
      [id, out ? 'zewnetrzne' : 'tymczasowa', out ? key : '', d.size, d.sha256, d.tables, d.rows]);
    await log(req, 'kopia.wykonanie', { resourceId: id, details: { miejsce: out ? S3.place() : 'do pobrania', rozmiar: d.size, wiersze: d.rows, tryb: trigger } });
    if (out) await clean();
    return row(id);
  } catch (e) {
    console.error('kopia zapasowa:', e.message);
    await pool.query(`UPDATE backups SET status = 'blad', finished_at = now(), error = $2 WHERE id = $1`, [id, String(e.message).slice(0, 300)]);
    await log(req, 'kopia.wykonanie', { status: 'blad', resourceId: id, details: { powod: e.message } });
    await A.raise({ kind: 'kopia_nieudana', level: 'krytyczny', dedup: 'kopia', title: 'Kopia zapasowa nie powiodła się', details: { powod: e.message } });
    drop(file); return row(id);
  } finally { busy = false; drop(back); if (S3.configured()) drop(file); }
}
/** Plik kopii na dysku: lokalny albo ściągnięty z magazynu; sprawdza skrót. */
async function fetchFile(b) {
  const f = fileOf(b.id); if (fs.existsSync(f)) return { f, temp: false };
  if (b.place !== 'zewnetrzne' || b.removed_at || !S3.configured()) return null;
  const t = f + '.' + crypto.randomBytes(4).toString('hex');
  try { await pipeline(await S3.get(b.object_key), fs.createWriteStream(t, { mode: 0o600 })); } catch (e) { drop(t); throw e; }
  return { f: t, temp: true };
}
async function test(id, req = null) {
  const b = await row(id); if (!b || b.status !== 'ok') throw Object.assign(new Error('Nie znaleziono prawidłowej kopii.'), { status: 404 });
  if (busy) throw Object.assign(new Error('Trwa inna operacja na kopiach.'), { status: 409 });
  busy = true; let x = null, error = '';
  try {
    x = await fetchFile(b); if (!x) throw Object.assign(new Error('Plik tej kopii nie jest już dostępny na serwerze.'), { status: 409 });
    await tryRestore(x.f);
  } catch (e) { if (e.status) throw e; error = e.message; console.error('test odtworzenia:', e.message); } finally { busy = false; if (x && x.temp) drop(x.f); }
  await pool.query('UPDATE backups SET restore_ok = $2, restore_at = now(), error = $3 WHERE id = $1', [id, !error, error.slice(0, 300)]);
  await log(req, 'kopia.test_odtworzenia', { status: error ? 'blad' : 'ok', resourceId: id, details: error ? { powod: error } : { wiersze: Number(b.rows) } });
  if (error) await A.raise({ kind: 'kopia_nieudana', level: 'krytyczny', dedup: 'test', title: 'Próba odtworzenia kopii nie powiodła się', details: { powod: error } });
  return row(id);
}
async function clean() {
  const { u } = await U.get();
  for (const b of (await pool.query(`SELECT id, object_key FROM backups WHERE place = 'zewnetrzne' AND status = 'ok' AND removed_at IS NULL ORDER BY started_at DESC OFFSET $1`, [u.kopie_zostaw])).rows) {
    try { await S3.remove(b.object_key); await pool.query('UPDATE backups SET removed_at = now() WHERE id = $1', [b.id]); } catch (e) { console.error('czyszczenie kopii:', e.message); }
  }
}
/** Harmonogram: kopia raz dziennie i próba odtworzenia co kopie_test_dni (tylko z zewnętrznym magazynem). */
async function tick(now = new Date()) {
  // Pliki czekające na pobranie znikają po godzinie; kopia przerwana restartem serwera to błąd, nie „w toku”.
  for (const f of fs.readdirSync(dir())) { const p = path.join(dir(), f); try { if (Date.now() - fs.statSync(p).mtimeMs > 36e5) drop(p); } catch (e) { /* zniknął */ } }
  if (!busy) await pool.query(`UPDATE backups SET status = 'blad', finished_at = now(), error = 'Przerwana (restart serwera).' WHERE status = 'w_toku' AND started_at < now() - interval '30 minutes'`);
  if (!S3.configured() || !ready() || busy) return null;
  const { u } = await U.get(), l = require('../scheduler').localNow('Europe/Warsaw', now);
  if (Number(l.time.slice(0, 2)) >= u.kopie_godzina && (await pool.query(`INSERT INTO scheduled_runs (job, run_date) VALUES ('kopia', $1) ON CONFLICT DO NOTHING RETURNING job`, [l.date])).rows[0]) return make({ trigger: 'harmonogram' });
  const last = (await pool.query(`SELECT id FROM backups WHERE status = 'ok' AND place = 'zewnetrzne' AND removed_at IS NULL ORDER BY started_at DESC LIMIT 1`)).rows[0];
  if (last && !(await pool.query(`SELECT 1 FROM backups WHERE restore_at > now() - make_interval(days => $1)`, [u.kopie_test_dni])).rows[0]) return test(last.id);
  return null;
}
async function status() {
  const last = (await pool.query(`SELECT * FROM backups WHERE status = 'ok' AND verified_at IS NOT NULL AND place IN ('zewnetrzne', 'pobrana') ORDER BY started_at DESC LIMIT 1`)).rows[0] || null;
  const fail = (await pool.query(`SELECT started_at, error FROM backups WHERE status = 'blad' ORDER BY started_at DESC LIMIT 1`)).rows[0] || null;
  const tested = (await pool.query('SELECT restore_at, restore_ok FROM backups WHERE restore_at IS NOT NULL ORDER BY restore_at DESC LIMIT 1')).rows[0] || null;
  return { gotowe: ready(), zewnetrzne: S3.configured(), miejsce: S3.place(), trwa: busy, ostatnia: last, blad: fail && (!last || fail.started_at > last.started_at) ? fail : null, test: tested };
}

module.exports = { ready, dump, read, inserter, tryRestore, make, test, fetchFile, drop, tick, status, tablesOf, SKIP, q, keyFor, fileOf };
