'use strict';
// Zlecenia serwisowe: zakładka „Serwisy” w dziale Podzielniki i Montaże (biuro, kierownik) oraz „Moje serwisy” (serwisant, telefon).
// Wspólne elementy: karta zlecenia, zdjęcia z aparatu (zmniejszane przed wysłaniem), protokół z podpisem na ekranie.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a);
  const field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), chip = (...a) => U().chip(...a), fd = v => U().fd(v), fdt = v => U().fdt(v);
  const ST = { nowe: 'Nowe', oczekuje: 'Oczekuje na przydzielenie', przypisane: 'Przypisane', zaplanowane: 'Zaplanowane', w_realizacji: 'W realizacji',
    ponowna_wizyta: 'Wymaga ponownej wizyty', wykonane: 'Zakończone', zatwierdzone: 'Zatwierdzone', rozliczone: 'Rozliczone', zamkniete: 'Zamknięte', anulowane: 'Anulowane' };
  const ST_CLS = { nowe: 'warn', oczekuje: 'warn', przypisane: 'w_toku', zaplanowane: 'w_toku', w_realizacji: 'w_toku', ponowna_wizyta: 'warn', wykonane: 'ok', zatwierdzone: 'ok', rozliczone: 'ok', zamkniete: 'off', anulowane: 'off' };
  const PRIO = { niski: 'Niski', normalny: 'Normalny', wysoki: 'Wysoki', pilny: 'Pilny' };
  const GROUP = { nowe: 'do_przydzielenia', oczekuje: 'do_przydzielenia', przypisane: 'zaplanowane', zaplanowane: 'zaplanowane', w_realizacji: 'zaplanowane',
    ponowna_wizyta: 'zaplanowane', wykonane: 'wykonane', zatwierdzone: 'wykonane', rozliczone: 'rozliczone', zamkniete: 'rozliczone', anulowane: 'anulowane' };
  const G_LABEL = { do_przydzielenia: 'Do przydzielenia', zaplanowane: 'Zaplanowane', wykonane: 'Zakończone', rozliczone: 'Rozliczone', anulowane: 'Anulowane' };
  const G_CLS = { do_przydzielenia: 'warn', zaplanowane: 'w_toku', wykonane: 'ok', rozliczone: 'ok', anulowane: 'off' };
  // Krótka informacja o etapie w tle (bez osobnego statusu): zgłoszenie do sprawdzenia, w trakcie, ponowna wizyta, do zatwierdzenia.
  const STEP = { nowe: 'zgłoszenie do sprawdzenia', w_realizacji: 'w trakcie', ponowna_wizyta: 'ponowna wizyta', wykonane: 'do zatwierdzenia' };
  const gChip = o => chip(G_CLS[GROUP[o.status]], G_LABEL[GROUP[o.status]]) + (STEP[o.status] ? ` <span class="muted small">${esc(STEP[o.status])}</span>` : '');
  const EV = { utworzenie: 'Przyjęcie zlecenia', status: 'Zmiana statusu', przydzial: 'Przydział serwisanta', edycja: 'Edycja danych', notatka: 'Notatka', czynnosc: 'Wykonana czynność', zdjecie: 'Zdjęcie' };
  const tel = p => String(p || '').replace(/[^\d+]/g, '');
  const mapUrl = o => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([o.address, o.city].filter(Boolean).join(', '));
  const addr = o => [o.address, o.unit ? 'lok. ' + o.unit : '', o.city].filter(Boolean).join(', ');
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const days = n => Math.abs(n) === 1 ? '1 dzień' : Math.abs(n) + ' dni';

  // Oznaczenia terminów – osobno od statusu (status mówi, co się dzieje; flaga – czy termin jest zagrożony).
  function flags(o) {
    const out = [];
    if (o.po_terminie_przydzialu) out.push(chip('deny', 'po terminie przydziału'));
    else if (o.przydzial_wkrotce) out.push(chip('warn', o.dni_do_przydzialu === 0 ? 'przydział dziś' : 'przydział za ' + days(o.dni_do_przydzialu)));
    if (o.po_terminie_realizacji) out.push(chip('deny', 'po terminie realizacji'));
    if (o.priority === 'pilny' && !['wykonane', 'zatwierdzone', 'rozliczone', 'zamkniete', 'anulowane'].includes(o.status)) out.push(chip('deny', 'pilne'));
    return out.join(' ');
  }
  function assignInfo(o) {
    if (['nowe', 'oczekuje'].includes(o.status)) {
      const d = o.dni_do_przydzialu;
      return `<b class="${d < 0 ? 'txt-danger' : d <= 3 ? 'txt-warn' : ''}">do ${esc(fd(o.assign_due))}</b><div class="muted small">${d < 0 ? 'po terminie ' + days(d) : d === 0 ? 'mija dziś' : 'zostało ' + days(d)}</div>`;
    }
    return `${esc(o.assigned_name || o.assigned_login || '–')}${o.planned_date ? `<div class="muted small">wizyta ${esc(fd(o.planned_date))}</div>` : ''}`;
  }

  // ---------- zdjęcia: zmniejszenie w telefonie (maks. 1600 px, JPEG) ----------
  function compress(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type || 'image/')) return reject(new Error('Wybierz plik ze zdjęciem.'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Nie udało się odczytać zdjęcia.'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Tego formatu zdjęcia nie da się odczytać. Zrób zdjęcie aparatem w aplikacji.'));
        img.onload = () => {
          const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
          const g = c.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // przezroczyste tło (PNG, zrzuty ekranu) → białe, nie czarne w JPEG
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.8));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  function pickPhoto(base, after) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment');
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      try { toast('Wysyłanie zdjęcia…'); await api(base + '/zdjecia', { data: await compress(f) }); toast('Zdjęcie dodane.'); after(); }
      catch (e) { toast(e.message); }
    });
    inp.click();
  }

  // ---------- podpis na ekranie ----------
  function signaturePad(canvas) {
    const ctx = canvas.getContext('2d'); let drawing = false, dirty = false, last = null;
    const fit = () => { const r = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(300, Math.round(r.width * dpr)); canvas.height = Math.round(160 * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1a1a1a'; };
    const pos = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    canvas.addEventListener('pointerdown', e => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
    canvas.addEventListener('pointermove', e => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; dirty = true; e.preventDefault(); });
    const end = () => { drawing = false; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    setTimeout(fit, 30);
    return { clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; }, empty: () => !dirty, data: () => canvas.toDataURL('image/png') };
  }
  function protocolForm(base, o, after) {
    modal('Zakończ zlecenie – ' + o.number, `
      <p class="muted small">Po zapisaniu zlecenie będzie „Zakończone”, a administrator dostanie pytanie, czy wygenerować protokół.</p>
      ${field('p-w', 'Wykonane czynności', '<textarea id="p-w" name="czynnosci" rows="4" required maxlength="4000" placeholder="np. wymiana baterii, plombowanie, kontrola odczytu"></textarea>')}
      ${field('p-u', 'Użyte części i urządzenia (opcjonalnie)', '<textarea id="p-u" name="uzyte" rows="2" maxlength="2000" placeholder="np. bateria 3,6 V – 1 szt., nr podzielnika"></textarea>')}
      ${field('p-n', 'Uwagi (opcjonalnie)', '<textarea id="p-n" name="uwagi" rows="2" maxlength="2000"></textarea>')}
      ${o.people ? window.MXT_ZAROBKI.whoHtml(o.people, 'Kto wykonał serwis') : ''}
      ${field('p-c', 'Osoba potwierdzająca wykonanie', `<input id="p-c" name="potwierdzajacy" maxlength="120" autocomplete="off" value="${esc(o.contact_name || '')}">`)}
      <p class="label-sm">Podpis osoby potwierdzającej (palcem na ekranie)</p>
      <canvas class="sig-pad" id="p-sig" aria-label="Pole podpisu"></canvas>
      <div class="sig-actions"><button type="button" class="btn btn-ghost btn-sm" id="p-clear">Wyczyść podpis</button><span class="muted small">Bez podpisu też można zakończyć (np. gdy nikogo nie ma w lokalu).</span></div>`,
    { submit: 'Zakończ zlecenie', wide: true, onSubmit: async f => {
      if (val(f, 'czynnosci').trim().length < 3) throw new Error('Opisz wykonane czynności.');
      const body = { czynnosci: val(f, 'czynnosci'), uzyte: val(f, 'uzyte'), uwagi: val(f, 'uwagi'), potwierdzajacy: val(f, 'potwierdzajacy'), ...(o.people ? { kto: window.MXT_ZAROBKI.whoRead(f) } : {}) };
      if (!pad.empty()) { if (!body.potwierdzajacy.trim()) throw new Error('Podaj imię i nazwisko osoby, która podpisała.'); body.podpis = pad.data(); }
      const r = await api(base + '/protokol', body);
      after(); if (!window.MXT_PROTOKOL.done(r.protokol, '', after)) toast('Zlecenie zakończone.');
    } });
    const pad = signaturePad(document.getElementById('p-sig'));
    document.getElementById('p-clear').addEventListener('click', () => pad.clear());
  }

  // ---------- karta zlecenia (wspólna) ----------
  function cardHtml(o, base, { office }) {
    // Kolor kropki: czerwony – anulowanie / ponowna wizyta, zielony – wykonanie, turkus – przydział, szary – pozostałe.
    const dot = e => e.to_status === 'anulowane' || e.to_status === 'ponowna_wizyta' ? ' tl-odrzucenie' : ['wykonane', 'zatwierdzone', 'rozliczone', 'zamkniete'].includes(e.to_status) ? ' tl-wykonanie' : e.kind === 'przydzial' ? ' tl-zatwierdzenie' : '';
    const ev = o.events.map(e => `<li><span class="tl-dot${dot(e)}"></span>
      <div><b>${esc(e.kind === 'status' ? ST[e.to_status] || e.to_status : EV[e.kind] || e.kind)}</b> · ${esc(e.full_name || e.login || 'system')} · ${esc(fdt(e.created_at))}${e.note ? `<div class="tl-note">${esc(e.note)}</div>` : ''}</div></li>`).join('');
    return `
      <p class="card-chips">${office ? gChip(o) : chip(ST_CLS[o.status], ST[o.status])} ${o.priority !== 'normalny' && o.priority !== 'pilny' ? chip(o.priority === 'pilny' ? 'deny' : 'warn', 'priorytet: ' + PRIO[o.priority]) : ''} ${flags(o)}</p>
      ${o.customer_name ? `<p class="small">Zleceniodawca: <b>${esc(window.MXT_UI.firm(o.customer_name))}</b></p>` : ''}
      <div class="job-addr"><b>${esc(o.client_name || o.contact_name || '–')}</b><span>${esc(addr(o))}</span>
        ${o.contact_phone || (o.contact_name && o.contact_name !== o.client_name) ? `<span>${o.contact_name && o.contact_name !== o.client_name ? esc(o.contact_name) + ' · ' : ''}${o.contact_phone ? `<a href="tel:${esc(tel(o.contact_phone))}">${esc(o.contact_phone)}</a>` : ''}</span>` : ''}
        <a class="btn btn-secondary btn-sm" href="${esc(mapUrl(o))}" target="_blank" rel="noopener">Nawiguj (mapy)</a></div>
      <dl class="kv"><dt>Otrzymano</dt><dd>${esc(fd(o.received_at))}</dd>
        <dt>Termin przydziału</dt><dd>${esc(fd(o.assign_due))}${['nowe', 'oczekuje'].includes(o.status) ? ' · ' + (o.dni_do_przydzialu < 0 ? '<b class="txt-danger">po terminie ' + days(o.dni_do_przydzialu) + '</b>' : 'zostało ' + days(o.dni_do_przydzialu)) : ''}</dd>
        <dt>Termin realizacji</dt><dd>${o.due_date ? esc(fd(o.due_date)) + (o.po_terminie_realizacji ? ' · <b class="txt-danger">po terminie</b>' : '') : '–'}</dd>
        <dt>Serwisant</dt><dd>${esc(o.assigned_name || o.assigned_login || '–')}</dd><dt>Wizyta</dt><dd>${esc(o.planned_date ? fd(o.planned_date) : '–')}</dd>
        ${office && o.complaint ? `<dt>Reklamacja</dt><dd>${esc(o.complaint.number)} – ${esc(o.complaint.title)}</dd>` : ''}</dl>
      <p class="label-sm">Opis usterki / zakres</p><p class="pre-wrap">${esc(o.description)}</p>
      <div class="card-actions" id="sc-actions"></div>
      ${o.photos.length ? `<p class="label-sm">Zdjęcia (${o.photos.length})</p><div class="photo-grid">${o.photos.map(p => `<a href="/api/${base}/zdjecia/${p.id}" target="_blank" rel="noopener"><img src="/api/${base}/zdjecia/${p.id}" alt="${esc(p.caption || 'Zdjęcie ze zlecenia')}" loading="lazy"></a>`).join('')}</div>` : ''}
      <details class="ap-hist" open><summary>Historia (${o.events.length})</summary><ol class="timeline">${ev}</ol></details>`;
  }
  const btn = (id, label, cls = 'btn-secondary') => `<button type="button" class="btn ${cls} btn-sm" data-a="${id}">${label}</button>`;
  function bindActions(map) {
    const box = document.getElementById('sc-actions'); if (!box) return;
    box.innerHTML = Object.entries(map).filter(([, v]) => v).map(([k, v]) => v.html).join('');
    box.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => map[b.dataset.a].run()));
  }
  const ask = (title, label, url, body, after, { danger = false, submit = 'Zapisz', required = true, input = 'text' } = {}) => modal(title,
    field('ask-v', label, input === 'date' ? `<input id="ask-v" name="v" type="date" required value="${today()}">` : `<textarea id="ask-v" name="v" rows="3" maxlength="1000"${required ? ' required' : ''}></textarea>`),
    { submit, danger, onSubmit: async f => { const v = val(f, 'v').trim(); if (required && !v) throw new Error('Uzupełnij pole.'); await api(url, body(v)); after(); } });

  // ==================== biuro: zakładka „Serwisy” w dziale ====================
  const st = { widok: 'aktywne', q: '', strona: 1 };
  // Lista biura: filtry „Otwarte” + 5 statusów z licznikami, wyszukiwarka, „Nowe zlecenie”.
  async function officeTab(body, reload, alive) {
    const qs = new URLSearchParams(Object.entries({ widok: st.widok, q: st.q, strona: st.strona }).filter(([, v]) => v));
    const [sum, techsAll, resp] = await Promise.all([api('serwisy/podsumowanie'), api('serwisy/pracownicy'),
      fetch('/api/serwisy?' + qs, { credentials: 'same-origin', cache: 'no-store' })]);
    if (!resp.ok) throw Object.assign(new Error((await resp.json().catch(() => ({}))).error || 'Nie udało się wczytać zleceń.'), { status: resp.status });
    const list = await resp.json(), total = +resp.headers.get('X-Total-Count') || 0, pages = Math.max(1, Math.ceil(total / 50));
    if (!alive()) return;
    const techs = techsAll.filter(t => t.is_serwisant);
    const F = [['aktywne', 'Otwarte', sum.otwarte], ['do_przydzielenia', 'Do przydzielenia', sum.nieprzypisane], ['zaplanowane', 'Zaplanowane', sum.w_realizacji],
      ['wykonane', 'Zakończone', sum.wykonane], ['rozliczone', 'Rozliczone', sum.rozliczone], ['anulowane', 'Anulowane', sum.anulowane]];
    const xl = U().has('export.xlsx') ? `<a class="pop-i" href="/api/eksport/d1/serwisy" download><b>Eksport do Excela</b><span>wszystkie zlecenia serwisowe</span></a>` : '';
    body.innerHTML = `<p data-ws-sub>${sum.otwarte ? esc(sum.otwarte + ' otwartych zleceń') + (sum.nieprzypisane ? ' · ' + esc(sum.nieprzypisane) + ' do przydzielenia' : '') : 'Brak otwartych zleceń'}${sum.po_terminie_przydzialu ? ` · <b class="txt-danger">${esc(sum.po_terminie_przydzialu)} po terminie przydziału</b>` : ''}</p>
      <div data-ws-actions hidden>${xl ? `<div class="dd"><button type="button" class="btn btn-secondary btn-icon" data-pop aria-haspopup="true" aria-expanded="false" aria-label="Więcej: eksport" title="Eksport">⋯</button><div class="pop dd-menu" hidden>${xl}</div></div>` : ''}
        <button type="button" class="btn btn-primary ws-fab" id="s-new">${U().icon('plus')}Nowe zlecenie</button></div>
      <nav class="hs-chips" aria-label="Status zleceń">${F.map(([k, l, n]) => `<button type="button" class="hs-chip${st.widok === k ? ' hs-on' : ''}${k === 'do_przydzielenia' && n ? ' hs-warn' : ''}" data-view="${k}" aria-pressed="${st.widok === k}">${l}<span class="hs-n">${esc(n || 0)}</span></button>`).join('')}</nav>
      <form class="toolbar" id="sf"><label class="visually-hidden" for="sq">Szukaj</label><input id="sq" name="q" enterkeyhint="search" class="select-sm" placeholder="Szukaj: numer, klient, adres, telefon, opis" value="${esc(st.q)}">
        <button type="submit" class="btn btn-secondary btn-sm">Szukaj</button></form>
      ${techs.length ? '' : '<p class="notice">Brak serwisantów. Zaznacz funkcję „Serwisant” przy pracowniku w menu Zespół.</p>'}
      <section class="panel">${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Zlecenie</th><th>Miejsce serwisu</th><th>Status</th><th>Serwisant / termin</th><th></th></tr></thead><tbody>
        ${list.map(o => `<tr><td class="nowrap"><button type="button" class="linkish" data-open="${o.id}"><b>${esc(o.number)}</b></button><div class="muted small">otrzymano ${esc(fd(o.received_at))}</div></td>
          <td>${esc(o.client_name || o.contact_name || '–')}<div class="muted small">${esc(addr(o))}${o.contact_phone ? ' · ' + esc(o.contact_phone) : ''}</div>${o.customer_name ? `<div class="muted small">zleceniodawca: <b>${esc(window.MXT_UI.firm(o.customer_name))}</b></div>` : ''}</td>
          <td>${gChip(o)}<div class="flags">${flags(o)}</div></td>
          <td class="small">${assignInfo(o)}</td>
          <td><button type="button" class="btn btn-ghost btn-sm" data-open="${o.id}">Otwórz</button></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="empty-inline">Brak zleceń w tym widoku.</p>'}
        ${pages > 1 ? `<p class="muted small list-count">Razem: <b>${esc(total)}</b> · strona ${st.strona} z ${pages}</p><nav class="pager" aria-label="Strony"><button type="button" class="btn btn-secondary btn-sm" data-pg="-1"${st.strona <= 1 ? ' disabled' : ''}>← Poprzednia</button>
          <button type="button" class="btn btn-secondary btn-sm" data-pg="1"${st.strona >= pages ? ' disabled' : ''}>Następna →</button></nav>` : ''}</section>`;
    body.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { st.widok = b.dataset.view; st.strona = 1; reload(); }));
    body.querySelector('#sf').addEventListener('submit', e => { e.preventDefault(); st.q = val(e.target, 'q').trim(); st.strona = 1; reload(); });
    body.querySelectorAll('[data-pg]').forEach(b => b.addEventListener('click', () => { st.strona += Number(b.dataset.pg); reload(); }));
    body.querySelector('#s-new').addEventListener('click', () => orderForm(null, techs, reload));
    body.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => officeCard(b.dataset.open, techs, reload)));
    // Link z powiadomienia: ?tab=serwisy&z=<id> otwiera kartę zlecenia.
    const z = new URLSearchParams(location.search).get('z');
    if (z) { history.replaceState({}, '', location.pathname); officeCard(z, techs, reload); }
  }

  // Formularz zlecenia: zleceniodawca z listy Klienci (np. Apator) oraz miejsce serwisu – osoba pod adresem (zwykle lokator),
  // adres serwisu i telefon do tej osoby (wpisywane ręcznie). Dalej: opis, „Pilne”, serwisant z listy Pracownicy.
  // Rzadziej potrzebne pola (data otrzymania, termin realizacji, e-mail) – w zwiniętej sekcji „Więcej”.
  async function orderForm(o, techs, after, draft) {
    const isNew = !o, d0 = o || { priority: 'normalny', received_at: today() };
    const d = draft ? { ...d0, ...draft } : d0;
    const custs = (await api('klienci').catch(() => [])).filter(c => !c.archived_at);
    const fullAddr = d.address ? [d.address, d.unit ? 'lok. ' + d.unit : '', d.city].filter(Boolean).join(', ') : '';
    const person = d.contact_name || d.client_name || '';
    const more = !!(o && (o.due_date || o.contact_email || o.received_at !== today()));
    modal(isNew ? 'Nowe zlecenie serwisowe' : 'Edycja zlecenia ' + o.number, `
      <div class="field-row">${field('o-cust', 'Klient (zleceniodawca)', `<select id="o-cust" name="customer_id" required><option value="">– wybierz z listy Klienci –</option>${custs.map(c => `<option value="${c.id}"${d.customer_id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`)}
        <div class="field"><button type="button" class="btn btn-secondary" id="o-newc">Nowy klient</button></div></div>
      <fieldset class="o-site"><legend class="flabel">Miejsce serwisu</legend>
        ${field('o-cl', 'Imię i nazwisko (osoba pod adresem)', `<input id="o-cl" name="client_name" maxlength="200" autocomplete="off" value="${esc(person)}" placeholder="np. Anna Kowalska">`)}
        ${field('o-a', 'Adres serwisu', `<input id="o-a" name="address" required maxlength="300" value="${esc(fullAddr)}" placeholder="np. Leśna 4/12, Zielona Góra">`)}
        ${field('o-cp', 'Telefon do osoby pod adresem', `<input id="o-cp" name="contact_phone" type="tel" maxlength="40" value="${esc(d.contact_phone || '')}">`)}</fieldset>
      ${field('o-d', 'Co się stało?', `<textarea id="o-d" name="description" rows="3" required maxlength="4000" placeholder="np. podzielnik w kuchni nie pokazuje odczytu">${esc(d.description || '')}</textarea>`)}
      <label class="toggle"><input type="checkbox" name="pilne"${d.priority === 'pilny' ? ' checked' : ''}> Pilne</label>
      ${isNew ? `<div class="field-row">${field('o-t', 'Serwisant', `<select id="o-t" name="worker_id"><option value="">– przydzielę później –</option>${techs.map(t => `<option value="${t.id}"${d.worker_id === t.id ? ' selected' : ''}>${esc(t.name)} (otwarte: ${t.otwarte})</option>`).join('')}</select>`)}
        <div id="o-pdw"${d.worker_id ? '' : ' hidden'}>${field('o-pd', 'Termin wizyty', `<input id="o-pd" name="planned_date" type="date" value="${esc(d.planned_date || '')}">`)}</div></div>` : ''}
      <details class="o-more"${more ? ' open' : ''}><summary>Więcej (data otrzymania, termin realizacji, e-mail)</summary>
        <div class="field-row">${field('o-rec', 'Data otrzymania', `<input id="o-rec" name="received_at" type="date" max="${today()}" value="${esc(d.received_at || '')}">`)}
          ${field('o-due', 'Termin realizacji', `<input id="o-due" name="due_date" type="date" value="${esc(d.due_date || '')}">`)}</div>
        ${field('o-ce', 'E-mail do osoby pod adresem', `<input id="o-ce" name="contact_email" type="email" maxlength="200" value="${esc(d.contact_email || '')}">`)}
        <p class="muted small">Termin przydzielenia serwisanta liczy się sam: 14 dni od daty otrzymania.</p></details>`,
    { submit: isNew ? 'Przyjmij zlecenie' : 'Zapisz', wide: true, onSubmit: async f => {
      const b = read(f);
      if (!b.customer_id) throw new Error('Wybierz klienta (zleceniodawcę) z listy albo dodaj nowego w CRM.');
      if (isNew) {
        const r = await api('serwisy', b); toast(`Przyjęto zlecenie ${r.number}.${r.status === 'oczekuje' ? ' Serwisanta przydziel do ' + fd(r.assign_due) + '.' : ''}`);
      } else { await api('serwisy/' + o.id, { ...b, updated_at: o.updated_at }, 'PATCH'); toast('Zapisano zmiany.'); }
      after();
    } });
    function read(f) {
      const pilne = f.querySelector('[name=pilne]').checked, name = val(f, 'client_name').trim();
      const b = { customer_id: val(f, 'customer_id') || null, client_name: name, contact_name: name, address: val(f, 'address'), unit: '', city: '',
        contact_phone: val(f, 'contact_phone'), contact_email: val(f, 'contact_email'), description: val(f, 'description'),
        priority: pilne ? 'pilny' : d0.priority === 'pilny' ? 'normalny' : d0.priority, received_at: val(f, 'received_at') || today(), due_date: val(f, 'due_date') || null };
      if (isNew && val(f, 'worker_id')) { b.worker_id = val(f, 'worker_id'); b.planned_date = val(f, 'planned_date') || null; }
      return b;
    }
    const box = document.getElementById('modal-box');
    // Nowy klient w CRM: po dodaniu wraca do formularza zlecenia z wpisanymi danymi i wybranym klientem.
    box.querySelector('#o-newc').addEventListener('click', () => {
      const cur = read(box.querySelector('form'));
      window.MXT_BIZ.customerForm(null, r => orderForm(o, techs, after, { ...cur, customer_id: r && r.id }), { kind: 'firma', departments: ['podzielniki-i-montaze'] });
    });
    const t = box.querySelector('#o-t');
    if (t) t.addEventListener('change', () => { box.querySelector('#o-pdw').hidden = !t.value; });
  }

  async function officeCard(id, techs, reload) {
    let o;
    try { o = await api('serwisy/' + id); } catch (e) { toast(e.message); return; }
    const base = 'serwisy/' + o.id, again = () => { reload(); officeCard(id, techs, reload); };
    modal('Zlecenie serwisowe ' + o.number, cardHtml(o, base, { office: true }), { wide: true });
    const open = !['zatwierdzone', 'rozliczone', 'zamkniete', 'anulowane'].includes(o.status), assigned = ['przypisane', 'zaplanowane', 'ponowna_wizyta'].includes(o.status);
    const assignForm = () => modal(o.assigned_to || o.worker_id ? 'Zmień serwisanta' : 'Przydziel serwisanta', `
      ${techs.length ? '' : '<p class="notice">Brak serwisantów – zaznacz funkcję „Serwisant” przy pracowniku w menu Zespół.</p>'}
      ${field('a-t', 'Serwisant (w nawiasie – otwarte zlecenia)', `<select id="a-t" name="worker_id" required>${techs.map(t => `<option value="${t.id}"${o.worker_id === t.id || (!o.worker_id && o.assigned_to && o.assigned_to === t.user_id) ? ' selected' : ''}>${esc(t.name)} (${t.otwarte})${t.user_login ? '' : ' – bez konta'}</option>`).join('')}</select>`)}
      ${field('a-d', 'Termin wizyty (opcjonalnie)', `<input id="a-d" name="planned_date" type="date" value="${esc(o.planned_date || '')}">`)}
      <p class="muted small">Termin przydziału: ${esc(fd(o.assign_due))}. Pracownik z kontem w aplikacji dostanie powiadomienie i zobaczy zlecenie w „Moje serwisy”.</p>`,
      { submit: 'Przydziel', onSubmit: async f => { await api(base + '/przydziel', { worker_id: val(f, 'worker_id'), planned_date: val(f, 'planned_date') || null }); toast('Przydzielono serwisanta.'); again(); } });
    bindActions({
      weryf: o.status === 'nowe' && { html: btn('weryf', 'Zweryfikuj zgłoszenie'), run: async () => { await api(base + '/weryfikacja', {}); toast('Zgłoszenie czeka na przydział.'); again(); } },
      przydziel: ['nowe', 'oczekuje'].includes(o.status) && { html: btn('przydziel', 'Przydziel serwisanta', 'btn-primary'), run: assignForm },
      zmien: assigned && { html: btn('zmien', 'Zmień serwisanta'), run: assignForm },
      termin: assigned && { html: btn('termin', 'Termin wizyty'), run: () => ask('Termin wizyty', 'Data wizyty', base + '/termin', v => ({ planned_date: v }), again, { input: 'date' }) },
      odbierz: assigned && { html: btn('odbierz', 'Odbierz przydział'), run: () => ask('Odebrać przydział?', 'Powód (serwisant dostanie powiadomienie)', base + '/odbierz', v => ({ powod: v }), again, { danger: true, submit: 'Odbierz' }) },
      protokol: ['przypisane', 'zaplanowane', 'w_realizacji', 'ponowna_wizyta'].includes(o.status) && { html: btn('protokol', 'Zakończ zlecenie'), run: () => protocolForm(base, o, reload) },
      zatw: o.status === 'wykonane' && U().has('service.approve') && { html: btn('zatw', 'Zatwierdź wykonanie', 'btn-primary'), run: async () => { await api(base + '/zatwierdz', {}); toast('Zlecenie zatwierdzone.'); again(); } },
      popraw: o.status === 'wykonane' && { html: btn('popraw', 'Cofnij do poprawy'), run: () => ask('Cofnąć do poprawy?', 'Co trzeba poprawić (serwisant dostanie powiadomienie)', base + '/do-poprawy', v => ({ powod: v }), again, { submit: 'Cofnij' }) },
      pdf: o.protokol_stan === 'tak' && { html: `<a class="btn btn-secondary btn-sm" href="${window.MXT_PROTOKOL.pdf('serwis', o.id)}" target="_blank" rel="noopener">Protokół PDF</a>`, run: () => {} },
      notatka: open && { html: btn('notatka', 'Dodaj notatkę'), run: () => ask('Notatka', 'Treść notatki (trafi do historii)', base + '/notatka', v => ({ notatka: v }), again) },
      foto: open && { html: btn('foto', 'Dodaj zdjęcie'), run: () => pickPhoto(base, again) },
      // ERP: materiały z magazynu i czas pracy na zlecenie (koszty zlecenia i projektu).
      material: !['anulowane', 'zamkniete'].includes(o.status) && window.MXT_ERP && { html: btn('material', 'Wydaj materiał'), run: () => window.MXT_ERP.issueForm({ related_type: 'service_order', related_id: o.id, title: o.number }, again) },
      czas: !['anulowane', 'zamkniete'].includes(o.status) && window.MXT_ERP && U().has('time.own') && { html: btn('czas', 'Czas pracy'), run: () => window.MXT_ERP.timeForm({ related_type: 'service_order', related_id: o.id, title: o.number }, again) },
      edytuj: open && { html: btn('edytuj', 'Edytuj dane'), run: () => orderForm(o, techs, again) },
      usun: ['nowe', 'oczekuje', 'przypisane', 'zaplanowane', 'anulowane'].includes(o.status) && !o.protocol_document_id && { html: U().delBtn('serwisy/' + o.id, 'Zlecenie ' + o.number, 'Anuluj zlecenie (z powodem) – historia zostanie.') },
      anuluj: open && { html: btn('anuluj', 'Anuluj zlecenie', 'btn-ghost'), run: () => ask('Anulować zlecenie ' + o.number + '?', 'Powód anulowania', base + '/anuluj', v => ({ powod: v }), again, { danger: true, submit: 'Anuluj zlecenie' }) }
    });
  }

  // ==================== serwisant: „Moje serwisy” ====================
  const my = { zakres: 'aktywne' };
  // Bez internetu: lista i karty zleceń zapisane w telefonie (podgląd: adres, kontakt, opis). Zmiany wymagają zasięgu.
  const T = () => window.MXT_TEREN, offKey = () => 'mxt-teren:serwis:' + T().who(), saved = () => T().store.get(offKey(), { d: {} });
  const save = fn => { const c = saved(); fn(c); T().store.set(offKey(), c); };
  let prefetching = false;
  async function prefetch(list) {
    if (prefetching) return;
    prefetching = true;
    const user = T().who();
    try {
      save(c => { for (const id of Object.keys(c.d)) if (!list.some(x => x.id === id)) delete c.d[id]; });
      for (const o of list.slice(0, 15)) {
        const c = saved().d[o.id]; if (c && Date.now() - c.at < 30 * 60000) continue;
        const x = await T().net(12000, 'moje/serwisy/' + o.id);
        if (T().who() !== user) return;
        save(s => { s.d[o.id] = { at: Date.now(), x }; });
      }
    } catch (e) { /* słaby zasięg – następnym razem */ } finally { prefetching = false; }
  }
  const offNote = at => `<p class="notice notice-off" role="status"><b>Brak internetu.</b> Widzisz dane z ${esc(T().hm(at))}. Status, zdjęcia i protokół zapiszesz, gdy wróci zasięg.</p>`;
  async function myPage(root, path, alive) {
    const body = U().frame(root, path, 'Moje serwisy', 'Zlecenia przypisane do Ciebie: adres, kontakt, opis usterki, zdjęcia i protokół.');
    const reload = () => U().render(path, root);
    let list, offAt = null;
    try {
      list = await T().net(12000, 'moje/serwisy' + (my.zakres === 'zakonczone' ? '?zakres=zakonczone' : ''));
      if (my.zakres === 'aktywne') { save(c => { c.at = Date.now(); c.list = list; }); prefetch(list); }
    } catch (e) {
      const c = saved();
      if (!e.offline || !c.list) throw e;
      my.zakres = 'aktywne'; list = c.list; offAt = c.at;
    }
    if (!alive()) return;
    const when = o => o.planned_date ? 'wizyta ' + fd(o.planned_date) : o.due_date ? 'termin ' + fd(o.due_date) : 'bez terminu';
    body.innerHTML = `${offAt ? offNote(offAt) : ''}${window.MXT_ZAROBKI.stripHtml(offAt)}
      <div class="seg" role="tablist" aria-label="Zakres">
        <button type="button" class="seg-b${my.zakres === 'aktywne' ? ' seg-on' : ''}" data-z="aktywne" role="tab" aria-selected="${my.zakres === 'aktywne'}">Do zrobienia</button>
        <button type="button" class="seg-b${my.zakres === 'zakonczone' ? ' seg-on' : ''}" data-z="zakonczone" role="tab" aria-selected="${my.zakres === 'zakonczone'}">Zakończone (60 dni)</button></div>
      ${list.length ? `<ul class="job-list">${list.map(o => `<li><button type="button" class="job${o.pilne ? ' job-urgent' : ''}" data-id="${o.id}">
          <span class="job-date">${esc(when(o))}</span>
          <span class="job-main"><b>${esc(o.client_name || addr(o))}</b><span class="muted">${esc(addr(o))}</span>
            <span class="small">${esc(o.number)} · ${esc(o.description.slice(0, 80))}${o.description.length > 80 ? '…' : ''}</span>${flags(o) ? `<span class="flags">${flags(o)}</span>` : ''}</span>
          ${chip(ST_CLS[o.status], ST[o.status])}</button></li>`).join('')}</ul>`
        : `<section class="panel"><p class="empty-inline">${my.zakres === 'aktywne' ? 'Nie masz zleceń do realizacji.' : 'Brak zakończonych zleceń w ostatnich 60 dniach.'}</p></section>`}`;
    window.MXT_ZAROBKI.strip(body);
    body.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => { my.zakres = b.dataset.z; reload(); }));
    body.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => techCard(b.dataset.id, reload)));
    const z = new URLSearchParams(location.search).get('z');
    if (z) { history.replaceState({}, '', path); techCard(z, reload); }
  }
  async function techCard(id, reload) {
    let o;
    try { o = await T().net(12000, 'moje/serwisy/' + encodeURIComponent(id)); if (saved().d[id]) save(c => { c.d[id] = { at: Date.now(), x: o }; }); }
    catch (e) {
      const c = e.offline && saved().d[id];
      if (c) { modal('Serwis ' + c.x.number, offNote(c.at) + cardHtml(c.x, 'moje/serwisy/' + c.x.id, { office: false }), { wide: true }); bindActions({}); return; }
      toast(e.status === 404 ? 'To zlecenie nie jest przypisane do Ciebie.' : e.message); return; }
    const base = 'moje/serwisy/' + o.id, again = () => { reload(); techCard(id, reload); };
    modal('Serwis ' + o.number, cardHtml(o, base, { office: false }), { wide: true });
    const status = to => api(base + '/status', { status: to });
    const active = ['przypisane', 'zaplanowane', 'w_realizacji', 'ponowna_wizyta'].includes(o.status);
    bindActions({
      start: ['przypisane', 'zaplanowane', 'ponowna_wizyta'].includes(o.status) && { html: btn('start', 'Rozpocznij pracę', 'btn-primary'), run: async () => { await status('w_realizacji'); toast('Status: w realizacji.'); again(); } },
      plan: ['przypisane', 'zaplanowane', 'ponowna_wizyta'].includes(o.status) && { html: btn('plan', o.planned_date ? 'Zmień termin wizyty' : 'Ustal termin wizyty'),
        run: () => ask('Termin wizyty', 'Data wizyty', base + '/status', v => ({ status: 'zaplanowane', planned_date: v }), again, { input: 'date' }) },
      done: o.status === 'w_realizacji' && { html: btn('done', 'Zakończ zlecenie', 'btn-primary'), run: () => protocolForm(base, o, reload) },
      again: o.status === 'w_realizacji' && { html: btn('again', 'Potrzebna ponowna wizyta'), run: () => modal('Ponowna wizyta', `
          ${field('rv-n', 'Powód (np. brak dostępu do lokalu, brak części)', '<textarea id="rv-n" name="notatka" rows="3" required maxlength="1000"></textarea>')}
          ${field('rv-d', 'Proponowany termin (opcjonalnie)', '<input id="rv-d" name="planned_date" type="date">')}`,
        { submit: 'Zgłoś', onSubmit: async f => { if (val(f, 'notatka').trim().length < 3) throw new Error('Opisz powód.'); await api(base + '/status', { status: 'ponowna_wizyta', notatka: val(f, 'notatka'), planned_date: val(f, 'planned_date') || null }); toast('Zgłoszono potrzebę ponownej wizyty.'); again(); } }) },
      foto: active && { html: btn('foto', 'Dodaj zdjęcie'), run: () => pickPhoto(base, again) },
      czyn: active && { html: btn('czyn', 'Dodaj notatkę'), run: () => ask('Notatka / wykonana czynność', 'Treść (trafi do historii zlecenia)', base + '/notatka', v => ({ notatka: v, czynnosc: true }), again) },
      pdf: o.protokol_stan === 'tak' && { html: `<a class="btn btn-secondary btn-sm" href="${window.MXT_PROTOKOL.pdf('serwis', o.id)}" target="_blank" rel="noopener">Protokół PDF</a>`, run: () => {} }
    });
  }

  // Nowe zlecenie serwisowe spoza zakładki Serwisy (np. „Dodaj zlecenie” we Wszystkich zleceniach).
  const newOrder = async after => orderForm(null, (await api('serwisy/pracownicy')).filter(t => t.is_serwisant), after);
  window.MXT_SERWIS = { officeTab, newOrder };
  window.MXT_MODULES.register('/moje-serwisy', { title: 'Moje serwisy', perm: 'service.own', render: myPage });
})();
