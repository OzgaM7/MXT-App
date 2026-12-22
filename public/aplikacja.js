'use strict';
// „Aplikacja na telefon i komputer”: instalacja MXT App jednym przyciskiem (Android, Windows, Mac z Chrome lub Edge) i instrukcja dla iPhone.
(() => {
  const U = () => window.MXT_UI;
  let offer = null;
  // Zapis w przeglądarce: czy na tym urządzeniu aplikacja już jest i czy pasek na telefonie został zamknięty (wraca po 30 dniach).
  const mem = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { /* bez pamięci przycisk po prostu zostaje */ } } };
  const inApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const steps = l => `<ol class="app-steps">${l.map(s => `<li>${s}</li>`).join('')}</ol>`;
  const ic = d => `<svg class="app-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const SHARE = ic('<path d="M12 15V3.5M8 7l4-3.5L16 7"/><path d="M8 10.5H5.5v10h13v-10H16"/>'), PLUS = ic('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>');
  const HOW = {
    ios: ['iPhone i iPad', steps(['Otwórz tę stronę w przeglądarce <b>Safari</b>.', `Dotknij <b>Udostępnij</b> ${SHARE} na dole ekranu. Jeśli go nie widać, najpierw dotknij <b>⋯</b>.`, `Przewiń listę i wybierz <b>Do ekranu początkowego</b> ${PLUS}.`, 'Dotknij <b>Dodaj</b>. Ikona MXT App pojawi się obok innych aplikacji.'])],
    android: ['Android', steps(['Otwórz tę stronę w przeglądarce <b>Chrome</b>.', 'Dotknij <b>Zainstaluj</b> u góry strony i potwierdź.', 'Jeśli okno instalacji się nie pojawi: menu <b>⋮</b> w Chrome, <b>Dodaj do ekranu głównego</b>, <b>Zainstaluj</b>.'])],
    pc: ['Komputer (Windows, Mac)', steps(['Otwórz MXT w przeglądarce <b>Chrome</b> albo <b>Edge</b> i zaloguj się.', 'Kliknij ikonę instalacji po prawej stronie paska adresu.', 'MXT App pojawi się w menu Start albo w Launchpadzie i otworzy się w osobnym oknie.'])]
  };
  const OLD = '<p>Widzisz ikonę ze starym logo?</p>' + steps(['Usuń starą aplikację. Komputer: otwórz ją, menu <b>⋮</b> u góry okna, <b>Odinstaluj</b>. Telefon: przytrzymaj ikonę i wybierz <b>Usuń</b> albo <b>Odinstaluj</b>.', 'Zainstaluj ją ponownie przyciskiem <b>Zainstaluj aplikację</b> (na iPhonie przez Safari). Dane zostają, bo są na serwerze.']);
  // Przyciski „Zainstaluj aplikację” (górny pasek, logowanie, pasek na telefonie) widać, dopóki aplikacja nie jest zainstalowana.
  function show() {
    document.body.classList.toggle('can-install', !inApp() && (!!offer || !mem.get('mxt-app-jest')));
    document.body.classList.toggle('install-later', Date.now() - Number(mem.get('mxt-app-potem') || 0) < 30 * 864e5);
    document.dispatchEvent(new Event('mxt-install'));
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; mem.set('mxt-app-jest', ''); show(); });   // przeglądarka zgłasza to tylko, gdy aplikacji nie ma
  window.addEventListener('appinstalled', () => { offer = null; mem.set('mxt-app-jest', '1'); show(); U().toast('MXT App zainstalowana. Otwórz ją z nowej ikony.'); });
  const wait = ms => new Promise(r => { if (offer) return r(); const end = () => { clearTimeout(t); window.removeEventListener('beforeinstallprompt', end); setTimeout(r); }, t = setTimeout(end, ms); window.addEventListener('beforeinstallprompt', end); });
  async function install(btn) {
    // Komputer: strona z instalacją na tym komputerze i kodem QR dla telefonu. Telefon: od razu okno instalacji (Android) albo instrukcja (iPhone).
    if (!ios && !android && btn.classList.contains('top-ins')) return U().go('/aplikacja');
    if (!ios && !offer) { btn.disabled = true; await wait(2500); btn.disabled = false; }   // Chrome zgłasza gotowość chwilę po otwarciu strony
    if (offer) { const o = offer; offer = null; o.prompt(); await o.userChoice.catch(() => {}); return show(); }
    const k = ios ? 'ios' : android ? 'android' : 'pc';
    U().modal(k === 'ios' ? 'Zainstaluj na iPhonie' : 'Zainstaluj aplikację', HOW[k][1] + (k === 'ios' ? '' : `<p class="muted">Okno instalacji nie pojawia się też wtedy, gdy MXT App jest już na tym urządzeniu.</p>`));
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-install]'); if (b) install(b);
    if (e.target.closest('[data-install-later]')) { mem.set('mxt-app-potem', String(Date.now())); show(); }
  });
  show();
  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Aplikacja na telefon i komputer', 'Ta sama MXT App z ikoną, własnym oknem i powiadomieniami. Aktualizuje się sama.');
    const mine = ios ? 'ios' : android ? 'android' : 'pc', card = k => `<section class="panel"><h2 class="panel-title">${HOW[k][0]}</h2>${HOW[k][1]}</section>`;
    function draw() {
      if (!alive()) return document.removeEventListener('mxt-install', draw);
      const live = location.hostname === 'mxt-4o5e.onrender.com';
      body.innerHTML = `<section class="panel app-get">${inApp() ? '<h2 class="panel-title">Aplikacja jest zainstalowana</h2><p class="muted">Korzystasz teraz z MXT App na tym urządzeniu. Włącz jeszcze powiadomienia.</p><button type="button" class="btn btn-primary" data-go="/powiadomienia">Ustawienia powiadomień</button>'
        : offer ? '<h2 class="panel-title">Zainstaluj na tym urządzeniu</h2><p class="muted">Instalacja trwa kilka sekund i nie wymaga sklepu z aplikacjami.</p><button type="button" class="btn btn-primary" data-install>Zainstaluj aplikację</button>'
        : `<h2 class="panel-title">${HOW[mine][0]}: jak zainstalować</h2>${HOW[mine][1]}`}</section>
        ${live && mine === 'pc' ? '<section class="panel app-qr"><div><h2 class="panel-title">Zainstaluj na telefonie</h2><p class="muted">Zeskanuj kod aparatem iPhone’a albo telefonu z Androidem i dotknij „Zainstaluj”.</p></div><img src="/icons/qr-mxt.svg" width="148" height="148" alt="Kod QR z adresem aplikacji MXT"></section>' : ''}
        <div class="cols">${Object.keys(HOW).filter(k => (k !== mine || inApp()) && k !== 'pc').map(card).join('')}</div>
        <section class="panel"><h2 class="panel-title">Aplikacja jest już na urządzeniu</h2>${OLD}</section>`;
      body.querySelectorAll('[data-go]').forEach(x => x.addEventListener('click', () => U().go(x.dataset.go)));
    }
    document.addEventListener('mxt-install', draw); draw();
  }
  window.MXT_MODULES.register('/aplikacja', { title: 'Aplikacja na telefon i komputer', render: page });
})();
