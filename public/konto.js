'use strict';
// Bezpieczeństwo własnego konta: hasło, 2FA (aplikacja, klucze dostępu, kody odzyskiwania), zalogowane urządzenia.
// Tu są też wspólne narzędzia: klucze dostępu w przeglądarce i okno „Potwierdź, że to Ty” przed ważną operacją (public/app.js).
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), fdt = v => U().fdt(v), fd = v => U().fd(v);
  const chip = (...a) => U().chip(...a);

  // ---------- klucze dostępu (WebAuthn): zamiana danych serwera na format przeglądarki i z powrotem ----------
  const dec = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const enc = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const ids = l => (l || []).map(x => ({ ...x, type: 'public-key', id: dec(x.id) }));
  const supported = () => !!window.PublicKeyCredential && !!navigator.credentials;
  const readable = e => new Error(e.name === 'NotAllowedError' || e.name === 'AbortError' ? 'Anulowano albo minął czas. Spróbuj ponownie.' : e.name === 'InvalidStateError' ? 'Klucz tego urządzenia jest już dodany.' : 'To urządzenie nie obsłużyło klucza dostępu.');
  const base = (c, response) => ({ id: c.id, rawId: enc(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), authenticatorAttachment: c.authenticatorAttachment || undefined, response });
  async function create(o) {
    let c; try { c = await navigator.credentials.create({ publicKey: { ...o, challenge: dec(o.challenge), user: { ...o.user, id: dec(o.user.id) }, excludeCredentials: ids(o.excludeCredentials) } }); } catch (e) { throw readable(e); }
    return base(c, { clientDataJSON: enc(c.response.clientDataJSON), attestationObject: enc(c.response.attestationObject), transports: c.response.getTransports ? c.response.getTransports() : [] });
  }
  async function get(o) {
    let c; try { c = await navigator.credentials.get({ publicKey: { ...o, challenge: dec(o.challenge), allowCredentials: ids(o.allowCredentials) } }); } catch (e) { throw readable(e); }
    return base(c, { clientDataJSON: enc(c.response.clientDataJSON), authenticatorData: enc(c.response.authenticatorData), signature: enc(c.response.signature), userHandle: c.response.userHandle ? enc(c.response.userHandle) : undefined });
  }

  // ---------- „Potwierdź, że to Ty” ----------
  // Osobna warstwa nad oknem, które wywołało operację – wpisane w nim dane zostają.
  let asking = null;
  function confirm() { return asking || (asking = ask().finally(() => { asking = null; })); }
  async function ask() {
    const k = await api('konto'), app = k.dwa.aplikacja, keys = k.klucze.length > 0 && supported(), pass = app || !k.klucze.length;
    return new Promise((done, fail) => {
      const m = document.createElement('div'), back = document.activeElement; m.className = 'modal modal-top';
      m.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="cf-t"><form class="modal-form" novalidate><h2 class="modal-title" id="cf-t">Potwierdź, że to Ty</h2><div class="modal-content">
        ${pass ? `${field('cf-p', 'Twoje hasło', '<input id="cf-p" name="haslo" type="password" autocomplete="current-password">')}${app ? field('cf-k', 'Kod z aplikacji', '<input id="cf-k" name="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="20">') : ''}` : '<p>Użyj klucza dostępu zapisanego na tym koncie.</p>'}</div>
        <p class="form-error" role="alert" hidden></p>
        <div class="modal-actions"><button type="button" class="btn btn-secondary" data-x>Anuluj</button>${keys ? `<button type="button" class="btn ${pass ? 'btn-secondary' : 'btn-primary'}" data-key>Klucz dostępu</button>` : ''}${pass ? '<button type="submit" class="btn btn-primary">Potwierdź</button>' : ''}</div></form></div>`;
      document.body.append(m);
      const f = m.querySelector('form'), err = m.querySelector('.form-error');
      const end = (fn, x) => { window.removeEventListener('keydown', key, true); m.remove(); if (back && back.isConnected) back.focus({ preventScroll: true }); fn(x); };
      const cancel = () => end(fail, new Error('Operacja wymaga potwierdzenia, że to Ty.'));
      const key = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel(); }
        if (e.key !== 'Tab') return;
        e.stopImmediatePropagation();
        const l = [...f.querySelectorAll('input, button')], a = document.activeElement;
        if (!f.contains(a) || (e.shiftKey ? a === l[0] : a === l[l.length - 1])) { e.preventDefault(); l[e.shiftKey ? l.length - 1 : 0].focus(); }
      };
      window.addEventListener('keydown', key, true);
      const send = async (b, el) => {
        const body = await b(); err.hidden = true; el.disabled = true;
        try { await api('konto/potwierdz', body); end(done); } catch (e) { err.textContent = e.message; err.hidden = false; if (f.elements.kod) f.elements.kod.value = ''; } finally { el.disabled = false; }
      };
      const show = e => { err.textContent = e.message; err.hidden = false; };
      f.addEventListener('submit', e => { e.preventDefault(); const s = f.querySelector('[type=submit]'); if (s && !s.disabled) send(async () => ({ haslo: f.elements.haslo.value, kod: f.elements.kod ? f.elements.kod.value : '' }), s).catch(show); });
      m.querySelector('[data-x]').addEventListener('click', cancel);
      const kb = m.querySelector('[data-key]'); if (kb) kb.addEventListener('click', () => send(async () => ({ odpowiedz: await get(await api('konto/potwierdz/opcje', {})) }), kb).catch(show));
      (f.querySelector('input') || kb || f.querySelector('button')).focus();
    });
  }

  // ---------- kody odzyskiwania ----------
  function showCodes(codes, after) {
    const text = 'MXT App – kody odzyskiwania (' + new Date().toLocaleDateString('pl-PL') + ')\nKażdy działa jeden raz.\n\n' + codes.join('\n') + '\n';
    const box = modal('Zapisz kody odzyskiwania', `<p>Bez telefonu zalogujesz się tylko jednym z tych kodów. Każdy działa raz. Zobaczysz je tylko teraz.</p>
      <ol class="codes mono sel">${codes.map(c => `<li>${esc(c)}</li>`).join('')}</ol>
      <div class="ap-actions"><button type="button" class="btn btn-secondary btn-sm" id="rc-c">Kopiuj</button><button type="button" class="btn btn-secondary btn-sm" id="rc-d">Pobierz plik</button></div>
      <label class="toggle"><input type="checkbox" name="ok"> Kody są zapisane w bezpiecznym miejscu</label>`,
    { submit: 'Gotowe', cancel: 'Zamknij', onSubmit: async f => { if (!f.elements.ok.checked) throw new Error('Zapisz kody i zaznacz potwierdzenie.'); after(); } });
    box.querySelector('[data-close]').hidden = true;
    box.querySelector('#rc-c').addEventListener('click', () => navigator.clipboard.writeText(text).then(() => toast('Skopiowano.'), () => toast('Zaznacz kody i skopiuj je ręcznie.')));
    box.querySelector('#rc-d').addEventListener('click', () => save(new Blob([text], { type: 'text/plain' }), 'mxt-kody-odzyskiwania.txt'));
  }
  function save(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ---------- włączenie 2FA ----------
  const refresh = async () => { await window.MXT.reload(); };
  async function setupApp(after) {
    const s = await api('konto/2fa/start', {});
    modal('Włącz aplikację uwierzytelniającą', `<ol class="steps"><li>Otwórz w telefonie Google Authenticator, Microsoft Authenticator albo inną aplikację z kodami.</li><li>Zeskanuj kod QR.</li><li>Wpisz sześć cyfr z aplikacji.</li></ol>
      <img class="qr" src="${esc(s.qr)}" alt="Kod QR do zeskanowania w aplikacji uwierzytelniającej">
      <details class="att-more"><summary>Nie możesz zeskanować?</summary><p class="small">Wpisz w aplikacji ten klucz:</p><p class="mono sel token-box">${esc(s.klucz)}</p></details>
      ${field('tf-k', 'Kod z aplikacji', '<input id="tf-k" name="kod" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required>')}`,
    { submit: 'Włącz', onSubmit: async f => { const r = await api('konto/2fa/wlacz', { kod: val(f, 'kod') }); await refresh(); setTimeout(() => showCodes(r.kody, after), 0); } });
    document.getElementById('tf-k').focus();
  }
  async function addKey(after) {
    const r = await api('konto/klucze', { odpowiedz: await create(await api('konto/klucze/opcje', {})) });
    await refresh(); if (r.kody) showCodes(r.kody, after); else { toast('Klucz dostępu dodany.'); after(); }
  }

  // ---------- Moje konto ----------
  const devIc = k => U().icon(k === 'telefon' || k === 'tablet' ? 'telefon' : 'komputer');
  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Moje konto', ''), reload = () => U().render(path, root), k = await api('konto'), me = U().me();
    if (!alive()) return;
    const on = k.dwa.aplikacja || k.klucze.length > 0, must = !on && k.dwa.wymagane, trusted = k.urzadzenia.filter(d => d.trusted_until && new Date(d.trusted_until) > new Date());
    body.innerHTML = `${must ? `<p class="notice ${me.mustSetup2fa ? 'notice-error' : 'notice-warn'}">${me.mustSetup2fa ? '<b>Włącz drugi składnik logowania, aby dalej korzystać z aplikacji.</b> Zajmie to około minuty.' : `<b>Drugi składnik logowania jest na tym koncie obowiązkowy.</b> Włącz go do ${esc(fd(k.dwa.termin))}.`}</p>` : ''}
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Logowanie dwuskładnikowe</h2>${on ? chip('ok', 'Włączone') : chip(must ? 'warn' : 'off', 'Wyłączone')}</div>
        <div class="set-row"><div><b>Aplikacja uwierzytelniająca</b><p class="muted small">${k.dwa.aplikacja ? `Włączona ${esc(fd(k.dwa.wlaczono))}.` : 'Po haśle wpisujesz kod z telefonu.'}</p></div>${k.dwa.aplikacja ? '<button type="button" class="btn btn-ghost btn-sm" id="k-off">Wyłącz</button>' : `<button type="button" class="btn ${on ? 'btn-secondary' : 'btn-primary'} btn-sm" id="k-on">Włącz</button>`}</div>
        <div class="set-row"><div><b>Klucze dostępu</b><p class="muted small">Logowanie odciskiem palca, twarzą lub PIN-em urządzenia, bez hasła.</p></div>${supported() ? '<button type="button" class="btn btn-secondary btn-sm" id="k-add">Dodaj klucz</button>' : '<span class="muted small">Ta przeglądarka ich nie obsługuje.</span>'}</div>
        ${k.klucze.map(x => `<div class="set-row sub-row"><div>${esc(x.name)}<p class="muted small">dodany ${esc(fd(x.created_at))}${x.last_used_at ? ` · użyty ${esc(fdt(x.last_used_at))}` : ''}</p></div><button type="button" class="btn btn-ghost btn-sm" data-key="${esc(x.id)}">Usuń</button></div>`).join('')}
        ${on ? `<div class="set-row"><div><b>Kody odzyskiwania</b><p class="small ${k.dwa.kody < 3 ? 'txt-warn' : 'muted'}">Pozostało: ${esc(k.dwa.kody)}. Zastępują telefon, gdy go nie masz.</p></div><button type="button" class="btn btn-secondary btn-sm" id="k-codes">Nowe kody</button></div>` : ''}</section>
      <section class="panel"><h2 class="panel-title">Hasło</h2><div class="set-row"><div><b>${esc(me.login)}</b><p class="muted small">${k.haslo_od ? `Zmienione ${esc(fd(k.haslo_od))}.` : 'Ustawione przed wprowadzeniem nowych zasad. Zmień je na dłuższe.'}</p></div><button type="button" class="btn btn-secondary btn-sm" id="k-pw">Zmień hasło</button></div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Zalogowane urządzenia</h2>${k.sesje.length > 1 ? '<button type="button" class="btn btn-secondary btn-sm" id="k-out">Wyloguj pozostałe</button>' : ''}</div>
        ${k.sesje.map(s => `<div class="set-row dev-row">${devIc(s.kind)}<div class="dev-t"><b>${esc(s.label || 'Nieznane urządzenie')}</b> ${s.to ? chip('ok', 'to urządzenie') : ''}<p class="muted small">${esc([s.kraj, s.ip].filter(Boolean).join(' · '))} · zalogowano ${esc(fdt(s.created_at))} · aktywne ${esc(fdt(s.last_seen_at))}</p></div>${s.to ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-ses="${esc(s.id)}">Wyloguj</button>`}</div>`).join('')}
        ${trusted.length ? `<details class="att-more"><summary>Zaufane urządzenia (${trusted.length}) – bez kodu 2FA</summary>${trusted.map(d => `<div class="set-row dev-row">${devIc(d.kind)}<div class="dev-t"><b>${esc(d.label)}</b><p class="muted small">do ${esc(fd(d.trusted_until))}</p></div><button type="button" class="btn btn-ghost btn-sm" data-dev="${esc(d.id)}">Cofnij zaufanie</button></div>`).join('')}</details>` : ''}</section>`;
    const click = (s, fn) => body.querySelectorAll(s).forEach(b => b.addEventListener('click', async () => { b.disabled = true; try { await fn(b); } catch (e) { toast(e.message); } finally { b.disabled = false; } }));
    const after = () => me.mustSetup2fa ? window.MXT.go('/') : reload();
    click('#k-on', () => setupApp(after)); click('#k-add', () => addKey(after)); click('#k-pw', () => window.MXT.go('/zmiana-hasla'));
    click('#k-codes', async () => showCodes((await api('konto/kody', {})).kody, reload));
    click('#k-off', () => modal('Wyłączyć aplikację uwierzytelniającą?', `<p>Konto będzie chronione ${k.klucze.length ? 'kluczem dostępu' : 'samym hasłem'}. Administratorzy dostaną o tym informację.</p>`, { submit: 'Wyłącz', danger: true, onSubmit: async () => { await api('konto/2fa/wylacz', {}); await refresh(); toast('Wyłączono.'); reload(); } }));
    click('[data-key]', b => modal('Usunąć klucz dostępu?', '<p>Tym kluczem nie będzie można się już zalogować.</p>', { submit: 'Usuń', danger: true, onSubmit: async () => { await api('konto/klucze/' + encodeURIComponent(b.dataset.key), null, 'DELETE'); await refresh(); toast('Klucz usunięty.'); reload(); } }));
    click('[data-ses]', async b => { await api('konto/sesje/' + b.dataset.ses, null, 'DELETE'); toast('Urządzenie wylogowane.'); reload(); });
    click('#k-out', async () => { await api('konto/wyloguj-inne', {}); toast('Pozostałe urządzenia wylogowane.'); reload(); });
    click('[data-dev]', async b => { await api('konto/urzadzenia/' + b.dataset.dev + '/zapomnij', {}); toast('Zaufanie cofnięte.'); reload(); });
  }

  window.MXT_KONTO = { supported, create, get, confirm, save };
  window.MXT_MODULES.register('/konto', { title: 'Moje konto', perm: null, render: page });
})();
