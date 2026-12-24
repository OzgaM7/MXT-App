// Test „Moje montaże” bez internetu (Playwright): lista i karta z pamięci telefonu, zakończenie budynku trafia do kolejki,
// wysyła się samo po powrocie sieci (bez podwójnego zapisu), odmowa serwera jest pokazana, otwarcie aplikacji bez sieci,
// wylogowanie czyści zapisane dane. Uruchomienie: npm run test:ui (wymaga Playwright; bez niego test jest pomijany).
'use strict';
const { spawn } = require('child_process'), path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch (e) { console.log('POMINIĘTO: brak modułu playwright (test interfejsu wymaga Playwright i Chromium).'); process.exit(0); }
const S = require('./_setup');
let passed = 0; const fails = [], errs = [];
const ok = (c, m) => { if (c) passed++; else fails.push(m); };

(async () => {
  const PORT = S.testPort(7950, 300), BASE = 'http://localhost:' + PORT, PASS = 'Teren-Test-2026x', tag = Date.now().toString().slice(-6);
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, WORKERS: '0', AI_MODE: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  const T = { users: [], workers: [], customers: [], installs: [], orders: [] };
  const post = async (p, body, cookie, method) => { const r = await fetch(BASE + '/api/' + p, { method: method || 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie || '' }, body: JSON.stringify(body) });
    return { j: await r.json().catch(() => ({})), s: r.status, c: (r.headers.get('set-cookie') || '').split(';')[0] }; };
  let browser;
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const h = await bcrypt.hash(PASS, 4);
    const mk = async (l, role) => { const id = (await pool.query('INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id', [l, h, role, '[T-TER] ' + l])).rows[0].id; T.users.push(id); return id; };
    await mk('tter.admin' + tag, 'administrator'); const mu = await mk('tter.monter' + tag, 'monter');
    let w = (await pool.query('SELECT id FROM installers WHERE user_id = $1', [mu])).rows[0] || (await pool.query('INSERT INTO installers (name, user_id) VALUES ($1, $2) RETURNING id', ['[T-TER] Monter ' + tag, mu])).rows[0];
    await pool.query('UPDATE installers SET is_monter = true, is_active = true WHERE id = $1', [w.id]); T.workers.push(w.id);
    const A = (await post('login', { login: 'tter.admin' + tag, password: PASS })).c;
    const C = (await post('klienci', { kind: 'firma', name: '[T-TER] Zarządca ' + tag }, A)).j; T.customers.push(C.id);
    const X = (await post('d1/montaze', { customer_id: C.id, site_name: '[T-TER] Osiedle', addresses: 'Polna 1\nPolna 2\nPolna 3', buildings_count: 3, planned_date: S.warsawDay(0), worker_ids: [w.id], allow_clash: true }, A)).j; T.installs.push(X.id);
    ok(X.id, 'montaż testowy');
    const done = async () => (await pool.query('SELECT building FROM installation_buildings_done WHERE installation_id = $1 AND cancelled_at IS NULL ORDER BY building', [X.id])).rows.map(x => x.building).join('|');

    await pool.query('UPDATE installers SET is_serwisant = true WHERE id = $1', [w.id]);
    const O = (await pool.query(`INSERT INTO service_orders (number, client_name, contact_phone, address, city, description, status, assign_due, assigned_to, created_by) VALUES ($1, 'Jan Testowy', '600 200 300', 'Leśna 4', 'Toruń', 'Cieknący zawór', 'przypisane', current_date, $2, $2) RETURNING id`, ['T-TER/' + tag, mu])).rows[0]; T.orders.push(O.id);

    browser = await chromium.launch();
    const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'pl-PL' }), p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/'); await p.fill('#login', 'tter.monter' + tag); await p.fill('#password', PASS); await p.click('#login-submit');
    await p.waitForSelector('.job', { state: 'visible' });
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.goto(BASE + '/moje-montaze'); await p.waitForSelector('.job');
    await p.waitForFunction(id => { const c = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('mxt-teren:')))); return c && c.d[id]; }, X.id);
    ok(true, 'karty montaży zapisane w telefonie');

    // ---------- logowanie: kursor ustawiony w polu hasła zaraz po pokazaniu ekranu tam zostaje ----------
    { const c2 = await browser.newContext(), q = await c2.newPage(); await q.goto(BASE + '/');
      const at = await q.evaluate(() => new Promise(done => { const t = () => { const h = document.querySelector('#password'); if (!h.offsetParent) return requestAnimationFrame(t);
        h.focus(); setTimeout(() => done(document.activeElement.id), 300); }; t(); }));
      ok(at === 'password', 'kursor nie ucieka z pola hasła do loginu'); await c2.close(); }

    // ---------- Komunikator w górnym pasku (między dzwonkiem a „Menu”), z licznikiem nieprzeczytanych ----------
    { ok(await p.evaluate(() => { const b = document.querySelector('#chat-open'); return b.previousElementSibling.id === 'bell' && b.nextElementSibling.id === 'menu-toggle' && !b.hidden; }), 'Komunikator między dzwonkiem a Menu');
      const num = () => p.evaluate(() => { const n = document.querySelector('#chat-n'); return n.hidden ? 0 : parseInt(n.textContent, 10); });
      const before = await p.evaluate(async () => { const d = await (await fetch('/api/czat/nieprzeczytane')).json(); return d.razem; });
      const para = (await post('czat/para', { user_id: mu }, A)).j.id; await pool.query(`INSERT INTO chat_messages (sender_id, recipient_id, body) VALUES ($1, $2, '[T-TER] Cześć')`, [T.users[0], mu]);
      await p.evaluate(() => window.MXT.bell()); await p.waitForFunction(n => parseInt(document.querySelector('#chat-n').textContent, 10) === n, before + 1).catch(() => {});
      ok(await num() === before + 1, 'licznik wiadomości: ' + await num() + ' zamiast ' + (before + 1));
      await p.click('#chat-open'); await p.waitForSelector('#cz-q');
      ok(!(await p.$('[data-dtab="/komunikacja"]')) && /Komunikator/.test(await p.textContent('.ws-title')) && await p.getAttribute('#chat-open', 'aria-current') === 'page', 'Komunikator bez pozycji w menu bocznym i dolnym');
      ok(await p.evaluate(() => ![...document.querySelectorAll('#menu button')].some(b => b.textContent.trim() === 'Komunikator')), 'bez pozycji na liście „Menu”');
      await p.click(`[data-r="${para}"]`); await p.waitForSelector('.cz-their');
      await p.waitForFunction(n => (document.querySelector('#chat-n').hidden ? 0 : parseInt(document.querySelector('#chat-n').textContent, 10)) === n, before).catch(() => {});
      ok(await num() === before, 'po przeczytaniu licznik spada');
      await p.goto(BASE + '/moje-montaze'); await p.waitForSelector('.job'); }

    // ---------- bez internetu ----------
    await ctx.setOffline(true);
    await p.reload(); await p.waitForSelector('.job');
    ok(await p.locator('.notice-off', { hasText: 'Brak internetu' }).count() === 1, 'aplikacja otwiera się bez sieci i mówi, że dane są zapisane');
    const finish = async b => { await p.click('.job'); await p.click('#mf-finish'); await p.selectOption('#mf-b', b); await p.fill('#mf-n', '12'); await p.click('#modal button[type=submit]'); await p.waitForSelector('#modal .mf-row:has-text("czeka na wysłanie")'); };
    await finish('Polna 1');
    ok(/1 z 3/.test(await p.textContent('.mf-count')), 'postęp liczy budynek z kolejki');
    await p.keyboard.press('Escape'); await finish('Polna 2'); await p.keyboard.press('Escape');
    ok(/Polna 1, Polna 2/.test(await p.textContent('.notice-off:has-text("Czeka na wysłanie")')), 'lista budynków czekających na wysłanie');
    ok(await done() === '', 'na serwerze jeszcze nic');
    // Polna 2 zapisało w międzyczasie biuro/drugi telefon tego samego montera – nie może powstać duplikat.
    const MC = (await post('login', { login: 'tter.monter' + tag, password: PASS })).c;
    ok((await post(`moje/montaze/${X.id}/budynki`, { building: 'Polna 2', work_date: S.warsawDay(0) }, MC)).s === 201, 'ten sam budynek wysłany wcześniej');

    // ---------- powrót sieci ----------
    await ctx.setOffline(false);
    await p.waitForFunction(() => { const k = Object.keys(localStorage).find(x => x.startsWith('mxt-teren-q:')); return k && JSON.parse(localStorage.getItem(k)).length === 0; }, null, { timeout: 15000 });
    ok(await done() === 'Polna 1|Polna 2', 'kolejka wysłana bez podwójnego zapisu: ' + await done());
    ok((await pool.query('SELECT devices_count n FROM installation_buildings_done WHERE installation_id = $1 AND building = $2', [X.id, 'Polna 1'])).rows[0].n === 12, 'liczba urządzeń z formularza');
    await p.waitForFunction(() => !document.querySelector('.notice-off')); ok(/2\/3/.test(await p.textContent('.job')), 'lista odświeżona po wysłaniu');

    // ---------- odmowa serwera: montaż anulowany w międzyczasie ----------
    await ctx.setOffline(true); await p.reload(); await p.waitForSelector('.job'); await finish('Polna 3'); await p.keyboard.press('Escape');
    await pool.query(`UPDATE installations SET status = 'anulowany' WHERE id = $1`, [X.id]);
    await ctx.setOffline(false); await p.waitForSelector('.mf-refused', { timeout: 15000 });
    ok(/Polna 3/.test(await p.textContent('.mf-refused')) && /anulowany/.test(await p.textContent('.mf-refused')), 'odmowa pokazana z powodem');
    await p.click('[data-drop]'); await p.waitForFunction(() => !document.querySelector('.mf-refused')); ok(true, 'odrzucone zgłoszenie można usunąć');

    // ---------- Moje serwisy: podgląd bez internetu ----------
    await p.goto(BASE + '/moje-serwisy'); await p.waitForSelector('.job');
    await p.waitForFunction(id => { const c = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('mxt-teren:serwis:')))); return c && c.d[id]; }, O.id);
    await ctx.setOffline(true); await p.reload(); await p.waitForSelector('.job');
    ok(await p.locator('.notice-off', { hasText: 'Brak internetu' }).count() === 1, 'serwisy: lista bez sieci');
    await p.click('.job'); await p.waitForSelector('#modal:not([hidden]) .job-addr');
    ok(/Leśna 4/.test(await p.textContent('#modal')) && /600 200 300/.test(await p.textContent('#modal')) && await p.locator('#sc-actions [data-a]').count() === 0, 'serwisy: karta z adresem i telefonem, bez przycisków zapisu');
    await p.keyboard.press('Escape'); await ctx.setOffline(false); await p.goto(BASE + '/moje-serwisy'); await p.waitForSelector('.job'); await p.click('.job');
    await p.waitForSelector('#sc-actions [data-a="start"]'); ok(await p.locator('.notice-off').count() === 0, 'serwisy: po powrocie sieci pełna karta'); await p.keyboard.press('Escape');

    // ---------- wylogowanie ----------
    await p.click('#menu-toggle'); await p.click('.menu-out'); await p.waitForSelector('#login', { state: 'visible' });
    ok(await p.evaluate(() => !Object.keys(localStorage).some(k => k === 'mxt-me' || k.startsWith('mxt-teren:'))), 'wylogowanie usuwa zapisane dane');
    await ctx.setOffline(true); await p.reload(); await p.waitForSelector('#login', { state: 'visible' }); ok(true, 'po wylogowaniu bez sieci – ekran logowania');
    ok(!errs.length, 'błędy JS: ' + errs.join(' | '));
  } catch (e) { fails.push('wyjątek: ' + e.message.split('\n').slice(0, 4).join(' ')); }
  finally {
    if (browser) await browser.close();
    await pool.query('DELETE FROM notifications WHERE user_id = ANY($1::uuid[]) OR related_id = ANY($2::uuid[])', [T.users, T.installs]);
    await pool.query('DELETE FROM installations WHERE id = ANY($1::uuid[])', [T.installs]);
    await pool.query('DELETE FROM service_orders WHERE id = ANY($1::uuid[])', [T.orders]);
    await pool.query('DELETE FROM customers WHERE id = ANY($1::uuid[])', [T.customers]);
    await pool.query('DELETE FROM installers WHERE id = ANY($1::uuid[])', [T.workers]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [T.users]).catch(() => {});
    await pool.end(); srv.kill();
  }
  if (fails.length) { console.log('BŁĄD (' + passed + ' OK):\n- ' + fails.join('\n- ')); process.exit(1); }
  console.log(`OK – ${passed} sprawdzeń (Moje montaże bez internetu)`);
})();
