'use strict';
// ERP – Finanse firmy (wyniki działów, należności z wiekowaniem, zobowiązania, przepływy, eksport dla księgowości, stan integracji)
// oraz Pulpit właściciela (cała firma w wybranym okresie, alerty). Kwota polis NIGDY nie jest przychodem MXT – tylko zysk z marży.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b), has = p => U().has(p);
  const fd = v => U().fd(v), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a);
  const pln = n => n == null ? '–' : U().money(n, 'PLN');
  const pct = v => v == null ? '–' : String(v).replace('.', ',') + '%';
  const { td, ctable } = window.MXT_UI;
  const tile = (l, v, f, tone, link) => `<${link ? `button type="button" data-go="${esc(link)}"` : 'div'} class="hk${tone ? ' hk-' + tone : ''}${link ? ' hk-btn' : ''}"><span class="hk-l">${esc(l)}</span><span class="hk-v">${esc(v)}</span>${f ? `<span class="hk-f">${esc(f)}</span>` : ''}</${link ? 'button' : 'div'}>`;
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => iso(new Date());
  const DEPT = { 'podzielniki-i-montaze': 'Ciepłomierze i podzielniki', 'sprzedaz-czesci-i-eksport': 'Sprzedaż części', ubezpieczenia: 'Ubezpieczenia', '': 'Wspólne' };

  // Zakresy dat: ten miesiąc, poprzedni, kwartał, rok, własny.
  function presets() {
    const n = new Date(), y = n.getFullYear(), m = n.getMonth(), q = Math.floor(m / 3) * 3;
    return { miesiac: ['Ten miesiąc', iso(new Date(y, m, 1)), today()], poprzedni: ['Poprzedni miesiąc', iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
      kwartal: ['Ten kwartał', iso(new Date(y, q, 1)), today()], rok: ['Ten rok', iso(new Date(y, 0, 1)), today()] };
  }
  function periodBar(per, onChange) {
    const P = presets(), active = Object.keys(P).find(k => P[k][1] === per.od && P[k][2] === per.do) || '';
    const html = `<form class="toolbar per-bar" data-per><div class="seg" role="group" aria-label="Okres">${Object.entries(P).map(([k, v]) => `<button type="button" class="seg-b${k === active ? ' seg-on' : ''}" data-pp="${k}"${k === active ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${esc(v[0])}</button>`).join('')}</div>
      <span class="per-f"><label class="small muted" for="per-od">Od</label><input id="per-od" name="od" type="date" class="select-sm" value="${esc(per.od)}" required></span>
      <span class="per-f"><label class="small muted" for="per-do">do</label><input id="per-do" name="do" type="date" class="select-sm" value="${esc(per.do)}" required></span><button type="submit" class="btn btn-secondary btn-sm">Pokaż</button></form>`;
    const bind = root => {
      const f = root.querySelector('[data-per]');
      f.querySelectorAll('[data-pp]').forEach(b => b.addEventListener('click', () => { const p = P[b.dataset.pp]; per.od = p[1]; per.do = p[2]; onChange(); }));
      f.addEventListener('submit', e => { e.preventDefault(); const od = val(f, 'od'), dd = val(f, 'do'); if (od > dd) { toast('Data „od” jest późniejsza niż „do”.'); return; } per.od = od; per.do = dd; onChange(); });
    };
    return { html, bind };
  }
  const deptTable = r => ctable(['Dział', { t: 'Przychody', num: 1 }, { t: 'Koszty', num: 1 }, { t: 'Wynik', num: 1 }, { t: 'Marża', num: 1 }], r.departments.filter(d => window.MXT.depOk(d.department_id) || d.przychod || d.koszt).map(d => `<tr>
      ${td('Dział', esc(window.MXT.depName(d.department_id, d.name)) + (d.department_id === 'ubezpieczenia' ? '<div class="muted small">przychód = zysk z marży polis</div>' : ''))}${td('Przychody', esc(pln(d.przychod)), 'num')}${td('Koszty', esc(pln(d.koszt)), 'num')}
      ${td('Wynik', `<b class="${d.wynik < 0 ? 'txt-danger' : ''}">${esc(pln(d.wynik))}</b>`, 'num')}${td('Marża', esc(pct(d.marza_pct)), 'num')}</tr>`), 'Brak danych.',
    `<tfoot><tr class="tr-total">${td('Dział', '<b>Razem firma</b>')}${td('Przychody', `<b>${esc(pln(r.total.przychod))}</b>`, 'num')}${td('Koszty', `<b>${esc(pln(r.total.koszt))}</b>`, 'num')}${td('Wynik', `<b>${esc(pln(r.total.wynik))}</b>`, 'num')}<td></td></tr></tfoot>`);
  const policyNote = p => `<p class="fin-note">${U().icon('polisy', 'ic ic-sm')}<span>Polisy podpisane w okresie: <b>${p.n}</b> · zysk MXT <b>${esc(pln(p.zysk))}</b> (wliczony do przychodów) · kwota polis <b>${esc(pln(p.kwota))}</b> – wartość u towarzystw, <b>nie jest przychodem MXT</b>.</span></p>`;

  // ======================= Finanse (jeden moduł: dawne Finanse + Finanse firmy) =======================
  // Podsumowanie (wyniki działów), Przychody i koszty (wpisy, faktury), Należności, Zobowiązania, plik dla księgowości.
  const FTABS = [['wyniki', 'Podsumowanie', [['wyniki', 'Wyniki'], ['analizy', 'Analizy'], ['eksport', 'Dla księgowości']]], ['wpisy', 'Przychody i koszty'],
    ['naleznosci', 'Płatności', [['naleznosci', 'Należności'], ['zobowiazania', 'Zobowiązania']]]];
  const FKEYS = FTABS.flatMap(t => (t[2] || [t]).map(v => v[0]));
  let ftab = 'wyniki';
  const per = { od: presets().rok[1], do: today() };

  async function finPage(root, path, alive) {
    const sp = U().urlParams();
    if (FKEYS.includes(sp.get('tab'))) ftab = sp.get('tab');
    const body = U().deptFrame(root, 'Finanse', FTABS, ftab, t => { ftab = t; reload(); });
    const reload = () => U().render(path, root);
    const panel = document.createElement('div'); panel.className = 'mod-body';
    await ({ wyniki, wpisy, naleznosci, zobowiazania, eksport, analizy: (...a) => window.MXT_ETAP4.analizy(...a) }[ftab])(panel, reload, alive);
    if (!alive()) return;
    body.replaceChildren(panel); U().wsHoist(root);
    if (location.search) history.replaceState({}, '', path);
    api('finanse-erp/naleznosci').then(d => U().wsBadge(root, 'naleznosci', d.rows.filter(x => x.days_overdue > 0).length, 'warn')).catch(() => {});
  }
  async function wyniki(body, reload, alive) {
    const r = await api('finanse-erp/wyniki?' + new URLSearchParams(per));
    if (!alive()) return;
    const pb = periodBar(per, reload);
    body.innerHTML = `<p data-ws-sub>${esc(fd(r.od))} – ${esc(fd(r.do))} · przychody wg dat wpisów, koszty z księgi kosztów (materiały, robocizna${window.MXT.hidden('czesci') ? '' : ', koszty sprzedanych części'})</p>${pb.html}
      <section class="fin-kpis">${tile('Przychody', pln(r.total.przychod), 'bez kwot polis')}${tile('Koszty', pln(r.total.koszt))}${tile('Wynik', pln(r.total.wynik), r.total.przychod > 0 ? 'marża ' + pct(Math.round(r.total.wynik / r.total.przychod * 10000) / 100) : '', r.total.wynik < 0 ? 'danger' : '')}</section>
      ${policyNote(r.polisy)}
      <section class="panel"><h2 class="panel-title">Działy</h2>${deptTable(r)}</section>`;
    pb.bind(body);
  }
  const finFilter = { dzial: '', rodzaj: '', status: '', limit: '' };
  async function wpisy(body, reload, alive) {
    const B = window.MXT_BIZ, DEP = B.DEP;
    const list = await api('finanse?' + new URLSearchParams(Object.entries(finFilter).filter(([, v]) => v)));
    if (!alive()) return;
    const sel = (id, name, label, opts) => `<label class="visually-hidden" for="${id}">${label}</label><select id="${id}" name="${name}" class="select-sm">${opts.map(([v, t]) => `<option value="${v}"${finFilter[name] === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    body.innerHTML = `<p data-ws-sub>Faktury sprzedaży, przychody i koszty działów</p>
      <div data-ws-actions hidden><button type="button" class="btn btn-secondary" id="fi-new">Dodaj ręcznie</button><button type="button" class="btn btn-primary" id="fi-imp">Importuj faktury</button></div>
        <form class="toolbar" id="fi-f">
          ${sel('fi-d', 'dzial', 'Dział', [['', 'Wszystkie działy'], ...Object.entries(DEP).filter(([k]) => window.MXT.depOk(k))])}
          ${sel('fi-r', 'rodzaj', 'Rodzaj', [['', 'Przychody i koszty'], ['przychod', 'Przychody'], ['koszt', 'Koszty']])}
          ${sel('fi-s', 'status', 'Płatności', [['', 'Wszystkie'], ['nieoplacone', 'Nieopłacone faktury'], ['po_terminie', 'Po terminie']])}
          <button type="submit" class="btn btn-secondary btn-sm">Filtruj</button></form>
        <section class="panel"><div id="fi-rows"></div></section>`;
    const rows = body.querySelector('#fi-rows'); rows.innerHTML = B.financeRows(list, reload, rows);
    body.querySelector('#fi-new').addEventListener('click', () => B.financeForm({}, reload));
    body.querySelector('#fi-imp').addEventListener('click', () => window.MXT_FV.importDialog(finFilter.dzial || null, reload));
    body.querySelector('#fi-f').addEventListener('submit', e => { e.preventDefault(); const f = e.target; finFilter.dzial = f.elements.dzial.value; finFilter.rodzaj = f.elements.rodzaj.value; finFilter.status = f.elements.status.value; finFilter.limit = ''; reload(); });
    U().moreBar(body, list, n => { finFilter.limit = n; reload(); });
  }
  async function naleznosci(body, reload, alive) {
    const d = await api('finanse-erp/naleznosci');
    if (!alive()) return;
    const B = d.buckets, overdue = d.rows.filter(x => x.days_overdue > 0);
    body.innerHTML = `<p data-ws-sub>${d.rows.length} nieopłaconych faktur sprzedaży na ${esc(pln(d.total))}${overdue.length ? ` · po terminie ${overdue.length}` : ''}</p>
      <section class="fin-kpis">${tile('Bieżące', pln(B.biezace), 'przed terminem')}${tile('1–30 dni', pln(B.d1_30), 'po terminie', B.d1_30 ? 'warn' : '')}${tile('31–60 dni', pln(B.d31_60), '', B.d31_60 ? 'warn' : '')}
        ${tile('61–90 dni', pln(B.d61_90), '', B.d61_90 ? 'danger' : '')}${tile('Ponad 90 dni', pln(B.d90), '', B.d90 ? 'danger' : '')}</section>
      <section class="panel">${ctable(['Faktura', 'Klient', 'Dział', 'Termin', { t: 'Kwota', num: 1 }, ''], d.rows.map(x => `<tr class="${x.days_overdue > 0 ? 'row-deny' : ''}">
        ${td('Faktura', `<b>${esc(x.invoice_no)}</b><div class="muted small">${esc(fd(x.entry_date))} · ${esc(x.description || '')}</div>`)}${td('Klient', esc(window.MXT_UI.firm(x.customer_name) || '–'))}${td('Dział', esc(window.MXT.depName(x.department_id, DEPT[x.department_id || ''] || x.department_id)))}
        ${td('Termin', x.due_date ? `${esc(fd(x.due_date))}${x.days_overdue > 0 ? `<div class="small txt-danger">${x.days_overdue} dni po terminie</div>` : ''}` : '–')}${td('Kwota', esc(pln(x.amount)), 'num')}
        ${td('', `<button type="button" class="btn btn-secondary btn-sm" data-pay="${esc(x.id)}">Oznacz zapłatę</button>`)}</tr>`), 'Brak nieopłaconych faktur sprzedaży.')}</section>`;
    body.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => payForm('finanse', b.dataset.pay, d.rows.find(x => x.id === b.dataset.pay), reload)));
  }
  async function zobowiazania(body, reload, alive) {
    const d = await api('finanse-erp/zobowiazania');
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>${d.rows.length} nieopłaconych na ${esc(pln(d.total))}${d.overdue ? ` · po terminie ${esc(pln(d.overdue))}` : ''}</p>
      <section class="panel">${ctable(['Dokument', 'Kontrahent', 'Termin', { t: 'Kwota', num: 1 }, ''], d.rows.map(x => `<tr class="${x.days_overdue > 0 ? 'row-deny' : ''}">
        ${td('Dokument', `<b>${esc(x.invoice_no || x.number || '–')}</b><div class="muted small">${x.source === 'pz' ? 'dostawa ' + esc(x.number) : 'koszt'} · ${esc(fd(x.entry_date))}</div>`)}${td('Kontrahent', esc(x.counterparty || '–'))}
        ${td('Termin', x.due_date ? `${esc(fd(x.due_date))}${x.days_overdue > 0 ? `<div class="small txt-danger">${x.days_overdue} dni po terminie</div>` : ''}` : '<span class="muted">bez terminu</span>')}${td('Kwota', esc(pln(x.amount)), 'num')}
        ${td('', `<button type="button" class="btn btn-secondary btn-sm" data-pay="${esc(x.id)}" data-src="${esc(x.source)}">Oznacz zapłatę</button>`)}</tr>`), 'Brak nieopłaconych zobowiązań.')}</section>
      <p class="muted small">Zobowiązania to faktury dostawców z przyjęć (PZ) oraz koszty z terminem płatności. Korekty zwrotów sprzedaży są rozliczane z klientem osobno.</p>`;
    body.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', () => payForm(b.dataset.src, b.dataset.pay, d.rows.find(x => x.id === b.dataset.pay), reload)));
  }
  function payForm(source, id, x, after) {
    modal('Zapłata – ' + (x.invoice_no || x.number || ''), `<p>${esc(x.customer_name || x.counterparty || '')} · <b>${esc(pln(x.amount))}</b></p>${field('pay-d', 'Data zapłaty', `<input id="pay-d" name="d" type="date" value="${today()}" required>`)}`,
      { submit: 'Zapisz zapłatę', onSubmit: async f => { await api('finanse-erp/zaplata', { source, id, paid_at: val(f, 'd') }); toast('Zapłata zapisana.'); after(); } });
  }
  async function eksport(body, reload, alive) {
    if (!alive()) return;
    const pb = periodBar(per, reload);
    body.innerHTML = `<p data-ws-sub>Plik dla biura rachunkowego</p>
      <section class="panel"><h2 class="panel-title">Plik dla księgowości (XLSX)</h2>${pb.html}
        <p>Arkusze: sprzedaż (przychody), zakupy (PZ), koszty, polisy (zysk MXT osobno od kwoty polisy) za ${esc(fd(per.od))} – ${esc(fd(per.do))}.</p>
        <a class="btn btn-primary" href="/api/finanse-erp/eksport?${new URLSearchParams(per)}" download>${U().icon('down', 'ic ic-sm')}Pobierz plik dla księgowości</a></section>`;
    pb.bind(body);
  }

  // ======================= wyniki firmy na stronie Start (dawny Pulpit właściciela) =======================
  const own = { od: presets().miesiac[1], do: today() };
  const D1 = '/dzial/podzielniki-i-montaze?tab=', D2 = '/dzial/sprzedaz-czesci-i-eksport?tab=', UB = '/dzial/ubezpieczenia?tab=';
  function ownerHtml(d) {
    const f = d.finance, o = d.ops, rc = d.receivables, py = d.payables, p = d.policies;
    const stat = (label, n, link, tone) => `<li><button type="button" class="ow-stat${n && tone ? ' ow-' + tone : ''}" data-go="${esc(link)}"><span>${esc(label)}</span><b>${esc(n)}</b></button></li>`;
    const group = (name, rows) => `<section class="panel"><h2 class="panel-title">${name}</h2><ul class="ow-stats">${rows.join('')}</ul></section>`;
    return `<div class="sec-head"><h2>Wyniki firmy</h2>${periodBar(own, () => {}).html}</div>
      <section class="fin-kpis">${tile('Przychody', pln(f.total.przychod), 'bez kwot polis', '', '/finanse?tab=wpisy')}${tile('Koszty', pln(f.total.koszt), '', '', '/finanse?tab=wpisy')}${tile('Wynik', pln(f.total.wynik), '', f.total.wynik < 0 ? 'danger' : '', '/finanse?tab=wyniki')}
        ${tile('Należności', pln(rc.razem), rc.po_terminie ? 'po terminie ' + pln(rc.po_terminie) : `${rc.faktury} faktur`, rc.po_terminie ? 'warn' : '', '/finanse?tab=naleznosci')}${tile('Zobowiązania', pln(py.razem), py.po_terminie ? 'po terminie ' + pln(py.po_terminie) : '', py.po_terminie ? 'warn' : '', '/finanse?tab=zobowiazania')}
        ${tile('Wartość magazynu', pln(d.stock.wartosc), `${d.stock.pozycje} pozycji${d.stock.ponizej_minimum ? ' · ' + d.stock.ponizej_minimum + ' poniżej min.' : ''}`, '', '/magazyn?tab=stany')}</section>
      <section class="panel"><h2 class="panel-title">Działy</h2>${deptTable(f)}${p.n || p.podpisane ? `<p class="muted small">Przychód Ubezpieczeń to zysk MXT z marży. Kwota podpisanych polis ${esc(pln(p.kwota))} nie jest przychodem.</p>` : ''}</section>
      <div class="${window.MXT.hidden('czesci') ? 'cols' : 'cols-3'}">
        ${group('Montaże i serwisy', [stat('Projekty w realizacji', o.projekty_aktywne, D1 + 'projekty'), stat('Zlecenia otwarte', o.zlecenia_otwarte, D1 + 'zlecenia'), stat('Po terminie', o.zlecenia_po_terminie, D1 + 'zlecenia', 'danger'),
          stat('Termin w ciągu 3 dni', o.zlecenia_zagrozone, D1 + 'zlecenia', 'warn'), stat('Bez przydziału', o.bez_przydzialu, D1 + 'zlecenia', 'warn'), stat('Wykonane do rozliczenia', o.do_rozliczenia, D1 + 'zlecenia')])}
        ${group('Ubezpieczenia', [stat('Polisy podpisane', p.podpisane, UB + 'polisy'), stat('Zysk MXT', pln(p.zysk), UB + 'pulpit'), stat('Polisy aktywne', p.aktywne, UB + 'polisy'), stat('Kończą się w 30 dni', p.konczy_30, UB + 'odnowienia', 'warn'),
          stat('Przypomnienia do obsłużenia', p.przypomnienia_nowe, UB + 'przypomnienia', 'warn')])}
        ${window.MXT.hidden('czesci') ? '' : group('Części samochodowe', [stat('Zafakturowane zamówienia', d.parts.n, D2 + 'analityka'), stat('Przychód', pln(d.parts.przychod), D2 + 'analityka'), stat('Zamówienia w toku', o.zamowienia_czesci_otwarte, D2 + 'zamowienia'),
          stat('Pozycje poniżej minimum', d.stock.ponizej_minimum, '/magazyn?tab=stany', 'warn')])}
      </div>
      ${d.load.length ? `<section class="panel"><h2 class="panel-title">Zespół w terenie</h2>${ctable(['Pracownik', { t: 'Otwarte zlecenia', num: 1 }, { t: 'Godziny w okresie', num: 1 }, 'Dziś'], d.load.map(u => `<tr>
        ${td('Pracownik', esc(u.name))}${td('Otwarte zlecenia', esc(u.zlecenia), 'num')}${td('Godziny', esc(String(u.godziny).replace('.', ',')), 'num')}${td('Dziś', u.nieobecny ? chip('warn', 'Nieobecny') : chip('ok', 'Dostępny'))}</tr>`), '')}</section>` : ''}`;
  }
  window.MXT_FIN = { ownPeriod: own, ownerHtml, ownerBind: (body, reload) => periodBar(own, reload).bind(body) };

  window.MXT_MODULES.register('/finanse', { title: 'Finanse', perm: 'finance.view', render: finPage });
})();
