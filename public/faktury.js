'use strict';
// Import faktur (PDF, skan, zdjęcie): wybór plików → odczyt (Claude) → sprawdzenie i poprawki → zapis jako wpisy finansowe.
// Nic nie zapisuje się bez zatwierdzenia. Używane w dziale (zakładka „Faktury”) i w module Finanse.
(() => {
  const U = () => window.MXT_UI, B = () => window.MXT_BIZ;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), modal = (...a) => U().modal(...a), field = (...a) => U().field(...a);
  const MAX = 10 * 1024 * 1024;
  const toB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const DEPS = { 'podzielniki-i-montaze': 'Ciepłomierze i podzielniki', 'sprzedaz-czesci-i-eksport': 'Części samochodowe' };

  async function importDialog(dep, after, opts = {}) {
    const av = await api('faktury/dostepnosc').catch(() => ({ ai: false }));
    const deps = Object.entries(DEPS).filter(([k]) => window.MXT.depOk(k));
    const box = modal('Importuj faktury', `
      <p>Wybierz faktury (PDF, skan lub zdjęcie – można kilka naraz). ${av.ai ? 'Dane odczyta AI, a Ty sprawdzisz je przed zapisem.' : 'Automatyczny odczyt jest wyłączony – po wczytaniu uzupełnisz dane ręcznie, plik zostanie dołączony do wpisu.'}</p>
      ${opts.project_label ? `<p class="fv-proj">Faktury zostaną przypisane do projektu <b>${esc(opts.project_label)}</b>.</p>` : ''}
      ${dep ? '' : deps.length < 2 ? `<input type="hidden" name="dep" value="${deps[0][0]}">` : field('fv-dep', 'Dział', `<select id="fv-dep" name="dep">${deps.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>`)}
      <label class="fv-drop" for="fv-files"><input id="fv-files" name="files" type="file" accept="application/pdf,image/jpeg,image/png" multiple required>
        <span class="fv-drop-t"><b>Wybierz pliki</b> albo przeciągnij je tutaj</span><span class="muted small">PDF, JPG, PNG · do 10 MB każdy</span><span class="fv-names muted small"></span></label>
      <p class="fv-progress muted small" hidden></p>`,
    { submit: 'Odczytaj faktury', onSubmit: async f => {
      const files = [...f.elements.files.files];
      if (!files.length) throw new Error('Wybierz co najmniej jeden plik.');
      const big = files.find(x => x.size > MAX); if (big) throw new Error(`Plik „${big.name}” jest większy niż 10 MB.`);
      const department = dep || f.elements.dep.value, prog = f.querySelector('.fv-progress'), out = [];
      prog.hidden = false;
      for (const [i, file] of files.entries()) {
        prog.textContent = `Odczytuję ${i + 1} z ${files.length}: ${file.name}…`;
        try { out.push(await api('faktury/odczyt', { plik: await toB64(file), nazwa: file.name })); }
        catch (e) { out.push({ blad: e.message, plik: file.name }); }
      }
      setTimeout(() => review(out, department, after, opts), 0);
    } });
    const inp = box.querySelector('#fv-files'), names = box.querySelector('.fv-names'), drop = box.querySelector('.fv-drop');
    inp.addEventListener('change', () => { names.textContent = [...inp.files].map(f => f.name).join(', '); });
    ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('fv-over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('fv-over')));
    drop.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) { inp.files = e.dataTransfer.files; inp.dispatchEvent(new Event('change')); } });
  }

  // Karta jednej faktury do sprawdzenia (pola edytowalne, ostrzeżenia, podgląd PDF).
  function card(x, i, projects = [], preset = '') {
    if (x.blad) return `<section class="fv-card fv-err"><b>${esc(x.plik)}</b><p class="txt-danger small">Nie wczytano: ${esc(x.blad)}</p></section>`;
    const p = x.propozycja || { kind: 'koszt', currency: 'PLN' }, n = 'fv' + i;
    const inp = (k, label, attrs = '', v = p[k]) => field(`${n}-${k}`, label, `<input id="${n}-${k}" name="${k}" ${attrs} value="${esc(v == null ? '' : v)}">`);
    const warn = [x.uwaga, p.uwagi].filter(Boolean).join(' ');
    return `<section class="fv-card" data-i="${i}">
      <div class="fv-head"><label class="fv-pick"><input type="checkbox" name="pick" ${p.duplikat ? '' : 'checked'}> <b>${esc(x.plik)}</b></label>
        <span class="fv-mode muted small">${x.tryb === 'ai' ? 'odczyt AI' : 'do uzupełnienia'}</span>${B().pdfLink('/api/faktury/' + x.id + '/plik', 'Podgląd PDF')}</div>
      ${p.duplikat ? `<p class="fv-warn fv-dup">${esc(p.duplikat)} Zaznacz, jeśli mimo to chcesz zapisać.</p>` : ''}
      ${warn ? `<p class="fv-warn">${esc(warn)}</p>` : ''}
      <div class="field-row">
        ${field(`${n}-kind`, 'Rodzaj', `<select id="${n}-kind" name="kind"><option value="przychod"${p.kind === 'przychod' ? ' selected' : ''}>Sprzedaż (przychód)</option><option value="koszt"${p.kind === 'koszt' ? ' selected' : ''}>Koszt (zakup)</option></select>`)}
        ${inp('invoice_no', 'Numer faktury', 'maxlength="60" required')}
        ${inp('entry_date', 'Data wystawienia', 'type="date" required')}</div>
      <div class="field-row">
        ${inp('counterparty', p.kind === 'przychod' ? 'Nabywca' : 'Sprzedawca', 'maxlength="200"')}
        ${inp('counterparty_tax_id', 'NIP', 'maxlength="20" inputmode="numeric"')}</div>
      ${p.customer_name ? `<p class="muted small">Klient w CRM: <b>${esc(window.MXT_UI.firm(p.customer_name))}</b> (dopasowany po NIP)</p>` : ''}
      <div class="field-row">
        ${inp('amount', 'Kwota netto', 'type="number" min="0.01" step="0.01" required inputmode="decimal"')}
        ${inp('amount_gross', 'Brutto', 'type="number" min="0" step="0.01" inputmode="decimal"')}
        ${inp('currency', 'Waluta', 'maxlength="3"', p.currency || 'PLN')}</div>
      <div class="field-row">
        ${inp('due_date', 'Termin płatności', 'type="date"')}
        ${inp('paid_at', 'Zapłacono (data)', 'type="date"')}</div>
      ${inp('description', 'Czego dotyczy', 'maxlength="500"')}
      ${projects.length ? field(`${n}-proj`, 'Projekt (rozliczenie projektu)', `<select id="${n}-proj" name="project_id"><option value="">– bez projektu –</option>${projects.map(pr => `<option value="${esc(pr.id)}"${pr.id === preset ? ' selected' : ''}>${esc(pr.number + ' – ' + pr.title)}</option>`).join('')}</select>`) : ''}
    </section>`;
  }

  async function review(list, dep, after, opts = {}) {
    const ok = list.filter(x => !x.blad).length;
    // Projekty działu (Ciepłomierze i podzielniki) – faktura przypisana do projektu trafia do jego rozliczenia.
    const projects = dep === 'podzielniki-i-montaze' ? (await api('d1/kontrakty').catch(() => [])).filter(p => p.status !== 'anulowany' || p.id === opts.project_id) : [];
    const box = modal(`Sprawdź faktury (${ok})`, `
      <p class="muted">Popraw dane, jeśli trzeba. Zapisane zostaną zaznaczone faktury – w dziale <b>${esc(DEPS[dep] || dep)}</b>, z dołączonym plikiem.</p>
      <div class="fv-list">${list.map((x, i) => card(x, i, projects, opts.project_id || '')).join('')}</div>`,
    { submit: 'Zapisz zaznaczone', wide: true, onSubmit: async f => {
      const cards = [...f.querySelectorAll('.fv-card[data-i]')].filter(c => c.querySelector('[name=pick]').checked);
      if (!cards.length) throw new Error('Zaznacz co najmniej jedną fakturę.');
      let saved = 0; const errs = [];
      for (const c of cards) {
        const x = list[Number(c.dataset.i)], p = x.propozycja || {}, v = k => (c.querySelector(`[name=${k}]`) || {}).value || '';
        const body = { department_id: dep, import_id: x.id, kind: v('kind'), invoice_no: v('invoice_no'), entry_date: v('entry_date'), counterparty: v('counterparty'),
          counterparty_tax_id: v('counterparty_tax_id'), amount: v('amount'), amount_gross: v('amount_gross'), currency: v('currency') || 'PLN', due_date: v('due_date'),
          paid_at: v('paid_at'), description: v('description'), project_id: v('project_id') || opts.project_id || null, category: v('kind') === 'przychod' ? 'faktura' : 'faktura kosztowa',
          customer_id: v('kind') === 'przychod' && p.customer_id && v('counterparty_tax_id') === p.counterparty_tax_id ? p.customer_id : null,
          potwierdz_duplikat: !!p.duplikat };
        try { await api('finanse', body); saved++; c.querySelector('[name=pick]').checked = false; c.classList.add('fv-saved'); }
        catch (e) {
          // Serwer wykrył duplikat, którego nie było przy odczycie – pokaż ostrzeżenie; ponowny zapis zaznaczonej faktury je potwierdza.
          if (e.data && e.data.duplikat && !p.duplikat) {
            p.duplikat = e.message.replace(/ Zapisz ponownie.*$/, ''); x.propozycja = p;
            c.querySelector('.fv-head').insertAdjacentHTML('afterend', `<p class="fv-warn fv-dup">${esc(p.duplikat)} Zapisz ponownie, jeśli to osobna faktura.</p>`);
          }
          errs.push(`${x.plik}: ${e.message}`); c.classList.add('fv-failed');
        }
      }
      if (errs.length) { if (saved && after) after(); throw new Error(`Zapisano ${saved}. Nie zapisano: ` + errs.join(' · ')); }
      toast(saved === 1 ? 'Faktura zapisana.' : `Zapisano faktury: ${saved}.`);
      if (after) after();
    } });
    // Etykieta kontrahenta zmienia się z rodzajem faktury.
    box.querySelectorAll('.fv-card[data-i]').forEach(c => {
      const k = c.querySelector('[name=kind]'), lab = c.querySelector('label[for$="-counterparty"]');
      if (k && lab) k.addEventListener('change', () => { lab.textContent = k.value === 'przychod' ? 'Nabywca' : 'Sprzedawca'; });
    });
  }

  window.MXT_FV = { importDialog };
})();
