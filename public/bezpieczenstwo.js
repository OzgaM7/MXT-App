'use strict';
// Strefa bezpieczeństwa (administrator; część operacji tylko właściciel). Pięć zakładek: Przegląd, Dostęp, Logowania, Historia i alerty, Ochrona.
// Uprawnienia sprawdza serwer (routes/bezpieczenstwo.js) – tu tylko nie pokazujemy przycisków, które i tak by odmówił.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), chip = (...a) => U().chip(...a);
  const fdt = v => U().fdt(v), fd = v => U().fd(v), td = (...a) => U().td(...a), ctable = (...a) => U().ctable(...a), go = p => U().go(p), P = 'bezpieczenstwo/';
  const TABS = [['przeglad', 'Przegląd'], ['dostep', 'Dostęp'], ['logowania', 'Logowania'], ['historia', 'Historia'], ['ochrona', 'Ochrona']];
  const TONE = { ok: 'ok', uwaga: 'warn', krytyczny: 'deny', info: 'off', brak: 'off' }, dot = s => `<span class="sd sd-${TONE[s] || 'off'}" aria-hidden="true"></span>`;
  const LVL = { krytyczny: 'Krytyczny', uwaga: 'Uwaga', info: 'Informacja' };
  const plural = (n, a, b, c) => `${n} ${n === 1 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? b : c}`;
  const ago = v => { if (!v) return 'jeszcze nie'; const m = Math.floor((Date.now() - new Date(v)) / 60000); return m < 2 ? 'przed chwilą' : m < 60 ? m + ' min temu' : m < 1440 ? Math.floor(m / 60) + ' godz. temu' : fdt(v); };
  const size = b => b == null ? '–' : b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
  let tab = 'przeglad', st = { q: '', modul: '', osoba: '', status: '', od: '', do: '' }, archive = false, bad = false;

  async function page(root, path, alive) {
    const sp = U().urlParams(), a = sp.get('a');
    tab = U().pickTab(TABS, sp.get('tab'), tab);
    const body = U().deptFrame(root, 'Strefa bezpieczeństwa', TABS, tab, t => { tab = t; reload(); }), reload = () => U().render(path, root);
    root.querySelector('.ws-title').textContent = 'Strefa bezpieczeństwa';
    const panel = document.createElement('div'); panel.className = 'mod-body';
    await ({ przeglad, dostep, logowania, historia, ochrona }[tab])(panel, reload, alive);
    if (!alive()) return;
    body.replaceChildren(panel); U().wsHoist(root);
    const el = a && panel.querySelector(`[data-al="${CSS.escape(a)}"]`); if (el) { el.classList.add('al-hit'); el.scrollIntoView({ block: 'center' }); }
  }
  // Kliknięcie z blokadą podwójnego wysłania i komunikatem błędu.
  const on = (box, sel, fn) => box.querySelectorAll(sel).forEach(b => b.addEventListener('click', async () => { if (b.disabled) return; b.disabled = true; try { await fn(b); } catch (e) { toast(e.message); } finally { b.disabled = false; } }));
  // Długa tabela pokazuje najpierw n wierszy.
  const limit = (box, sel, n) => { const t = box.querySelector(sel + ' tbody'), rows = t ? [...t.rows].slice(n) : []; if (!rows.length) return; rows.forEach(x => { x.hidden = true; }); const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary btn-sm sec-all'; b.textContent = `Pokaż wszystkie (${rows.length + n})`; b.addEventListener('click', () => { rows.forEach(x => { x.hidden = false; }); b.remove(); }); (t.closest('.table-wrap') || t.closest('table')).after(b); };
  const ask = (title, html, submit, fn, danger = true) => modal(title, html, { submit, danger, onSubmit: fn });

  // ---------- 1. Przegląd ----------
  const ACT = { logowanie: 'Logowanie', wylogowanie: 'Wylogowanie', odmowa_dostepu: 'Odmowa dostępu', 'rekord.dodanie': 'Dodanie', 'rekord.zmiana': 'Zmiana', 'rekord.usuniecie': 'Usunięcie', 'dokument.pobranie': 'Pobranie dokumentu', 'eksport.xlsx': 'Eksport do Excela',
    'dane.wglad': 'Wgląd w dane', 'dane.odsloniecie': 'Odsłonięcie numeru', 'haslo.zmiana': 'Zmiana hasła', 'haslo.reset': 'Reset hasła', '2fa.wlaczenie': 'Włączenie 2FA', '2fa.wylaczenie': 'Wyłączenie 2FA', '2fa.reset': 'Reset 2FA', '2fa.nowe_kody': 'Nowe kody odzyskiwania', '2fa.kod_odzyskiwania': 'Użycie kodu odzyskiwania',
    'klucz.dodanie': 'Dodanie klucza dostępu', 'klucz.usuniecie': 'Usunięcie klucza dostępu', 'sesja.potwierdzenie': 'Potwierdzenie tożsamości', 'sesja.wygasla': 'Wygaśnięcie sesji', 'sesja.zakonczenie': 'Zdalne wylogowanie', 'sesja.wylogowanie_konta': 'Wylogowanie z urządzeń',
    'konto.utworzenie': 'Nowe konto', 'konto.usuniecie': 'Usunięcie konta', 'konto.blokada': 'Blokada konta', 'konto.odblokowanie': 'Odblokowanie konta', 'konto.wymuszenie_hasla': 'Wymuszenie zmiany hasła', 'konto.termin': 'Termin dostępu', 'konto.rola': 'Zmiana roli', 'konto.2fa_wymagane': 'Obowiązek 2FA', 'uprawnienia.zmiana': 'Zmiana uprawnienia',
    'uprawnienia.pelne': 'Pełne uprawnienia', 'konto.przekazanie_wlasciciela': 'Przekazanie roli właściciela', 'bezp.ustawienia': 'Ustawienia bezpieczeństwa', 'kosz.przywrocenie': 'Przywrócenie z kosza', 'kopia.wykonanie': 'Kopia zapasowa', 'kopia.test_odtworzenia': 'Próba odtworzenia', 'kopia.pobranie': 'Pobranie kopii', 'dziennik.sprawdzenie': 'Sprawdzenie dziennika', 'eksport.zgoda': 'Decyzja o eksporcie',
    'alert.zamkniecie': 'Zamknięcie alertu', 'alert.przejecie': 'Przejęcie alertu' };
  const act = a => ACT[a] || (s => s.charAt(0).toUpperCase() + s.slice(1))(String(a).replace(/[._]+/g, ' '));
  const stChip = s => chip(s === 'ok' ? 'ok' : s === 'odmowa' ? 'deny' : 'warn', s === 'ok' ? 'OK' : s === 'odmowa' ? 'Odmowa' : 'Błąd');
  async function przeglad(body, reload, alive) {
    const d = await api(P + 'przeglad'); if (!alive()) return;
    const head = { ok: ['Zabezpieczenia działają prawidłowo', 'Nie ma otwartych zagrożeń ani zaleceń.'], uwaga: ['Są sprawy do sprawdzenia', 'Nic krytycznego. Przejrzyj listę poniżej.'], krytyczny: ['Wymagana pilna reakcja', 'Zacznij od pozycji oznaczonych na czerwono.'] }[d.stan];
    const tile = (label, v, tone, to, foot = '') => `<button type="button" class="hk hk-btn${tone ? ' hk-' + tone : ''}" data-to="${to}"><span class="hk-l">${esc(label)}</span><span class="hk-v">${esc(v)}</span>${foot ? `<span class="hk-f">${esc(foot)}</span>` : ''}</button>`;
    const kop = d.kopia, tone = { ok: 'ok', uwaga: 'warn', krytyczny: 'danger', brak: 'zero' };
    body.innerHTML = `<section class="panel sec-state sec-${d.stan}">${U().icon(d.stan === 'ok' ? 'polisy' : 'reklamacje')}<div><h2>${esc(head[0])}</h2><p>${esc(head[1])}</p></div></section>
      <section class="hm-kpis" aria-label="Bezpieczeństwo w liczbach">${tile('Zalogowane osoby', d.osoby, '', 'logowania')}${tile('Aktywne sesje', d.sesje, '', 'logowania')}${tile('Błędne logowania', d.bledne_24h, d.bledne_24h >= 10 ? 'danger' : d.bledne_24h ? 'warn' : '', 'logowania', 'ostatnie 24 godziny')}
        ${tile('Konta z 2FA', d.dwa_pct + '%', d.dwa_pct === 100 ? 'ok' : 'warn', 'dostep', `${d.dwa} z ${d.konta}`)}${tile('Ostatnia kopia', kop.kiedy ? fd(kop.kiedy) : 'brak', tone[kop.stan], 'ochrona', !kop.kiedy ? 'nie wykonano' : kop.miejsce === 'zewnetrzne' ? 'sprawdzona, poza Render' : 'pobrana ręcznie')}</section>
      <div class="cols sec-cols"><section class="panel"><h2 class="panel-title">Zagrożenia</h2>${d.alerty.length ? `<ul class="sec-list">${d.alerty.map(a => `<li>${dot(a.level)}<button type="button" class="linkish" data-al-go="${esc(a.id)}">${esc(a.title)}</button><span class="muted small">${esc(ago(a.last_ts))}</span></li>`).join('')}</ul>` : '<p class="empty-inline">Brak otwartych zagrożeń.</p>'}</section>
        <section class="panel"><h2 class="panel-title">Zalecenia</h2>${d.zalecenia.length ? `<ul class="sec-list">${d.zalecenia.map(t => `<li>${dot(t.level)}<button type="button" class="linkish" data-link="${esc(t.link)}">${esc(t.text)}</button></li>`).join('')}</ul>` : '<p class="empty-inline">Wszystko ustawione.</p>'}</section>
        <section class="panel"><h2 class="panel-title">Ostatnie zdarzenia</h2><ul class="sec-list">${d.zdarzenia.map(e => `<li>${dot(e.status === 'ok' ? 'ok' : 'uwaga')}<span class="sec-t">${esc(act(e.action))} <span class="muted">${esc(e.actor_label || 'niezalogowany')}</span></span><span class="muted small">${esc(ago(e.ts))}</span></li>`).join('') || '<li class="muted">Brak zdarzeń.</li>'}</ul></section>
        <section class="panel"><h2 class="panel-title">Kontrole systemu</h2><ul class="sec-list">${d.kontrole.map(k => `<li>${dot(k.stan)}<span class="sec-t">${esc(k.nazwa)}<span class="muted small sec-o">${esc(k.opis)}</span></span></li>`).join('')}</ul></section></div>`;
    on(body, '[data-to]', async b => { tab = b.dataset.to; bad = b.textContent.includes('Błędne'); reload(); });
    on(body, '[data-link]', async b => { const l = b.dataset.link; go(l.startsWith('?') ? '/bezpieczenstwo' + l : l); });
    on(body, '[data-al-go]', async b => go('/bezpieczenstwo?tab=historia&a=' + b.dataset.alGo));
  }

  // ---------- 2. Dostęp ----------
  // Macierz obszar × czynność; na telefonie każdy obszar jest osobnym wierszem przycisków z nazwą czynności.
  function matrix(M, has, { mark = () => '', edit = () => false } = {}) {
    const acts = Object.entries(M.czynnosci);
    return `<div class="table-wrap mx-wrap" data-nosort><table class="table mx"><thead><tr><th>Obszar</th>${acts.map(([, n]) => `<th class="c">${esc(n)}</th>`).join('')}</tr></thead><tbody>${M.obszary.map(o => `<tr><th scope="row"><b>${esc(o.nazwa)}</b><span class="muted small">${esc(o.opis)}</span></th>${acts.map(([k, n]) => {
      const c = o.czynnosci.find(x => x.id === k); if (!c) return '<td class="c mx-none"></td>';
      const key = o.id + '.' + k, yes = has(key), m = mark(key);
      return `<td class="c"><button type="button" class="mx-b${yes ? ' mx-on' : ''}${m ? ' mx-ex' : ''}" data-k="${key}"${edit(key, c) ? '' : ' disabled'} aria-label="${esc(o.nazwa + ' – ' + n + ': ' + (yes ? 'tak' : 'nie') + (m ? ', ' + m : ''))}" title="${esc(m || (yes ? 'Ma dostęp' : 'Bez dostępu'))}"><span class="mx-l">${esc(n)}</span></button></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div><p class="muted small">Własne zlecenia, zadania, zarobki i opublikowane szkolenia każdy widzi niezależnie od tej tabeli.</p>`;
  }
  const stateChips = x => x.wlasciciel ? chip('ok', 'Chronione') : [!x.aktywne ? chip('off', 'Wyłączone') : x.zablokowane ? chip('deny', 'Zablokowane') : x.termin && new Date(x.termin) <= new Date() ? chip('deny', 'Dostęp wygasł') : chip('ok', 'Aktywne'),
    x.aktywne && x.termin && new Date(x.termin) > new Date() ? chip('warn', 'do ' + fd(new Date(new Date(x.termin) - 1000).toISOString())) : '', x.zmiana_hasla && x.aktywne ? chip('warn', 'zmiana hasła') : ''].join(' ');
  const faChip = x => x.dwa ? chip('ok', 'Włączone') : x.dwa_wymagane ? chip('warn', x.dwa_termin ? 'do ' + fd(x.dwa_termin) : 'wymagane') : chip('off', 'Wyłączone');
  async function dostep(body, reload, alive) {
    const [list, M] = await Promise.all([api(P + 'konta'), api(P + 'macierz')]); if (!alive()) return;
    const own = !!U().me().owner;
    body.innerHTML = `<section class="panel"><h2 class="panel-title">Konta</h2>${ctable(['Osoba', 'Rola', 'Stan', '2FA', 'Ostatnia aktywność', { t: 'Sesje', num: 1 }], list.map(x => `<tr class="${x.aktywne ? '' : 'row-off'}">${td('Osoba', `<button type="button" class="linkish" data-u="${esc(x.id)}">${esc(x.nazwa)}</button><div class="muted small">${esc(x.login)}</div>`)}
        ${td('Rola', `${esc(x.rola_nazwa)}${x.wyjatkow ? ` <span class="muted small">+ ${esc(plural(x.wyjatkow, 'wyjątek', 'wyjątki', 'wyjątków'))}</span>` : ''}`)}${td('Stan', stateChips(x))}${td('2FA', faChip(x))}${td('Ostatnia aktywność', esc(ago(x.aktywnosc)))}${td('Sesje', esc(x.sesje), 'num')}</tr>`), 'Brak kont.')}
        <p class="muted small">Nowe konto, hasło tymczasowe i zwykła rola: <button type="button" class="linkish" data-z>Zespół</button>.</p></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Role</h2><button type="button" class="btn btn-secondary btn-sm" id="r-new">Nowa rola</button></div>
        <div class="toolbar"><label class="visually-hidden" for="r-sel">Rola</label><select id="r-sel" class="select-sm"><optgroup label="Podstawowe">${M.role.map(r => `<option value="${esc(r.id)}">${esc(r.nazwa)}</option>`).join('')}</optgroup>${M.indywidualne.length ? `<optgroup label="Indywidualne">${M.indywidualne.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</optgroup>` : ''}</select><span id="r-act"></span></div><div id="r-mx"></div></section>`;
    const sel = body.querySelector('#r-sel'); sel.value = 'kierownik';
    const show = () => {
      const base = M.role.find(r => r.id === sel.value), ind = M.indywidualne.find(r => r.id === sel.value), b = base || M.role.find(r => r.id === ind.base_role), has = k => ind && k in ind.access ? ind.access[k] : b.dostep.includes(k);
      body.querySelector('#r-mx').innerHTML = `<p class="muted small">${base ? esc(base.opis) : `Na podstawie roli ${esc(b.nazwa)} · ${esc(plural(ind.osoby, 'osoba', 'osoby', 'osób'))}`}</p>` + matrix(M, has, { mark: k => ind && k in ind.access ? 'zmienione względem roli bazowej' : '' });
      body.querySelector('#r-act').innerHTML = ind ? '<button type="button" class="btn btn-ghost btn-sm" data-re>Edytuj</button><button type="button" class="btn btn-ghost btn-sm txt-danger" data-rd>Usuń</button>' : '';
      on(body, '[data-re]', async () => roleForm(M, ind, reload)); on(body, '[data-rd]', async () => { await api(P + 'role/' + ind.id, null, 'DELETE'); toast('Rola usunięta.'); reload(); });
    };
    sel.addEventListener('change', show); show();
    on(body, '[data-u]', async b => accountCard(b.dataset.u, M, reload)); on(body, '#r-new', async () => roleForm(M, null, reload)); on(body, '[data-z]', async () => go('/pracownicy'));
    if (!own) body.insertAdjacentHTML('beforeend', '<p class="muted small">Dostęp do finansów, wynagrodzeń i decyzji oraz konta administratorów zmienia tylko właściciel.</p>');
  }
  function roleForm(M, r, after) {
    const own = !!U().me().owner, bases = M.role.filter(x => x.id !== 'administrator' && (own || !x.wlasciciel)), access = { ...(r ? r.access : {}) };
    const box = modal(r ? 'Rola: ' + r.name : 'Nowa rola indywidualna', `<div class="field-row">${field('rf-n', 'Nazwa', `<input id="rf-n" name="n" maxlength="60" required value="${esc(r ? r.name : '')}" placeholder="np. Brygadzista">`)}${field('rf-b', 'Na podstawie roli', `<select id="rf-b" name="b">${bases.map(x => `<option value="${esc(x.id)}"${(r ? r.base_role : 'pracownik') === x.id ? ' selected' : ''}>${esc(x.nazwa)}</option>`).join('')}</select>`)}</div>
      <p class="muted small">Klikaj pola, aby dodać albo odebrać dostęp.</p><div id="rf-m"></div>`, { submit: r ? 'Zapisz' : 'Utwórz rolę', wide: true, onSubmit: async f => {
      await api(P + 'role' + (r ? '/' + r.id : ''), { nazwa: val(f, 'n'), rola: val(f, 'b'), dostep: access }, r ? 'PATCH' : 'POST'); toast('Rola zapisana.'); after(); } });
    const draw = () => {
      const base = M.role.find(x => x.id === box.querySelector('#rf-b').value).dostep, has = k => k in access ? access[k] : base.includes(k), m = box.querySelector('#rf-m'), left = (m.firstChild || {}).scrollLeft || 0;
      for (const k of Object.keys(access)) if (access[k] === base.includes(k)) delete access[k];
      m.innerHTML = matrix(M, has, { mark: k => k in access ? 'zmienione względem roli bazowej' : '', edit: (k, c) => own || !c.wlasciciel }); m.firstChild.scrollLeft = left;
      m.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => { const k = b.dataset.k; access[k] = !has(k); draw(); const n = m.querySelector(`[data-k="${k}"]`); if (n) n.focus({ preventScroll: true }); }));
    };
    box.querySelector('#rf-b').addEventListener('change', draw); draw();
  }
  async function accountCard(id, M, after) {
    const x = await api(P + 'konta/' + id), own = !!U().me().owner, ex = Object.fromEntries(x.wyjatki.map(e => [e.key, e])), again = () => { after(); return accountCard(id, M, after); };
    const b = (k, l, cls = 'btn-secondary') => `<button type="button" class="btn ${cls} btn-sm" data-op="${k}">${l}</button>`;
    const exText = k => { const e = ex[k]; return e ? `${e.allow ? 'nadane' : 'odebrane'} ręcznie${e.expires_at ? ' do ' + fdt(e.expires_at) : ''}${e.reason ? ' – ' + e.reason : ''}` : ''; };
    const box = modal(x.nazwa, `<p class="muted">${esc(x.login)} · ${esc(x.rola_nazwa)} ${stateChips(x)}</p>${x.powod ? `<p class="notice notice-error">Powód blokady: ${esc(x.powod)}</p>` : ''}
      <dl class="kv"><dt>Ostatnia aktywność</dt><dd>${esc(ago(x.aktywnosc))}</dd><dt>Aktywne sesje</dt><dd>${esc(x.sesje)}</dd><dt>2FA</dt><dd>${faChip(x)}</dd><dt>Hasło zmienione</dt><dd>${x.haslo_od ? esc(fd(x.haslo_od)) : 'przed wprowadzeniem nowych zasad'}</dd></dl>
      ${x.mozna && x.aktywne ? `<div class="ap-actions">${x.zablokowane ? b('odblokuj', 'Odblokuj', 'btn-primary') : b('blokada', 'Zablokuj teraz', 'btn-danger')}${x.sesje ? b('wyloguj', 'Wyloguj wszędzie') : ''}${b('termin', 'Termin dostępu')}${x.zmiana_hasla ? '' : b('wymus-haslo', 'Wymuś zmianę hasła')}${x.rola === 'administrator' ? '' : b('2fa-wymagane', x.dwa_wymuszone ? 'Nie wymagaj 2FA' : 'Wymagaj 2FA')}${x.dwa ? b('2fa-reset', 'Zresetuj 2FA') : ''}${x.rola === 'administrator' && U().me().mainOwner ? b('pelne', x.pelne ? 'Odbierz pełne uprawnienia' : 'Nadaj pełne uprawnienia') : ''}</div>
        ${x.rola === 'administrator' ? '' : field('ac-r', 'Rola indywidualna', `<select id="ac-r"><option value="">– brak, zwykła rola –</option>${M.indywidualne.map(r => `<option value="${esc(r.id)}"${x.rola_ind === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`)}`
        : x.wlasciciel ? '<p class="notice">Konto właściciela jest chronione. Nikt inny go nie zablokuje, nie usunie ani nie zmieni jego hasła. Własnym logowaniem zarządzasz w „Moje konto”.</p>' : x.mozna ? '' : '<p class="notice">Tym kontem zarządza właściciel.</p>'}
      <h3 class="panel-sub">Rzeczywiste uprawnienia</h3>${matrix(M, k => x.dostep.includes(k), { mark: exText, edit: (k, c) => x.mozna && !x.pelne && (own || !c.wlasciciel) })}
      ${x.wyjatki.length ? `<ul class="sec-list">${x.wyjatki.map(e => { const [a, c] = e.key.split('.'), o = M.obszary.find(y => y.id === a) || { nazwa: a }; return `<li>${dot(e.allow ? 'ok' : 'krytyczny')}<span class="sec-t">${esc(o.nazwa)} – ${esc(M.czynnosci[c])}<span class="muted small sec-o">${esc(exText(e.key))}${e.nadal ? ' · ' + esc(e.nadal) : ''}</span></span></li>`; }).join('')}</ul>` : ''}`, { wide: true });
    const send = (op, d = {}) => api(P + 'konta/' + id + '/' + op, d), done = async (op, d, msg) => { await send(op, d); toast(msg); return again(); };
    // Okno potwierdzenia zastępuje kartę; po zapisie karta wraca z nowym stanem.
    const step = (t, html, s, op, d, msg, danger) => ask(t, html, s, async f => { await send(op, d(f)); toast(msg); setTimeout(again, 0); }, danger);
    const OPS = {
      odblokuj: () => done('odblokuj', {}, 'Konto odblokowane.'), 'wymus-haslo': () => done('wymus-haslo', {}, 'Przy najbliższym użyciu aplikacji ta osoba ustawi nowe hasło.'), wyloguj: () => done('wyloguj', {}, 'Wylogowano ze wszystkich urządzeń.'),
      '2fa-wymagane': () => done('2fa-wymagane', { wlacz: !x.dwa_wymuszone }, x.dwa_wymuszone ? '2FA nie jest już wymagane.' : '2FA jest wymagane. Osoba zobaczy termin na włączenie.'),
      blokada: () => step('Zablokować konto?', `<p>${esc(x.nazwa)} straci dostęp natychmiast na wszystkich urządzeniach. Historia i dane zostają.</p>${field('bl-p', 'Powód', '<input id="bl-p" name="p" maxlength="300">')}`, 'Zablokuj', 'blokada', f => ({ powod: val(f, 'p') }), 'Konto zablokowane.', true),
      termin: () => step('Termin dostępu', `<p>Po tym dniu konto przestanie działać. Puste pole oznacza dostęp bez terminu.</p>${field('te-d', 'Dostęp do dnia (włącznie)', `<input id="te-d" name="d" type="date" min="${U().today()}" value="${x.termin ? esc(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date(new Date(x.termin) - 1000))) : ''}">`)}`, 'Zapisz', 'termin', f => ({ data: val(f, 'd') || null }), 'Termin zapisany.', false),
      pelne: () => x.pelne ? step('Odebrać pełne uprawnienia?', `<p>${esc(x.nazwa)} zostanie zwykłym administratorem.</p>`, 'Odbierz', 'pelne', () => ({ wlacz: false }), 'Pełne uprawnienia odebrane.', true)
        : step('Nadać pełne uprawnienia?', `<p>${esc(x.nazwa)} będzie mieć te same możliwości co Ty: finanse, konta, ustawienia, kopie i tryb awaryjny. Twojego konta nie zmieni i nie zablokuje.</p>`, 'Nadaj', 'pelne', () => ({ wlacz: true }), 'Pełne uprawnienia nadane.', false),
      '2fa-reset': () => step('Zresetować 2FA?', '<p>Użyj, gdy ta osoba straciła telefon i kody odzyskiwania. Najpierw upewnij się, że to naprawdę ona, np. dzwoniąc. Zostanie wylogowana i włączy 2FA od nowa.</p>', 'Zresetuj 2FA', '2fa-reset', () => ({}), '2FA zresetowane.', true)
    };
    on(box, '[data-op]', async e => OPS[e.dataset.op]());
    const role = box.querySelector('#ac-r'); if (role) role.addEventListener('change', async () => { try { await api(P + 'konta/' + id + '/rola', { rola: role.value || null }, 'PUT'); toast('Rola zapisana.'); await again(); } catch (e) { toast(e.message); role.value = x.rola_ind || ''; } });
    box.querySelectorAll('.mx [data-k]').forEach(c => c.addEventListener('click', () => {
      const k = c.dataset.k, [a, act2] = k.split('.'), o = M.obszary.find(y => y.id === a), e = ex[k], cur = e ? (e.allow ? '1' : '0') : '', by = x.z_roli.includes(k), opt = (v, t) => `<label class="toggle"><input type="radio" name="z" value="${v}"${cur === v ? ' checked' : ''}> ${t}</label>`;
      ask(`${o.nazwa}: ${M.czynnosci[act2].toLowerCase()}`, `<p class="muted">${esc(x.nazwa)}</p><fieldset class="checks"><legend class="flabel">Uprawnienie</legend>${opt('', `Według roli (${by ? 'ma dostęp' : 'bez dostępu'})`)}${opt('1', 'Zezwól')}${opt('0', 'Odbierz')}</fieldset>
        ${field('up-d', 'Na jak długo', `<select id="up-d" name="d"><option value="">Na stałe</option><option value="1">1 godzina</option><option value="8">8 godzin</option><option value="24">1 dzień</option><option value="168">7 dni</option><option value="720">30 dni</option></select>`)}${field('up-p', 'Powód', `<input id="up-p" name="p" maxlength="300" value="${esc(e ? e.reason : '')}">`)}`, 'Zapisz', async f => {
        const z = val(f, 'z'), h = Number(val(f, 'd'));
        await api(P + 'konta/' + id + '/uprawnienie', { klucz: k, zezwol: z === '' ? null : z === '1', do: z !== '' && h ? new Date(Date.now() + h * 36e5).toISOString() : null, powod: val(f, 'p') }, 'PUT'); toast('Uprawnienie zapisane.'); setTimeout(again, 0);
      }, false);
    }));
  }

  // ---------- 3. Logowania ----------
  const MET = { haslo: 'hasło', '2fa': 'hasło i kod', klucz: 'klucz dostępu', kod: 'kod odzyskiwania', zaufane: 'zaufane urządzenie' };
  const place = x => [x.kraj, x.ip].filter(Boolean).join(' · ') || '–';
  async function logowania(body, reload, alive) {
    const [ses, log, dev] = await Promise.all([api(P + 'sesje'), api(P + 'logowania' + (bad ? '?bledne=1' : '')), api(P + 'urzadzenia')]); if (!alive()) return;
    body.innerHTML = `<section class="panel" id="s-ses"><h2 class="panel-title">Zalogowane urządzenia</h2>${ctable(['Osoba', 'Urządzenie', 'Skąd', 'Zalogowano', 'Ostatnia aktywność', ''], ses.map(s => `<tr>${td('Osoba', `<b>${esc(s.nazwa)}</b>`)}${td('Urządzenie', `${esc(s.label || 'nieznane')} ${s.to ? chip('ok', 'to urządzenie') : ''}`)}${td('Skąd', esc(place(s)))}
        ${td('Zalogowano', `${esc(fdt(s.created_at))}<div class="muted small">${esc(MET[s.method] || s.method || '')}</div>`)}${td('Ostatnia aktywność', esc(ago(s.last_seen_at)))}${td('', s.mozna && !s.to ? `<button type="button" class="btn btn-ghost btn-sm" data-s="${esc(s.id)}">Wyloguj</button>` : '', 'td-actions')}</tr>`), 'Nikt nie jest zalogowany.')}</section>
      <section class="panel" id="s-log"><div class="panel-head"><h2 class="panel-title">Historia logowań</h2><div class="seg"><button type="button" class="seg-b${bad ? '' : ' seg-on'}" data-b="">Wszystkie</button><button type="button" class="seg-b${bad ? ' seg-on' : ''}" data-b="1">Nieudane</button></div></div>
        ${ctable(['Kiedy', 'Konto', 'Wynik', 'Urządzenie', 'Skąd'], log.map(x => `<tr>${td('Kiedy', esc(fdt(x.ts)))}${td('Konto', esc(x.login || '–'))}${td('Wynik', `${x.ok ? chip('ok', 'Udane') : chip('deny', 'Nieudane')} <span class="muted small">${esc(x.ok ? MET[x.metoda] || '' : x.powod)}</span>`)}${td('Urządzenie', esc(x.urzadzenie || '–'))}${td('Skąd', esc(place(x)))}</tr>`), bad ? 'Brak nieudanych logowań.' : 'Brak logowań.')}
        <p class="muted small">Kraj jest określany na podstawie adresu IP i jest przybliżony.</p></section>
      <details class="panel sec-more"><summary>Zaufane urządzenia (${dev.length})</summary>${ctable(['Osoba', 'Urządzenie', 'Zaufane do', ''], dev.map(d => `<tr>${td('Osoba', esc(d.nazwa))}${td('Urządzenie', esc(d.label))}${td('Zaufane do', esc(fd(d.trusted_until)))}${td('', d.mozna ? `<button type="button" class="btn btn-ghost btn-sm" data-d="${esc(d.id)}">Cofnij zaufanie</button>` : '', 'td-actions')}</tr>`), 'Brak zaufanych urządzeń.')}</details>`;
    limit(body, '#s-ses', 10); limit(body, '#s-log', 20);
    on(body, '[data-b]', async b => { bad = !!b.dataset.b; reload(); });
    on(body, '[data-s]', async b => { await api(P + 'sesje/' + b.dataset.s, null, 'DELETE'); toast('Urządzenie wylogowane.'); reload(); });
    on(body, '[data-d]', async b => { await api(P + 'urzadzenia/' + b.dataset.d + '/cofnij', {}); toast('Zaufanie cofnięte.'); reload(); });
  }

  // ---------- 4. Historia i alerty ----------
  const MOD = { logowanie: 'Logowania', konta: 'Konta i uprawnienia', bezpieczenstwo: 'Bezpieczeństwo', podzielniki: 'Ciepłomierze i podzielniki', serwis: 'Serwisy', odczyty: 'Odczyty', magazyn: 'Magazyn', ubezpieczenia: 'Ubezpieczenia', klienci: 'Klienci i oferty', finanse: 'Finanse', zespol: 'Zespół', zadania: 'Zadania i wnioski', wiedza: 'Wiedza', ai: 'Agenci AI', integracje: 'Integracje', komunikator: 'Komunikator', system: 'System' };
  const DKEY = { konto: 'Konto', ip: 'Adres IP', kraj: 'Kraj', urzadzenie: 'Urządzenie', wykonal: 'Wykonał(a)', powod: 'Powód', obszar: 'Obszar', czynnosc: 'Czynność', nazwa: 'Nazwa', zestawienie: 'Zestawienie', wiersze: 'Wiersze', poprzednio: 'Poprzednio', metoda: 'Metoda' };
  const show = v => v === null || v === undefined || v === '' ? '–' : v === true ? 'tak' : v === false ? 'nie' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const pairs = o => Object.entries(o || {}).filter(([, v]) => v !== null && v !== '').map(([k, v]) => `${esc(DKEY[k] || k.replace(/_/g, ' '))}: ${esc(show(v))}`).join(' · ');
  const logRow = x => {
    const keys = [...new Set([...Object.keys(x.old_value || {}), ...Object.keys(x.new_value || {})])];
    return `<details class="jr"><summary><span class="jr-t">${esc(fdt(x.ts))}</span><span class="jr-w">${esc(x.actor_label || 'niezalogowany')}</span><span class="jr-a">${esc(act(x.action))}<span class="muted small">${esc(MOD[x.module] || '')}</span></span>${stChip(x.status)}</summary>
      <dl class="kv"><dt>Dokładny czas</dt><dd>${esc(new Date(x.ts).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }))}</dd><dt>Operacja</dt><dd>${esc(x.action)}</dd><dt>Zasób</dt><dd>${esc(x.resource || '–')}</dd><dt>Identyfikator</dt><dd class="mono">${esc(x.resource_id || '–')}</dd><dt>Adres IP</dt><dd>${esc(x.ip || '–')}</dd>${Object.keys(x.details || {}).length ? `<dt>Szczegóły</dt><dd>${pairs(x.details)}</dd>` : ''}</dl>
      ${keys.length ? `<div class="table-wrap" data-nosort><table class="table table-sm"><thead><tr><th>Pole</th><th>Przed</th><th>Po</th></tr></thead><tbody>${keys.map(k => `<tr><td>${esc(k.replace(/_/g, ' '))}</td><td>${esc(show((x.old_value || {})[k]))}</td><td>${esc(show((x.new_value || {})[k]))}</td></tr>`).join('')}</tbody></table></div>` : ''}</details>`;
  };
  async function historia(body, reload, alive) {
    const qs = extra => new URLSearchParams(Object.entries({ ...st, ...extra }).filter(([, v]) => v));
    const [al, log, us] = await Promise.all([api(P + 'alerty' + (archive ? '?archiwum=1' : '')), api('audit?' + qs({})), api(P + 'konta')]); if (!alive()) return;
    const opt = (o, cur) => o.map(([v, t]) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
    body.innerHTML = `<section class="panel"><div class="panel-head"><h2 class="panel-title">Alerty</h2><div class="seg"><button type="button" class="seg-b${archive ? '' : ' seg-on'}" data-arch="">Otwarte</button><button type="button" class="seg-b${archive ? ' seg-on' : ''}" data-arch="1">Zamknięte</button></div></div>
        ${al.map(a => `<article class="al al-${esc(a.level)}" data-al="${esc(a.id)}">${dot(a.level)}<div class="al-b"><p class="al-h"><b>${esc(a.title)}</b></p><p class="muted small">${esc(LVL[a.level])} · ${esc(fdt(a.last_ts))}${a.count > 1 ? ` · ${esc(plural(a.count, 'raz', 'razy', 'razy'))}` : ''}${a.status === 'w_toku' ? ` · sprawdza ${esc(a.obsluzyl || '')}` : a.status === 'zamkniety' ? ` · zamknięty ${esc(fdt(a.handled_at))}${a.obsluzyl ? ', ' + esc(a.obsluzyl) : ''}` : ''}</p>${Object.keys(a.details || {}).length ? `<p class="small">${pairs(a.details)}</p>` : ''}${a.note ? `<p class="small">Notatka: ${esc(a.note)}</p>` : ''}
          ${a.status === 'zamkniety' ? '' : `<div class="ap-actions">${a.mozna ? `<button type="button" class="btn btn-danger btn-sm" data-bl="${esc(a.user_id)}" data-n="${esc(a.osoba)}">Zablokuj konto</button><button type="button" class="btn btn-secondary btn-sm" data-wy="${esc(a.user_id)}">Wyloguj wszędzie</button>` : ''}${a.status === 'nowy' ? `<button type="button" class="btn btn-secondary btn-sm" data-tk="${esc(a.id)}">Sprawdzam</button>` : ''}<button type="button" class="btn btn-secondary btn-sm" data-cl="${esc(a.id)}">Zamknij</button></div>`}</div></article>`).join('') || `<p class="empty-inline">${archive ? 'Brak zamkniętych alertów.' : 'Brak otwartych alertów.'}</p>`}</section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Dziennik zdarzeń</h2><div class="ap-actions"><button type="button" class="btn btn-ghost btn-sm" id="l-chk">Sprawdź zgodność</button><a class="btn btn-secondary btn-sm" href="/api/audit/xlsx?${esc(qs({}))}" download>Raport Excel</a></div></div>
        <form class="toolbar" id="l-f"><input name="q" id="l-q" class="select-sm" enterkeyhint="search" aria-label="Szukaj" placeholder="Szukaj: operacja, konto, adres IP, numer" value="${esc(st.q)}"><select name="modul" class="select-sm" aria-label="Moduł"><option value="">Każdy moduł</option>${opt(Object.entries(MOD), st.modul)}</select><select name="osoba" class="select-sm" aria-label="Osoba"><option value="">Każda osoba</option>${opt(us.map(u => [u.id, u.nazwa]), st.osoba)}</select>
          <select name="status" class="select-sm" aria-label="Wynik">${opt([['', 'Każdy wynik'], ['ok', 'OK'], ['odmowa', 'Odmowa'], ['blad', 'Błąd']], st.status)}</select><input name="od" type="date" class="select-sm" aria-label="Od dnia" value="${esc(st.od)}"><input name="do" type="date" class="select-sm" aria-label="Do dnia" value="${esc(st.do)}"><button type="submit" class="btn btn-secondary btn-sm">Szukaj</button></form>
        <div id="l-rows">${log.map(logRow).join('') || '<p class="empty-inline">Brak zdarzeń dla wybranych filtrów.</p>'}</div>${log.length === 100 ? '<button type="button" class="btn btn-secondary btn-sm" id="l-more">Pokaż starsze</button>' : ''}
        <p class="muted small">Wpisów nie da się zmienić ani usunąć w aplikacji. Najstarsze znikają po okresie przechowywania z zakładki Ochrona.</p></section>`;
    on(body, '[data-arch]', async b => { archive = !!b.dataset.arch; reload(); });
    on(body, '[data-tk]', async b => { await api(P + 'alerty/' + b.dataset.tk, { status: 'w_toku' }, 'PATCH'); reload(); });
    on(body, '[data-cl]', async b => ask('Zamknąć alert?', field('cl-n', 'Co ustalono', '<textarea id="cl-n" name="n" rows="2" maxlength="500"></textarea>'), 'Zamknij alert', async f => { await api(P + 'alerty/' + b.dataset.cl, { status: 'zamkniety', notatka: val(f, 'n') }, 'PATCH'); toast('Alert zamknięty.'); reload(); }, false));
    on(body, '[data-bl]', async b => ask(`Zablokować konto: ${b.dataset.n}?`, `<p>Dostęp zniknie natychmiast na wszystkich urządzeniach.</p>${field('ab-p', 'Powód', '<input id="ab-p" name="p" maxlength="300">')}`, 'Zablokuj', async f => { await api(P + 'konta/' + b.dataset.bl + '/blokada', { powod: val(f, 'p') }); toast('Konto zablokowane.'); reload(); }));
    on(body, '[data-wy]', async b => { await api(P + 'konta/' + b.dataset.wy + '/wyloguj', {}); toast('Wylogowano ze wszystkich urządzeń.'); reload(); });
    on(body, '#l-chk', async () => { const r = await api('audit/sprawdz', {}); toast(r.ok ? `Dziennik jest zgodny. Sprawdzone wpisy: ${r.wpisy}.` : 'Uwaga: część wpisów została zmieniona poza aplikacją.'); if (!r.ok) reload(); });
    body.querySelector('#l-f').addEventListener('submit', e => { e.preventDefault(); for (const k of Object.keys(st)) st[k] = val(e.target, k).trim(); reload(); });
    let last = log.length ? log[log.length - 1].id : 0;
    on(body, '#l-more', async b => { const n = await api('audit?' + qs({ przed: last })); body.querySelector('#l-rows').insertAdjacentHTML('beforeend', n.map(logRow).join('')); if (n.length) last = n[n.length - 1].id; if (n.length < 100) b.remove(); });
  }

  // ---------- 5. Ochrona ----------
  const SET = { admin_bezczynnosc_min: ['Wylogowanie administratora po bezczynności', 'min'], bezczynnosc_h: ['Wylogowanie pozostałych po bezczynności', 'godz.'], sesja_admin_h: ['Najdłuższa sesja administratora', 'godz.'], sesja_dni: ['Najdłuższa sesja pozostałych', 'dni'], zaufane_dni: ['Zaufane urządzenie', 'dni'], zaufane_admin_dni: ['Zaufane urządzenie administratora', 'dni'],
    okres_2fa_dni: ['Czas na włączenie obowiązkowego 2FA', 'dni'], eksport_limit: ['Eksport bez zgody właściciela do', 'wierszy'], pobrania_h: ['Pobierane pliki na osobę', 'na godz.'], kosz_dni: ['Przechowywanie kosza', 'dni'], dziennik_mies: ['Przechowywanie dziennika', 'mies.'], kopie_godzina: ['Godzina codziennej kopii', '0–23'], kopie_zostaw: ['Liczba przechowywanych kopii', 'szt.'], kopie_test_dni: ['Próba odtworzenia co', 'dni'] };
  const EM = [
    ['wyloguj', 'Wyloguj wszystkich', 'Kończy wszystkie sesje poza Twoją. Każdy może zalogować się ponownie.', 'Każda osoba zostanie wylogowana. Niezapisane zmiany w formularzach przepadną.'],
    ['hasla', 'Wymuś zmianę haseł', 'Wylogowuje wszystkich. Po zalogowaniu każdy ustawia nowe hasło.', 'Każda osoba poza Tobą zaloguje się starym hasłem i od razu ustawi nowe.'],
    ['logowania', 'Zablokuj nowe logowania pracowników', 'Zalogowani pracują dalej.', 'Pracownicy, którzy się wylogują, nie wejdą do aplikacji, dopóki tego nie wyłączysz. Administratorzy mogą się logować.'],
    ['odczyt', 'Tylko odczyt', 'Wszyscy widzą dane, nikt ich nie zmienia.', 'Monterzy nie zakończą prac, a biuro niczego nie zapisze, dopóki tego nie wyłączysz.'],
    ['eksport', 'Zablokuj wszystkie eksporty', 'Nikt nie pobierze zestawień do Excela, także Ty.', 'Raporty Excel przestaną działać, dopóki tego nie wyłączysz.'],
    ['zawieszenie', 'Zawieś dostęp pracowników', 'Zostają tylko administratorzy.', 'Wszyscy pracownicy i kierownicy zostaną wylogowani i nie wejdą do aplikacji, dopóki tego nie wyłączysz.'],
    ['lockdown', 'LOCKDOWN', 'Dostęp ma tylko właściciel.', 'Wszyscy poza Tobą, także administratorzy, stracą dostęp natychmiast. Nikt inny nie wyłączy tego trybu.']
  ];
  const BST = { ok: ['ok', 'Prawidłowa'], blad: ['deny', 'Nieudana'], w_toku: ['warn', 'W toku'] }, PL = { zewnetrzne: 'Poza Render', tymczasowa: 'Czeka na pobranie', pobrana: 'Pobrana' };
  async function ochrona(body, reload, alive) {
    const [d, kopie, kosz, stop] = await Promise.all([api(P + 'ochrona'), api(P + 'kopie'), api(P + 'kosz'), api('security/agents-stop')]); if (!alive()) return;
    const own = d.wlasciciel, s = d.ustawienia, k = d.kopie, wait = d.eksporty.filter(e => e.status === 'oczekuje'), dis = own ? '' : ' disabled';
    const note = !k.gotowe ? ['deny', 'Kopie nie działają: serwer nie ma klucza szyfrowania.'] : k.blad ? ['deny', 'Ostatnia próba się nie powiodła: ' + k.blad.error] : !k.zewnetrzne ? ['warn', 'Automatyczne kopie poza Render wymagają podłączenia magazynu (BACKUP_S3_…). Do tego czasu wykonuj i pobieraj kopię ręcznie.'] : null;
    body.innerHTML = `<div class="cols sec-cols"><section class="panel"><h2 class="panel-title">Eksport danych</h2>
        <div class="set-row"><div><b>Blokada eksportu</b><p class="muted small">Nikt nie pobierze zestawień do Excela.</p></div><label class="toggle"><input type="checkbox" id="o-eb"${s.eksport_blokada ? ' checked' : ''}${dis}> zablokuj</label></div>
        <div class="set-row"><div><b>Duże zestawienia</b><p class="muted small">Powyżej ${esc(s.eksport_limit)} wierszy potrzebna jest zgoda właściciela.</p></div>${chip('ok', 'Włączone')}</div>
        ${wait.map(e => `<div class="set-row"><div><b>${esc(e.osoba)}</b><p class="small">${esc(e.label)}, ${esc(e.rows)} wierszy</p></div>${own ? `<div class="ap-actions"><button type="button" class="btn btn-primary btn-sm" data-ex="${esc(e.id)}">Zezwól</button><button type="button" class="btn btn-secondary btn-sm" data-exn="${esc(e.id)}">Odmów</button></div>` : chip('warn', 'Czeka na właściciela')}</div>`).join('')}</section>
      <section class="panel"><h2 class="panel-title">Klucze i integracje</h2><ul class="sec-list">${d.klucze.map(x => `<li>${dot(x.jest ? 'ok' : 'brak')}<span class="sec-t">${esc(x.nazwa)}</span><span class="muted small">${x.jest ? 'ustawiony' : 'brak'}</span></li>`).join('')}<li>${dot('ok')}<span class="sec-t">Klucze dostępu do API</span><button type="button" class="linkish" data-in>${esc(plural(d.tokeny, 'aktywny', 'aktywne', 'aktywnych'))}</button></li></ul>
        <div class="set-row"><div><b>Agenci AI</b><p class="muted small">${stop.stopped ? `Zatrzymani${stop.reason ? ': ' + esc(stop.reason) : ''}.` : 'Działają w granicach uprawnień.'}</p></div><button type="button" class="btn ${stop.stopped ? 'btn-primary' : 'btn-secondary'} btn-sm" id="kill">${stop.stopped ? 'Wznów' : 'Zatrzymaj'}</button></div></section></div>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Kopie zapasowe</h2>${own ? `<button type="button" class="btn btn-primary btn-sm" id="k-new"${k.gotowe && !k.trwa ? '' : ' disabled'}>Wykonaj kopię</button>` : ''}</div>
        ${note ? `<p class="notice ${note[0] === 'deny' ? 'notice-error' : 'notice-warn'}">${esc(note[1])}</p>` : ''}
        <dl class="kv sec-kv"><dt>Ostatnia prawidłowa</dt><dd>${k.ostatnia ? esc(fdt(k.ostatnia.started_at)) : 'brak'}</dd><dt>Harmonogram</dt><dd>${k.zewnetrzne ? `codziennie po ${esc(s.kopie_godzina)}:00` : 'nieaktywny'}</dd><dt>Próba odtworzenia</dt><dd>${k.test ? `${k.test.restore_ok ? 'udana' : 'nieudana'}, ${esc(fdt(k.test.restore_at))}` : 'jeszcze nie'}</dd></dl>
        ${ctable(['Kiedy', 'Stan', 'Miejsce', { t: 'Rozmiar', num: 1 }, 'Odtworzenie', ''], kopie.slice(0, 10).map(b => `<tr>${td('Kiedy', `${esc(fdt(b.started_at))}<div class="muted small">${b.trigger === 'reczna' ? esc(b.osoba || 'ręcznie') : 'automatycznie'}</div>`)}${td('Stan', chip(...(BST[b.status] || ['off', b.status])) + (b.error ? `<div class="small txt-danger">${esc(b.error)}</div>` : ''))}${td('Miejsce', esc(b.status !== 'ok' ? '–' : b.removed_at ? 'Usunięta (limit)' : PL[b.place] || b.place))}${td('Rozmiar', esc(size(b.size_bytes == null ? null : Number(b.size_bytes))), 'num')}${td('Odtworzenie', b.restore_at ? chip(b.restore_ok ? 'ok' : 'deny', b.restore_ok ? 'Sprawdzone' : 'Nieudane') : '–')}
          ${td('', own && b.status === 'ok' && b.plik ? `<button type="button" class="btn btn-ghost btn-sm" data-kt="${esc(b.id)}">Sprawdź odtworzenie</button><a class="btn btn-secondary btn-sm" href="/api/bezpieczenstwo/kopie/${esc(b.id)}/plik" download>Pobierz</a>` : '', 'td-actions')}</tr>`), 'Nie wykonano jeszcze żadnej kopii.')}
        <p class="muted small">Kopia obejmuje bazę razem z dokumentami i jest zaszyfrowana. Do odtworzenia potrzebny jest klucz szyfrowania serwera. Kopie wykonywane przez Render sprawdzisz tylko w panelu Render.</p></section>
      <details class="panel sec-more"><summary>Kosz (${esc(d.kosz)})</summary><p class="muted small">Usunięte wpisy można przywrócić przez ${esc(kosz.dni)} dni.</p>${ctable(['Wpis', 'Rodzaj', 'Usunięto', ''], kosz.wpisy.map(x => `<tr>${td('Wpis', esc(x.label || '–'))}${td('Rodzaj', esc(x.rodzaj))}${td('Usunięto', `${esc(fdt(x.deleted_at))}<div class="muted small">${esc(x.osoba || '')}</div>`)}${td('', `<button type="button" class="btn btn-secondary btn-sm" data-ko="${esc(x.id)}">Przywróć</button>`, 'td-actions')}</tr>`), 'Kosz jest pusty.')}</details>
      <details class="panel sec-more"><summary>Ustawienia zaawansowane</summary><form id="o-set"><div class="set-grid">${Object.entries(SET).map(([key, [l, u]]) => field('s-' + key, `${l} (${u})`, `<input id="s-${key}" name="${key}" type="number" min="${d.zakresy[key][0]}" max="${d.zakresy[key][1]}" value="${esc(s[key])}"${dis}>`)).join('')}</div>
        <label class="toggle"><input type="checkbox" name="alert_email"${s.alert_email ? ' checked' : ''}${dis}> Wysyłaj alerty także e-mailem</label>${own ? '<div class="ap-actions"><button type="submit" class="btn btn-primary btn-sm">Zapisz ustawienia</button>' + (d.glowny ? '<button type="button" class="btn btn-ghost btn-sm" id="o-own">Przekaż rolę właściciela</button>' : '') + '</div>' : '<p class="muted small">Ustawienia zmienia tylko właściciel.</p>'}</form></details>
      ${own ? `<section class="panel sec-em"><h2 class="panel-title">Tryb awaryjny</h2><p class="muted small">Tylko dla właściciela. Każda operacja wymaga potwierdzenia tożsamości i zostaje w dzienniku.</p>${EM.map(([op, n, h]) => { const act2 = !!d.awaryjny[op]; return `<div class="set-row"><div><b>${esc(n)}</b> ${act2 ? chip('deny', 'Działa') : ''}<p class="muted small">${esc(h)}</p></div><button type="button" class="btn ${act2 ? 'btn-primary' : op === 'lockdown' ? 'btn-danger' : 'btn-secondary'} btn-sm" data-em="${op}">${act2 ? 'Wyłącz' : ['wyloguj', 'hasla'].includes(op) ? 'Wykonaj' : 'Włącz'}</button></div>`; }).join('')}</section>` : ''}`;
    const save = async (b, msg) => { await api(P + 'ustawienia', b, 'PUT'); toast(msg); reload(); };
    const eb = body.querySelector('#o-eb'); eb.addEventListener('change', () => save({ eksport_blokada: eb.checked }, eb.checked ? 'Eksport zablokowany.' : 'Eksport odblokowany.').catch(e => { eb.checked = !eb.checked; toast(e.message); }));
    on(body, '[data-ex], [data-exn]', async b => { const ok = !!b.dataset.ex; await api(P + 'eksporty/' + (b.dataset.ex || b.dataset.exn) + '/decyzja', { zgoda: ok }); toast(ok ? 'Zgoda ważna 24 godziny.' : 'Odmówiono.'); reload(); });
    on(body, '[data-in]', async () => go('/automatyzacje'));
    on(body, '#kill', async () => ask(stop.stopped ? 'Wznowić pracę agentów AI?' : 'Zatrzymać agentów AI?', `<p>${stop.stopped ? 'Agenci wrócą do pracy w granicach swoich uprawnień.' : 'Serwer zablokuje wszystkie operacje agentów, także Asystenta AI.'}</p>${field('k-r', 'Powód', `<input id="k-r" name="r" maxlength="500">`)}`, stop.stopped ? 'Wznów' : 'Zatrzymaj', async f => { if (!stop.stopped && !val(f, 'r').trim()) throw new Error('Podaj powód.'); await api('security/agents-stop', { stopped: !stop.stopped, reason: val(f, 'r') }); toast(stop.stopped ? 'Agenci wznowieni.' : 'Agenci zatrzymani.'); reload(); }, !stop.stopped));
    on(body, '#k-new', async b => { b.textContent = 'Wykonywanie…'; try { const x = await api(P + 'kopie', {}); toast(x.place === 'zewnetrzne' ? 'Kopia wykonana i sprawdzona.' : 'Kopia gotowa. Pobierz ją w ciągu godziny.'); } finally { b.textContent = 'Wykonaj kopię'; reload(); } });
    on(body, '[data-kt]', async b => { b.textContent = 'Sprawdzanie…'; try { await api(P + 'kopie/' + b.dataset.kt + '/test', {}); toast('Próba odtworzenia udana.'); } finally { b.textContent = 'Sprawdź odtworzenie'; reload(); } });
    on(body, '[data-ko]', async b => { const r = await api(P + 'kosz/' + b.dataset.ko + '/przywroc', {}); toast('Przywrócono: ' + r.nazwa); reload(); });
    body.querySelector('#o-set').addEventListener('submit', e => {
      e.preventDefault(); const f = e.target, b = {}; for (const key of Object.keys(SET)) if (Number(f.elements[key].value) !== s[key]) b[key] = Number(f.elements[key].value);
      if (f.elements.alert_email.checked !== s.alert_email) b.alert_email = f.elements.alert_email.checked;
      if (!Object.keys(b).length) return toast('Nic nie zmieniono.'); save(b, 'Ustawienia zapisane.').catch(x => toast(x.message));
    });
    on(body, '#o-own', async () => {
      const l = (await api(P + 'konta')).filter(x => x.rola === 'administrator' && !x.wlasciciel && x.aktywne && !x.zablokowane); if (!l.length) return toast('Nie ma drugiego aktywnego administratora.');
      ask('Przekazać rolę właściciela?', `<p>Nowy właściciel przejmie pełną kontrolę nad aplikacją, a Ty zostaniesz administratorem. Cofnąć to może tylko nowy właściciel.</p>${field('ow-k', 'Nowy właściciel', `<select id="ow-k" name="k">${l.map(x => `<option value="${esc(x.id)}">${esc(x.nazwa)}${x.dwa ? '' : ' (bez 2FA)'}</option>`).join('')}</select>`)}${field('ow-p', 'Wpisz PRZEKAZUJĘ', '<input id="ow-p" name="p" autocomplete="off">')}`, 'Przekaż rolę', async f => { await api(P + 'wlasciciel', { konto: val(f, 'k'), potwierdzenie: val(f, 'p') }); await window.MXT.reload(); toast('Rola właściciela przekazana.'); reload(); });
    });
    on(body, '[data-em]', async b => {
      const [op, n, , cons] = EM.find(x => x[0] === b.dataset.em), off = !!d.awaryjny[op], word = op === 'lockdown' ? 'LOCKDOWN' : 'POTWIERDZAM';
      ask(off ? `Wyłączyć: ${n}?` : n, off ? '<p>Aplikacja wróci do normalnej pracy w tym zakresie.</p>' : `<p class="notice notice-error">${esc(cons)}</p>${field('em-w', `Wpisz ${word}`, '<input id="em-w" name="w" autocomplete="off" autocapitalize="characters">')}`, off ? 'Wyłącz' : ['wyloguj', 'hasla'].includes(op) ? 'Wykonaj' : 'Włącz', async f => {
        if (!off && val(f, 'w').trim().toUpperCase() !== word) throw new Error(`Wpisz słowo ${word}.`);
        await api(P + 'awaryjny', { operacja: op, wlacz: !off, potwierdzenie: off ? '' : val(f, 'w') }); await window.MXT.reload(); toast(off ? 'Wyłączono.' : 'Wykonano.'); reload(); }, !off);
    });
  }

  window.MXT_MODULES.register('/bezpieczenstwo', { title: 'Strefa bezpieczeństwa', perm: 'security.audit', admin: true, render: page });
})();
