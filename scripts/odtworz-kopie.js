// Odtworzenie kopii zapasowej do NOWEJ, PUSTEJ bazy. Skrypt nie nadpisuje istniejących danych: baza z jakąkolwiek tabelą jest odrzucana.
// Użycie: DATABASE_URL=<pusta baza> MXT_SECRET_KEY=<ten sam klucz co przy kopii> node scripts/odtworz-kopie.js plik.mxtkopia
// (gdy kopie szyfrował MXT_BACKUP_KEY – podaj MXT_BACKUP_KEY). Po odtworzeniu ustaw na serwerze DATABASE_URL nowej bazy.
'use strict';
const path = require('path'), { spawnSync } = require('child_process');
const { pool } = require('../db');
const K = require('../lib/bezp/kopie');

(async () => {
  const file = process.argv[2]; if (!file) throw new Error('Podaj plik kopii.');
  if (!K.ready()) throw new Error('Ustaw MXT_SECRET_KEY (albo MXT_BACKUP_KEY) – ten sam, którym zaszyfrowano kopię.');
  const n = (await pool.query(`SELECT count(*)::int AS n FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace`)).rows[0].n;
  if (n) throw new Error(`Ta baza nie jest pusta (${n} tabel). Utwórz nową bazę – skrypt niczego nie nadpisuje.`);
  console.log('Sprawdzanie pliku…'); const info = await K.read(file);
  console.log(`Kopia prawidłowa: ${info.tables} tabel, ${info.rows} wierszy. Tworzenie tabel…`);
  const m = spawnSync(process.execPath, [path.join(__dirname, 'migrate.js')], { env: process.env, encoding: 'utf8' });
  if (m.status) throw new Error('Tworzenie tabel nie powiodło się: ' + m.stderr);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const tabs = (await c.query(`SELECT relname AS t FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace`)).rows.map(x => x.t);
    const fk = (await c.query(`SELECT conrelid::regclass::text AS t, quote_ident(conname) AS n, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`)).rows;
    for (const x of fk) await c.query(`ALTER TABLE ${x.t} DROP CONSTRAINT ${x.n}`);
    for (const t of tabs) await c.query(`ALTER TABLE ${K.q(t)} DISABLE TRIGGER USER`);
    await c.query(`TRUNCATE ${tabs.map(K.q).join(', ')}`);
    const ins = K.inserter(c, 'public.');
    await K.read(file, { table: t => { if (!tabs.includes(t)) throw new Error(`Ta wersja aplikacji nie zna tabeli ${t}. Użyj wersji z dnia kopii.`); }, row: ins.row, end: t => ins.flush(t) });
    for (const x of fk) await c.query(`ALTER TABLE ${x.t} ADD CONSTRAINT ${x.n} ${x.d}`);   // sprawdza spójność powiązań
    for (const t of tabs) await c.query(`ALTER TABLE ${K.q(t)} ENABLE TRIGGER USER`);
    const seq = (await c.query(`SELECT quote_ident(t.relname) AS t, quote_ident(a.attname) AS c, s.oid::regclass::text AS s FROM pg_class s JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i') AND d.classid = 'pg_class'::regclass
      JOIN pg_class t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid WHERE s.relkind = 'S' AND s.relnamespace = 'public'::regnamespace`)).rows;
    for (const x of seq) await c.query(`SELECT setval($1::regclass, greatest((SELECT max(${x.c}) FROM ${x.t}), 1), (SELECT count(*) > 0 FROM ${x.t}))`, [x.s]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  console.log(`Odtworzono ${info.rows} wierszy. Wszyscy logują się od nowa.`);
  await pool.end();
})().catch(async e => { console.error('Błąd:', e.message); await pool.end().catch(() => {}); process.exit(1); });
