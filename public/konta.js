'use strict';
// Powiadomienia (każde konto): dzwonek, push na telefon, kopia e-mail. Konta i role – w karcie osoby (public/erp-pracownicy.js).
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a);
  const field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), chip = (...a) => U().chip(...a), fdt = v => U().fdt(v);

  // ---------- hasło tymczasowe (nowe konto, reset hasła) ----------
  function showTemp(r) {
    modal('Hasło tymczasowe: ' + r.login, `<p>${esc(r.info)}</p><p class="label-sm">Login</p><p class="mono sel token-box">${esc(r.login)}</p>
      <p class="label-sm">Hasło tymczasowe (pokazywane tylko teraz)</p><p class="mono sel token-box">${esc(r.temporary_password)}</p>`, {});
  }
  window.MXT_KONTA = { showTemp };

  // ---------- Powiadomienia ----------
  const KIND = { 'montaz.przydzial': 'Przydział', 'montaz.zmiana_terminu': 'Zmiana terminu', 'montaz.odwolanie': 'Przekazanie', 'montaz.anulowanie': 'Anulowanie', 'montaz.wykonany': 'Montaż wykonany',
    'ekipa.przydzial': 'Ekipa', test: 'Test', 'pomocnik.pytanie': 'Pytanie pracownika', 'agent.zlecenie': 'Agent AI', 'protokol.decyzja': 'Protokół – decyzja', 'protokol.status': 'Protokół', 'zadanie.przydzial': 'Zadanie – przydział', 'zadanie.odwolanie': 'Zadanie – przekazanie', 'zadanie.status': 'Zadanie – status', 'zadanie.termin': 'Zadanie – termin', 'zadanie.po_terminie': 'Zadanie – po terminie', 'wniosek.nowy': 'Nowy wniosek', 'wniosek.decyzja': 'Decyzja o wniosku', 'czat.wiadomosc': 'Wiadomość od pracownika', 'czat.komunikat': 'Komunikat do wszystkich', 'czat.grupa': 'Czat grupowy', 'serwis.przydzial': 'Serwis – przydział', 'serwis.odwolanie': 'Serwis – przekazanie', 'serwis.zmiana_terminu': 'Serwis – termin',
    'serwis.anulowanie': 'Serwis – anulowanie', 'serwis.pilne': 'Serwis – pilne', 'serwis.do_poprawy': 'Serwis – poprawka', 'serwis.termin_przydzialu': 'Termin przydziału',
    'serwis.termin_realizacji': 'Termin realizacji', 'serwis.po_terminie': 'Po terminie', 'serwis.ponowna_wizyta': 'Ponowna wizyta', 'serwis.do_zatwierdzenia': 'Do zatwierdzenia',
    'odczyt.termin': 'Odczyt – termin', 'odczyt.po_terminie': 'Odczyt po terminie', 'odczyt.przydzial': 'Odczyty – przydział' };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function keyBytes(b64) {
    const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, c => c.charCodeAt(0));
  }
  async function currentSub() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function enablePush(publicKey) {
    if (!pushSupported()) throw new Error(isIos() ? 'Na iPhonie dodaj najpierw MXT do ekranu głównego (Udostępnij → Do ekranu początkowego) i otwórz aplikację z ikony.' : 'Ta przeglądarka nie obsługuje powiadomień push.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Powiadomienia są zablokowane w ustawieniach przeglądarki lub telefonu. Zezwól na nie i spróbuj ponownie.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    const j = sub.toJSON();
    await api('powiadomienia/push', { endpoint: j.endpoint, keys: j.keys });
  }
  // Wylogowanie i ponowne logowanie (public/app.js): kto miał push na tym urządzeniu, dostaje go z powrotem po zalogowaniu.
  const PUSH_KEY = 'mxt-push';
  window.MXT_PUSH = {
    endpoint: () => Promise.race([currentSub().then(s => s ? s.endpoint : null).catch(() => null), new Promise(r => setTimeout(r, 1500, null))]),
    remember: login => { try { if (login) localStorage.setItem(PUSH_KEY, login); else localStorage.removeItem(PUSH_KEY); } catch (e) { /* bez pamięci przeglądarki */ } },
    async restore(login) {
      try {
        if (localStorage.getItem(PUSH_KEY) !== login || !('Notification' in window) || Notification.permission !== 'granted') return;
        const s = await currentSub(); if (!s) return;
        const j = s.toJSON(); await api('powiadomienia/push', { endpoint: j.endpoint, keys: j.keys });
        localStorage.removeItem(PUSH_KEY);
      } catch (e) { /* można włączyć ręcznie w Powiadomieniach */ }
    }
  };
  async function notificationsPage(root, path, alive) {
    const body = U().frame(root, path, 'Powiadomienia', 'Przydziały, zmiany terminów i inne informacje dla Ciebie.',
      '<button type="button" class="btn btn-secondary" id="n-all">Oznacz wszystkie jako przeczytane</button>');
    const reload = () => U().render(path, root);
    const [list, s, sub0] = await Promise.all([api('powiadomienia'), api('powiadomienia/ustawienia'), currentSub().catch(() => null)]);
    // „Włączone” tylko wtedy, gdy to urządzenie jest zapisane na zalogowanym koncie (a nie na koncie innej osoby z tego telefonu).
    const sub = sub0 && s.devices.some(d => d.endpoint === sub0.endpoint) ? sub0 : null;
    if (!alive()) return;
    const unread = list.filter(n => !n.read_at).length;
    body.innerHTML = `
      <section class="panel">${list.length ? `<ul class="notif-list">${list.map(n => `<li class="notif${n.read_at ? '' : ' notif-new'}">
          <button type="button" class="notif-b" data-n="${n.id}" data-link="${esc(n.link)}">
            <span class="notif-top"><span class="notif-kind">${esc(KIND[n.kind] || 'Informacja')}</span><span class="muted small">${esc(fdt(n.created_at))}</span></span>
            <span class="notif-title">${esc(n.title)}</span>${n.body ? `<span class="notif-body">${esc(n.body)}</span>` : ''}</button></li>`).join('')}</ul>`
        : '<p class="empty-inline">Nie masz jeszcze powiadomień. Pojawią się tu np. przydziały montaży i zmiany terminów.</p>'}</section>
      <section class="panel"><h2 class="panel-title">Ustawienia powiadomień</h2>
        <div class="set-row"><div><b>Powiadomienia na tym urządzeniu</b><p class="muted small">${sub ? 'Włączone – telefon pokaże powiadomienie nawet przy zamkniętej aplikacji.'
          : pushSupported() ? 'Wyłączone. Włącz, aby dostawać przydziały i zmiany terminów od razu na telefon.'
          : isIos() && !standalone() ? 'Na iPhonie: dodaj MXT do ekranu głównego (Udostępnij → Do ekranu początkowego), otwórz z ikony i włącz tutaj.' : 'Ta przeglądarka nie obsługuje powiadomień push.'}</p></div>
          ${sub ? '<button type="button" class="btn btn-secondary btn-sm" id="p-off">Wyłącz</button>' : pushSupported() ? '<button type="button" class="btn btn-primary btn-sm" id="p-on">Włącz powiadomienia</button>' : ''}</div>
        <div class="set-row"><div><b>Kopia na e-mail</b><p class="muted small">${s.email ? esc(s.email) : 'Konto nie ma adresu e-mail – dodaje go administrator.'}</p></div>
          <label class="toggle"><input type="checkbox" id="p-mail"${s.notify_email ? ' checked' : ''}${s.email ? '' : ' disabled'}> wysyłaj</label></div>
        <div class="set-row"><div><b>Sprawdzenie</b><p class="muted small">Urządzenia z powiadomieniami: ${esc(s.devices.length)}.</p></div>
          <button type="button" class="btn btn-secondary btn-sm" id="p-test">Wyślij powiadomienie próbne</button></div></section>`;
    const allBtn = body.parentElement.querySelector('#n-all');
    allBtn.disabled = !unread;
    allBtn.addEventListener('click', async () => { await api('powiadomienia/przeczytane', {}); window.MXT.bell(); reload(); });
    body.querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', async () => {
      await api('powiadomienia/przeczytane', { ids: [Number(b.dataset.n)] }).catch(() => {});
      window.MXT.bell();
      if (b.dataset.link && b.dataset.link !== '/powiadomienia') U().go(b.dataset.link); else reload();
    }));
    const on = body.querySelector('#p-on');
    if (on) on.addEventListener('click', async () => {
      on.disabled = true;
      try { await enablePush(s.vapid_public_key); toast('Powiadomienia włączone na tym urządzeniu.'); reload(); }
      catch (e) { toast(e.message); on.disabled = false; }
    });
    const offB = body.querySelector('#p-off');
    if (offB) offB.addEventListener('click', async () => {
      const cur = await currentSub();
      if (cur) { await api('powiadomienia/push', { endpoint: cur.endpoint }, 'DELETE').catch(() => {}); await cur.unsubscribe().catch(() => {}); }
      toast('Powiadomienia wyłączone na tym urządzeniu.'); reload();
    });
    body.querySelector('#p-mail').addEventListener('change', async e => {
      try { await api('powiadomienia/ustawienia', { notify_email: e.target.checked }, 'PUT'); toast(e.target.checked ? 'Kopie powiadomień będą wysyłane na e-mail.' : 'Kopie e-mail wyłączone.'); }
      catch (x) { e.target.checked = !e.target.checked; toast(x.message); }
    });
    body.querySelector('#p-test').addEventListener('click', async () => { await api('powiadomienia/test', {}); toast('Wysłano powiadomienie próbne.'); window.MXT.bell(); setTimeout(reload, 400); });
  }

  window.MXT_MODULES.register('/powiadomienia', { title: 'Powiadomienia', perm: null, render: notificationsPage });
})();
