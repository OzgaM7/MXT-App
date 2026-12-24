'use strict';
(() => {
  // Każdy dział ma własne logo (public/logos): menu działu i dokumenty PDF.
  const DEPARTMENTS = [
    { slug: 'podzielniki-i-montaze', name: 'Ciepłomierze i podzielniki', logo: { src: '/logos/podzielniki.png', w: 640, h: 252, alt: 'MXT Ciepłomierze i podzielniki' } },
    { slug: 'sprzedaz-czesci-i-eksport', name: 'Części samochodowe', logo: { src: '/logos/express-parts.png', w: 640, h: 270, alt: 'Express Parts – części z dowozem' } },
    { slug: 'ubezpieczenia', name: 'Ubezpieczenia', logo: { src: '/logos/ubezpieczenia.png', w: 640, h: 253, alt: 'MXT Ubezpieczenia' } }
  ];
  const $ = s => document.querySelector(s);
  let user = null, current = null;
  // Moduły odłożone na później (lista z serwera: lib/ukryte.js). Dział ukrytego modułu znika z list wyboru, chyba że wpis już go ma (`cur`).
  const hidden = k => ((user && user.hidden) || ['czesci', 'ghost']).includes(k);
  const depOk = (id, cur) => id !== 'sprzedaz-czesci-i-eksport' || !hidden('czesci') || [].concat(cur || []).includes(id);
  // Nazwa działu przy istniejących wpisach: kwoty ukrytego działu zostają w sumach firmy jako „Pozostałe”.
  const depName = (id, name) => depOk(id) ? name : 'Pozostałe';

  // ---------- API ----------
  // Zapytania w tle (liczniki) nie przedłużają sesji, gdy od minuty nikt nie używa aplikacji.
  let touched = Date.now();
  const bg = () => Date.now() - touched > 60000 ? { 'X-MXT-Tlo': '1' } : {};
  // Nowe wydanie: serwer podaje swoją wersję w każdej odpowiedzi. Telefon trzyma aplikację otwartą całymi dniami, więc strona ze starszego
  // wydania odświeża się sama – przy zmianie ekranu albo po powrocie do aplikacji po co najmniej 10 minutach. Nigdy, gdy coś jest wpisane, wysyłane lub otwarte w oknie.
  const WERSJA = document.documentElement.dataset.wersja;
  let nowa = '', zapisy = 0, zmianaAt = 0, ukrytaAt = 0;
  const wersja = r => { const v = r.headers.get('X-MXT-Wersja'); if (v && WERSJA) nowa = v === WERSJA ? '' : v; };
  const zajete = () => zapisy > 0 || !$('#modal').hidden || !!document.querySelector('.modal-top, .cz-wait, .cz-rec')
    || [...document.querySelectorAll('#module-root :is(input, textarea), [data-screen]:not([hidden]) :is(input, textarea)')].some(x => !['checkbox', 'radio', 'hidden'].includes(x.type) && x.value !== x.defaultValue);
  function odswiez() {
    if (!nowa || !navigator.onLine || zajete()) return false;
    // Najwyżej jedna próba na wydanie w ciągu 10 minut – bez pętli, gdy przeglądarka dalej podaje starą stronę.
    try { const [v, t] = (sessionStorage.getItem('mxt-wersja') || '').split(' '); if (v === nowa && Date.now() - t < 600000) return false; sessionStorage.setItem('mxt-wersja', nowa + ' ' + Date.now()); } catch (e) { return false; }
    location.reload(); return true;
  }
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') { ukrytaAt = Date.now(); return; }
    if (user && ukrytaAt && Date.now() - ukrytaAt >= 600000) { await bell.refresh(); odswiez(); }
  });

  const zapis = (body, method) => (method || (body ? 'POST' : 'GET')) !== 'GET';
  async function api(path, body, method, again) {
    if (!zapis(body, method)) return wywolaj(path, body, method, again);
    zapisy++; try { return await wywolaj(path, body, method, again); } finally { zapisy--; }
  }
  async function wywolaj(path, body, method, again) {
    let r;
    try {
      r = await fetch('/api/' + path, {
        method: method || (body ? 'POST' : 'GET'),
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...bg() },
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin', cache: 'no-store'
      });
    } catch (netErr) {
      // Brak sieci albo przerwane połączenie – formularz zostaje otwarty, dane nie przepadają.
      const e = new Error('Brak połączenia z internetem. Sprawdź połączenie i spróbuj ponownie – wpisane dane zostały w formularzu.'); e.status = 0; e.offline = true; throw e;
    }
    wersja(r);
    const j = await r.json().catch(() => ({}));
    // Strona ze starszego wydania nie rysuje danych w nowym układzie: zostaje pusta do odświeżenia.
    if (user && !zapis(body, method) && Date.now() - zmianaAt < 5000 && odswiez()) return new Promise(() => {});
    if (r.status === 401 && !path.startsWith('login') && path !== 'me' && user) signedOut();
    if (r.status === 403 && j.code === 'must_setup_2fa' && user) { user.mustSetup2fa = true; go('/konto', true); }
    // Ważna operacja: pytanie „Potwierdź, że to Ty” i jedno ponowienie.
    if (r.status === 403 && j.code === 'potwierdz' && !again) { await window.MXT_KONTO.confirm(); return api(path, body, method, true); }
    if (r.status === 403 && j.code === 'must_change_password' && user) { user.mustChangePassword = true; go('/zmiana-hasla', true); }
    if (!r.ok) { const e = new Error(j.error || 'Błąd połączenia (' + r.status + ')'); e.status = r.status; e.data = j; throw e; }
    return j;
  }

  // ---------- ekrany ----------
  function show(name) {
    if (current === name) return;
    const next = document.querySelector(`[data-screen="${name}"]`);
    current = name;
    document.querySelectorAll('[data-screen]').forEach(s => { s.hidden = s !== next; });
    window.scrollTo(0, 0);
    // Pasek systemowy telefonu w kolorze ekranu: granat logo na logowaniu, biel w aplikacji.
    document.querySelector('meta[name=theme-color]').content = name === 'module' ? '#ffffff' : '#041225';
    document.body.classList.toggle('brand', name !== 'module');
    $('#userbar').hidden = !user || name !== 'module';
    // Kto już ustawił się w polu formularza (np. hasło), zostaje w nim.
    if (name === 'login') setTimeout(() => { if (!$('#login-form').contains(document.activeElement)) $('#login').focus(); }, 50);
  }

  // ---------- routing ----------
  // Dawne adresy (zakładki w telefonach, powiadomienia, e-maile) prowadzą do miejsc, w których te funkcje są teraz.
  const D1 = '/dzial/podzielniki-i-montaze';
  const OLD = { '/command-center': '/start', '/pulpit-wlasciciela': '/start', '/dzialy': '/start', '/witaj': '/start', '/wnioski': '/akceptacje', '/moje-wnioski': '/akceptacje',
    '/finanse-firmy': '/finanse', '/bi': '/finanse?tab=analizy', '/konta': '/pracownicy' };
  function moved(p) {
    if (OLD[p]) return OLD[p] + (location.search && !OLD[p].includes('?') ? location.search : '');
    const sp = new URLSearchParams(location.search), t = sp.get('tab');
    if (p === D1 && (t === 'klienci' || t === 'ekipy')) return t === 'klienci' ? '/crm' : '/pracownicy';
    if (p === '/odczyty' && can('departments.view')) { sp.set('tab', 'odczyty'); return D1 + '?' + sp; }   // biuro ma odczyty w dziale
    return null;
  }
  function go(path, replace) {
    if (location.pathname + location.search !== path && location.pathname !== path) history[replace ? 'replaceState' : 'pushState']({}, '', path);
    route(true);
  }
  function route(zmiana) {
    if (!user) { document.title = 'MXT · Logowanie'; return show('login'); }
    if (zmiana) { if (odswiez()) return; zmianaAt = Date.now(); }
    let p = location.pathname.replace(/\/+$/, '') || '/';
    // Hasło startowe lub zresetowane: żaden inny ekran, dopóki użytkownik nie ustawi własnego hasła (serwer też to wymusza).
    if (user.mustChangePassword && p !== '/zmiana-hasla') { history.replaceState({}, '', '/zmiana-hasla'); return passwordScreen(true); }
    if (p === '/zmiana-hasla') return passwordScreen(!!user.mustChangePassword);
    // Minął czas na włączenie 2FA: do ustawienia jest tylko „Moje konto” (serwer też to wymusza).
    if (user.mustSetup2fa && p !== '/konto') { history.replaceState({}, '', '/konto'); p = '/konto'; }
    const to = moved(p);
    if (to) { history.replaceState({}, '', to); p = location.pathname; }
    const R = window.MXT_MODULES.routes;
    // Strona główna i nieznany adres: ekran startowy konta.
    if (!R[p] || hidden(R[p].mod) || (p === '/start' && !can('tasks.use'))) { p = homePath(); history.replaceState({}, '', p); }
    for (const [id, to2] of [['#chat-open', '/komunikacja'], ['#bell', '/powiadomienia']]) p === to2 ? $(id).setAttribute('aria-current', 'page') : $(id).removeAttribute('aria-current');
    document.title = 'MXT · ' + R[p].title;
    if (route.last !== p) { route.last = p; window.scrollTo(0, 0); }
    show('module');
    window.MXT_MODULES.render(p, $('#module-root'));
  }

  // Kto jest zalogowany – zapamiętane w urządzeniu, żeby aplikacja otworzyła się też bez internetu (np. monter w piwnicy).
  // To tylko dane do menu; każdy zapis i odczyt i tak sprawdza serwer. Wylogowanie usuwa je razem z zapisaną listą montaży.
  const remembered = {
    get() { try { return JSON.parse(localStorage.getItem('mxt-me')); } catch (e) { return null; } },
    set(u) { try { localStorage.setItem('mxt-me', JSON.stringify(u)); } catch (e) { /* brak pamięci – aplikacja działa tylko z internetem */ } },
    clear() { try { Object.keys(localStorage).filter(k => k === 'mxt-me' || k.startsWith('mxt-teren:') || k.startsWith('mxt-pomocnik:')).forEach(k => localStorage.removeItem(k)); } catch (e) { /* jw. */ } }
  };
  function setUser(u, { offline = false } = {}) {
    user = u;
    if (u && !offline) remembered.set(u); else if (!u) remembered.clear();
    renderMenu();
    bell.refresh();
    if (window.MXT_CZAT && !offline) window.MXT_CZAT.konto(u);
    $('#search-open').hidden = !can('search.global') || limitedAccess();
  }
  // Konto, które musi najpierw zmienić hasło albo włączyć 2FA.
  const limitedAccess = () => !!user && !!(user.mustChangePassword || user.mustSetup2fa);
  const can = p => !!user && (user.permissions || []).includes(p);
  // Ekran startowy zależy od konta: biuro – Start, monter – Moje montaże, serwisant – Moje serwisy, odczyty, magazyn; pozostali – powiadomienia.
  const homePath = () => can('tasks.use') ? '/start' : can('field.own') ? '/moje-montaze' : can('service.own') ? '/moje-serwisy'
    : can('readings.manage') ? '/odczyty' : can('stock.view') ? '/magazyn' : '/powiadomienia';

  // ---------- górny pasek: liczniki nieprzeczytanych powiadomień (dzwonek) i wiadomości (Komunikator) ----------
  const setCount = (btn, badge, n, name) => {
    badge.hidden = !n; badge.textContent = n > 99 ? '99+' : String(n);
    btn.setAttribute('aria-label', n ? `${name}: ${n} nieprzeczytanych` : name);
  };
  async function chatCount() {
    const b = $('#chat-open');
    b.hidden = !can('chat.use') || limitedAccess();
    if (b.hidden) return;
    try {
      const r = await fetch('/api/czat/nieprzeczytane', { credentials: 'same-origin', cache: 'no-store', headers: bg() }); wersja(r);
      if (!r.ok) return;
      const d = await r.json();
      setCount(b, $('#chat-n'), d.razem || 0, 'Komunikator');
    } catch (e) { /* brak sieci – licznik odświeży się później */ }
  }
  const bell = {
    timer: null,
    async refresh() {
      chatCount();
      const b = $('#bell');
      b.hidden = !user || limitedAccess();
      if (b.hidden) return;
      try {
        const r = await fetch('/api/powiadomienia/licznik', { credentials: 'same-origin', cache: 'no-store', headers: bg() }); wersja(r);
        if (r.status === 401 && user) return signedOut();
        if (!r.ok) return;
        setCount(b, $('#bell-n'), (await r.json()).nieprzeczytane || 0, 'Powiadomienia');
      } catch (e) { /* brak sieci – licznik odświeży się później */ }
    },
    start() {
      clearInterval(this.timer);
      this.timer = setInterval(() => { if (document.visibilityState === 'visible') this.refresh(); }, 60000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refresh(); });
      // Push dotarł, gdy aplikacja jest otwarta – service worker prosi o odświeżenie licznika.
      if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'mxt-push') this.refresh(); });
    }
  };
  $('#bell').addEventListener('click', () => { closeMenu(); go('/powiadomienia'); });
  $('#chat-open').addEventListener('click', () => { closeMenu(); go('/komunikacja'); });
  $('#search-open').addEventListener('click', () => { closeMenu(); window.MXT_UI.searchOpen(); });
  bell.start();

  // ---------- menu ----------
  // „Menu”: na telefonie pełne menu aplikacji (na komputerze jest stale z lewej), a pod nim sprawy konta.
  const escT = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderMenu() {
    const m = $('#menu'); m.replaceChildren();
    if (!user) return;
    const roles = user.roleLabels && user.roleLabels.length ? user.roleLabels.join(', ') : '';
    m.innerHTML = `<div class="menu-nav">${limitedAccess() ? '' : window.MXT_SHELL.menuHtml()}</div>
      <p class="menu-who"><b>${escT(user.fullName || user.login)}</b><span>${escT([user.fullName ? user.login : '', roles].filter(Boolean).join(' · '))}</span></p>
      ${limitedAccess() ? '' : '<button type="button" class="menu-item" data-go="/aplikacja">Aplikacja na telefon i komputer</button>'}
      ${user.mustChangePassword ? '' : '<button type="button" class="menu-item" data-go="/konto">Moje konto i hasło</button>'}
      ${can('departments.view') && !hidden('ghost') ? '<button type="button" class="menu-item" data-go="/ghost">GHOST</button>' : ''}
      <button type="button" class="menu-item menu-out">Wyloguj</button>`;
    m.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { closeMenu(); go(b.dataset.go); }));
    m.querySelector('.menu-out').addEventListener('click', () => { closeMenu(); logout(); });
  }
  function closeMenu() { $('#menu').hidden = true; $('#menu-toggle').setAttribute('aria-expanded', 'false'); }
  $('#menu-toggle').addEventListener('click', e => {
    e.stopPropagation();
    const open = $('#menu').hidden; if (open) renderMenu();
    $('#menu').hidden = !open; $('#menu-toggle').setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', e => { if (!e.target.closest('#menu')) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
  }

  // ---------- logowanie ----------
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#login-error'), btn = $('#login-submit'), form = e.currentTarget;
    const login = $('#login').value.trim(), password = $('#password').value;
    err.hidden = true;
    if (!login || !password) { err.textContent = 'Wpisz login i hasło.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Logowanie…';
    try {
      const r = await api('login', { login, password });
      if (r.dwa) { secondStep(r.dwa); return; }
      welcome(r);
    } catch (x) {
      err.textContent = x.status === 401 ? 'Nieprawidłowy login lub hasło'
        : x.status === 429 || x.status === 403 ? x.message
        : 'Nie udało się połączyć z serwerem. Sprawdź internet i spróbuj ponownie.';
      err.hidden = false;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      $('#password').select();
    } finally { btn.disabled = false; btn.textContent = 'Zaloguj'; }
  });

  function welcome(u) {
    secondStep(null); setUser(u);
    if (window.MXT_PUSH) window.MXT_PUSH.restore(user.login);
    $('#password').value = '';
    go(user.mustChangePassword ? '/zmiana-hasla' : location.pathname + location.search, true);
  }
  // Drugi krok: jakie sposoby ma konto (aplikacja, klucz, kody) mówi serwer po poprawnym haśle.
  let ways = null, recovery = false;
  function secondStep(w, rec = false) {
    ways = w; recovery = rec && !!w;
    $('#login-form').hidden = !!w; $('#dwa-form').hidden = !w; $('#dwa-error').hidden = true; $('#dwa-code').value = ''; $('#dwa-trust').checked = false;
    if (!w) return;
    $('#password').value = '';
    const code = recovery || w.aplikacja, key = w.klucz && window.MXT_KONTO.supported();
    $('#dwa-lead').textContent = recovery ? 'Wpisz jeden z zapisanych kodów odzyskiwania. Zadziała tylko raz.' : w.aplikacja ? 'Wpisz sześć cyfr z aplikacji uwierzytelniającej.' : key ? 'Użyj klucza dostępu zapisanego na tym koncie.' : 'Ta przeglądarka nie obsługuje kluczy dostępu. Użyj kodu odzyskiwania.';
    $('#dwa-label').textContent = recovery ? 'Kod odzyskiwania' : 'Kod z aplikacji'; $('#dwa-code').inputMode = recovery ? 'text' : 'numeric';
    $('#dwa-field').hidden = $('#dwa-submit').hidden = !code; $('#dwa-trust-row').hidden = !code || recovery; $('#dwa-key').hidden = !key || recovery;
    $('#dwa-other').hidden = !recovery && !w.kody; $('#dwa-other').textContent = !recovery ? 'Nie mam telefonu' : w.aplikacja ? 'Użyj kodu z aplikacji' : 'Użyj klucza dostępu';
    setTimeout(() => (code ? $('#dwa-code') : $('#dwa-key')).focus(), 50);
  }
  const stepError = x => {
    if (x.data && x.data.code === 'od_nowa') { secondStep(null); $('#login-error').textContent = x.message; $('#login-error').hidden = false; return; }
    $('#dwa-error').textContent = x.message; $('#dwa-error').hidden = false; $('#dwa-code').select();
  };
  $('#dwa-form').addEventListener('submit', async e => {
    e.preventDefault(); const btn = $('#dwa-submit'), kod = $('#dwa-code').value.trim(); if (!kod || btn.disabled) return;
    btn.disabled = true; $('#dwa-error').hidden = true;
    try { welcome(await api('login/kod', { kod, odzyskiwanie: recovery, zaufaj: $('#dwa-trust').checked })); } catch (x) { stepError(x); } finally { btn.disabled = false; }
  });
  // Sześć cyfr z aplikacji wysyła się samo.
  $('#dwa-code').addEventListener('input', () => { if (!recovery && /^\d{6}$/.test($('#dwa-code').value.replace(/\s/g, ''))) $('#dwa-form').requestSubmit(); });
  const withKey = async (btn, show) => { btn.disabled = true; try { welcome(await api('login/klucz', { odpowiedz: await window.MXT_KONTO.get(await api('login/klucz/opcje', {})) })); } catch (x) { show(x); } finally { btn.disabled = false; } };
  $('#dwa-key').addEventListener('click', e => { $('#dwa-error').hidden = true; withKey(e.currentTarget, stepError); });
  $('#login-key').hidden = !window.MXT_KONTO.supported();
  $('#login-key').addEventListener('click', e => { $('#login-error').hidden = true; withKey(e.currentTarget, x => { $('#login-error').textContent = x.message; $('#login-error').hidden = false; }); });
  $('#dwa-other').addEventListener('click', () => secondStep(ways, !recovery));
  $('#dwa-back').addEventListener('click', () => { secondStep(null); $('#password').focus(); });

  // Sesja zakończona przez serwer (bezczynność, zdalne wylogowanie, blokada konta).
  function signedOut() {
    setUser(null); $('#modal').hidden = true; secondStep(null); go('/', true);
    $('#login-error').textContent = 'Sesja się zakończyła. Zaloguj się ponownie.'; $('#login-error').hidden = false;
  }
  // Administrator: ostrzeżenie minutę przed wylogowaniem z powodu bezczynności.
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) document.addEventListener(ev, () => { const t = Date.now(); if (t - touched > 5000) try { localStorage.setItem('mxt-ruch', t); } catch (e) { /* jw. */ } touched = t; }, { passive: true, capture: true });
  setInterval(() => {
    const el = $('#idle'), min = user && user.idleMin, left = min ? Math.ceil((min * 60000 - (Date.now() - touched)) / 1000) : Infinity;
    if (left > 60) { if (!el.hidden) { el.hidden = true; bell.refresh(); } return; }
    // Praca w innej karcie przeglądarki też jest aktywnością.
    let other = 0; try { other = Number(localStorage.getItem('mxt-ruch')) || 0; } catch (e) { /* jw. */ }
    if (other > touched) { touched = other; return; }
    if (left <= 0) { el.hidden = true; if (user) api('logout', {}).catch(() => {}).then(signedOut); return; }
    el.hidden = false; $('#idle-n').textContent = String(left);
  }, 1000);

  async function logout() {
    // Wylogowanie wyłącza powiadomienia push tej osoby na tym urządzeniu (public/konta.js: włączą się same po jej ponownym zalogowaniu).
    const login = user && user.login, sub = window.MXT_PUSH ? await window.MXT_PUSH.endpoint() : null;
    try { const r = await api('logout', sub ? { push_endpoint: sub } : {}); if (r && r.push) window.MXT_PUSH.remember(login); } catch (e) { /* sesja i tak zostanie usunięta lokalnie */ }
    setUser(null); $('#login-form').reset(); $('#login-error').hidden = true;
    go('/', true);
  }

  window.addEventListener('popstate', () => { if (location.pathname === '/komunikacja' && window.MXT_CZAT.wstecz && window.MXT_CZAT.wstecz()) return; route(); });
  // Pobieranie plików: komunikat serwera (brak zgody na eksport, potwierdzenie tożsamości) zamiast nieudanego pliku.
  async function download(href, again) {
    const r = await fetch(href, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      if (j.code === 'potwierdz' && !again) { await window.MXT_KONTO.confirm(); return download(href, true); }
      throw new Error(j.error || 'Nie udało się pobrać pliku.');
    }
    const cd = r.headers.get('content-disposition') || '', m = cd.match(/filename\*=UTF-8''([^;]+)/i), n = cd.match(/filename="?([^";]+)"?/i);
    window.MXT_KONTO.save(await r.blob(), m ? decodeURIComponent(m[1]) : n ? n[1] : 'plik');
  }
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[download][href^="/api/"]'); if (!a || e.defaultPrevented) return;
    e.preventDefault(); if (a.getAttribute('aria-busy')) return;
    a.setAttribute('aria-busy', 'true');
    download(a.getAttribute('href')).catch(x => toast(x.message)).finally(() => a.removeAttribute('aria-busy'));
  });

  // Interfejs dla modułów (public/modules.js).
  window.MXT = { reload: async () => { setUser(await api('me')); }, api, go: p => go(p), toast, user: () => user, bell: () => bell.refresh(), chatCount, hidden, depOk, depName, departments: () => DEPARTMENTS };

  // ---------- zmiana hasła ----------
  // Te same reguły sprawdza serwer (lib/password.js) – tutaj tylko podpowiedź na żywo.
  const WEAK = ['1234', '12345', '123456', '1234567', '12345678', '123456789', '1234567890', 'qwerty', 'qwerty123', 'password', 'password1', 'haslo', 'haslo123',
    'mxt', 'mxt123', 'mxt2026', 'admin', 'admin123', 'zaq12wsx', 'qwertyuiop', 'abc123', '1q2w3e4r', '1qaz2wsx', 'polska', 'polska123'];
  function pwRules(p, cur) {
    const low = p.toLowerCase(), l = user ? user.login.toLowerCase() : '';
    return [['co najmniej 15 znaków (może to być zdanie)', p.length >= 15], ['co najmniej jedna litera', /[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]/.test(p)], ['co najmniej jedna cyfra', /\d/.test(p)],
      ['nie popularne hasło (np. 1234, qwerty)', !!p && !WEAK.some(w => low === w || low.startsWith(w) && low.length - w.length < 3)],
      ['nie zawiera loginu', !!p && !(l && (low.includes(l) || low.includes(l.replace(/\./g, ''))))], ['różne od obecnego', !!p && p !== cur]];
  }
  function paintRules() {
    const p = $('#pw-new').value, rules = pwRules(p, $('#pw-current').value), rep = $('#pw-repeat').value;
    rules.push(['oba pola nowego hasła są takie same', !!p && p === rep]);
    $('#pw-rules').replaceChildren(...rules.map(([t, ok]) => { const li = document.createElement('li'); li.className = ok ? 'ok' : ''; li.textContent = t; return li; }));
    return rules.every(r => r[1]);
  }
  ['#pw-new', '#pw-repeat', '#pw-current'].forEach(s => $(s).addEventListener('input', paintRules));
  function passwordScreen(forced) {
    document.title = 'MXT · Zmiana hasła';
    $('#pw-title').textContent = forced ? 'Ustaw własne hasło' : 'Zmień hasło';
    $('#pw-lead').textContent = forced ? `Witaj, ${user.login}! To Twoje pierwsze logowanie (albo hasło zostało zresetowane). Ustaw własne hasło, aby korzystać z MXT.` : 'Po zmianie hasła pozostałe urządzenia zostaną wylogowane.';
    $('#pw-back').hidden = forced;
    $('#pw-form').reset(); $('#pw-error').hidden = true; paintRules();
    show('password');
    setTimeout(() => $('#pw-current').focus(), 60);
  }
  $('#pw-back').addEventListener('click', () => history.length > 1 ? history.back() : go('/'));
  $('#pw-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#pw-error'), btn = $('#pw-submit'), forced = !!user.mustChangePassword;
    err.hidden = true;
    if (!$('#pw-current').value) { err.textContent = 'Wpisz obecne hasło.'; err.hidden = false; return; }
    if (!paintRules()) { err.textContent = 'Nowe hasło nie spełnia wszystkich wymagań.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Zapisywanie…';
    try {
      setUser(await api('haslo', { obecne: $('#pw-current').value, nowe: $('#pw-new').value, powtorz: $('#pw-repeat').value }));
      $('#pw-form').reset();
      toast('Hasło zostało zmienione.');
      go(homePath(), true);
    } catch (x) { err.textContent = x.message; err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = 'Zmień hasło'; }
  });

  // ---------- start ----------
  (async () => {
    try { setUser(await api('me')); }
    catch (e) {
      const last = e.offline ? remembered.get() : null;
      if (last && !last.mustChangePassword) {
        setUser(last, { offline: true });
        // Internet wrócił – sprawdzenie sesji i uprawnień na serwerze.
        window.addEventListener('online', async () => { try { setUser(await api('me')); route(); } catch (x) { if (x.status === 401) { setUser(null); go('/', true); } } }, { once: true });
      } else { if (!e.offline) setUser(null); else { user = null; } }
      if (e.data && e.data.dwa) secondStep(e.data.dwa);
      if (e.status !== 401) toast('Brak połączenia z serwerem.');
    }
    route();
  })();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
