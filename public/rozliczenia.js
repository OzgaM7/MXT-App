'use strict';
// Rozliczenie projektów – zakładka działu Ciepłomierze i podzielniki (nad „Faktury”).
// Lista: projekty z przychodem netto, kosztami, zyskiem i marżą; wyszukiwanie, status, sortowanie – podsumowanie przelicza się od razu.
// Panel projektu: KPI, koszty wg kategorii (z budżetem), fakturowanie i płatności, wynik w czasie, zestawienie finansowe z dokumentami.
// Liczby z serwera (lib/erp/projekt.js) – te same co w karcie projektu, kontraktach, rentowności i fakturach.
(() => {
  const U = () => window.MXT_UI, B = () => window.MXT_BIZ;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), chip = (a, b) => U().chip(a, b), fd = v => U().fd(v);
  const DEP = 'podzielniki-i-montaze';
  const ST = { oferta: 'Oferta', w_realizacji: 'W realizacji', zakonczony: 'Zakończony', rozliczony: 'Rozliczony', anulowany: 'Anulowany' };
  const ST_CLS = { oferta: 'soon', w_realizacji: 'w_toku', zakonczony: 'ok', rozliczony: 'ok', anulowany: 'off' };
  const pln = n => (Number(n) || 0).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' zł';
  const pct = n => n == null ? '–' : (Math.round(n * 10) / 10).toLocaleString('pl-PL') + '%';
  const tone = m => m == null ? '' : m < 0 ? 'neg' : m < 15 ? 'mid' : 'pos';
  const st = { q: '', status: 'aktywne', sort: 'nowe', sel: null, lf: '', lq: '' };
  const FILT = [['aktywne', 'W realizacji'], ['zakonczone', 'Zakończone i rozliczone'], ['wszystkie', 'Wszystkie']];
  const SORT = [['nowe', 'Najnowsze'], ['zysk', 'Największy zysk'], ['marza', 'Najniższa marża'], ['przychod', 'Największy przychód']];

  async function tab(body, reload, alive) {
    const sp = U().urlParams(); if (sp.get('p')) st.sel = sp.get('p');
    if (st.sel) return panel(body, reload, alive);
    const list = await api('d1/rozliczenie-projektow');
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>Przychód netto, koszty i zysk każdego projektu – liczone na bieżąco z faktur, materiałów i czasu pracy</p>
      <div class="rp-bar">
        <label class="visually-hidden" for="rp-q">Szukaj projektu</label><input id="rp-q" type="search" class="rp-search" placeholder="Szukaj: numer, nazwa, klient" value="${esc(st.q)}" autocomplete="off">
        <div class="hs-chips rp-st" role="group" aria-label="Status">${FILT.map(([k, v]) => `<button type="button" class="hs-chip${st.status === k ? ' hs-on' : ''}" data-st="${k}" aria-pressed="${st.status === k}">${v}</button>`).join('')}</div>
        <label class="visually-hidden" for="rp-sort">Sortuj</label><select id="rp-sort" class="select-sm">${SORT.map(([k, v]) => `<option value="${k}"${st.sort === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      </div>
      <section class="rp-kpis" id="rp-kpis"></section>
      <section class="panel rp-list-p"><div class="rp-list" id="rp-list" role="list"></div></section>`;
    const draw = () => {
      const f = st.q.toLowerCase();
      let rows = list.filter(x => st.status === 'wszystkie' ? true : st.status === 'aktywne' ? ['w_realizacji', 'oferta'].includes(x.status) : ['zakonczony', 'rozliczony'].includes(x.status))
        .filter(x => !f || [x.number, x.title, x.customer_name].join(' ').toLowerCase().includes(f));
      const key = { zysk: x => -x.money.marza, marza: x => x.money.marza_pct == null ? 1e9 : x.money.marza_pct, przychod: x => -x.money.przychod }[st.sort];
      if (key) rows = [...rows].sort((a, b) => key(a) - key(b));
      // Podsumowanie wybranych projektów – przelicza się przy każdej zmianie filtra.
      const sum = k => rows.reduce((s, x) => s + x.money[k], 0), P = sum('przychod'), K = sum('koszt'), Z = P - K;
      body.querySelector('#rp-kpis').innerHTML = kpi('Przychód netto', pln(P), `${rows.length} ${rows.length === 1 ? 'projekt' : 'projektów'}`)
        + kpi('Koszty', pln(K), 'faktury, materiały, robocizna') + kpi('Zysk', pln(Z), '', Z < 0 ? 'neg' : 'pos') + kpi('Marża', P > 0 ? pct(Z / P * 100) : '–', 'zysk / przychód netto', P > 0 ? tone(Z / P * 100) : '');
      const maxAbs = Math.max(1, ...rows.map(x => Math.max(x.money.przychod, x.money.koszt)));
      body.querySelector('#rp-list').innerHTML = rows.length ? rows.map(x => { const m = x.money;
        return `<button type="button" class="rp-row" data-p="${esc(x.id)}" role="listitem">
          <span class="rp-name"><b>${esc(x.number)}</b> <span class="rp-title">${esc(x.title)}</span>
            <span class="rp-sub">${esc(window.MXT_UI.firm(x.customer_name) || 'bez klienta')} · ${chip(ST_CLS[x.status], ST[x.status] || x.status)}${x.value_net ? ` · umowa ${esc(pln(x.value_net))}` : ''}</span></span>
          <span class="rp-num"><span class="rp-l">Przychód</span>${esc(pln(m.przychod))}</span>
          <span class="rp-num"><span class="rp-l">Koszty</span>${esc(pln(m.koszt))}</span>
          <span class="rp-num rp-z ${m.marza < 0 ? 'neg' : 'pos'}"><span class="rp-l">Zysk</span>${esc(pln(m.marza))}</span>
          <span class="rp-m"><span class="rp-mp ${tone(m.marza_pct)}">${esc(pct(m.marza_pct))}</span>
            <span class="rp-bars" aria-hidden="true"><i class="rb-rev" data-w="${Math.round(m.przychod / maxAbs * 100)}"></i><i class="rb-cost" data-w="${Math.round(m.koszt / maxAbs * 100)}"></i></span></span>
        </button>`; }).join('') : `<p class="empty-inline">${list.length ? 'Brak projektów dla wybranych filtrów.' : 'Brak projektów. Projekt (kontrakt) dodasz w zakładce Kontrakty.'}</p>`;
      body.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { st.sel = b.dataset.p; st.lf = ''; st.lq = ''; reload(); }));
    };
    draw();
    const q = body.querySelector('#rp-q');
    q.addEventListener('input', () => { st.q = q.value; draw(); });
    body.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => {
      st.status = b.dataset.st; body.querySelectorAll('[data-st]').forEach(x => { x.classList.toggle('hs-on', x === b); x.setAttribute('aria-pressed', x === b); }); draw(); }));
    body.querySelector('#rp-sort').addEventListener('change', e => { st.sort = e.target.value; draw(); });
  }
  const kpi = (l, v, sub, t) => `<div class="rp-kpi${t ? ' rp-' + t : ''}"><span class="rp-kl">${esc(l)}</span><b>${esc(v)}</b>${sub ? `<span class="rp-ks">${esc(sub)}</span>` : ''}</div>`;

  // ---------- panel rozliczeniowy projektu ----------
  async function panel(body, reload, alive) {
    let d;
    try { d = await api('d1/rozliczenie-projektow/' + st.sel); }
    catch (e) { st.sel = null; U().toast(e.message); return tab(body, reload, alive); }
    if (!alive()) return;
    const m = d.money, C = d.categories, S = d.sources;
    const back = () => { st.sel = null; reload(); };
    // Koszty wg kategorii (z planem z budżetu projektu, jeśli ustawiony).
    const cats = Object.entries(m.cost).filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
    const cmax = Math.max(1, ...cats.map(([k, v]) => Math.max(v, m.plan['koszt:' + k] || 0)));
    const costHtml = cats.length ? `<ul class="rp-cats">${cats.map(([k, v]) => { const plan = m.plan['koszt:' + k];
      return `<li><span class="rp-cl">${esc(C[k] || k)}</span><span class="rp-cb"><i data-w="${Math.round(v / cmax * 100)}"${plan != null && v > plan ? ' class="over"' : ''}></i>${plan != null ? `<s data-l="${Math.round(plan / cmax * 100)}" title="Plan ${esc(pln(plan))}"></s>` : ''}</span>
        <span class="rp-cv">${esc(pln(v))}<span class="muted small"> · ${esc(pct(m.koszt ? v / m.koszt * 100 : 0))}${plan != null ? ` · plan ${esc(pln(plan))}` : ''}</span></span></li>`; }).join('')}</ul>`
      : '<p class="empty-inline">Brak kosztów przypisanych do projektu.</p>';
    // Wynik w czasie: przychody i koszty miesięcznie (z zestawienia).
    const months = {};
    for (const x of d.ledger) { const k = String(x.data).slice(0, 7); const o = months[k] = months[k] || { p: 0, k: 0 }; if (x.typ === 'przychod') o.p += x.kwota; else o.k += x.kwota; }
    const mk = Object.keys(months).sort().slice(-12), mmax = Math.max(1, ...mk.map(k => Math.max(months[k].p, months[k].k)));
    let cum = 0;
    const MON = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
    const timeHtml = mk.length ? `<div class="rp-months">${mk.map(k => { const o = months[k]; cum += o.p - o.k;
      return `<div class="rp-mo" title="${esc(k)}: przychód ${esc(pln(o.p))}, koszty ${esc(pln(o.k))}, wynik narastająco ${esc(pln(cum))}"><span class="rp-mb"><i class="rb-rev" data-h="${Math.round(o.p / mmax * 100)}"></i><i class="rb-cost" data-h="${Math.round(o.k / mmax * 100)}"></i></span>
        <span class="rp-ml">${MON[Number(k.slice(5)) - 1]} ${k.slice(2, 4)}</span><span class="rp-mc ${cum < 0 ? 'neg' : 'pos'}">${esc(Math.round(cum).toLocaleString('pl-PL'))}</span></div>`; }).join('')}</div>
      <p class="legend-row small muted"><span><i class="lg rb-rev"></i>Przychód</span><span><i class="lg rb-cost"></i>Koszty</span><span>pod spodem: wynik narastająco (zł)</span></p>` : '<p class="empty-inline">Brak wpisów.</p>';
    const fvPct = d.value_net > 0 ? Math.min(100, m.zafakturowano / d.value_net * 100) : null, paidPct = m.zafakturowano > 0 ? Math.min(100, m.zaplacono / m.zafakturowano * 100) : null;
    body.innerHTML = `<div class="rp-head">
        <button type="button" class="btn btn-ghost btn-sm" id="rp-back">← Wszystkie projekty</button>
        <div class="rp-ht"><h2>${esc(d.number)} · ${esc(d.title)}</h2>
          <p class="muted">${esc(window.MXT_UI.firm(d.customer_name) || 'bez klienta')} · ${chip(ST_CLS[d.status], ST[d.status] || d.status)}${d.start_date ? ` · ${esc(fd(d.start_date))} – ${esc(fd(d.end_date))}` : ''}${d.manager_name ? ' · kierownik: ' + esc(d.manager_name) : ''}${d.value_net ? ` · wartość umowy <b>${esc(pln(d.value_net))}</b>` : ''}</p></div>
        <div class="rp-acts"><button type="button" class="btn btn-primary btn-sm" id="rp-add">Dodaj przychód / koszt</button><button type="button" class="btn btn-secondary btn-sm" id="rp-imp">Importuj faktury</button>
          <a class="btn btn-secondary btn-sm" href="/api/d1/rozliczenie-projektow/${esc(d.id)}/xlsx" download>Eksport do Excela</a><button type="button" class="btn btn-ghost btn-sm" id="rp-card">Karta projektu</button></div>
      </div>
      <section class="rp-kpis rp-kpis-4">
        ${kpi('Przychód netto', pln(m.przychod), m.faktury ? `${m.faktury} ${m.faktury === 1 ? 'faktura' : 'faktur'} sprzedaży` : 'bez VAT')}
        ${kpi('Koszty', pln(m.koszt), m.budzet_koszt ? `budżet ${pln(m.budzet_koszt)} · ${pct(m.wykorzystanie_budzetu_pct)}` : 'faktury, materiały, robocizna', m.budzet_koszt && m.koszt > m.budzet_koszt ? 'neg' : '')}
        ${kpi('Zysk', pln(m.marza), 'przychód netto − koszty', m.marza < 0 ? 'neg' : 'pos')}
        ${kpi('Marża', pct(m.marza_pct), m.marza_pct == null ? 'brak przychodu' : m.marza_pct < 0 ? 'projekt na minusie' : m.marza_pct < 15 ? 'niska rentowność' : 'rentowny', tone(m.marza_pct))}
      </section>
      <div class="rp-grid">
        <section class="panel"><h3 class="panel-title">Koszty według kategorii</h3>${costHtml}</section>
        <section class="panel"><h3 class="panel-title">Fakturowanie i płatności</h3>
          <dl class="rp-pay">
            <div><dt>Zafakturowano</dt><dd>${esc(pln(m.zafakturowano))}${fvPct != null ? `<span class="rp-prog"><i data-w="${Math.round(fvPct)}"></i></span><span class="muted small">${esc(pct(fvPct))} wartości umowy</span>` : ''}</dd></div>
            <div><dt>Zapłacono</dt><dd>${esc(pln(m.zaplacono))}${paidPct != null ? `<span class="rp-prog rp-prog-ok"><i data-w="${Math.round(paidPct)}"></i></span><span class="muted small">${esc(pct(paidPct))} zafakturowanych</span>` : ''}</dd></div>
            <div><dt>Nieopłacone</dt><dd class="${m.po_terminie ? 'txt-danger' : ''}">${esc(pln(m.nieoplacone))}${m.po_terminie ? `<span class="small"> · po terminie ${esc(pln(m.po_terminie))}</span>` : ''}</dd></div>
            ${d.value_net ? `<div><dt>Do zafakturowania</dt><dd>${esc(pln(m.do_zafakturowania))}</dd></div>` : ''}
          </dl>
          ${d.orders.length ? `<p class="muted small">Zlecenia projektu: ${d.orders.map(o => `${esc({ montaz: 'montaże', serwis: 'serwisy', odczyt: 'odczyty' }[o.type] || o.type)} ${o.done}/${o.n}`).join(' · ')}</p>` : ''}</section>
      </div>
      <section class="panel"><h3 class="panel-title">Wynik w czasie</h3>${timeHtml}</section>
      <section class="panel"><div class="panel-head"><h3 class="panel-title">Zestawienie finansowe</h3>
          <div class="rp-lf"><div class="hs-chips" role="group" aria-label="Rodzaj">${[['', 'Wszystko'], ['przychod', 'Przychody'], ['koszt', 'Koszty']].map(([k, v]) => `<button type="button" class="hs-chip${st.lf === k ? ' hs-on' : ''}" data-lf="${k}" aria-pressed="${st.lf === k}">${v}</button>`).join('')}</div>
          <label class="visually-hidden" for="rp-lq">Szukaj w zestawieniu</label><input id="rp-lq" type="search" class="rp-search rp-search-sm" placeholder="Szukaj" value="${esc(st.lq)}"></div></div>
        <div id="rp-ledger"></div></section>
      ${d.documents.length ? `<section class="panel"><h3 class="panel-title">Dokumenty projektu</h3><ul class="tool-list">${d.documents.map(x => `<li><a class="linkish" href="/api/dokumenty/${esc(x.id)}/plik" target="_blank" rel="noopener">${esc(x.title)}</a> <span class="muted small">${esc(U().fdt(x.created_at))}</span></li>`).join('')}</ul></section>` : ''}`;
    // Zestawienie: filtr i wyszukiwanie przeliczają sumy od razu.
    const drawLedger = () => {
      const f = st.lq.toLowerCase();
      const rows = d.ledger.filter(x => (!st.lf || x.typ === st.lf) && (!f || [x.description, x.invoice_no, x.kontrahent, x.zlecenie, S[x.zrodlo], C[x.kategoria]].join(' ').toLowerCase().includes(f)));
      const sp = rows.filter(x => x.typ === 'przychod').reduce((s, x) => s + x.kwota, 0), sk = rows.filter(x => x.typ === 'koszt').reduce((s, x) => s + x.kwota, 0);
      body.querySelector('#rp-ledger').innerHTML = rows.length ? `<div class="table-wrap"><table class="table rp-lt"><thead><tr><th>Data</th><th>Rodzaj</th><th>Opis</th><th>Dokument</th><th class="num">Kwota netto</th><th>Płatność</th></tr></thead><tbody>
        ${rows.map(x => `<tr><td class="nowrap">${esc(fd(x.data))}</td><td>${chip(x.typ === 'przychod' ? 'ok' : 'warn', S[x.zrodlo] || x.zrodlo)}<div class="muted small">${esc(C[x.kategoria] || x.kategoria)}</div></td>
          <td>${esc(x.description || x.category || '–')}<div class="muted small">${[x.kontrahent, x.zlecenie].filter(Boolean).map(esc).join(' · ')}</div></td>
          <td class="small${x.invoice_no || x.zrodlo === 'magazyn' ? '' : ' rp-na'}">${esc(x.invoice_no || (x.zrodlo === 'magazyn' ? String(x.description || '').split(' · ')[0] : '–'))}${x.invoice_file_id ? ` <a class="linkish" href="/api/faktury/${esc(x.invoice_file_id)}/plik" target="_blank" rel="noopener">PDF</a>` : ''}</td>
          <td class="num ${x.typ === 'przychod' ? 'rp-plus' : 'rp-minus'}">${x.typ === 'przychod' ? '+' : '−'}${esc(pln(x.kwota))}${x.currency && x.currency !== 'PLN' && x.kwota_waluta != null ? `<div class="muted small">${esc(x.kwota_waluta.toLocaleString('pl-PL', { minimumFractionDigits: 2 }))} ${esc(x.currency)}</div>` : ''}</td>
          <td class="small${x.invoice_no ? '' : ' rp-na'}">${!x.invoice_no ? '–' : x.paid_at ? '<span class="txt-ok">zapłacono ' + esc(fd(x.paid_at)) + '</span>' : x.due_date && x.due_date < U().today() ? '<b class="txt-danger">po terminie</b>' : x.due_date ? 'do ' + esc(fd(x.due_date)) : 'nieopłacona'}</td></tr>`).join('')}
        </tbody><tfoot><tr class="tr-total"><td colspan="4"><b>Razem${st.lf || st.lq ? ' (wybrane)' : ''}</b> · przychody ${esc(pln(sp))} · koszty ${esc(pln(sk))}</td><td class="num"><b class="${sp - sk < 0 ? 'txt-danger' : ''}">${esc(pln(sp - sk))}</b></td><td></td></tr></tfoot></table></div>`
        : '<p class="empty-inline">Brak wpisów dla wybranych filtrów. Przypisz faktury i koszty do projektu (lub do jego zleceń), a pojawią się tutaj.</p>';
    };
    drawLedger();
    body.querySelectorAll('[data-lf]').forEach(b => b.addEventListener('click', () => {
      st.lf = b.dataset.lf; body.querySelectorAll('[data-lf]').forEach(x => { x.classList.toggle('hs-on', x === b); x.setAttribute('aria-pressed', x === b); }); drawLedger(); }));
    const lq = body.querySelector('#rp-lq'); lq.addEventListener('input', () => { st.lq = lq.value; drawLedger(); });
    body.querySelector('#rp-back').addEventListener('click', back);
    body.querySelector('#rp-add').addEventListener('click', () => B().financeForm({ department_id: DEP, project_id: d.id }, reload));
    body.querySelector('#rp-imp').addEventListener('click', () => window.MXT_FV.importDialog(DEP, reload, { project_id: d.id, project_label: d.number + ' – ' + d.title }));
    body.querySelector('#rp-card').addEventListener('click', () => window.MXT_PROJEKT && window.MXT_PROJEKT.open(d.id, reload));
  }

  window.MXT_ROZL = { tab, open: id => { st.sel = id; } };
})();
