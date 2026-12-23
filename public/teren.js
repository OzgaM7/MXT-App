'use strict';
// „Moje montaże” – widok pracownika na telefonie: montaże, do których jest przydzielony (albo jego ekipy) (termin, adres z nawigacją, zakres, urządzenia,
// materiały, skład ekipy z numerami telefonów). Dane i zakres widoczności wyznacza serwer (/api/moje).
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), chip = (...a) => U().chip(...a), fd = v => U().fd(v);
  const ST = { zaplanowany: 'Zaplanowany', w_toku: 'W toku', wykonany: 'Zakończony', odebrany: 'Odebrany', anulowany: 'Anulowany' };
  const ST_CLS = { zaplanowany: 'w_toku', w_toku: 'warn', wykonany: 'ok', odebrany: 'ok', anulowany: 'off' };
  const st = { zakres: 'nadchodzace' };
  const wd = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
  const day = v => v ? wd.format(new Date(String(v).slice(0, 10) + 'T12:00:00')) : '–';
  const when = x => day(x.planned_date) + (x.planned_end && String(x.planned_end).slice(0, 10) !== String(x.planned_date).slice(0, 10) ? ' – ' + day(x.planned_end) : '');
  const mapUrl = x => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([String(x.address || '').split(';')[0], x.postal_code, x.city].filter(Boolean).join(', '));
  const late = x => ['zaplanowany', 'w_toku'].includes(x.status) && String(x.planned_end || x.planned_date).slice(0, 10) < U().today();
  const tel = p => String(p || '').replace(/[^\d+]/g, '');

  // ---------- praca bez internetu ----------
  // Lista i karty najbliższych montaży zostają w telefonie. „Zakończ montaż na budynku” bez zasięgu trafia do kolejki i wysyła się
  // samo, gdy wróci internet. Ponowne wysłanie jest bezpieczne: serwer nie przyjmie tego samego budynku drugi raz.
  const who = () => (window.MXT.user() || {}).login || '';
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const cacheKey = () => 'mxt-teren:' + who(), queueKey = () => 'mxt-teren-q:' + who();
  const cached = () => store.get(cacheKey(), { d: {} });
  const saveCache = fn => { const c = cached(); fn(c); store.set(cacheKey(), c); };
  const queue = () => store.get(queueKey(), []);
  const pendingFor = id => queue().filter(q => q.id === id && !q.error);
  // Słaby zasięg: po czasie oczekiwania traktowany jak brak internetu.
  const net = (ms, ...a) => {
    let t;
    return Promise.race([api(...a), new Promise((_, no) => { t = setTimeout(() => { const e = new Error('Brak odpowiedzi serwera – słaby zasięg.'); e.status = 0; e.offline = true; no(e); }, ms); })]).finally(() => clearTimeout(t));
  };
  const withPending = x => ({ ...x, progress: [...pendingFor(x.id).filter(q => !x.progress.some(p => p.building.toLowerCase() === q.body.building.toLowerCase()))
    .map(q => ({ id: q.k, building: q.body.building, work_date: q.body.work_date, devices_count: q.body.devices_count === '' ? null : q.body.devices_count, notes: q.body.notes, pending: true })), ...x.progress] });
  async function getDetail(id) {
    try { const x = await net(12000, 'moje/montaze/' + encodeURIComponent(id)); saveCache(c => { c.d[id] = { at: Date.now(), x }; }); return withPending(x); }
    catch (e) {
      const c = e.offline && cached().d[id];
      if (c) return { ...withPending(c.x), offline: true };
      throw e.offline ? new Error('Brak internetu, a ten montaż nie był jeszcze zapisany w telefonie.') : e;
    }
  }
  let prefetching = false;
  async function prefetch(list) {   // karty zaległych i najbliższych montaży – w tle, najwyżej 15, nie częściej niż co 30 minut
    if (prefetching) return;
    prefetching = true;
    try {
      const soon = U().dayPlus(7), want = list.filter(x => x.planned_date <= soon).slice(0, 15);
      saveCache(c => { for (const id of Object.keys(c.d)) if (!list.some(x => x.id === id)) delete c.d[id]; });
      for (const x of want) { const c = cached().d[x.id]; if (!c || Date.now() - c.at > 30 * 60000) { const user = who(), d = await net(12000, 'moje/montaze/' + x.id); if (who() !== user) return; saveCache(o => { o.d[x.id] = { at: Date.now(), x: d }; }); } }
    } catch (e) { /* słaby zasięg – następnym razem */ } finally { prefetching = false; }
  }
  let sending = false;
  async function flush() {
    if (sending || !who()) return;
    const key = queueKey(), waiting = store.get(key, []).filter(q => !q.error);
    if (!waiting.length) return;
    sending = true;
    let sent = 0;
    const drop = k => store.set(key, store.get(key, []).filter(q => q.k !== k));
    try {
      for (const q of waiting) {
        if (queueKey() !== key) break;
        try { await net(20000, `moje/montaze/${q.id}/budynki`, q.body); drop(q.k); sent++; }
        catch (e) {
          if (e.offline || e.status === 401 || e.status >= 500 || e.status === 429) break;
          // Odmowa: jeśli budynek jest już zapisany (wysłany wcześniej, urwało odpowiedź) – gotowe; inaczej pokazujemy powód.
          const x = await net(12000, 'moje/montaze/' + q.id).catch(er => { if (er.offline) throw er; return null; });
          if (x && x.progress.some(p => p.building.toLowerCase() === q.body.building.toLowerCase())) { drop(q.k); sent++; }
          else store.set(key, store.get(key, []).map(o => o.k === q.k ? { ...o, error: e.message } : o));
        }
      }
    } catch (e) { /* znów brak zasięgu – reszta poczeka */ } finally { sending = false; }
    if (sent) U().toast(sent === 1 ? 'Wysłano zapisany w telefonie budynek.' : `Wysłano zapisane w telefonie budynki: ${sent}.`);
    if (location.pathname === '/moje-montaze' && !document.querySelector('#modal:not([hidden])') && (sent || queue().some(q => q.error))) window.MXT.go('/moje-montaze');
  }
  window.addEventListener('online', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  setInterval(() => { if (document.visibilityState === 'visible') flush(); }, 60000);
  const hm = t => new Date(t).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function offlineHtml(at) {
    const q = queue(), ok = q.filter(x => !x.error), no = q.filter(x => x.error);
    return `${at ? `<p class="notice notice-off" role="status"><b>Brak internetu.</b> Widzisz dane z ${esc(hm(at))}. Zakończone budynki zapiszą się w telefonie i wyślą same, gdy wróci zasięg.</p>` : ''}
      ${ok.length ? `<p class="notice notice-off" role="status">Czeka na wysłanie: <b>${ok.map(x => esc(x.body.building)).join(', ')}</b></p>` : ''}
      ${no.map(x => `<div class="notice notice-error mf-refused"><span><b>Nie przyjęto: ${esc(x.body.building)}</b> (${esc(x.number)}). ${esc(x.error)}</span><button type="button" class="btn btn-ghost btn-sm" data-drop="${esc(x.k)}">Usuń</button></div>`).join('')}`;
  }

  // Lista dnia: najpierw zaległe, potem dziś, jutro i później (na liście „Ostatnie 90 dni i plan” – bez grup).
  function groups(list) {
    if (st.zakres !== 'nadchodzace') return [['', list]];
    const t = U().today(), t1 = U().dayPlus(1), g = { 'Po terminie': [], Dziś: [], Jutro: [], Później: [] };
    for (const x of list) g[late(x) ? 'Po terminie' : x.planned_date <= t ? 'Dziś' : x.planned_date === t1 ? 'Jutro' : 'Później'].push(x);
    return Object.entries(g).filter(([, xs]) => xs.length);
  }

  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Moje montaże', 'Montaże przydzielone Tobie: terminy, adresy, zakres prac i urządzenia.');
    const reload = () => U().render(path, root);
    let me, list, offAt = null;
    try {
      [me, list] = await Promise.all([net(12000, 'moje'), net(12000, 'moje/montaze' + (st.zakres === 'wszystkie' ? '?zakres=wszystkie' : ''))]);
      if (st.zakres === 'nadchodzace') { saveCache(c => { c.at = Date.now(); c.me = me; c.list = list; }); prefetch(list); }
      flush();
    } catch (e) {
      const c = cached();
      if (!e.offline || !c.me) throw e;
      st.zakres = 'nadchodzace'; me = c.me; list = c.list; offAt = c.at;
    }
    if (!alive()) return;
    list = list.map(x => ({ ...x, buildings_done: Math.min(x.buildings_total, Number(x.buildings_done) + pendingFor(x.id).length) }));
    if (!me.installer) {
      body.innerHTML = `<section class="panel"><h2 class="panel-title">Konto nie jest powiązane z pracownikiem</h2>
        <p>Poproś administratora, aby w menu Zespół powiązał Twoje konto z pracownikiem. Potem zobaczysz tu montaże, do których jesteś przydzielony.</p></section>`;
      return;
    }
    body.innerHTML = `${offlineHtml(offAt)}${window.MXT_ZAROBKI.stripHtml(offAt)}
      ${me.installer.crew_name || me.team.length > 1 ? `<section class="panel field-me"><div>${me.installer.crew_name ? `<p class="label-sm">Ekipa</p><b>${esc(me.installer.crew_name)}</b>` : `<p class="label-sm">Pracownik</p><b>${esc(me.installer.name)}</b>`}
        ${me.installer.leader ? `<span class="muted small"> · brygadzista: ${esc(me.installer.leader)}</span>` : ''}</div>
        <div class="field-team">${me.team.map(t => t.phone ? `<a class="chip chip-link" href="tel:${esc(tel(t.phone))}">${esc(t.name)} ☎</a>` : `<span class="chip">${esc(t.name)}</span>`).join('')}</div></section>` : ''}
      <div class="seg" role="tablist" aria-label="Zakres">
        <button type="button" class="seg-b${st.zakres === 'nadchodzace' ? ' seg-on' : ''}" data-z="nadchodzace" role="tab" aria-selected="${st.zakres === 'nadchodzace'}">Do zrobienia</button>
        <button type="button" class="seg-b${st.zakres === 'wszystkie' ? ' seg-on' : ''}" data-z="wszystkie" role="tab" aria-selected="${st.zakres === 'wszystkie'}">Ostatnie 90 dni i plan</button></div>
      ${list.length ? groups(list).map(([g, xs]) => `${g ? `<h2 class="job-g${g === 'Po terminie' ? ' job-g-late' : ''}">${esc(g)} <span>${xs.length}</span></h2>` : ''}<ul class="job-list">${xs.map(x => `<li><button type="button" class="job" data-id="${x.id}">
          <span class="job-date">${esc(when(x))}</span>
          <span class="job-main"><b>${esc(x.building_name)}</b><span class="muted">${esc([x.address === x.building_name ? '' : x.address, x.city].filter(Boolean).join(', '))}</span>
            <span class="small">${esc(x.number)} · budynki: <b>${esc(x.buildings_done)}/${esc(x.buildings_total)}</b> zakończone</span></span>
          ${late(x) ? chip('deny', 'Po terminie') : chip(ST_CLS[x.status] || 'off', ST[x.status] || x.status)}</button></li>`).join('')}</ul>`).join('')
        : `<section class="panel"><p class="empty-inline">${st.zakres === 'nadchodzace' ? 'Brak zaplanowanych montaży.' : 'Brak montaży w tym okresie.'}</p></section>`}`;
    window.MXT_ZAROBKI.strip(body);
    body.querySelectorAll('[data-drop]').forEach(b => b.addEventListener('click', () => { store.set(queueKey(), queue().filter(q => q.k !== b.dataset.drop)); reload(); }));
    body.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => { st.zakres = b.dataset.z; reload(); }));
    body.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => detail(b.dataset.id, reload)));
    // Link z powiadomienia: /moje-montaze?m=<id> otwiera od razu kartę montażu.
    const m = new URLSearchParams(location.search).get('m');
    if (m) { history.replaceState({}, '', path); detail(m, reload); }
  }

  async function detail(id, reload = () => {}) {
    let x;
    try { x = await getDetail(id); }
    catch (e) { U().toast(e.status === 404 ? 'Ten montaż nie jest przypisany do Ciebie.' : e.message); return; }
    const mats = Array.isArray(x.materials) ? x.materials : [];
    U().modal(`Montaż ${x.number}`, `
      <p>${chip(ST_CLS[x.status] || 'off', ST[x.status] || x.status)} <b>${esc(when(x))}</b></p>
      <div class="job-addr"><b>${esc(x.building_name)}</b><br>${esc(x.address)}${x.postal_code || x.city ? '<br>' + esc([x.postal_code, x.city].filter(Boolean).join(' ')) : ''}
        ${x.customer_name ? `<div class="muted small">Zleceniodawca: ${esc(window.MXT_UI.firm(x.customer_name))}</div>` : ''}
        <a class="btn btn-secondary btn-sm" href="${esc(mapUrl(x))}" target="_blank" rel="noopener">Nawiguj (mapy)</a></div>
      ${progressHtml(x)}
      <dl class="kv">${x.buildings_count != null ? `<dt>Liczba budynków</dt><dd>${esc(x.buildings_count)}</dd>` : `<dt>Lokale w budynku</dt><dd>${esc(x.units_count || '–')}</dd>`}<dt>Ogrzewanie</dt><dd>${esc(x.heating_type || '–')}</dd>
        <dt>Urządzenia</dt><dd>${esc(Math.max(Number(x.devices_installed) || 0, (x.progress || []).reduce((n, b) => n + (Number(b.devices_count) || 0), 0)))} zamontowanych${Number(x.devices_planned) ? ` z ${esc(x.devices_planned)} planowanych` : ''}</dd></dl>
      ${x.scope ? `<p class="label-sm">Zakres prac</p><p class="pre-wrap">${esc(x.scope)}</p>` : ''}
      ${mats.length ? `<p class="label-sm">Materiały</p><ul class="plain">${mats.map(m => `<li>${esc(m.nazwa)} – ${esc(m.ilosc)} ${esc(m.jm || 'szt.')}</li>`).join('')}</ul>` : ''}
      ${x.notes ? `<p class="label-sm">Uwagi</p><p class="pre-wrap">${esc(x.notes)}</p>` : ''}
      <p class="label-sm">Pracownicy na montażu</p><ul class="plain">${x.team.map(t => `<li>${esc(t.name)}${t.phone ? ` – <a href="tel:${esc(tel(t.phone))}">${esc(t.phone)}</a>` : ''}</li>`).join('')}</ul>
      ${x.devices.length ? `<p class="label-sm">Zamontowane urządzenia (${x.devices.length})</p><div class="table-wrap"><table class="table table-sm"><thead><tr><th>Nr seryjny</th><th>Typ</th><th>Lokalizacja</th></tr></thead><tbody>
        ${x.devices.map(d => `<tr><td class="mono-ink">${esc(d.serial_no)}</td><td>${esc(d.type_label)}</td><td>${esc(d.location || '–')}</td></tr>`).join('')}</tbody></table></div>` : ''}
`, { wide: true });
    const box = document.getElementById('modal-box');
    const fin = box.querySelector('#mf-finish');
    if (fin) fin.addEventListener('click', () => finishForm(x, reload));
    const all = box.querySelector('#mf-all');
    if (all) all.addEventListener('click', () => U().modal('Zakończyć zlecenie?', `<p>Zakończone budynki: <b>${esc(x.progress.length)} z ${esc(x.buildings_total)}</b>. Po zakończeniu nie dodasz kolejnych.</p>
      ${U().field('ma-p', 'Dlaczego pozostałe nie są zrobione', '<textarea id="ma-p" name="powod" rows="2" required maxlength="500" placeholder="np. brak zgody wspólnoty na wejście"></textarea>')}`,
    { submit: 'Zakończ zlecenie', onSubmit: async f => { const r = await api(`moje/montaze/${x.id}/zakoncz`, { powod: U().val(f, 'powod') }); if (!window.MXT_PROTOKOL.done(r.protokol, '', reload)) U().toast('Zlecenie zakończone.'); reload(); } }));
    box.querySelectorAll('[data-unq]').forEach(b => b.addEventListener('click', () => {
      store.set(queueKey(), queue().filter(q => q.k !== b.dataset.unq)); reload(); detail(x.id, reload);
    }));
    box.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', () => {
      const e = x.progress.find(p => p.id === b.dataset.undo);
      U().modal('Cofnąć zakończenie budynku?', `<p>Budynek <b>${esc(e.building)}</b> (${esc(fd(e.work_date))}) wróci do budynków do zrobienia. Użyj tego tylko przy pomyłce.</p>`,
        { submit: 'Cofnij zakończenie', danger: true, onSubmit: async () => {
          const r = await api(`moje/montaze/${x.id}/budynki/${e.id}`, null, 'DELETE');
          U().toast(`Cofnięto: ${e.building}. Zakończone budynki: ${r.done}/${r.total}.`); reload(); detail(x.id, reload);
        } });
    }));
  }

  // Montaż na osiedlu kończy się budynek po budynku: postęp, lista zakończonych budynków i przycisk „Zakończ montaż na budynku”.
  const OPEN = ['zaplanowany', 'w_toku', 'wykonany'];
  function progressHtml(x) {
    const done = x.progress.length, total = x.buildings_total, open = OPEN.includes(x.status);
    const pct = Math.min(100, Math.round(done / Math.max(1, total) * 100));
    const rows = x.progress.map(p => `<li class="mf-row"><span class="mf-main"><b>${esc(p.building)}</b>
        <span class="muted small">${esc(day(p.work_date))} · ${p.pending ? '<b>czeka na wysłanie</b>' : esc(p.by_name || '–')}${p.devices_count != null ? ` · urządzenia: ${esc(p.devices_count)}` : ''}</span>
        ${p.notes ? `<span class="small pre-wrap">${esc(p.notes)}</span>` : ''}</span>
        ${p.pending ? `<button type="button" class="btn btn-ghost btn-sm" data-unq="${esc(p.id)}">Usuń</button>` : ''}${p.mine && open && x.status !== 'odebrany' ? `<button type="button" class="btn btn-ghost btn-sm" data-undo="${esc(p.id)}">Cofnij</button>` : ''}</li>`).join('');
    const action = ['wykonany', 'odebrany'].includes(x.status) ? `<p class="notice">Zlecenie zakończone${x.status === 'wykonany' ? ' – czeka na odbiór przez biuro' : ''}.</p>${window.MXT_PROTOKOL.status('montaz', x.id, x.protokol_stan, 'btn-primary mf-finish')}`
      : !open ? ''
      : done >= total ? '<p class="notice">Wszystkie budynki zakończone.</p>'
      : `<button type="button" class="btn btn-primary mf-finish" id="mf-finish">${total === 1 ? 'Zakończ zlecenie' : 'Zakończ budynek'}</button>
        ${done && !x.progress.some(p => p.pending) ? '<button type="button" class="btn btn-secondary mf-finish" id="mf-all">Zakończ zlecenie</button>' : ''}`;
    return `<section class="mf-progress" aria-label="Postęp montażu">
      <p class="label-sm">Zakończone budynki</p>
      <p class="mf-count"><b>${esc(done)} z ${esc(total)}</b>${total > done && open ? ` <span class="muted small">· zostało ${esc(total - done)}</span>` : ''}</p>
      <div class="bar bar-lg" aria-hidden="true"><i data-w="${pct}"></i></div>
      ${rows ? `<ul class="mf-list">${rows}</ul>` : '<p class="muted small">Żaden budynek nie jest jeszcze zakończony.</p>'}
      ${action}</section>`;
  }

  function finishForm(x, reload) {
    const doneSet = new Set(x.progress.map(p => p.building.toLowerCase()));
    const left = x.buildings.filter(b => !doneSet.has(b.replace(/\s+/g, ' ').trim().toLowerCase()));
    const today = U().today(), min = U().dayPlus(-x.back_days);
    const pick = left.length
      ? U().field('mf-b', 'Budynek', `<select id="mf-b" name="pick" required>${left.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}<option value="">Inny budynek – wpiszę adres</option></select>`)
      : '';
    U().modal(x.buildings_total === 1 ? 'Zakończ zlecenie' : 'Zakończ budynek', `
      <p class="muted small">${esc(x.number)} · ${esc(x.building_name || '')} · zakończone: ${esc(x.progress.length)} z ${esc(x.buildings_total)}</p>
      ${pick}
      <div id="mf-other"${left.length ? ' hidden' : ''}>${U().field('mf-o', left.length ? 'Adres budynku' : 'Budynek (adres)', '<input id="mf-o" name="other" maxlength="200" autocomplete="off" placeholder="np. Słoneczna 7">')}</div>
      ${U().field('mf-d', 'Dzień zakończenia', `<input id="mf-d" name="work_date" type="date" required value="${today}" min="${min}" max="${today}">`)}
      <div class="field-row">${U().field('mf-n', x.devices_required ? 'Zamontowane urządzenia' : 'Zamontowane urządzenia (opcjonalnie)', '<input id="mf-n" name="devices_count"' + (x.devices_required ? ' required' : '') + ' type="number" min="0" step="1" inputmode="numeric">')}</div>
      ${x.people ? window.MXT_ZAROBKI.whoHtml(x.people, 'Kto montował ten budynek') : ''}
      ${U().field('mf-u', 'Uwagi (opcjonalnie)', '<textarea id="mf-u" name="notes" rows="2" maxlength="1000" placeholder="np. 2 lokale niedostępne – brak lokatora"></textarea>')}`,
    { submit: x.buildings_total === 1 ? 'Zakończ zlecenie' : 'Zakończ budynek', onSubmit: async f => {
      const building = (U().val(f, 'pick') || U().val(f, 'other') || '').trim();
      if (!building) throw new Error('Wybierz budynek z listy albo wpisz jego adres.');
      const data = { building, work_date: U().val(f, 'work_date'), devices_count: U().val(f, 'devices_count'), notes: U().val(f, 'notes'), ...(x.people ? { kto: window.MXT_ZAROBKI.whoRead(f) } : {}) };
      let r;
      try { r = await net(15000, `moje/montaze/${x.id}/budynki`, data); }
      catch (e) {
        if (!e.offline) throw e;
        const entry = { k: 'q' + Date.now() + Math.random().toString(36).slice(2, 7), id: x.id, number: x.number, body: data, at: Date.now() };
        if (!store.set(queueKey(), [...queue(), entry])) throw e;   // telefon nie pozwala zapisywać – formularz zostaje otwarty
        U().toast(`Zapisano w telefonie: ${building}. Wyśle się samo, gdy wróci internet.`);
        reload(); detail(x.id, reload); return;
      }
      if (r.protokol) { window.MXT_PROTOKOL.done(r.protokol, r.total > 1 ? `Wszystkie budynki są gotowe (${r.done}/${r.total}).` : '', reload); reload(); return; }
      U().toast(r.status === 'wykonany' && r.done >= r.total
        ? `Wszystkie budynki zakończone (${r.done}/${r.total}) – montaż zakończony. Biuro dostało powiadomienie.`
        : `Zakończono: ${building}. Budynki: ${r.done}/${r.total}.`);
      reload(); detail(x.id, reload);
    } });
    const sel = document.getElementById('mf-b'), other = document.getElementById('mf-other');
    if (sel) sel.addEventListener('change', () => { other.hidden = !!sel.value; if (!sel.value) document.getElementById('mf-o').focus(); });
  }

  window.MXT_TEREN = { net, store, who, hm };   // wspólne z „Moje serwisy”
  window.MXT_MODULES.register('/moje-montaze', { title: 'Moje montaże', perm: 'field.own', render: page });
})();
