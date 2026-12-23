// Testy: montaż na osiedlu kończony budynek po budynku z telefonu montera („Zakończ montaż na budynku”).
// Zasięg (tylko własne montaże), walidacja dnia i budynku, brak podwójnego zakończenia, statusy (W toku → Wykonany → W toku po cofnięciu),
// powiadomienie biura, cofanie (monter – tylko swoje, biuro – dowolne), blokada po odbiorze, historia montażu, dziennik audytu.
// Dane robocze z prefiksem [T-MB] i konta tmb.* są sprzątane na końcu.
'use strict';
const { spawn } = require('child_process'), assert = require('assert/strict'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const M = require('../lib/montaz');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; };
const eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
const T = '[T-MB]', S = require('./_setup'), day = n => S.warsawDay(n);

(async () => {
  const PORT = S.testPort(8100, 300), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const call = async (p, body, cookie, method) => {
    const r = await fetch(base + '/api/' + p, { method: method || (body ? 'POST' : 'GET'),
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json().catch(() => ({})), c: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const restoreFlags = await S.relaxPasswordFlags(pool);
  const users = [], customers = [], installs = [], protocols = [], PASS = 'Montaz-Bud-2026x';
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }

    // ---------- reguła liczby budynków ----------
    eq(M.totalOf({ buildings_count: 14, addresses: 'Słoneczna 1' }), 14, 'liczba budynków z montażu');
    eq(M.totalOf({ buildings_count: null, addresses: 'A 1\n\nB 2\n' }), 2, 'bez liczby – liczba adresów');
    eq(M.totalOf({ buildings_count: 0, addresses: '' }), 1, 'montaż jednego budynku z ewidencji – 1');

    // ---------- konta: administrator, kierownik, trzech monterów (dwóch na montażu, jeden spoza) ----------
    const hash = await bcrypt.hash(PASS, 4);
    const mk = async (login, role, extra = []) => {
      const u = (await pool.query(`INSERT INTO users (login, password_hash, role, extra_roles, full_name, must_change_password) VALUES ($1, $2, $3, $4, $5, false) RETURNING id`,
        [login, hash, role, extra, T + ' ' + login])).rows[0];
      users.push(u.id);
      return { id: u.id, c: (await call('login', { login, password: PASS })).c };
    };
    const A = await mk('tmb.admin', 'administrator'), K = await mk('tmb.kier', 'kierownik');
    const MA = await mk('tmb.monter.a', 'pracownik', ['monter']), MC = await mk('tmb.monter.c', 'pracownik', ['monter']), MB = await mk('tmb.monter.b', 'pracownik', ['monter']);
    // Pracownik działu dla każdego montera (jak przy zakładaniu konta w aplikacji).
    const inst = {};
    for (const [k, u] of Object.entries({ MA, MC, MB })) {
      inst[k] = (await pool.query(`INSERT INTO installers (name, user_id, is_monter) VALUES ($1, $2, true) RETURNING id`, [T + ' ' + k, u.id])).rows[0].id;
    }

    // ---------- montaż na osiedlu: 3 budynki, monterzy A i C ----------
    let r = await call('klienci', { kind: 'firma', name: T + ' Spółdzielnia' }, A.c); eq(r.s, 201, 'firma zlecająca'); customers.push(r.j.id);
    r = await call('d1/montaze', { customer_id: r.j.id, site_name: T + ' Osiedle Słoneczne', addresses: 'Słoneczna 1\nSłoneczna 3\nLeśna 7', buildings_count: 3,
      planned_date: day(-1), planned_end: day(5), worker_ids: [inst.MA, inst.MC], allow_clash: true }, A.c);
    eq(r.s, 201, 'montaż dodany'); const X = r.j; installs.push(X.id);

    // ---------- monter: lista i karta z postępem ----------
    r = await call('moje/montaze', null, MA.c);
    let it = r.j.find(x => x.id === X.id);
    ok(it && it.buildings_done === 0 && it.buildings_total === 3, 'lista montera: 0/3 budynków');
    r = await call('moje/montaze/' + X.id, null, MA.c);
    eq(r.s, 200); ok(r.j.buildings.length === 3 && r.j.buildings[2] === 'Leśna 7' && r.j.progress.length === 0 && r.j.back_days === 14, 'karta montera: podpowiedzi budynków, pusty postęp');

    // ---------- zasięg i walidacja ----------
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(0) }, MB.c)).s, 404, 'monter spoza montażu: 404');
    ok((await pool.query(`SELECT 1 FROM audit_logs WHERE action = 'odmowa_dostepu' AND resource_id = $1`, [X.id])).rows.length >= 1, 'próba na cudzym montażu w dzienniku');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(0) }, K.c)).s, 403, 'kierownik nie zgłasza z „Moje montaże”');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: '  ', work_date: day(0) }, MA.c)).s, 400, 'budynek wymagany');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(1) }, MA.c)).s, 400, 'dzień w przyszłości – odrzucony');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(-15) }, MA.c)).s, 400, 'ponad 14 dni wstecz – odrzucony');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: '2026-02-30' }, MA.c)).s, 400, 'nieistniejąca data');
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(0), devices_count: -2 }, MA.c)).s, 400, 'urządzenia: liczba nieujemna');
    eq((await pool.query('SELECT status FROM installations WHERE id = $1', [X.id])).rows[0].status, 'zaplanowany', 'po błędach status bez zmian');

    // ---------- pierwszy budynek: „W toku” ----------
    r = await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 1', work_date: day(0) }, MA.c);
    eq(r.s, 201, 'zakończenie budynku'); ok(r.j.done === 1 && r.j.total === 3 && r.j.status === 'w_toku', 'pierwszy budynek: 1/3, montaż „W toku”');
    r = await call(`moje/montaze/${X.id}/budynki`, { building: '  słoneczna   1 ', work_date: day(0) }, MC.c);
    ok(r.s === 409 && /już zakończony/.test(r.j.error), 'ten sam budynek (inna pisownia) nie dwa razy: ' + r.j.error);
    r = await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 3', work_date: day(-1), devices_count: 24, notes: 'Lokal 5 niedostępny' }, MC.c);
    ok(r.s === 201 && r.j.done === 2 && r.j.status === 'w_toku', 'drugi budynek (wczoraj, inny monter): 2/3');

    // ---------- karta: kto, kiedy, swoje do cofnięcia ----------
    r = await call('moje/montaze/' + X.id, null, MA.c);
    const own = r.j.progress.find(p => p.building === 'Słoneczna 1'), other = r.j.progress.find(p => p.building === 'Słoneczna 3');
    ok(own.mine && !other.mine && other.devices_count === 24 && other.notes === 'Lokal 5 niedostępny' && other.work_date === day(-1) && other.by_name === T + ' MC', 'postęp: dzień, kto, urządzenia, uwagi');
    eq((await call(`moje/montaze/${X.id}/budynki/${other.id}`, null, MA.c, 'DELETE')).s, 403, 'monter nie cofa cudzego zgłoszenia');
    eq((await call(`moje/montaze/${X.id}/budynki/${other.id}`, null, MB.c, 'DELETE')).s, 404, 'monter spoza montażu nie cofa');

    // ---------- biuro widzi postęp ----------
    r = await call('d1/montaze/' + X.id, null, K.c);
    ok(r.j.progress.length === 2 && r.j.buildings_total === 3, 'karta montażu w biurze: 2 z 3 budynków');
    r = await call('d1/montaze?aktualne=1', null, K.c);
    it = r.j.find(x => x.id === X.id); ok(it && it.buildings_done === 2 && it.buildings_total === 3, 'harmonogram: 2/3');

    // ---------- ostatni budynek: „Wykonany” + powiadomienie biura ----------
    r = await call(`moje/montaze/${X.id}/budynki`, { building: 'Leśna 7', work_date: day(0), devices_count: 30 }, MA.c);
    ok(r.s === 201 && r.j.done === 3 && r.j.status === 'wykonany', 'wszystkie budynki: montaż „Wykonany”');
    const nK = (await call('powiadomienia?nowe=1', null, K.c)).j.filter(n => n.kind === 'montaz.wykonany' && n.title.includes(X.number));
    ok(nK.length === 1 && /zakończony – do odbioru/.test(nK[0].title) && nK[0].link.includes('m=' + X.id), 'kierownik dostał powiadomienie „do odbioru”');
    ok((await call('powiadomienia?nowe=1', null, MA.c)).j.every(n => n.kind !== 'montaz.wykonany'), 'monter nie dostaje powiadomienia biura');
    r = await call('moje/montaze', null, MA.c); ok(!r.j.some(x => x.id === X.id), '„Do zrobienia”: wykonany montaż znika z listy');
    r = await call('moje/montaze?zakres=wszystkie', null, MA.c); ok(r.j.some(x => x.id === X.id && x.status === 'wykonany'), '„Ostatnie 90 dni”: wykonany montaż widoczny');

    // ---------- cofnięcie: monter swoje → „W toku”; biuro – dowolne ----------
    const lesna = (await call('moje/montaze/' + X.id, null, MA.c)).j.progress.find(p => p.building === 'Leśna 7');
    r = await call(`moje/montaze/${X.id}/budynki/${lesna.id}`, null, MA.c, 'DELETE');
    ok(r.s === 200 && r.j.done === 2 && r.j.status === 'w_toku', 'cofnięcie ostatniego budynku: z powrotem „W toku”');
    eq((await call(`moje/montaze/${X.id}/budynki/${lesna.id}`, null, MA.c, 'DELETE')).s, 404, 'drugie cofnięcie tego samego wpisu: 404');
    r = await call(`d1/montaze/${X.id}/budynki/${other.id}`, null, K.c, 'DELETE'); ok(r.s === 200 && r.j.done === 1, 'biuro cofa zgłoszenie montera');
    eq((await call(`d1/montaze/${X.id}/budynki/${other.id}`, null, MA.c, 'DELETE')).s, 403, 'monter nie używa ścieżki biura');
    ok((await pool.query(`SELECT count(*)::int n FROM installation_buildings_done WHERE installation_id = $1 AND cancelled_at IS NOT NULL`, [X.id])).rows[0].n === 2, 'cofnięte wpisy zostają w historii');
    r = await call(`moje/montaze/${X.id}/budynki`, { building: 'Leśna 7', work_date: day(0) }, MA.c); eq(r.s, 201, 'po cofnięciu budynek można zakończyć ponownie');

    // ---------- historia: montażu z zakończonymi budynkami nie można usunąć ----------
    r = await call('d1/montaze/' + X.id, null, A.c, 'DELETE');
    ok(r.s === 409 && /zakończone budynki/.test(r.j.error), 'usunięcie zablokowane – zakończone budynki to historia');

    // ---------- edycja w biurze: kolejność dat, kolizja tylko dla montaży do zrobienia ----------
    r = await call('d1/montaze/' + X.id, { planned_date: day(3), planned_end: day(1) }, A.c, 'PATCH'); eq(r.s, 400, 'koniec przed początkiem – odrzucony');
    eq((await call('d1/montaze/' + X.id, { planned_end: day(-9) }, A.c, 'PATCH')).s, 400, 'sam koniec przed początkiem – odrzucony');
    eq((await pool.query('SELECT planned_end FROM installations WHERE id = $1', [X.id])).rows[0].planned_end, day(5), 'po odmowie termin bez zmian');
    r = await call('d1/montaze', { customer_id: customers[0], site_name: T + ' Drugi', addresses: 'Polna 1', planned_date: day(1), worker_ids: [inst.MA], allow_clash: true }, A.c); eq(r.s, 201); installs.push(r.j.id);
    eq((await call('d1/montaze/' + r.j.id, { worker_ids: [inst.MA], notes: 'x' }, A.c, 'PATCH')).s, 409, 'kolizja terminu – pytanie o nakładanie');
    eq((await call('d1/montaze/' + r.j.id, { worker_ids: [inst.MA], status: 'anulowany' }, A.c, 'PATCH')).s, 200, 'anulowanie nie pyta o kolizję terminu');

    // ---------- protokół odbioru: wykaz zakończonych budynków w treści dokumentu ----------
    await pool.query(`UPDATE installations SET status = 'wykonany' WHERE id = $1`, [X.id]);
    r = await call(`d1/montaze/${X.id}/protokol`, { accepted_by: 'Anna Odbiorowa' }, A.c); eq(r.s, 201, 'protokół odbioru');
    const pc = (await pool.query('SELECT content, file_size AS n FROM document_versions WHERE document_id = $1 ORDER BY version DESC LIMIT 1', [r.j.document_id])).rows[0];
    protocols.push(r.j.document_id); pc.content = JSON.parse(pc.content);
    ok(pc.content.budynki.length === 2 && pc.content.budynki.some(b => b.building === 'Leśna 7' && b.work_date === day(0)) && pc.n > 1000, 'protokół zawiera zakończone budynki');
    eq((await call('d1/montaze/' + X.id, { status: 'w_toku' }, A.c, 'PATCH')).s, 409, 'odebrany montaż: statusu nie cofa się edycją');
    eq((await call('d1/montaze/' + X.id, { notes: 'uzupełnione' }, A.c, 'PATCH')).s, 200, 'odebrany montaż: uwagi można uzupełnić');
    r = await call('d1/montaze?najnowsze=1&limit=1', null, A.c); ok(r.j.length === 1 && r.j[0].total_count >= 2, 'długi harmonogram: liczba wszystkich montaży');

    // ---------- po odbiorze (protokół) – bez zmian ----------
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 3', work_date: day(0) }, MA.c)).s, 409, 'odebrany montaż: nie dodaje się budynków');
    const anyId = (await call('moje/montaze/' + X.id, null, MA.c)).j.progress[0].id;
    eq((await call(`moje/montaze/${X.id}/budynki/${anyId}`, null, MA.c, 'DELETE')).s, 409, 'odebrany montaż: nie cofa się budynków');
    await pool.query(`UPDATE installations SET status = 'anulowany' WHERE id = $1`, [X.id]);
    eq((await call(`moje/montaze/${X.id}/budynki`, { building: 'Słoneczna 3', work_date: day(0) }, MA.c)).s, 409, 'anulowany montaż: nie dodaje się budynków');

    // ---------- dziennik audytu ----------
    const au = (await pool.query(`SELECT action, count(*)::int n FROM audit_logs WHERE resource_id = $1 AND action LIKE 'montaz.%' GROUP BY action`, [X.id])).rows;
    const n = a => (au.find(x => x.action === a) || {}).n || 0;
    ok(n('montaz.budynek_zakonczony') === 4 && n('montaz.budynek_cofniety') === 2 && n('montaz.status') >= 3, 'dziennik: zakończenia, cofnięcia, zmiany statusu');

    console.log(`OK: testy kończenia montażu na budynkach przeszły (${passed} sprawdzeń)`);
  } catch (e) {
    console.error('BŁĄD:', e.message); process.exitCode = 1;
  } finally {
    const q = (sql, p) => pool.query(sql, p).catch(e => console.error('sprzątanie:', e.message.slice(0, 160)));
    await q('DELETE FROM notifications WHERE related_id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[])', [installs, users]);
    await q('UPDATE installations SET protocol_document_id = NULL WHERE id = ANY($1::uuid[])', [installs]);
    await q('DELETE FROM documents WHERE id = ANY($1::uuid[])', [protocols]);
    await q('DELETE FROM installations WHERE id = ANY($1::uuid[])', [installs]);
    await q('DELETE FROM installers WHERE user_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM customers WHERE id = ANY($1::uuid[])', [customers]);
    await q('DELETE FROM sessions WHERE user_id = ANY($1::uuid[])', [users]);
    await q('DELETE FROM documents WHERE created_by = ANY($1::uuid[])', [users]); await q('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await restoreFlags();
    srv.kill(); await pool.end();
  }
})();
