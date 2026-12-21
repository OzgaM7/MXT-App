'use strict';
// „Moje montaże” – widok pracownika na telefonie: montaże, do których jest przydzielony (albo jego ekipy) (termin, adres z nawigacją, zakres, urządzenia,
// materiały, skład ekipy z numerami telefonów). Dane i zakres widoczności wyznacza serwer (/api/moje).
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), chip = (...a) => U().chip(...a), fd = v => U().fd(v);
  const ST = { zaplanowany: 'Zaplanowany', w_toku: 'W toku', wykonany: 'Wykonany', odebrany: 'Odebrany', anulowany: 'Anulowany' };
  const ST_CLS = { zaplanowany: 'w_toku', w_toku: 'warn', wykonany: 'ok', odebrany: 'ok', anulowany: 'off' };
  const st = { zakres: 'nadchodzace' };
  const wd = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
  const day = v => v ? wd.format(new Date(String(v).slice(0, 10) + 'T12:00:00')) : '–';
  const when = x => day(x.planned_date) + (x.planned_end && String(x.planned_end).slice(0, 10) !== String(x.planned_date).slice(0, 10) ? ' – ' + day(x.planned_end) : '');
  const mapUrl = x => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([String(x.address || '').split(';')[0], x.postal_code, x.city].filter(Boolean).join(', '));
  const late = x => ['zaplanowany', 'w_toku'].includes(x.status) && String(x.planned_end || x.planned_date).slice(0, 10) < U().today();
  const tel = p => String(p || '').replace(/[^\d+]/g, '');

  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Moje montaże', 'Montaże przydzielone Tobie: terminy, adresy, zakres prac i urządzenia.');
    const reload = () => U().render(path, root);
    const [me, list] = await Promise.all([api('moje'), api('moje/montaze' + (st.zakres === 'wszystkie' ? '?zakres=wszystkie' : ''))]);
    if (!alive()) return;
    if (!me.installer) {
      body.innerHTML = `<section class="panel"><h2 class="panel-title">Konto nie jest powiązane z pracownikiem</h2>
        <p>Poproś administratora, aby w module „Konta i role” powiązał Twoje konto z pracownikiem z listy Pracownicy. Potem zobaczysz tu montaże, do których jesteś przydzielony.</p></section>`;
      return;
    }
    body.innerHTML = `
      <section class="panel field-me"><div>${me.installer.crew_name ? `<p class="label-sm">Ekipa</p><b>${esc(me.installer.crew_name)}</b>` : `<p class="label-sm">Pracownik</p><b>${esc(me.installer.name)}</b>`}
        ${me.installer.leader ? `<span class="muted small"> · brygadzista: ${esc(me.installer.leader)}</span>` : ''}</div>
        <div class="field-team">${me.team.map(t => t.phone ? `<a class="chip chip-link" href="tel:${esc(tel(t.phone))}">${esc(t.name)} ☎</a>` : `<span class="chip">${esc(t.name)}</span>`).join('')}</div></section>
      <div class="seg" role="tablist" aria-label="Zakres">
        <button type="button" class="seg-b${st.zakres === 'nadchodzace' ? ' seg-on' : ''}" data-z="nadchodzace" role="tab" aria-selected="${st.zakres === 'nadchodzace'}">Do zrobienia</button>
        <button type="button" class="seg-b${st.zakres === 'wszystkie' ? ' seg-on' : ''}" data-z="wszystkie" role="tab" aria-selected="${st.zakres === 'wszystkie'}">Ostatnie 90 dni i plan</button></div>
      ${list.length ? `<ul class="job-list">${list.map(x => `<li><button type="button" class="job" data-id="${x.id}">
          <span class="job-date">${esc(when(x))}</span>
          <span class="job-main"><b>${esc(x.building_name)}</b><span class="muted">${esc([x.address === x.building_name ? '' : x.address, x.city].filter(Boolean).join(', '))}</span>
            <span class="small">${esc(x.number)} · budynki: <b>${esc(x.buildings_done)}/${esc(x.buildings_total)}</b> zakończone</span></span>
          ${late(x) ? chip('deny', 'Po terminie') : chip(ST_CLS[x.status] || 'off', ST[x.status] || x.status)}</button></li>`).join('')}</ul>`
        : `<section class="panel"><p class="empty-inline">${st.zakres === 'nadchodzace' ? 'Brak zaplanowanych montaży.' : 'Brak montaży w tym okresie.'}</p></section>`}`;
    body.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => { st.zakres = b.dataset.z; reload(); }));
    body.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => detail(b.dataset.id, reload)));
    // Link z powiadomienia: /moje-montaze?m=<id> otwiera od razu kartę montażu.
    const m = new URLSearchParams(location.search).get('m');
    if (m) { history.replaceState({}, '', path); detail(m, reload); }
  }

  async function detail(id, reload = () => {}) {
    let x;
    try { x = await api('moje/montaze/' + encodeURIComponent(id)); }
    catch (e) { U().toast(e.status === 404 ? 'Ten montaż nie jest przypisany do Ciebie.' : e.message); return; }
    const mats = Array.isArray(x.materials) ? x.materials : [];
    U().modal(`Montaż ${x.number}`, `
      <p>${chip(ST_CLS[x.status] || 'off', ST[x.status] || x.status)} <b>${esc(when(x))}</b></p>
      <div class="job-addr"><b>${esc(x.building_name)}</b><br>${esc(x.address)}${x.postal_code || x.city ? '<br>' + esc([x.postal_code, x.city].filter(Boolean).join(' ')) : ''}
        ${x.customer_name ? `<div class="muted small">Zleceniodawca: ${esc(window.MXT_UI.firm(x.customer_name))}</div>` : ''}
        <a class="btn btn-secondary btn-sm" href="${esc(mapUrl(x))}" target="_blank" rel="noopener">Nawiguj (mapy)</a></div>
      ${progressHtml(x)}
      <dl class="kv">${x.buildings_count != null ? `<dt>Liczba budynków</dt><dd>${esc(x.buildings_count)}</dd>` : `<dt>Lokale w budynku</dt><dd>${esc(x.units_count || '–')}</dd>`}<dt>Ogrzewanie</dt><dd>${esc(x.heating_type || '–')}</dd>
        <dt>Urządzenia</dt><dd>${esc(x.devices_installed)} zamontowanych z ${esc(x.devices_planned)} planowanych</dd></dl>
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
        <span class="muted small">${esc(day(p.work_date))} · ${esc(p.by_name || '–')}${p.devices_count != null ? ` · urządzenia: ${esc(p.devices_count)}` : ''}</span>
        ${p.notes ? `<span class="small pre-wrap">${esc(p.notes)}</span>` : ''}</span>
        ${p.mine && open && x.status !== 'odebrany' ? `<button type="button" class="btn btn-ghost btn-sm" data-undo="${esc(p.id)}">Cofnij</button>` : ''}</li>`).join('');
    const action = !open ? ''
      : done >= total ? `<p class="notice">${x.status === 'wykonany' ? 'Wszystkie budynki zakończone – montaż czeka na odbiór przez biuro.' : 'Wszystkie budynki zakończone.'}</p>`
      : `<button type="button" class="btn btn-primary mf-finish" id="mf-finish">Zakończ montaż na budynku</button>`;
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
    U().modal('Zakończ montaż na budynku', `
      <p class="muted small">${esc(x.number)} · ${esc(x.building_name || '')} · zakończone: ${esc(x.progress.length)} z ${esc(x.buildings_total)}</p>
      ${pick}
      <div id="mf-other"${left.length ? ' hidden' : ''}>${U().field('mf-o', left.length ? 'Adres budynku' : 'Budynek (adres)', '<input id="mf-o" name="other" maxlength="200" autocomplete="off" placeholder="np. Słoneczna 7">')}</div>
      ${U().field('mf-d', 'Dzień zakończenia', `<input id="mf-d" name="work_date" type="date" required value="${today}" min="${min}" max="${today}">`)}
      <div class="field-row">${U().field('mf-n', 'Zamontowane urządzenia (opcjonalnie)', '<input id="mf-n" name="devices_count" type="number" min="0" step="1" inputmode="numeric">')}</div>
      ${U().field('mf-u', 'Uwagi (opcjonalnie)', '<textarea id="mf-u" name="notes" rows="2" maxlength="1000" placeholder="np. 2 lokale niedostępne – brak lokatora"></textarea>')}`,
    { submit: 'Zakończ budynek', onSubmit: async f => {
      const building = (U().val(f, 'pick') || U().val(f, 'other') || '').trim();
      if (!building) throw new Error('Wybierz budynek z listy albo wpisz jego adres.');
      const r = await api(`moje/montaze/${x.id}/budynki`, { building, work_date: U().val(f, 'work_date'), devices_count: U().val(f, 'devices_count'), notes: U().val(f, 'notes') });
      U().toast(r.status === 'wykonany' && r.done >= r.total
        ? `Wszystkie budynki zakończone (${r.done}/${r.total}) – montaż wykonany. Biuro dostało powiadomienie.`
        : `Zakończono: ${building}. Budynki: ${r.done}/${r.total}.`);
      reload(); detail(x.id, reload);
    } });
    const sel = document.getElementById('mf-b'), other = document.getElementById('mf-other');
    if (sel) sel.addEventListener('change', () => { other.hidden = !!sel.value; if (!sel.value) document.getElementById('mf-o').focus(); });
  }

  window.MXT_MODULES.register('/moje-montaze', { title: 'Moje montaże', perm: 'field.own', render: page }, { tab: true });
})();
