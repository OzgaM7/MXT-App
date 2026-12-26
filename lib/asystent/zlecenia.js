'use strict';
// „Zleć zadanie Agentowi AI”: dłuższa praca w tle dla kont z pełnymi uprawnieniami. Osoba zleca i może zamknąć aplikację.
//  - Agent działa przez to samo API i sesję osoby, która zleciła: wylogowanie albo blokada konta od razu odbiera mu dostęp.
//    Ciasteczko sesji i załączniki są tylko w pamięci procesu, nigdy w bazie.
//  - Zwykłe zmiany wykonuje sam, a sprawy ważne zostawia jako plany do zatwierdzenia (plany.js).
//  - Po restarcie serwera przerwana praca nie rusza sama od nowa: część zmian mogła się już zapisać.
// Zapis: system_settings, klucz asystent.zlecenie:<id>, 60 dni.
const crypto = require('crypto');
const { pool } = require('../../db');
const { audit } = require('../audit');
const { full } = require('../bezp/dostep');
const { notify } = require('../notify');
const ops = require('../operations');
const P = require('../pomocnik'), plany = require('./plany'), dokumenty = require('./dokumenty');

const KEY = 'asystent.zlecenie:', MAX_MIN = 12, NARAZ = 2, KROKI = 80;   // 12 minut: krócej niż wylogowanie administratora po bezczynności
const fail = (s, m) => new ops.PolicyError(s, m);
const live = new Map();   // id → { stop }
const save = z => pool.query(`INSERT INTO system_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`, [KEY + z.id, JSON.stringify(z)]);
async function get(user, id) {
  const z = /^[0-9a-f-]{36}$/i.test(String(id)) ? ((await pool.query('SELECT value FROM system_settings WHERE key = $1', [KEY + id])).rows[0] || {}).value : null;
  if (!z || z.owner !== String(user.id)) throw fail(404, 'Nie znaleziono zlecenia.');
  return z;
}

async function start(req, { tekst, files, po }) {
  const user = req.user, pliki = dokumenty.files(files), t = String(tekst || '').trim() || (pliki.length ? 'Zajmij się załącznikiem.' : '');
  if (!full(user)) throw fail(403, 'Zadania Agentowi AI zleca właściciel albo administrator z pełnymi uprawnieniami.');
  if (!t) throw fail(400, 'Napisz, co Agent ma zrobić.');
  if (t.length > 6000) throw fail(400, 'Zadanie może mieć najwyżej 6000 znaków.');
  await P.gotowy();
  const past = []; if (po) { const o = await get(user, po); if (stan(o) === 'pracuje') throw fail(409, 'To zlecenie jeszcze trwa.'); past.push({ role: 'user', content: o.tekst }, { role: 'assistant', content: `${o.wynik || '(praca przerwana)'}\n[dane robocze: ${o.ctx || ''}]` }); }
  const z = { id: crypto.randomUUID(), owner: String(user.id), tekst: t, pliki: pliki.map(f => f.name), stan: 'pracuje', kroki: [], plany: [], utworzono: new Date().toISOString(), ...(po ? { po } : {}) };
  if ([...live.values()].filter(x => x.owner === z.owner).length >= NARAZ) throw fail(429, 'Dwa zlecenia już trwają. Poczekaj, aż jedno się skończy.');
  live.set(z.id, { stop: false, owner: z.owner });
  try {
    await save(z);
    await audit(req, 'agent.zlecenie', { resource: 'zlecenie', resourceId: z.id, details: { pliki: pliki.length } });   // bez treści polecenia
    pool.query(`DELETE FROM system_settings WHERE key LIKE 'asystent.zlecenie:%' AND updated_at < now() - interval '60 days'`).catch(() => {});
  } catch (e) { live.delete(z.id); throw e; }
  // Żądanie HTTP zaraz się skończy: dalej pracuje jego kopia z tym, czego potrzebuje API i dziennik.
  const own = { user, ip: req.ip, headers: { cookie: req.headers.cookie || '' } };
  work(own, z, pliki, past).catch(e => console.error('zlecenie agenta:', e.message));
  return view(user, z);
}

async function work(req, z, files, past) {
  const t0 = Date.now(), ja = live.get(z.id);
  try {
    const out = await P.praca(req, { question: z.tekst, files, past, zlecenie: {
      krok: async t => { if (ja.stop) throw new Error('Zlecenie zostało zatrzymane.'); if (z.kroki.at(-1)?.t !== t) z.kroki = [...z.kroki, { o: new Date().toISOString(), t }].slice(-KROKI); await save(z); },
      plan: async id => { z.plany.push(id); await save(z); },
      koniec: async () => ja.stop || await ops.agentsStopped() ? 'stop' : Date.now() - t0 > MAX_MIN * 60e3 ? 'raport' : ''
    } });
    z.wynik = out.text; z.ctx = out.ctx; z.stan = ja.stop || out.status === 'zatrzymane' ? 'zatrzymane' : 'gotowe';
  } catch (e) {
    z.stan = ja.stop ? 'zatrzymane' : 'blad'; z.wynik = z.plany.length ? 'Praca została przerwana. Poniżej widać, co zdążyło się zapisać.' : 'Praca została przerwana i nic nie zostało zmienione. Spróbuj ponownie.';
  }
  if (z.stan === 'zatrzymane') z.wynik = z.plany.length ? 'Zatrzymano. Poniżej widać, co zdążyło się zapisać.' : 'Zatrzymano. Nic nie zostało zmienione.';
  z.zakonczono = new Date().toISOString();
  try {
    await save(z);
    if (z.stan !== 'zatrzymane') {
      const czeka = (await Promise.all(z.plany.map(async i => plany.view(req.user, await plany.get(i))))).filter(p => p && p.moze_zatwierdzic).length;
      await notify([z.owner], { kind: 'agent.zlecenie', title: z.stan === 'blad' ? 'Agent AI: praca przerwana' : czeka ? 'Agent AI: czeka na Twoją decyzję' : 'Agent AI: zadanie zakończone', body: z.tekst.replace(/\s+/g, ' ').slice(0, 140), link: '/agent?z=' + z.id, dedup: 'zlecenie:' + z.id });
    }
  } finally { live.delete(z.id); }
}
const stan = z => z.stan === 'pracuje' && !live.has(z.id) ? 'przerwane' : z.stan;   // restart serwera w trakcie
async function view(user, z, krotko = false) {
  const s = stan(z), p = krotko ? [] : (await Promise.all(z.plany.map(async i => plany.view(user, await plany.get(i))))).filter(Boolean);
  return { id: z.id, tekst: z.tekst, pliki: z.pliki, stan: s, utworzono: z.utworzono, zakonczono: z.zakonczono || null, krok: s === 'pracuje' ? (z.kroki.at(-1) || {}).t || 'Zaczynam' : '', ...(krotko ? {} : { kroki: z.kroki, plany: p }),
    wynik: s === 'przerwane' ? 'Praca została przerwana przez restart aplikacji. Sprawdź poniżej, co zdążyło się zapisać, i zleć resztę ponownie.' : z.wynik || '' };
}
async function list(user) {
  const rows = (await pool.query(`SELECT value FROM system_settings WHERE key LIKE 'asystent.zlecenie:%' AND value->>'owner' = $1 ORDER BY value->>'utworzono' DESC LIMIT 30`, [String(user.id)])).rows;
  return Promise.all(rows.map(r => view(user, r.value, true)));
}
async function stop(req, id) {
  const z = await get(req.user, id), x = live.get(id); if (!x) throw fail(409, 'To zlecenie już się skończyło.');
  x.stop = true; await audit(req, 'agent.zatrzymanie', { resource: 'zlecenie', resourceId: id });
  return view(req.user, z);
}
module.exports = { start, list, stop, one: async (user, id) => view(user, await get(user, id)) };
