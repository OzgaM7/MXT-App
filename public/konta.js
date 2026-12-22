'use strict';
// Konta i role (administrator) oraz Powiadomienia (każde konto): dzwonek, push na telefon, kopia e-mail.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a);
  const field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), chip = (...a) => U().chip(...a), fdt = v => U().fdt(v);

  // ---------- Konta i role ----------
  const ROLE_HELP = {
    // opisy ról – z serwera (M.roleHelp); tu tylko na wypadek starszej wersji serwera
    administrator: 'wszystko', kierownik: 'działy, CRM, zlecenia', ksiegowosc: 'finanse', pracownik: 'tylko swoje montaże i serwisy'
  };
  async function accountsPage(root, path, alive) {
    const body = U().frame(root, path, 'Konta i role', 'Konta pracowników: rola, powiązanie z pracownikiem (Ewidencja → Pracownicy), wyłączanie kont i reset hasła.',
      '<button type="button" class="btn btn-primary" id="acc-new">Nowe konto</button>');
    const reload = () => U().render(path, root);
    const [list, M, inst] = await Promise.all([api('konta'), U().meta(), api('konta/instalatorzy')]);
    if (!alive()) return;
    const roleTxt = a => [a.role, ...(a.extra_roles || [])].map(r => M.roles[r] || r).join(' + ');
    const active = list.filter(a => a.is_active), off = list.filter(a => !a.is_active);
    const rows = arr => arr.map(a => `<tr class="${a.is_active ? '' : 'row-off'}">
        <td><b>${esc(a.login)}</b><div class="muted small">${esc(a.full_name || '–')}</div></td>
        <td>${a.role === 'administrator' ? chip('admin', roleTxt(a)) : esc(roleTxt(a))}</td>
        <td class="small">${a.installer_name ? esc(a.installer_name) : '<span class="muted">–</span>'}</td>
        <td class="small">${[a.email && esc(a.email), a.phone && `<span class="muted">${esc(a.phone)}</span>`].filter(Boolean).join('<br>') || '–'}</td>
        <td>${!a.is_active ? chip('off', 'wyłączone') : a.must_change_password ? chip('warn', 'hasło tymczasowe') : chip('ok', 'aktywne')}</td>
        <td class="small">${esc(fdt(a.last_login))}${a.push_devices ? '<div class="muted">push: ' + esc(a.push_devices) + ' urz.</div>' : ''}</td>
        <td class="nowrap"><button type="button" class="btn btn-ghost btn-sm" data-edit="${a.id}">Edytuj</button>${a.id === U().me().id ? '' : a.is_active
          ? `<button type="button" class="btn btn-ghost btn-sm" data-reset="${a.id}">Reset hasła</button>` : ''}</td></tr>`).join('');
    body.innerHTML = `
      <section class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>Konto</th><th>Rola</th><th>Pracownik</th><th>Kontakt</th><th>Status</th><th>Ostatnie logowanie</th><th></th></tr></thead>
        <tbody>${rows(active)}${rows(off)}</tbody></table></div>
        <p class="muted small">Po odejściu pracownika wyłącz konto (Edytuj → odznacz „Konto aktywne”) – jego wpisy zostają w historii. Usunąć można tylko konto bez historii, np. założone przez pomyłkę. Nowe konto dostaje hasło tymczasowe; pracownik ustawia własne przy pierwszym logowaniu.</p></section>
      <section class="panel"><h2 class="panel-title">Role</h2><ul class="role-help">${(M.roleKeys || Object.keys(M.roles)).map(k => [k, M.roles[k]]).map(([k, v]) => `<li><b>${esc(v)}</b> – ${esc((M.roleHelp || {})[k] || ROLE_HELP[k] || '')}</li>`).join('')}</ul>
        <p class="muted small">Konto ma jedną rolę. Do czego pracownika można przydzielić (Monter, Serwisant), ustawiasz w Ewidencja → Pracownicy. Pełna tabela uprawnień: Bezpieczeństwo.</p></section>`;
    body.parentElement.querySelector('#acc-new').addEventListener('click', () => accountForm(null, M, inst, reload));
    body.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => accountForm(list.find(a => a.id === b.dataset.edit), M, inst, reload)));
    body.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => {
      const a = list.find(x => x.id === b.dataset.reset);
      modal('Zresetować hasło konta ' + a.login + '?', '<p>Konto zostanie wylogowane ze wszystkich urządzeń. Otrzymasz hasło tymczasowe do przekazania pracownikowi – przy logowaniu ustawi własne.</p>',
        { submit: 'Resetuj hasło', danger: true, onSubmit: async () => {
          const r = await api('konta/' + a.id + '/reset-hasla', {});
          setTimeout(() => showTemp(r), 50); reload();
        } });
    }));
  }
  function showTemp(r) {
    modal('Hasło tymczasowe: ' + r.login, `<p>${esc(r.info)}</p><p class="label-sm">Login</p><p class="mono sel token-box">${esc(r.login)}</p>
      <p class="label-sm">Hasło tymczasowe (pokazywane tylko teraz)</p><p class="mono sel token-box">${esc(r.temporary_password)}</p>`, {});
  }
  function accountForm(a, M, inst, after, pre) {
    const isNew = !a, self = a && a.id === U().me().id, d = a || { role: 'pracownik', extra_roles: [], is_active: true, ...(pre || {}) };
    // Jedna rola na konto (4 role). Konto z dawną rolą – zostaje pokazana, dopóki nie wybierzesz nowej.
    const keys = M.roleKeys || Object.keys(M.roles), opts = keys.includes(d.role) ? keys : [d.role, ...keys];
    const help = M.roleHelp || {};
    const free = inst.filter(i => i.is_active && (!i.user_id || (a && i.user_id === a.id)));
    modal(isNew ? 'Nowe konto pracownika' : 'Konto ' + a.login, `
      ${isNew ? field('a-login', 'Login (do logowania)', '<input id="a-login" name="login" required maxlength="64" autocapitalize="none" autocomplete="off" placeholder="np. j.kowalski">') : ''}
      ${field('a-name', 'Imię i nazwisko', `<input id="a-name" name="full_name" required maxlength="120" value="${esc(d.full_name || '')}">`)}
      <div class="field-row">${field('a-email', 'E-mail (opcjonalnie)', `<input id="a-email" name="email" type="email" maxlength="200" value="${esc(d.email || '')}">`)}
        ${field('a-phone', 'Telefon (opcjonalnie)', `<input id="a-phone" name="phone" type="tel" maxlength="40" value="${esc(d.phone || '')}">`)}</div>
      ${field('a-role', 'Rola', `<select id="a-role" name="role"${self ? ' disabled' : ''}>${opts.map(k => `<option value="${k}"${d.role === k ? ' selected' : ''}>${esc(M.roles[k] || k)}${keys.includes(k) ? '' : ' (dawna rola)'}</option>`).join('')}</select>`)}
      <p class="muted small" id="a-role-help">${esc(help[d.role] || '')}</p>
      ${field('a-inst', 'Powiązany pracownik (Ewidencja → Pracownicy)', `<select id="a-inst" name="installer_id"><option value="">– brak –</option>${free.map(i =>
        `<option value="${i.id}"${(a && i.user_id === a.id) || (!a && d.installer_id === i.id) ? ' selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`)}
      ${free.length ? '' : '<p class="muted small">Brak wolnych pracowników. Dodaj pracownika w dziale Podzielniki i Montaże → Ewidencja → Pracownicy.</p>'}
      ${!isNew && !self ? `<label class="toggle"><input type="checkbox" name="is_active"${d.is_active ? ' checked' : ''}> Konto aktywne (wyłączone konto nie może się zalogować, dane zostają)</label>
        <p class="muted small">Konto założone przez pomyłkę (bez żadnej historii) można usunąć: <button type="button" class="btn btn-ghost btn-sm" id="a-del">Usuń konto</button></p>` : ''}`,
    { submit: isNew ? 'Utwórz konto' : 'Zapisz', onSubmit: async f => {
      const extra = [];   // bez ról dodatkowych – jedna rola na konto
      const body = { full_name: val(f, 'full_name'), email: val(f, 'email'), phone: val(f, 'phone'), extra_roles: extra, installer_id: val(f, 'installer_id') || null };
      if (!self) body.role = val(f, 'role');
      if (!isNew && !self) body.is_active = f.querySelector('[name=is_active]').checked;
      if (isNew) {
        body.login = val(f, 'login').trim().toLowerCase();
        const r = await api('konta', body);
        setTimeout(() => showTemp(r), 50);
      } else {
        await api('konta/' + a.id, { ...body, updated_at: a.updated_at }, 'PATCH');
        toast(body.is_active === false && a.is_active ? 'Konto wyłączone i wylogowane.' : 'Zapisano zmiany konta.');
      }
      after();
    } });
    const rs = document.getElementById('a-role'), rh = document.getElementById('a-role-help');
    if (rs && rh) rs.addEventListener('change', () => { rh.textContent = help[rs.value] || ''; });
    const del = document.getElementById('a-del');
    if (del) del.addEventListener('click', async () => {
      const h = await api('konta/' + a.id + '/historia').catch(() => []);
      if (h.length) { toast('Konto ma historię (' + h.map(([l, n]) => l + ': ' + n).join(', ') + ') – nie można go usunąć. Odznacz „Konto aktywne”, aby je wyłączyć.'); return; }
      modal('Usunąć konto ' + a.login + '?', `<p>Konto <b>${esc(a.login)}</b> (${esc(a.full_name || '')}) nie ma żadnych wpisów w systemie. Usunięcie jest nieodwracalne.</p>`,
        { submit: 'Usuń konto', danger: true, onSubmit: async () => { await api('konta/' + a.id, null, 'DELETE'); toast('Konto usunięte.'); after(); } });
    });
  }
  window.MXT_KONTA = { accountForm, showTemp };

  // ---------- Powiadomienia ----------
  const KIND = { 'montaz.przydzial': 'Przydział', 'montaz.zmiana_terminu': 'Zmiana terminu', 'montaz.odwolanie': 'Przekazanie', 'montaz.anulowanie': 'Anulowanie', 'montaz.wykonany': 'Montaż wykonany',
    'ekipa.przydzial': 'Ekipa', test: 'Test', 'zadanie.przydzial': 'Zadanie – przydział', 'zadanie.odwolanie': 'Zadanie – przekazanie', 'zadanie.status': 'Zadanie – status', 'zadanie.termin': 'Zadanie – termin', 'zadanie.po_terminie': 'Zadanie – po terminie', 'wniosek.nowy': 'Nowy wniosek', 'wniosek.decyzja': 'Decyzja o wniosku', 'czat.wiadomosc': 'Wiadomość od pracownika', 'czat.komunikat': 'Komunikat do wszystkich', 'czat.grupa': 'Czat grupowy', 'serwis.przydzial': 'Serwis – przydział', 'serwis.odwolanie': 'Serwis – przekazanie', 'serwis.zmiana_terminu': 'Serwis – termin',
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

  const reg = () => {
    window.MXT_MODULES.register('/konta', { title: 'Konta i role', perm: 'users.manage', render: accountsPage, admin: true }, { tab: true, after: '/bezpieczenstwo' });
    window.MXT_MODULES.register('/powiadomienia', { title: 'Powiadomienia', perm: null, render: notificationsPage }, { menu: true });
  };
  if (window.MXT_MODULES) reg(); else document.addEventListener('DOMContentLoaded', reg);
})();
