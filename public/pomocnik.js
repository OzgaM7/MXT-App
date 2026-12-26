'use strict';
// Asystent AI: rozmowa, załączniki, karty planów do zatwierdzenia, przekazanie pytania administratorom. Serwer: routes/pomocnik.js.
// Rozmowa zostaje tylko na tym urządzeniu (usuwa ją „Nowa rozmowa” i wylogowanie – public/app.js). Plany są na serwerze.
(() => {
  const U = () => window.MXT_UI, esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m);
  const KEY = () => 'mxt-pomocnik:' + U().me().login;
  const load = () => { try { const x = JSON.parse(localStorage.getItem(KEY())); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
  const save = l => { try { localStorage.setItem(KEY(), JSON.stringify(l.slice(-40).map(({ pics, ...m }) => m))); } catch (e) { /* bez pamięci przeglądarki rozmowa trwa do zamknięcia strony */ } };
  let talk = null, owner = '', busy = false, files = [], draft = '';
  const plans = new Map();   // id → ostatni znany stan planu
  const names = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' i ' + l[l.length - 1] : l[0] || 'administrator';
  const I = {
    send: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.6 20.4 21 12.9c.8-.4.8-1.5 0-1.8L3.6 3.6c-.7-.3-1.4.3-1.2 1L4.3 11l8.7 1-8.7 1-1.9 6.4c-.2.7.5 1.3 1.2 1z"/></svg>',
    clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m20 11.5-8.1 8.1a5.2 5.2 0 0 1-7.4-7.4l8.3-8.3a3.5 3.5 0 0 1 4.9 4.9l-8.2 8.2a1.7 1.7 0 0 1-2.5-2.4l7.5-7.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H7.5A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5V12M18.4 3.9a1.7 1.7 0 0 1 2.4 2.4L13 14.1l-3.2.8.8-3.2z"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>'
  };

  // ---------- karta planu (rozmowa i Wnioski) ----------
  const ST = { oczekuje: ['oczekuje', 'Do zatwierdzenia'], wykonywany: ['w_toku', 'Wykonuję'], wykonany: ['ok', 'Wykonany'], wysylka: ['w_toku', 'Do wysłania'], blad: ['blad', 'Przerwany'], niepewny: ['blad', 'Do sprawdzenia'], odrzucony: ['off', 'Odrzucony'] };
  const ROWS = 6;
  function stepHtml(k, i, n) {
    const t = k.tabela, more = t && t.wiersze.length > ROWS;
    return `<li class="pl-s pl-${esc(k.stan)}"><div class="pl-h">${n > 1 ? `<span class="pl-n">${k.stan === 'gotowe' ? U().icon('ok', 'ic ic-sm') : i + 1}</span>` : ''}<b>${esc(k.nazwa)}</b>${k.stan === 'gotowe' ? `<button type="button" class="linkish" data-plgo="${esc(k.link)}">${esc(k.numer ? 'Otwórz ' + k.numer : 'Otwórz')}</button>` : ''}</div>
      ${k.uwagi.length ? `<ul class="pl-w">${k.uwagi.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
      <dl class="pl-d">${k.opis.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(/^(Zleceniodawca|Klient)/.test(a) ? U().firm(b) : b)}</dd></div>`).join('')}</dl>
      ${t ? `<div class="pl-t${more ? ' pl-cut' : ''}"><table><thead><tr>${t.naglowki.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.wiersze.map(r => `<tr>${r.map(c => `<td>${/^\d\d\.\d\d\.\d{4}/.test(c) ? c.split('–').map(x => `<span class="pl-dt">${esc(x)}</span>`).join('–') : esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        ${more ? `<button type="button" class="linkish pl-more" data-plmore>Pokaż wszystkie (${t.wiersze.length})</button>` : ''}` : ''}
      ${k.blad ? `<p class="pl-e">${esc(k.blad)}</p>` : ''}</li>`;
  }
  // Pierwsze zdanie rekomendacji (bez nagłówków i znaków formatowania) – całość po rozwinięciu.
  const lead = t => { const l = String(t).split('\n').map(x => x.replace(/[*#_`]/g, '').replace(/^[-\d.)\s]+/, '').trim()).filter(x => x.length > 12)[0] || 'opinia gotowa'; return l.length > 170 ? l.slice(0, 168).replace(/\s+\S*$/, '') + '…' : l; };
  function planHtml(p) {
    const [c, l] = ST[p.stan] || ST.oczekuje, z = p.zarzad;
    return `<section class="pl" data-plan="${esc(p.id)}"${p.krytyczny ? ' data-kryt' : ''} aria-label="Plan: ${esc(p.tytul)}"><header><h3>${esc(p.tytul)}</h3>${U().chip(c, l)}</header>
      ${p.powod ? `<p class="pl-why">${esc(p.powod)}</p>` : ''}
      ${z ? `<div class="pl-z">${z.stan === 'w_toku' ? '<b>Zarząd AI</b> <span>opiniuje ten plan. Opinia pojawi się tutaj za chwilę.</span>' : z.stan === 'blad' ? '<b>Zarząd AI</b> <span>nie wydał opinii. Plan możesz ocenić samodzielnie.</span>' : z.tekst ? `<details><summary><b>Zarząd AI:</b> ${esc(lead(z.tekst))}</summary><div class="pl-zt">${U().pre(z.tekst)}</div></details>` : '<b>Zarząd AI</b> <span>wydał opinię dla administratora.</span>'}</div>` : ''}
      <ol class="pl-l">${p.kroki.map((k, i) => stepHtml(k, i, p.kroki.length)).join('')}</ol>
      ${p.komunikat ? `<p class="pl-e">${esc(p.komunikat)}</p>` : ''}
      ${p.moze_zatwierdzic || p.moze_odrzucic ? `<footer>${p.moze_zatwierdzic ? `<button type="button" class="btn btn-primary" data-plok>${p.stan === 'blad' ? 'Ponów od przerwanego kroku' : p.stan === 'wysylka' ? 'Wyślij wiadomość' : 'Zatwierdź'}</button>` : `<span class="muted small">${p.wniosek ? 'Decyduje administrator.' : ''}</span>`}
        ${p.moze_odrzucic ? `<button type="button" class="btn btn-secondary" data-plno>${p.moze_zatwierdzic ? 'Odrzuć' : 'Wycofaj'}</button>` : ''}</footer>` : ''}</section>`;
  }
  // Wiadomości z planu szyfruje i wysyła ta przeglądarka; serwer sprawdza, że dotarły, i wykonuje dalsze kroki.
  async function wyslijZPlanu(p) {
    for (let last = ''; p.stan === 'wysylka' && p.wyslij; last = p.wyslij.txn, p = await api(`pomocnik/plany/${p.id}/zatwierdz`, {})) { if (p.wyslij.txn === last) throw new Error('Wiadomość nie dotarła na serwer. Spróbuj ponownie.'); await window.MXT_CZAT.wyslij(p.wyslij); }
    return p;
  }
  // Pytanie do administratorów: zaszyfrowane rozmowy prywatne z każdym z nich. Zwraca nazwy osób, do których dotarło.
  async function przekaz(z) {
    const w = await window.MXT_CZAT.wyslijDo(z.osoby.map(o => o.id), z.txt), ok = w.filter(x => !x.blad); if (!ok.length) throw new Error(w[0] ? w[0].blad : 'Nie ma do kogo wysłać pytania.');
    return z.osoby.filter(o => ok.some(x => x.id === o.id)).map(o => o.nazwa);
  }
  // Operacja krytyczna: osobne okno ze skutkami, potem serwer pyta jeszcze o tożsamość („Potwierdź, że to Ty”).
  const naPewno = el => new Promise(done => {
    const w = [...el.querySelectorAll('.pl-w li')].map(x => x.textContent), co = [...el.querySelectorAll('.pl-s:not(.pl-gotowe) .pl-h b')].map(x => x.textContent);
    const box = U().modal('Potwierdź ważną operację', `<p>Agent AI wykona: <b>${esc(co.join(', '))}</b>.</p>${w.length ? `<ul class="pl-w">${w.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`, { submit: 'Wykonaj', danger: true, onSubmit: async () => { tak = true; done(true); } });
    let tak = false; const f = box.querySelector('form'), t = setInterval(() => { if (f.isConnected && !document.getElementById('modal').hidden) return; clearInterval(t); if (!tak) done(false); }, 150);
  });
  // Hasła tymczasowe, klucze i tokeny serwer podaje raz, osobie zatwierdzającej. Zostają tylko w tym oknie.
  const pokazTajne = p => { if (p && p.sekrety && p.sekrety.length) U().modal('Zapisz teraz', `<p>Te dane widać tylko raz. Po zamknięciu okna nie da się ich odczytać.</p>${p.sekrety.map(s => `<p class="label-sm">${esc(s.nazwa)}${s.opis ? ' – ' + esc(s.opis) : ''}</p><p class="mono sel token-box">${esc(s.wartosc)}</p>`).join('')}`, { cancel: 'Mam zapisane' }); };
  // Jeden nasłuch na kontener; po zmianie stanu wywołuje change(plan).
  function bindPlans(box, change) {
    box.addEventListener('click', async e => {
      const go = e.target.closest('[data-plgo]'), more = e.target.closest('[data-plmore]'), b = e.target.closest('[data-plok], [data-plno]');
      if (go) return U().go(go.dataset.plgo);
      if (more) { more.previousElementSibling.classList.remove('pl-cut'); return more.remove(); }
      if (!b) return;
      const el = b.closest('[data-plan]'), yes = b.hasAttribute('data-plok'); if (yes && el.hasAttribute('data-kryt') && !await naPewno(el)) return;
      el.querySelectorAll('footer button').forEach(x => { x.disabled = true; }); if (yes) b.textContent = 'Wykonuję…';
      let p;
      try { p = await api(`pomocnik/plany/${el.dataset.plan}/${yes ? 'zatwierdz' : 'odrzuc'}`, {}); pokazTajne(p); if (yes) p = await wyslijZPlanu(p); if (p.stan === 'wykonany') toast('Gotowe.'); }
      catch (err) { toast(err.message); p = await api('pomocnik/plany/' + el.dataset.plan).catch(() => null); }
      if (p) change(p); else el.querySelectorAll('footer button').forEach(x => { x.disabled = false; });
    });
  }
  // Wnioski: pełna karta planu zamiast samego opisu.
  async function planInto(box, id, done) {
    const p = await api('pomocnik/plany/' + id).catch(() => null);
    if (!p || !box.isConnected) return;
    box.innerHTML = planHtml({ ...p, moze_zatwierdzic: false, moze_odrzucic: false });
    bindPlans(box, () => {});
    if (p.zarzad && p.zarzad.stan === 'w_toku') setTimeout(() => box.isConnected && planInto(box, id, done), 5000);
  }

  function hints() {
    const h = U().has;
    return h('tasks.use') ? ['Co wymaga dziś mojej uwagi?', 'Kto ma wolny czas w przyszłym tygodniu?', 'Dodaj zadanie na jutro: ', h('finance.view') ? 'Które faktury są po terminie?' : 'Pokaż najbliższe montaże']
      : [h('field.own') || h('service.own') ? 'Co mam do zrobienia w tym tygodniu?' : 'Co mogę tu zrobić?', h('field.own') ? 'Jak zakończyć budynek bez zasięgu?' : null, 'Złóż wniosek o urlop: ', 'Pomóż napisać wiadomość do klienta o zmianie terminu'].filter(Boolean);
  }
  function msgHtml(m, i, d) {
    if (m.role === 'user') return `<div class="cz-m cz-mine cz-first cz-last"><div class="cz-bubble">${(m.pics || []).map(p => `<img class="pm-pic" src="${p}" alt="Załączone zdjęcie">`).join('')}${(m.files || []).filter((f, k) => !(m.pics || [])[k]).map(f => `<span class="pm-file">${I.clip}${esc(f)}</span>`).join('')}<span class="cz-txt">${esc(m.text)}</span></div></div>`;
    const src = (m.sources || []).map(s => s.link ? `<button type="button" class="linkish" data-src="${esc(s.link)}">${esc(s.title)}</button>` : `<span>${esc(s.title)}</span>`).join(' · ');
    return `<div class="cz-m cz-their cz-first cz-last pm-a${m.error ? ' pm-err' : ''}"><div class="cz-bubble">${U().pre(m.text)}</div>
      ${(m.plans || []).map(id => plans.has(id) ? planHtml(plans.get(id)) : '').join('')}
      ${src ? `<div class="pm-sub">Źródło: ${src}</div>` : ''}
      ${m.forwarded ? `<div class="pm-sub pm-fwd">${U().icon('ok', 'ic ic-sm')} Pytanie wysłane. Odpowiada: ${esc(names(m.forwarded))}</div>`
        : m.fail ? `<div class="pm-sub pm-bad">Pytanie nie zostało wysłane. ${esc(m.fail)} <button type="button" class="linkish" data-fwd="${i}">Wyślij ponownie</button></div>`
        : d.recipients.length && m.q && !(m.plans || []).length ? `<div class="pm-sub"><button type="button" class="linkish" data-fwd="${i}">Zapytaj człowieka: ${esc(names(d.recipients))}</button></div>` : ''}</div>`;
  }

  // ---------- załączniki ----------
  const read = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Nie udało się odczytać pliku.')); r.readAsDataURL(f); });
  // Zdjęcie zmniejszone do rozmiaru, przy którym drobny druk w tabeli jest jeszcze czytelny.
  const shrink = url => new Promise((ok, no) => {
    const img = new Image(); img.onerror = () => no(new Error('Tego formatu zdjęcia nie da się odczytać. Zrób zrzut ekranu albo zapisz jako JPG.'));
    img.onload = () => {
      const k = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.86));
    }; img.src = url;
  });
  async function addFiles(list, after, to) {
    for (const f of [...list]) {
      try {
        if ((to || files).length >= 4) throw new Error('Najwyżej 4 pliki w jednej wiadomości.');
        const pic = /^image\//.test(f.type) || /\.(jpe?g|png|heic|webp)$/i.test(f.name);
        if (!pic && !/\.(pdf|xlsx|xlsm|csv|txt)$/i.test(f.name)) throw new Error('Dodaj zdjęcie, PDF, Excel (.xlsx) albo CSV.');
        if (!pic && f.size > 10 * 1024 * 1024) throw new Error('Plik jest za duży (najwyżej 10 MB).');
        const data = pic ? await shrink(await read(f)) : await read(f);
        (to || files).push({ nazwa: pic ? (f.name || 'zdjęcie').replace(/\.\w+$/, '') + '.jpg' : f.name, plik: data, pic });
      } catch (e) { toast(e.message); }
    }
    after();
  }

  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Asystent AI', 'Pytania i polecenia w aplikacji.', '');
    const d = await api('pomocnik');
    if (!alive()) return;
    if (owner !== U().me().login) { owner = U().me().login; talk = load(); plans.clear(); files = []; draft = ''; }
    for (const p of d.pending) plans.set(p.id, p);
    body.innerHTML = `<div class="cz pm cz-open"><section class="cz-thread">
      <header class="cz-head"><button type="button" class="cz-ib cz-back" id="pm-back" aria-label="Wróć">${I.back}</button><span class="cz-av cz-av-ai" aria-hidden="true">${U().icon('ai', 'ic ic-sm')}</span>
        <div class="cz-head-t"><b>Asystent AI</b><span class="cz-h-sub" id="pm-state">${d.enabled ? 'gotowy do pracy' : 'wyłączony przez administratora'}</span></div>
        ${d.admin ? `<button type="button" class="btn btn-ghost btn-sm" id="pm-set" aria-label="Ustawienia asystenta">${U().icon('admin', 'ic ic-sm')}<span>Ustawienia</span></button>` : ''}<button type="button" class="btn btn-secondary btn-sm" id="pm-new" aria-label="Nowa rozmowa">${I.plus}<span>Nowa rozmowa</span></button></header>
      <div class="cz-msgs" id="pm-msgs" role="log" aria-live="polite"></div>
      <form class="cz-form" id="pm-form"><div class="pm-files" id="pm-files" hidden></div>
        <div class="cz-in"><button type="button" class="cz-ib" id="pm-clip" aria-label="Dodaj plik lub zdjęcie" title="Dodaj zdjęcie, PDF lub Excel">${I.clip}</button><input type="file" id="pm-file" accept="image/*,.pdf,.xlsx,.xlsm,.csv" multiple hidden>
          <label class="visually-hidden" for="pm-text">Pytanie lub polecenie dla asystenta</label><textarea id="pm-text" name="message" rows="1" maxlength="4000" placeholder="Napisz polecenie…"></textarea></div>
        <button type="submit" class="cz-send" aria-label="Wyślij">${I.send}</button></form></section></div>`;
    const $ = s => body.querySelector(s), msgs = $('#pm-msgs'), form = $('#pm-form'), ta = $('#pm-text'), tray = $('#pm-files'), btn = form.querySelector('.cz-send');
    const fine = window.matchMedia && matchMedia('(pointer: fine)').matches, on = () => document.body.contains(msgs);
    const used = () => new Set(talk.flatMap(m => m.plans || []));
    function draw(stay) {
      const top = msgs.scrollTop, seen = used(), rest = [...plans.values()].filter(p => !seen.has(p.id) && (p.moze_zatwierdzic || p.moze_odrzucic));
      msgs.innerHTML = (talk.length ? talk.map((m, i) => msgHtml(m, i, d)).join('')
        : `<div class="cz-none pm-hello"><span class="cz-av cz-av-ai" aria-hidden="true">${U().icon('ai', 'ic')}</span><p><b>Co mam zrobić?</b></p>
          <p>${U().has('tasks.use') ? 'Napisz krótkie polecenie albo dodaj zdjęcie harmonogramu, umowy lub faktury. Przygotuję zmiany, a Ty je zatwierdzisz.' : 'Odpowiadam na podstawie szkoleń i Twoich zleceń. Mogę też złożyć wniosek albo zgłosić zakończony budynek.'}</p>
          <div class="pm-hints">${hints().map(h => `<button type="button" class="btn btn-secondary btn-sm" data-hint="${esc(h)}">${esc(h.replace(/:\s$/, '…'))}</button>`).join('')}</div></div>`)
        + (rest.length ? `<div class="cz-day pm-pend"><span>Czeka na decyzję</span></div>${rest.map(p => `<div class="cz-m cz-their pm-a">${planHtml(p)}</div>`).join('')}` : '')
        + (busy ? `<div class="cz-m cz-their cz-first cz-last pm-wait"><div class="cz-bubble"><span class="pm-dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="pm-step">${esc(typeof busy === 'string' ? busy : 'Pracuję nad tym')}</span></div></div>` : '');
      const last = msgs.querySelector('.pm-a:last-of-type');   // dłuższa odpowiedź: od początku, a nie od końca
      msgs.scrollTop = stay ? top : !busy && talk.length && last ? last.offsetTop - msgs.offsetTop - 12 : msgs.scrollHeight;
    }
    const sync = () => {
      draft = ta.value; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; btn.disabled = busy || (!ta.value.trim() && !files.length);
      tray.hidden = !files.length; tray.innerHTML = files.map((f, i) => `<span class="pm-chip">${f.pic ? `<img src="${f.plik}" alt="">` : I.clip}<span>${esc(f.nazwa)}</span><button type="button" data-rm="${i}" aria-label="Usuń plik ${esc(f.nazwa)}">×</button></span>`).join('');
    };
    async function send(text) {
      if (busy || (!text.trim() && !files.length)) return;
      const mine = talk, up = files; files = [];
      const state = m => (m.plans || []).map(id => plans.get(id)).filter(Boolean).map(p => `plan ${p.id}: ${p.stan}`);
      const history = talk.filter(m => !m.error).map(m => ({ role: m.role, text: [m.text, [m.ctx, ...state(m)].filter(Boolean).join('; ')].filter(Boolean).join('\n[dane robocze: ') + (m.ctx || state(m).length ? ']' : '') })).slice(-12);
      talk.push({ role: 'user', text: text || 'Zajmij się załącznikiem.', files: up.map(f => f.nazwa), pics: up.map(f => f.pic ? f.plik : '') .filter(Boolean) });
      busy = up.length ? 'Czytam dokument' : 'Pracuję nad tym'; draw(); sync();
      const slow = setTimeout(() => { busy = up.length ? 'Sprawdzam terminy i pracowników' : 'Zbieram dane'; const s = on() && $('#pm-step'); if (s) s.textContent = busy; }, 12000);
      let m;
      try {
        const r = await api('pomocnik', { message: text, history, files: up.map(({ nazwa, plik }) => ({ nazwa, plik })) });
        for (const p of r.plans) plans.set(p.id, p);
        m = { role: 'assistant', text: r.text, sources: r.sources, q: text, plans: r.plans.map(p => p.id), ctx: r.ctx };
        if (r.przekaz) { busy = 'Wysyłam pytanie'; if (on()) draw(); try { m.forwarded = await przekaz(r.przekaz); } catch (e) { m.fail = e.message; } }
      } catch (e) { m = { role: 'assistant', text: e.offline ? 'Brak internetu. Wyślij ponownie, gdy wróci zasięg.' : e.message, error: true, q: e.data && e.data.can_forward ? text : null }; if (talk === mine) files = up; }
      clearTimeout(slow); busy = false;
      if (talk === mine) { talk.push(m); save(talk); }   // inaczej: w trakcie odpowiedzi zaczęto nową rozmowę albo się wylogowano
      if (on()) { draw(); sync(); watch(); if (fine) ta.focus(); }
    }
    // Opinia Zarządu AI przychodzi po chwili – karta odświeża się sama.
    let timer = null;
    function watch() {
      clearTimeout(timer);
      const wait = [...plans.values()].filter(p => (p.zarzad && p.zarzad.stan === 'w_toku') || p.stan === 'wykonywany');
      if (wait.length) timer = setTimeout(async () => { if (!on()) return; for (const p of wait) { const n = await api('pomocnik/plany/' + p.id).catch(() => null); if (n) plans.set(n.id, n); } if (on()) { draw(true); watch(); } }, 5000);
    }
    draw(); ta.value = draft; sync(); watch();
    // Plany z wcześniejszej rozmowy: aktualny stan z serwera.
    const old = [...used()].filter(id => !plans.has(id)).slice(-12);
    if (old.length) Promise.all(old.map(id => api('pomocnik/plany/' + id).catch(() => null))).then(l => { l.filter(Boolean).forEach(p => plans.set(p.id, p)); if (on()) { draw(); watch(); } });
    if (fine) ta.focus();
    bindPlans(msgs, p => { plans.set(p.id, p); if (on()) { draw(true); watch(); } });
    msgs.addEventListener('click', async e => {
      const h = e.target.closest('[data-hint]'), s = e.target.closest('[data-src]'), b = e.target.closest('[data-fwd]');
      if (h) { if (!/:\s$/.test(h.dataset.hint)) return send(h.dataset.hint); ta.value = h.dataset.hint; sync(); return ta.focus(); }
      if (s) return U().go(s.dataset.src);
      if (!b) return;
      b.disabled = true; const m = talk[b.dataset.fwd];
      try { m.forwarded = await przekaz((await api('pomocnik/przekaz', { message: m.q })).przekaz); delete m.fail; save(talk); draw(true); } catch (err) { toast(err.message); b.disabled = false; }
    });
    ta.addEventListener('input', sync);
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', e => { e.preventDefault(); const t = ta.value.trim(); if ((!t && !files.length) || busy) return; ta.value = ''; send(t); });
    const inp = $('#pm-file'); $('#pm-clip').addEventListener('click', () => inp.click());
    inp.addEventListener('change', () => { addFiles(inp.files, sync).then(() => { inp.value = ''; }); });
    tray.addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(+b.dataset.rm, 1); sync(); } });
    ta.addEventListener('paste', e => { const l = [...(e.clipboardData ? e.clipboardData.files : [])]; if (l.length) { e.preventDefault(); addFiles(l, sync); } });
    const box = $('.cz-thread');
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('pm-drop'); });
    box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.classList.remove('pm-drop'); });
    box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('pm-drop'); addFiles(e.dataTransfer.files, sync); });
    $('#pm-back').addEventListener('click', () => history.length > 1 ? history.back() : U().go('/'));
    $('#pm-new').addEventListener('click', () => { talk = []; files = []; busy = false; save(talk); for (const [k, p] of plans) if (!p.moze_zatwierdzic && !p.moze_odrzucic) plans.delete(k); draw(); sync(); });
    const set = $('#pm-set');
    if (set) set.addEventListener('click', () => U().modal('Ustawienia Asystenta AI', `
      <p class="muted small">W tym miesiącu: ${esc(d.admin.pytania)} wiadomości, ${esc(d.admin.przekazane)} przekazanych, koszt ${esc(U().usd(d.admin.koszt))} z limitu ${esc(U().usd(d.admin.limit_usd))}. Materiały: ${esc(d.materials)}.</p>
      <label class="toggle"><input type="checkbox" name="enabled"${d.enabled ? ' checked' : ''}> Asystent włączony dla pracowników</label>
      ${U().field('pm-l', 'Miesięczny limit kosztów (USD)', `<input id="pm-l" name="limit_usd" type="number" min="0" max="1000" step="1" required value="${esc(d.admin.limit_usd)}">`)}
      <p class="muted small">Asystent robi tylko to, na co pozwala rola osoby, która pisze. Zadania dla Agenta AI wliczają się w ten sam limit. Projekty, większe kwoty, usuwanie i e-maile do klientów opiniuje Zarząd AI, a zatwierdza administrator. Koszt opinii Zarządu i odczytu dokumentów jest liczony osobno.</p>`,
    { submit: 'Zapisz', onSubmit: async f => { await api('pomocnik/ustawienia', { enabled: f.querySelector('[name=enabled]').checked, limit_usd: Number(U().val(f, 'limit_usd')) }, 'PUT'); toast('Zapisano.'); U().render(path, root); } }));
    const q = new URLSearchParams(location.search).get('q');   // polecenie wpisane na Start
    if (q) { history.replaceState(history.state, '', path); send(q); }
  }
  window.MXT_MODULES.register('/pomocnik', { title: 'Asystent AI', perm: 'chat.use', render: page });
  window.MXT_PLAN = { into: planInto, html: planHtml, bind: bindPlans, addFiles, clip: I.clip };
})();
