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

  // Rejestr: wszystkie zakończone zlecenia, najnowsze na górze. Kliknięcie numeru otwiera kartę.
  async function tab(panel, reload, alive) {
    const adm = U().has('employees.manage'), { td, ctable } = U();
    const list = await api('protokoly?' + new URLSearchParams(Object.entries(st).filter(([, v]) => v)));
    if (!alive()) return;
    panel.innerHTML = `<form class="toolbar" id="pt-f">
        <label class="visually-hidden" for="pt-q">Szukaj</label><input id="pt-q" name="q" class="select-sm" enterkeyhint="search" placeholder="Numer, zlecający, adres" value="${esc(st.q)}">
        <label class="visually-hidden" for="pt-t">Rodzaj</label><select id="pt-t" name="typ" class="select-sm"><option value="">Wszystkie rodzaje</option>${Object.entries(TYP).map(([k, v]) => `<option value="${k}"${st.typ === k ? ' selected' : ''}>${v}</option>`).join('')}</select></form>
      <section class="panel">${ctable(['Protokół', 'Data', 'Zlecenie', 'Zlecający', ...(adm ? [{ t: 'Przychód', num: 1 }] : []), ''], list.map(x => `<tr>
        ${td('Protokół', `<button type="button" class="linkish" data-pt="${esc(x.kind)}/${esc(x.id)}"><b>${esc(x.number || 'Otwórz')}</b></button>`)}${td('Data', esc(fd(x.data)))}
        ${td('Zlecenie', `${esc(TYP[x.typ])}${x.kind === 'odczyt' ? '' : ' · ' + esc(x.zlecenie)}${x.do_odbioru ? ' ' + chip('warn', 'do odbioru') : ''}${x.miejsce ? `<div class="muted small">${esc(x.miejsce)}</div>` : ''}`)}
        ${td('Zlecający', esc(U().firm(x.klient) || '–'))}${adm ? td('Przychód', x.przychod == null ? '<span class="muted">nie wpisano</span>' : esc(pln(x.przychod)), 'num') : ''}
        ${td('', `<a class="btn btn-ghost btn-sm" href="${pdf(x.kind, x.id)}" target="_blank" rel="noopener">PDF</a>`)}</tr>`),
      st.q || st.typ ? 'Brak protokołów dla tych filtrów.' : 'Nie ma jeszcze zakończonych zleceń. Protokół powstaje sam, gdy pracownik zakończy zlecenie.')}</section>`;
    panel.querySelector('#pt-f').addEventListener('submit', e => { e.preventDefault(); st.q = val(e.target, 'q').trim(); st.typ = val(e.target, 'typ'); st.limit = ''; reload(); });
    panel.querySelectorAll('[data-pt]').forEach(b => b.addEventListener('click', () => { const [k, id] = b.dataset.pt.split('/'); card(k, id, reload).catch(e => toast(e.message)); }));
    U().moreBar(panel, list, n => { st.limit = n; reload(); });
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
    const box = modal('Protokół ' + d.number, `<dl class="kv">${row('Zlecenie', TYP[d.typ] + ' · ' + d.zlecenie)}${row('Zlecający', U().firm(d.klient) || 'nie podano')}${row('Miejsce', d.miejsce)}${row('Data wykonania', fd(d.data))}
        ${row('Wykonali', d.wykonawcy.join(', '))}${row('Wykonane prace', d.wykonano)}${row('Ilość', d.ilosc ? `${num(d.ilosc.n)} (${d.ilosc.co})` : '')}${row('Uwagi', d.uwagi)}</dl>
      ${moneyHtml(d.kwoty)}
      <div class="card-actions">${link(pdf(kind, id), d.pelny ? 'Pełny protokół PDF' : 'Protokół PDF', 'btn-primary')}${d.pelny || d.kwoty ? link(pdf(kind, id, 'klient'), 'Wersja dla klienta (bez kwot)') : ''}</div>`);
    const b = box.querySelector('#pt-inc');
    if (b) b.addEventListener('click', () => modal('Przychód ze zlecenia', `<p class="muted">${esc(d.number)} · ${esc(d.zlecenie)}</p>
      ${field('pt-k', 'Kwota netto (zł)', `<input id="pt-k" name="kwota" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(d.kwoty.przychod ?? '')}">`)}
      <p class="muted small">Kwota służy do protokołu i wyniku zlecenia. Nie tworzy wpisu w Finansach.</p>`,
    { onSubmit: async f => { await api(`protokoly/${kind}/${id}/przychod`, { kwota: val(f, 'kwota') }, 'PUT'); toast('Przychód zapisany.'); after(); setTimeout(() => card(kind, id, after).catch(e => toast(e.message)), 0); } }));
  }

  /** Okno po zakończeniu zlecenia: numer i PDF. p = { kind, id, number } z odpowiedzi serwera; false, gdy protokołu jeszcze nie ma. */
  function done(p, text = '') {
    if (!p) return false;
    setTimeout(() => modal('Zlecenie zakończone', `<p>${text ? esc(text) + ' ' : ''}Protokół <b>${esc(p.number)}</b> jest gotowy.</p><div class="card-actions">${link(pdf(p.kind, p.id), 'Otwórz protokół PDF', 'btn-primary')}</div>`), 0);
    return true;
  }
  window.MXT_PROTOKOL = { tab, card, done, pdf };
})();
