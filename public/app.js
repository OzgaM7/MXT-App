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
  async function api(path, body, method) {
    let r;
    try {
      r = await fetch('/api/' + path, {
        method: method || (body ? 'POST' : 'GET'),
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin', cache: 'no-store'
      });
    } catch (netErr) {
      // Brak sieci albo przerwane połączenie – formularz zostaje otwarty, dane nie przepadają.
      const e = new Error('Brak połączenia z internetem. Sprawdź połączenie i spróbuj ponownie – wpisane dane zostały w formularzu.'); e.status = 0; e.offline = true; throw e;
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== 'login' && path !== 'me' && user) { setUser(null); go('/', true); }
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
    route();
  }
  function route() {
    if (!user) { document.title = 'MXT · Logowanie'; return show('login'); }
    let p = location.pathname.replace(/\/+$/, '') || '/';
    // Hasło startowe lub zresetowane: żaden inny ekran, dopóki użytkownik nie ustawi własnego hasła (serwer też to wymusza).
    if (user.mustChangePassword && p !== '/zmiana-hasla') { history.replaceState({}, '', '/zmiana-hasla'); return passwordScreen(true); }
    if (p === '/zmiana-hasla') return passwordScreen(!!user.mustChangePassword);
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
    $('#search-open').hidden = !can('search.global') || !!(u && u.mustChangePassword);
  }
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
    b.hidden = !can('chat.use') || !!user.mustChangePassword;
    if (b.hidden) return;
    try {
      const r = await fetch('/api/czat/nieprzeczytane', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      setCount(b, $('#chat-n'), (d.prywatne || 0) + (d.komunikaty || 0) + (d.pokoje || 0), 'Komunikator');
    } catch (e) { /* brak sieci – licznik odświeży się później */ }
  }
  const bell = {
    timer: null,
    async refresh() {
      chatCount();
      const b = $('#bell');
      b.hidden = !user || !!user.mustChangePassword;
      if (b.hidden) return;
      try {
        const r = await fetch('/api/powiadomienia/licznik', { credentials: 'same-origin', cache: 'no-store' });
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
    m.innerHTML = `<div class="menu-nav">${user.mustChangePassword ? '' : window.MXT_SHELL.menuHtml()}</div>
      <p class="menu-who"><b>${escT(user.fullName || user.login)}</b><span>${escT([user.fullName ? user.login : '', roles].filter(Boolean).join(' · '))}</span></p>
      ${user.mustChangePassword ? '' : '<button type="button" class="menu-item" data-go="/aplikacja">Aplikacja na telefon i komputer</button>'}
      <button type="button" class="menu-item" data-go="/zmiana-hasla">Zmień hasło</button>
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
      setUser(await api('login', { login, password }));
      if (window.MXT_PUSH) window.MXT_PUSH.restore(user.login);
      $('#password').value = '';
      go(user.mustChangePassword ? '/zmiana-hasla' : location.pathname + location.search, true);
    } catch (x) {
      err.textContent = x.status === 401 ? 'Nieprawidłowy login lub hasło'
        : x.status === 429 || x.status === 403 ? x.message
        : 'Nie udało się połączyć z serwerem. Sprawdź internet i spróbuj ponownie.';
      err.hidden = false;
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      $('#password').select();
    } finally { btn.disabled = false; btn.textContent = 'Zaloguj'; }
  });

  async function logout() {
    // Wylogowanie wyłącza powiadomienia push tej osoby na tym urządzeniu (public/konta.js: włączą się same po jej ponownym zalogowaniu).
    const login = user && user.login, sub = window.MXT_PUSH ? await window.MXT_PUSH.endpoint() : null;
    try { const r = await api('logout', sub ? { push_endpoint: sub } : {}); if (r && r.push) window.MXT_PUSH.remember(login); } catch (e) { /* sesja i tak zostanie usunięta lokalnie */ }
    setUser(null); $('#login-form').reset(); $('#login-error').hidden = true;
    go('/', true);
  }

  window.addEventListener('popstate', route);

  // Interfejs dla modułów (public/modules.js).
  window.MXT = { api, go: p => go(p), toast, user: () => user, bell: () => bell.refresh(), chatCount, hidden, depOk, depName, departments: () => DEPARTMENTS };

  // ---------- zmiana hasła ----------
  // Te same reguły sprawdza serwer (lib/password.js) – tutaj tylko podpowiedź na żywo.
  const WEAK = ['1234', '12345', '123456', '1234567', '12345678', '123456789', '1234567890', 'qwerty', 'qwerty123', 'password', 'password1', 'haslo', 'haslo123',
    'mxt', 'mxt123', 'mxt2026', 'admin', 'admin123', 'zaq12wsx', 'qwertyuiop', 'abc123', '1q2w3e4r', '1qaz2wsx', 'polska', 'polska123'];
  function pwRules(p, cur) {
    const low = p.toLowerCase(), l = user ? user.login.toLowerCase() : '';
    return [['co najmniej 10 znaków', p.length >= 10], ['co najmniej jedna litera', /[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]/.test(p)], ['co najmniej jedna cyfra', /\d/.test(p)],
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
      if (e.status !== 401) toast('Brak połączenia z serwerem.');
    }
    route();
  })();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
