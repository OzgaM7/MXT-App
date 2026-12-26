// Wszystkie testy równolegle: każdy zestaw dostaje własną kopię bazy (CREATE DATABASE … TEMPLATE), po teście kopia jest usuwana.
// Użycie: DATABASE_URL=postgresql://postgres@localhost:5433/mxt npm run test:szybko [-- fragment-nazwy …]
// Tylko lokalna baza – skrypt odmawia pracy z serwerem zdalnym.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');
const url = new URL(process.env.DATABASE_URL || 'postgresql://postgres@localhost:5433/mxt');
if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) { console.error('Testy działają tylko na lokalnej bazie.'); process.exit(2); }
const root = path.join(__dirname, '..'), pkg = require('../package.json');
const only = process.argv.slice(2);
const suites = [...pkg.scripts.test.matchAll(/test\/([\w-]+)\.js/g)].map(m => m[1]).concat('ui-erp', 'ui-teren', 'ui-czat', 'ui-agent').filter(n => !only.length || only.some(o => n.includes(o)));
const withDb = db => { const u = new URL(url); u.pathname = '/' + db; return u.toString(); };
const LIMIT = Math.max(1, Number(process.env.TEST_JOBS) || Math.min(6, os.cpus().length));
const TPL = 'mxt_test_szablon', run = (args, env) => new Promise(r => { let out = ''; const c = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env } });
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', code => r({ code, out })); });
(async () => {
  const t0 = Date.now(), adm = new Client({ connectionString: withDb('postgres') }); await adm.connect();
  await adm.query(`DROP DATABASE IF EXISTS ${TPL} WITH (FORCE)`); await adm.query(`CREATE DATABASE ${TPL}`);
  const mig = await run(['scripts/migrate.js'], { DATABASE_URL: withDb(TPL) });
  if (mig.code) { console.error(mig.out); process.exit(1); }
  const queue = suites.slice(), bad = [];
  // CREATE DATABASE … TEMPLATE wymaga wyłączności na szablonie – kopie powstają po kolei.
  let lock = Promise.resolve(); const seq = f => (lock = lock.then(f, f));
  await Promise.all(Array.from({ length: LIMIT }, async () => {
    for (let s; (s = queue.shift());) {
      const db = 'mxt_test_' + s.replace(/-/g, '_'), t = Date.now();
      await seq(async () => { await adm.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`); await adm.query(`CREATE DATABASE ${db} TEMPLATE ${TPL}`); });
      const r = await run([`test/${s}.js`], { DATABASE_URL: withDb(db), TEST_PORTS: String(9000 + 1000 * suites.indexOf(s)) });
      console.log(`${r.code ? 'BŁĄD' : 'OK  '} ${s} (${((Date.now() - t) / 1000).toFixed(0)} s) ${(r.out.trim().split('\n').pop() || '').slice(0, 160)}`);
      if (r.code) bad.push([s, r.out]);
      await seq(() => adm.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`));
    }
  }));
  await adm.query(`DROP DATABASE IF EXISTS ${TPL} WITH (FORCE)`); await adm.end();
  for (const [s, out] of bad) console.log(`\n===== ${s} =====\n${out.split('\n').slice(-40).join('\n')}`);
  console.log(`\n${bad.length ? 'BŁĄD' : 'OK'}: ${suites.length - bad.length}/${suites.length} zestawów, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
