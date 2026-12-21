'use strict';
// Magazyn (materiał powierzony) – zakładka działu Ciepłomierze i podzielniki.
// Zleceniodawca (np. Metrona, Apator Powogaz) → podmagazyny projektów → wydania pracownikom, zwroty, zużycie.
// Pozycje mają oznaczenia zleceniodawcy i nie przechodzą do innego zleceniodawcy ani projektu (pilnuje serwer i baza).
// Widoki: Stany | Wydania i dokumenty | Pozycje | Raport tygodniowy (PDF). Dokumenty: dodawanie ręczne, edycja, usuwanie,
// wczytanie dokumentu z towarem (WZ, protokół przekazania – PDF/skan przez AI, Excel/CSV) – osobno od harmonogramu montaży.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b), has = p => U().has(p);
  const fd = v => U().fd(v), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a);
  const num = n => (Math.round(Number(n || 0) * 1000) / 1000).toLocaleString('pl-PL', { maximumFractionDigits: 3 });
  const td = (label, html, cls) => `<td data-label="${esc(label)}"${cls ? ` class="${cls}"` : ''}>${html}</td>`;
  const ctable = (head, rows, empty) => rows.length ? `<div class="table-wrap"><table class="table table-cards"><thead><tr>${head.map(h => `<th${h.num ? ' class="num"' : ''}>${esc(h.t || h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="empty-inline">${esc(empty)}</p>`;
  const KIND = { PRZ: 'Przyjęcie od zleceniodawcy', WYD: 'Wydanie pracownikowi', ZWR: 'Zwrot od pracownika', ZUZ: 'Zużycie (zamontowano)', ZWZ: 'Zwrot do zleceniodawcy', KOR: 'Korekta stanu' };
  const SHORT = { PRZ: 'Przyjęcie', WYD: 'Wydanie', ZWR: 'Zwrot od pracownika', ZUZ: 'Zużycie', ZWZ: 'Zwrot do zleceniodawcy', KOR: 'Korekta' };
  const KCLS = { PRZ: 'ok', WYD: 'w_toku', ZWR: 'soon', ZUZ: 'ok', ZWZ: 'off', KOR: 'warn' };
  const WORKER = ['WYD', 'ZWR', 'ZUZ'];
  const VIEWS = [['stany', 'Stany'], ['dokumenty', 'Wydania i dokumenty'], ['pozycje', 'Pozycje zleceniodawcy'], ['raport', 'Raport tygodniowy']];
  const st = { k: null, v: 'stany', p: '', rodzaj: '', prac: '', week: null };
  const toB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const monday = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
  const projLabel = p => `${p.number} – ${p.title}`;

  async function tab(body, reload, alive) {
    const zl = await api('d1/mp/zleceniodawcy');
    if (!alive()) return;
    if (!zl.length) {
      body.innerHTML = `<p data-ws-sub>Materiał przekazany przez zleceniodawców pod projekty</p>
        <section class="panel"><p class="empty-inline">Brak zleceniodawców magazynu. Dodaj klienta, który przekazuje materiał (np. Metrona, Apator Powogaz). Jego projekty w dziale będą osobnymi podmagazynami.</p>
        ${has('stock.manage') ? '<button type="button" class="btn btn-primary btn-sm" id="mp-addk">Dodaj zleceniodawcę</button>' : ''}</section>`;
      const a = body.querySelector('#mp-addk'); if (a) a.addEventListener('click', () => addClient(reload));
      return;
    }
    if (!zl.some(z => z.id === st.k)) { st.k = (zl.find(z => z.projekty > 0) || zl[0]).id; st.p = ''; }
    const K = zl.find(z => z.id === st.k), manage = has('stock.manage');
    const projects = await api('d1/mp/projekty?klient=' + st.k);
    if (!alive()) return;
    if (st.p && !projects.some(p => p.id === st.p)) st.p = '';
    body.innerHTML = `<p data-ws-sub>Materiał przekazany przez zleceniodawców – osobny podmagazyn dla każdego projektu</p>
      ${manage ? `<div data-ws-actions hidden><button type="button" class="btn btn-primary btn-sm" data-new="WYD">Wydaj pracownikowi</button><button type="button" class="btn btn-secondary btn-sm" data-new="PRZ">Przyjmij ręcznie</button><button type="button" class="btn btn-secondary btn-sm" id="mp-imp">Wczytaj dokument z towarem</button><button type="button" class="btn btn-secondary btn-sm" id="mp-more">Inne ruchy</button></div>` : ''}
      <div class="mp-head">
        <div class="hs-chips mp-zl" role="group" aria-label="Zleceniodawca">${zl.map(z => `<button type="button" class="hs-chip${z.id === st.k ? ' hs-on' : ''}" data-k="${esc(z.id)}" aria-pressed="${z.id === st.k}" title="${esc(z.name)}">${esc(window.MXT_UI.firm(z.name))} <span class="mp-cnt" title="projekty">${z.projekty}</span></button>`).join('')}${manage ? '<button type="button" class="hs-chip mp-addk" id="mp-addk">+ Zleceniodawca</button>' : ''}</div>
        <div class="seg mp-views" role="tablist" aria-label="Widok">${VIEWS.map(([k, v]) => `<button type="button" class="seg-b${st.v === k ? ' seg-on' : ''}" role="tab" aria-selected="${st.v === k}" data-v="${k}">${v}</button>`).join('')}</div>
      </div>
      <div id="mp-view"></div>`;
    body.querySelectorAll('[data-k]').forEach(b => b.addEventListener('click', () => { st.k = b.dataset.k; st.p = ''; st.prac = ''; reload(); }));
    body.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { st.v = b.dataset.v; reload(); }));
    const ctx = { K, projects, reload, manage };
    const ak = body.querySelector('#mp-addk'); if (ak) ak.addEventListener('click', () => addClient(reload));
    body.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => docForm(b.dataset.new, ctx)));
    const imp = body.querySelector('#mp-imp'); if (imp) imp.addEventListener('click', () => importDoc(ctx));
    const more = body.querySelector('#mp-more');
    if (more) more.addEventListener('click', () => {
      const box = modal('Inne ruchy materiału – ' + K.name, `<div class="mp-kinds">${['ZWR', 'ZUZ', 'ZWZ', 'KOR'].map(k => `<button type="button" class="btn btn-secondary" data-k2="${k}"><b>${esc(SHORT[k])}</b><span class="muted small">${esc({ ZWR: 'pracownik oddaje niezamontowany materiał na magazyn projektu', ZUZ: 'pracownik zamontował materiał – schodzi z jego stanu', ZWZ: 'oddajemy materiał zleceniodawcy (z magazynu projektu)', KOR: 'inwentaryzacja: stan magazynu projektu + albo −' }[k])}</span></button>`).join('')}</div>`);
      box.querySelectorAll('[data-k2]').forEach(b => b.addEventListener('click', () => docForm(b.dataset.k2, ctx)));
    });
    const view = body.querySelector('#mp-view');
    await ({ stany, dokumenty, pozycje, raport }[st.v])(view, ctx, alive);
  }

  // Dodanie zleceniodawcy: wybór z klientów (najpierw ci z projektami w dziale).
  async function addClient(reload) {
    const list = await api('d1/mp/klienci');
    if (!list.length) return toast('Brak klientów do dodania. Dodaj klienta w zakładce Klienci.');
    modal('Dodaj zleceniodawcę', `<p class="muted">Zleceniodawca przekazuje materiał pod swoje projekty. Ma własny katalog pozycji (własne oznaczenia), niedostępny dla innych zleceniodawców.</p>
      ${field('ak-c', 'Klient', `<select id="ak-c" name="c" required><option value="">– wybierz –</option>${list.map(c => `<option value="${esc(c.id)}">${esc(c.name)}${c.projekty ? ` (projekty w dziale: ${c.projekty})` : ''}</option>`).join('')}</select>`)}`,
    { submit: 'Dodaj', onSubmit: async f => { const c = await api('d1/mp/zleceniodawcy', { customer_id: val(f, 'c') }); st.k = c.id; st.v = 'pozycje'; toast(`${c.name} – dodano. Uzupełnij katalog pozycji.`); reload(); } });
  }

  const projSelect = (projects, id, withAll = true) => `<label class="visually-hidden" for="${id}">Projekt</label><select id="${id}" class="select-sm">${withAll ? '<option value="">Wszystkie projekty</option>' : ''}${projects.map(p => `<option value="${esc(p.id)}"${st.p === p.id ? ' selected' : ''}>${esc(projLabel(p))}${p.status === 'anulowany' ? ' (anulowany)' : ''}</option>`).join('')}</select>`;
  const onProj = (box, sel, reload) => box.querySelector(sel).addEventListener('change', e => { st.p = e.target.value; reload(); });

  // ---------- stany ----------
  async function stany(box, { K, projects, reload }, alive) {
    const s = await api('d1/mp/stany?' + qs({ klient: K.id, projekt: st.p }));
    if (!alive()) return;
    const sum = k => s.items.reduce((a, x) => a + x[k], 0);
    const kpi = (l, v, sub, t) => `<div class="rp-kpi${t ? ' rp-' + t : ''}"><span class="rp-kl">${esc(l)}</span><b>${esc(v)}</b>${sub ? `<span class="rp-ks">${esc(sub)}</span>` : ''}</div>`;
    const shown = st.p ? projects.filter(p => p.id === st.p) : projects;
    const cards = shown.map(p => {
      const its = s.items.filter(x => x.project_id === p.id), ws = s.workers.filter(x => x.project_id === p.id && Math.abs(x.ilosc) > 1e-9);
      if (!its.length && st.p !== p.id) return '';
      return `<section class="panel mp-proj"><div class="mp-ph"><h3>${esc(p.number)} <span class="mp-pt">${esc(p.title)}</span></h3>
          <span class="muted small">na magazynie ${esc(num(its.reduce((a, x) => a + x.magazyn, 0)))} · u pracowników ${esc(num(its.reduce((a, x) => a + x.u_pracownikow, 0)))} · zużyto ${esc(num(its.reduce((a, x) => a + x.zuzyto, 0)))}</span></div>
        ${ctable(['Oznaczenie', 'Nazwa', { t: 'Przyjęto', num: 1 }, { t: 'Na magazynie', num: 1 }, { t: 'U pracowników', num: 1 }, { t: 'Zużyto', num: 1 }, { t: 'Zwrot do zlec.', num: 1 }],
          its.map(x => `<tr>${td('Oznaczenie', `<b>${esc(x.symbol)}</b>`)}${td('Nazwa', esc(x.name))}${td('Przyjęto', esc(num(x.przyjeto)) + ' ' + esc(x.unit) + (x.korekty ? `<div class="muted small">korekta ${x.korekty > 0 ? '+' : ''}${esc(num(x.korekty))}</div>` : ''), 'num')}
            ${td('Na magazynie', `<b class="${x.magazyn > 0 ? 'txt-ok' : 'muted'}">${esc(num(x.magazyn))}</b> ${esc(x.unit)}`, 'num')}${td('U pracowników', esc(num(x.u_pracownikow)), 'num')}
            ${td('Zużyto', esc(num(x.zuzyto)), 'num')}${td('Zwrot do zlec.', esc(num(x.zwrot_zl)), 'num')}</tr>`), 'Brak materiału w tym projekcie.')}
        ${ws.length ? `<h4 class="panel-sub">Materiał u pracowników</h4>${ctable(['Pracownik', 'Oznaczenie', 'Nazwa', { t: 'Ma przy sobie', num: 1 }, { t: 'Zamontował', num: 1 }],
          ws.map(w => `<tr>${td('Pracownik', esc(w.worker))}${td('Oznaczenie', esc(w.symbol))}${td('Nazwa', esc(w.name))}${td('Ma przy sobie', `<b>${esc(num(w.ilosc))}</b> ${esc(w.unit)}`, 'num')}${td('Zamontował', esc(num(w.zuzyto)), 'num')}</tr>`), '')}` : ''}
      </section>`;
    }).join('');
    box.innerHTML = `<div class="toolbar">${projSelect(projects, 'mp-p')}</div>
      <section class="rp-kpis">${kpi('Przyjęto', num(sum('przyjeto')), sum('korekty') ? `od zleceniodawcy · korekty ${num(sum('korekty'))}` : 'od zleceniodawcy')}${kpi('Na magazynie', num(sum('magazyn')), 'gotowe do wydania', 'pos')}
        ${kpi('U pracowników', num(sum('u_pracownikow')), 'wydane, niezamontowane', sum('u_pracownikow') > 0 ? 'mid' : '')}${kpi('Zużyto', num(sum('zuzyto')), 'zamontowane')}</section>
      ${cards || `<section class="panel"><p class="empty-inline">${projects.length ? 'Brak ruchów materiału. Zacznij od „Przyjmij ręcznie” albo „Wczytaj dokument z towarem” – przyjęcie od zleceniodawcy pod projekt.' : 'Ten zleceniodawca nie ma projektów w dziale. Dodaj projekt w zakładce Kontrakty.'}</p></section>`}`;
    onProj(box, '#mp-p', reload);
  }

  // ---------- dokumenty ----------
  async function dokumenty(box, ctx, alive) {
    const { K, projects, reload } = ctx;
    const [list, prac] = await Promise.all([api('d1/mp/dokumenty?' + qs({ klient: K.id, projekt: st.p, rodzaj: st.rodzaj, pracownik: st.prac })), api('d1/mp/pracownicy')]);
    if (!alive()) return;
    box.innerHTML = `<div class="toolbar">${projSelect(projects, 'mp-p')}
        <label class="visually-hidden" for="mp-r">Rodzaj</label><select id="mp-r" class="select-sm"><option value="">Wszystkie ruchy</option>${Object.entries(KIND).map(([k, v]) => `<option value="${k}"${st.rodzaj === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <label class="visually-hidden" for="mp-w">Pracownik</label><select id="mp-w" class="select-sm"><option value="">Wszyscy pracownicy</option>${prac.map(w => `<option value="${esc(w.id)}"${st.prac === w.id ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>
      <section class="panel">${ctable(['Numer', 'Data', 'Ruch', 'Projekt', 'Pracownik', { t: 'Pozycje', num: 1 }, { t: 'Ilość', num: 1 }, 'Dok. zleceniodawcy'], list.map(d => `<tr>
        ${td('Numer', `<button type="button" class="linkish" data-o="${esc(d.id)}">${esc(d.number)}</button>${d.status === 'anulowany' ? ' ' + chip('deny', 'anulowany') : ''}`)}${td('Data', esc(fd(d.doc_date)))}
        ${td('Ruch', chip(KCLS[d.kind], SHORT[d.kind]))}${td('Projekt', esc(d.project_number))}${td('Pracownik', esc(d.installer_name || '–'))}
        ${td('Pozycje', esc(d.lines_n), 'num')}${td('Ilość', esc(num(d.qty_sum)), 'num')}${td('Dok. zleceniodawcy', esc(d.ext_no || '–'))}</tr>`), 'Brak dokumentów dla wybranych filtrów.')}</section>`;
    onProj(box, '#mp-p', reload);
    box.querySelector('#mp-r').addEventListener('change', e => { st.rodzaj = e.target.value; reload(); });
    box.querySelector('#mp-w').addEventListener('change', e => { st.prac = e.target.value; reload(); });
    box.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => docCard(b.dataset.o, reload, ctx)));
  }
  async function docCard(id, reload, ctx) {
    const d = await api('d1/mp/dokumenty/' + id);
    const can = has('stock.manage');
    const box = modal(`${d.number} – ${KIND[d.kind]}`, `<p class="muted">${esc(fd(d.doc_date))} · ${esc(window.MXT_UI.firm(d.customer_name))} · projekt ${esc(d.project_number)} ${esc(d.project_title)}${d.installer_name ? ' · pracownik ' + esc(d.installer_name) : ''}${d.ext_no ? ' · dok. zleceniodawcy ' + esc(d.ext_no) : ''}</p>
      ${ctable(['Oznaczenie', 'Nazwa', { t: 'Ilość', num: 1 }], d.lines.map(l => `<tr>${td('Oznaczenie', `<b>${esc(l.symbol)}</b>`)}${td('Nazwa', esc(l.name))}${td('Ilość', `${l.qty > 0 && d.kind === 'KOR' ? '+' : ''}${esc(num(l.qty))} ${esc(l.unit)}`, 'num')}</tr>`), 'Brak pozycji.')}
      ${d.note ? `<p class="muted">${esc(d.note)}</p>` : ''}<p class="muted small">Wystawił: ${esc(d.created_by_name || '–')}${d.updated_at ? ' · zmieniony ' + esc(fd(d.updated_at)) : ''}</p>
      ${d.status === 'anulowany' ? `<p class="notice">Dokument anulowany ${esc(fd(d.cancelled_at))}${d.cancel_reason ? ' – ' + esc(d.cancel_reason) : ''}. Nie liczy się do stanów.</p>` : ''}
      <div class="ap-actions"><a class="btn btn-secondary btn-sm" href="/api/d1/mp/dokumenty/${esc(d.id)}/pdf" target="_blank" rel="noopener">Protokół PDF</a>
        ${d.plik ? `<a class="btn btn-secondary btn-sm" href="/api/d1/mp/odczyt/${esc(d.plik.id)}/plik" target="_blank" rel="noopener">Dokument zleceniodawcy</a>` : ''}
        ${can && d.status !== 'anulowany' ? '<button type="button" class="btn btn-secondary btn-sm" id="mp-edit">Edytuj</button>' : ''}
        ${can ? '<button type="button" class="btn btn-ghost btn-sm txt-danger" id="mp-del">Usuń</button>' : ''}</div>`, { wide: true });
    const eb = box.querySelector('#mp-edit');
    if (eb) eb.addEventListener('click', async () => {
      const c = ctx || { K: { id: d.customer_id, name: d.customer_name }, projects: await api('d1/mp/projekty?klient=' + d.customer_id), reload };
      docForm(d.kind, { ...c, reload }, d);
    });
    const db = box.querySelector('#mp-del');
    if (db) db.addEventListener('click', () => modal('Usuń dokument ' + d.number, `<p>Dokument zostanie <b>trwale usunięty</b>, a stany przeliczą się bez niego. Treść dokumentu zostaje w dzienniku audytu.</p>
      <p class="muted">Nie da się usunąć dokumentu, jeśli stan zszedłby poniżej zera (np. przyjęcia, z którego materiał już wydano) – wtedy popraw ilości przez „Edytuj”.</p>`,
      { submit: 'Usuń dokument', danger: true, cancel: 'Wróć', onSubmit: async () => { await api('d1/mp/dokumenty/' + d.id, null, 'DELETE'); toast(`Dokument ${d.number} usunięty.`); reload(); } }));
  }

  // ---------- formularz ruchu ----------
  // ex – dokument do edycji (te same pola, prefill); bez ex – nowy dokument.
  async function docForm(kind, { K, projects, reload }, ex) {
    const act = projects.filter(p => p.status !== 'anulowany' || (ex && p.id === ex.project_id));
    if (!act.length) return toast('Ten zleceniodawca nie ma aktywnego projektu. Dodaj projekt w zakładce Kontrakty.');
    const [items, prac, s] = await Promise.all([api('d1/mp/pozycje?klient=' + K.id), WORKER.includes(kind) ? api('d1/mp/pracownicy') : [], api('d1/mp/stany?klient=' + K.id)]);
    const its = items.filter(i => i.is_active || (ex && ex.lines.some(l => l.item_id === i.id)));
    if (!its.length) return toast('Brak pozycji w katalogu zleceniodawcy. Dodaj je w widoku „Pozycje zleceniodawcy”.');
    if (WORKER.includes(kind) && !prac.length) return toast('Brak aktywnych pracowników. Dodaj ich w zakładce Pracownicy.');
    const pid0 = ex ? ex.project_id : act.some(p => p.id === st.p) ? st.p : act[0].id;
    // Przy edycji podpowiedź liczy stan bez tego dokumentu (jego ilości wracają do puli).
    const own = (pid, wid, iid) => { if (!ex || pid !== ex.project_id) return 0; const l = ex.lines.find(x => x.item_id === iid); if (!l) return 0;
      if (kind === 'ZWR' || kind === 'ZUZ') return wid === ex.installer_id ? l.qty : 0; return ['WYD', 'ZWZ'].includes(kind) ? l.qty : kind === 'KOR' ? -l.qty : 0; };
    // Dostępna ilość w podpowiedzi: magazyn projektu albo stan pracownika (zwrot, zużycie).
    const avail = (pid, wid, iid) => {
      if (kind === 'PRZ') return null;
      if (kind === 'ZWR' || kind === 'ZUZ') { const w = s.workers.find(x => x.project_id === pid && x.installer_id === wid && x.item_id === iid); return (w ? w.ilosc : 0) + own(pid, wid, iid); }
      const x = s.items.find(y => y.project_id === pid && y.item_id === iid); return (x ? x.magazyn : 0) + own(pid, wid, iid);
    };
    const opts = sel => `<option value="">– wybierz –</option>${its.map(i => `<option value="${esc(i.id)}"${sel === i.id ? ' selected' : ''}>${esc(i.symbol + ' · ' + i.name)}</option>`).join('')}`;
    const line = (i, l) => `<div class="field-row is-line mp-line" data-line="${i}">${field('ml-i' + i, 'Pozycja', `<select id="ml-i${i}" name="item${i}">${opts(l && l.item_id)}</select>`)}
      ${field('ml-q' + i, kind === 'KOR' ? 'Zmiana (+/−)' : 'Ilość', `<input id="ml-q${i}" name="qty${i}" type="number" step="0.001"${kind === 'KOR' ? '' : ' min="0.001"'} inputmode="decimal" value="${l ? esc(l.qty) : ''}">`)}<p class="mp-av muted small" id="ml-a${i}"></p></div>`;
    const pre = ex ? ex.lines : [];
    const hint = { PRZ: 'Materiał od zleceniodawcy trafia na magazyn wybranego projektu.', WYD: 'Wydanie z magazynu projektu. Pracownik może zamontować materiał tylko w tym projekcie.',
      ZWR: 'Pracownik oddaje niezamontowany materiał na magazyn tego samego projektu.', ZUZ: 'Materiał zamontowany – schodzi ze stanu pracownika.',
      ZWZ: 'Zwrot materiału zleceniodawcy z magazynu projektu.', KOR: 'Korekta po inwentaryzacji: wpisz +2 (nadwyżka) albo −1 (brak).' }[kind];
    let n = Math.max(3, pre.length + 1);
    const box = modal((ex ? `Edytuj ${ex.number} – ` : '') + KIND[kind] + ' – ' + K.name, `<p class="muted">${esc(ex ? 'Popraw dane dokumentu. Stany przeliczą się po zapisie; zmiana nie przejdzie, jeśli któryś stan zszedłby poniżej zera.' : hint)}</p>
      <div class="field-row">${field('mf-p', 'Projekt (podmagazyn)', `<select id="mf-p" name="p" required>${act.map(p => `<option value="${esc(p.id)}"${p.id === pid0 ? ' selected' : ''}>${esc(projLabel(p))}</option>`).join('')}</select>`)}
        ${field('mf-d', 'Data', `<input id="mf-d" name="d" type="date" value="${esc(ex ? String(ex.doc_date).slice(0, 10) : today())}" required>`)}</div>
      ${WORKER.includes(kind) ? field('mf-w', 'Pracownik', `<select id="mf-w" name="w" required><option value="">– wybierz –</option>${prac.map(w => `<option value="${esc(w.id)}"${ex && ex.installer_id === w.id ? ' selected' : ''}>${esc(w.name)}</option>`).join('')}</select>`) : ''}
      ${['PRZ', 'ZWZ'].includes(kind) ? field('mf-x', 'Numer dokumentu zleceniodawcy (WZ, protokół)', `<input id="mf-x" name="x" maxlength="60" placeholder="opcjonalnie" value="${esc(ex ? ex.ext_no : '')}">`) : ''}
      <div id="mf-lines">${Array.from({ length: n }, (_, i) => line(i, pre[i])).join('')}</div>
      <button type="button" class="btn btn-ghost btn-sm" id="mf-add">+ Kolejna pozycja</button>
      ${field('mf-n', 'Uwagi', `<input id="mf-n" name="n" maxlength="1000" value="${esc(ex ? ex.note : '')}">`)}`,
    { submit: ex ? 'Zapisz zmiany' : 'Zatwierdź ' + SHORT[kind].toLowerCase(), wide: true, onSubmit: async f => {
      const lines = [];
      for (let i = 0; i < n; i++) { const it = val(f, 'item' + i), q = val(f, 'qty' + i); if (it && q !== '' && q != null) lines.push({ item_id: it, qty: Number(q) }); }
      if (!lines.length) throw new Error('Dodaj co najmniej jedną pozycję z ilością.');
      const body = { project_id: val(f, 'p'), doc_date: val(f, 'd'), installer_id: val(f, 'w') || null, ext_no: val(f, 'x') || '', note: val(f, 'n'), lines };
      if (ex) { const d = await api('d1/mp/dokumenty/' + ex.id, body, 'PATCH'); toast(`Zapisano zmiany w ${d.number}.`); reload(); return; }
      const d = await api('d1/mp/dokumenty', { kind, ...body });
      toast(`Zatwierdzono ${d.number}.`); st.p = d.project_id; reload();
    } });
    const upd = () => {
      const pid = box.querySelector('#mf-p').value, w = box.querySelector('#mf-w'), wid = w ? w.value : null;
      box.querySelectorAll('.mp-line').forEach(l => {
        const i = l.dataset.line, iid = box.querySelector('#ml-i' + i).value, a = box.querySelector('#ml-a' + i);
        const v = iid ? avail(pid, wid, iid) : null, unit = iid ? (its.find(x => x.id === iid) || {}).unit : '';
        a.textContent = v == null ? '' : (kind === 'ZWR' || kind === 'ZUZ') ? (wid ? `u pracownika: ${num(v)} ${unit}` : 'wybierz pracownika') : `na magazynie projektu: ${num(v)} ${unit}`;
      });
    };
    box.querySelector('#mf-lines').addEventListener('change', upd);
    box.querySelector('#mf-p').addEventListener('change', upd);
    const w = box.querySelector('#mf-w'); if (w) w.addEventListener('change', upd);
    box.querySelector('#mf-add').addEventListener('click', () => { box.querySelector('#mf-lines').insertAdjacentHTML('beforeend', line(n)); n++; });
    upd();
  }

  // ---------- wczytanie dokumentu z towarem (WZ, protokół przekazania) ----------
  // Harmonogram montaży to inny dokument – wczytuje się go w zakładce „Harmonogram montaży”.
  async function importDoc(ctx) {
    const { K } = ctx;
    if (!ctx.projects.some(p => p.status !== 'anulowany')) return toast('Ten zleceniodawca nie ma aktywnego projektu. Dodaj projekt w zakładce Kontrakty.');
    const av = await api('d1/mp/dostepnosc').catch(() => ({ ai: false }));
    modal('Wczytaj dokument z towarem – ' + K.name, `<p class="muted">WZ, protokół przekazania materiału albo specyfikacja dostawy od ${esc(K.name.replace(/\.$/, ""))}. Pozycje zobaczysz i poprawisz przed przyjęciem na magazyn.</p>
      <p class="notice mp-sep">To nie jest import harmonogramu. Harmonogram montaży (terminy, budynki) wczytujesz w zakładce „Harmonogram montaży”.</p>
      <label class="fv-drop" for="mi-file"><input id="mi-file" name="file" type="file" accept="application/pdf,image/jpeg,image/png,.xlsx,.csv,text/csv" required>
        <span><b>Wybierz plik</b> – PDF, skan lub zdjęcie (JPG, PNG)${av.ai ? ' – odczyt automatyczny' : ''}, albo Excel / CSV (kolumny: Oznaczenie, Nazwa, Ilość, J.m.)</span></label>
      ${av.ai ? '' : `<p class="muted small">Automatyczny odczyt PDF/skanu jest wyłączony${av.przyczyna ? ' (' + esc(av.przyczyna) + ')' : ''} – plik zostanie dołączony, a pozycje wpiszesz ręcznie. Excel i CSV wczytują się zawsze.</p>`}`,
    { submit: 'Wczytaj', onSubmit: async f => {
      const file = f.elements.file.files[0];
      if (!file) throw new Error('Wybierz plik.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Plik jest za duży (maks. 10 MB).');
      const btn = f.querySelector('[type=submit]'); btn.textContent = 'Odczytuję…';
      const r = await api('d1/mp/odczyt', { klient: K.id, plik: await toB64(file), nazwa: file.name });
      setTimeout(() => importReview(ctx, r), 0);
    } });
  }
  async function importReview(ctx, r) {
    const { K, projects, reload } = ctx;
    const act = projects.filter(p => p.status !== 'anulowany');
    const items = (await api('d1/mp/pozycje?klient=' + K.id)).filter(i => i.is_active);
    const P = r.propozycja || { lines: [], ext_no: '', doc_date: '' };
    const rows = P.lines.length ? P.lines : [{ symbol: '', name: '', unit: 'szt.', qty: null, item_id: null, nowa: true }];
    const pid0 = act.some(p => p.id === st.p) ? st.p : act[0].id;
    const opt = sel => `<option value="">+ nowa pozycja (do katalogu)</option>${items.map(i => `<option value="${esc(i.id)}"${sel === i.id ? ' selected' : ''}>${esc(i.symbol + ' · ' + i.name)}</option>`).join('')}`;
    const row = (x, i) => `<tr class="mp-ir" data-r="${i}">
        ${td('Pozycja w katalogu', `<select class="select-sm" name="it${i}" aria-label="Pozycja w katalogu">${opt(x.item_id)}</select>`)}
        ${td('Oznaczenie', `<input name="sy${i}" maxlength="60" value="${esc(x.symbol)}" aria-label="Oznaczenie"${x.item_id ? ' disabled' : ''}>`)}
        ${td('Nazwa', `<input name="nm${i}" maxlength="200" value="${esc(x.name)}" aria-label="Nazwa"${x.item_id ? ' disabled' : ''}>`)}
        ${td('J.m.', `<input name="un${i}" maxlength="10" value="${esc(x.unit || 'szt.')}" class="mp-un" aria-label="Jednostka"${x.item_id ? ' disabled' : ''}>`)}
        ${td('Ilość', `<input name="qt${i}" type="number" min="0" step="0.001" inputmode="decimal" value="${x.qty == null ? '' : esc(x.qty)}" class="mp-qt" aria-label="Ilość">`, 'num')}
        ${td('', `<button type="button" class="btn btn-ghost btn-sm" data-rm="${i}" aria-label="Usuń wiersz">✕</button>`, 'td-actions')}</tr>`;
    const box = modal('Sprawdź przyjęcie – ' + K.name, `
      ${r.duplikat ? `<p class="notice notice-error">${esc(r.duplikat)}</p>` : ''}
      ${P.ostrzezenie ? `<p class="notice notice-error">${esc(P.ostrzezenie)}</p>` : ''}
      ${r.uwaga ? `<p class="notice">${esc(r.uwaga)}</p>` : ''}
      <p class="muted small">Plik: <a href="/api/d1/mp/odczyt/${esc(r.id)}/plik" target="_blank" rel="noopener">${esc(r.plik)}</a>${r.tryb === 'ai' ? ' · odczytano automatycznie – sprawdź każdą pozycję' : r.tryb === 'arkusz' ? ' · wczytano z arkusza' : ''}${P.wystawca ? ' · wystawca: ' + esc(P.wystawca) : ''}${P.projekt_wskazowka ? ' · dotyczy: ' + esc(P.projekt_wskazowka) : ''}</p>
      ${P.niepewne ? `<p class="muted small">Niepewne: ${esc(P.niepewne)}</p>` : ''}
      <div class="field-row">${field('ir-p', 'Projekt (podmagazyn)', `<select id="ir-p" name="p" required>${act.map(p => `<option value="${esc(p.id)}"${p.id === pid0 ? ' selected' : ''}>${esc(projLabel(p))}</option>`).join('')}</select>`)}
        ${field('ir-d', 'Data przyjęcia', `<input id="ir-d" name="d" type="date" value="${esc(P.doc_date || today())}" required>`)}
        ${field('ir-x', 'Numer dokumentu zleceniodawcy', `<input id="ir-x" name="x" maxlength="60" value="${esc(P.ext_no || '')}">`)}</div>
      <div class="table-wrap"><table class="table table-cards mp-itab"><thead><tr><th>Pozycja w katalogu</th><th>Oznaczenie</th><th>Nazwa</th><th>J.m.</th><th class="num">Ilość</th><th></th></tr></thead>
        <tbody id="ir-rows">${rows.map(row).join('')}</tbody></table></div>
      <button type="button" class="btn btn-ghost btn-sm" id="ir-add">+ Dodaj wiersz</button>
      <p class="muted small" id="ir-sum"></p>
      ${field('ir-n', 'Uwagi', '<input id="ir-n" name="n" maxlength="1000">')}`,
    { submit: 'Przyjmij na magazyn', wide: true, onSubmit: async f => {
      const lines = [], fresh = [];
      box.querySelectorAll('.mp-ir').forEach(tr => {
        const i = tr.dataset.r, it = val(f, 'it' + i), q = val(f, 'qt' + i);
        if (q === '' || q == null || Number(q) === 0) return;
        if (it) lines.push({ item_id: it, qty: Number(q) });
        else fresh.push({ symbol: val(f, 'sy' + i), name: val(f, 'nm' + i), unit: val(f, 'un' + i), qty: Number(q) });
      });
      if (!lines.length && !fresh.length) throw new Error('Wpisz ilość co najmniej jednej pozycji.');
      const d = await api('d1/mp/dokumenty', { kind: 'PRZ', project_id: val(f, 'p'), doc_date: val(f, 'd'), ext_no: val(f, 'x'), note: val(f, 'n'), import_id: r.id, lines, new_items: fresh });
      toast(`Przyjęto ${d.number}${fresh.length ? ` · nowe pozycje w katalogu: ${fresh.length}` : ''}.`); st.p = d.project_id; st.v = 'stany'; reload();
    } });
    let n = rows.length;
    const sum = () => { const t = [...box.querySelectorAll('.mp-ir')]; const nw = t.filter(tr => !tr.querySelector('select').value && tr.querySelector('.mp-qt').value).length;
      box.querySelector('#ir-sum').textContent = `${t.filter(tr => tr.querySelector('.mp-qt').value).length} pozycji z ilością${nw ? ` · ${nw} nowych trafi do katalogu ${K.name}` : ''}`; };
    const tb = box.querySelector('#ir-rows');
    tb.addEventListener('change', e => {
      if (e.target.tagName === 'SELECT') { const tr = e.target.closest('tr'), on = !!e.target.value; tr.querySelectorAll('input:not(.mp-qt)').forEach(i => { i.disabled = on; });
        if (on) { const it = items.find(x => x.id === e.target.value); tr.querySelector(`[name^=sy]`).value = it.symbol; tr.querySelector(`[name^=nm]`).value = it.name; tr.querySelector(`[name^=un]`).value = it.unit; } }
      sum();
    });
    tb.addEventListener('input', sum);
    tb.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { b.closest('tr').remove(); sum(); } });
    box.querySelector('#ir-add').addEventListener('click', () => { tb.insertAdjacentHTML('beforeend', row({ symbol: '', name: '', unit: 'szt.', qty: null, item_id: null }, n)); n++; sum(); });
    sum();
  }

  // ---------- katalog pozycji ----------
  async function pozycje(box, { K, reload, manage }, alive) {
    const list = await api('d1/mp/pozycje?klient=' + K.id);
    if (!alive()) return;
    box.innerHTML = `<div class="toolbar"><p class="muted mp-note">Oznaczenia i nazwy zgodne z dokumentami ${esc(K.name)}. Pozycje tego zleceniodawcy nie są dostępne u innych zleceniodawców.</p>
        ${manage ? '<button type="button" class="btn btn-primary btn-sm" id="mp-ni">Dodaj pozycję</button>' : ''}</div>
      <section class="panel">${ctable(['Oznaczenie', 'Nazwa', 'Jedn.', 'Uwagi', 'Status', ''], list.map(i => `<tr>${td('Oznaczenie', `<b>${esc(i.symbol)}</b>`)}${td('Nazwa', esc(i.name))}${td('Jedn.', esc(i.unit))}
        ${td('Uwagi', esc(i.notes || '–'))}${td('Status', i.is_active ? chip('ok', 'aktywna') : chip('off', 'wycofana'))}${td('', manage ? `<button type="button" class="btn btn-ghost btn-sm" data-e="${esc(i.id)}">Edytuj</button><button type="button" class="btn btn-ghost btn-sm txt-danger" data-del="${esc(i.id)}">Usuń</button>` : '', 'td-actions')}</tr>`),
        'Brak pozycji. Dodaj materiał, który przekazuje zleceniodawca (np. podzielniki, moduły radiowe, plomby), albo wczytaj dokument z towarem – nowe pozycje dodadzą się same.')}</section>
      ${manage && !list.length && !K.dokumenty ? `<p class="muted small">Zleceniodawca dodany przez pomyłkę? <button type="button" class="linkish" id="mp-delk">Usuń ${esc(K.name)} z magazynu</button></p>` : ''}`;
    const ni = box.querySelector('#mp-ni'); if (ni) ni.addEventListener('click', () => itemForm(K, null, reload));
    box.querySelectorAll('[data-e]').forEach(b => b.addEventListener('click', () => itemForm(K, list.find(i => i.id === b.dataset.e), reload)));
    box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { const x = list.find(i => i.id === b.dataset.del);
      modal('Usuń pozycję ' + x.symbol, `<p>Pozycja <b>${esc(x.symbol)} · ${esc(x.name)}</b> zniknie z katalogu ${esc(K.name)}.</p><p class="muted">Pozycji z ruchami na magazynie nie da się usunąć – można ją wycofać (Edytuj → Aktywna).</p>`,
        { submit: 'Usuń pozycję', danger: true, cancel: 'Wróć', onSubmit: async () => { await api('d1/mp/pozycje/' + x.id, null, 'DELETE'); toast('Pozycja usunięta.'); reload(); } }); }));
    const dk = box.querySelector('#mp-delk');
    if (dk) dk.addEventListener('click', () => modal('Usuń zleceniodawcę z magazynu', `<p>${esc(K.name)} zniknie z listy zleceniodawców magazynu. Klient i jego projekty zostają bez zmian.</p>`,
      { submit: 'Usuń z magazynu', danger: true, cancel: 'Wróć', onSubmit: async () => { await api('d1/mp/zleceniodawcy/' + K.id, null, 'DELETE'); st.k = null; toast('Zleceniodawca usunięty z magazynu.'); reload(); } }));
  }
  function itemForm(K, x, reload) {
    modal((x ? 'Edytuj pozycję – ' : 'Nowa pozycja – ') + K.name, `
      <div class="field-row">${field('mi-s', 'Oznaczenie zleceniodawcy', `<input id="mi-s" name="s" maxlength="60" required value="${esc(x ? x.symbol : '')}" placeholder="np. E-ITN 30.51">`)}
        ${field('mi-u', 'Jednostka', `<input id="mi-u" name="u" maxlength="10" value="${esc(x ? x.unit : 'szt.')}">`)}</div>
      ${field('mi-n', 'Nazwa', `<input id="mi-n" name="n" maxlength="200" required value="${esc(x ? x.name : '')}" placeholder="np. Podzielnik kosztów ciepła radiowy">`)}
      ${field('mi-o', 'Uwagi', `<input id="mi-o" name="o" maxlength="500" value="${esc(x ? x.notes : '')}">`)}
      ${x ? `<label class="toggle"><input type="checkbox" name="a"${x.is_active ? ' checked' : ''}> <span>Aktywna (wycofanej pozycji nie ma w nowych dokumentach)</span></label>` : ''}`,
    { submit: x ? 'Zapisz' : 'Dodaj pozycję', onSubmit: async f => {
      const b = { symbol: val(f, 's'), name: val(f, 'n'), unit: val(f, 'u'), notes: val(f, 'o') };
      if (x) { if (b.symbol === x.symbol) delete b.symbol; b.is_active = f.elements.a.checked; await api('d1/mp/pozycje/' + x.id, b, 'PATCH'); toast('Pozycja zapisana.'); }
      else { await api('d1/mp/pozycje', { ...b, customer_id: K.id }); toast('Pozycja dodana.'); }
      reload();
    } });
  }

  // ---------- raport tygodniowy ----------
  async function raport(box, ctx, alive) {
    const { K, projects, reload } = ctx;
    if (!st.week) st.week = monday(today());
    const from = st.week, to = addDays(from, 6), q = qs({ klient: K.id, projekt: st.p, od: from, do: to });
    const r = await api('d1/mp/raport?' + q);
    if (!alive()) return;
    const wyd = r.moves.filter(m => m.kind === 'WYD');
    const byWorker = {};
    wyd.forEach(m => { const k = m.worker + '|' + m.symbol + '|' + m.project_number; (byWorker[k] = byWorker[k] || { ...m, qty: 0 }).qty += m.qty; });
    const agg = Object.values(byWorker).sort((a, b) => (a.worker + a.project_number).localeCompare(b.worker + b.project_number, 'pl'));
    const other = r.moves.filter(m => m.kind !== 'WYD');
    box.innerHTML = `<div class="toolbar mp-week">
        <button type="button" class="btn btn-secondary btn-sm" id="mw-prev" aria-label="Poprzedni tydzień">‹</button>
        <b class="mp-wl">${esc(fd(from))} – ${esc(fd(to))}</b>
        <button type="button" class="btn btn-secondary btn-sm" id="mw-next" aria-label="Następny tydzień">›</button>
        <button type="button" class="btn btn-ghost btn-sm" id="mw-now">Bieżący tydzień</button>
        ${projSelect(projects, 'mp-p')}
        <a class="btn btn-primary btn-sm" href="/api/d1/mp/raport.pdf?${q}" target="_blank" rel="noopener" id="mw-pdf">Pobierz PDF</a></div>
      <section class="panel"><h3 class="panel-sub">Wydania pracownikom${wyd.length ? ` (${wyd.length} poz., razem ${esc(num(wyd.reduce((a, m) => a + m.qty, 0)))})` : ""}</h3>
        ${ctable(['Pracownik', 'Projekt', 'Oznaczenie', 'Nazwa', { t: 'Wydano', num: 1 }], agg.map(m => `<tr>${td('Pracownik', esc(m.worker))}${td('Projekt', esc(m.project_number))}${td('Oznaczenie', `<b>${esc(m.symbol)}</b>`)}${td('Nazwa', esc(m.name))}${td('Wydano', esc(num(m.qty)) + ' ' + esc(m.unit), 'num')}</tr>`), 'W tym tygodniu nie było wydań.')}</section>
      <section class="panel"><h3 class="panel-sub">Wszystkie ruchy w tygodniu</h3>
        ${ctable(['Data', 'Dokument', 'Ruch', 'Projekt', 'Pracownik', 'Oznaczenie', { t: 'Ilość', num: 1 }], r.moves.map(m => `<tr>${td('Data', esc(fd(m.doc_date)))}${td('Dokument', `<button type="button" class="linkish" data-o="${esc(m.doc_id)}">${esc(m.number)}</button>`)}
          ${td('Ruch', chip(KCLS[m.kind], SHORT[m.kind]))}${td('Projekt', esc(m.project_number))}${td('Pracownik', esc(m.worker || '–'))}${td('Oznaczenie', esc(m.symbol))}${td('Ilość', esc(num(m.qty)) + ' ' + esc(m.unit), 'num')}</tr>`), other.length + wyd.length ? '' : 'Brak ruchów w tym tygodniu.')}</section>
      <p class="muted small">PDF zawiera wydania z sumą na pracownika, pozostałe ruchy i stany podmagazynów na koniec tygodnia (${esc(fd(to))}).</p>`;
    box.querySelector('#mw-prev').addEventListener('click', () => { st.week = addDays(st.week, -7); reload(); });
    box.querySelector('#mw-next').addEventListener('click', () => { st.week = addDays(st.week, 7); reload(); });
    box.querySelector('#mw-now').addEventListener('click', () => { st.week = monday(today()); reload(); });
    onProj(box, '#mp-p', reload);
    box.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => docCard(b.dataset.o, reload, ctx)));
  }

  window.MXT_MP = { tab };
})();
