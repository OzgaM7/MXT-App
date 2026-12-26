'use strict';
// „Zleć zadanie Agentowi AI”: okno zlecenia, lista zleceń i podgląd pracy w tle. Tylko konta z pełnymi uprawnieniami.
// Serwer: lib/asystent/zlecenia.js. Karty zmian i potwierdzenia są wspólne z Asystentem (public/pomocnik.js).
(() => {
  const U = () => window.MXT_UI, esc = v => U().esc(v), api = (...a) => U().api(...a), icon = (...a) => U().icon(...a), PL = () => window.MXT_PLAN;
  const ST = { pracuje: ['w_toku', 'Pracuje'], gotowe: ['ok', 'Zakończone'], blad: ['blad', 'Przerwane'], przerwane: ['blad', 'Przerwane'], zatrzymane: ['off', 'Zatrzymane'] };
  const chip = z => { const [c, l] = ST[z.stan] || ST.gotowe; return U().chip(c, l); };
  const kiedy = v => new Date(v).toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const PRZYKLADY = ['Sprawdź, co jest po terminie, i zaplanuj to od nowa', 'Załóż projekt i montaże z załączonej umowy: ', 'Załóż konto nowego montera i ustaw mu stawki: ', 'Przygotuj podsumowanie miesiąca: praca, koszty i zaległości'];

  // Okno zlecenia; `po` = dalszy ciąg wcześniejszego zlecenia.
  function zlec(po) {
    const pliki = [];
    const box = U().modal(po ? 'Zleć dalszy ciąg' : 'Zleć zadanie Agentowi AI', `
      <div class="field"><label for="ag-t">Co ma zrobić?</label><textarea id="ag-t" name="tekst" rows="5" maxlength="6000" placeholder="${po ? 'Napisz, co poprawić albo zrobić dalej' : 'Opisz cel własnymi słowami. Agent sam zbierze dane i wykona kolejne kroki.'}"></textarea></div>
      ${po ? '' : `<div class="ag-ex">${PRZYKLADY.map(p => `<button type="button" class="btn btn-secondary btn-sm" data-ex="${esc(p)}">${esc(p.replace(/:\s$/, '…'))}</button>`).join('')}</div>`}
      <div class="ag-up"><button type="button" class="btn btn-secondary btn-sm" id="ag-clip">${PL().clip}<span>Dodaj plik</span></button><input type="file" id="ag-file" accept="image/*,.pdf,.xlsx,.xlsm,.csv" multiple hidden><span class="pm-files" id="ag-files"></span></div>
      <p class="muted small">Zwykłe zmiany Agent zapisuje od razu. Pieniądze, konta, usuwanie i zmiany z plików czekają na Twoje „Zatwierdź”.</p>
      ${po ? '' : '<p class="small"><button type="button" class="linkish" id="ag-old">Poprzednie zlecenia</button></p>'}`,
    { submit: 'Zleć', onSubmit: async f => {
      const tekst = U().val(f, 'tekst').trim(); if (!tekst && !pliki.length) throw new Error('Napisz, co Agent ma zrobić.');
      const z = await api('pomocnik/zlecenia', { tekst, files: pliki.map(({ nazwa, plik }) => ({ nazwa, plik })), ...(po ? { po } : {}) });
      setTimeout(() => U().go('/agent?z=' + z.id));
    } });
    const $ = s => box.querySelector(s), ta = $('#ag-t'), inp = $('#ag-file');
    const rys = () => { $('#ag-files').innerHTML = pliki.map((f, i) => `<span class="pm-chip">${f.pic ? `<img src="${f.plik}" alt="">` : PL().clip}<span>${esc(f.nazwa)}</span><button type="button" data-rm="${i}" aria-label="Usuń plik ${esc(f.nazwa)}">×</button></span>`).join(''); ta.dispatchEvent(new Event('input', { bubbles: true })); };
    $('#ag-clip').addEventListener('click', () => inp.click());
    inp.addEventListener('change', () => PL().addFiles(inp.files, rys, pliki).then(() => { inp.value = ''; }));
    ta.addEventListener('paste', e => { const l = [...(e.clipboardData ? e.clipboardData.files : [])]; if (l.length) { e.preventDefault(); PL().addFiles(l, rys, pliki); } });
    box.addEventListener('click', e => {
      const x = e.target.closest('[data-ex]'), r = e.target.closest('[data-rm]');
      if (x) { ta.value = x.dataset.ex; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); }
      if (r) { pliki.splice(+r.dataset.rm, 1); rys(); }
    }, { signal: koniecOkna(box) });
    const old = $('#ag-old'); if (old) old.addEventListener('click', () => { $('[data-close]').click(); U().go('/agent'); });
  }
  // Pojemnik okna jest wspólny dla całej aplikacji: nasłuch kończy się razem z tym formularzem.
  function koniecOkna(box) { const c = new AbortController(), f = box.querySelector('form'), m = new MutationObserver(() => { if (!f.isConnected) { m.disconnect(); c.abort(); } }); m.observe(box, { childList: true }); return c.signal; }

  const czeka = z => (z.plany || []).filter(p => p.moze_zatwierdzic).length;
  function zlecenieHtml(z) {
    const trwa = z.stan === 'pracuje', n = czeka(z);
    return `<article class="panel ag" aria-label="Zlecenie"><header class="ag-h"><p class="ag-q">${esc(z.tekst)}</p>${chip(z)}</header>
      <p class="muted small">${esc(kiedy(z.utworzono))}${z.pliki.length ? ' · ' + esc(z.pliki.join(', ')) : ''}</p>
      ${trwa ? `<div class="ag-now" role="status"><span class="pm-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(z.krok)}</span></div><p class="muted small">Możesz zamknąć aplikację. Gdy Agent skończy, dostaniesz powiadomienie. Wylogowanie przerywa pracę.</p>` : ''}
      ${z.wynik ? `<div class="ag-w">${U().pre(z.wynik)}</div>` : ''}
      ${n ? `<h3 class="ag-t">Czeka na Twoją decyzję (${n})</h3>` : ''}${z.plany.filter(p => p.moze_zatwierdzic).map(PL().html).join('')}
      ${z.plany.length > n ? `<h3 class="ag-t">Zmiany w aplikacji</h3>${z.plany.filter(p => !p.moze_zatwierdzic).map(PL().html).join('')}` : ''}
      ${z.kroki.length ? `<details class="att-more ag-log"><summary>Przebieg pracy (${z.kroki.length})</summary><ol>${z.kroki.map(k => `<li><time>${esc(new Date(k.o).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }))}</time> ${esc(k.t)}</li>`).join('')}</ol></details>` : ''}
      <div class="ag-b">${trwa ? '<button type="button" class="btn btn-secondary" data-agstop>Zatrzymaj</button>' : '<button type="button" class="btn btn-secondary" data-agpo>Zleć dalszy ciąg</button>'}</div></article>`;
  }
  async function page(root, path, alive) {
    const id = new URLSearchParams(location.search).get('z');
    const body = U().frame(root, path, 'Agent AI', id ? '' : 'Zadania wykonywane w tle.', `${id ? '<button type="button" class="btn btn-secondary" id="ag-all">Wszystkie zlecenia</button>' : ''}<button type="button" class="btn btn-primary" id="ag-new">Zleć zadanie</button>`);
    root.querySelector('#ag-new').addEventListener('click', () => zlec());
    if (!id) {
      const l = await api('pomocnik/zlecenia'); if (!alive()) return;
      body.innerHTML = l.length ? `<section class="panel"><ul class="att-list">${l.map(z => `<li><button type="button" class="att" data-z="${esc(z.id)}"><span><b class="ag-1">${esc(z.tekst)}</b><small>${esc(kiedy(z.utworzono))}</small></span>${chip(z)}${icon('right', 'ic ic-sm')}</button></li>`).join('')}</ul></section>`
        : '<section class="panel"><p class="empty-inline">Nie ma jeszcze żadnych zleceń.</p></section>';
      body.querySelectorAll('[data-z]').forEach(b => b.addEventListener('click', () => U().go('/agent?z=' + b.dataset.z)));
      return;
    }
    root.querySelector('#ag-all').addEventListener('click', () => U().go('/agent'));
    let z = await api('pomocnik/zlecenia/' + id), timer = null, ost = ''; if (!alive()) return;
    body.innerHTML = '<div id="ag-box"></div>'; const box = body.querySelector('#ag-box'), on = () => box.isConnected;
    // Karta przerysowuje się tylko po zmianie, żeby nie zwijać otwartych szczegółów ani nie gubić kliknięcia.
    const rys = () => { const k = JSON.stringify(z); if (k === ost) return; ost = k; const o = !!box.querySelector('.ag-log[open]'); box.innerHTML = zlecenieHtml(z); if (o) { const d = box.querySelector('.ag-log'); if (d) d.open = true; } };
    const czekaj = () => { clearTimeout(timer); const zyje = z.stan === 'pracuje', opinia = z.plany.some(p => p.stan === 'wykonywany' || (p.zarzad && p.zarzad.stan === 'w_toku')); if (zyje || opinia) timer = setTimeout(odswiez, zyje ? 2500 : 5000); };
    async function odswiez() { if (!on()) return; const n = await api('pomocnik/zlecenia/' + id).catch(() => null); if (!on()) return; if (n && !box.querySelector('.pl footer button:disabled')) { z = n; rys(); } czekaj(); }
    rys(); czekaj();
    PL().bind(box, p => { z = { ...z, plany: z.plany.map(x => x.id === p.id ? p : x) }; delete p.sekrety; if (on()) { rys(); czekaj(); } });
    box.addEventListener('click', async e => {
      if (e.target.closest('[data-agpo]')) return zlec(id);
      const s = e.target.closest('[data-agstop]'); if (!s) return;
      s.disabled = true; s.textContent = 'Zatrzymuję…'; try { await api(`pomocnik/zlecenia/${id}/stop`, {}); } catch (err) { U().toast(err.message); } odswiez();
    });
  }
  window.MXT_AGENT = { zlec };
  window.MXT_MODULES.register('/agent', { title: 'Agent AI', perm: 'chat.use', render: page });
})();
