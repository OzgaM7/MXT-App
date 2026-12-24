'use strict';
// Sesja szyfrowania Komunikatora w przeglądarce: ładuje bibliotekę, pilnuje jednej karty naraz, blokady czatu i sygnałów na żywo.
// Ekran rozmów (public/czat.js), Asystent i pytania do właściciela korzystają z niej przez window.MXT_CZAT.
(() => {
  const me = () => (window.MXT && window.MXT.user()) || null;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* tryb prywatny */ } }, del: k => { try { localStorage.removeItem(k); } catch (e) { /* jw. */ } } };
  const err = (m, kod, status) => Object.assign(new Error(m), { kod, status });

  // ---------- zapytania do serwera (z nagłówkiem urządzenia) ----------
  const url = p => '/api/' + p;
  async function fail(r) {
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !j.code) window.MXT.api('czat/nieprzeczytane').catch(() => {});   // sesja aplikacji wygasła – ekran logowania
    return err(j.error || `Błąd połączenia (${r.status})`, j.code, r.status);
  }
  async function http(p, o) { try { return await fetch(url(p), { credentials: 'same-origin', cache: 'no-store', ...o }); } catch (e) { throw err('Brak połączenia z serwerem.', 'siec'); } }
  async function api(metoda, p, dane, naglowki = {}, again) {
    const r = await http(p, { method: metoda, headers: { ...(metoda === 'GET' ? {} : { 'Content-Type': 'application/json' }), ...naglowki }, body: metoda === 'GET' ? undefined : JSON.stringify(dane || {}) });
    if (r.ok) return r.json();
    const e = await fail(r); if (e.kod === 'potwierdz' && !again) { await window.MXT_KONTO.confirm(); return api(metoda, p, dane, naglowki, true); } throw e;
  }
  const wyslijPlik = async (p, b, h) => { const r = await http(p, { method: 'POST', headers: { ...h, 'Content-Type': 'application/octet-stream' }, body: b }); if (!r.ok) throw await fail(r); return r.json(); };
  const pobierzPlik = async (p, h) => { const r = await http(p, { headers: h }); if (!r.ok) throw await fail(r); return new Uint8Array(await r.arrayBuffer()); };

  // ---------- biblioteka i lokalna baza kluczy ----------
  let libP = null;
  function lib() {
    if (!libP) libP = (async () => {
      const base = document.documentElement.dataset.krypto;
      if (!base || typeof WebAssembly !== 'object' || !window.indexedDB || !crypto.subtle) throw err('Ta przeglądarka nie obsługuje szyfrowania. Zaktualizuj ją lub użyj innej.', 'przegladarka');
      const L = await import(base + '/index.mjs'); await L.initAsync(new URL(base + '/pkg/matrix_sdk_crypto_wasm_bg.wasm', location.origin)); return L;
    })().catch(e => { libP = null; throw e.kod ? e : err('Nie udało się wczytać szyfrowania. Sprawdź połączenie i spróbuj ponownie.', 'siec'); });
    return libP;
  }
  const usunBaze = name => Promise.all(['::matrix-sdk-crypto', '::matrix-sdk-crypto-meta'].map(s => new Promise(r => { const q = indexedDB.deleteDatabase(name + s); q.onsuccess = q.onerror = q.onblocked = r; })));

  // ---------- jedna karta przeglądarki naraz ----------
  const bc = window.BroadcastChannel ? new BroadcastChannel('mxt-czat') : null;
  let oddaj = null;   // zwalnia blokadę karty
  function zajmij(id, { czekaj }) {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((ok, no) => {
      const run = lock => { if (!lock) return ok(false); return new Promise(free => { oddaj = free; ok(true); }); };
      const ctl = new AbortController(), t = czekaj && setTimeout(() => ctl.abort(), 4000);
      navigator.locks.request('mxt-czat-' + id, czekaj ? { signal: ctl.signal } : { ifAvailable: true }, l => { clearTimeout(t); return run(l); })
        .catch(e => { clearTimeout(t); if (e.name !== 'AbortError') return no(e); ok(false); });
    });
  }
  if (bc) bc.onmessage = e => { if (e.data && e.data.co === 'przejmij' && e.data.id === (me() || {}).id && s) zamknij('inna-karta'); };

  // ---------- stan ----------
  let s = null, uid = null, faza = 'off', blad = null, tlo = false, ws = null, wsT = 0, wsN = 0, tick = null, ruch = Date.now(), startP = null;
  const subs = new Set(), emit = (co, x) => { for (const f of [...subs]) try { f(co, x); } catch (e) { console.error(e); } };
  const ustaw = f => { if (f !== faza) { faza = f; emit('faza', f); } };

  /** Uruchamia szyfrowanie. tlo: krótka wizyta bez ekranu (klucze i historia dla innych), nie zabiera sesji innej karcie. */
  function start(o = {}) { if (startP) return startP.then(() => (!o.tlo && tlo ? (tlo = false, na(), faza) : faza)); startP = _start(o).finally(() => { startP = null; }); return startP; }
  async function _start({ tlo: bg = false, odblokuj } = {}) {
    const u = me(); if (!u) return faza;
    if (s && uid === u.id && ['gotowy', 'niepotwierdzone'].includes(faza)) { if (!bg) { tlo = false; na(); } return faza; }
    blad = null; if (!bg && !odblokuj) ustaw('laduje'); tlo = bg;   // przy odblokowaniu zostaje ekran PIN-u z miejscem na komunikat
    try {
      if (s && uid !== u.id) await zamknij('off');
      if (!oddaj) {
        let ok = await zajmij(u.id, { czekaj: false });
        if (!ok && bg) { ustaw('off'); return faza; }
        if (!ok) { if (bc) bc.postMessage({ co: 'przejmij', id: u.id }); ok = await zajmij(u.id, { czekaj: true }); }
        if (!ok) { ustaw('inna-karta'); return faza; }
      }
      const L = await lib(); uid = u.id;
      if (!s) s = new window.MXT_E2E.Silnik({
        me: u.id, lib: L, api, wyslijPlik, pobierzPlik, pamiec: store, baza: (n, k) => L.StoreHandle.openWithKey(n, k), usunBaze,
        nowe: () => emit('nowe'), log: (t, e) => console.warn('komunikator:', t, e && e.message)
      });
      const f = await s.start(odblokuj); ruch = Date.now();
      if (f === 'gotowy') { s.przekazHistorie().catch(() => {}); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
      ustaw(f); if (!bg) na(); return f;
    } catch (e) {
      if (odblokuj && e.kod === 'blokada') { ustaw('zablokowany'); throw e; }
      blad = e; if (oddaj) { oddaj(); oddaj = null; } if (s) { const x = s; s = null; x.zamknij().catch(() => {}); } ustaw(bg ? 'off' : 'blad'); return faza;
    }
  }
  async function zamknij(f = 'off') {
    off(); const x = s; s = null; ustaw(f);
    if (x) await x.zamknij().catch(() => {});
    if (oddaj) { oddaj(); oddaj = null; }
  }

  // ---------- na żywo: WebSocket, a bez niego odpytywanie ----------
  function na() {
    ruch = Date.now(); if (!tick) tick = setInterval(puls, 5000); polacz();
  }
  function off() { clearInterval(tick); tick = null; clearTimeout(wsT); wsT = 0; if (ws) { const w = ws; ws = null; w.onclose = null; w.close(); } }
  function polacz() {
    if (ws || tlo || !me()) return; clearTimeout(wsT); wsT = 0;
    let w; try { w = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws/czat'); } catch (e) { return; }
    ws = w; w.onopen = () => { wsN = 0; emit('lista'); };
    w.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } if (m.t === 'k') synchro(); else emit(m.t === 'l' ? 'lista' : m.t === 'o' ? 'odczyt' : 'pokoj', m.r); };
    w.onclose = () => { if (ws !== w) return; ws = null; setTimeout(synchro, 200);   /* serwer zamyka połączenie także przy blokadzie i wyłączeniu komunikatora */ if (tick) wsT = setTimeout(polacz, Math.min(30000, 1500 * 2 ** wsN++)); };
  }
  let syn = 0, ostatni = 0;
  async function synchro() {
    if (!s || !['gotowy', 'niepotwierdzone'].includes(faza)) return;
    if (syn) { syn = 2; return; } syn = 1;
    try {
      do { syn = 1; ostatni = Date.now(); await s.sync(); if (!s) return; if (s.faza !== faza) ustaw(s.faza); if (faza === 'gotowy') { await s.dokonczHistorie(); } emit('klucze', await s.potwierdzanie()); } while (syn === 2);
    } catch (e) {
      if (e.kod === 'urzadzenie') { await zamknij('off'); start(); }   // urządzenie usunięte zdalnie
      else if (['czat_wylaczony', 'czat_zablokowany'].includes(e.kod)) { blad = e; await zamknij('blad'); }
    } finally { syn = 0; }
  }
  // Co 5 s: blokada po bezczynności, a gdy nie działa WebSocket – sprawdzenie nowości.
  function puls() {
    if (!me() || me().id !== uid && s) { zamknij('off'); return; }
    const b = s && s.info && s.info.blokada;
    if (s && faza === 'gotowy' && b && (b.pin || b.biometria) && Date.now() - ruch > b.min * 60000) { zablokuj(); return; }
    if (document.hidden) return;
    if (!ws || ws.readyState !== 1) { emit('lista'); synchro(); } else if (Date.now() - ostatni > 60000) synchro();
  }
  async function zablokuj() { off(); const x = s; ustaw('zablokowany'); if (x) await x.zamknij('zablokowany').catch(() => {}); }
  for (const ev of ['pointerdown', 'keydown', 'touchmove', 'wheel']) document.addEventListener(ev, () => { ruch = Date.now(); }, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tick) { puls(); polacz(); } });

  // ---------- wizyta w tle ----------
  // Po zalogowaniu aplikacja na chwilę uruchamia szyfrowanie: konto dostaje klucze (można do niego pisać), a nowe osoby w kanałach – wcześniejsze ustalenia.
  let wizytaT = 0;
  async function wizyta() {
    clearTimeout(wizytaT); wizytaT = setTimeout(wizyta, 30 * 60000);
    const u = me(); if (!u || !navigator.onLine || document.hidden || u.mustChangePassword || u.mustSetup2fa || !(u.permissions || []).includes('chat.use') || !['off'].includes(faza) || startP) return;
    try {
      const f = await start({ tlo: true }); if (!tlo) return;   // w międzyczasie otwarto Komunikator
      if (f === 'gotowy') { await s.przekazHistorie(); await sleep(500); }
      if (tlo) await zamknij('off');
    } catch (e) { if (tlo) await zamknij('off'); }
  }
  // Wywoływane po każdej zmianie konta (public/app.js).
  function konto(u) { clearTimeout(wizytaT); if (!u) { if (s || faza !== 'off') zamknij('off'); return; } wizytaT = setTimeout(wizyta, 6000); }

  // ---------- wysyłanie spoza ekranu rozmów ----------
  // Uruchamia szyfrowanie na czas pracy fn. Bez gotowego szyfrowania nic nie wychodzi.
  async function gotowe(fn) {
    const byl = !!s && !tlo && faza === 'gotowy', tu = () => location.pathname === '/komunikacja'; if (!byl) await start();
    if (faza !== 'gotowy') { const f = faza, b = blad; if (!byl && !tu() && ['blad', 'laduje', 'niepotwierdzone'].includes(f)) await zamknij('off');
      throw err(f === 'zablokowany' ? 'Czat jest zablokowany. Otwórz Komunikator, odblokuj go i spróbuj ponownie.' : f === 'niepotwierdzone' ? 'Najpierw potwierdź to urządzenie w Komunikatorze.' : f === 'inna-karta' ? 'Komunikator działa w innej karcie. Zamknij ją i spróbuj ponownie.' : (b && b.message) || 'Szyfrowanie nie jest gotowe. Wiadomość nie została wysłana.', 'szyfrowanie'); }
    try { return await fn(); } finally { if (!byl && !tu()) await zamknij('off'); }
  }
  async function jedna({ osoba, pokoj, txt, wazna, txn }) {
    const p = osoba ? { id: (await api('POST', 'czat/para', { user_id: osoba })).id, peer: osoba, strefa: 'prywatna' } : { id: pokoj, strefa: 'firmowa' };
    if (!osoba) { const x = (await api('GET', 'czat/pokoje/' + pokoj)).pokoj; p.strefa = x.strefa; if (x.peer) p.peer = x.peer; }
    await s.wyslij(p, { txt: String(txt).trim() }, { wazna, txn }); return p.id;
  }
  /** Zaszyfrowana wiadomość do osoby albo rozmowy. Zwraca id rozmowy. */
  const wyslij = o => gotowe(() => jedna(o));
  /** Ta sama treść do kilku osób: [{ id, blad? }]. */
  const wyslijDo = (osoby, txt) => gotowe(async () => { const w = []; for (const id of osoby) try { await jedna({ osoba: id, txt }); w.push({ id }); } catch (e) { w.push({ id, blad: e.message }); } return w; });

  window.MXT_CZAT = { start, zamknij, zablokuj, synchro, wyslij, wyslijDo, konto, api, store, faza: () => faza, blad: () => blad, silnik: () => s, on: f => { subs.add(f); return () => subs.delete(f); }, naZywo: () => !!ws && ws.readyState === 1 };
})();
