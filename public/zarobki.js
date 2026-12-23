'use strict';
// Zarobki: ilość wykonanych prac × stawka z konta. „Moje zarobki” (monter, serwisant) i Zespół → Zarobki (administrator).
// Ten sam widok miesiąca dla obu; stawki osoby są częścią karty osoby w Zespole (ratesForm).
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), chip = (a, b) => U().chip(a, b);
  const fd = v => U().fd(v), field = (...a) => U().field(...a), val = (f, n) => U().val(f, n), modal = (...a) => U().modal(...a);
  const pln = n => n == null ? '–' : U().money(n, 'PLN');
  const num = n => String(Math.round(Number(n || 0) * 100) / 100).replace('.', ',');
  const TYP = { montaz: 'Montaż', serwis: 'Serwis', odczyt: 'Odczyt', inne: 'Inne prace' };
  const st = { m: '', osoba: null };
  const pretty = m => { const s = new Date(m + '-15T12:00:00').toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
  const shift = (m, n) => { const d = new Date(m + '-15T12:00:00'); d.setMonth(d.getMonth() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const cur = () => st.m || U().today().slice(0, 7);

  const monthBar = () => `<div class="za-m"><button type="button" class="btn btn-ghost btn-sm" data-mm="-1" aria-label="Poprzedni miesiąc">${U().icon('left', 'ic ic-sm')}</button>
    <b>${esc(pretty(cur()))}</b><button type="button" class="btn btn-ghost btn-sm" data-mm="1" aria-label="Następny miesiąc"${cur() >= U().today().slice(0, 7) ? ' disabled' : ''}>${U().icon('right', 'ic ic-sm')}</button></div>`;
  const bindMonth = (el, reload) => el.querySelectorAll('[data-mm]').forEach(b => b.addEventListener('click', () => { st.m = shift(cur(), Number(b.dataset.mm)); reload(); }));

  // Ilość × stawka jednej pozycji, np. „24 urz. × 3,50 zł” albo „120 urz. ÷ 2 os. × 3,50 zł”.
  function calc(x) {
    if (x.brak === 'stawka') return '<span class="muted">brak stawki</span>';
    if (x.brak) return '<span class="muted">brak liczby urządzeń</span>';
    const unit = x.typ === 'montaz' && x.za === 'urzadzenie' ? ' urz.' : '';
    const q = x.typ === 'inne' && !x.zadanie ? num(x.ilosc) : `${num(x.razem)}${unit}${x.osob > 1 ? ` ÷ ${x.osob} os.` : ''}`;
    return esc(`${q} × ${pln(x.stawka)}`);
  }
  const tiles = d => `<section class="kpis za-k">${Object.entries(TYP).map(([k, l]) => { const s = d.sumy[k]; return `<div class="kpi kpi-neutral"><span class="muted small">prace: ${esc(s.prace)}</span><span class="kpi-v">${esc(pln(s.kwota))}</span><span class="kpi-l">${l}</span></div>`; }).join('')}</section>`;
  // admin: przyciski poprawiania innych prac; pracownik może wycofać zgłoszenie przed potwierdzeniem.
  function monthHtml(d, admin, q) {
    const { td, ctable } = U(), noRate = [...new Set(d.pozycje.filter(x => x.brak === 'stawka').map(x => TYP[x.typ].toLowerCase()))], noDev = d.pozycje.filter(x => x.brak === 'urzadzenia').length;
    return `<section class="panel za-sum">${q ? `<span class="za-t"><span class="muted small">Dzisiaj</span><b>${esc(pln(q.dzis.kwota))}</b></span>` : ''}<span class="za-t"><span class="muted small">${q ? 'W tym miesiącu' : 'Razem'}</span><b>${esc(pln(d.razem))}</b></span>${d.czeka ? `<span class="muted small">czeka na potwierdzenie: ${esc(pln(d.czeka))}</span>` : ''}</section>
      ${tiles(d)}
      ${noRate.length ? `<p class="notice notice-off">Bez stawki: <b>${esc(noRate.join(', '))}</b>. Te prace nie są doliczone. ${admin ? 'Uzupełnij stawkę w karcie osoby albo w zadaniu.' : 'Stawkę ustala administrator.'}</p>` : ''}
      ${noDev ? `<p class="notice notice-off">Bez liczby urządzeń: <b>${esc(noDev)}</b>. ${admin ? 'Stawka jest za urządzenie, więc te budynki nie są doliczone.' : 'W „Moje montaże” cofnij zgłoszenie budynku i dodaj je ponownie z liczbą urządzeń.'}</p>` : ''}
      <section class="panel">${ctable(['Dzień', 'Praca', 'Szczegóły', { t: 'Ilość × stawka', num: 1 }, { t: 'Kwota', num: 1 }, ''], d.pozycje.map(x => `<tr>
        ${td('Dzień', esc(fd(x.data)))}${td('Praca', `<b>${esc(x.typ === 'inne' ? x.nazwa : TYP[x.typ])}</b>${x.czeka ? ' ' + chip('warn', 'do potwierdzenia') : ''}`)}
        ${td('Szczegóły', esc([x.numer, x.opis].filter(Boolean).join(' · ') || '–') + (x.z.length || x.uwaga ? `<div class="muted small">${esc([x.z.length ? 'razem z: ' + x.z.join(', ') : '', x.uwaga].filter(Boolean).join(' · '))}</div>` : ''))}
        ${td('Ilość × stawka', calc(x), 'num')}${td('Kwota', x.kwota == null ? '–' : esc(pln(x.kwota)), 'num')}
        ${td('', (x.protokol ? `<a class="btn btn-ghost btn-sm" href="/api/protokoly/${esc(x.protokol)}/pdf" target="_blank" rel="noopener">Protokół</a>` : '') + (x.zadanie ? (admin ? `<button type="button" class="btn btn-ghost btn-sm" data-ztask="${esc(x.id)}">Edytuj</button>` : '') : x.typ !== 'inne' ? (admin ? `<button type="button" class="btn btn-ghost btn-sm" data-zkto="${esc(x.id)}">Kto wykonał</button>` : '') : admin ? `<button type="button" class="btn btn-ghost btn-sm" data-zed="${esc(x.id)}">${x.czeka ? 'Sprawdź' : 'Edytuj'}</button>` : x.czeka ? `<button type="button" class="btn btn-ghost btn-sm" data-zdel="${esc(x.id)}">Wycofaj</button>` : ''), 'td-actions')}</tr>`), 'Brak wykonanych prac w tym miesiącu.')}</section>`;
  }

  // Dziś i w tym miesiącu: pasek na ekranach pracownika. stripHtml rezerwuje miejsce, strip wpisuje kwoty (bez zasięgu pasek znika).
  const tile = (l, v) => `<span class="za-t"><span class="muted small">${l}</span><b>${esc(pln(v.kwota))}</b><span class="muted small">prace: ${esc(v.prace)}</span></span>`;
  const stripHtml = off => off || !U().has('earnings.own') ? '' : '<button type="button" class="za-strip" id="za-strip" aria-label="Moje zarobki"><span class="za-t"><span class="muted small">Dzisiaj</span><b>…</b></span><span class="za-t"><span class="muted small">W tym miesiącu</span><b>…</b></span></button>';
  async function strip(root) {
    const el = root.querySelector('#za-strip'); if (!el) return;
    el.addEventListener('click', () => U().go('/moje-zarobki'));
    try { const d = await api('zarobki/moje/skrot'); el.innerHTML = tile('Dzisiaj', d.dzis) + tile('W tym miesiącu', d.miesiac); } catch (e) { el.remove(); }
  }

  // Kto wykonał pracę: przydzieleni są zaznaczeni, resztę dodaje się z rozwijanej listy. Ten sam wybór w „Moje montaże”, protokole serwisu i Zarobkach.
  function whoHtml(people, label) {
    const row = p => `<label class="toggle"><input type="checkbox" name="kto" value="${esc(p.id)}"${p.on ? ' checked' : ''}> <span>${esc(p.name)}</span></label>`, on = people.filter(p => p.on), rest = people.filter(p => !p.on);
    return `<fieldset class="checks za-kto"><legend class="flabel">${esc(label)}</legend>${on.map(row).join('')}
      ${rest.length ? `<details><summary>${on.length ? 'Dodaj inną osobę' : 'Wybierz osoby'}</summary>${rest.map(row).join('')}</details>` : ''}<p class="muted small">Zaznacz tylko tych, którzy tu pracowali. Od tego zależą zarobki.</p></fieldset>`;
  }
  function whoRead(f) {
    const v = [...f.querySelectorAll('[name="kto"]:checked')].map(i => i.value);
    if (!v.length) throw new Error('Zaznacz, kto wykonał pracę.');
    return v;
  }

  // Inna praca: rodzaj z listy stawek osoby albo wpisany ręcznie, stawka do zmiany.
  function jobForm({ title, inne = [], job = null, submit, note = '', minDay = '', send, remove }) {
    const j = job || { ilosc: 1, data: U().today(), stawka: '', nazwa: '', opis: '' };
    const box = modal(title, `
      ${field('zj-n', 'Rodzaj pracy', `<input id="zj-n" name="nazwa" required maxlength="120" list="zj-l" autocomplete="off" value="${esc(j.nazwa)}" placeholder="np. Demontaż"><datalist id="zj-l">${inne.map(x => `<option value="${esc(x.nazwa)}">`).join('')}</datalist>`)}
      <div class="field-row">${field('zj-i', 'Ilość', `<input id="zj-i" name="ilosc" type="number" min="0.01" step="0.01" required inputmode="decimal" value="${esc(j.ilosc)}">`)}
        ${field('zj-s', 'Stawka (zł)', `<input id="zj-s" name="stawka" type="number" min="0" step="0.01" required inputmode="decimal" value="${esc(j.stawka)}">`)}
        ${field('zj-d', 'Dzień', `<input id="zj-d" name="data" type="date" required max="${U().today()}"${minDay ? ` min="${minDay}"` : ''} value="${esc(j.data)}">`)}</div>
      ${field('zj-o', 'Opis (opcjonalnie)', `<input id="zj-o" name="opis" maxlength="500" value="${esc(j.opis || '')}">`)}
      <p class="za-calc" id="zj-k"></p>${note ? `<p class="muted small">${esc(note)}</p>` : ''}${remove ? `<div class="ap-actions"><button type="button" class="btn btn-ghost btn-sm txt-danger" id="zj-x">${esc(remove.label)}</button></div>` : ''}`,
    { submit, onSubmit: async f => { await send({ nazwa: val(f, 'nazwa'), ilosc: val(f, 'ilosc'), stawka: val(f, 'stawka'), data: val(f, 'data'), opis: val(f, 'opis') }); } });
    const q = s => box.querySelector(s), sum = () => { const k = Number(q('#zj-i').value) * Number(q('#zj-s').value); q('#zj-k').textContent = q('#zj-s').value && k >= 0 ? 'Kwota: ' + pln(k) : ''; };
    q('#zj-n').addEventListener('input', () => { const x = inne.find(i => i.nazwa.toLowerCase() === q('#zj-n').value.trim().toLowerCase()); if (x) q('#zj-s').value = x.stawka; sum(); });
    ['#zj-i', '#zj-s'].forEach(s => q(s).addEventListener('input', sum)); sum();
    if (remove) q('#zj-x').addEventListener('click', async () => { try { await remove.run(); document.getElementById('modal').hidden = true; } catch (e) { toast(e.message); } });
  }
  const adminJob = (job, inne, reload) => jobForm({ title: job.czeka ? 'Praca do potwierdzenia' : 'Edytuj pracę', job, inne, submit: job.czeka ? 'Potwierdź' : 'Zapisz',
    send: async b => { await api('zarobki/prace/' + job.id, b, 'PUT'); toast(job.czeka ? 'Praca potwierdzona.' : 'Zapisano.'); reload(); },
    remove: { label: job.czeka ? 'Odrzuć' : 'Usuń', run: async () => { await api('zarobki/prace/' + job.id, null, 'DELETE'); toast(job.czeka ? 'Praca odrzucona.' : 'Usunięto.'); reload(); } } });

  // ---------- pracownik ----------
  async function mine(root, path, alive) {
    const body = U().frame(root, path, 'Moje zarobki', 'Wykonane prace × Twoja stawka.', '<button type="button" class="btn btn-secondary" id="za-new">Zgłoś inną pracę</button>');
    const reload = () => U().render(path, root), now = cur() === U().today().slice(0, 7), [d, q] = await Promise.all([api('zarobki/moje?miesiac=' + cur()), now ? api('zarobki/moje/skrot') : null]);
    if (!alive()) return;
    const s = d.stawki || {}, own = [s.montaz && `montaż ${pln(s.montaz.kwota)} za ${s.montaz.za === 'urzadzenie' ? 'urządzenie' : 'budynek'}`, s.serwis != null && `serwis ${pln(s.serwis)}`, s.odczyt != null && `odczyt ${pln(s.odczyt)}`, ...(s.inne || []).map(x => `${x.nazwa} ${pln(x.stawka)}`)].filter(Boolean);
    body.innerHTML = `${monthBar()}${monthHtml(d, false, q)}<p class="muted small">${own.length ? 'Twoje stawki: ' + esc(own.join(' · ')) + '.' : 'Nie masz jeszcze ustalonych stawek.'} Kwoty są wyliczeniem z aplikacji, a nie paskiem wypłaty.</p>`;
    bindMonth(body, reload);
    root.querySelector('#za-new').addEventListener('click', () => jobForm({ title: 'Zgłoś inną pracę', inne: s.inne || [], submit: 'Zgłoś', minDay: U().dayPlus(-d.back_days), note: 'Praca doliczy się do zarobków, gdy potwierdzi ją administrator.',
      send: async b => { await api('zarobki/moje/prace', b); toast('Zgłoszono do potwierdzenia.'); st.m = b.data.slice(0, 7); reload(); } }));
    body.querySelectorAll('[data-zdel]').forEach(b => b.addEventListener('click', async () => { try { await api('zarobki/moje/prace/' + b.dataset.zdel, null, 'DELETE'); toast('Zgłoszenie wycofane.'); reload(); } catch (e) { toast(e.message); } }));
  }

  // ---------- administrator: Zespół → Zarobki ----------
  async function team(body, reload, alive) {
    if (st.osoba) return one(body, reload, alive);
    const { td, ctable } = U(), d = await api('zarobki?miesiac=' + cur());
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>${esc(pretty(d.miesiac))} · razem ${esc(pln(d.razem))}</p>${monthBar()}
      ${d.do_potwierdzenia.length ? `<section class="panel"><h2 class="panel-title">Do potwierdzenia (${d.do_potwierdzenia.length})</h2><ul class="za-w">${d.do_potwierdzenia.map(x => `<li><span><b>${esc(x.name)}</b> · ${esc(x.nazwa)}<br><span class="muted small">${esc(fd(x.data))} · ${esc(num(x.ilosc))} × ${esc(pln(x.stawka))} = ${esc(pln(x.ilosc * x.stawka))}${x.opis ? ' · ' + esc(x.opis) : ''}</span></span><button type="button" class="btn btn-secondary btn-sm" data-zw="${esc(x.id)}">Sprawdź</button></li>`).join('')}</ul></section>` : ''}
      <section class="panel">${ctable(['Osoba', ...Object.values(TYP).map(t => ({ t, num: 1 })), { t: 'Razem', num: 1 }], d.rows.map(x => `<tr>
        ${td('Osoba', `<button type="button" class="linkish" data-zo="${esc(x.id)}"><b>${esc(x.name)}</b></button>${!x.ma_stawki ? ' ' + chip('warn', 'brak stawek') : x.braki ? ' ' + chip('warn', 'niepełne dane') : ''}`)}
        ${Object.entries(TYP).map(([k, l]) => td(l, x.sumy[k].prace ? `${esc(pln(x.sumy[k].kwota))}<div class="muted small">prace: ${esc(x.sumy[k].prace)}</div>` : '–', 'num')).join('')}${td('Razem', `<b>${esc(pln(x.razem))}</b>`, 'num')}</tr>`), 'Brak osób z funkcją Monter lub Serwisant.')}</section>
      <section class="panel za-set">${field('za-p', 'Gdy pracę wykonało kilka osób', `<select id="za-p"><option value="rowno"${d.podzial === 'rowno' ? ' selected' : ''}>podziel po równo</option><option value="calosc"${d.podzial === 'calosc' ? ' selected' : ''}>licz każdej osobie w całości</option></select>`)}
        <p class="muted small">Zmiana przelicza wszystkie miesiące. Stawki ustawiasz w karcie osoby: Pracownicy → nazwisko.</p></section>`;
    bindMonth(body, reload);
    body.querySelectorAll('[data-zo]').forEach(b => b.addEventListener('click', () => { st.osoba = b.dataset.zo; reload(); }));
    body.querySelectorAll('[data-zw]').forEach(b => b.addEventListener('click', () => adminJob({ ...d.do_potwierdzenia.find(x => x.id === b.dataset.zw), czeka: true }, [], reload)));
    body.querySelector('#za-p').addEventListener('change', async e => { try { await api('zarobki/ustawienia', { podzial: e.target.value }, 'PUT'); toast('Zapisano.'); reload(); } catch (x) { toast(x.message); } });
  }
  async function one(body, reload, alive) {
    const id = st.osoba, d = await api(`zarobki/osoba/${id}?miesiac=${cur()}`), inne = (d.stawki || {}).inne || [];
    if (!alive()) return;
    body.innerHTML = `<p data-ws-sub>${esc(d.osoba.name)}</p><div data-ws-actions hidden><button type="button" class="btn btn-secondary" id="za-r">Stawki</button><button type="button" class="btn btn-primary" id="za-add">Dodaj inną pracę</button></div>
      <button type="button" class="btn btn-ghost btn-sm za-back" id="za-b">${U().icon('left', 'ic ic-sm')} Wszyscy</button>${monthBar()}${monthHtml(d, true)}`;
    bindMonth(body, reload);
    body.querySelector('#za-b').addEventListener('click', () => { st.osoba = null; reload(); });
    body.querySelector('#za-r').addEventListener('click', () => { const box = modal('Stawki: ' + d.osoba.name, '<div id="zr"></div>', { onSubmit: async () => { await rf.save(id); toast('Stawki zapisane.'); reload(); } }); const rf = ratesForm(box.querySelector('#zr'), id); });
    body.querySelector('#za-add').addEventListener('click', () => jobForm({ title: 'Inna praca: ' + d.osoba.name, inne, submit: 'Dodaj', send: async b => { await api(`zarobki/osoba/${id}/prace`, b); toast('Praca dodana.'); st.m = b.data.slice(0, 7); reload(); } }));
    body.querySelectorAll('[data-ztask]').forEach(b => b.addEventListener('click', async () => { try { U().taskForm(await api('tasks/' + b.dataset.ztask), reload); } catch (e) { toast(e.message); } }));
    body.querySelectorAll('[data-zkto]').forEach(b => b.addEventListener('click', () => {
      const x = d.pozycje.find(p => p.id === b.dataset.zkto), ids = new Set(x.osoby), names = new Map([[id, d.osoba.name], ...x.osoby.filter(i => i !== d.osoba.id).map((i, n) => [i, x.z[n]])]);
      const all = [...x.osoby.filter(i => !d.ludzie.some(p => p.id === i)).map(i => ({ id: i, name: names.get(i) || d.osoba.name })), ...d.ludzie].map(p => ({ ...p, on: ids.has(p.id) }));
      modal('Kto wykonał: ' + TYP[x.typ].toLowerCase(), `<p class="muted">${esc([fd(x.data), x.numer, x.opis].filter(Boolean).join(' · '))}</p>${whoHtml(all, 'Osoby')}`,
        { onSubmit: async f => { await api('zarobki/kto/' + x.id, { osoby: whoRead(f) }, 'PUT'); toast('Zapisano.'); reload(); } });
    }));
    body.querySelectorAll('[data-zed]').forEach(b => b.addEventListener('click', () => adminJob(d.pozycje.find(x => x.id === b.dataset.zed), inne, reload)));
  }

  // ---------- stawki osoby (karta osoby i Zespół → Zarobki) ----------
  /** Pola stawek w elemencie el; save(id) zapisuje tylko zmienione. id = null: nowa osoba. */
  function ratesForm(el, id) {
    let seen = null, before = null, ready = false;
    const inp = (i, l, v) => field(i, l, `<input id="${i}" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0,00" value="${esc(v ?? '')}">`);
    const row = (n = '', s = '') => `<div class="za-row"><input type="text" class="za-n" maxlength="120" aria-label="Nazwa innej pracy" placeholder="np. Demontaż" value="${esc(n)}"><input type="number" class="za-s" min="0" step="0.01" inputmode="decimal" aria-label="Stawka w zł" placeholder="zł" value="${esc(s)}"><button type="button" class="btn btn-ghost btn-sm" data-zrm aria-label="Usuń tę pracę">✕</button></div>`;
    const read = () => ({ montaz: el.querySelector('#zr-m').value, montaz_za: el.querySelector('#zr-z').value, serwis: el.querySelector('#zr-s').value, odczyt: el.querySelector('#zr-o').value,
      inne: [...el.querySelectorAll('.za-row')].map(r => ({ nazwa: r.querySelector('.za-n').value.trim(), stawka: r.querySelector('.za-s').value })).filter(x => x.nazwa || x.stawka) });
    function draw(d) {
      const v = (d.wersje || []).at(-1) || {}, had = !!(d.wersje || []).length; seen = d.updated_at || null;
      el.innerHTML = `<h3 class="panel-sub">Stawki za wykonane prace (zł)</h3>
        <div class="field-row">${inp('zr-m', 'Montaż', v.montaz && v.montaz.kwota)}${field('zr-z', 'Montaż liczony za', `<select id="zr-z"><option value="budynek">budynek</option><option value="urzadzenie"${v.montaz && v.montaz.za === 'urzadzenie' ? ' selected' : ''}>urządzenie</option></select>`)}${inp('zr-s', 'Serwis (za zlecenie)', v.serwis)}${inp('zr-o', 'Odczyt (za wykonany)', v.odczyt)}</div>
        <p class="flabel">Inne prace</p><div id="zr-i">${(v.inne || []).map(x => row(x.nazwa, x.stawka)).join('')}</div>
        <button type="button" class="btn btn-ghost btn-sm" id="zr-add">+ Dodaj inną pracę</button>
        ${had ? `<div class="za-od">${field('zr-d', 'Zmiana stawek obowiązuje od', `<input id="zr-d" type="date" value="${U().today()}">`)}<p class="muted small">Wcześniejsze prace zostają po poprzednich stawkach. Puste pole: od początku, z przeliczeniem wszystkich prac.</p></div>` : ''}`;
      el.querySelector('#zr-add').addEventListener('click', () => { el.querySelector('#zr-i').insertAdjacentHTML('beforeend', row()); el.querySelector('.za-row:last-child .za-n').focus(); });
      el.querySelector('#zr-i').addEventListener('click', e => { const b = e.target.closest('[data-zrm]'); if (b) b.closest('.za-row').remove(); });
      before = JSON.stringify(read()); ready = true;
    }
    if (!id) draw({}); else {
      el.innerHTML = '<p class="muted small">Wczytywanie stawek…</p>';
      api('zarobki/stawki/' + id).then(draw).catch(e => { el.innerHTML = `<p class="muted small">Stawki: ${esc(e.message)}</p>`; });
    }
    return { async save(pid) {
      if (!ready || !el.isConnected) return;
      const b = read(), d = el.querySelector('#zr-d');
      if (JSON.stringify(b) === before) return;
      if (b.inne.some(x => !x.nazwa || x.stawka === '')) throw new Error('Inne prace: podaj nazwę i stawkę.');
      const r = await api('zarobki/stawki/' + pid, { ...b, od: d ? d.value : '', updated_at: seen }, 'PUT');
      seen = r.updated_at; before = JSON.stringify(read());
    } };
  }

  window.MXT_ZAROBKI = { team, ratesForm, whoHtml, whoRead, strip, stripHtml };
  window.MXT_MODULES.register('/moje-zarobki', { title: 'Moje zarobki', perm: 'earnings.own', render: mine });
})();
