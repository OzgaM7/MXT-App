'use strict';
// „Aplikacja na telefon i komputer”: instalacja MXT App jednym przyciskiem (Android, Windows, Mac z Chrome lub Edge) i instrukcja dla iPhone.
(() => {
  const U = () => window.MXT_UI;
  let offer = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; document.dispatchEvent(new Event('mxt-install')); });
  window.addEventListener('appinstalled', () => { offer = null; document.dispatchEvent(new Event('mxt-install')); });
  const inApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  const steps = l => `<ol class="app-steps">${l.map(s => `<li>${s}</li>`).join('')}</ol>`;
  const HOW = {
    ios: ['iPhone i iPad', steps(['Otwórz MXT w przeglądarce <b>Safari</b> i zaloguj się.', 'Dotknij ikony <b>Udostępnij</b> (kwadrat ze strzałką w górę).', 'Wybierz <b>Do ekranu początkowego</b>, potem <b>Dodaj</b>.', 'Otwórz MXT App z nowej ikony i włącz powiadomienia.'])],
    android: ['Android', steps(['Otwórz MXT w przeglądarce <b>Chrome</b> i zaloguj się.', 'Wejdź na tę stronę i dotknij <b>Zainstaluj aplikację</b>.', 'Jeśli przycisku nie ma: menu <b>⋮</b> w Chrome, potem <b>Dodaj do ekranu głównego</b> → <b>Zainstaluj</b>.'])],
    pc: ['Komputer (Windows, Mac)', steps(['Otwórz MXT w przeglądarce <b>Chrome</b> albo <b>Edge</b> i zaloguj się.', 'Kliknij <b>Zainstaluj aplikację</b> na tej stronie albo ikonę instalacji po prawej stronie paska adresu.', 'MXT App pojawi się w menu Start albo w Launchpadzie i otworzy się w osobnym oknie.'])]
  };
  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Aplikacja na telefon i komputer', 'Ta sama MXT App z ikoną, własnym oknem i powiadomieniami. Aktualizuje się sama.');
    const mine = ios ? 'ios' : android ? 'android' : 'pc', card = k => `<section class="panel"><h2 class="panel-title">${HOW[k][0]}</h2>${HOW[k][1]}</section>`;
    function draw() {
      if (!alive()) return document.removeEventListener('mxt-install', draw);
      const live = location.hostname === 'mxt-4o5e.onrender.com';
      body.innerHTML = `<section class="panel app-get">${inApp() ? '<h2 class="panel-title">Aplikacja jest zainstalowana</h2><p class="muted">Korzystasz teraz z MXT App na tym urządzeniu. Włącz jeszcze powiadomienia.</p><button type="button" class="btn btn-primary" data-go="/powiadomienia">Ustawienia powiadomień</button>'
        : offer ? '<h2 class="panel-title">Zainstaluj na tym urządzeniu</h2><p class="muted">Instalacja trwa kilka sekund i nie wymaga sklepu z aplikacjami.</p><button type="button" class="btn btn-primary" id="app-install">Zainstaluj aplikację</button>'
        : `<h2 class="panel-title">${HOW[mine][0]}: jak zainstalować</h2>${HOW[mine][1]}`}</section>
        ${live && mine === 'pc' ? '<section class="panel app-qr"><div><h2 class="panel-title">Otwórz na telefonie</h2><p class="muted">Zeskanuj kod aparatem telefonu, zaloguj się i zainstaluj aplikację.</p></div><img src="/icons/qr-mxt.svg" width="148" height="148" alt="Kod QR z adresem aplikacji MXT"></section>' : ''}
        <div class="cols">${Object.keys(HOW).filter(k => k !== mine || inApp() || offer).map(card).join('')}</div>
        <section class="panel"><h2 class="panel-title">Widzisz ikonę ze starym logo?</h2>${steps(['Usuń starą aplikację. Komputer: otwórz ją, menu <b>⋮</b> u góry okna, <b>Odinstaluj</b>. Telefon: przytrzymaj ikonę i wybierz <b>Usuń</b> albo <b>Odinstaluj</b>.', 'Zainstaluj ją ponownie według instrukcji powyżej. Dane zostają, bo są na serwerze.'])}</section>`;
      const b = body.querySelector('#app-install');
      if (b) b.addEventListener('click', async () => { const o = offer; offer = null; o.prompt(); const r = await o.userChoice.catch(() => ({})); if (r.outcome === 'accepted') U().toast('MXT App jest instalowana.'); draw(); });
      body.querySelectorAll('[data-go]').forEach(x => x.addEventListener('click', () => U().go(x.dataset.go)));
    }
    document.addEventListener('mxt-install', draw); draw();
  }
  window.MXT_MODULES.register('/aplikacja', { title: 'Aplikacja na telefon i komputer', render: page });
})();
