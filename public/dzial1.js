'use strict';
// Dział 1 – Podzielniki i Montaże (pełny zakres).
(() => {
  const U = () => window.MXT_UI, B = () => window.MXT_BIZ;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b);
  const fd = v => U().fd(v), fdt = v => U().fdt(v), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a);
  const pln = n => B().pln(n), table = (...a) => B().table(...a), opts = (...a) => B().opts(...a);
  const DEP = 'podzielniki-i-montaze', PATH = '/dzial/' + DEP;
  // Menu działu w trzech grupach: planowanie (harmonogram – ekran startowy, serwisy, odczyty), rozliczenia i ewidencja.
  // Czwarty element: krótka nazwa w menu dolnym na telefonie (4 pierwsze pozycje + „Więcej”).
  const TABS = [['zlecenia', 'Wszystkie zlecenia', 'Planowanie', 'Zlecenia'], ['harmonogram', 'Harmonogram montaży', 'Planowanie', 'Harmonogram'], ['serwisy', 'Serwisy', 'Planowanie'],
    ['odczyty', 'Odczyty', 'Planowanie'], ['pulpit', 'Pulpit działu', 'Planowanie', 'Pulpit'],
    ['rozliczenie', 'Rozliczenie projektów', 'Rozliczenia', 'Projekty'], ['faktury', 'Faktury', 'Rozliczenia', 'Faktury'], ['kontrakty', 'Kontrakty', 'Rozliczenia'], ['oferty', 'Oferty', 'Rozliczenia'],
    ['klienci', 'Klienci', 'Ewidencja', 'Klienci'], ['ekipy', 'Pracownicy', 'Ewidencja', 'Pracownicy'], ['magazyn', 'Magazyn', 'Ewidencja', 'Magazyn'], ['sprzet', 'Sprzęt', 'Ewidencja']];
  const DEV = { podzielnik: 'Podzielnik kosztów', wodomierz: 'Wodomierz', cieplomierz: 'Ciepłomierz', modul_radiowy: 'Moduł radiowy', inny: 'Inne' };
  const DEV_ST = { magazyn: 'Magazyn', zamontowane: 'Zamontowane', zdemontowane: 'Zdemontowane', wadliwe: 'Wadliwe' };
  const INST_ST = { zaplanowany: 'Zaplanowany', w_toku: 'W toku', wykonany: 'Wykonany', odebrany: 'Odebrany (protokół)', anulowany: 'Anulowany' };
  const KT_ST = { oferta: 'Oferta', w_realizacji: 'W realizacji', zakonczony: 'Zakończony', rozliczony: 'Rozliczony', anulowany: 'Anulowany' };
  let tab = 'harmonogram', S = null;
  const st = { eqQ: '', eqW: '' };   // filtry listy sprzętu
  // Przycisk eksportu do Excela (te same filtry co na ekranie); tylko dla ról z uprawnieniem export.xlsx.
  const xl = (list, params = {}) => U().has('export.xlsx')
    ? `<a class="btn btn-secondary btn-sm btn-xl" href="/api/eksport/d1/${list}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v))}" download>Eksport do Excela</a>` : '';

  async function page(root, path, alive) {
    // Link z powiadomienia lub wyszukiwania może wskazać zakładkę i rekord:
    // ?tab=serwisy&z=<zlecenie>, ?b=<budynek> (karta budynku – zakładki budynków nie ma w menu), ?tab=harmonogram&m=<montaż>.
    const sp = U().urlParams();
    // Dawne zakładki „Projekty i rozliczenia” i „Rentowność” → Kontrakty (rentowność jest na dole zakładki Kontrakty).
    const want = { rozliczenia: 'kontrakty', rentownosc: 'kontrakty' }[sp.get('tab')] || sp.get('tab');
    // Faktury (finanse działu) – tylko role z dostępem do finansów.
    // Serwisy i Odczyty – tylko role z dostępem do tych modułów (np. Księgowość ich nie widzi).
    const NEED = { faktury: 'finance.view', rozliczenie: 'finance.view', serwisy: 'service.manage', odczyty: 'readings.manage', magazyn: 'stock.view' };
    const tabs = TABS.filter(t => !NEED[t[0]] || U().has(NEED[t[0]]));
    if (want && tabs.some(([k]) => k === want)) tab = want;
    if (!tabs.some(([k]) => k === tab)) tab = tabs[0][0];
    const body = U().deptFrame(root, 'Ciepłomierze i podzielniki', tabs, tab, t => { tab = t; reload(); });
    const reload = () => U().render(path, root);
    // Liczby działu: KPI harmonogramu i liczniki w menu (serwisy do przydzielenia, odczyty po terminie).
    // Liczniki serwisów i odczytów tylko dla ról z dostępem (np. Księgowość go nie ma – bez zbędnych odmów 403 w dzienniku audytu).
    S = Promise.all([api('d1/podsumowanie'), U().has('service.manage') ? api('serwisy/podsumowanie').catch(() => null) : null,
      U().has('readings.manage') ? api('odczyty/podsumowanie').catch(() => null) : null]);
    S.then(([d, srv, odc]) => {
      if (!alive()) return;
      if (srv) U().wsBadge(root, 'serwisy', srv.nieprzypisane, srv.po_terminie_przydzialu ? 'danger' : 'warn');
      if (odc) U().wsBadge(root, 'odczyty', odc.po_terminie, 'danger');
    }).catch(() => {});
    const panel = document.createElement('div'); panel.className = 'mod-body';
    const serwisy = (...a) => window.MXT_SERWIS.officeTab(...a), odczyty = (...a) => window.MXT_ODCZYTY.tab(...a);
    const ctx = { goTab: t => { tab = t; reload(); } };
    const pulpit = (p, rl, al) => window.MXT_ERP.pulpit(p, rl, al, ctx), zlecenia = (p, rl, al) => window.MXT_ERP.zlecenia(p, rl, al, ctx);
    const rozliczenie = (p, rl, al) => window.MXT_ROZL.tab(p, rl, al), magazyn = (p, rl, al) => window.MXT_MP.tab(p, rl, al);
    await ({ klienci, sprzet, harmonogram, serwisy, odczyty, ekipy, rozliczenie, magazyn, faktury, kontrakty, oferty, pulpit, zlecenia }[tab])(panel, reload, alive);
    if (!alive()) return;
    body.replaceChildren(panel);
    U().wsHoist(root);
    // Parametry z linku działają raz (kolejne przełączenia zakładek nie wracają do zakładki z adresu).
    if (location.search) history.replaceState({}, '', location.pathname);
    const ub = sp.get('b'), um = sp.get('m'), uk = sp.get('k');
    // Budynek z wyszukiwarki lub karty klienta: karta budynku w oknie nad bieżącą zakładką (bez osobnej zakładki „Budynki i lokale”).
    if (ub) buildingCard(ub, reload).catch(e => toast(e.message));
    if (um && tab === 'harmonogram') api('d1/montaze/' + um).then(x => installationForm(x, reload)).catch(e => toast(e.message));
    if (uk && tab === 'kontrakty' && window.MXT_PROJEKT) window.MXT_PROJEKT.open(uk, reload);
    // Agenci AI działu – na dole Pulpitu działu.
    if (tab === 'pulpit') await B().agentsStrip(panel, DEP, 'beforeend');
  }

  // ---------- budynki ----------
  async function buildingForm(b, reload) {
    const cust = (await api('klienci')).filter(c => ['wspolnota', 'spoldzielnia', 'zarzadca'].includes(c.kind));
    const box = modal(b ? 'Edytuj budynek' : 'Nowy budynek', `
      <div class="field-row">${field('b-cust', 'Wspólnota / spółdzielnia / zarządca', `<select id="b-cust" name="customer_id">${opts(cust, b && b.customer_id, c => c.name, c => c.id, '– wybierz z CRM –')}</select>`)}
        <div class="field"><span class="flabel">&nbsp;</span><button type="button" class="btn btn-ghost btn-sm" id="b-newc">Nowa wspólnota w CRM</button></div></div>
      ${field('b-name', 'Nazwa budynku', `<input id="b-name" name="name" required maxlength="200" value="${esc(b ? b.name : '')}" placeholder="np. Słoneczna 12, klatki A–C">`)}
      <div class="field-row">${field('b-addr', 'Adres', `<input id="b-addr" name="address" required maxlength="300" value="${esc(b ? b.address : '')}">`)}
        ${field('b-city', 'Miejscowość', `<input id="b-city" name="city" maxlength="100" value="${esc(b ? b.city : '')}">`)}${field('b-pc', 'Kod', `<input id="b-pc" name="postal_code" maxlength="10" value="${esc(b ? b.postal_code : '')}">`)}</div>
      <div class="field-row">${field('b-units', 'Liczba lokali', `<input id="b-units" name="units_count" type="number" min="0" value="${esc(b ? b.units_count : '')}">`)}
        ${field('b-heat', 'Ogrzewanie', `<input id="b-heat" name="heating_type" maxlength="100" value="${esc(b ? b.heating_type : '')}" placeholder="np. węzeł MPEC, grzejniki płytowe">`)}</div>
      ${field('b-notes', 'Notatki', `<textarea id="b-notes" name="notes" rows="2">${esc(b ? b.notes : '')}</textarea>`)}`,
    { submit: b ? 'Zapisz' : 'Dodaj budynek', wide: true, onSubmit: async f => {
      const d = { customer_id: val(f, 'customer_id') || null, name: val(f, 'name'), address: val(f, 'address'), city: val(f, 'city'), postal_code: val(f, 'postal_code'), units_count: val(f, 'units_count'), heating_type: val(f, 'heating_type'), notes: val(f, 'notes') };
      if (b) await api('d1/budynki/' + b.id, { ...d, updated_at: b.updated_at }, 'PATCH');
      else {
        try { await api('d1/budynki', d); }
        catch (e) {
          if (!(e.data && e.data.duplikat)) throw e;
          if (!window.confirm(e.data.error + '\n\nOK – dodaj nowy budynek mimo to.\nAnuluj – wróć do formularza.')) throw new Error('Nie dodano – budynek „' + e.data.istniejacy.name + '” już jest w ewidencji.');
          await api('d1/budynki', { ...d, potwierdz_duplikat: true });
        }
      }
      toast('Budynek zapisany.'); reload();
    } });
    box.querySelector('#b-newc').addEventListener('click', () => B().customerForm(null, () => buildingForm(b, reload), { kind: 'wspolnota', departments: [DEP] }));
  }
  async function buildingCard(id, reload) {
    const b = await api('d1/budynki/' + id), finOk = U().has('finance.view');
    const box = modal(b.name, `<p class="muted">${esc(b.address)}${b.city ? ', ' + esc(b.city) : ''} · ${esc(window.MXT_UI.firm(b.customer_name) || 'bez przypisanej wspólnoty')} · ${esc(b.units_count)} lokali${b.heating_type ? ' · ' + esc(b.heating_type) : ''}</p>
      ${b.archived_at ? `<p class="notice">Budynek w archiwum od ${esc(fd(b.archived_at))} – nie pojawia się na listach, w wyszukiwarce ani przy planowaniu montaży.</p>` : ''}
      ${finOk ? `<div class="kpis kpis-3"><div class="kpi kpi-blue"><span class="kpi-v">${esc(pln(b.przychod))}</span><span class="kpi-l">Przychody</span></div><div class="kpi kpi-neutral"><span class="kpi-v">${esc(pln(b.koszt))}</span><span class="kpi-l">Koszty</span></div>
        <div class="kpi ${b.przychod - b.koszt >= 0 ? 'kpi-ok' : 'kpi-danger'}"><span class="kpi-v">${esc(pln(b.przychod - b.koszt))}</span><span class="kpi-l">Marża budynku</span></div></div>` : ''}
      <div id="bc-units"><p class="muted small">Wczytywanie lokali…</p></div>
      <h3 class="panel-sub">Urządzenia (${b.devices.length})</h3>${table(['Numer seryjny', 'Typ', 'Lokalizacja', 'Status', 'Montaż'], b.devices.map(d => `<tr><td><button type="button" class="linkish mono-ink" data-dev="${d.id}">${esc(d.serial_no)}</button></td><td>${esc(DEV[d.type])}</td><td>${esc(d.location || '–')}</td><td>${chip(d.status === 'wadliwe' ? 'deny' : d.status === 'zamontowane' ? 'ok' : 'off', DEV_ST[d.status])}</td><td class="small">${esc(d.installation_number || '–')}</td></tr>`), 'Brak urządzeń.')}
      <h3 class="panel-sub">Montaże</h3>${table(['Numer', 'Termin', 'Ekipa', 'Status', ''], b.installations.map(i => `<tr><td>${esc(i.number)}</td><td>${esc(fd(i.planned_date))}</td><td>${esc(i.crew_name || '–')}</td><td>${chip(i.status, INST_ST[i.status])}</td><td>${i.protocol_document_id ? B().pdfLink('/api/dokumenty/' + i.protocol_document_id + '/plik', 'Protokół') : ''}</td></tr>`), 'Brak montaży.')}
      <h3 class="panel-sub">Reklamacje</h3>${table(['Numer', 'Tytuł', 'Status', 'Zgłoszono'], b.complaints.map(x => `<tr><td>${esc(x.number)}</td><td>${esc(x.title)}</td><td>${chip(x.status, B().CPL_ST[x.status])}</td><td>${esc(fd(x.reported_at))}</td></tr>`), 'Brak reklamacji.')}
      ${finOk ? `<h3 class="panel-sub">Rozliczenia</h3>${table(['Data', 'Rodzaj', 'Opis', 'Faktura', { t: 'PLN', num: 1 }], (b.finance || []).map(x => `<tr><td>${esc(fd(x.entry_date))}</td><td>${esc(x.kind === 'przychod' ? 'Przychód' : 'Koszt')}</td><td>${esc(x.description || x.category)}</td><td>${esc(x.invoice_no || '–')}</td><td class="num">${esc(pln(x.amount_pln))}</td></tr>`), 'Brak wpisów.')}` : ''}
      <div class="ap-actions"><button type="button" class="btn btn-secondary btn-sm" id="bc-edit">Edytuj budynek</button><button type="button" class="btn btn-secondary btn-sm" id="bc-dev">Dodaj urządzenia</button>${finOk ? '<button type="button" class="btn btn-secondary btn-sm" id="bc-fin">Dodaj fakturę / koszt</button>' : ''}
        ${b.archived_at ? '<button type="button" class="btn btn-secondary btn-sm" id="bc-restore">Przywróć z archiwum</button>' : '<button type="button" class="btn btn-ghost btn-sm" id="bc-arch">Archiwizuj</button>'}<button type="button" class="btn btn-ghost btn-sm" id="bc-del">Usuń budynek</button></div>`, { wide: true });
    box.querySelector('#bc-edit').addEventListener('click', () => buildingForm(b, reload));
    const on = (sel, fn) => { const el = box.querySelector(sel); if (el) el.addEventListener('click', () => fn().catch(e => toast(e.message))); };
    on('#bc-arch', async () => modal('Archiwizować budynek ' + b.name + '?', '<p>Budynek zniknie z list, wyszukiwarki i wyboru przy planowaniu montaży. Historia (montaże, urządzenia, rozliczenia) zostaje, a budynek można przywrócić z archiwum.</p>',
      { submit: 'Archiwizuj', onSubmit: async () => { await api('d1/budynki/' + b.id + '/archiwizuj', {}); toast('Budynek przeniesiony do archiwum.'); reload(); } }));
    on('#bc-restore', async () => { await api('d1/budynki/' + b.id + '/przywroc', {}); document.getElementById('modal').hidden = true; toast('Budynek przywrócony.'); reload(); });
    on('#bc-del', async () => {
      const rel = await api('d1/budynki/' + b.id + '/powiazania');
      if (rel.length) { toast('Budynek ma historię (' + rel.map(([l, n]) => l + ': ' + n).join(', ') + ') – nie można go usunąć. Użyj „Archiwizuj”.'); return; }
      modal('Usunąć budynek ' + b.name + '?', `<p>Budynek <b>${esc(b.name)}</b> nie ma montaży, urządzeń, lokali, serwisów, odczytów ani rozliczeń. Usunięcie jest nieodwracalne.</p>`,
        { submit: 'Usuń budynek', danger: true, onSubmit: async () => { await api('d1/budynki/' + b.id, null, 'DELETE'); toast('Budynek usunięty.'); reload(); } });
    });
    box.querySelectorAll('[data-dev]').forEach(x => x.addEventListener('click', () => window.MXT_ERP.deviceCard(x.dataset.dev, () => buildingCard(id, reload))));
    window.MXT_ERP.unitsSection(box.querySelector('#bc-units'), b.id).catch(e => { box.querySelector('#bc-units').innerHTML = `<p class="small txt-danger">${esc(e.message)}</p>`; });
    box.querySelector('#bc-dev').addEventListener('click', () => deviceForm(b.id, reload));
    on('#bc-fin', async () => B().financeForm({ department_id: DEP, building_id: b.id }, reload));
  }

  // ---------- urządzenia ----------
  async function deviceForm(buildingId, reload) {
    const [bs, inst] = await Promise.all([api('d1/budynki'), api('d1/montaze')]);
    modal('Dodaj urządzenia', `
      <div class="field-row">${field('d-b', 'Budynek', `<select id="d-b" name="building_id" required>${opts(bs, buildingId, b => b.name + ', ' + b.address, b => b.id, '– wybierz –')}</select>`)}
        ${field('d-i', 'Zlecenie montażowe (opcjonalnie)', `<select id="d-i" name="installation_id">${opts(inst.filter(i => i.status !== 'anulowany'), null, i => i.number + ' · ' + i.building_name + ' · ' + fd(i.planned_date), i => i.id, '– brak –')}</select>`)}</div>
      <div class="field-row">${field('d-t', 'Typ', `<select id="d-t" name="type">${Object.entries(DEV).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>`)}
        ${field('d-m', 'Model', '<input id="d-m" name="model" maxlength="100">')}${field('d-date', 'Data montażu', `<input id="d-date" name="installed_at" type="date" value="${U().today()}">`)}</div>
      ${field('d-s', 'Numery seryjne (jeden na linię – możesz wkleić z czytnika lub arkusza)', '<textarea id="d-s" name="serials" rows="6" required></textarea>')}
      ${field('d-l', 'Lokalizacja (dla pojedynczego urządzenia)', '<input id="d-l" name="location" maxlength="200" placeholder="np. lokal 12, pokój, grzejnik 2">')}`,
    { submit: 'Dodaj urządzenia', wide: true, onSubmit: async f => {
      const r = await api('d1/urzadzenia', { building_id: val(f, 'building_id'), installation_id: val(f, 'installation_id') || null, type: val(f, 'type'), model: val(f, 'model'), installed_at: val(f, 'installed_at'), serials: val(f, 'serials'), location: val(f, 'location') });
      toast('Dodano urządzeń: ' + r.added + '.'); reload();
    } });
  }
  // ---------- klienci (CRM w dziale: ta sama lista i karta klienta co w module CRM) ----------
  async function klienci(body, reload, alive) {
    const box = document.createElement('div');
    body.innerHTML = `<p data-ws-sub>Klienci, osoby kontaktowe i historia współpracy.</p>
      <div data-ws-actions hidden><button type="button" class="btn btn-primary ws-fab" id="crm-new">${U().icon('plus')}Dodaj klienta</button></div>`;
    body.append(box);
    body.querySelector('#crm-new').addEventListener('click', () => B().customerForm(null, reload, { kind: 'firma', departments: [DEP] }));
    await B().crmList(box, reload, alive);
  }

  // ---------- sprzęt wydany pracownikom (zakładka „Sprzęt”) ----------
  // Proste wydanie: nazwa, pracownik, ilość, numer seryjny / inwentarzowy (opcjonalnie), data wydania, uwagi.
  async function equipmentForm(e, reload, workerId) {
    const ws = await api('d1/pracownicy-dzialu'), d = e || { quantity: 1, issued_at: U().today(), installer_id: workerId || '' };
    const wsOpts = ws.filter(w => w.is_active || w.id === d.installer_id);
    modal(e ? 'Sprzęt – ' + e.name : 'Wydaj sprzęt pracownikowi', `
      ${field('eq-n', 'Nazwa sprzętu', `<input id="eq-n" name="name" required maxlength="200" value="${esc(d.name || '')}" placeholder="np. wkrętarka Makita, laptop, telefon">`)}
      <div class="field-row">${field('eq-w', 'Pracownik', `<select id="eq-w" name="installer_id">${opts(wsOpts, d.installer_id, w => w.name + (w.position ? ' – ' + w.position : ''), w => w.id, '– nie wydano / na stanie –')}</select>`)}
        ${field('eq-q', 'Ilość', `<input id="eq-q" name="quantity" type="number" min="1" step="1" inputmode="numeric" value="${esc(d.quantity || 1)}">`)}</div>
      <div class="field-row">${field('eq-s', 'Numer seryjny / inwentarzowy (opcjonalnie)', `<input id="eq-s" name="serial_no" maxlength="100" value="${esc(d.serial_no || '')}">`)}
        ${field('eq-d', 'Data wydania', `<input id="eq-d" name="issued_at" type="date" value="${esc(d.issued_at || '')}">`)}</div>
      ${field('eq-o', 'Uwagi', `<textarea id="eq-o" name="notes" rows="2" maxlength="2000">${esc(d.notes || '')}</textarea>`)}
      ${wsOpts.length ? '' : '<p class="muted small">Brak pracowników – dodaj ich w zakładce Pracownicy.</p>'}
      ${e ? `<div class="ap-actions">${U().delBtn('d1/sprzet/' + e.id, 'Sprzęt ' + e.name, '', 'Usuń sprzęt')}</div>` : ''}`,
    { submit: e ? 'Zapisz' : 'Wydaj sprzęt', onSubmit: async f => {
      const b = { name: val(f, 'name'), installer_id: val(f, 'installer_id') || null, quantity: val(f, 'quantity'), serial_no: val(f, 'serial_no'), issued_at: val(f, 'issued_at') || null, notes: val(f, 'notes') };
      if (e) await api('d1/sprzet/' + e.id, { ...b, updated_at: e.updated_at }, 'PATCH'); else await api('d1/sprzet', b);
      toast(e ? 'Sprzęt zapisany.' : 'Sprzęt wydany' + (b.installer_id ? ' pracownikowi.' : '.')); reload();
    } });
  }
  async function sprzet(body, reload, alive) {
    const qs = new URLSearchParams(Object.entries({ q: st.eqQ, pracownik: st.eqW }).filter(([, v]) => v));
    const [list, ws] = await Promise.all([api('d1/sprzet?' + qs), api('d1/pracownicy-dzialu')]);
    if (!alive()) return;
    const filtered = !!(st.eqQ || st.eqW);
    body.innerHTML = `<form class="toolbar" id="eqf"><label class="visually-hidden" for="eqq">Szukaj</label><input id="eqq" name="q" class="select-sm" placeholder="Szukaj: nazwa, numer, uwagi" value="${esc(st.eqQ)}">
        <label class="visually-hidden" for="eqw">Pracownik</label><select id="eqw" name="w" class="select-sm"><option value="">Wszyscy pracownicy</option>${ws.map(w => `<option value="${w.id}"${st.eqW === w.id ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}<option value="brak"${st.eqW === 'brak' ? ' selected' : ''}>Nie wydany (na stanie)</option></select>
        <button type="submit" class="btn btn-secondary btn-sm">Szukaj</button><button type="button" class="btn btn-primary btn-sm" id="eq-new">Wydaj sprzęt</button></form>
      <section class="panel">${table(['Sprzęt', 'Pracownik', { t: 'Ilość', num: 1 }, 'Nr seryjny / inw.', 'Data wydania', 'Uwagi', ''], list.map(x => `<tr>
        <td><button type="button" class="linkish" data-eq="${x.id}"><b>${esc(x.name)}</b></button></td>
        <td>${x.worker_name ? esc(x.worker_name) + (x.worker_active === false ? ' ' + chip('off', 'nieaktywny') : '') : '<span class="muted">na stanie</span>'}</td>
        <td class="num">${esc(x.quantity)}</td><td class="mono-ink">${esc(x.serial_no || '–')}</td><td>${esc(fd(x.issued_at))}</td><td class="small">${esc(x.notes || '')}</td>
        <td><button type="button" class="btn btn-ghost btn-sm" data-eq="${x.id}">Edytuj</button></td></tr>`),
        filtered ? 'Brak sprzętu dla wybranych filtrów.' : 'Brak sprzętu. Dodaj go przyciskiem „Wydaj sprzęt” i wybierz pracownika.')}</section>`;
    body.querySelector('#eqf').addEventListener('submit', ev => { ev.preventDefault(); st.eqQ = val(ev.target, 'q').trim(); st.eqW = val(ev.target, 'w'); reload(); });
    body.querySelector('#eqw').addEventListener('change', ev => { st.eqW = ev.target.value; reload(); });
    body.querySelector('#eq-new').addEventListener('click', () => equipmentForm(null, reload, st.eqW && st.eqW !== 'brak' ? st.eqW : ''));
    body.querySelectorAll('[data-eq]').forEach(b => b.addEventListener('click', () => equipmentForm(list.find(x => x.id === b.dataset.eq), reload)));
  }

  // ---------- harmonogram montaży ----------
  const matText = m => (m || []).map(x => `${x.nazwa}; ${x.ilosc}; ${x.jm}`).join('\n');
  const matParse = t => String(t || '').split('\n').map(l => l.split(';').map(s => s.trim())).filter(a => a[0]).map(([nazwa, ilosc, jm]) => ({ nazwa, ilosc: Number(ilosc || 1), jm: jm || 'szt.' }));
  // Dodaj nowy montaż / Edytuj montaż. Montaż obejmuje osiedle: firma zlecająca z CRM, nazwa osiedla, adresy (jeden na linię)
  // i liczba budynków. Wykonawców wybiera się z listy pracowników (Ewidencja → Pracownicy); dostają powiadomienie i widzą montaż w „Moje montaże”.
  const workersBox = (ws, chosen) => ws.length
    ? `<div class="wk-pick">${ws.map(w => `<label class="toggle wk-item"><input type="checkbox" name="worker" value="${w.id}"${chosen.includes(w.id) ? ' checked' : ''}> <span>${esc(w.name)}${w.position ? ' <small class="muted">· ' + esc(w.position) + '</small>' : ''}${w.user_login ? '' : ' <small class="muted">(bez konta)</small>'}</span></label>`).join('')}</div>`
    : '<p class="muted small">Brak monterów. Zaznacz funkcję „Monter” przy pracowniku w Ewidencja → Pracownicy.</p>';
  const pickedWorkers = f => [...f.querySelectorAll('[name=worker]:checked')].map(i => i.value);
  async function installationForm(x, reload, draft) {
    const [cust, ws] = await Promise.all([api('klienci'), api('d1/pracownicy-dzialu')]);
    const d0 = draft || (x ? { customer_id: x.customer_ref, site_name: x.site_name || (x.building_id ? '' : x.building_name), addresses: x.addresses, buildings_count: x.buildings_count,
      planned_date: x.planned_date, planned_end: x.planned_end, scope: x.scope, devices_planned: x.devices_planned, materials: matText(x.materials), notes: x.notes, worker_ids: (x.workers || []).map(w => w.id) } : {});
    const chosen = d0.worker_ids || [];
    const active = ws.filter(w => (w.is_active && w.is_monter) || chosen.includes(w.id));
    const legacy = x && x.building_id && !x.site_name;   // montaż sprzed zmiany – przypisany do budynku z ewidencji
    const read = f => ({ customer_id: val(f, 'customer_id') || null, site_name: val(f, 'site_name'), addresses: val(f, 'addresses'), buildings_count: val(f, 'buildings_count'),
      planned_date: val(f, 'planned_date'), planned_end: val(f, 'planned_end') || null, scope: val(f, 'scope'), devices_planned: val(f, 'devices_planned'), materials: val(f, 'materials'),
      notes: val(f, 'notes'), worker_ids: pickedWorkers(f), ...(f.elements.status ? { status: val(f, 'status') } : {}) });
    const submit = async (d, allow) => {
      if (!x && !d.customer_id) throw new Error('Wybierz firmę zlecającą albo dodaj nową w CRM.');
      const b = { ...d, materials: matParse(d.materials), allow_clash: allow };
      if (x) await api('d1/montaze/' + x.id, { ...b, updated_at: x.updated_at }, 'PATCH'); else await api('d1/montaze', b);
      toast(x ? 'Zapisano zmiany montażu.' : 'Dodano montaż do harmonogramu.'); reload();
    };
    modal(x ? 'Edytuj montaż ' + x.number : 'Dodaj nowy montaż', `
      <div class="field-row">${field('i-cust', 'Firma zlecająca', `<select id="i-cust" name="customer_id"${x ? '' : ' required'}>${opts(cust, d0.customer_id, c => c.name, c => c.id, '– wybierz z CRM –')}</select>`)}
        <div class="field"><span class="flabel">&nbsp;</span><button type="button" class="btn btn-ghost btn-sm" id="i-newc">Nowa firma w CRM</button></div></div>
      ${legacy ? `<p class="muted small">Budynek z ewidencji: <b>${esc(x.building_name)}</b>${x.address ? ', ' + esc(x.address) : ''}. Możesz wpisać osiedle i adresy – zastąpią go w harmonogramie.</p>` : ''}
      <div class="field-row">${field('i-site', 'Osiedle / lokalizacja', `<input id="i-site" name="site_name" maxlength="200"${legacy ? '' : ' required'} value="${esc(d0.site_name || '')}" placeholder="np. Osiedle Słoneczne, Kraków">`)}
        ${field('i-bc', 'Liczba budynków', `<input id="i-bc" name="buildings_count" type="number" min="0" inputmode="numeric" value="${esc(d0.buildings_count ?? '')}">`)}</div>
      ${field('i-addr', 'Adresy (jeden na linię)', `<textarea id="i-addr" name="addresses" rows="3" placeholder="Słoneczna 1–15&#10;Leśna 2, 4, 6">${esc(d0.addresses || '')}</textarea>`)}
      <div class="field-row">${field('i-d', 'Termin rozpoczęcia', `<input id="i-d" name="planned_date" type="date" required value="${esc(d0.planned_date || '')}">`)}${field('i-e', 'Termin zakończenia', `<input id="i-e" name="planned_end" type="date" value="${esc(d0.planned_end || '')}">`)}
        ${x && x.status !== 'odebrany' ? field('i-st', 'Status', `<select id="i-st" name="status">${Object.entries(INST_ST).filter(([k]) => k !== 'odebrany').map(([k, v]) => `<option value="${k}"${k === (d0.status || x.status) ? ' selected' : ''}>${v}</option>`).join('')}</select>`) : ''}</div>
      ${field('i-s', 'Zakres prac', `<textarea id="i-s" name="scope" rows="2">${esc(d0.scope || '')}</textarea>`)}
      <div class="field-row">${field('i-n', 'Liczba urządzeń do montażu', `<input id="i-n" name="devices_planned" type="number" min="0" value="${esc(d0.devices_planned ?? '')}">`)}</div>
      ${field('i-m', 'Lista materiałowa (jedna pozycja na linię: nazwa; ilość; jm)', `<textarea id="i-m" name="materials" rows="3" placeholder="Podzielnik elektroniczny; 48; szt.&#10;Plomba; 48; szt.">${esc(d0.materials || '')}</textarea>`)}
      ${field('i-notes', 'Uwagi', `<textarea id="i-notes" name="notes" rows="2">${esc(d0.notes || '')}</textarea>`)}
      <fieldset class="checks"><legend class="flabel">Pracownicy (opcjonalnie – można przydzielić później)</legend>${workersBox(active, chosen)}</fieldset>
      ${x ? progressBox(x) : ''}
      ${x ? `<div class="ap-actions"><button type="button" class="btn btn-secondary btn-sm" id="i-mat">Wydaj materiał z magazynu</button><button type="button" class="btn btn-secondary btn-sm" id="i-time">Czas pracy</button>${['wykonany', 'odebrany'].includes(x.status) ? '' : '<button type="button" class="btn btn-ghost btn-sm" id="i-del">Usuń montaż</button>'}</div>` : ''}`,
    { submit: x ? 'Zapisz zmiany' : 'Dodaj montaż', wide: true, onSubmit: async f => {
      const d = read(f);
      try { await submit(d, false); }
      catch (e) { if (/nakładanie/.test(e.message)) { modal('Kolizja terminu pracowników', `<p>${esc(e.message)}</p>`, { submit: x ? 'Zapisz mimo to' : 'Dodaj mimo to', onSubmit: () => submit(d, true) }); return; } throw e; }
    } });
    const box = document.querySelector('#modal-box');
    // Nowa firma w CRM: po dodaniu wraca do formularza montażu z wpisanymi danymi i wybraną firmą.
    box.querySelector('#i-newc').addEventListener('click', () => {
      const d = read(box.querySelector('form'));
      B().customerForm(null, r => installationForm(x, reload, { ...d, customer_id: r && r.id }), { kind: 'firma', departments: [DEP] });
    });
    const im = box.querySelector('#i-mat'), it = box.querySelector('#i-time');
    if (im) im.addEventListener('click', () => window.MXT_ERP.issueForm({ related_type: 'installation', related_id: x.id, title: x.number }, reload));
    if (it) it.addEventListener('click', () => window.MXT_ERP.timeForm({ related_type: 'installation', related_id: x.id, title: x.number }, reload));
    const idel = box.querySelector('#i-del');
    if (idel) idel.addEventListener('click', () => deleteInstallation(x, reload).catch(e => toast(e.message)));
    box.querySelectorAll('[data-bundo]').forEach(b => b.addEventListener('click', () => {
      const e = x.progress.find(p => p.id === b.dataset.bundo);
      modal('Cofnąć zakończenie budynku?', `<p>Budynek <b>${esc(e.building)}</b> zgłoszony ${esc(fd(e.work_date))}${e.by_name ? ' przez ' + esc(e.by_name) : ''} wróci do budynków do zrobienia.${x.status === 'wykonany' ? ' Montaż wróci do statusu „W toku”.' : ''}</p>`,
        { submit: 'Cofnij zakończenie', danger: true, onSubmit: async () => {
          await api(`d1/montaze/${x.id}/budynki/${e.id}`, null, 'DELETE'); toast('Cofnięto zakończenie budynku ' + e.building + '.'); reload();
          installationForm(await api('d1/montaze/' + x.id), reload);
        } });
    }));
  }
  // Postęp z telefonu montera: zakończone budynki (dzień, kto, urządzenia, uwagi); biuro może cofnąć pomyłkę do czasu odbioru.
  function progressBox(x) {
    const p = x.progress || [], undo = ['zaplanowany', 'w_toku', 'wykonany'].includes(x.status);
    return `<section class="mf-progress"><p class="label-sm">Zakończone budynki: <b>${esc(p.length)} z ${esc(x.buildings_total)}</b></p>
      ${p.length ? `<ul class="mf-list">${p.map(e => `<li class="mf-row"><span class="mf-main"><b>${esc(e.building)}</b>
        <span class="muted small">${esc(fd(e.work_date))} · ${esc(e.by_name || '–')}${e.devices_count != null ? ' · urządzenia: ' + esc(e.devices_count) : ''}</span>
        ${e.notes ? `<span class="small pre-wrap">${esc(e.notes)}</span>` : ''}</span>
        ${undo ? `<button type="button" class="btn btn-ghost btn-sm" data-bundo="${esc(e.id)}">Cofnij</button>` : ''}</li>`).join('')}</ul>`
        : '<p class="muted small">Pracownicy zgłaszają zakończenie budynku z telefonu („Moje montaże” → „Zakończ montaż na budynku”).</p>'}</section>`;
  }
  // Przydział pracowników z harmonogramu (bez otwierania całego formularza).
  async function assignWorkers(x, reload) {
    const ws = await api('d1/pracownicy-dzialu'), chosen = (x.workers || []).map(w => w.id);
    const save = async (ids, allow) => {
      await api('d1/montaze/' + x.id, { worker_ids: ids, allow_clash: allow, updated_at: x.updated_at }, 'PATCH');
      toast(ids.length ? 'Przydzielono pracowników – dostaną powiadomienie.' : 'Usunięto przydział pracowników.'); reload();
    };
    modal('Przydziel pracowników – ' + x.number, `<p class="muted small">${esc(x.building_name || '')}${x.planned_date ? ' · ' + esc(fd(x.planned_date)) : ''}${x.planned_end && x.planned_end !== x.planned_date ? ' – ' + esc(fd(x.planned_end)) : ''}</p>
      ${workersBox(ws.filter(w => (w.is_active && w.is_monter) || chosen.includes(w.id)), chosen)}`,
    { submit: 'Zapisz przydział', onSubmit: async f => {
      const ids = pickedWorkers(f);
      try { await save(ids, false); }
      catch (e) { if (/nakładanie/.test(e.message)) { modal('Kolizja terminu pracowników', `<p>${esc(e.message)}</p>`, { submit: 'Przydziel mimo to', onSubmit: () => save(ids, true) }); return; } throw e; }
    } });
  }
  // Usunięcie montażu: tylko bez historii; z historią – komunikat z listą powiązań i podpowiedź „Anulowany”.
  async function deleteInstallation(x, reload) {
    const h = await api('d1/montaze/' + x.id + '/powiazania');
    if (h.length) { toast(`Montaż ${x.number} ma historię (${h.map(([l, n]) => n > 1 ? l + ': ' + n : l).join(', ')}) – nie można go usunąć. Zmień status na „Anulowany”.`); return; }
    modal('Usunąć montaż ' + x.number + '?', `<p>Montaż <b>${esc(x.building_name || '')}</b>${x.planned_date ? ' (' + esc(fd(x.planned_date)) + ')' : ''} zniknie z harmonogramu i rejestru zleceń. Nie ma zamontowanych urządzeń, materiałów, czasu pracy, faktur ani protokołu.${x.crew_id && x.status !== 'anulowany' ? ' Ekipa dostanie powiadomienie.' : ''} Usunięcia nie można cofnąć.</p>`,
      { submit: 'Usuń montaż', danger: true, cancel: 'Wróć', onSubmit: async () => { await api('d1/montaze/' + x.id, null, 'DELETE'); toast('Montaż ' + x.number + ' usunięty.'); reload(); } });
  }
  async function protocolForm(x, reload) {
    const d = await api('d1/montaze/' + x.id);
    const bs = d.progress || [], reported = bs.reduce((s, b) => s + (b.devices_count || 0), 0), dev = Math.max(d.devices.length, reported);
    const who = (d.workers || []).map(w => w.name).join(', ') || d.crew_name;
    modal('Protokół odbioru – ' + x.number, `<p>${esc(d.building_name)}${d.address && d.address !== d.building_name ? ', ' + esc(d.address) : ''} · wykonali: ${esc(who || '–')} · urządzeń: <b>${esc(dev)}</b>${d.devices_planned ? ' z ' + esc(d.devices_planned) + ' planowanych' : ''}</p>
      ${bs.length ? `<p class="muted small">W protokole będzie wykaz zakończonych budynków (${esc(bs.length)} z ${esc(Math.max(d.buildings_total || 0, bs.length))}) z dniem i liczbą urządzeń.</p>` : ''}
      ${dev < d.devices_planned ? '<p class="notice">Urządzeń jest mniej niż planowano. Dodaj brakujące numery seryjne w zakładce Urządzenia albo wpisz powód w uwagach.</p>' : ''}
      ${field('p-acc', 'Odbierający (przedstawiciel wspólnoty / zarządcy)', `<input id="p-acc" name="accepted_by" required maxlength="200" value="${esc(d.accepted_by || '')}">`)}
      ${field('p-notes', 'Uwagi do protokołu', `<textarea id="p-notes" name="notes" rows="3">${esc(d.notes || '')}</textarea>`)}
      <p class="muted small">Protokół PDF zostanie zapisany jako dokument z wersjami, a montaż oznaczony jako odebrany.</p>`,
    { submit: 'Generuj protokół PDF', onSubmit: async f => {
      const r = await api('d1/montaze/' + x.id + '/protokol', { accepted_by: val(f, 'accepted_by'), notes: val(f, 'notes') });
      toast('Protokół ' + r.number + ' (wersja ' + r.version + ') gotowy – link „Protokół PDF” przy montażu.'); reload();
    } });
  }
  // Harmonogram (widok uproszczony): lista montaży po dniach albo kalendarz miesiąca; nad listą cztery filtry
  // (Nadchodzące, Bez pracowników, Do protokołu, Wszystkie). Szczegóły, status i usuwanie – w oknie montażu.
  const hst = { widok: 'lista', filtr: 'nadchodzace', kursor: '', zazn: null };   // zazn: Set zaznaczonych montaży (tryb zaznaczania) albo null
  let H = null;   // { list, workers } – ostatnio pobrane montaże i pracownicy
  const ACTIVE = ['zaplanowany', 'w_toku'];
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const D = s => new Date(s + 'T12:00:00');
  const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
  const todayL = () => iso(new Date());
  const from14 = () => addDays(todayL(), -14);
  const weekStart = s => { const d = D(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return iso(d); };
  const monthStart = s => s.slice(0, 8) + '01';
  const monthEnd = s => { const d = D(monthStart(s)); d.setMonth(d.getMonth() + 1, 0); return iso(d); };
  const isoWeek = s => {
    const d = D(s); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
    const w1 = new Date(d.getFullYear(), 0, 4);
    return 1 + Math.round(((d - w1) / 864e5 - 3 + (w1.getDay() + 6) % 7) / 7);
  };
  const MON = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
  const MON1 = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
  const WD = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
  const WD3 = ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.'];
  const dm = s => { const d = D(s); return d.getDate() + ' ' + MON[d.getMonth()]; };
  const ddmm = s => s.slice(8) + '.' + s.slice(5, 7);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const plural = (n, a, b, c) => n === 1 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c;
  const nMont = n => n + ' ' + plural(n, 'montaż', 'montaże', 'montaży');
  const rel = s => { const t = todayL(); return s === t ? 'dziś' : s === addDays(t, 1) ? 'jutro' : s === addDays(t, -1) ? 'wczoraj' : dm(s); };
  function dayLabel(s) {
    const t = todayL(), d = D(s), base = WD[d.getDay()] + ', ' + dm(s) + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
    return s === t ? 'Dziś · ' + base : s === addDays(t, 1) ? 'Jutro · ' + base : s === addDays(t, -1) ? 'Wczoraj · ' + base : cap(base);
  }
  function weekLabel(ws) {
    const we = addDays(ws, 6), a = D(ws), b = D(we);
    const r = a.getMonth() === b.getMonth() ? a.getDate() + '–' + b.getDate() + ' ' + MON[b.getMonth()] + ' ' + b.getFullYear()
      : a.getFullYear() === b.getFullYear() ? dm(ws) + ' – ' + dm(we) + ' ' + b.getFullYear() : dm(ws) + ' ' + a.getFullYear() + ' – ' + dm(we) + ' ' + b.getFullYear();
    return 'Tydzień ' + isoWeek(ws) + ' · ' + r;
  }
  const monthLabel = s => MON1[D(s).getMonth()] + ' ' + D(s).getFullYear();
  // Montaż wielodniowy trwa od planned_date do planned_end.
  const span = x => [x.planned_date, x.planned_end && x.planned_end > x.planned_date ? x.planned_end : x.planned_date];
  const covers = (x, s) => { const [a, b] = span(x); return a <= s && s <= b; };
  const days = (a, b) => Math.round((D(b) - D(a)) / 864e5) + 1;
  function durText(x) {
    const [a, b] = span(x); if (a === b) return '';
    const n = days(a, b), t = todayL();
    return n + ' dni · do ' + ddmm(b) + (a <= t && t <= b && ACTIVE.includes(x.status) ? ' · dzień ' + days(a, t) + ' z ' + n : '');
  }
  const initials = n => { const w = (String(n || '').replace(/\[[^\]]*\]/g, '').match(/[\p{L}\d]+/gu) || ['?']); return (w.length > 1 ? w[0][0] + (/^\d+$/.test(w[1]) ? w[1] : w[1][0]) : w[0].slice(0, 2)).toUpperCase().slice(0, 3); };
  const crewAv = (id, name) => `<span class="crew-av crew-av-${Math.max(0, H.workers.findIndex(c => c.id === id)) % 5}" aria-hidden="true">${esc(initials(name))}</span>`;
  // Wykonawcy montażu: przydzieleni pracownicy (dawniej ekipa – starsze montaże).
  const wks = x => x.workers || [];
  const assigned = x => !!(x.crew_id || wks(x).length);
  const whoText = x => wks(x).length ? wks(x).map(w => w.name).join(', ') : x.crew_name || '';
  const ic = (k, c) => U().icon(k, c);
  const cursor = () => hst.kursor || todayL();
  const ST_CHIP = { zaplanowany: ['neutral', 'Zaplanowany'], w_toku: ['w_toku', 'W toku'], wykonany: ['warn', 'Do protokołu'], odebrany: ['ok', 'Odebrany'], anulowany: ['off', 'Anulowany'] };
  const FILTERS = [['nadchodzace', 'Nadchodzące'], ['bez', 'Bez pracowników'], ['protokol', 'Do protokołu'], ['wszystkie', 'Wszystkie']];
  const pick = {
    nadchodzace: x => ACTIVE.includes(x.status),
    bez: x => ACTIVE.includes(x.status) && !assigned(x),
    protokol: x => x.status === 'wykonany',
    wszystkie: () => true
  };

  // Wiersz: osiedle i firma, adresy z liczbą budynków i czasem trwania, pracownicy, status. Klik w wiersz otwiera montaż.
  function row(x) {
    const ws = wks(x), canAssign = ACTIVE.includes(x.status), t = todayL(), late = ACTIVE.includes(x.status) && span(x)[1] < t;
    const who = ws.length ? `<button type="button" class="crew-chip wk-chips" data-iw="${x.id}" title="Zmień przydział pracowników"${canAssign ? '' : ' disabled'}>${ws.slice(0, 3).map(w => crewAv(w.id, w.name)).join('')}<span>${esc(ws.length > 2 ? ws[0].name + ' +' + (ws.length - 1) : ws.map(w => w.name).join(', '))}</span></button>`
      : x.crew_id ? `<span class="crew-chip"><span class="crew-av" aria-hidden="true">${esc(initials(x.crew_name))}</span><span>${esc(x.crew_name)}</span></span>`
      : canAssign ? `<button type="button" class="hm-assign" data-iw="${x.id}">${ic('plus', 'ic ic-sm')}Przydziel</button>` : '<span class="muted">–</span>';
    const [tone, label] = ST_CHIP[x.status] || ['neutral', x.status];
    const st = x.status === 'wykonany' ? `<button type="button" class="hs-proto" data-ip="${x.id}">Protokół odbioru</button>`
      : x.status === 'odebrany' && x.protocol_document_id ? `${chip('ok', 'Odebrany')} ${B().pdfLink('/api/dokumenty/' + x.protocol_document_id + '/plik', 'PDF')}`
      : late ? chip('deny', 'Po terminie') : chip(tone, label);
    // Postęp z telefonu montera: „zakończone 3/14 bud.”, przed pierwszym zgłoszeniem – sama liczba budynków.
    const bTxt = x.buildings_done ? `zakończone ${x.buildings_done}/${x.buildings_total} bud.` : x.buildings_count ? x.buildings_count + ' ' + plural(x.buildings_count, 'budynek', 'budynki', 'budynków') : '';
    // Adres równy nazwie (budynek nazwany adresem) nie jest powtarzany; przy montażu po terminie – kiedy miał się odbyć.
    const addr = String(x.address || '').trim().toLowerCase() === String(x.building_name || '').trim().toLowerCase() ? x.city || '' : x.address;
    const line2 = [late ? 'termin ' + rel(span(x)[1]) : '', addr, bTxt, durText(x)].filter(Boolean).join(' · ');
    const sel = hst.zazn, on = sel && sel.has(x.id);
    return `<article class="hs-row hs-${esc(x.status)}${late ? ' hs-late' : ''}${sel ? ' hs-pick' : ''}${on ? ' hs-sel' : ''}">
      ${sel ? `<input type="checkbox" class="hs-cb" data-sel="${x.id}" aria-label="Zaznacz ${esc(x.building_name)}"${on ? ' checked' : ''}${canAssign ? '' : ' disabled'}>` : ''}
      <button type="button" class="hs-main" ${sel ? `data-seli="${x.id}"${canAssign ? '' : ' disabled'} aria-pressed="${!!on}" aria-label="Zaznacz montaż ${esc(x.number)}"` : `data-ie="${x.id}" aria-label="Otwórz montaż ${esc(x.number)}"`}>
        <span class="hs-name">${esc(x.building_name)}${x.customer_name ? `<span class="hs-firm">${esc(window.MXT_UI.firm(x.customer_name))}</span>` : ''}</span>
        <span class="hs-sub">${esc(line2)}</span></button>
      <div class="hs-who">${who}</div>
      <div class="hs-st">${st}</div>
    </article>`;
  }
  const dayGroup = (label, xs, cls = '') => {
    const open = xs.filter(x => ACTIVE.includes(x.status)), all = hst.zazn && open.length && open.every(x => hst.zazn.has(x.id));
    const act = hst.zazn && open.length ? `<button type="button" class="linkish hs-ga" data-selg="${open.map(x => x.id).join(',')}">${all ? 'Odznacz' : 'Zaznacz wszystkie'}</button>`
      : cls === 'hs-day-late' ? `<button type="button" class="btn btn-secondary btn-sm hs-ga" data-replan="${open.map(x => x.id).join(',')}">Zaplanuj ponownie</button>` : '';
    return `<section class="hs-day ${cls}"><h3 class="hs-dh"><b>${esc(label)}</b><span>${esc(nMont(xs.length))}</span>${act}</h3>${xs.map(row).join('')}</section>`;
  };
  // Lista po dniach. Montaż trwający dziś – pod „Dziś”; nadchodzące rosnąco; „Wszystkie” – od najnowszych.
  function listHtml(xs) {
    if (!xs.length) return `<p class="hs-empty">${{ nadchodzace: 'Brak zaplanowanych montaży. Dodaj pierwszy przyciskiem „Dodaj montaż”.', bez: 'Wszystkie montaże mają przydzielonych pracowników.',
      protokol: 'Nic nie czeka na protokół odbioru.', wszystkie: 'Brak montaży.' }[hst.filtr]}</p>`;
    const t = todayL(), groups = new Map(), late = [];
    for (const x of xs) {
      const [a, b] = span(x);
      if (hst.filtr !== 'wszystkie' && ACTIVE.includes(x.status) && b < t) { late.push(x); continue; }
      const key = hst.filtr !== 'wszystkie' && a < t && b >= t ? t : a;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(x);
    }
    const keys = [...groups.keys()].sort();
    if (hst.filtr === 'wszystkie') keys.reverse();
    return (late.length ? dayGroup('Po terminie', late, 'hs-day-late') : '') + keys.map(d => dayGroup(dayLabel(d), groups.get(d), d === t ? 'hs-today' : '')).join('');
  }
  // Kalendarz miesiąca: paski montaży; klik w numer dnia – nowy montaż z tą datą.
  function monthHtml(xs) {
    const k = cursor(), gs = weekStart(monthStart(k)), ge = addDays(weekStart(monthEnd(k)), 6), t = todayL();
    let cells = '';
    for (let d = gs; d <= ge; d = addDays(d, 1)) {
      const its = xs.filter(x => covers(x, d)), out = d.slice(0, 7) !== k.slice(0, 7);
      cells += `<div class="hm-md${out ? ' hm-out' : ''}${d === t ? ' hm-today' : ''}${its.length ? ' hm-has' : ''}"><button type="button" class="hm-mdn" data-day="${d}" aria-label="${esc(dayLabel(d))} – dodaj montaż">${D(d).getDate()}</button>
        ${its.slice(0, 3).map(x => `<button type="button" class="hm-me hm-${esc(x.status)}" data-ie="${x.id}" title="${esc(x.building_name + (assigned(x) ? ' · ' + whoText(x) : ' · bez pracowników'))}">${esc(x.building_name)}</button>`).join('')}
        ${its.length > 3 ? `<span class="hm-more" title="${esc(its.slice(3).map(x => x.building_name).join(', '))}">+${its.length - 3}</span>` : ''}</div>`;
    }
    return `<div class="hs-cal-nav"><button type="button" class="btn btn-secondary btn-icon" data-nav="-1" aria-label="Poprzedni miesiąc">${ic('left')}</button>
        <b>${esc(monthLabel(k))}</b><button type="button" class="btn btn-secondary btn-icon" data-nav="1" aria-label="Następny miesiąc">${ic('right')}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-nav="0">Dziś</button></div>
      <div class="hm-month"><div class="hm-mh" aria-hidden="true">${WD3.map(w => `<span>${w}</span>`).join('')}</div><div class="hm-mg">${cells}</div></div>`;
  }

  // Zbiorcze planowanie: pracownicy i terminy dla wielu montaży naraz. Podgląd planu liczy serwer (dni robocze, święta, kolizje).
  function planForm(ids, reload) {
    const xs = H.list.filter(x => ids.includes(x.id) && ACTIVE.includes(x.status));
    if (!xs.length) { toast('Zaznacz montaże do zaplanowania.'); return; }
    const t = todayL(), lateN = xs.filter(x => span(x)[1] < t).length, withW = xs.filter(assigned).length;
    let seq = 0;
    const box = modal(`Zaplanuj ${nMont(xs.length)}`, `
      <fieldset class="checks"><legend class="flabel">Pracownicy</legend>
        ${workersBox(H.workers, [])}
        <p class="muted small" id="pl-none">Nikogo nie wybrano: przydział pracowników zostaje bez zmian.</p>
        <div id="pl-wopt" class="pl-opts" hidden>
          <div id="pl-split" hidden><span class="flabel">Kilka osób</span><div class="seg" role="radiogroup" aria-label="Podział pracy">
            <label class="seg-b seg-on"><input type="radio" name="podzial" value="razem" checked> Razem na każdym</label><label class="seg-b"><input type="radio" name="podzial" value="rowno"> Podziel po równo</label></div></div>
          ${withW ? `<div>${field('pl-mode', `Dotychczasowi pracownicy (${nMont(withW)})`, '<select id="pl-mode" name="tryb"><option value="zastap">Zastąp wybranymi</option><option value="dodaj">Zostaw i dodaj wybranych</option></select>')}</div>` : ''}
        </div></fieldset>
      <label class="toggle"><input type="checkbox" name="terminy"${lateN ? ' checked' : ''}> <span><b>Ustaw nowe terminy</b>${lateN ? ` <small class="muted">– ${lateN} po terminie</small>` : ''}</span></label>
      <div id="pl-dates" class="pl-grid"${lateN ? '' : ' hidden'}>
        ${field('pl-s', 'Zacznij od', `<input id="pl-s" name="start" type="date" min="${t}" value="${addDays(t, 1)}">`)}
        ${field('pl-n', 'Montaży dziennie', '<input id="pl-n" name="dziennie" type="number" min="1" max="50" step="1" inputmode="numeric" value="2">')}
        ${field('pl-o', 'Kolejność', '<select id="pl-o" name="kolejnosc"><option value="adres">Po ulicach (sąsiednie razem)</option><option value="termin">Wg dotychczasowego terminu</option></select>')}
        <label class="toggle pl-sat"><input type="checkbox" name="soboty"> Także soboty</label></div>
      <section class="pl-prev" aria-live="polite"><p class="label-sm">Plan</p><div id="pl-out"></div></section>`,
    { submit: 'Zapisz plan', wide: true, onSubmit: async f => {
      const r = await api('d1/montaze/zbiorczo', { ...read(f), wersje: Object.fromEntries(xs.map(x => [x.id, x.updated_at])) });
      hst.zazn = null;
      toast(r.zmieniono ? `Zaplanowano ${nMont(r.zmieniono)}. Pracownicy dostaną jedno zbiorcze powiadomienie.` : 'Plan bez zmian.'); reload();
    } });
    const f = box.querySelector('form'), out = box.querySelector('#pl-out'), btn = f.querySelector('[type=submit]');
    const read = () => {
      const w = pickedWorkers(f), dates = f.elements.terminy.checked;
      return { ids: xs.map(x => x.id), pracownicy: !w.length ? 'bez_zmian' : val(f, 'tryb') === 'dodaj' ? 'dodaj' : 'zastap', worker_ids: w, podzial: w.length > 1 ? f.elements.podzial.value : 'razem',
        ...(dates ? { start: val(f, 'start'), dziennie: val(f, 'dziennie'), kolejnosc: val(f, 'kolejnosc'), soboty: f.elements.soboty.checked } : {}) };
    };
    const show = async () => {
      const d = read(), my = ++seq, n = d.worker_ids.length;
      box.querySelector('#pl-wopt').hidden = !n; box.querySelector('#pl-split').hidden = n < 2; box.querySelector('#pl-none').hidden = !!n;
      box.querySelector('#pl-dates').hidden = !f.elements.terminy.checked;
      box.querySelector('label[for="pl-n"]').textContent = d.podzial === 'rowno' ? 'Montaży dziennie na osobę' : 'Montaży dziennie';
      f.querySelectorAll('[name=podzial]').forEach(i => i.closest('.seg-b').classList.toggle('seg-on', i.checked));
      const stop = m => { out.innerHTML = `<p class="muted small">${esc(m)}</p>`; btn.disabled = true; };
      if (d.pracownicy === 'bez_zmian' && !d.start) return stop('Wybierz pracowników albo ustaw nowe terminy.');
      try {
        const r = await api('d1/montaze/zbiorczo', { ...d, podglad: true });
        if (my !== seq || !f.isConnected) return;
        const by = new Map(); r.plan.forEach(p => { const k = p.date + (p.end ? '|' + p.end : ''); by.set(k, [...(by.get(k) || []), p]); });
        out.innerHTML = `<p class="pl-sum"><b>${esc(nMont(r.razem))}</b>, ${r.od === r.do ? esc(dm(r.od)) : esc(dm(r.od)) + ' – ' + esc(dm(r.do))}${r.kolizje ? ` · <span class="txt-warn">nakładanie z innymi montażami: ${esc(r.kolizje)}</span>` : ''}</p>
          <ol class="pl-days">${[...by.keys()].sort().map(k => { const [a, z] = k.split('|'); return `<li><span class="pl-d">${esc(cap(WD3[(D(a).getDay() + 6) % 7]))} ${esc(ddmm(a))}${z ? '–' + esc(ddmm(z)) : ''}</span><span class="pl-x">${by.get(k).map(p =>
            `<span>${esc(p.name)}${p.workers.length ? ` <small class="muted">${esc(p.workers.join(', '))}</small>` : ' <small class="txt-warn">bez pracowników</small>'}${p.kolizje.length ? ` <small class="txt-warn" title="${esc(p.kolizje.join(', '))}">nakłada się: ${esc(p.kolizje.join(', '))}</small>` : ''}</span>`).join('')}</span></li>`; }).join('')}</ol>`;
        btn.disabled = false;
      } catch (e) { if (my === seq && f.isConnected) stop(e.message); }
    };
    let tm; f.addEventListener('input', () => { clearTimeout(tm); btn.disabled = true; tm = setTimeout(show, 250); });
    show();
  }

  async function harmonogram(body, reload, alive) {
    const cal = hst.widok === 'kalendarz', k = cursor();
    const q = cal ? '?od=' + addDays(weekStart(monthStart(k)), -62) + '&do=' + addDays(weekStart(monthEnd(k)), 6)
      : (hst.filtr === 'wszystkie' ? '?najnowsze=1' : '?aktualne=1') + (hst.limit ? '&limit=' + hst.limit : '');
    const [list, workers] = await Promise.all([api('d1/montaze' + q), api('d1/pracownicy-dzialu')]);
    if (!alive()) return;
    H = { list, workers: workers.filter(w => w.is_active && w.is_monter) };
    if (cal) hst.zazn = null;
    const cnt = Object.fromEntries(FILTERS.map(([f]) => [f, list.filter(pick[f]).length]));
    const xs = cal ? list.filter(x => x.status !== 'anulowany') : list.filter(pick[hst.filtr]);
    const xlOn = U().has('export.xlsx');
    body.innerHTML = `<p data-ws-sub></p>
      <div data-ws-actions hidden>
        <div class="seg hs-views" role="group" aria-label="Widok">${[['lista', 'Lista'], ['kalendarz', 'Kalendarz']].map(([v, l]) => `<button type="button" class="seg-b${hst.widok === v ? ' seg-on' : ''}" data-v="${v}" aria-pressed="${hst.widok === v}">${l}</button>`).join('')}</div>
        <div class="dd"><button type="button" class="btn btn-secondary btn-icon" data-pop aria-haspopup="true" aria-expanded="false" aria-label="Więcej: import i eksport" title="Import i eksport">⋯</button>
          <div class="pop dd-menu" hidden><button type="button" class="pop-i" id="i-xls"><b>Import z Excela</b><span>lista montaży z szablonu .xlsx</span></button>
            <button type="button" class="pop-i" id="i-doc"><b>Wczytaj z umowy</b><span>PDF albo skan – odczyt przez AI</span></button>
            ${xlOn ? `<a class="pop-i" id="hm-xl" href="/api/eksport/d1/montaze" download><b>Eksport do Excela</b><span>wszystkie montaże</span></a>` : ''}</div></div>
        ${!cal && xs.some(x => ACTIVE.includes(x.status)) ? `<button type="button" class="btn btn-secondary" id="i-sel" aria-pressed="${!!hst.zazn}" title="Zaznacz kilka montaży i zaplanuj je razem">${hst.zazn ? 'Zakończ zaznaczanie' : 'Zaznacz'}</button>` : ''}
        ${hst.zazn ? '' : `<button type="button" class="btn btn-primary ws-fab" id="i-new">${ic('plus')}Dodaj montaż</button>`}
      </div>
      ${cal ? '' : `<nav class="hs-chips" aria-label="Filtr montaży">${FILTERS.map(([f, l]) => `<button type="button" class="hs-chip${hst.filtr === f ? ' hs-on' : ''}${(f === 'bez' || f === 'protokol') && cnt[f] ? ' hs-warn' : ''}" data-fl="${f}" aria-pressed="${hst.filtr === f}">${l}${f === 'wszystkie' ? '' : `<span class="hs-n">${cnt[f]}</span>`}</button>`).join('')}</nav>`}
      <section class="panel hs-panel" id="hs-list">${cal ? monthHtml(xs) : listHtml(xs)}</section>
      ${hst.zazn ? '<div class="sel-bar" role="region" aria-label="Zaznaczone montaże"><b id="sel-n"></b><button type="button" class="btn btn-ghost btn-sm" id="sel-all">Zaznacz wszystkie</button><button type="button" class="btn btn-primary" id="sel-plan">Zaplanuj</button></div>' : ''}`;
    const selUi = () => {
      if (!hst.zazn) return;
      const n = hst.zazn.size, can = xs.filter(x => ACTIVE.includes(x.status));
      body.querySelector('#sel-n').textContent = n ? 'Zaznaczono: ' + n : 'Zaznacz montaże z listy';
      body.querySelector('#sel-plan').disabled = !n; body.querySelector('#sel-all').textContent = n && n === can.length ? 'Odznacz wszystkie' : 'Zaznacz wszystkie';
    };
    U().moreBar(body, list, n => { hst.limit = n; reload(); });
    const redraw = () => { body.querySelector('#hs-list').innerHTML = listHtml(xs); selUi(); };
    if (hst.zazn) {
      const okIds = new Set(xs.filter(x => ACTIVE.includes(x.status)).map(x => x.id)); hst.zazn = new Set([...hst.zazn].filter(i => okIds.has(i)));
      redraw();
      body.querySelector('#sel-all').addEventListener('click', () => { hst.zazn = new Set(hst.zazn.size === okIds.size ? [] : okIds); redraw(); });
      body.querySelector('#sel-plan').addEventListener('click', () => planForm([...hst.zazn], reload));
    }
    const selB = body.querySelector('#i-sel'); if (selB) selB.addEventListener('click', () => { hst.zazn = hst.zazn ? null : new Set(); reload(); });
    const sub = body.querySelector('[data-ws-sub]');
    sub.textContent = cal ? monthLabel(k) : cnt.nadchodzace ? `${nMont(cnt.nadchodzace)} w planie` + (cnt.bez ? ` · ${cnt.bez} bez pracowników` : '') : 'Brak montaży w planie';
    const newB = body.querySelector('#i-new'); if (newB) newB.addEventListener('click', () => installationForm(null, reload));
    // Przełącznik Lista / Kalendarz jest przenoszony do nagłówka strony – własne obsługi kliknięć.
    body.querySelectorAll('[data-v]').forEach(v => v.addEventListener('click', () => { hst.widok = v.dataset.v; reload(); }));
    body.querySelector('#i-xls').addEventListener('click', () => window.MXT_IMPORT.excel(reload));
    body.querySelector('#i-doc').addEventListener('click', () => window.MXT_IMPORT.document(reload));
    body.addEventListener('click', async e => {
      const el = e.target.closest('[data-ie],[data-iw],[data-ip],[data-nav],[data-day],[data-fl],[data-sel],[data-seli],[data-selg],[data-replan]'); if (!el || el.disabled) return;
      const ds = el.dataset;
      if (ds.replan) return planForm(ds.replan.split(','), reload);
      if (ds.sel || ds.seli) { const i = ds.sel || ds.seli; if (hst.zazn.has(i)) hst.zazn.delete(i); else hst.zazn.add(i); redraw(); const cb = body.querySelector(`[data-sel="${i}"]`); if (cb) cb.focus({ preventScroll: true }); return; }
      if (ds.selg) { const g = ds.selg.split(','), all = g.every(i => hst.zazn.has(i)); g.forEach(i => all ? hst.zazn.delete(i) : hst.zazn.add(i)); redraw(); return; }
      if (ds.iw) return assignWorkers(list.find(x => x.id === ds.iw) || await api('d1/montaze/' + ds.iw), reload).catch(err => toast(err.message));
      if (ds.ie) return installationForm(await api('d1/montaze/' + ds.ie), reload);
      if (ds.ip) return protocolForm(list.find(x => x.id === ds.ip), reload);
      if (ds.fl) { hst.filtr = ds.fl; return reload(); }
      if (ds.day) return installationForm(null, reload, { planned_date: ds.day });
      if (ds.nav != null) {
        const n = Number(ds.nav);
        if (!n) hst.kursor = ''; else { const d = D(monthStart(cursor())); d.setMonth(d.getMonth() + n); hst.kursor = iso(d); }
        return reload();
      }
    });
  }

  // ---------- pracownicy (zakładka „ekipy” – adres bez zmian dla zapisanych linków) ----------
  // Pracownik: imię i nazwisko, dział, stanowisko, telefon, e-mail. Przydzielany do montaży w harmonogramie.
  const WDEPT = { 'podzielniki-i-montaze': 'Ciepłomierze i podzielniki', 'sprzedaz-czesci-i-eksport': 'Sprzedaż części samochodowych', ubezpieczenia: 'Ubezpieczenia', biuro: 'Biuro' };
  const ROLE_FN = { is_monter: ['monter', 'Monter', 'przydział do montaży, „Moje montaże”'], is_serwisant: ['serwisant', 'Serwisant', 'przydział do serwisów, „Moje serwisy”'] };
  // Konto w aplikacji dla pracownika (administrator): formularz konta z danymi pracownika, po zapisie konto jest powiązane.
  async function createAccount(w, reload) {
    const [M, inst] = await Promise.all([U().meta(), api('konta/instalatorzy')]);
    window.MXT_KONTA.accountForm(null, M, inst, reload, { full_name: w.name, phone: w.phone, email: w.email, installer_id: w.id,
      role: 'pracownik', extra_roles: [] });
  }
  function workerForm(w, reload) {
    const v = w || { department_id: DEP };
    modal(w ? 'Pracownik ' + w.name : 'Dodaj pracownika', `${field('w-n', 'Imię i nazwisko', `<input id="w-n" name="name" required maxlength="120" value="${esc(v.name || '')}">`)}
      <div class="field-row">${field('w-d', 'Dział', `<select id="w-d" name="department_id">${Object.entries(WDEPT).map(([k, t]) => `<option value="${k}"${(v.department_id || DEP) === k ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`)}
        ${field('w-s', 'Stanowisko', `<input id="w-s" name="position" maxlength="120" value="${esc(v.position || '')}" placeholder="np. Monter instalacji">`)}</div>
      <div class="field-row">${field('w-p', 'Numer telefonu', `<input id="w-p" name="phone" type="tel" maxlength="50" value="${esc(v.phone || '')}">`)}
        ${field('w-e', 'Adres e-mail', `<input id="w-e" name="email" type="email" maxlength="200" value="${esc(v.email || '')}">`)}</div>
      <fieldset class="checks"><legend class="flabel">Funkcje (do czego można przydzielić)</legend>${Object.entries(ROLE_FN).map(([k, [, label, hint]]) =>
        `<label class="toggle"><input type="checkbox" name="${k}"${v[k] ? ' checked' : ''}> <span><b>${label}</b> <small class="muted">– ${hint}</small></span></label>`).join('')}</fieldset>
      ${w ? `<label class="toggle"><input type="checkbox" name="active"${w.is_active ? ' checked' : ''}> Pracownik aktywny</label>
        <p class="muted small">${w.user_login ? 'Konto w aplikacji: <b>' + esc(w.user_login) + '</b> – powiadomienia o przydziałach; z rolą Pracownik widzi „Moje montaże” i „Moje serwisy”.' : 'Bez konta w aplikacji – pracownika można przydzielać, ale nie dostaje powiadomień.'}
          ${!w.user_login && U().has('users.manage') ? ' <button type="button" class="btn btn-secondary btn-sm" id="w-acc">Załóż konto w aplikacji</button>' : ''}</p>
        <div class="ap-actions">${U().delBtn('d1/instalatorzy/' + w.id, 'Pracownik ' + w.name, 'Odznacz „Pracownik aktywny” – przydziały zostaną w historii.', 'Usuń pracownika')}</div>` : ''}`,
    { submit: w ? 'Zapisz' : 'Dodaj pracownika', onSubmit: async f => {
      const d = { name: val(f, 'name'), department_id: val(f, 'department_id'), position: val(f, 'position'), phone: val(f, 'phone'), email: val(f, 'email'),
        is_monter: f.elements.is_monter.checked, is_serwisant: f.elements.is_serwisant.checked };
      if (w) await api('d1/instalatorzy/' + w.id, { ...d, is_active: f.elements.active.checked, updated_at: w.updated_at }, 'PATCH'); else await api('d1/instalatorzy', d);
      toast(w ? 'Pracownik zapisany.' : 'Pracownik dodany.'); reload();
    } });
    const acc = document.querySelector('#modal-box #w-acc');
    if (acc) acc.addEventListener('click', () => createAccount(w, reload).catch(e => toast(e.message)));
  }
  async function ekipy(body, reload, alive) {
    const ws = await api('d1/pracownicy-dzialu');
    if (!alive()) return;
    body.innerHTML = `<div class="toolbar"><button type="button" class="btn btn-primary" id="w-new">${U().icon('plus')}Dodaj pracownika</button></div>
      <section class="panel">${ws.length ? table(['Imię i nazwisko', 'Funkcje', 'Stanowisko', 'Telefon', 'E-mail', 'Montaże', 'Sprzęt', ''], ws.map(w => `<tr${w.is_active ? '' : ' class="row-off"'}>
        <td><button type="button" class="linkish" data-wk="${w.id}"><b>${esc(w.name)}</b></button>${w.is_active ? '' : ' ' + chip('off', 'nieaktywny')}${w.user_login ? `<div class="muted small">konto: ${esc(w.user_login)}</div>` : ''}</td>
        <td>${[w.is_monter && chip('teal', 'Monter'), w.is_serwisant && chip('w_toku', 'Serwisant')].filter(Boolean).join(' ') || '<span class="muted small">brak – oznacz w „Edytuj”</span>'}<div class="muted small">${esc(WDEPT[w.department_id] || w.department_id)}</div></td><td>${esc(w.position || '–')}</td>
        <td>${w.phone ? `<a href="tel:${esc(w.phone.replace(/\s/g, ''))}">${esc(w.phone)}</a>` : '–'}</td><td>${w.email ? `<a href="mailto:${esc(w.email)}">${esc(w.email)}</a>` : '–'}</td>
        <td class="num">${esc(w.upcoming)}</td><td class="num">${w.equipment ? `<button type="button" class="linkish" data-weq="${w.id}">${esc(w.equipment)} szt.</button>` : '0'}</td>
        <td><button type="button" class="btn btn-ghost btn-sm" data-wk="${w.id}">Edytuj</button></td></tr>`))
        : '<p class="empty-inline">Brak pracowników. Dodaj pierwszego pracownika – potem przydzielisz go do montażu w harmonogramie.</p>'}</section>
      <p class="muted small">Jedna lista pracowników: konta z panelu głównego są tu automatycznie. Funkcje Monter / Serwisant decydują, do czego można pracownika przydzielić. „Montaże” – liczba nadchodzących montaży, do których pracownik jest przydzielony; „Sprzęt” – wydany sprzęt (kliknij, aby zobaczyć listę). Kliknij nazwisko, aby edytować dane lub usunąć pracownika.</p>`;
    body.querySelector('#w-new').addEventListener('click', () => workerForm(null, reload));
    body.querySelectorAll('[data-wk]').forEach(b => b.addEventListener('click', () => workerForm(ws.find(x => x.id === b.dataset.wk), reload)));
    body.querySelectorAll('[data-weq]').forEach(b => b.addEventListener('click', () => { st.eqQ = ''; st.eqW = b.dataset.weq; tab = 'sprzet'; reload(); }));
  }


  // ---------- faktury działu: kafelki, import (PDF / skan), filtry, lista ----------
  const fvF = { f: '' };
  const FV_F = [['', 'Wszystkie'], ['sprzedaz', 'Sprzedaż'], ['koszty', 'Koszty'], ['nieoplacone', 'Nieopłacone'], ['po_terminie', 'Po terminie']];
  async function faktury(body, reload, alive) {
    const q = { dzial: DEP, rodzaj: { sprzedaz: 'przychod', koszty: 'koszt' }[fvF.f] || '', status: ['nieoplacone', 'po_terminie'].includes(fvF.f) ? fvF.f : '', limit: fvF.limit || '' };
    const [list, s] = await Promise.all([api('finanse?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v))), api('faktury/podsumowanie?dzial=' + DEP)]);
    if (!alive()) return;
    const tile = (l, v, sub, tone, f) => `<button type="button" class="fv-tile${tone ? ' fv-' + tone : ''}${fvF.f === f ? ' on' : ''}" data-fvf="${f}"><span class="fv-tl">${esc(l)}</span><b>${esc(pln(v))}</b>${sub ? `<span class="fv-ts">${esc(sub)}</span>` : ''}</button>`;
    body.innerHTML = `<p data-ws-sub>Faktury sprzedaży i koszty działu – import z PDF lub skanu</p>
      <div class="fv-actions"><button type="button" class="btn btn-primary" id="fv-imp">Importuj faktury</button><button type="button" class="btn btn-secondary" id="f-new">Dodaj ręcznie</button>${xl('finanse')}</div>
      <section class="fv-tiles">${tile('Sprzedaż w tym miesiącu', s.sprzedaz_mies, 'netto', '', 'sprzedaz')}${tile('Koszty w tym miesiącu', s.koszty_mies, 'netto', '', 'koszty')}
        ${tile('Nieopłacone', s.nieoplacone, `${s.nieoplacone_n} faktur${s.po_terminie_n ? ' · po terminie ' + s.po_terminie_n : ''}`, s.po_terminie_n ? 'danger' : s.nieoplacone_n ? 'warn' : '', 'nieoplacone')}</section>
      <div class="hs-chips" role="group" aria-label="Filtr">${FV_F.map(([k, v]) => `<button type="button" class="hs-chip${fvF.f === k ? ' hs-on' : ''}" data-fvf="${k}" aria-pressed="${fvF.f === k}">${esc(v)}</button>`).join('')}</div>
      <section class="panel" id="fv-rows"></section>`;
    const rows = body.querySelector('#fv-rows'); rows.innerHTML = B().financeRows(list, reload, rows);
    body.querySelectorAll('[data-fvf]').forEach(b => b.addEventListener('click', () => { fvF.f = fvF.f === b.dataset.fvf && b.classList.contains('fv-tile') ? '' : b.dataset.fvf; fvF.limit = ''; reload(); }));
    body.querySelector('#fv-imp').addEventListener('click', () => window.MXT_FV.importDialog(DEP, reload));
    body.querySelector('#f-new').addEventListener('click', () => B().financeForm({ department_id: DEP }, reload));
    U().moreBar(body, list, n => { fvF.limit = n; reload(); });
  }

  // ---------- kontrakty (rentowność na dole – tylko role finansowe) ----------
  async function kontrakty(body, reload, alive) {
    const finOk = U().has('finance.view');
    const [kt, rent] = await Promise.all([api('d1/kontrakty'), finOk ? api('d1/rentownosc').catch(() => null) : Promise.resolve(null)]);
    if (!alive()) return;
    body.innerHTML = `<div class="toolbar"><button type="button" class="btn btn-primary" id="k-new">Nowy kontrakt</button>${xl('kontrakty')}</div>
      <section class="panel"><h2 class="panel-title">Kontrakty</h2>${table(['Kontrakt', 'Status', { t: 'Wartość', num: 1 }, ...(finOk ? [{ t: 'Zafakturowano', num: 1 }, { t: 'Koszty', num: 1 }, { t: 'Marża', num: 1 }] : []), { t: 'Montaże', num: 1 }], kt.map(k => `<tr>
        <td class="td-wide"><button type="button" class="linkish" data-proj="${k.id}"><b>${esc(k.number)}</b></button><div class="small">${esc(k.title)}</div>${k.customer_name ? `<div class="muted small">${esc(window.MXT_UI.firm(k.customer_name))}</div>` : ''}${k.document_id ? B().pdfLink('/api/dokumenty/' + k.document_id + '/plik', 'Umowa / harmonogram') : ''}</td>
        <td><label class="visually-hidden" for="ks-${k.id}">Status</label><select class="status-select" id="ks-${k.id}" data-ks="${k.id}">${Object.entries(KT_ST).map(([s, v]) => `<option value="${s}"${s === k.status ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
        <td class="num">${k.value_net > 0 ? esc(pln(k.value_net)) : `<button type="button" class="linkish" data-kval="${k.id}">Uzupełnij wartość</button>`}</td>${finOk ? `<td class="num">${esc(pln(k.zafakturowano))}${k.zafakturowano ? `<div class="small muted">zapłacono ${esc(pln(k.zaplacono))}</div>` : ''}${k.do_zafakturowania ? `<div class="small muted">zostało ${esc(pln(k.do_zafakturowania))}</div>` : ''}</td>
        <td class="num">${esc(pln(k.koszt))}</td><td class="num"><b>${esc(pln(k.marza))}</b></td>` : ''}<td class="num">${esc(k.installations_done)}/${esc(k.installations)}</td></tr>`), 'Brak kontraktów.')}</section>
      ${rent ? rentHtml(rent) : ''}`;
    body.querySelectorAll('[data-proj]').forEach(b => b.addEventListener('click', () => window.MXT_ERP.projectCard(b.dataset.proj, reload)));
    body.querySelectorAll('[data-kval]').forEach(b => b.addEventListener('click', () => { const k = kt.find(x => x.id === b.dataset.kval);
      modal('Wartość kontraktu ' + k.number, `<p class="muted">${esc(k.title)}</p>${field('kv-v', 'Wartość umowy netto (PLN)', '<input id="kv-v" name="value_net" type="number" min="0.01" step="0.01" inputmode="decimal" required>')}
        <p class="muted small">Od tej kwoty liczy się, ile zostało do zafakturowania. Pozostałe dane zmienisz w karcie kontraktu → Ustawienia projektu.</p>`,
      { submit: 'Zapisz', onSubmit: async f => { await api('d1/kontrakty/' + k.id, { value_net: val(f, 'value_net'), updated_at: k.updated_at }, 'PATCH'); toast('Wartość kontraktu zapisana.'); reload(); } }); }));
    body.querySelectorAll('[data-ks]').forEach(s => s.addEventListener('change', async () => { try { await api('d1/kontrakty/' + s.dataset.ks, { status: s.value }, 'PATCH'); toast('Status kontraktu zmieniony.'); } catch (e) { toast(e.message); reload(); } }));
    body.querySelector('#k-new').addEventListener('click', async () => {
      const cust = await api('klienci');
      modal('Nowy kontrakt', `${field('k-c', 'Klient', `<select id="k-c" name="customer_id" required>${opts(cust, null, c => c.name, c => c.id, '– wybierz z CRM –')}</select>`)}
        ${field('k-t', 'Nazwa kontraktu', '<input id="k-t" name="title" required maxlength="200" placeholder="np. Wymiana podzielników – Słoneczna 12">')}
        <div class="field-row">${field('k-v', 'Wartość netto (PLN)', '<input id="k-v" name="value_net" type="number" min="0" step="0.01">')}${field('k-s', 'Początek', '<input id="k-s" name="start_date" type="date">')}${field('k-e', 'Koniec', '<input id="k-e" name="end_date" type="date">')}</div>`,
      { submit: 'Dodaj kontrakt', onSubmit: async f => { await api('d1/kontrakty', { customer_id: val(f, 'customer_id'), title: val(f, 'title'), value_net: val(f, 'value_net'), start_date: val(f, 'start_date'), end_date: val(f, 'end_date') }); toast('Kontrakt dodany.'); reload(); } });
    });
  }

  // ---------- rentowność (część zakładki Kontrakty) ----------
  function rentHtml(r) {
    const withMoney = xs => xs.filter(x => x.przychod || x.koszt);   // same zera nic nie mówią – pełna lista jest w eksporcie do Excela
    const max = Math.max(1, ...r.buildings.map(b => Math.abs(b.marza)));
    const row = (name, sub, x) => `<tr><td>${name}${sub ? `<div class="muted small">${sub}</div>` : ''}</td><td class="num">${esc(pln(x.przychod))}</td><td class="num">${esc(pln(x.koszt))}</td>
      <td class="num"><b class="${x.marza < 0 ? 'txt-danger' : ''}">${esc(pln(x.marza))}</b></td><td class="num">${x.marza_pct == null ? '–' : esc(x.marza_pct) + '%'}</td></tr>`;
    return `<h2 class="panel-sub hs-sec">Rentowność</h2>${xl('rentownosc') ? `<div class="toolbar">${xl('rentownosc')}</div>` : ''}<section class="panel"><h2 class="panel-title">Rentowność budynków</h2>
        <div class="hbars">${r.buildings.filter(b => b.przychod || b.koszt).map(b => `<div class="hb"><span class="hb-l">${esc(b.name)}</span><span class="hb-bar"><i class="${b.marza < 0 ? 'neg' : ''}" data-w="${Math.round(Math.abs(b.marza) / max * 100)}"></i></span><span class="hb-v">${esc(pln(b.marza))}</span></div>`).join('') || '<p class="empty-inline">Brak przychodów i kosztów przypisanych do budynków.</p>'}</div>
        ${withMoney(r.buildings).length ? table(['Budynek', { t: 'Przychody', num: 1 }, { t: 'Koszty', num: 1 }, { t: 'Marża', num: 1 }, { t: 'Marża %', num: 1 }], withMoney(r.buildings).map(b => row(esc(b.name), b.address === b.name ? '' : esc(b.address), b)), '') : ''}</section>
      <section class="panel"><h2 class="panel-title">Rentowność zleceń montażowych</h2>${table(['Zlecenie', { t: 'Przychody', num: 1 }, { t: 'Koszty', num: 1 }, { t: 'Marża', num: 1 }, { t: 'Marża %', num: 1 }], withMoney(r.installations).map(i => row(esc(i.number), esc(i.building_name) + ' · ' + esc(fd(i.planned_date)), i)), 'Brak przychodów i kosztów przypisanych do zleceń.')}</section>
      <section class="panel"><h2 class="panel-title">Rentowność kontraktów</h2>${table(['Kontrakt', { t: 'Przychody', num: 1 }, { t: 'Koszty', num: 1 }, { t: 'Marża', num: 1 }, { t: 'Marża %', num: 1 }], r.projects.map(k => row(esc(k.number), esc(k.title), k)), 'Brak kontraktów.')}</section>
      <p class="muted small">Przychody i koszty pochodzą z faktur i kosztów działu przypisanych do budynku, zlecenia lub kontraktu.</p>`;
  }

  // ---------- oferty (Handlowiec) ----------
  async function oferty(body, reload) { await B().offersPanel(body, DEP, reload); }

  window.MXT_D1 = { installationForm: (x, after) => installationForm(x, after || (() => {})), buildingCard: (id, after) => buildingCard(id, after || (() => {})) };
  window.MXT_MODULES.register(PATH, { title: 'Ciepłomierze i podzielniki', perm: 'departments.view', render: page });
})();
