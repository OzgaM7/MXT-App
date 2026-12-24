// Asystent AI pracownika: dostęp dla każdej roli, źródła (tylko opublikowane szkolenia; baza wiedzy tylko dla biura), własne sprawy,
// przekazanie pytania administratorom w Komunikatorze, limity, ustawienia, tryb rzeczywisty z atrapą API Claude (narzędzia, PDF, historia).
'use strict';
const { spawn } = require('child_process'), path = require('path'), http = require('http'), assert = require('assert/strict'), PDFDocument = require('pdfkit');
const { relaxPasswordFlags, testPort, warsawDay } = require('./_setup');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const docs = require('../lib/docs');
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; }, eq = (a, b, m) => { assert.equal(a, b, m); passed++; };
const TAG = Date.now().toString().slice(-6), PASS = 'Pm-Test-2026x';
const pdfOf = t => new Promise(r => { const d = new PDFDocument(), c = []; d.on('data', x => c.push(x)); d.on('end', () => r(Buffer.concat(c))); d.text(t); d.end(); });
// Atrapa: kolejka odpowiedzi modelu; zapisuje otrzymane żądania.
const seen = []; let script = [];
const claude = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
  const body = JSON.parse(b || '{}'); seen.push(body); const next = script.shift();
  if (!next) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"type":"error","error":{"type":"invalid_request_error","message":"x"}}'); }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model, usage: { input_tokens: 1000, output_tokens: 200 }, ...next })); }); });
const say = t => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn' });
const use = (name, input) => ({ content: [{ type: 'tool_use', id: 'tu_' + name, name, input }], stop_reason: 'tool_use' });

(async () => {
  await new Promise(r => claude.listen(0, r));
  const P = testPort(7300, 200), P2 = P + 201, start = (port, env) => spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: port, WORKERS: '0', ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
  const srv = start(P, { AI_MODE: 'test', ANTHROPIC_API_KEY: '' }), srv2 = start(P2, { AI_MODE: 'live', ANTHROPIC_API_KEY: 'sk-ant-test', ANTHROPIC_BASE_URL: 'http://localhost:' + claude.address().port });
  const call = async (port, p, cookie, body, method) => { const r = await fetch(`http://localhost:${port}/api/${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json().catch(() => ({})), h: r.headers }; };
  const restore = await relaxPasswordFlags(pool);
  try {
    for (const p of [P, P2]) for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${p}/api/health`); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const hash = await bcrypt.hash(PASS, 4), id = {}, ck = {};
    // Administratorzy z danych startowych nie biorą udziału w teście (odbiorcami są tylko konta założone tutaj).
    await require('./_setup').asOwner(pool, `UPDATE users SET is_active = false WHERE role = 'administrator'`);
    for (const [k, role] of [['szef', 'administrator'], ['pawel', 'administrator'], ['monter', 'pracownik'], ['monter2', 'pracownik'], ['kier', 'kierownik'], ['ksieg', 'ksiegowosc'], ['ogr', 'ograniczony']]) {
      id[k] = (await pool.query(`INSERT INTO users (login, password_hash, role, full_name, must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`, [`pm.${k}.${TAG}`, hash, role, 'Osoba ' + k])).rows[0].id;
      const lg = await call(P, 'login', null, { login: `pm.${k}.${TAG}`, password: PASS }); ck[k] = (lg.h.get('set-cookie') || '').split(';')[0]; }
    // materiały: szkolenie opublikowane (tekst i PDF), szkic szkolenia, dokument w bazie wiedzy
    const course = async (title, pub) => (await pool.query('INSERT INTO courses (title, is_published) VALUES ($1, $2) RETURNING id', [title, pub])).rows[0].id;
    const mod = async c => (await pool.query(`INSERT INTO modules (course_id, title) VALUES ($1, 'Moduł') RETURNING id`, [c])).rows[0].id;
    const les = async (m, title, content, doc) => (await pool.query(`INSERT INTO lessons (module_id, title, kind, content, document_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [m, title, doc ? 'pdf' : 'tekst', content, doc || null])).rows[0].id;
    const newDoc = async (kind, title, content, file) => { const c = await pool.connect(); try { await c.query('BEGIN'); const d = await docs.createDocument(c, { kind, title }); await docs.addVersion(c, d.id, { content, file, fileName: file ? 'a.pdf' : null, mime: file ? 'application/pdf' : null }); await c.query('COMMIT'); return d.id; } finally { c.release(); } };
    const m1 = await mod(await course('Montaż podzielników', true)), m2 = await mod(await course('Szkic wewnętrzny', false));
    const l1 = await les(m1, 'Plombowanie podzielnika', 'Plombę zakłada się po sprawdzeniu numeru. HASLO-LEKCJI'), pdfDoc = await newDoc('szkolenie', 'Instrukcja', '', await pdfOf('instrukcja'));
    const l2 = await les(m1, 'Instrukcja producenta', 'Opis', pdfDoc), l3 = await les(m2, 'Tajna procedura kalibracji', 'NIEOPUBLIKOWANE');
    const kb = await newDoc('procedura', 'Reklamacje klientów krok po kroku', 'TRESC-WIEDZY');

    // ---------- dostęp i zakres ----------
    eq((await call(P, 'pomocnik')).s, 401, 'bez logowania – brak dostępu');
    for (const k of ['szef', 'monter', 'kier', 'ksieg', 'ogr']) eq((await call(P, 'pomocnik', ck[k])).s, 200, 'asystent dla konta: ' + k);
    const iM = (await call(P, 'pomocnik', ck.monter)).j, iK = (await call(P, 'pomocnik', ck.kier)).j, iS = (await call(P, 'pomocnik', ck.szef)).j;
    eq(iM.materials, 2, 'pracownik: tylko opublikowane lekcje'); eq(iK.materials, 3, 'biuro: lekcje i baza wiedzy');
    eq(iM.recipients.join(), 'Osoba pawel,Osoba szef', 'odbiorcy: administratorzy'); eq(iS.recipients.join(), 'Osoba pawel', 'administrator nie pyta samego siebie');
    ok(!iM.admin && iS.admin.limit_usd === 30, 'koszty widzi tylko administrator');
    // ---------- odpowiedź z materiału ----------
    let r = await call(P, 'pomocnik', ck.monter, { message: 'Jak wygląda plombowanie podzielnika?' });
    ok(r.s === 200 && /HASLO-LEKCJI/.test(r.j.text), 'odpowiedź z treści lekcji'); eq(r.j.sources[0].title, 'Plombowanie podzielnika', 'podane źródło');
    eq(r.j.sources[0].link, null, 'bez linku do modułu, którego konto nie otworzy'); eq(r.j.forwarded_to, null, 'pewna odpowiedź – bez przekazania');
    r = await call(P, 'pomocnik', ck.kier, { message: 'Reklamacje klientów – co robić?' }); ok(/TRESC-WIEDZY/.test(r.j.text) && r.j.sources[0].link === '/wiedza', 'biuro: odpowiedź z bazy wiedzy z linkiem');
    // ---------- brak pewności: przekazanie ----------
    r = await call(P, 'pomocnik', ck.monter, { message: 'Tajna kalibracja reklamacji: ile kosztuje?' });
    ok(!/NIEOPUBLIKOWANE|TRESC-WIEDZY/.test(r.j.text), 'szkic szkolenia i baza wiedzy niewidoczne dla pracownika'); eq(r.j.forwarded_to.length, 2, 'pytanie przekazane obu administratorom');
    for (const k of ['szef', 'pawel']) { const t = (await call(P, 'czat/z/' + id.monter, ck[k])).j.messages; eq(t.length, 1, 'wiadomość w Komunikatorze: ' + k); ok(/Asystenta AI/.test(t[0].body) && /ile kosztuje/.test(t[0].body), 'treść pytania'); }
    const n = (await pool.query(`SELECT user_id, title, body, link FROM notifications WHERE kind = 'pomocnik.pytanie'`)).rows;
    ok(n.length === 2 && n.every(x => !/kosztuje/.test(x.body) && x.link === '/komunikacja?z=' + id.monter), 'powiadomienie bez treści pytania, z linkiem do rozmowy');
    eq((await pool.query(`SELECT count(*)::int AS n FROM chat_messages WHERE body LIKE '%kosztuje%'`)).rows[0].n, 0, 'wiadomość w bazie zaszyfrowana');
    eq((await pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE details::text LIKE '%kosztuje%'`)).rows[0].n, 0, 'rejestr bez treści pytań');
    // ręczne przekazanie
    r = await call(P, 'pomocnik/przekaz', ck.szef, { message: 'Pytanie szefa' }); eq(r.j.forwarded_to.join(), 'Osoba pawel', 'administrator pyta drugiego');
    eq((await call(P, 'pomocnik/przekaz', ck.monter, { message: ' ' })).s, 400, 'puste pytanie odrzucone'); eq((await call(P, 'pomocnik', ck.monter, { message: 'x'.repeat(4001) })).s, 400, 'za długie pytanie odrzucone');

    // ---------- tryb rzeczywisty (atrapa API) ----------
    const inst = (await pool.query(`INSERT INTO installers (name, user_id, is_active) VALUES ('Osoba monter', $1, true) RETURNING id`, [id.monter])).rows[0].id;
    const mk = async (num, site, who) => { const x = (await pool.query(`INSERT INTO installations (number, site_name, addresses, planned_date, status) VALUES ($1,$2,$2,$3,'zaplanowany') RETURNING id`, [num, site, warsawDay(1)])).rows[0].id; if (who) await pool.query('INSERT INTO installation_workers (installation_id, installer_id) VALUES ($1,$2)', [x, who]); };
    await mk('PM/1/' + TAG, 'MOJ-OBIEKT', inst); await mk('PM/2/' + TAG, 'CUDZY-OBIEKT', null);
    script = [use('moje_sprawy', {}), say('Jutro: MOJ-OBIEKT.')];
    r = await call(P2, 'pomocnik', ck.monter, { message: 'Co mam jutro?', history: [{ role: 'assistant', text: 'odrzucone' }, { role: 'user', text: 'Cześć' }, { role: 'assistant', text: 'Dzień dobry' }] });
    eq(r.j.text, 'Jutro: MOJ-OBIEKT.', 'odpowiedź modelu'); const [q1, q2] = seen.slice(-2);
    eq(q1.messages.map(m => m.role).join(), 'user,assistant,user', 'historia rozmowy zaczyna się od pracownika'); ok(!('temperature' in q1) && q1.tools.length === 6, 'sześć narzędzi, bez temperature');
    const sys = q1.system.map(b => b.text).join('\n'); ok(/Plombowanie podzielnika/.test(sys) && !/Tajna procedura|Reklamacje klientów/.test(sys), 'lista materiałów wg uprawnień');
    ok(/Osoba pawel, Osoba szef/.test(sys) && !/Magazyn firmy/.test(sys) && /Moje montaże/.test(sys), 'opis aplikacji wg uprawnień');
    const res1 = JSON.stringify(q2.messages.at(-1)); ok(/MOJ-OBIEKT/.test(res1) && !/CUDZY-OBIEKT/.test(res1), 'tylko własne montaże');
    script = [use('otworz_material', { id: 'lekcja:' + l2 }), say('Zgodnie z instrukcją.')];
    r = await call(P2, 'pomocnik', ck.monter, { message: 'Co mówi instrukcja producenta?' }); const tr = seen.at(-1).messages.at(-1).content[0];
    ok(tr.content[1].type === 'document' && tr.content[1].source.media_type === 'application/pdf', 'PDF przekazany modelowi'); eq(r.j.sources[0].title, 'Instrukcja producenta', 'źródło: PDF');
    script = [use('otworz_material', { id: 'lekcja:' + l3 }), say('Nie wiem.')]; await call(P2, 'pomocnik', ck.kier, { message: 'Szkic?' }); ok(seen.at(-1).messages.at(-1).content[0].is_error, 'szkic szkolenia nie otworzy się po identyfikatorze');
    script = [use('otworz_material', { id: 'dokument:' + kb }), say('Nie wiem.')]; await call(P2, 'pomocnik', ck.monter, { message: 'Dokument?' }); ok(seen.at(-1).messages.at(-1).content[0].is_error, 'baza wiedzy zamknięta dla pracownika także po identyfikatorze');
    script = [use('przekaz_pytanie', { pytanie: 'Czy można montować przy 5 stopniach?', uwaga: 'Brak w materiałach.' }), say('Przekazane.')];
    r = await call(P2, 'pomocnik', ck.monter2, { message: 'Można przy 5 stopniach?' }); eq(r.j.forwarded_to.length, 2, 'model przekazuje pytanie');
    ok(/Brak w materiałach/.test((await call(P, 'czat/z/' + id.monter2, ck.pawel)).j.messages[0].body), 'uwaga asystenta dla administratora');
    script = [{ content: [], stop_reason: 'refusal', stop_details: null }]; r = await call(P2, 'pomocnik', ck.monter2, { message: 'Pytanie z odmową' }); eq(r.j.forwarded_to.length, 2, 'odmowa modelu – pytanie idzie do człowieka');
    script = []; r = await call(P2, 'pomocnik', ck.monter, { message: 'Awaria?' }); ok(r.s === 502 && r.j.can_forward, 'awaria API – czytelny komunikat i możliwość wysłania pytania');
    const u = (await call(P, 'pomocnik', ck.szef)).j.admin; ok(u.pytania >= 9 && u.koszt > 0, 'koszt i liczba pytań dla administratora');
    // ---------- limity i wyłączniki ----------
    eq((await call(P, 'pomocnik/ustawienia', ck.kier, { enabled: true, limit_usd: 5 }, 'PUT')).s, 403, 'ustawienia tylko dla administratora'); eq((await call(P, 'pomocnik/ustawienia', ck.szef, { enabled: true, limit_usd: -1 }, 'PUT')).s, 400, 'błędny limit odrzucony');
    await call(P, 'pomocnik/ustawienia', ck.szef, { enabled: true, limit_usd: 0 }, 'PUT'); r = await call(P, 'pomocnik', ck.monter, { message: 'Plombowanie?' }); ok(r.s === 429 && r.j.can_forward, 'limit kosztów zatrzymuje pytania');
    await call(P, 'pomocnik/ustawienia', ck.szef, { enabled: false, limit_usd: 30 }, 'PUT'); eq((await call(P, 'pomocnik', ck.monter, { message: 'Plombowanie?' })).s, 409, 'wyłączony asystent'); eq((await call(P, 'pomocnik/przekaz', ck.monter, { message: 'Do człowieka' })).s, 200, 'przekazanie działa mimo wyłączenia');
    await call(P, 'pomocnik/ustawienia', ck.szef, { enabled: true, limit_usd: 30 }, 'PUT');
    await call(P, 'security/agents-stop', ck.szef, { stopped: true, reason: 'test' }); eq((await call(P, 'pomocnik', ck.monter, { message: 'Plombowanie?' })).s, 423, 'wyłącznik bezpieczeństwa AI obejmuje asystenta'); await call(P, 'security/agents-stop', ck.szef, { stopped: false });
    await pool.query(`INSERT INTO audit_logs (actor_type, actor_id, action, status) SELECT 'user', $1, 'pomocnik.pytanie', 'ok' FROM generate_series(1, 80)`, [String(id.ogr)]); eq((await call(P, 'pomocnik', ck.ogr, { message: 'Plombowanie?' })).s, 429, 'dzienny limit pytań na osobę');
    void l1; console.log(`Asystent AI pracownika: ${passed} sprawdzeń OK`);
  } finally { srv.kill(); srv2.kill(); claude.close(); await restore(); await pool.end(); }
})().catch(e => { console.error(e); process.exit(1); });
