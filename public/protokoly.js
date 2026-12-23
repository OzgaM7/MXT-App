'use strict';
// Protokoły wykonanych zleceń: zakładka działu (rejestr), karta zlecenia z kwotami i okno po „Zakończ zlecenie”.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b), fd = v => U().fd(v);
  const field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a), pln = n => n == null ? '–' : U().money(n, 'PLN');
  const TYP = { montaz: 'Montaż', serwis: 'Serwis', odczyt: 'Odczyt', inne: 'Praca dodatkowa' };
  const num = n => String(Math.round(Number(n || 0) * 100) / 100).replace('.', ',');
  const st = { typ: '', q: '', limit: '' };
  const pdf = (kind, id, wersja = '') => `/api/protokoly/${kind}/${id}/pdf${wersja ? '?wersja=' + wersja : ''}`;
  const link = (href, label, cls = 'btn-secondary') => `<a class="btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener">${esc(label)}</a>`;

  // ---------- „Wygenerować protokół?” – decyduje jeden z administratorów, u drugiego sprawa znika ----------
  const nameOf = x => `${TYP[x.typ]}${x.kind === 'odczyt' ? '' : ' · ' + x.zlecenie}`;
  async function decide(kind, id, generuj, zmien = false) {
    const r = await api(`protokoly/${kind}/${id}/decyzja`, { generuj, zmien });
    if (window.MXT.bell) window.MXT.bell();
    if (r.juz) toast(`Zdecydował(a) już ${r.kto || 'inny administrator'}: ${r.stan === 'tak' ? 'protokół ' + r.number : 'bez protokołu'}.`);
    else toast(r.stan === 'tak' ? `Protokół ${r.number} wygenerowany.` : 'Zlecenie zostaje bez protokołu.');
    return r;
  }
  const askBtns = x => `<div class="pt-ask"><button type="button" class="btn btn-primary btn-sm" data-pd="tak" data-pk="${esc(x.kind)}/${esc(x.id)}">Tak, generuj</button><button type="button" class="btn btn-secondary btn-sm" data-pd="nie" data-pk="${esc(x.kind)}/${esc(x.id)}">Nie</button></div>`;
  const bindAsk = (el, after) => el.querySelectorAll('[data-pd]').forEach(b => b.addEventListener('click', async () => {
    const [k, id] = b.dataset.pk.split('/'); b.closest('.pt-ask').querySelectorAll('button').forEach(i => { i.disabled = true; });
    try { const r = await decide(k, id, b.dataset.pd === 'tak'); after(r, k, id); } catch (e) { toast(e.message); after(null, k, id); }
  }));
  /** Panel „Wygenerować protokół?” dla administratora (Start i zakładka Protokoły). Zwraca liczbę zleceń czekających na decyzję. */
  async function pending(el, reload, alive = () => true) {
    if (!U().has('employees.manage')) return 0;
    const list = await api('protokoly?stan=czeka');
    if (!list.length || !alive()) return 0;
    const box = document.createElement('section'); box.className = 'panel'; box.id = 'pt-wait';
    box.innerHTML = `<div class="panel-head"><h2 class="panel-title">Wygenerować protokół?</h2><span class="muted small">${list.length}</span></div>
      <ul class="pt-wait">${list.map(x => `<li><button type="button" class="linkish" data-pt="${esc(x.kind)}/${esc(x.id)}"><b>${esc(nameOf(x))}</b><span class="muted small">${esc([fd(x.data), x.miejsce, U().firm(x.klient)].filter(Boolean).join(' · '))}</span></button>${askBtns(x)}</li>`).join('')}</ul>`;
    el.prepend(box); bindCards(box, reload); bindAsk(box, reload);
    return list.length;
  }
  const bindCards = (el, reload) => el.querySelectorAll('[data-pt]').forEach(b => b.addEventListener('click', () => { const [k, id] = b.dataset.pt.split('/'); card(k, id, reload).catch(e => toast(e.message)); }));
  const ready = x => x.stan === 'tak';
  /** Link do PDF albo wyjaśnienie, dlaczego go jeszcze nie ma (ekrany pracownika i biura). */
  const status = (kind, id, stan, cls = 'btn-primary') => stan === 'tak' ? link(pdf(kind, id), 'Protokół PDF', cls) : stan === 'czeka' ? '<p class="muted small">Protokół czeka na decyzję administratora.</p>' : stan === 'nie' ? '<p class="muted small">Zlecenie bez protokołu.</p>' : '';

  // Rejestr: wszystkie zakończone zlecenia, najnowsze na górze. Kliknięcie numeru otwiera kartę.
  async function tab(panel, reload, alive) {
    const adm = U().has('employees.manage'), { td, ctable } = U();
    const open = new URLSearchParams(location.search).get('p');
    const list = await api('protokoly?' + new URLSearchParams(Object.entries(st).filter(([, v]) => v)));
    if (!alive()) return;
    panel.innerHTML = `<form class="toolbar" id="pt-f">
        <label class="visually-hidden" for="pt-q">Szukaj</label><input id="pt-q" name="q" class="select-sm" enterkeyhint="search" placeholder="Numer, zlecający, adres" value="${esc(st.q)}">
        <label class="visually-hidden" for="pt-t">Rodzaj</label><select id="pt-t" name="typ" class="select-sm"><option value="">Wszystkie rodzaje</option>${Object.entries(TYP).map(([k, v]) => `<option value="${k}"${st.typ === k ? ' selected' : ''}>${v}</option>`).join('')}</select></form>
      <section class="panel">${ctable(['Protokół', 'Data', 'Zlecenie', 'Zlecający', ...(adm ? [{ t: 'Przychód', num: 1 }] : []), ''], list.map(x => `<tr>
        ${td('Protokół', `<button type="button" class="linkish" data-pt="${esc(x.kind)}/${esc(x.id)}"><b>${esc(x.number || 'Szczegóły')}</b></button>${ready(x) ? '' : `<div>${x.stan === 'nie' ? chip('off', 'bez protokołu') : chip('warn', 'czeka na decyzję')}</div>`}`)}${td('Data', esc(fd(x.data)))}
        ${td('Zlecenie', `${esc(TYP[x.typ])}${x.kind === 'odczyt' ? '' : ' · ' + esc(x.zlecenie)}${x.do_odbioru ? ' ' + chip('warn', 'do odbioru') : ''}${x.miejsce ? `<div class="muted small">${esc(x.miejsce)}</div>` : ''}`)}
        ${td('Zlecający', esc(U().firm(x.klient) || '–'))}${adm ? td('Przychód', x.przychod == null ? '<span class="muted">nie wpisano</span>' : esc(pln(x.przychod)), 'num') : ''}
        ${td('', ready(x) ? `<a class="btn btn-ghost btn-sm" href="${pdf(x.kind, x.id)}" target="_blank" rel="noopener">PDF</a>` : '')}</tr>`),
      st.q || st.typ ? 'Brak protokołów dla tych filtrów.' : 'Nie ma jeszcze zakończonych zleceń. Gdy pracownik zakończy zlecenie, administrator dostanie pytanie, czy wygenerować protokół.')}</section>`;
    panel.querySelector('#pt-f').addEventListener('submit', e => { e.preventDefault(); st.q = val(e.target, 'q').trim(); st.typ = val(e.target, 'typ'); st.limit = ''; reload(); });
    bindCards(panel, reload);
    U().moreBar(panel, list, n => { st.limit = n; reload(); });
    await pending(panel, reload, alive);
    // Link z powiadomienia: ?tab=protokoly&p=<rodzaj>.<id> otwiera kartę z pytaniem.
    if (open && /^[a-z]+\.[0-9a-f-]{36}$/.test(open)) setTimeout(() => card(...open.split('.'), reload).catch(e => toast(e.message)), 0);
  }

  const per = x => ({ urzadzenie: ' / urz.', budynek: ' / budynek' })[x.za] || '';
  const payRows = k => k.praca.map(x => `<li><span>${esc(x.osoba)}<span class="muted small"> · ${x.brak ? (x.brak === 'stawka' ? 'brak stawki' : 'brak liczby urządzeń') : esc(`${num(x.ilosc)} × ${pln(x.stawka)}${per(x)}`)}</span></span><b>${esc(pln(x.kwota))}</b></li>`).join('');
  function moneyHtml(k) {
    if (!k) return '';
    if (k.moje) return k.praca.length ? `<h3 class="panel-sub">Twoje wynagrodzenie</h3><ul class="pt-sum">${payRows(k)}</ul>` : '';
    const row = (l, v, cls = '') => `<li${cls ? ` class="${cls}"` : ''}><span>${l}</span><b>${esc(v)}</b></li>`;
    return `<h3 class="panel-sub">Rozliczenie</h3><ul class="pt-sum">
      ${row('Przychód ze zlecenia (netto)', k.przychod == null ? 'nie wpisano' : pln(k.przychod))}${payRows(k)}
      ${k.materialy ? row('Materiały', pln(k.materialy)) : ''}${k.inne ? row('Pozostałe koszty', pln(k.inne)) : ''}${row('Wynik', pln(k.wynik), 'pt-total')}</ul>
      ${k.braki ? '<p class="muted small">Koszt pracy jest niepełny: brakuje stawki albo liczby urządzeń.</p>' : ''}
      ${k.zrodlo === 'finanse' ? '<p class="muted small">Przychód pochodzi z wpisów w Finansach.</p>' : `<button type="button" class="btn btn-secondary btn-sm" id="pt-inc">${k.przychod == null ? 'Wpisz przychód' : 'Zmień przychód'}</button>`}`;
  }
  async function card(kind, id, after = () => {}) {
    const d = await api(`protokoly/${kind}/${id}`), row = (l, v) => v ? `<dt>${l}</dt><dd class="pre-wrap">${esc(v)}</dd>` : '';
    const wait = d.stan === 'czeka', ok = d.stan === 'tak', mayAsk = d.pelny;
    const box = modal(ok ? 'Protokół ' + d.number : wait && mayAsk ? 'Wygenerować protokół?' : 'Zakończone zlecenie', `${wait && !mayAsk ? '<p class="notice">Protokół czeka na decyzję administratora.</p>' : ''}${d.stan === 'nie' ? `<p class="notice notice-off">Bez protokołu${d.kto ? ` – zdecydował(a) ${esc(d.kto)}` : ''}.</p>` : ''}<dl class="kv">${row('Zlecenie', nameOf(d))}${row('Zlecający', U().firm(d.klient) || 'nie podano')}${row('Miejsce', d.miejsce)}${row('Data wykonania', fd(d.data))}
        ${row('Wykonali', d.wykonawcy.join(', '))}${row('Wykonane prace', d.wykonano)}${row('Ilość', d.ilosc ? `${num(d.ilosc.n)} (${d.ilosc.co})` : '')}${row('Uwagi', d.uwagi)}</dl>
      ${moneyHtml(d.kwoty)}
      ${ok ? `<div class="card-actions">${link(pdf(kind, id), d.pelny ? 'Pełny protokół PDF' : 'Protokół PDF', 'btn-primary')}${d.pelny || d.kwoty ? link(pdf(kind, id, 'klient'), 'Wersja dla klienta (bez kwot)') : ''}</div>` : ''}
      ${mayAsk && wait ? `<div class="card-actions">${askBtns({ kind, id })}</div>` : mayAsk && d.stan === 'nie' ? '<div class="card-actions"><button type="button" class="btn btn-secondary" id="pt-yes">Wygeneruj jednak</button></div>' : ''}`);
    const again = () => { after(); setTimeout(() => card(kind, id, after).catch(e => toast(e.message)), 0); };
    bindAsk(box, r => { if (r && r.stan === 'nie') { document.getElementById('modal').hidden = true; after(); } else again(); });
    const yes = box.querySelector('#pt-yes'); if (yes) yes.addEventListener('click', async () => { yes.disabled = true; try { await decide(kind, id, true, true); } catch (e) { toast(e.message); } again(); });
    const b = box.querySelector('#pt-inc');
    if (b) b.addEventListener('click', () => modal('Przychód ze zlecenia', `<p class="muted">${esc([d.number, d.zlecenie].filter(Boolean).join(' · '))}</p>
      ${field('pt-k', 'Kwota netto (zł)', `<input id="pt-k" name="kwota" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.kwoty.przychod ?? '')}">`)}
      <p class="muted small">Kwota służy do protokołu i wyniku zlecenia. Nie tworzy wpisu w Finansach.</p>`,
    { onSubmit: async f => { await api(`protokoly/${kind}/${id}/przychod`, { kwota: val(f, 'kwota') }, 'PUT'); toast('Przychód zapisany.'); after(); setTimeout(() => card(kind, id, after).catch(e => toast(e.message)), 0); } }));
  }

  /** Okno po zakończeniu zlecenia. p = { kind, id, stan, number, decyduje } z odpowiedzi serwera; administrator od razu dostaje pytanie. */
  function done(p, text = '', reload = () => {}) {
    if (!p) return false;
    const lead = text ? `<p>${esc(text)}</p>` : '';
    setTimeout(() => {
      if (p.stan === 'tak') return modal('Zlecenie zakończone', `${lead}<p>Protokół <b>${esc(p.number)}</b> jest gotowy.</p><div class="card-actions">${link(pdf(p.kind, p.id), 'Otwórz protokół PDF', 'btn-primary')}</div>`);
      if (!p.decyduje) return modal('Zlecenie zakończone', `${lead}<p>Praca jest zapisana i doliczona do Twoich zarobków. Administrator dostał informację i zdecyduje o protokole.</p>`);
      const box = modal('Zlecenie zakończone', `${lead}<p>Wygenerować protokół?</p><div class="card-actions">${askBtns(p)}</div><p class="muted small">Pytanie dostali wszyscy administratorzy. Wystarczy jedna odpowiedź.</p>`);
      bindAsk(box, r => { reload(); if (r && r.stan === 'tak') done({ ...p, stan: 'tak', number: r.number }); else document.getElementById('modal').hidden = true; });
    }, 0);
    return true;
  }
  window.MXT_PROTOKOL = { tab, card, done, pdf, pending, status };
})();
