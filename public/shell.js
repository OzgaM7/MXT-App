'use strict';
// Powłoka MXT: jedno stałe menu dla całej aplikacji (komputer: z lewej, telefon: przycisk „Menu” i pasek na dole),
// nagłówek strony, widoki i licznik spraw. Moduły podają tylko swoje pozycje – układ, adres i wygląd są wspólne.
(() => {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const M = () => window.MXT_MODULES, go = p => window.MXT.go(p), me = () => window.MXT.user();
  const IC = {
    zadania: '<path d="M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
    kosz: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
    harmonogram: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
    serwisy: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    odczyty: '<circle cx="12" cy="13" r="8"/><path d="M12 13l4-4M12 5v1"/>',
    rozliczenia: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    oferty: '<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    rentownosc: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    ekipy: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
    budynki: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-3h4v3"/>',
    urzadzenia: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 7h4M9 12h6v4H9z"/>',
    sprzet: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8M3 13h18M11 13v2h2v-2"/>',
    reklamacje: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    kalkulacje: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
    eksport: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    historia: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    kursy: '<path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM8 7h8"/>',
    admin: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    postep: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
    rozmowy: '<path d="M21 16.5v3a2 2 0 0 1-2.2 2 19.5 19.5 0 0 1-8.5-3 19 19 0 0 1-5.8-5.8 19.5 19.5 0 0 1-3-8.6A2 2 0 0 1 3.5 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.7a2 2 0 0 1-.5 2.1L7.5 9.8a15.5 15.5 0 0 0 5.8 5.8l1.3-1.3a2 2 0 0 1 2.1-.4c.8.3 1.8.6 2.7.7a2 2 0 0 1 1.6 1.9z"/>',
    faktura: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    czat: '<path d="M7.6 4.5h8.8a4.1 4.1 0 0 1 4.1 4.1v4.8a4.1 4.1 0 0 1-4.1 4.1h-4.9L7 21v-3.6a4.1 4.1 0 0 1-3.5-4V8.6a4.1 4.1 0 0 1 4.1-4.1z"/>',
    megafon: '<path d="M3 10v4a1 1 0 0 0 1 1h3l5 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13"/>',
    zgloszenia: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
    integracja: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    zlecenia: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h4"/>',
    pulpit: '<path d="M3 14a9 9 0 0 1 18 0"/><path d="M12 14l4-4M3 18h18"/>',
    stany: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>', dokumenty: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 13h6M9 17h6"/>',
    dostawcy: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>', magazyny: '<path d="M3 21V9l9-6 9 6v12"/><path d="M8 21v-6h8v6"/>',
    kartoteka: '<rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0M14 10h4M14 14h4"/>',
    nieobecnosci: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M9 14l6 4M15 14l-6 4"/>', czas: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    polisy: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>', odnowienia: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    przypomnienia: '<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"/>', klienci: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
    zamowienia: '<path d="M3 4h2l2.4 11h11.2L21 8H6.3"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
    produkty: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    analityka: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', zakupy: '<path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    wyniki: '<path d="M3 20h18M5 16l4-5 4 3 6-8"/>', zarobki: '<path d="M4 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3"/><path d="M16.5 13.5h.01"/>', naleznosci: '<path d="M12 3v14M7 12l5 5 5-5"/><path d="M4 21h16"/>',
    zobowiazania: '<path d="M12 17V3M7 8l5-5 5 5"/><path d="M4 21h16"/>', przeplywy: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
    zatwierdz: '<path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="9"/>', wiedza: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
    ai: '<rect x="5" y="7" width="14" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/>',
    wiecej: '<path d="M4 6h16M4 12h16M4 18h16"/>', dot: '<circle cx="12" cy="12" r="3"/>',
    telefon: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>', komputer: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    chev: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    up: '<path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>', down: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', ok: '<path d="M5 12l5 5L20 7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', views: '<path d="M4 6h16M4 12h10M4 18h6"/>', all: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'
  };
  const icon = (k, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[k] || IC.dot}</svg>`;

  // ---------- menu: jedyne miejsce, w którym jest zapisana kolejność i nazwy ----------
  // [adres, nazwa, ikona, podstrony?] – widoczność wynika z uprawnień modułu (register w plikach modułów).
  const D1 = '/dzial/podzielniki-i-montaze';
  const NAV = [
    ['', [['/start', 'Start', 'pulpit'], ['/zadania', 'Zadania', 'zadania'], ['/akceptacje', 'Wnioski', 'zatwierdz'], ['/pomocnik', 'Asystent AI', 'ai'],
      ['/moje-montaze', 'Moje montaże', 'harmonogram'], ['/moje-serwisy', 'Moje serwisy', 'serwisy'], ['/moje-zarobki', 'Moje zarobki', 'zarobki'], ['/odczyty', 'Odczyty', 'odczyty']]],
    ['Działy', [[D1, 'Ciepłomierze i podzielniki', 'odczyty'], ['/dzial/sprzedaz-czesci-i-eksport', 'Części samochodowe', 'zamowienia'],
      ['/dzial/ubezpieczenia', 'Ubezpieczenia', 'polisy']]],
    ['Firma', [['/crm', 'Klienci', 'klienci'], ['/finanse', 'Finanse', 'wyniki'], ['/magazyn', 'Magazyn firmy', 'stany'], ['/pracownicy', 'Zespół', 'kartoteka'],
      ['/dzial/asystent-telefoniczny', 'Asystent telefoniczny', 'rozmowy'],
      ['/wiedza', 'Wiedza', 'wiedza', [['/wiedza', 'Baza wiedzy'], ['/szkolenia', 'Szkolenia']]],
      ['/ai-workforce', 'Agenci AI', 'ai', [['/ai-workforce', 'Zespół agentów'], ['/ai-board', 'Zarząd AI'], ['/karta-wynikow', 'Wyniki'], ['/ustawienia-ai', 'Konfiguracja']]],
      ['/bezpieczenstwo', 'Ustawienia', 'admin', [['/bezpieczenstwo', 'Strefa bezpieczeństwa'], ['/automatyzacje', 'Automatyzacje']]]]]
  ];
  // Pasek na dole telefonu: pierwsze pozycje, do których konto ma dostęp (po Start praca w terenie).
  const PHONE = [['/start', 'Start', 'pulpit'], ['/moje-montaze', 'Montaże', 'harmonogram'], ['/moje-serwisy', 'Serwisy', 'serwisy'], ['/zadania', 'Zadania', 'zadania'], ['/pomocnik', 'Asystent', 'ai'], ['/moje-zarobki', 'Zarobki', 'zarobki'],
    [D1 + '?tab=harmonogram', 'Montaże', 'harmonogram'], ['/odczyty', 'Odczyty', 'odczyty'], ['/magazyn', 'Magazyn', 'stany'], ['/akceptacje', 'Wnioski', 'zatwierdz'], ['/crm', 'Klienci', 'klienci']];

  const office = () => (me().permissions || []).includes('departments.view');
  // Odczyty osobno tylko dla kont bez dostępu do działów (biuro ma je w dziale).
  const may = p => { const d = M().routes[p.split('?')[0]]; return !!d && M().allowed(me(), d) && !(p === '/odczyty' && office()); };
  function areas() {
    return NAV.map(([g, items]) => [g, items.map(([p, label, ic, kids]) => {
      if (!kids) return may(p) ? { path: p, label, ic } : null;
      const k = kids.filter(([q]) => may(q));
      return k.length ? { path: k[0][0], label: k.length > 1 ? label : k[0][1], ic, kids: k } : null;
    }).filter(Boolean)]).filter(([, items]) => items.length);
  }
  const areaOf = (list, p) => list.flatMap(([, i]) => i).find(a => a.path === p || (a.kids || []).some(([q]) => q === p));

  // Pozycje bieżącego obszaru: zakładki modułu [klucz, nazwa, widoki?] albo podstrony obszaru.
  const viewsOf = t => t[2] || [];
  const holds = (t, key) => t[0] === key || viewsOf(t).some(([k]) => k === key);
  const kidBtn = (t, key, cls) => `<button type="button" class="${cls}${holds(t, key) ? ' on' : ''}" data-dtab="${esc(t[0])}"${holds(t, key) ? ' aria-current="page"' : ''}><span class="ws-l">${esc(t[1])}</span><span class="ws-badge" data-badge="${esc(t[0])}" hidden></span></button>`;
  function navHtml(list, cur, kids, key) {
    return list.map(([g, items]) => `<div class="ws-group">${g ? `<p class="ws-gname">${esc(g)}</p>` : ''}${items.map(a => {
      const on = a === cur, open = on && kids.length > 1;
      return `<button type="button" class="ws-i${on ? ' on' : ''}${open ? ' open' : ''}" data-go="${esc(a.path)}"${on && !open ? ' aria-current="page"' : ''}${open ? ' aria-expanded="true"' : ''}>${icon(a.ic)}<span class="ws-l">${esc(a.label)}</span></button>
        ${open ? `<div class="ws-kids">${kids.map(t => kidBtn(t, key, 'ws-k')).join('')}</div>` : ''}`;
    }).join('')}</div>`).join('');
  }

  // Paski nad treścią: tryb awaryjny i zbliżający się obowiązek włączenia 2FA.
  function notices() {
    const u = me() || {}, due = u.twofa && u.twofa.required && !u.twofa.on && !u.mustSetup2fa && u.twofa.due, out = [];
    if ((u.emergency || []).length) out.push('<p class="notice notice-error top-note"><span><b>Działa tryb awaryjny.</b> Część funkcji albo kont jest zablokowana.</span><button type="button" class="btn btn-secondary btn-sm" data-go="/bezpieczenstwo?tab=ochrona">Pokaż</button></p>');
    else if (u.readOnly) out.push('<p class="notice notice-warn top-note"><span><b>Tylko odczyt.</b> Właściciel chwilowo wstrzymał zapisywanie zmian.</span></p>');
    if (due && location.pathname !== '/konto') out.push(`<p class="notice notice-warn top-note"><span><b>Włącz logowanie dwuskładnikowe</b> do ${esc(new Date(due).toLocaleDateString('pl-PL'))}. Potem dostęp będzie czekał na jego włączenie.</span><button type="button" class="btn btn-secondary btn-sm" data-go="/konto">Włącz</button></p>`);
    return out.join('');
  }

  // Ostatnio zapisany adres zakładki. Zakładka ma własny adres (?tab=), więc odświeżenie strony i „Wstecz” zostają na miejscu.
  let settled = '', leaf = null, badges = {};
  /** Ramka strony. tabs: [[klucz, nazwa, [[klucz widoku, nazwa]]?]]; zwraca element na treść (#mod-body). */
  function deptFrame(root, title, tabs, active, onTab) {
    const path = location.pathname, list = areas(), area = areaOf(list, path), kids = (area && area.kids) || [];
    // Moduł z własnymi zakładkami, który sam jest podstroną obszaru (Szkolenia w „Wiedza”): menu pokazuje podstrony, a zakładki stają się widokami.
    if (kids.length > 1 && !String((tabs[0] || [''])[0]).startsWith('/')) tabs = kids.map(k => k[0] === path ? [path, k[1], tabs.map(t => [t[0], t[1]])] : k);
    const slug = (path.match(/^\/dzial\/([a-z-]+)/) || [])[1] || '';
    const cur = tabs.find(t => holds(t, active)) || tabs[0] || [active, title];
    const byPath = String(active).startsWith('/');
    leaf = byPath || (tabs.length < 2 && viewsOf(cur).length < 2) ? null : active;
    const id = [path, active, tabs.map(t => t[0]).join()].join('|'), ws = root.querySelector(':scope > .ws');
    // To samo miejsce, nowe dane (filtr, zapis): menu i nagłówek zostają, stara treść czeka na nową bez mrugania i skoku strony.
    const notes = () => { const n = root.querySelector('[data-notes]'); n.innerHTML = notices(); n.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go))); };
    if (ws && ws.dataset.id === id) {
      notes();
      const old = root.querySelector('#mod-body'), body = document.createElement('div'), hold = document.createElement('div');
      body.className = 'mod-body'; body.id = 'mod-body'; body.setAttribute('aria-busy', 'true');
      // Pisanie w polu wyszukiwania trwa mimo odświeżania listy: pole zachowuje kursor, a dopisane znaki trafiają do nowego pola.
      const q = document.activeElement && document.activeElement.name === 'q' && old.contains(document.activeElement) ? document.activeElement : null, at = q ? q.selectionStart : 0;
      const keep = (el, pos) => { el.focus({ preventScroll: true }); try { el.setSelectionRange(pos, pos); } catch (e) { /* pole bez zaznaczania */ } };
      hold.className = 'ws-hold'; hold.inert = !q; hold.append(...old.childNodes);
      body.append(hold); old.replaceWith(body);
      if (q) keep(q, at);
      new MutationObserver((m, o) => {
        if (hold.isConnected) return;
        body.removeAttribute('aria-busy'); o.disconnect();
        const n = q && q.id ? document.getElementById(q.id) : null;
        if (!n || n === q) return;
        const shown = n.value; n.value = q.value; keep(n, q.selectionStart);
        if (shown.trim() !== q.value.trim()) n.dispatchEvent(new Event('input', { bubbles: true }));
      }).observe(body, { childList: true });
      return body;
    }
    const scroll = (root.querySelector('.ws-side') || {}).scrollTop || 0;
    const dep = (window.MXT.departments() || []).find(d => d.slug === slug), logo = dep ? dep.logo : { src: '/logo-app.png', w: 840, h: 161, alt: 'MXT App', app: true };
    const img = `<img class="ws-logo${logo.app ? ' ws-logo-app' : ''}" src="${esc(logo.src)}" width="${logo.w}" height="${logo.h}" alt="${esc(logo.alt)}">`;
    const views = viewsOf(cur), phone = PHONE.filter(([p]) => may(p)).slice(0, 5);
    const onPhone = ([p]) => p.split('?')[0] === path && (!p.includes('?') || p.endsWith('=' + active)) || (area && area.path === p);
    badges = {};
    root.innerHTML = `<div class="ws" data-dept="${esc(slug)}" data-id="${esc(id)}">
      <aside class="ws-side"><button type="button" class="ws-home" data-go="/" aria-label="Strona startowa">${img}</button><nav class="ws-nav" aria-label="Menu">${navHtml(list, area, area ? tabs : [], active)}</nav></aside>
      <div class="ws-main">
        <div class="ws-mhead"><button type="button" class="ws-home" data-go="/" aria-label="Strona startowa">${img}</button></div>
        ${area && tabs.length > 1 ? `<nav class="ws-mtabs" aria-label="${esc(area.label)}">${tabs.map(t => kidBtn(t, active, 'ws-mt')).join('')}</nav>` : ''}
        <div class="ws-content">
          <div class="ins-bar"><span><b>MXT App na telefonie</b> Ikona, powiadomienia, praca bez zasięgu.</span><button type="button" class="btn btn-primary btn-sm" data-install>Zainstaluj</button><button type="button" class="ins-x" data-install-later aria-label="Ukryj">×</button></div>
          <div data-notes></div>
          <header class="ws-head"><div class="ws-head-t"><h1 class="ws-title">${esc(cur[1] || title)}</h1><p class="ws-sub" hidden></p></div><div class="ws-actions"></div></header>
          ${views.length > 1 ? `<div class="ws-views" role="tablist">${views.map(([k, l]) => `<button type="button" role="tab" class="ws-v${k === active ? ' on' : ''}" aria-selected="${k === active}" data-view-tab="${esc(k)}">${esc(l)}<span class="ws-badge" data-badge="${esc(k)}" hidden></span></button>`).join('')}</div>` : ''}
          <div class="mod-body" id="mod-body"><p class="muted loading">Wczytywanie…</p></div>
        </div>
      </div>
      ${phone.length > 1 ? `<nav class="ws-bnav" aria-label="Skróty">${phone.map(x => `<button type="button" class="ws-b${onPhone(x) ? ' on' : ''}" data-go="${esc(x[0])}"${onPhone(x) ? ' aria-current="page"' : ''}>${icon(x[2])}<span class="ws-l">${esc(x[1])}</span></button>`).join('')}</nav>` : ''}
    </div>`;
    const side = root.querySelector('.ws-side'); side.scrollTop = scroll;
    const vt = root.querySelector('.ws-v.on'); if (vt) vt.parentElement.scrollLeft = vt.offsetLeft - 60;
    const mt = root.querySelector('.ws-mt.on'); if (mt) mt.parentElement.scrollLeft = mt.offsetLeft - 60;
    const pick = k => { if (k === active) return; if (k.startsWith('/') && !byPath) return k === path ? pick(viewsOf(cur)[0][0]) : go(k); if (!byPath) { history.pushState({}, '', path); settled = ''; } onTab(k); };
    root.querySelectorAll('[data-dtab]').forEach(b => b.addEventListener('click', () => { const t = tabs.find(x => x[0] === b.dataset.dtab); if (!holds(t, active)) pick(t[0]); else if (viewsOf(t).length) pick(t[0]); }));
    root.querySelectorAll('[data-view-tab]').forEach(b => b.addEventListener('click', () => pick(b.dataset.viewTab)));
    root.querySelectorAll('.ws [data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    notes();
    M().tabs = tabs;
    return root.querySelector('#mod-body');
  }
  // Ramka modułu bez własnych zakładek: pozycje obok to podstrony tego samego obszaru menu.
  function frame(root, path, title, lead, actions) {
    const area = areaOf(areas(), path), kids = area && area.kids && area.kids.length > 1 ? area.kids : [[path, title]];
    const body = deptFrame(root, title, kids, path, p => go(p));
    root.querySelector('.ws-title').textContent = title;
    const sub = root.querySelector('.ws-sub'); sub.textContent = lead || ''; sub.hidden = !lead;
    root.querySelector('.ws-actions').innerHTML = actions || '';
    return body;
  }

  // Zakładki dostępne dla konta (need: klucz → uprawnienie); pozycja z widokami znika dopiero, gdy nie zostanie żaden widok.
  const hasP = p => (me().permissions || []).includes(p);
  function allowTabs(tabs, need) {
    const ok = k => !need[k] || hasP(need[k]);
    return tabs.map(t => { if (!t[2]) return ok(t[0]) ? t : null; const v = t[2].filter(([k]) => ok(k)); return v.length ? [v[0][0], v.length > 1 ? t[1] : v[0][1], v] : null; }).filter(Boolean);
  }
  const pickTab = (tabs, want, cur) => tabs.some(t => holds(t, want)) ? want : tabs.some(t => holds(t, cur)) ? cur : tabs[0][0];

  // ---------- adres zakładki ----------
  // Parametry z linku (powiadomienie, wyszukiwarka) działają raz. „tab” zapisany przez powłokę pomija się przy odświeżaniu danych –
  // wtedy o zakładce decyduje moduł; po „Wstecz” i ponownym otwarciu strony decyduje adres.
  function urlParams() {
    const sp = new URLSearchParams(location.search), own = settled && settled === location.pathname + location.search;
    if (sp.has('tab')) { const q = new URLSearchParams(sp); q.delete('tab'); history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '')); }
    if (own) sp.delete('tab');
    return sp;
  }
  function settle() {
    if (!leaf) return;
    const u = location.pathname + '?tab=' + leaf;
    if (location.pathname + location.search !== u) history.replaceState(history.state, '', u);
    settled = u;
  }

  // Licznik przy pozycji menu (np. serwisy do przydzielenia); tone: warn | danger. Pozycja z widokami pokazuje ich sumę.
  function wsBadge(root, key, n, tone = 'warn') {
    const set = (k, v, t) => root.querySelectorAll(`[data-badge="${k}"]`).forEach(b => { b.hidden = !v; b.textContent = v > 99 ? '99+' : String(v || ''); b.className = 'ws-badge ws-badge-' + t; });
    badges[key] = [n || 0, tone];
    const parent = (M().tabs || []).find(t => viewsOf(t).some(([k]) => k === key));
    if (!parent) return set(key, n, tone);
    root.querySelectorAll(`.ws-views [data-badge="${key}"]`).forEach(b => { b.hidden = !n; b.textContent = String(n || ''); b.className = 'ws-badge ws-badge-' + tone; });
    const all = viewsOf(parent).map(([k]) => badges[k]).filter(Boolean);
    root.querySelectorAll(`[data-dtab] [data-badge="${parent[0]}"]`).forEach(b => { const s = all.reduce((x, y) => x + y[0], 0); b.hidden = !s; b.textContent = String(s); b.className = 'ws-badge ws-badge-' + (all.some(x => x[0] && x[1] === 'danger') ? 'danger' : 'warn'); });
  }
  // Pełne menu dla przycisku „Menu” na telefonie.
  const menuHtml = () => { const l = areas(); return navHtml(l, areaOf(l, location.pathname), [], ''); };

  window.MXT_SHELL = { allowTabs, pickTab, icon, deptFrame, frame, urlParams, settle, wsBadge, menuHtml };
})();
