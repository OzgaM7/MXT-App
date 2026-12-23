'use strict';
// Zespół – jedna lista osób w firmie (dawne: Pracownicy działu, Kartoteka oraz Konta i role), nieobecności i czas pracy.
// Osoba = pracownik (installers) i – jeśli loguje się do aplikacji – konto (users). Jedna karta osoby: dane i funkcje (biuro),
// kadry (employees.manage), konto i rola (users.manage). „Mój czas pracy” (time.own): własne wpisy godzin.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b), has = p => U().has(p);
  const fd = v => U().fd(v), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a);
  const pln = n => n == null ? '–' : U().money(n, 'PLN');
  const h = n => String(Math.round(Number(n || 0) * 100) / 100).replace('.', ',');
  const EMP = { '': '–', umowa_o_prace: 'Umowa o pracę', zlecenie: 'Umowa zlecenie', b2b: 'B2B', inne: 'Inne' };
  const ABS = { urlop: 'Urlop', l4: 'Zwolnienie lekarskie', szkolenie: 'Szkolenie', delegacja: 'Delegacja', inne: 'Inne' };
  const REL = { installation: 'Montaż', service_order: 'Serwis', reading: 'Odczyt', project: 'Projekt', inne: 'Inne' };
  const TABS = [['kartoteka', 'Pracownicy'], ['nieobecnosci', 'Nieobecności'], ['czas', 'Czas pracy'], ['zarobki', 'Zarobki']];
  const { td, ctable } = window.MXT_UI;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');   // data lokalna, nie UTC
  let tab = 'kartoteka';
  const st = { od: iso(new Date(Date.now() - 30 * 864e5)), osoba: '', wyl: false };

  async function page(root, path, alive) {
    const sp = U().urlParams(), tabs = U().allowTabs(TABS, { nieobecnosci: 'employees.manage', czas: 'employees.manage', zarobki: 'employees.manage' });
    tab = U().pickTab(tabs, sp.get('tab'), tab);
    const body = U().deptFrame(root, 'Pracownicy', tabs, tab, t => { tab = t; reload(); });
    const reload = () => U().render(path, root);
    const panel = document.createElement('div'); panel.className = 'mod-body';
    await ({ kartoteka, nieobecnosci, czas, zarobki: window.MXT_ZAROBKI.team }[tab])(panel, reload, alive);
    if (!alive()) return;
    body.replaceChildren(panel); U().wsHoist(root);
    if (location.search) history.replaceState({}, '', location.pathname);
    if (sp.get('p') && tab === 'kartoteka') { const b = panel.querySelector(`[data-e="${CSS.escape(sp.get('p'))}"]`); if (b) b.click(); }
  }

  // ---------- osoby ----------
  const WDEPT = { 'podzielniki-i-montaze': 'Ciepłomierze i podzielniki', 'sprzedaz-czesci-i-eksport': 'Części samochodowe', ubezpieczenia: 'Ubezpieczenia', biuro: 'Biuro' };
  const FN = [['is_monter', 'Monter', 'przydział do montaży, „Moje montaże”'], ['is_serwisant', 'Serwisant', 'przydział do serwisów, „Moje serwisy”']];
  const hr = () => has('employees.manage'), adm = () => has('users.manage');
  async function kartoteka(body, reload, alive) {
    const [ws, d, acc, M, live] = await Promise.all([api('d1/pracownicy-dzialu'), hr() ? api('pracownicy?od=' + st.od) : null, adm() ? api('konta') : [], U().meta(), api('czat/online').catch(() => ({ ids: [] }))]);
    const online = new Set(live.ids.map(String)), nOn = online.size;
    if (!alive()) return;
    // Pracownik + jego konto; konto bez wpisu pracownika też jest na liście.
    const xOf = new Map((d ? d.rows : []).map(x => [x.id, x])), aOf = new Map(acc.map(a => [a.id, a])), used = new Set();
    const list = ws.map(w => { used.add(w.user_id); return { id: w.user_id || w.id, w, x: xOf.get(w.user_id), a: aOf.get(w.user_id), name: w.name }; });
    for (const x of xOf.values()) if (!used.has(x.id)) list.push({ id: x.id, w: null, x, a: aOf.get(x.id), name: x.full_name || x.login });
    for (const o of list) o.on = (!o.w || o.w.is_active) && (!o.x || o.x.is_active);
    list.sort((a, b) => b.on - a.on || a.name.localeCompare(b.name, 'pl'));
    const act = list.filter(o => o.on), off = list.length - act.length, rows = st.wyl ? list : act, roles = M.roles;
    const away = act.filter(o => o.x && o.x.nieobecnosc).length;
    const status = o => !o.on ? chip('off', o.x && !o.x.is_active ? 'konto wyłączone' : 'nieaktywny') : o.x && o.x.nieobecnosc ? chip('warn', `${ABS[o.x.nieobecnosc.kind]} do ${fd(o.x.nieobecnosc.date_to)}`)
      : o.a && o.a.must_change_password ? chip('warn', 'hasło tymczasowe') : d ? chip('ok', 'dostępny') : '';
    body.innerHTML = `<p data-ws-sub>${act.length} ${act.length === 1 ? 'osoba' : act.length % 10 > 1 && act.length % 10 < 5 && (act.length % 100 < 10 || act.length % 100 > 20) ? 'osoby' : 'osób'}${nOn ? ` · online: ${nOn}` : ''}${away ? ` · dziś nieobecnych: ${away}` : ''}</p>
      <div data-ws-actions hidden><button type="button" class="btn btn-primary" id="w-new">Dodaj osobę</button></div>
      ${off ? `<label class="toggle"><input type="checkbox" id="e-off"${st.wyl ? ' checked' : ''}> Pokaż nieaktywnych (${off})</label>` : ''}
      <section class="panel">${ctable(['Osoba', 'Funkcje', 'Kontakt', { t: 'Montaże', num: 1 }, ...(d ? [{ t: 'Serwisy', num: 1 }, { t: 'Godziny (30 dni)', num: 1 }] : []), { t: 'Sprzęt', num: 1 }, ...(d ? ['Dziś'] : [])], rows.map(o => { const w = o.w || {}, x = o.x || {}, login = x.login || w.user_login;
        const tel = w.phone || x.phone, mail = w.email || x.email, role = [x.role || w.user_role, ...(x.extra_roles || [])].filter(Boolean).map(r => roles[r] || r).join(' + ');
        return `<tr class="${o.on ? '' : 'row-off'}">
        ${td('Osoba', `<button type="button" class="linkish" data-e="${esc(o.id)}"><b>${esc(o.name)}</b></button>${online.has(String(o.id)) ? '<span class="on-dot" role="img" aria-label="online w aplikacji" title="online w aplikacji"></span>' : ''}<div class="muted small">${esc([w.position || x.position, login ? `${login} (${role})` : 'bez konta'].filter(Boolean).join(' · '))}</div>`, 'td-wide')}
        ${td('Funkcje', FN.filter(([k]) => w[k]).map(([, l]) => chip('soon', l)).join(' ') || '<span class="muted">–</span>')}
        ${td('Kontakt', [tel && `<a href="tel:${esc(tel.replace(/[^\d+]/g, ''))}">${esc(tel)}</a>`, mail && `<a href="mailto:${esc(mail)}">${esc(mail)}</a>`].filter(Boolean).join('<br>') || '<span class="muted">–</span>', 'small')}
        ${td('Montaże', esc(w.upcoming || '–'), 'num')}${d ? td('Serwisy', esc(x.serwisy_otwarte || '–'), 'num') + td('Godziny', Number(x.godziny) ? esc(h(x.godziny)) : '–', 'num') : ''}
        ${td('Sprzęt', w.equipment ? `<button type="button" class="linkish" data-weq="${esc(w.id)}">${esc(w.equipment)} szt.</button>` : '–', 'num')}${d ? td('Dziś', status(o)) : ''}</tr>`; }), 'Brak osób. Dodaj pierwszą – potem przydzielisz ją do montażu lub serwisu.')}</section>`;
    body.querySelector('#w-new').addEventListener('click', () => personForm(null, M, reload));
    const ob = body.querySelector('#e-off'); if (ob) ob.addEventListener('change', () => { st.wyl = ob.checked; reload(); });
    body.querySelectorAll('[data-weq]').forEach(b => b.addEventListener('click', () => U().go('/dzial/podzielniki-i-montaze?tab=sprzet&pracownik=' + b.dataset.weq)));
    body.querySelectorAll('[data-e]').forEach(b => b.addEventListener('click', () => personForm(list.find(o => o.id === b.dataset.e), M, reload)));
  }

  // Karta osoby. Jeden zapis obejmuje wszystko, co konto może zmienić; hasło, wyłączenie i usunięcie są osobnymi przyciskami.
  function personForm(o, M, reload) {
    const w = o && o.w, x = o && o.x, a = o && o.a, v = w || { name: x ? x.full_name || x.login : '', phone: x && x.phone, email: x && x.email, position: x && x.position };
    const self = !!x && x.id === U().me().id, linked = !!(x || (w && w.user_id)), can = adm(), canNew = can && !linked;
    const keys = M.roleKeys || Object.keys(M.roles), cur = a ? a.role : 'pracownik', ro = keys.includes(cur) ? keys : [cur, ...keys], help = M.roleHelp || {};
    const roleField = `${field('a-role', 'Rola w aplikacji', `<select id="a-role" name="role"${self ? ' disabled' : ''}>${ro.map(k => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(M.roles[k] || k)}${keys.includes(k) ? '' : ' (dawna rola)'}</option>`).join('')}</select>`)}<p class="muted small" id="a-role-help">${esc(help[cur] || '')}</p>`;
    const fn = k => `<label class="toggle"><input type="checkbox" name="${k[0]}"${v[k[0]] ? ' checked' : ''}> <span><b>${k[1]}</b> <small class="muted">– ${k[2]}</small></span></label>`;
    const box = modal(o ? o.name : 'Dodaj osobę', `
      ${field('w-n', 'Imię i nazwisko', `<input id="w-n" name="name" required maxlength="120" value="${esc(v.name || '')}">`)}
      <div class="field-row">${field('w-p', 'Telefon', `<input id="w-p" name="phone" type="tel" maxlength="40" value="${esc(v.phone || '')}">`)}${field('w-e', 'E-mail', `<input id="w-e" name="email" type="email" maxlength="200" value="${esc(v.email || '')}">`)}</div>
      <div class="field-row">${field('w-s', 'Stanowisko', `<input id="w-s" name="position" maxlength="100" value="${esc(v.position || (x && x.position) || '')}" placeholder="np. Monter instalacji">`)}
        ${!o || w ? field('w-d', 'Dział', `<select id="w-d" name="department_id">${Object.entries(WDEPT).filter(([k]) => window.MXT.depOk(k, v.department_id)).map(([k, t]) => `<option value="${k}"${(v.department_id || 'podzielniki-i-montaze') === k ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`) : ''}</div>
      ${!o || w ? `<fieldset class="checks"><legend class="flabel">Do czego można przydzielać</legend>${FN.map(fn).join('')}</fieldset>` : ''}
      ${w ? `<label class="toggle"><input type="checkbox" name="active"${w.is_active ? ' checked' : ''}> <span>Pracuje w firmie <small class="muted">– odznacz po odejściu, historia zostaje</small></span></label>` : ''}
      ${x && hr() ? `<h3 class="panel-sub">Kadry</h3>
        <div class="field-row">${field('e-r', 'Koszt godziny pracy (PLN)', `<input id="e-r" name="hourly_rate" type="number" min="0" step="0.01" value="${esc(x.hourly_rate ?? '')}">`)}
          ${field('e-e', 'Forma zatrudnienia', `<select id="e-e" name="employment">${Object.entries(EMP).map(([k, t]) => `<option value="${k}"${(x.employment || '') === k ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}
          ${field('e-h', 'Zatrudnienie od', `<input id="e-h" name="hired_at" type="date" value="${esc(x.hired_at ? String(x.hired_at).slice(0, 10) : '')}">`)}</div>
        ${field('e-n', 'Notatki kadrowe', `<textarea id="e-n" name="hr_notes" rows="2" maxlength="2000">${esc(x.hr_notes || '')}</textarea>`)}` : ''}
      ${hr() ? '<div id="e-st"></div>' : ''}
      ${a ? `<h3 class="panel-sub">Konto: ${esc(a.login)}</h3>${roleField}
        <p class="muted small">Ostatnie logowanie: ${esc(a.last_login ? U().fdt(a.last_login) : 'jeszcze nie')} · powiadomienia na telefon: ${a.push_devices ? 'włączone' : 'wyłączone'}</p>
        ${self ? '' : `<div class="ap-actions">${a.is_active ? '<button type="button" class="btn btn-secondary btn-sm" id="e-pw">Resetuj hasło</button>' : ''}<button type="button" class="btn btn-secondary btn-sm" id="e-tog">${a.is_active ? 'Wyłącz konto' : 'Włącz konto'}</button><button type="button" class="btn btn-ghost btn-sm txt-danger" id="e-del">Usuń konto</button></div>`}` : ''}
      ${canNew ? `<label class="toggle"><input type="checkbox" name="acc" id="w-acc"> <span><b>Załóż konto w aplikacji</b> <small class="muted">– logowanie i powiadomienia</small></span></label>
        <div id="w-accf" hidden>${field('a-login', 'Login', '<input id="a-login" name="login" maxlength="64" autocapitalize="none" autocomplete="off" placeholder="np. j.kowalski">')}${roleField}</div>` : ''}
      ${w && !linked ? `<div class="ap-actions">${U().delBtn('d1/instalatorzy/' + w.id, 'Pracownik ' + w.name, 'Odznacz „Pracuje w firmie” – przydziały zostaną w historii.', 'Usuń osobę')}</div>` : ''}`,
    { submit: o ? 'Zapisz' : 'Dodaj osobę', wide: !!(a || x), onSubmit: async f => {
      const g = n => val(f, n), base = { name: g('name'), phone: g('phone'), email: g('email'), position: g('position') };
      if (o && rates) await rates.save(w ? w.id : o.id);
      if (x && hr()) { await api('pracownicy/' + x.id, { updated_at: x.updated_at, position: base.position, hourly_rate: g('hourly_rate'), employment: g('employment'), hired_at: g('hired_at') || null, hr_notes: g('hr_notes') }, 'PATCH'); x.updated_at = undefined; }
      if (!o || w) {
        const b = { ...base, department_id: g('department_id'), is_monter: f.elements.is_monter.checked, is_serwisant: f.elements.is_serwisant.checked };
        if (w || made) { const r = await api('d1/instalatorzy/' + (w || made).id, w ? { ...b, is_active: f.elements.active.checked, updated_at: w.updated_at } : b, 'PATCH'); if (w && r && r.updated_at) w.updated_at = r.updated_at; }
        else made = await api('d1/instalatorzy', b);
        if (!o && rates) await rates.save(made.id);
      }
      if (a) {
        const b = { full_name: base.name, phone: base.phone, email: base.email };
        if (!self && g('role') !== a.role) { b.role = g('role'); b.extra_roles = []; }
        await api('konta/' + a.id, b, 'PATCH');
      }
      if (canNew && f.elements.acc.checked) {
        const r = await api('konta', { login: g('login').trim().toLowerCase(), full_name: base.name, phone: base.phone, email: base.email, role: g('role'), extra_roles: [], installer_id: (w || made).id });
        setTimeout(() => window.MXT_KONTA.showTemp(r), 50);
      }
      toast(o ? 'Zapisano.' : 'Osoba dodana.'); reload();
    } });
    const rates = hr() ? window.MXT_ZAROBKI.ratesForm(box.querySelector('#e-st'), o ? (w ? w.id : o.id) : null) : null;
    let made = null;   // nieudane założenie konta (np. zajęty login) nie dodaje osoby drugi raz
    const on = (sel, ev, cb) => { const el = box.querySelector(sel); if (el) el.addEventListener(ev, cb); }, act = fn2 => () => fn2().catch(e => toast(e.message));
    on('#a-role', 'change', e => { box.querySelector('#a-role-help').textContent = help[e.target.value] || ''; });
    on('#w-acc', 'change', e => {
      const l = box.querySelector('#a-login'); box.querySelector('#w-accf').hidden = !e.target.checked; l.required = e.target.checked;
      // Podpowiedź loginu z imienia i nazwiska: Jan Kowalski → j.kowalski
      const n = box.querySelector('#w-n').value.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[^a-z -]/g, '').trim().split(/\s+/);
      if (e.target.checked && !l.value && n.length > 1) l.value = n[0][0] + '.' + n[n.length - 1];
    });
    if (!a) return;
    on('#e-pw', 'click', () => modal('Zresetować hasło konta ' + a.login + '?', '<p>Konto zostanie wylogowane ze wszystkich urządzeń. Dostaniesz hasło tymczasowe do przekazania – przy logowaniu ta osoba ustawi własne.</p>',
      { submit: 'Resetuj hasło', danger: true, onSubmit: async () => { const r = await api('konta/' + a.id + '/reset-hasla', {}); setTimeout(() => window.MXT_KONTA.showTemp(r), 50); reload(); } }));
    on('#e-tog', 'click', act(async () => {
      if (!a.is_active) { await api('konta/' + a.id, { is_active: true }, 'PATCH'); document.getElementById('modal').hidden = true; toast('Konto włączone.'); return reload(); }
      modal('Wyłączyć konto ' + a.login + '?', '<p>Osoba zostanie wylogowana ze wszystkich urządzeń i nie zaloguje się ponownie. Jej wpisy (montaże, serwisy, czas pracy, dokumenty) zostają. Konto można później włączyć.</p>',
        { submit: 'Wyłącz konto', danger: true, onSubmit: async () => { await api('konta/' + a.id, { is_active: false }, 'PATCH'); toast('Konto wyłączone i wylogowane.'); reload(); } });
    }));
    on('#e-del', 'click', act(async () => {
      const hist = await api('konta/' + a.id + '/historia');
      if (hist.length) return toast('Konto ma historię (' + hist.map(([l, n]) => l + ': ' + n).join(', ') + ') – nie można go usunąć. Użyj „Wyłącz konto”: wpisy zostaną.');
      modal('Usunąć konto ' + a.login + '?', `<p>Konto <b>${esc(o.name)}</b> nie ma żadnych wpisów w systemie. Usunięcie jest nieodwracalne.</p>`,
        { submit: 'Usuń konto', danger: true, onSubmit: async () => { await api('konta/' + a.id, null, 'DELETE'); toast('Konto usunięte.'); reload(); } });
    }));
  }

  async function nieobecnosci(body, reload, alive) {
    const [list, M] = await Promise.all([api('nieobecnosci'), U().meta()]);
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>Bieżące i zaplanowane nieobecności (${list.length})</p>
      <div data-ws-actions hidden><button type="button" class="btn btn-primary" id="ab-new">Dodaj nieobecność</button></div>
      <section class="panel">${ctable(['Pracownik', 'Rodzaj', 'Od', 'Do', 'Uwagi', ''], list.map(a => `<tr>${td('Pracownik', esc(a.name))}${td('Rodzaj', esc(ABS[a.kind]))}${td('Od', esc(fd(a.date_from)))}${td('Do', esc(fd(a.date_to)))}${td('Uwagi', esc(a.note || '–'))}
        ${td('', `<button type="button" class="btn btn-ghost btn-sm" data-del="${esc(a.id)}">Usuń</button>`, 'td-actions')}</tr>`), 'Brak zaplanowanych nieobecności.')}</section>
      <p class="muted small">Nieobecny pracownik jest oznaczony na pulpicie działu i w kartotece – przydzielając zlecenia, sprawdź dostępność.</p>`;
    body.querySelector('#ab-new').addEventListener('click', () => modal('Nieobecność', `${field('a-u', 'Pracownik', `<select id="a-u" name="u" required><option value="">– wybierz –</option>${M.users.filter(u => u.is_active !== false).map(u => `<option value="${esc(u.id)}">${esc(u.full_name || u.login)}</option>`).join('')}</select>`)}
      <div class="field-row">${field('a-k', 'Rodzaj', `<select id="a-k" name="k">${Object.entries(ABS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>`)}${field('a-f', 'Od', '<input id="a-f" name="f" type="date" required>')}${field('a-t', 'Do', '<input id="a-t" name="t" type="date" required>')}</div>
      ${field('a-n', 'Uwagi', '<input id="a-n" name="n" maxlength="500">')}`,
    { submit: 'Zapisz', onSubmit: async f => { await api('nieobecnosci', { user_id: val(f, 'u'), kind: val(f, 'k'), date_from: val(f, 'f'), date_to: val(f, 't'), note: val(f, 'n') }); toast('Nieobecność zapisana.'); reload(); } }));
    body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { try { await api('nieobecnosci/' + b.dataset.del, null, 'DELETE'); toast('Usunięto.'); reload(); } catch (e) { toast(e.message); } }));
  }

  async function czas(body, reload, alive, own) {
    const q = new URLSearchParams({ od: st.od, ...(st.osoba && !own ? { osoba: st.osoba } : {}) });
    const [d, M] = await Promise.all([api('czas?' + q), own ? null : U().meta()]);
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>${esc(h(d.total_hours))} h od ${esc(fd(st.od))}${d.total_cost != null ? ' · koszt robocizny ' + esc(pln(d.total_cost)) : ''}</p>
      <div data-ws-actions hidden><button type="button" class="btn btn-primary" id="t-new">Dodaj czas pracy</button></div>
      <form class="toolbar" id="tf"><label class="visually-hidden" for="t-od">Od</label><input id="t-od" name="od" type="date" class="select-sm" value="${esc(st.od)}">
        ${own ? '' : `<label class="visually-hidden" for="t-os">Pracownik</label><select id="t-os" name="osoba" class="select-sm"><option value="">Wszyscy</option>${M.users.map(u => `<option value="${esc(u.id)}"${st.osoba === u.id ? ' selected' : ''}>${esc(u.full_name || u.login)}</option>`).join('')}</select>`}
        <button type="submit" class="btn btn-secondary btn-sm">Pokaż</button></form>
      <section class="panel">${ctable([...(own ? [] : ['Pracownik']), 'Data', { t: 'Godziny', num: 1 }, 'Czego dotyczy', 'Projekt', 'Opis', ...(d.team ? [{ t: 'Koszt', num: 1 }] : []), ''], d.rows.map(t => `<tr>
        ${own ? '' : td('Pracownik', esc(t.name))}${td('Data', esc(fd(t.work_date)))}${td('Godziny', esc(h(t.hours)), 'num')}${td('Czego dotyczy', esc(REL[t.related_type]) + (t.related_number ? ' ' + esc(t.related_number) : ''))}
        ${td('Projekt', esc(t.project_number || '–'))}${td('Opis', esc(t.note || '–'))}${d.team ? td('Koszt', esc(pln(t.cost)), 'num') : ''}
        ${td('', `<button type="button" class="btn btn-ghost btn-sm" data-del="${esc(t.id)}">Usuń</button>`, 'td-actions')}</tr>`), 'Brak wpisów w tym okresie.')}</section>`;
    body.querySelector('#tf').addEventListener('submit', e => { e.preventDefault(); st.od = val(e.target, 'od') || st.od; if (!own) st.osoba = val(e.target, 'osoba'); reload(); });
    body.querySelector('#t-new').addEventListener('click', () => window.MXT_ERP.timeForm({}, reload));
    body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { try { await api('czas/' + b.dataset.del, null, 'DELETE'); toast('Wpis usunięty.'); reload(); } catch (e) { toast(e.message); } }));
  }
  // Mój czas pracy – zwykły ekran modułu (bez menu działu), dostępny dla wszystkich ról z ewidencją czasu.
  async function myTime(root, path, alive) {
    const body = U().frame(root, path, 'Mój czas pracy', 'Godziny przepracowane na zleceniach i projektach. Wpis można usunąć do 7 dni od dodania.',
      '<div class="mt-act"></div>');
    const reload = () => U().render(path, root);
    const panel = document.createElement('div'); panel.className = 'mod-body';
    await czas(panel, reload, alive, true);
    if (!alive()) return;
    const actions = panel.querySelector('[data-ws-actions]'), sub = panel.querySelector('[data-ws-sub]');
    root.querySelector('.mt-act').replaceChildren(...actions.childNodes); actions.remove();
    sub.hidden = false; sub.className = 'muted';
    body.replaceChildren(panel);
  }

  window.MXT_MODULES.register('/pracownicy', { title: 'Zespół', perm: 'departments.view', render: page });
  // „Mój czas pracy” – usunięty z menu (01.12.2026); adres zostaje dla starych linków.
  window.MXT_MODULES.register('/moj-czas', { title: 'Mój czas pracy', perm: 'time.own', render: myTime });
})();
