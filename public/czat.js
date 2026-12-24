'use strict';
// Komunikator: rozmowy prywatne i firmowe, szyfrowane end-to-end na urządzeniu (public/e2e.js, public/czat-sesja.js).
// Serwer przechowuje tylko szyfrogramy, dlatego podglądy, wyszukiwanie i galeria działają lokalnie, na odszyfrowanej treści trzymanej w pamięci.
(() => {
  const U = () => window.MXT_UI, C = () => window.MXT_CZAT;
  const esc = v => U().esc(v), toast = m => U().toast(m), has = p => U().has(p), modal = (...a) => U().modal(...a), icon = (...a) => U().icon(...a);
  const get = p => C().api('GET', 'czat' + p), post = (p, d, m = 'POST') => C().api(m, 'czat' + p, d);
  const PATH = '/komunikacja';
  let tab = 'wiadomosci', sel = null, q = '', filtr = 'wszystkie', arch = false, pushed = false, keep = false;
  const narrow = () => window.matchMedia && matchMedia('(max-width: 899px)').matches, fine = () => window.matchMedia && matchMedia('(pointer: fine)').matches;

  const svg = (d, w = 1.8) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    send: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.6 20.4 21 12.9c.8-.4.8-1.5 0-1.8L3.6 3.6c-.7-.3-1.4.3-1.2 1L4.3 11l8.7 1-8.7 1-1.9 6.4c-.2.7.5 1.3 1.2 1z"/></svg>',
    smile: svg('<circle cx="12" cy="12" r="8.6"/><path d="M8.3 14.2a4.4 4.4 0 0 0 7.4 0M9 9.6v.2M15 9.6v.2"/>'),
    lock: svg('<rect x="5.5" y="10.5" width="13" height="9" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>', 2),
    clip: svg('<path d="m19.5 11.5-7.6 7.6a4.6 4.6 0 0 1-6.5-6.5l8-8a3 3 0 0 1 4.3 4.3l-8 8a1.5 1.5 0 0 1-2.1-2.1l7.2-7.2"/>'),
    mic: svg('<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>'),
    stop: svg('<rect x="7" y="7" width="10" height="10" rx="1.6" fill="currentColor"/>'), play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>'), pause: svg('<path d="M8.5 6v12M15.5 6v12"/>', 3),
    pin: svg('<path d="M9 4h6l-.7 5.2 3 2.8v1.8H6.7V12l3-2.8zM12 13.8V20"/>'), star: svg('<path d="M12 4v10M12 18.6v.2"/>', 2.6), reply: svg('<path d="M9.5 7 4.5 12l5 5M5 12h9a5.5 5.5 0 0 1 5.5 5.5V19"/>'),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18"/>'), mute: svg('<path d="M9.8 18.5a2.4 2.4 0 0 0 4.4 0M6.5 15.5h11c-1-1.2-1.5-2.3-1.5-5a4 4 0 0 0-6.2-3.3M8 10.5c0 2.7-.5 3.8-1.5 5M4.5 4.5l15 15"/>'),
    dots: svg('<path d="M5.5 12h.01M12 12h.01M18.5 12h.01"/>', 3.2), file: svg('<path d="M7 3.5h6.5L18 8v12.5H7zM13 3.5V8.5h5"/>'), clock: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>'), once: svg('<circle cx="12" cy="12" r="8.4" stroke-dasharray="3.2 2.6"/><path d="M10.6 9.6 12.4 8.5v7"/>'), x: svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', 2), copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'), eye: svg('<path d="M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.6"/>'), key: svg('<circle cx="8.5" cy="12" r="4"/><path d="M12.5 12H20v3M16.5 12v2.4"/>')
  };
  const TICK = '<svg viewBox="0 0 16 11" aria-hidden="true"><path d="M1.5 6l3 3L11 2.2"/></svg>', TICKS = '<svg viewBox="0 0 18 11" aria-hidden="true"><path d="M1 6l3 3 6.5-6.8M7.6 8.4l.8.6L15 2.2"/></svg>';
  const EMOJI = ['👍', '👌', '🙏', '👏', '💪', '🙂', '😀', '😂', '😉', '😅', '🤔', '😎', '😕', '😡', '❤️', '🔥', '✅', '❌', '⚠️', '❓', '📞', '📷', '🔧', '🚗'], QUICK = ['👍', '❤️', '😂', '😮', '😢', '✅'];
  // Nazwy 64 symboli do porównania urządzeń (kolejność ze standardu Matrix).
  const SAS = 'Pies,Kot,Lew,Koń,Jednorożec,Świnia,Słoń,Królik,Panda,Kogut,Pingwin,Żółw,Ryba,Ośmiornica,Motyl,Kwiat,Drzewo,Kaktus,Grzyb,Glob,Księżyc,Chmura,Ogień,Banan,Jabłko,Truskawka,Kukurydza,Pizza,Tort,Serce,Uśmiech,Robot,Kapelusz,Okulary,Klucz płaski,Mikołaj,Kciuk,Parasol,Klepsydra,Zegar,Prezent,Żarówka,Książka,Ołówek,Spinacz,Nożyczki,Kłódka,Klucz,Młotek,Telefon,Flaga,Pociąg,Rower,Samolot,Rakieta,Puchar,Piłka,Gitara,Trąbka,Dzwonek,Kotwica,Słuchawki,Folder,Pinezka'.split(',');
  const TTL = [[0, 'Wyłączone'], [3600, '1 godzina'], [86400, '1 dzień'], [604800, '7 dni'], [2592000, '30 dni'], [7776000, '90 dni']], ttlName = v => (TTL.find(x => x[0] === v) || TTL[0])[1];

  const initials = n => String(n || '?').split(/[\s.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('') || '?';
  const hm = v => new Date(v).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  const dayDiff = v => { const d = new Date(v), n = new Date(); return Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); };
  const short = v => { const k = dayDiff(v); return k < 1 ? hm(v) : k === 1 ? 'wczoraj' : k < 7 ? new Date(v).toLocaleDateString('pl-PL', { weekday: 'short' }) : new Date(v).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }); };
  const dayName = v => { const k = dayDiff(v); return k < 1 ? 'Dzisiaj' : k === 1 ? 'Wczoraj' : new Date(v).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }); };
  const seen = p => p.online ? 'online' : !p.last_seen ? '' : `ostatnio ${dayDiff(p.last_seen) < 1 ? 'dziś' : dayDiff(p.last_seen) === 1 ? 'wczoraj' : new Date(p.last_seen).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' })} o ${hm(p.last_seen)}`;
  const osob = n => n === 1 ? '1 osoba' : `${n} ${n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? 'osoby' : 'osób'}`;
  const size = b => b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB', mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const tone = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 8; };
  const av = (p, cls = '') => `<span class="cz-av cz-t${tone(p.id)}${cls}${p.online ? ' cz-live' : ''}" aria-hidden="true">${esc(initials(p.name))}</span>`;
  const AUTO = { ogloszenia: 'megafon', zarzad: 'admin', podzielniki: 'urzadzenia', serwisy: 'serwisy', odczyty: 'odczyty', ubezpieczenia: 'polisy', projekt: 'budynki', montaz: 'harmonogram' };
  const avRoom = (x, d) => x.kind === 'para' ? av(person(d, x.peer)) : `<span class="cz-av ${x.strefa === 'firmowa' ? 'cz-av-firm' : 'cz-av-grp'}" aria-hidden="true">${x.auto === 'ogolny' ? '#' : icon(AUTO[x.auto] || 'ekipy', 'ic ic-sm')}</span>`;
  const person = (d, id) => d.osoby.find(p => p.id === id) || { id, name: 'Konto wyłączone' };
  const first = n => String(n || '').split(' ')[0], nameOf = (x, d) => x.kind === 'para' ? person(d, x.peer).name : x.name;
  const linked = t => esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  const onlyEmoji = t => !!t && t.length <= 14 && /^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|[\u{1f3fb}-\u{1f3ff}]|\s)+$/u.test(t);
  const isImg = f => /^image\/(jpeg|png|webp|gif)$/.test(f.m || ''), isAudio = f => /^audio\//.test(f.m || '');
  const okMini = v => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{20,90000}$/.test(v);   // miniatura pochodzi od rozmówcy – tylko obraz JPEG

  // ---------- odszyfrowana treść (tylko w pamięci karty) ----------
  const dec = new Map(), urls = new Map(), rooms = new Map(), drafts = {};
  let dead = 0;
  function wyczysc() { dec.clear(); rooms.clear(); for (const u of urls.values()) u.then(x => URL.revokeObjectURL(x), () => {}); urls.clear(); for (const k of Object.keys(drafts)) delete drafts[k]; dead++; }
  async function odszyfruj(room, list) {
    const s = C().silnik(); if (!s) return;
    for (const e of list) if (e.tresc && !(dec.has(e.id) && !dec.get(e.id).blad)) dec.set(e.id, await s.odszyfruj(room, e));
  }
  /** Bieżąca treść wiadomości z uwzględnieniem edycji: { tresc, znak, zmieniona, wersje } albo { blad }. */
  function body(r, e) {
    const eds = r.rel.filter(x => x.typ === 'edycja' && x.cel === e.id && x.od === e.od && dec.get(x.id) && dec.get(x.id).tresc), base = e.tresc ? dec.get(e.id) : null, l = eds[eds.length - 1];
    if (l) return { tresc: { ...((base && base.tresc) || {}), ...dec.get(l.id).tresc, pliki: (base && base.tresc && base.tresc.pliki) || dec.get(l.id).tresc.pliki }, znak: dec.get(l.id).znak, zmieniona: l.at, wersje: [...(base && base.tresc ? [{ at: e.at, txt: base.tresc.txt }] : []), ...eds.map(x => ({ at: x.at, txt: dec.get(x.id).tresc.txt }))] };
    return base || { blad: 'brak-klucza' };
  }
  const SYS = m => ({ dodano: `${m.przez ? m.przez + ' – dodano: ' : 'Dołączyli: '}${(m.kto || []).join(', ')}`, usunieto: `${m.przez ? m.przez + ' – usunięto: ' : 'Nie uczestniczą już: '}${(m.kto || []).join(', ')}`, wyjscie: `${(m.kto || []).join(', ')} – opuszczenie rozmowy`,
    archiwum: `Rozmowa przeniesiona do archiwum${m.przez ? ': ' + m.przez : ''}`, otwarcie: `Rozmowa otwarta ponownie${m.przez ? ': ' + m.przez : ''}`, znikanie: m.s ? `${m.przez}: wiadomości znikają po czasie: ${ttlName(m.s).toLowerCase()}` : `${m.przez}: znikające wiadomości wyłączone` })[m.co] || 'Zmiana w rozmowie';
  const skrot = (c, e) => !c ? '' : c.txt ? c.txt.replace(/\s+/g, ' ').slice(0, 140) : c.pliki && c.pliki[0] ? (e && e.raz ? 'Plik jednorazowy' : isImg(c.pliki[0]) ? 'Zdjęcie' : isAudio(c.pliki[0]) && c.pliki[0].dl ? 'Wiadomość głosowa' : c.pliki[0].n || 'Plik') : '';

  // ---------- lista rozmów ----------
  function podglad(x, d) {
    const l = x.last, mine = id => id === d.me.id ? 'Ty: ' : x.kind === 'para' ? '' : first(person(d, id).name) + ': ';
    if (!l) return x.old ? mine(x.old.od) + x.old.txt : x.strefa === 'firmowa' ? osob(x.osob) : x.kind === 'para' ? 'Napisz pierwszą wiadomość' : osob(x.osob);
    if (l.typ === 'system') return SYS(l.meta || {});
    if (l.usunieta) return mine(l.od) + 'wiadomość usunięta';
    const c = dec.get(x.last_edit ? x.last_edit.id : l.id) || dec.get(l.id); return !c ? '…' : c.tresc ? mine(l.od) + (skrot(c.tresc, l) || skrot((dec.get(l.id) || {}).tresc, l)) : 'Zaszyfrowana wiadomość';
  }
  function listHtml(d, wyniki) {
    const f = q.trim().toLowerCase(), m = s => !f || String(s).toLowerCase().includes(f), prv = filtr !== 'firmowe', frm = filtr !== 'prywatne';
    const at = x => +new Date((x.last && x.last.at) || (x.old && x.old.at) || 0);
    const vis = d.rozmowy.filter(x => (x.strefa === 'firmowa' ? frm : prv) && m(nameOf(x, d)) && (x.kind !== 'para' || x.last || x.old || x.id === sel || x.przypieta)).sort((a, b) => (b.przypieta ? 1 : 0) - (a.przypieta ? 1 : 0) || at(b) - at(a) || nameOf(a, d).localeCompare(nameOf(b, d), 'pl'));
    const item = x => { const p = x.kind === 'para' && person(d, x.peer); return `<li><button type="button" class="cz-item${sel === x.id ? ' cz-on' : ''}${x.unread ? ' cz-unread' : ''}" data-r="${esc(x.id)}">
      ${avRoom(x, d)}<span class="cz-i-main"><span class="cz-i-top"><b>${esc(nameOf(x, d))}</b>${x.wyciszona ? `<span class="cz-i-ic" title="Wyciszona">${I.mute}</span>` : ''}${x.przypieta ? `<span class="cz-i-ic" title="Przypięta">${I.pin}</span>` : ''}${at(x) ? `<span class="cz-i-at">${esc(short(at(x)))}</span>` : ''}</span>
      <span class="cz-i-bot"><span class="cz-i-sub">${x.strefa === 'firmowa' ? '<span class="cz-tag">Firmowa</span>' : ''}${esc(podglad(x, d))}</span>${x.unread ? `<span class="cz-badge${x.wyciszona ? ' cz-badge-m' : ''}" aria-label="${x.unread} nieprzeczytanych">${x.unread > 99 ? '99+' : x.unread}</span>` : ''}</span>${p && p.online ? '<span class="visually-hidden">online</span>' : ''}</span></button></li>`; };
    const open = vis.filter(x => !x.archiwum), old = vis.filter(x => x.archiwum), known = new Set(d.rozmowy.filter(x => x.kind === 'para' && vis.includes(x)).map(x => x.peer));
    const rest = prv ? d.osoby.filter(p => p.id !== d.me.id && !p.wylaczone && !known.has(p.id) && m(p.name + ' ' + p.login)).sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0)) : [], on = d.osoby.filter(p => p.online && p.id !== d.me.id);
    return `${!f && filtr === 'wszystkie' && on.length ? `<li class="cz-now"><span class="cz-now-t">Online teraz: ${on.length}</span><span class="cz-now-l">${on.map(p => `<button type="button" data-p="${esc(p.id)}" aria-label="Napisz: ${esc(p.name)}">${av(p)}<span>${esc(first(p.name))}</span></button>`).join('')}</span></li>` : ''}
      ${filtr === 'wszystkie' && m('Asystent AI') && window.MXT_MODULES.routes['/pomocnik'] ? `<li><button type="button" class="cz-item" data-ai><span class="cz-av cz-av-ai" aria-hidden="true">${icon('ai', 'ic ic-sm')}</span><span class="cz-i-main"><span class="cz-i-top"><b>Asystent AI</b></span><span class="cz-i-bot"><span class="cz-i-sub">Pytania, polecenia, dokumenty</span></span></span></button></li>` : ''}
      ${open.map(item).join('')}
      ${old.length ? `<li><button type="button" class="cz-sep cz-sep-b" data-arch aria-expanded="${arch || !!f}">Archiwum (${old.length})</button></li>${arch || f ? old.map(item).join('') : ''}` : ''}
      ${rest.length ? `<li class="cz-sep">${f ? 'Pracownicy' : 'Pozostali pracownicy'}</li>${rest.map(p => `<li><button type="button" class="cz-item" data-p="${esc(p.id)}">${av(p)}<span class="cz-i-main"><span class="cz-i-top"><b>${esc(p.name)}</b></span><span class="cz-i-bot"><span class="cz-i-sub">${p.online ? '<span class="cz-on-t">online</span>' : esc(p.rola)}</span></span></span></button></li>`).join('')}` : ''}
      ${f.length >= 2 ? `<li class="cz-sep">Wiadomości</li>${!wyniki ? `<li><button type="button" class="cz-find" data-find>Szukaj „${esc(q.trim())}” w treści wiadomości</button></li>` : `${wyniki.map(w => `<li><button type="button" class="cz-item" data-r="${esc(w.r)}" data-e="${esc(w.id)}"><span class="cz-i-main"><span class="cz-i-top"><b>${esc(w.name)}</b><span class="cz-i-at">${esc(short(w.at))}</span></span><span class="cz-i-bot"><span class="cz-i-sub">${esc(w.kto)}: ${mark(w.txt, f)}</span></span></span></button></li>`).join('')}<li class="cz-note">${wyniki.trwa ? 'Szukam na tym urządzeniu…' : wyniki.length ? 'To wszystkie wyniki.' : 'Brak wiadomości z tym tekstem.'}</li>`}` : ''}
      ${!open.length && !old.length && !rest.length && f.length === 1 ? '<li class="empty-inline">Brak takiej rozmowy.</li>' : !open.length && filtr === 'firmowe' && !f ? '<li class="empty-inline">Nie masz jeszcze rozmów firmowych.</li>' : ''}`;
  }
  const mark = (t, f) => { const i = t.toLowerCase().indexOf(f); if (i < 0) return esc(t.slice(0, 120)); const a = Math.max(0, i - 24); return `${a ? '…' : ''}${esc(t.slice(a, i))}<mark>${esc(t.slice(i, i + f.length))}</mark>${esc(t.slice(i + f.length, i + 90))}`; };

  // ---------- rozmowa ----------
  /** Stan rozmowy w pamięci: ev – wiadomości i wpisy, rel – edycje i reakcje, out – wiadomości w trakcie wysyłania. */
  async function wczytaj(id, { przed, swieze } = {}) {
    let r = rooms.get(id); const inc = r && !przed && !swieze, d = await get(`/pokoje/${id}${przed ? '?przed=' + przed : inc ? '?rev=' + r.rev : ''}`);
    if (!r || swieze) { r = { ev: [], rel: [], out: (r && r.out) || [], wiecej: d.wiecej, rev: d.rev, stare: null }; rooms.set(id, r); }
    const put = (l, e) => { const i = l.findIndex(x => x.id === e.id); if (i >= 0) l[i] = e; else l.push(e); };
    if (inc && d.zdarzenia.length >= 1000) return wczytaj(id, { swieze: true });
    // Nowa reakcja zastępuje poprzednią tej samej osoby, a usunięta wiadomość zabiera swoje edycje i reakcje.
    for (const e of d.zdarzenia) { if (e.typ === 'reakcja') r.rel = r.rel.filter(x => !(x.typ === 'reakcja' && x.cel === e.cel && x.od === e.od)); if (e.usunieta) { r.rel = r.rel.filter(x => x.cel !== e.id); dec.delete(e.id); } put(['edycja', 'reakcja'].includes(e.typ) ? r.rel : r.ev, e); }
    r.ev.sort((a, b) => a.id - b.id); r.rel.sort((a, b) => a.id - b.id);
    r.ev = r.ev.filter(e => !e.wygasa || new Date(e.wygasa) > new Date());
    r.pokoj = d.pokoj; r.uczestnicy = d.uczestnicy; if (przed || !inc) { if (przed || !r.ev.length || !inc) r.wiecej = d.wiecej; } if (!przed) r.rev = d.rev;
    r.out = r.out.filter(o => !r.ev.some(e => e.txn === o.txn));
    await odszyfruj(id, [...r.ev, ...r.rel]); return r;
  }
  const ludzie = (r, d, id) => { const u = r.uczestnicy.find(x => x.id === id); return u || person(d, id); };
  function reakcje(r, d, id) {
    const g = new Map(); for (const x of r.rel) if (x.typ === 'reakcja' && x.cel === id) { const c = dec.get(x.id); if (c && c.tresc && EMOJI.concat(QUICK).includes(c.tresc.e)) { if (!g.has(c.tresc.e)) g.set(c.tresc.e, []); g.get(c.tresc.e).push(x.od); } }
    return g.size ? `<span class="cz-reacts">${[...g].map(([e, l]) => `<button type="button" data-re="${e}" data-id="${id}" class="${l.includes(d.me.id) ? 'on' : ''}" title="${esc(l.map(i => ludzie(r, d, i).name).join(', '))}">${e}${l.length > 1 ? ` <b>${l.length}</b>` : ''}</button>`).join('')}</span>` : '';
  }
  const okPlik = f => f && typeof f === 'object' && /^[0-9a-f-]{36}$/.test(f.id);
  function plikHtml(f, e) {
    if (!okPlik(f)) return '';
    const key = `data-f="${esc(f.id)}" data-id="${esc(e.id)}"`;
    if (e.raz) { const mine = e.od === (window.MXT.user() || {}).id, open = (e.otwarli || []).length, done = !mine && (e.otwarli || []).includes((window.MXT.user() || {}).id); return `<button type="button" class="cz-file cz-once"${mine || done ? ' disabled' : ''} ${key}>${I.once}<span><b>${isImg(f) ? 'Zdjęcie jednorazowe' : 'Plik jednorazowy'}</b><small>${mine ? (open ? `otwarto (${open})` : 'jeszcze nieotwarte') : done ? 'już wyświetlone' : 'dotknij, aby otworzyć – tylko raz'}</small></span></button>`; }
    if (isImg(f)) { const w = Math.min(Math.max(+f.w || 4, 1), 9000), h = Math.min(Math.max(+f.h || 3, 1), 9000); return `<button type="button" class="cz-img" ${key} data-w="${w}" data-h="${h}" aria-label="Zdjęcie: ${esc(f.n || '')}">${okMini(f.mini) ? `<img src="${f.mini}" alt="" loading="lazy">` : icon('stany', 'ic')}</button>`; }
    if (isAudio(f) && f.dl) return `<div class="cz-audio" ${key}><button type="button" class="cz-play" aria-label="Odtwórz">${I.play}</button><span class="cz-wave"><i></i></span><small>${mmss(+f.dl || 0)}</small></div>`;
    return `<button type="button" class="cz-file" ${key}>${I.file}<span><b>${esc(f.n || 'Plik')}</b><small>${esc(size(+f.s || 0))} · pobierz</small></span></button>`;
  }
  // Wymiary zdjęć ustawiane z kodu: polityka CSP nie dopuszcza stylów w HTML.
  const wymiary = el => el.querySelectorAll('.cz-img[data-w]').forEach(b => { const w = +b.dataset.w, h = +b.dataset.h; b.style.aspectRatio = `${w} / ${h}`; b.style.width = Math.round(Math.min(300, 320 * w / h)) + 'px'; });
  const BLAD = { 'brak-klucza': 'Ta wiadomość została zaszyfrowana, zanim to urządzenie dostało klucz.', niezgodna: 'Wiadomość odrzucona: nie zgadza się z rozmową, w której przyszła.', nieczytelna: 'Wiadomości nie udało się zweryfikować.', zamkniety: '…' };
  function msgsHtml(r, d) {
    const p = r.pokoj, all = [...r.ev, ...r.out], my = d.me.id, firm = p.strefa === 'firmowa';
    let day = '', noKey = 0;
    const same = (a, b) => a && b && a.typ !== 'system' && b.typ !== 'system' && a.od === b.od && Math.abs(new Date(b.at) - new Date(a.at)) < 3e5 && new Date(a.at).toDateString() === new Date(b.at).toDateString();
    const sep = at => { const dn = new Date(at).toDateString(), h = dn !== day ? `<div class="cz-day"><span>${esc(dayName(at))}</span></div>` : ''; day = dn; return h; };
    const read = e => r.uczestnicy.filter(u => u.id !== my && !u.nieaktywne && u.do !== undefined), nRead = e => read(e).filter(u => u.do >= e.id).length;
    const stare = (r.stare || []).map((m, i, l) => `${sep(m.created_at)}<div class="cz-m ${m.sender_id === my ? 'cz-mine' : 'cz-their'} cz-first cz-last" data-old="${esc(m.id)}"><div class="cz-bubble">${p.kind !== 'para' && m.sender_id !== my ? `<span class="cz-from cz-n${tone(m.sender_id)}">${esc(m.sender_name)}</span>` : ''}<span class="cz-txt">${linked(m.body)}</span><span class="cz-meta"><time>${esc(hm(m.created_at))}</time></span></div></div>`).join('');
    const html = all.map((e, i) => {
      const s = sep(e.at); if (e.typ === 'system') return `${s}<p class="cz-sys">${esc(SYS(e.meta || {}))}</p>`;
      const mine = e.od === my, f = !same(all[i - 1], e), l = !same(e, all[i + 1]), b = e.lokalna ? { tresc: e.lokalna } : e.usunieta ? {} : body(r, e), c = b.tresc, who = f && !mine && p.kind !== 'para' ? `<span class="cz-from cz-n${tone(e.od)}">${esc(ludzie(r, d, e.od).name)}</span>` : '';
      if (b.blad === 'brak-klucza') noKey++;
      const o = c && c.odp && typeof c.odp === 'object' ? c.odp : null, qm = o && r.ev.find(x => x.id === o.id), qb = qm && !qm.usunieta && body(r, qm);
      const quote = o ? `<button type="button" class="cz-quote" data-jump="${esc(o.id)}"><b>${esc(ludzie(r, d, qm ? qm.od : o.od).name)}</b><span>${esc(qm ? (qb && qb.tresc ? skrot(qb.tresc, qm) : 'wiadomość usunięta') : String(o.txt || '').slice(0, 140))}</span></button>` : '';
      const pl = c && Array.isArray(c.pliki) ? c.pliki.slice(0, 10).map(x => plikHtml(x, e)).join('') : '';
      const big = c && !pl && !o && onlyEmoji(c.txt), txt = e.usunieta ? '<span class="cz-gone">Wiadomość usunięta</span>' : !c ? `<span class="cz-gone">${I.lock}${esc(BLAD[b.blad] || BLAD.nieczytelna)}</span>` : c.txt ? `<span class="cz-txt">${linked(String(c.txt))}</span>` : '';
      const st = e.nieudana ? '' : e.lokalna ? '<span class="cz-wait">wysyłanie…</span>' : mine && !e.usunieta ? `<span class="cz-tick${read(e).length && nRead(e) === read(e).length ? ' cz-read' : ''}" title="${read(e).length ? `Odczytało ${nRead(e)} z ${read(e).length}` : 'Wysłana'}">${read(e).length && nRead(e) === read(e).length ? TICKS : TICK}</span>` : '';
      return `${s}<div class="cz-m ${mine ? 'cz-mine' : 'cz-their'}${f ? ' cz-first' : ''}${l ? ' cz-last' : ''}${e.wazna ? ' cz-imp' : ''}" ${e.lokalna ? `data-out="${esc(e.txn)}"` : `data-m="${e.id}"`}>
        ${p.kind !== 'para' && !mine ? `<span class="cz-side">${l ? av({ id: e.od, name: ludzie(r, d, e.od).name }, ' cz-av-xs') : ''}</span>` : ''}
        <div class="cz-wrap"><div class="cz-bubble${big ? ' cz-big' : ''}${pl ? ' cz-has-f' : ''}">${who}${e.wazna ? '<span class="cz-imp-t">Ważne</span>' : ''}${quote}${pl}${txt}<span class="cz-meta">${e.przypieta ? `<span class="cz-m-ic" title="Przypięta">${I.pin}</span>` : ''}${e.wygasa ? `<span class="cz-m-ic" title="Zniknie ${esc(new Date(e.wygasa).toLocaleString('pl-PL'))}">${I.clock}</span>` : ''}${b.zmieniona ? '<span>zmieniona</span>' : ''}${b.znak === 'uwaga' ? '<span class="cz-warn" title="Nie można potwierdzić nadawcy">!</span>' : ''}<time>${esc(hm(e.at))}</time>${st}</span></div>
        ${e.nieudana ? `<p class="cz-fail">${esc(e.nieudana)} <button type="button" data-again="${esc(e.txn)}">Ponów</button> <button type="button" data-drop="${esc(e.txn)}">Usuń</button></p>` : e.lokalna ? '' : reakcje(r, d, e.id)}</div>
        ${e.lokalna || e.usunieta || !c ? '' : `<button type="button" class="cz-more" data-more="${e.id}" aria-label="Działania na wiadomości" title="Więcej">${I.dots}</button>`}</div>`;
    }).join('');
    const top = r.wiecej ? '<button type="button" class="btn btn-ghost btn-sm cz-older" data-older>Pokaż wcześniejsze</button>' : `${stare ? `${stare}<p class="cz-cut">Powyżej są wiadomości sprzed ${esc(new Date(r.ev[0] ? r.ev[0].at : Date.now()).toLocaleDateString('pl-PL'))}, zaszyfrowane kluczem serwera, a nie end-to-end.</p>` : ''}<p class="cz-e2e">${I.lock}<span>${firm ? `Rozmowa firmowa, szyfrowana end-to-end. Czytają ją tylko jej uczestnicy, w tym właściciel${r.uczestnicy.find(u => u.wlasciciel) ? ' – ' + esc(r.uczestnicy.find(u => u.wlasciciel).name) : ''}.` : 'Rozmowa prywatna, szyfrowana end-to-end. Czytają ją tylko jej uczestnicy – nikt inny, także administrator ani właściciel.'}</span></p>`;
    const ask = noKey && firm ? `<p class="cz-ask">Część wcześniejszych ustaleń nie ma jeszcze kluczy na tym urządzeniu. <button type="button" class="btn btn-secondary btn-sm" data-ask>Poproś o wcześniejsze ustalenia</button></p>` : '';
    return top + ask + (html || (stare ? '' : '<p class="cz-empty">Napisz pierwszą wiadomość.</p>'));
  }
  function headHtml(r, d) {
    const p = r.pokoj, u = p.kind === 'para' ? r.uczestnicy.find(x => x.id === p.peer) || person(d, p.peer) : null, w = r.uczestnicy.find(x => x.wlasciciel), on = r.uczestnicy.filter(x => x.online && x.id !== d.me.id).length;
    return `<button type="button" class="cz-ib cz-back" data-back aria-label="Wróć do listy">${icon('left', 'ic')}</button><button type="button" class="cz-head-b" data-info aria-label="Szczegóły rozmowy">${p.kind === 'para' ? av(u) : avRoom(p, d)}
      <span class="cz-head-t"><b><span>${esc(p.kind === 'para' ? u.name : p.name)}</span><span class="cz-lock" title="Szyfrowanie end-to-end jest włączone">${I.lock}</span></b>
      <span class="cz-h-sub"><span class="cz-kind cz-kind-${p.strefa === 'firmowa' ? 'f' : 'p'}">${p.strefa === 'firmowa' ? 'Firmowa' : 'Prywatna'}</span>${u ? `<span class="${u.online ? 'cz-on-t' : ''}">${esc(u.nieaktywne ? 'konto wyłączone' : seen(u) || u.rola || '')}</span>` : `<span>${osob(r.uczestnicy.length)}${w && p.strefa === 'firmowa' && w.id !== d.me.id ? ', w tym właściciel' : on ? `, ${on} online` : ''}</span>`}</span></span></button>
      <button type="button" class="cz-ib" data-szukaj aria-label="Szukaj w rozmowie" title="Szukaj w rozmowie">${icon('search', 'ic')}</button><button type="button" class="cz-ib" data-info aria-label="Szczegóły" title="Szczegóły">${I.dots}</button>`;
  }
  function formHtml(r, d) {
    const p = r.pokoj, u = p.kind === 'para' && r.uczestnicy.find(x => x.id === p.peer);
    if (p.archiwum) return `<p class="cz-ro">Rozmowa jest w archiwum – można ją tylko czytać.${p.zarzadza ? ' <button type="button" class="btn btn-secondary btn-sm" data-reopen>Otwórz ponownie</button>' : ''}</p>`;
    if (!p.pisza) return '<p class="cz-ro">W tym kanale piszą tylko administratorzy.</p>'; if (u && u.nieaktywne) return '<p class="cz-ro">Konto tej osoby jest wyłączone.</p>';
    if (u && !u.e2e) return `<p class="cz-ro">${esc(first(u.name))} nie ma jeszcze kluczy szyfrowania. Napiszesz po pierwszym zalogowaniu tej osoby do nowej wersji aplikacji.</p>`;
    return `<form class="cz-form" id="cz-form"><div class="cz-emo" id="cz-emo" hidden>${EMOJI.map(e => `<button type="button" data-emo="${e}">${e}</button>`).join('')}</div><div class="cz-ctx" id="cz-ctx" hidden></div>
      <div class="cz-row">${d.prawa.pliki ? `<button type="button" class="cz-ib" data-clip aria-label="Dodaj plik" title="Dodaj plik">${I.clip}</button><input type="file" id="cz-file" multiple hidden>` : ''}
      <div class="cz-in"><label class="visually-hidden" for="cz-text">Treść wiadomości</label><textarea id="cz-text" rows="1" maxlength="8000" placeholder="${p.auto === 'ogloszenia' ? 'Ogłoszenie dla wszystkich…' : 'Napisz wiadomość…'}"></textarea><button type="button" class="cz-ib" data-emo-b aria-label="Emoji" aria-expanded="false">${I.smile}</button>${p.strefa === 'firmowa' ? `<button type="button" class="cz-ib cz-imp-b" data-imp aria-label="Oznacz jako ważną" aria-pressed="false" title="Oznacz jako ważną">${I.star}</button>` : ''}</div>
      <button type="submit" class="cz-send" aria-label="Wyślij">${I.send}</button></div></form>`;
  }
  const grow = ta => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };

  // ---------- pliki ----------
  const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
  async function obraz(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }), draw = (max, type, q1) => { const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k)); const x = c.getContext('2d'); if (type === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); } x.drawImage(bmp, 0, 0, c.width, c.height); return { c, type, q1 }; };
    // Zapis od nowa usuwa z obrazu dane o miejscu i urządzeniu (EXIF).
    const png = file.type === 'image/png' && file.size < 1.5e6, a = draw(2560, png ? 'image/png' : 'image/jpeg', .85), blob = await new Promise(r => a.c.toBlob(r, a.type, a.q1));
    const t = draw(360, 'image/jpeg', .6), mini = t.c.toDataURL('image/jpeg', .6), out = { dane: new Uint8Array(await blob.arrayBuffer()), m: a.type, w: a.c.width, h: a.c.height, mini: mini.length < 80000 ? mini : draw(160, 'image/jpeg').c.toDataURL('image/jpeg', .5) };
    bmp.close(); return out;
  }
  async function przygotuj(file) {
    const n = String(file.name || 'plik').slice(0, 160), m = file.type || MIME[n.split('.').pop().toLowerCase()] || 'application/octet-stream';
    if (/^image\/(jpeg|png|webp|heic|heif|bmp)$/.test(m)) try { const o = await obraz(file); return { ...o, n: n.replace(/\.(heic|heif|bmp|webp|jpeg|jpg)$/i, '.jpg'), s: o.dane.length }; } catch (e) { /* format nieobsługiwany przez przeglądarkę – wysyłamy jako plik */ }
    return { dane: new Uint8Array(await file.arrayBuffer()), n, m, s: file.size };
  }
  const blobUrl = (f, m) => { const k = f.id; if (!urls.has(k)) { const p = C().silnik().pobierzPlik(f.id, f.i).then(b => URL.createObjectURL(new Blob([b], { type: m }))); p.catch(() => urls.delete(k)); urls.set(k, p); } return urls.get(k); };
  const zapisz = (u, n) => { const a = document.createElement('a'); a.href = u; a.download = n || 'plik'; document.body.append(a); a.click(); a.remove(); };
  function podgladZdjecia(src, f, raz) {
    const back = document.activeElement, m = document.createElement('div'); m.className = 'cz-view'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Zdjęcie');
    m.innerHTML = `<div class="cz-view-b">${raz ? '<span>Zdjęcie jednorazowe – po zamknięciu nie otworzysz go ponownie</span>' : `<span>${esc(f.n || '')}</span><button type="button" class="cz-ib" data-save aria-label="Pobierz" title="Pobierz">${svg('<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14"/>')}</button>`}<button type="button" class="cz-ib" data-x aria-label="Zamknij">${I.x}</button></div><img src="${esc(src)}" alt="${esc(f.n || 'Zdjęcie')}"${raz ? ' draggable="false"' : ''}>`;
    const end = () => { m.remove(); removeEventListener('keydown', key, true); if (raz) URL.revokeObjectURL(src); if (back && back.isConnected) back.focus({ preventScroll: true }); }, key = e => { if (e.key === 'Escape') { e.stopPropagation(); end(); } if (e.key === 'Tab') { e.preventDefault(); const l = [...m.querySelectorAll('button')]; l[(l.indexOf(document.activeElement) + 1) % l.length].focus(); } };
    m.addEventListener('click', e => { if (e.target.closest('[data-save]')) return zapisz(src, f.n); if (e.target.closest('[data-x]') || e.target === m) end(); }); if (raz) m.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('keydown', key, true); document.body.append(m); m.querySelector('[data-x]').focus();
  }
  async function otworzPlik(r, id, eid, el) {
    const e = r.ev.find(x => x.id === +eid), b = e && body(r, e), f = b && b.tresc && (b.tresc.pliki || []).find(x => x.id === id); if (!f) return;
    if (e.raz) {
      const src = await C().silnik().pobierzPlik(f.id, f.i).then(x => URL.createObjectURL(new Blob([x], { type: isImg(f) ? f.m : 'application/octet-stream' })));
      if (isImg(f)) podgladZdjecia(src, f, true); else { zapisz(src, f.n); setTimeout(() => URL.revokeObjectURL(src), 60000); } return true;
    }
    if (isAudio(f) && f.dl) return graj(el.closest('.cz-audio'), f);
    const src = await blobUrl(f, isImg(f) ? f.m : 'application/octet-stream'); if (isImg(f)) podgladZdjecia(src, f); else zapisz(src, f.n);
  }
  let audio = null;
  async function graj(box, f) {
    const btn = box.querySelector('.cz-play');
    if (audio && audio.id === f.id) { if (audio.a.paused) await audio.a.play(); else audio.a.pause(); return; }
    if (audio) audio.a.pause(); const a = new Audio(await blobUrl(f, f.m.split(';')[0])); audio = { id: f.id, a };
    const ui = () => { const x = document.querySelector(`.cz-audio[data-f="${CSS.escape(f.id)}"]`); if (!x) return; x.querySelector('.cz-play').innerHTML = a.paused ? I.play : I.pause; x.querySelector('.cz-play').setAttribute('aria-label', a.paused ? 'Odtwórz' : 'Zatrzymaj'); x.querySelector('i').style.width = Math.min(100, a.currentTime / (+f.dl || 1) * 100) + '%'; x.querySelector('small').textContent = mmss(a.currentTime || +f.dl || 0); };
    a.ontimeupdate = a.onplay = a.onpause = ui; a.onended = () => { audio = null; a.currentTime = 0; ui(); }; btn.disabled = true; try { await a.play(); } catch (e) { audio = null; throw new Error('Ta przeglądarka nie odtworzy tego nagrania.'); } finally { btn.disabled = false; }
  }

  // ---------- okna wspólne ----------
  const pickHtml = (people, checked = []) => `<div class="cz-pick"><label class="visually-hidden" for="gp-q">Szukaj osoby</label><input id="gp-q" type="search" class="cz-pick-q" placeholder="Szukaj osoby" autocomplete="off">
    <ul class="cz-pick-l">${people.map(p => `<li><label><input type="checkbox" name="m" value="${esc(p.id)}"${checked.includes(p.id) ? ' checked' : ''}> ${av(p, ' cz-av-sm')} <span>${esc(p.name)}<span class="muted small"> · ${esc(p.rola)}</span></span></label></li>`).join('') || '<li class="muted">Brak osób do dodania.</li>'}</ul></div>`;
  const bindPick = box => { const qi = box.querySelector('.cz-pick-q'); if (qi) qi.addEventListener('input', () => box.querySelectorAll('.cz-pick-l li').forEach(li => { li.hidden = !li.textContent.toLowerCase().includes(qi.value.toLowerCase()); })); };
  const picked = f => [...f.querySelectorAll('input[name=m]:checked')].map(i => i.value);
  const dlg = () => document.getElementById('modal-box');
  function nowa(d, done) {
    const both = d.prawa.grupy && d.prawa.firmowe;
    modal('Nowa rozmowa', `${both ? `<div class="cz-type" role="radiogroup" aria-label="Rodzaj rozmowy"><label><input type="radio" name="strefa" value="prywatna" checked><span><b>Prywatna</b><small>Widzą ją tylko wybrane osoby</small></span></label><label><input type="radio" name="strefa" value="firmowa"><span><b>Firmowa</b><small>Uczestniczy w niej także właściciel, historia zostaje</small></span></label></div>` : ''}
      ${U().field('g-name', 'Nazwa', '<input id="g-name" name="name" maxlength="80" required placeholder="np. Ekipa Solec Kujawski">')}<p class="field-label">Uczestnicy</p>${pickHtml(d.osoby.filter(p => p.id !== d.me.id && !p.wylaczone))}`,
    { submit: 'Utwórz', onSubmit: async f => { const members = picked(f), s = f.querySelector('input[name=strefa]:checked'); if (!members.length) throw new Error('Zaznacz co najmniej jedną osobę.'); const g = await post('/grupy', { name: U().val(f, 'name'), members, strefa: s ? s.value : d.prawa.grupy ? 'prywatna' : 'firmowa' }); done(g.id); } }); bindPick(dlg());
  }
  // Zmiana kluczy rozmówcy: wysyłka czeka na świadomą decyzję.
  const pytajKlucze = (e, d) => new Promise(ok => {
    const names = e.osoby.map(i => person(d, i).name).join(', '); let yes = false;
    modal('Zmieniły się klucze bezpieczeństwa', `<p><b>${esc(names)}</b> – ta osoba utworzyła nowe klucze komunikatora, np. po utracie telefonu.</p><p>Jeśli się tego nie spodziewasz, zapytaj ją telefonicznie, zanim wyślesz wiadomość.</p>`, { submit: 'Zaufaj nowym kluczom i wyślij', cancel: 'Nie wysyłaj', onSubmit: async () => { const s = C().silnik(); for (const i of e.osoby) await s.zaakceptuj(i); yes = true; ok(true); } });
    const t = setInterval(() => { if (document.getElementById('modal').hidden) { clearInterval(t); if (!yes) ok(false); } }, 200);
  });
  function kodOkno(kod, po) {
    modal('Zapisz kod odzyskiwania', `<p>Tym kodem odzyskasz rozmowy, gdy stracisz wszystkie swoje urządzenia. Nikt w firmie go nie zna i nie może go odtworzyć.</p><p class="cz-kod" id="cz-kod">${kod.match(/.{1,19}(?:-|$)/g).map(x => `<span>${esc(x.replace(/-$/, ''))}</span>`).join('')}</p>
      <p><button type="button" class="btn btn-secondary btn-sm" data-copy>Kopiuj</button> <button type="button" class="btn btn-secondary btn-sm" data-plik>Zapisz do pliku</button></p><label class="check"><input type="checkbox" name="ok"> Kod jest zapisany w bezpiecznym miejscu, poza tym urządzeniem</label>`,
    { submit: 'Gotowe', onSubmit: async f => { if (!f.elements.ok.checked) throw new Error('Zapisz kod i zaznacz potwierdzenie.'); if (po) po(); } });
    dlg().querySelector('[data-copy]').addEventListener('click', () => navigator.clipboard.writeText(kod).then(() => toast('Skopiowano.'), () => toast('Zaznacz i skopiuj kod ręcznie.')));
    dlg().querySelector('[data-plik]').addEventListener('click', () => { const u = URL.createObjectURL(new Blob([`Kod odzyskiwania Komunikatora MXT\n\n${kod}\n\nKto zna ten kod i hasło do konta, może odczytać Twoje rozmowy.\n`], { type: 'text/plain' })); zapisz(u, 'MXT-kod-odzyskiwania.txt'); setTimeout(() => URL.revokeObjectURL(u), 5000); });
  }
  const sasHtml = p => `<div class="cz-sas">${p.symbole.map((n, i) => `<span><i aria-hidden="true">${p.znaki[i]}</i>${esc(SAS[n] || '')}</span>`).join('')}</div>`;

  // ---------- ekrany przed rozmowami: ładowanie, PIN, nowe urządzenie ----------
  function ekran(box, faza, again) {
    const card = (ic, t, h) => { box.innerHTML = `<div class="cz-gate"><span class="cz-gate-ic">${ic}</span><h2>${t}</h2>${h}</div>`; }, $ = x => box.querySelector(x), e = C().blad();
    const run = (b, fn) => async ev => { if (ev) ev.preventDefault(); const er = $('.form-error'); if (er) er.hidden = true; b.disabled = true; try { await fn(); } catch (x) { if (er) { er.textContent = x.message; er.hidden = false; } else toast(x.message); } finally { b.disabled = false; } };
    if (faza === 'laduje' || faza === 'off') return card(I.lock, 'Uruchamianie szyfrowania', '<p class="muted">Za pierwszym razem potrwa to kilka sekund.</p><div class="cz-load"><i></i></div>');
    if (faza === 'inna-karta') { card(icon('czat', 'ic'), 'Komunikator działa w innej karcie', '<p class="muted">Klucze szyfrowania mogą być używane w jednej karcie naraz.</p><button type="button" class="btn btn-primary" data-go1>Używaj tutaj</button>'); $('[data-go1]').addEventListener('click', () => C().start()); return; }
    if (faza === 'blad') { const st = e && ['czat_wylaczony', 'czat_zablokowany'].includes(e.kod); card(I.lock, st ? 'Komunikator jest niedostępny' : 'Nie udało się uruchomić szyfrowania', `<p class="muted">${esc(e ? e.message : 'Spróbuj ponownie.')}</p><p class="muted small">${st ? '' : 'Bez szyfrowania żadna wiadomość nie zostanie wysłana.'}</p><button type="button" class="btn btn-primary" data-go1>Spróbuj ponownie</button>`); $('[data-go1]').addEventListener('click', () => C().start()); return; }
    if (faza === 'zablokowany') {
      const b = ((C().silnik() || {}).info || {}).blokada || { pin: true };
      card(I.lock, 'Czat jest zablokowany', `<form>${b.pin ? '<label class="visually-hidden" for="cz-pin">PIN</label><input id="cz-pin" class="cz-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="PIN" required>' : ''}<p class="form-error" role="alert" hidden></p>${b.pin ? '<button type="submit" class="btn btn-primary">Odblokuj</button>' : ''}${b.biometria ? `<button type="button" class="btn ${b.pin ? 'btn-secondary' : 'btn-primary'}" data-bio>Odcisk palca lub twarz</button>` : ''}</form><button type="button" class="cz-link" data-forgot>Nie pamiętam PIN-u</button>`);
      const f = $('form'), pin = $('#cz-pin'); if (pin) { if (fine()) pin.focus(); f.addEventListener('submit', run(f.querySelector('[type=submit]'), async () => { try { await C().start({ odblokuj: { pin: pin.value } }); } finally { pin.value = ''; } })); }
      const bio = $('[data-bio]'); if (bio) bio.addEventListener('click', run(bio, async () => { const o = await C().api('POST', 'czat/e2e/odblokuj/opcje', {}); await C().start({ odblokuj: { odpowiedz: await window.MXT_KONTO.get(o) } }); }));
      $('[data-forgot]').addEventListener('click', () => modal('Wyłączyć blokadę czatu?', '<p>Potwierdź tożsamość hasłem do aplikacji. Rozmowy zostaną, a nowy PIN ustawisz w ustawieniach czatu.</p>', { submit: 'Dalej', onSubmit: async () => { await C().api('PUT', 'czat/e2e/blokada', { wylacz: true }); C().start(); } })); return;
    }
    // Nowe urządzenie konta, które ma już klucze.
    const inf = (C().silnik() || {}).info || {}, inne = (inf.urzadzenia || []).filter(u => u.potwierdzone);
    card(I.key, 'Potwierdź to urządzenie', `<p class="muted">Rozmowy są zaszyfrowane, więc to urządzenie musi dostać do nich klucze.</p><div id="cz-sas"></div>
      <div class="cz-opts">${inne.length ? `<button type="button" class="btn btn-primary" data-sas>Potwierdź innym urządzeniem</button><p class="muted small">Otwórz Komunikator na: ${esc([...new Set(inne.map(u => u.label))].slice(0, 3).join(', '))}</p>` : ''}
      ${inf.odzyskiwanie ? `<form><label class="visually-hidden" for="cz-kod-i">Kod odzyskiwania</label><input id="cz-kod-i" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="60" placeholder="Kod odzyskiwania" required><p class="form-error" role="alert" hidden></p><button type="submit" class="btn ${inne.length ? 'btn-secondary' : 'btn-primary'}">Użyj kodu odzyskiwania</button></form>` : ''}
      <button type="button" class="cz-link" data-reset>Nie mam żadnej z tych możliwości</button></div>`);
    const f = $('form'); if (f) f.addEventListener('submit', run(f.querySelector('[type=submit]'), async () => { await C().silnik().odzyskaj($('#cz-kod-i').value); await C().synchro(); }));
    const s = $('[data-sas]'); if (s) s.addEventListener('click', run(s, async () => { await C().silnik().popros(); $('#cz-sas').innerHTML = '<p class="cz-wait-s">Otwórz teraz Komunikator na drugim urządzeniu i wybierz „Porównaj”.</p>'; }));
    $('[data-reset]').addEventListener('click', () => modal('Utworzyć nowe klucze?', '<p><b>Dotychczasowe rozmowy prywatne staną się nieczytelne</b> i nie da się tego cofnąć. Wcześniejsze ustalenia z kanałów firmowych przekażą Ci urządzenia innych uczestników.</p><p>Rozmówcy zobaczą, że Twoje klucze się zmieniły. Pozostałe urządzenia trzeba będzie dodać od nowa.</p>', { submit: 'Utwórz nowe klucze', danger: true, onSubmit: async () => { await C().silnik().resetuj(); await C().synchro(); } }));
  }

  // ---------- ustawienia czatu ----------
  async function ustawienia(d, done) {
    const st = await C().api('GET', 'czat/e2e/stan', undefined, C().silnik().nagl()), b = st.blokada, on = b.pin || b.biometria, m = d.moje, dev = st.urzadzenia, tog = (n, t, h, v) => `<label class="cz-tog"><span><b>${t}</b><small>${h}</small></span><input type="checkbox" role="switch" name="${n}"${v ? ' checked' : ''}></label>`;
    modal('Ustawienia czatu', `<h3 class="cz-h3">Prywatność</h3>${tog('potwierdzenia', 'Potwierdzenia odczytu', 'W rozmowach prywatnych. Gdy wyłączysz, nie widzisz też cudzych. W firmowych działają zawsze.', m.potwierdzenia)}${tog('aktywnosc', 'Pokazuj, że jestem online', 'Także w Zespole.', m.aktywnosc)}${tog('ukryj_nadawce', 'Ukryj nadawcę w powiadomieniach', 'Treści powiadomienia nie pokazują nigdy.', m.ukryj_nadawce)}
      <h3 class="cz-h3">Blokada czatu</h3><p class="muted small">${on ? `Włączona: ${[b.pin && 'PIN', b.biometria && 'odcisk palca lub twarz'].filter(Boolean).join(', ')}.` : 'Osobny PIN albo biometria przy otwieraniu czatu.'}</p><div class="cz-acts"><button type="button" class="btn btn-secondary btn-sm" data-lock>${on ? 'Zmień' : 'Włącz'}</button>${on ? '<button type="button" class="btn btn-secondary btn-sm" data-now>Zablokuj teraz</button><button type="button" class="btn btn-ghost btn-sm" data-unlock>Wyłącz</button>' : ''}</div>
      ${on ? U().field('cz-min', 'Blokuj po bezczynności', `<select id="cz-min" name="blokada_min">${[[1, '1 minuta'], [5, '5 minut'], [15, '15 minut'], [60, '1 godzina'], [240, '4 godziny']].map(([v, n]) => `<option value="${v}"${v === b.min ? ' selected' : ''}>${n}</option>`).join('')}</select>`) : ''}
      <h3 class="cz-h3">Kod odzyskiwania</h3><p class="muted small">${st.odzyskiwanie ? `Utworzony ${esc(U().fd(st.odzyskiwanie))}. Nowy kod unieważnia poprzedni.` : 'Bez kodu utrata wszystkich urządzeń oznacza utratę rozmów prywatnych.'}</p><div class="cz-acts"><button type="button" class="btn ${st.odzyskiwanie ? 'btn-secondary' : 'btn-primary'} btn-sm" data-kod>${st.odzyskiwanie ? 'Utwórz nowy kod' : 'Utwórz kod'}</button></div>
      <h3 class="cz-h3">Moje urządzenia</h3><ul class="cz-devs">${dev.map(x => `<li><span><b>${esc(x.label || 'Urządzenie')}</b><small>${st.urzadzenie && x.id === st.urzadzenie.id ? 'to urządzenie' : `ostatnio ${esc(U().fdt(x.last_seen_at))}`}${x.potwierdzone ? '' : ' · <span class="txt-danger">niepotwierdzone</span>'}</small></span>${st.urzadzenie && x.id === st.urzadzenie.id ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-dev="${esc(x.id)}">Usuń</button>`}</li>`).join('')}</ul>`,
    { submit: 'Zapisz', onSubmit: async f => { await post('/ustawienia', { potwierdzenia: f.elements.potwierdzenia.checked, aktywnosc: f.elements.aktywnosc.checked, ukryj_nadawce: f.elements.ukryj_nadawce.checked, ...(on ? { blokada_min: +f.elements.blokada_min.value } : {}) }, 'PUT'); if (on) C().silnik().info.blokada.min = +f.elements.blokada_min.value; toast('Zapisano.'); done(); } });
    const x = dlg(), click = (s, fn) => x.querySelectorAll(s).forEach(el => el.addEventListener('click', async () => { el.disabled = true; try { await fn(el); } catch (e) { toast(e.message); } finally { el.disabled = false; } }));
    const bl = async o => { const s = C().silnik(); s.info.blokada = (await C().api('GET', 'czat/e2e/stan', undefined, s.nagl())).blokada; toast(o); ustawienia(d, done); };
    click('[data-kod]', async () => kodOkno(await C().silnik().utworzKod(), () => { toast('Kod odzyskiwania zapisany.'); done(); })); click('[data-now]', async () => { document.getElementById('modal').hidden = true; await C().zablokuj(); });
    click('[data-unlock]', async () => { await C().api('PUT', 'czat/e2e/blokada', { wylacz: true }); bl('Blokada wyłączona.'); });
    click('[data-dev]', async el => modal('Usunąć urządzenie?', '<p>Urządzenie zostanie wylogowane i nie odczyta nowych wiadomości.</p>', { submit: 'Usuń', danger: true, onSubmit: async () => { await C().api('DELETE', 'czat/e2e/urzadzenia/' + el.dataset.dev, {}, C().silnik().nagl()); toast('Urządzenie usunięte.'); setTimeout(() => ustawienia(d, done), 0); } }));
    click('[data-lock]', async () => modal(on ? 'Zmień blokadę czatu' : 'Blokada czatu', `${b.pin ? U().field('cz-old', 'Obecny PIN', '<input id="cz-old" name="stary" type="password" inputmode="numeric" maxlength="12" autocomplete="off">') + '<p class="muted small">Nie pamiętasz? Zostaw puste – potwierdzisz hasłem do aplikacji.</p>' : ''}${U().field('cz-new', 'Nowy PIN (4–12 cyfr)', '<input id="cz-new" name="pin" type="password" inputmode="numeric" maxlength="12" autocomplete="off">')}${b.klucze ? `<label class="check"><input type="checkbox" name="bio"${b.biometria ? ' checked' : ''}> Odblokowanie odciskiem palca lub twarzą</label>` : '<p class="muted small">Biometrię włączysz po dodaniu klucza dostępu w „Moje konto”.</p>'}`,
      { submit: 'Zapisz', onSubmit: async f => { const pin = U().val(f, 'pin'), bio = !!(f.elements.bio && f.elements.bio.checked); if (!pin && !b.pin && !bio) throw new Error('Podaj PIN.'); await C().api('PUT', 'czat/e2e/blokada', { pin: pin || undefined, stary: b.pin ? U().val(f, 'stary') || undefined : undefined, biometria: bio, zostaw_pin: !pin }); setTimeout(() => bl('Blokada zapisana.'), 0); } }));
  }

  // ---------- ekran rozmów ----------
  async function messenger(host, alive, mail) {
    let d = null, r = null, wyniki = null, szuka = null, live = true, ctx = { odp: null, edycja: null, pliki: [], raz: false, wazna: false }, nag = null, skok = null, busy = false, znow = false, pomin = false;
    host.innerHTML = `<div class="cz" id="cz"></div>`;
    const box = host.querySelector('#cz'), $ = s => box.querySelector(s), ok = () => live && alive() && document.body.contains(box), S = () => C().silnik();
    const draw = () => { const l = $('#cz-list'); if (!l || !d) return; const y = l.scrollTop, h = listHtml(d, wyniki); if (l.dataset.h !== h) { l.innerHTML = h; l.dataset.h = h; l.scrollTop = y; } box.querySelectorAll('[data-filtr]').forEach(b => { const on = b.dataset.filtr === filtr; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); };
    const msgs = () => $('#cz-msgs'), end = () => { const m = msgs(); if (m) m.scrollTop = m.scrollHeight; };
    const drawMsgs = force => { const m = msgs(); if (!m || !r) return; const at = m.scrollHeight - m.scrollTop - m.clientHeight < 80, h = msgsHtml(r, d); if (m.dataset.h !== h) { m.innerHTML = h; m.dataset.h = h; wymiary(m); } if (at || force) end(); };
    async function lista() { const n = await get(''); if (!ok()) return; d = n; const s = S(); if (!s) return; for (const x of d.rozmowy) await odszyfruj(x.id, [x.last, x.last_edit].filter(e => e && e.tresc)); if (!ok()) return; draw(); baner(); window.MXT.chatCount(); }
    function baner() { const b = $('#cz-ban'), i = (S() || {}).info; if (b) b.innerHTML = i && !i.odzyskiwanie && C().faza() === 'gotowy' ? `<button type="button" class="cz-ban" data-kodnow>${I.key}<span><b>Zapisz kod odzyskiwania</b><small>Bez niego utrata telefonu to utrata rozmów</small></span></button>` : ''; }
    async function przeczytaj() { if (!r || document.hidden) return; const l = r.ev.filter(e => e.typ === 'wiadomosc').pop(); if (l && l.id > (r.pokoj.last_id || 0)) { r.pokoj.last_id = l.id; await post(`/pokoje/${r.pokoj.id}/przeczytane`, { id: l.id }).catch(() => {}); } }
    async function stare(x) { if (!x.wiecej && x.stare === null) { x.stare = []; x.stare = await get(`/pokoje/${x.pokoj.id}/starsze`).catch(() => []); } }

    function szkielet() {
      box.innerHTML = `<aside class="cz-left"><div class="cz-top"><h2>Czaty</h2>${mail ? '<button type="button" class="btn btn-ghost btn-sm" data-mail>Poczta od klientów</button>' : ''}<button type="button" class="cz-ib" data-set aria-label="Ustawienia czatu" title="Ustawienia czatu">${I.gear}</button><button type="button" class="cz-ib" data-new aria-label="Nowa rozmowa" title="Nowa rozmowa">${icon('plus', 'ic')}</button></div>
        <div class="cz-filters" role="group" aria-label="Rodzaj rozmów">${[['wszystkie', 'Wszystkie'], ['prywatne', 'Prywatne'], ['firmowe', 'Firmowe']].map(([k, n]) => `<button type="button" data-filtr="${k}">${n}</button>`).join('')}</div>
        <div class="cz-search">${icon('search', 'ic ic-sm')}<label class="visually-hidden" for="cz-q">Szukaj</label><input id="cz-q" type="search" placeholder="Szukaj rozmów i wiadomości" value="${esc(q)}" autocomplete="off"></div><div id="cz-ban"></div>
        <ul class="cz-list" id="cz-list"></ul></aside><section class="cz-thread" id="cz-thread"></section>`;
      const qi = $('#cz-q'); qi.addEventListener('input', () => { q = qi.value; wyniki = null; draw(); }); watek();
    }
    function watek() {
      const t = $('#cz-thread'); if (!t) return; box.classList.toggle('cz-open', !!r); nagrywanie(null);
      if (!r) { t.innerHTML = `<div class="cz-none"><span class="cz-none-ic">${I.lock}</span><p><b>Wybierz rozmowę</b></p><p>Prywatne czytają tylko ich uczestnicy. W firmowych uczestniczy też właściciel. Wszystkie są szyfrowane end-to-end.</p></div>`; return; }
      t.innerHTML = `<header class="cz-head">${headHtml(r, d)}</header><div id="cz-find"></div><div class="cz-msgs" id="cz-msgs" role="log" aria-live="polite"></div><div id="cz-foot"></div><div class="cz-drop" hidden>Upuść pliki, aby je wysłać</div>`;
      stopka(true); drawMsgs(true);
    }
    // Stopka zmienia się tylko, gdy zmieni się prawo pisania – wpisywany tekst nie ginie przy odświeżaniu.
    function stopka(force) { const f = $('#cz-foot'); if (!f) return; const h = formHtml(r, d); if (!force && f.dataset.h === h) return; f.innerHTML = h; f.dataset.h = h; pole(); }
    function pole() {
      const f = $('#cz-form'); if (!f) return; const ta = f.querySelector('textarea'), id = r.pokoj.id; ta.value = drafts[id] || ''; grow(ta); przycisk();
      ta.addEventListener('input', () => { drafts[id] = ta.value; grow(ta); przycisk(); });
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine()) { e.preventDefault(); f.requestSubmit(); } if (e.key === 'Escape' && (ctx.odp || ctx.edycja)) { e.stopPropagation(); czysc(); } });
      ta.addEventListener('paste', e => { const l = [...(e.clipboardData ? e.clipboardData.files : [])]; if (l.length && d.prawa.pliki) { e.preventDefault(); dodaj(l); } });
      const fi = $('#cz-file'); if (fi) fi.addEventListener('change', () => { dodaj([...fi.files]); fi.value = ''; });
      f.addEventListener('submit', e => { e.preventDefault(); nadaj(); }); kontekst(); if (fine()) ta.focus();
    }
    const mozeMic = () => d.prawa.glosowe && window.MediaRecorder && navigator.mediaDevices;
    function przycisk() { const b = $('.cz-send'), ta = $('#cz-text'); if (!b || !ta) return; const mic = !ta.value.trim() && !ctx.pliki.length && !ctx.edycja && mozeMic(); b.innerHTML = nag ? I.send : mic ? I.mic : I.send; b.classList.toggle('cz-mic', !!mic && !nag); b.setAttribute('aria-label', nag ? 'Wyślij nagranie' : mic ? 'Nagraj wiadomość głosową' : ctx.edycja ? 'Zapisz zmianę' : 'Wyślij'); b.disabled = !nag && !mic && !ta.value.trim() && !ctx.pliki.length; }
    function kontekst() {
      const c = $('#cz-ctx'); if (!c) return; const e = ctx.edycja || ctx.odp, cb = e && body(r, e).tresc;
      c.innerHTML = nag ? `<div class="cz-rec"><i></i><span>Nagrywanie <b id="cz-rec-t">0:00</b></span><button type="button" class="btn btn-ghost btn-sm" data-rec-x>Anuluj</button></div>` : `${e ? `<div class="cz-ctx-q">${ctx.edycja ? icon('edit', 'ic ic-sm') : I.reply}<span><b>${ctx.edycja ? 'Zmiana wiadomości' : esc(ludzie(r, d, e.od).name)}</b><small>${esc(skrot(cb, e))}</small></span><button type="button" class="cz-ib" data-ctx-x aria-label="Anuluj">${I.x}</button></div>` : ''}
        ${ctx.pliki.length ? `<div class="cz-atts">${ctx.pliki.map((f, i) => `<span class="cz-att">${f.url ? `<img src="${esc(f.url)}" alt="">` : I.file}<span>${esc(f.file.name || 'plik')}<small>${esc(size(f.file.size))}</small></span><button type="button" class="cz-ib" data-att="${i}" aria-label="Usuń plik">${I.x}</button></span>`).join('')}</div>${r.pokoj.strefa === 'prywatna' ? `<label class="check cz-raz"><input type="checkbox" id="cz-raz"${ctx.raz ? ' checked' : ''}> Tylko do jednego otwarcia</label>` : ''}` : ''}`;
      c.hidden = !c.innerHTML.trim(); const ra = $('#cz-raz'); if (ra) ra.addEventListener('change', () => { ctx.raz = ra.checked; }); const im = $('[data-imp]'); if (im) { im.classList.toggle('on', ctx.wazna); im.setAttribute('aria-pressed', String(ctx.wazna)); } przycisk();
    }
    function czysc() { if (ctx.edycja) { const ta = $('#cz-text'); if (ta) { ta.value = ''; drafts[r.pokoj.id] = ''; grow(ta); } } ctx.pliki.forEach(f => f.url && URL.revokeObjectURL(f.url)); ctx = { odp: null, edycja: null, pliki: [], raz: false, wazna: false }; kontekst(); }
    function dodaj(list) {
      if (!r || !$('#cz-form')) return; if (!d.prawa.pliki) return toast('Wysyłanie plików jest wyłączone przez administratora.'); if (ctx.edycja) czysc();
      for (const f of list) { if (ctx.pliki.length >= 10) { toast('Najwyżej 10 plików naraz.'); break; } if (f.size > d.prawa.plik_mb * 1048576 && !/^image\//.test(f.type)) { toast(`„${f.name}” jest za duży. Limit to ${d.prawa.plik_mb} MB.`); continue; } if (!f.size) continue; ctx.pliki.push({ file: f, url: /^image\/(jpeg|png|webp|gif)$/.test(f.type) ? URL.createObjectURL(f) : null }); }
      kontekst(); const ta = $('#cz-text'); if (ta && fine()) ta.focus();
    }

    // ---------- wysyłanie ----------
    async function nadaj() {
      const ta = $('#cz-text'); if (!ta || !r) return; if (nag) return nagrywanie('wyslij');
      const txt = ta.value.trim(); if (!txt && !ctx.pliki.length) { if (!ctx.edycja && mozeMic()) nagrywanie('start'); return; }
      const x = r, p = { id: r.pokoj.id, peer: r.pokoj.peer, strefa: r.pokoj.strefa }, c = ctx;
      if (p.strefa === 'firmowa' && r.pokoj.auto === 'ogloszenia' && !c.edycja && !c.zgoda) return modal('Opublikować ogłoszenie?', '<p>Zobaczą je wszyscy pracownicy i każdy dostanie powiadomienie.</p>', { submit: 'Opublikuj', onSubmit: async () => { ctx.zgoda = true; setTimeout(nadaj, 0); } });
      if (c.edycja) { const e = c.edycja, was = body(r, e).tresc; if (txt === was.txt) return czysc(); const b = $('.cz-send'); b.disabled = true; try { await zGotowym(() => S().wyslij(p, { txt }, { typ: 'edycja', cel: e.id })); if (ok() && r === x) { ctx.edycja = e; czysc(); } await odswiez(p.id); } catch (err) { toast(err.message); przycisk(); } return; }
      const odp = c.odp ? { id: c.odp.id, od: c.odp.od, txt: skrot(body(r, c.odp).tresc, c.odp) } : undefined, files = c.pliki, mk = (o, i) => ({ txn: crypto.randomUUID(), typ: 'wiadomosc', od: d.me.id, at: new Date().toISOString(), wazna: c.wazna || undefined, raz: (c.raz && !!o.file) || undefined, file: o.file, lokalna: { txt: o.txt || '', ...(i === 0 && odp ? { odp } : {}) } });
      // Każdy plik jest osobną wiadomością; tekst idzie z pierwszym.
      const l = files.length ? files.map((f, i) => mk({ file: f.file, txt: i ? '' : txt }, i)) : [mk({ txt }, 0)];
      ta.value = ''; drafts[p.id] = ''; grow(ta); ctx.pliki = []; files.forEach(f => f.url && URL.revokeObjectURL(f.url)); ctx = { odp: null, edycja: null, pliki: [], raz: false, wazna: false }; kontekst(); const em = $('#cz-emo'); if (em) em.hidden = true; if (fine()) ta.focus();
      x.out.push(...l); drawMsgs(true); for (const o of l) await wyslij(x, p, o);
    }
    async function zGotowym(fn) { try { return await fn(); } catch (e) { if (e.kod !== 'zmiana-kluczy' || !await pytajKlucze(e, d)) throw e; return fn(); } }
    async function wyslij(x, p, o) {
      delete o.nieudana;
      try {
        const s = S(); if (!s) throw new Error('Szyfrowanie nie jest gotowe. Nie wysłano.');
        if (o.file && !o.gotowy) { const f = await przygotuj(o.file); if (f.dane.length > d.prawa.plik_mb * 1048576) throw new Error(`Plik jest za duży. Limit to ${d.prawa.plik_mb} MB.`); const up = await s.wyslijPlik(p.id, f.dane); o.gotowy = { id: up.id, i: up.i, n: f.n, m: f.m, s: f.s, ...(f.w ? { w: f.w, h: f.h } : {}), ...(f.mini && !o.raz ? { mini: f.mini } : {}), ...(o.file.dl ? { dl: o.file.dl } : {}) }; o.lokalna.pliki = [o.gotowy]; }
        const e = await zGotowym(() => s.wyslij(p, o.lokalna, { txn: o.txn, wazna: o.wazna, raz: o.raz, pliki: o.gotowy ? [o.gotowy.id] : undefined }));
        x.out = x.out.filter(y => y !== o); if (!x.ev.some(y => y.id === e.id)) x.ev.push(e); await odszyfruj(p.id, [e]); lista().catch(() => {});
      } catch (e) { o.nieudana = e.kod === 'siec' ? 'Brak połączenia. Nie wysłano.' : e.message; if (e.status === 409 && o.gotowy) o.gotowy = null; }
      if (ok() && r === x) drawMsgs(true);
    }

    // ---------- nagranie głosowe ----------
    async function nagrywanie(co) {
      if (co === 'start') {
        let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return toast('Brak zgody na użycie mikrofonu.'); }
        if (!ok() || !$('#cz-form')) return st.getTracks().forEach(t => t.stop());
        const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)), rec = new MediaRecorder(st, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {}), parts = [], t0 = Date.now();
        rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); }; rec.start(1000);
        nag = { rec, st, parts, t0, pokoj: r.pokoj.id, t: setInterval(() => { const s = (Date.now() - t0) / 1000, el = $('#cz-rec-t'); if (el) el.textContent = mmss(s); if (s >= 300) nagrywanie('wyslij'); }, 500) }; box.classList.add('cz-recording'); kontekst(); return;
      }
      if (!nag) return; const n = nag; nag = null; clearInterval(n.t); box.classList.remove('cz-recording'); const dl = Math.max(1, Math.round((Date.now() - n.t0) / 1000));
      await new Promise(z => { n.rec.onstop = z; n.rec.stop(); }); n.st.getTracks().forEach(t => t.stop()); kontekst();
      if (co === 'wyslij' && r && r.pokoj.id === n.pokoj) { const m = (n.rec.mimeType || 'audio/webm').split(';')[0], f = new File(n.parts, 'nagranie.' + (m === 'audio/mp4' ? 'm4a' : 'webm'), { type: m }); f.dl = dl; ctx.pliki.push({ file: f }); nadaj(); }
    }

    // ---------- działania na wiadomości ----------
    function menu(id, at) {
      const e = r.ev.find(x => x.id === +id); if (!e || e.usunieta) return; const b = body(r, e), c = b.tresc; if (!c) return;
      const p = r.pokoj, mine = e.od === d.me.id, firm = p.strefa === 'firmowa', pisze = p.pisza && !p.archiwum, del = firm ? d.prawa.moderuje || (mine && Date.now() - new Date(e.at) < d.prawa.usuwanie_min * 60e3) : mine || p.my_role === 'wlasciciel';
      const a = (k, ic, t, cl = '') => `<button type="button" role="menuitem" class="${cl}" data-a="${k}">${ic}<span>${t}</span></button>`, m = document.createElement('div'); m.className = 'cz-menu-w';
      m.innerHTML = `<div class="cz-menu" role="menu">${p.archiwum ? '' : `<div class="cz-quick">${QUICK.map(x => `<button type="button" data-q="${x}" aria-label="Reakcja ${x}">${x}</button>`).join('')}</div>`}
        ${pisze ? a('odp', I.reply, 'Odpowiedz') : ''}${c.txt ? a('kopiuj', I.copy, 'Kopiuj') : ''}${mine && pisze && !e.raz && !(c.pliki || []).length ? a('edytuj', icon('edit', 'ic'), 'Edytuj') : ''}
        ${pisze ? a('przypnij', I.pin, e.przypieta ? 'Odepnij' : 'Przypnij') + (firm ? a('wazna', I.star, e.wazna ? 'Usuń oznaczenie ważnej' : 'Oznacz jako ważną') : '') : ''}
        ${mine || firm ? a('kto', I.eye, 'Kto przeczytał') : ''}${firm && b.wersje ? a('wersje', icon('historia', 'ic'), 'Poprzednie wersje') : ''}${del ? a('usun', icon('kosz', 'ic'), 'Usuń', 'txt-danger') : ''}</div>`;
      const back = document.activeElement, zam = () => { m.remove(); removeEventListener('keydown', key, true); if (back && back.isConnected) back.focus({ preventScroll: true }); }, key = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); zam(); } if (['ArrowDown', 'ArrowUp'].includes(ev.key)) { ev.preventDefault(); const l = [...m.querySelectorAll('button')], i = l.indexOf(document.activeElement); l[(i + (ev.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus(); } };
      document.body.append(m); addEventListener('keydown', key, true); const w = m.firstElementChild;
      if (!narrow()) { const g = w.getBoundingClientRect(), k = at.getBoundingClientRect(); w.style.left = Math.max(8, Math.min(innerWidth - g.width - 8, mine ? k.right - g.width : k.left)) + 'px'; w.style.top = Math.max(8, Math.min(innerHeight - g.height - 8, k.bottom + 4)) + 'px'; }
      w.querySelector('button').focus({ preventScroll: true });
      m.addEventListener('click', async ev => {
        const qb = ev.target.closest('[data-q]'), ab = ev.target.closest('[data-a]'); if (!qb && !ab) { if (ev.target === m) zam(); return; } zam(); if (qb) return reaguj(e.id, qb.dataset.q);
        const ta = $('#cz-text');
        try { switch (ab.dataset.a) {
          case 'odp': if (ctx.edycja) czysc(); ctx.odp = e; kontekst(); if (ta) ta.focus(); break;
          case 'edytuj': czysc(); ctx.edycja = e; ta.value = c.txt; grow(ta); kontekst(); ta.focus(); break;
          case 'kopiuj': await navigator.clipboard.writeText(c.txt); toast('Skopiowano.'); break;
          case 'przypnij': await post('/wiadomosci/' + e.id, { przypieta: !e.przypieta }, 'PATCH'); await odswiez(p.id); break;
          case 'wazna': await post('/wiadomosci/' + e.id, { wazna: !e.wazna }, 'PATCH'); await odswiez(p.id); break;
          case 'kto': { await odswiez(p.id); const u = r.uczestnicy.filter(x => x.id !== e.od), row = x => `<li>${av(x, ' cz-av-sm')}<span class="cz-mn">${esc(x.name)}</span></li>`, t = u.filter(x => x.do >= e.id), n = u.filter(x => x.do !== undefined && x.do < e.id), h = u.filter(x => x.do === undefined); modal('Kto przeczytał', `${t.length ? `<h3 class="cz-h3">Przeczytane (${t.length})</h3><ul class="cz-members">${t.map(row).join('')}</ul>` : ''}${n.length ? `<h3 class="cz-h3">Jeszcze nie (${n.length})</h3><ul class="cz-members">${n.map(row).join('')}</ul>` : ''}${h.length ? '<p class="muted small">Potwierdzenia odczytu są wyłączone u Ciebie albo u części rozmówców.</p>' : ''}`); break; }
          case 'wersje': modal('Poprzednie wersje', `<ul class="cz-vers">${b.wersje.map((v, i) => `<li><small>${esc(U().fdt(v.at))}${i === b.wersje.length - 1 ? ' · obecna' : ''}</small><p>${esc(v.txt || '')}</p></li>`).join('')}</ul>`); break;
          case 'usun': modal('Usunąć wiadomość?', `<p>Zniknie u wszystkich uczestników.${firm ? ' Zostanie informacja, że była tu wiadomość.' : ''}</p>`, { submit: 'Usuń', danger: true, onSubmit: async () => { await post('/wiadomosci/' + e.id, {}, 'DELETE'); odswiez(p.id); } }); break;
        } } catch (x) { toast(x.message); }
      });
    }
    async function reaguj(id, e) {
      const m = r.rel.find(x => x.typ === 'reakcja' && x.cel === +id && x.od === d.me.id), p = r.pokoj;
      try { if (m && dec.get(m.id) && dec.get(m.id).tresc && dec.get(m.id).tresc.e === e) { await post('/wiadomosci/' + m.id, {}, 'DELETE'); r.rel = r.rel.filter(x => x !== m); drawMsgs(); } else { await zGotowym(() => S().wyslij({ id: p.id, peer: p.peer, strefa: p.strefa }, { e }, { typ: 'reakcja', cel: +id })); await odswiez(p.id); } } catch (x) { toast(x.message); }
    }

    // ---------- szczegóły rozmowy ----------
    async function szczegoly() {
      const p = r.pokoj, firm = p.strefa === 'firmowa', x = d.rozmowy.find(y => y.id === p.id) || {}, peer = p.peer && r.uczestnicy.find(u => u.id === p.peer), w = r.uczestnicy.find(u => u.wlasciciel), kod = peer && peer.e2e ? await S().kodRozmowy(p.peer) : null, ttl = p.kind === 'para' || (p.zarzadza && (!firm || d.prawa.moderuje));
      const stale = u => u.wlasciciel || (firm && u.rola === 'Administrator' && u.auto);
      const el = document.createElement('div'); el.className = 'cz-info'; el.innerHTML = `<header class="cz-head"><button type="button" class="cz-ib" data-info-x aria-label="Zamknij szczegóły">${icon('left', 'ic')}</button><span class="cz-head-t"><b>Szczegóły rozmowy</b></span></header><div class="cz-info-b">
        <div class="cz-who">${p.kind === 'para' ? av(peer || person(d, p.peer)) : avRoom(p, d)}<b>${esc(p.kind === 'para' ? person(d, p.peer).name : p.name)}</b><span class="cz-kind cz-kind-${firm ? 'f' : 'p'}">${firm ? 'Rozmowa firmowa' : 'Rozmowa prywatna'}</span></div>
        <p class="cz-sec">${I.lock}<span><b>Szyfrowanie end-to-end jest włączone.</b> ${firm ? `Właściciel${w ? ` (${esc(w.name)})` : ''} uczestniczy we wszystkich rozmowach firmowych.` : 'Administrator i właściciel nie mają dostępu, jeśli nie są uczestnikami.'}</span></p>
        <div class="cz-acts cz-acts-g"><button type="button" class="btn btn-secondary btn-sm" data-moje="przypnij">${I.pin}${x.przypieta ? 'Odepnij rozmowę' : 'Przypnij rozmowę'}</button><button type="button" class="btn btn-secondary btn-sm" data-moje="wycisz">${I.mute}${x.wyciszona ? 'Włącz powiadomienia' : 'Wycisz'}</button></div>
        <h3 class="cz-h3">Udostępnione</h3><div class="cz-filters" role="group" aria-label="Udostępnione"><button type="button" data-gal="pliki" class="on">Zdjęcia i pliki</button><button type="button" data-gal="przypiete">Przypięte</button>${firm ? '<button type="button" data-gal="wazne">Ważne</button>' : ''}</div><div id="cz-gal"><p class="muted small">Wczytywanie…</p></div>
        <h3 class="cz-h3">Znikające wiadomości</h3>${ttl && !p.archiwum ? `<label class="visually-hidden" for="cz-ttl">Znikające wiadomości</label><select id="cz-ttl">${TTL.map(([v, n]) => `<option value="${v}"${v === p.znikanie_s ? ' selected' : ''}>${n}</option>`).join('')}</select><p class="muted small">Dotyczy nowych wiadomości u wszystkich uczestników.</p>` : `<p class="muted small">${ttlName(p.znikanie_s)}</p>`}
        ${kod ? `<h3 class="cz-h3">Kod bezpieczeństwa</h3><p class="cz-num">${kod.map(k => `<span>${k}</span>`).join('')}</p><p class="muted small">Porównajcie go przy spotkaniu albo przez telefon. Ten sam kod u obu osób potwierdza, że nikt nie podsłuchuje.</p>` : ''}
        ${p.kind !== 'para' ? `<h3 class="cz-h3">Uczestnicy (${r.uczestnicy.length})</h3><ul class="cz-members">${r.uczestnicy.map(u => `<li>${av(u, ' cz-av-sm')}<span class="cz-mn">${esc(u.name)}${u.id === d.me.id ? ' (Ty)' : ''}<small>${esc(u.zalozyl && !firm ? 'założyciel' : u.rola)}${u.e2e ? '' : ' · bez kluczy, jeszcze nie czyta'}</small></span>${p.zarzadza && !p.archiwum && u.id !== d.me.id && !stale(u) ? `<button type="button" class="btn btn-ghost btn-sm" data-out-u="${esc(u.id)}">Usuń</button>` : ''}</li>`).join('')}</ul>
          <div class="cz-acts">${p.zarzadza && !p.archiwum ? '<button type="button" class="btn btn-secondary btn-sm" data-add>Dodaj osoby</button>' : ''}${p.zarzadza && !p.auto && !p.archiwum ? '<button type="button" class="btn btn-secondary btn-sm" data-name>Zmień nazwę</button>' : ''}${p.zarzadza && !['ogloszenia', 'ogolny', 'zarzad'].includes(p.auto) ? `<button type="button" class="btn btn-secondary btn-sm" data-arch-r>${p.archiwum ? 'Otwórz ponownie' : 'Przenieś do archiwum'}</button>` : ''}${p.kind === 'grupa' ? `<button type="button" class="btn btn-ghost btn-sm" data-leave>Opuść</button>${p.my_role === 'wlasciciel' ? '<button type="button" class="btn btn-ghost btn-sm txt-danger" data-delg>Usuń grupę</button>' : ''}` : ''}</div>` : ''}</div>`;
      const old = $('.cz-info'); if (old) old.remove(); $('#cz-thread').append(el); el.querySelector('[data-info-x]').focus({ preventScroll: true });
      const g = el.querySelector('#cz-gal'), id = p.id, akt = fn => async ev => { const b = ev.currentTarget; b.disabled = true; try { await fn(b); } catch (e) { toast(e.message); } finally { b.disabled = false; } }, on = (s, fn) => el.querySelectorAll(s).forEach(b => b.addEventListener('click', akt(fn))), znow1 = async () => { await lista(); await odswiez(id); if (ok() && r && r.pokoj.id === id) szczegoly(); };
      // Galeria: serwer podaje tylko zaszyfrowane wiadomości z plikami; nazwy i miniatury powstają tutaj.
      const gal = async k => {
        el.querySelectorAll('[data-gal]').forEach(b => b.classList.toggle('on', b.dataset.gal === k)); let l = [], po = null, z; do { z = await get(`/pokoje/${id}?filtr=${k}${po ? '&przed=' + po : ''}`); const ms = z.zdarzenia.filter(e => e.typ === 'wiadomosc'); l = [...ms, ...l]; po = z.wiecej && ms.length ? ms[0].id : null; await odszyfruj(id, z.zdarzenia); for (const e of z.zdarzenia) { const t = ['edycja', 'reakcja'].includes(e.typ) ? r.rel : null; if (t && !t.some(y => y.id === e.id)) t.push(e); } } while (po && l.length < 300);
        if (!el.isConnected) return; l.reverse(); r.gal = l; const fs = l.flatMap(e => { const b = body(r, e); return ((b.tresc && b.tresc.pliki) || []).filter(okPlik).map(f => ({ e, f })); }).filter(y => !y.e.raz);
        g.innerHTML = k === 'pliki' ? (fs.length ? `<div class="cz-grid">${fs.filter(y => isImg(y.f)).map(y => plikHtml(y.f, y.e)).join('')}</div>${fs.filter(y => !isImg(y.f)).map(y => `<div class="cz-g-f">${plikHtml(y.f, y.e)}<small>${esc(first(ludzie(r, d, y.e.od).name))}, ${esc(short(y.e.at))}</small></div>`).join('')}` : '<p class="muted small">Brak zdjęć i plików.</p>')
          : l.map(e => { const b = body(r, e); return `<button type="button" class="cz-g-m" data-jump="${e.id}"><small>${esc(ludzie(r, d, e.od).name)}, ${esc(short(e.at))}</small><span>${esc(b.tresc ? skrot(b.tresc, e) : 'Zaszyfrowana wiadomość')}</span></button>`; }).join('') || `<p class="muted small">${k === 'wazne' ? 'Brak ważnych wiadomości.' : 'Brak przypiętych wiadomości.'}</p>`;
      };
      on('[data-gal]', b => gal(b.dataset.gal)); gal('pliki').catch(() => {}); on('[data-info-x]', async () => el.remove());
      on('[data-moje]', async b => { if (b.dataset.moje === 'przypnij') { await post(`/pokoje/${id}/moje`, { przypieta: !x.przypieta }, 'PATCH'); return znow1(); } if (x.wyciszona) { await post(`/pokoje/${id}/moje`, { wycisz_h: 0 }, 'PATCH'); return znow1(); }
        modal('Wycisz powiadomienia', U().field('cz-w', 'Na jak długo', `<select id="cz-w" name="h">${[[1, '1 godzina'], [8, '8 godzin'], [24, '1 dzień'], [168, '7 dni'], [87600, 'Na stałe']].map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>`), { submit: 'Wycisz', onSubmit: async f => { await post(`/pokoje/${id}/moje`, { wycisz_h: +f.elements.h.value }, 'PATCH'); znow1(); } }); });
      const t = el.querySelector('#cz-ttl'); if (t) t.addEventListener('change', async () => { try { await post('/grupy/' + id, { znikanie_s: +t.value }, 'PATCH'); toast('Zapisano.'); await odswiez(id); } catch (e) { toast(e.message); t.value = p.znikanie_s; } });
      on('[data-out-u]', async b => { const u = r.uczestnicy.find(y => y.id === b.dataset.outU); modal('Usunąć z rozmowy?', `<p><b>${esc(u.name)}</b> nie zobaczy już nowych wiadomości.</p>`, { submit: 'Usuń', danger: true, onSubmit: async () => { await post('/grupy/' + id, { remove: [u.id] }, 'PATCH'); znow1(); } }); });
      on('[data-add]', async () => { modal('Dodaj osoby', `${pickHtml(d.osoby.filter(o => !o.wylaczone && !r.uczestnicy.some(u => u.id === o.id)))}<p class="muted small">${firm ? 'Nowe osoby dostaną też wcześniejsze ustalenia.' : 'Nowe osoby zobaczą tylko wiadomości wysłane po ich dodaniu.'}</p>`, { submit: 'Dodaj', onSubmit: async f => { const l = picked(f); if (!l.length) throw new Error('Zaznacz osobę.'); await post('/grupy/' + id, { add: l }, 'PATCH'); if (firm) setTimeout(() => S() && S().przekazHistorie().catch(() => {}), 500); znow1(); } }); bindPick(dlg()); });
      on('[data-name]', async () => modal('Zmień nazwę', U().field('g-name', 'Nazwa', `<input id="g-name" name="name" maxlength="80" required value="${esc(p.name)}">`), { onSubmit: async f => { await post('/grupy/' + id, { name: U().val(f, 'name') }, 'PATCH'); znow1(); } }));
      on('[data-arch-r]', async () => { await post(`/pokoje/${id}/archiwum`, { archiwum: !p.archiwum }); toast(p.archiwum ? 'Rozmowa otwarta ponownie.' : 'Rozmowa jest w archiwum.'); znow1(); });
      on('[data-leave]', async () => modal('Opuścić grupę?', '<p>Nie zobaczysz już jej wiadomości.</p>', { submit: 'Opuść', danger: true, onSubmit: async () => { await post(`/grupy/${id}/opusc`, {}); rooms.delete(id); zamknijWatek(); lista(); } }));
      on('[data-delg]', async () => modal('Usunąć grupę?', '<p>Znikną wszystkie jej wiadomości i pliki, u wszystkich uczestników. Tej operacji nie można cofnąć.</p>', { submit: 'Usuń grupę', danger: true, onSubmit: async () => { await post('/grupy/' + id, {}, 'DELETE'); rooms.delete(id); zamknijWatek(); lista(); } }));
    }

    // ---------- wyszukiwanie lokalne ----------
    async function przeszukaj(id, f, stron, na) {
      let x = rooms.get(id) || await wczytaj(id); const got = new Set();
      const hit = () => { for (const e of x.ev) if (!got.has(e.id) && e.typ === 'wiadomosc' && !e.usunieta) { const c = body(x, e).tresc; if (!c) continue; const t = [c.txt, ...(c.pliki || []).map(y => y && y.n)].filter(Boolean).find(v => String(v).toLowerCase().includes(f)); if (t) { got.add(e.id); na({ r: id, id: e.id, at: e.at, kto: first(ludzie(x, d, e.od).name), txt: String(t).replace(/\s+/g, ' ') }); } } };
      hit(); for (let i = 0; i < stron && x.wiecej; i++) { x = await wczytaj(id, { przed: x.ev[0].id }); hit(); } await stare(x); for (const m of x.stare || []) if (m.body.toLowerCase().includes(f)) na({ r: id, id: 's' + m.id, at: m.created_at, kto: first(m.sender_name), txt: m.body.replace(/\s+/g, ' ') });
    }
    async function wszedzie() {
      const f = q.trim().toLowerCase(), w = wyniki = Object.assign([], { trwa: true }); draw();
      for (const x of d.rozmowy.filter(y => filtr === 'wszystkie' || (filtr === 'firmowe') === (y.strefa === 'firmowa'))) { if (wyniki !== w || !ok()) return; await przeszukaj(x.id, f, 20, y => { w.push({ ...y, name: nameOf(x, d) }); }).catch(() => {}); w.sort((a, b) => new Date(b.at) - new Date(a.at)); draw(); }
      w.trwa = false; if (wyniki === w) draw();
    }
    function szukajTu() {
      const h = $('#cz-find'); if (h.innerHTML) { h.innerHTML = ''; return; } h.innerHTML = `<div class="cz-fbar"><label class="visually-hidden" for="cz-fq">Szukaj w rozmowie</label><input id="cz-fq" type="search" placeholder="Szukaj w tej rozmowie" autocomplete="off"><button type="button" class="cz-ib" data-fx aria-label="Zamknij wyszukiwanie">${I.x}</button></div><ul class="cz-fres" hidden></ul>`;
      const i = $('#cz-fq'), l = h.querySelector('.cz-fres'), id = r.pokoj.id; i.focus(); let t = 0, n = 0; h.querySelector('[data-fx]').addEventListener('click', () => { h.innerHTML = ''; n++; });
      i.addEventListener('input', () => { clearTimeout(t); const k = ++n, f = i.value.trim().toLowerCase(); l.hidden = f.length < 2; if (f.length < 2) return; t = setTimeout(async () => { const w = [], show = done => { if (k !== n) return; w.sort((a, b) => new Date(b.at) - new Date(a.at)); l.innerHTML = w.map(y => `<li><button type="button" data-jump="${esc(y.id)}"><small>${esc(y.kto)}, ${esc(short(y.at))}</small><span>${mark(y.txt, f)}</span></button></li>`).join('') + (done ? (w.length ? '' : '<li class="cz-note">Brak wiadomości z tym tekstem.</li>') : '<li class="cz-note">Szukam…</li>'); }; show(); await przeszukaj(id, f, 40, y => { w.push(y); show(); }).catch(() => {}); if (k === n) { show(true); if (r && r.pokoj.id === id) drawMsgs(); } }, 250); });
    }
    async function idzDo(id) {
      if (String(id)[0] !== 's') for (let i = 0; i < 60 && !r.ev.some(e => e.id === +id) && r.wiecej; i++) await wczytaj(r.pokoj.id, { przed: r.ev[0].id }); else await stare(r);
      drawMsgs(); const inf = $('.cz-info'); if (inf) inf.remove(); const el = box.querySelector(String(id)[0] === 's' ? `[data-old="${CSS.escape(String(id).slice(1))}"]` : `[data-m="${CSS.escape(String(id))}"]`); if (!el) return toast('Tej wiadomości już nie ma.');
      el.scrollIntoView({ block: 'center' }); el.classList.add('cz-flash'); setTimeout(() => el.classList.remove('cz-flash'), 1600);
    }

    // ---------- otwieranie i odświeżanie ----------
    const pusty = n => { r = null; watek(); box.classList.add('cz-open'); $('#cz-thread').innerHTML = `<header class="cz-head"><button type="button" class="cz-ib cz-back" data-back aria-label="Wróć do listy">${icon('left', 'ic')}</button><span class="cz-head-t"><b>${esc(n)}</b></span></header><div class="cz-msgs"><p class="cz-empty">Wczytywanie…</p></div>`; };
    async function otworz(id, eid) {
      if (r && r.pokoj.id === id) { if (eid) idzDo(eid); return; }
      sel = id; ctx.pliki.forEach(f => f.url && URL.revokeObjectURL(f.url)); ctx = { odp: null, edycja: null, pliki: [], raz: false, wazna: false }; draw();
      if (narrow() && !pushed) { history.pushState(history.state, '', PATH); pushed = true; }
      // Rozmowa zmienia się od razu: z pamięci albo jako pusty ekran, żeby tekst nigdy nie trafił do poprzedniej.
      const mam = rooms.get(id); if (mam && mam.stare !== null) { r = mam; watek(); } else pusty(nameOf(d.rozmowy.find(x => x.id === id) || { name: '' }, d));
      try { const n = await wczytaj(id); await stare(n); if (!ok() || sel !== id) return; if (r === n) { drawMsgs(true); stopka(); $('.cz-head').innerHTML = headHtml(r, d); } else { r = n; watek(); } if (eid) idzDo(eid); await przeczytaj(); await lista(); if (n.pokoj.strefa === 'firmowa') S().przekazHistorie().catch(() => {}); }
      catch (e) { toast(e.message); if (sel === id) zamknijWatek(); }
    }
    async function doOsoby(uid) { const x = d.rozmowy.find(y => y.peer === uid); if (x) return otworz(x.id); sel = null; pusty(person(d, uid).name); try { const n = await post('/para', { user_id: uid }); await lista(); otworz(n.id); } catch (e) { toast(e.message); zamknijWatek(); } }
    function zamknijWatek(wstecz) { sel = null; r = null; if (pushed) { pushed = false; if (wstecz !== true) { pomin = true; history.back(); } } watek(); draw(); }
    // „Wstecz” w telefonie wraca z rozmowy do listy bez przeładowania ekranu.
    window.MXT_CZAT.wstecz = () => { if (!ok()) return false; if (pomin) { pomin = false; return true; } if (sel && pushed) { zamknijWatek(true); return true; } return false; };
    async function odswiez(id) {
      if (!r || r.pokoj.id !== id || !S()) return; if (busy) { znow = true; return; } busy = true;
      try { do { znow = false; const x = r, n = await wczytaj(id); if (!ok() || r !== x && r !== n) return; r = n; drawMsgs(); const h = $('.cz-head'); if (h) h.innerHTML = headHtml(r, d); stopka(); await przeczytaj(); } while (znow); }
      catch (e) { if (e.status === 404 && ok() && r && r.pokoj.id === id) { rooms.delete(id); toast('Nie uczestniczysz już w tej rozmowie.'); zamknijWatek(); } } finally { busy = false; }
    }
    // Znikające wiadomości: usuwane z ekranu punktualnie, bez czekania na serwer.
    const zegar = setInterval(() => { if (!ok()) return koniec(); for (const x of rooms.values()) x.ev = x.ev.filter(e => { const k = !e.wygasa || new Date(e.wygasa) > new Date(); if (!k) dec.delete(e.id); return k; }); if (r) drawMsgs(); }, 5000);

    box.addEventListener('click', async ev => {
      const t = ev.target, g = (s, k) => { const b = t.closest(`[data-${s}]`); return b && box.contains(b) ? (k ? b.dataset[k] : b) : null; }; let v;
      try {
        if ((v = g('filtr', 'filtr'))) { filtr = v; wyniki = null; return draw(); } if (g('mail')) { tab = 'poczta'; return host.dispatchEvent(new CustomEvent('cz-mail')); } if (g('set')) return await ustawienia(d, () => { lista(); if (r) odswiez(r.pokoj.id); });
        if (g('new')) { if (!d.prawa.grupy && !d.prawa.firmowe) return toast('Wybierz osobę z listy, aby zacząć rozmowę.'); return nowa(d, async id => { await lista(); otworz(id); }); }
        if (g('kodnow')) return kodOkno(await S().utworzKod(), () => { toast('Kod odzyskiwania zapisany.'); baner(); }); if (g('ai')) return U().go('/pomocnik'); if (g('arch')) { arch = !arch; return draw(); } if (g('find')) return wszedzie();
        if ((v = g('p', 'p'))) return doOsoby(v); if ((v = g('r')) && v.classList.contains('cz-item')) return otworz(v.dataset.r, v.dataset.e);
        if (g('back')) return void zamknijWatek(); if (!r) return; if (g('info')) return await szczegoly(); if (g('szukaj')) return szukajTu(); if ((v = g('jump', 'jump'))) return await idzDo(v);
        if ((v = g('older'))) { v.disabled = true; const m = msgs(), h = m.scrollHeight - m.scrollTop; await wczytaj(r.pokoj.id, { przed: r.ev[0].id }); await stare(r); drawMsgs(); m.scrollTop = m.scrollHeight - h; return; }
        if ((v = g('ask'))) { v.disabled = true; await S().poprosHistorie(r.pokoj.id); toast('Wysłano prośbę. Ustalenia pojawią się, gdy inny uczestnik otworzy aplikację.'); return; }
        if (g('reopen')) { await post(`/pokoje/${r.pokoj.id}/archiwum`, { archiwum: false }); await odswiez(r.pokoj.id); return lista(); } if ((v = g('again', 'again'))) { const o = r.out.find(x => x.txn === v); if (o) { const x = r; delete o.nieudana; drawMsgs(); return wyslij(x, { id: x.pokoj.id, peer: x.pokoj.peer, strefa: x.pokoj.strefa }, o); } return; } if ((v = g('drop', 'drop'))) { r.out = r.out.filter(x => x.txn !== v); return drawMsgs(); }
        if ((v = g('re'))) return reaguj(v.dataset.id, v.dataset.re); if ((v = g('more'))) return menu(v.dataset.more, v); if ((v = g('f'))) { if (v.classList.contains('cz-audio') && !t.closest('.cz-play')) return; if (v.disabled) return; v.setAttribute('aria-busy', 'true'); const src = r.gal && !r.ev.some(e => e.id === +v.dataset.id) ? { ...r, ev: r.gal } : r; try { if (await otworzPlik(src, v.dataset.f, v.dataset.id, v)) odswiez(r.pokoj.id); } finally { v.removeAttribute('aria-busy'); } return; }
        if (g('clip')) return $('#cz-file').click(); if ((v = g('emo-b'))) { const e = $('#cz-emo'); e.hidden = !e.hidden; return v.setAttribute('aria-expanded', String(!e.hidden)); } if ((v = g('emo', 'emo'))) { const ta = $('#cz-text'); ta.setRangeText(v, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); if (fine()) ta.focus(); return; }
        if (g('imp')) { ctx.wazna = !ctx.wazna; return kontekst(); } if (g('ctx-x')) return czysc(); if (g('rec-x')) return nagrywanie('anuluj'); if ((v = g('att', 'att'))) { const [x] = ctx.pliki.splice(+v, 1); if (x && x.url) URL.revokeObjectURL(x.url); return kontekst(); }
        const m = t.closest('.cz-m'), was = m && m.classList.contains('cz-sel'); box.querySelectorAll('.cz-sel').forEach(x => x.classList.remove('cz-sel')); if (m && !was && !t.closest('a, button')) m.classList.add('cz-sel');
      } catch (e) { toast(e.message); }
    });
    // Przytrzymanie (telefon) albo prawy przycisk otwiera menu wiadomości.
    box.addEventListener('contextmenu', e => { const m = e.target.closest('.cz-m[data-m]'); if (!m || e.target.closest('a') || String(getSelection()).trim() || !m.querySelector('.cz-more')) return; e.preventDefault(); menu(m.dataset.m, m.querySelector('.cz-bubble')); });
    let over = 0; const zPlikami = e => r && $('#cz-form') && e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    box.addEventListener('dragenter', e => { if (zPlikami(e)) { e.preventDefault(); over++; $('.cz-drop').hidden = false; } }); box.addEventListener('dragover', e => { if (zPlikami(e)) e.preventDefault(); }); box.addEventListener('dragleave', () => { if (over && !--over && $('.cz-drop')) $('.cz-drop').hidden = true; });
    box.addEventListener('drop', e => { if (!zPlikami(e)) return; e.preventDefault(); over = 0; $('.cz-drop').hidden = true; dodaj([...e.dataTransfer.files]); });
    const widok = () => { if (!document.hidden && ok() && C().faza() === 'gotowy' && r) odswiez(r.pokoj.id); }; document.addEventListener('visibilitychange', widok);

    // ---------- fazy szyfrowania ----------
    let gotowe = false;
    async function faza(f) {
      if (!ok()) return koniec();
      if (f === 'gotowy') { if (gotowe) return; gotowe = true; box.classList.remove('cz-gated'); szkielet(); const l = $('#cz-list'); l.innerHTML = '<li class="cz-note">Wczytywanie rozmów…</li>'; try { await lista(); } catch (e) { l.innerHTML = `<li class="cz-note">${esc(e.message)}</li>`; return; } const w = sel; sel = null; if (skok) { const s = skok; skok = null; if (s.osoba) return doOsoby(s.osoba); if (s.ogloszenia) { const x = d.rozmowy.find(y => y.auto === 'ogloszenia'); return x && otworz(x.id); } if (s.ustawienia) return ustawienia(d, lista); if (d.rozmowy.some(x => x.id === s.pokoj)) return otworz(s.pokoj); toast('Nie uczestniczysz w tej rozmowie.'); } else if (w && !narrow() && d.rozmowy.some(x => x.id === w)) otworz(w); return; }
      gotowe = false; r = null; d = d && f === 'gotowy' ? d : null; if (['zablokowany', 'off', 'inna-karta'].includes(f)) wyczysc(); box.classList.remove('cz-open'); box.classList.add('cz-gated'); ekran(box, f);
    }
    let pytam = false;
    const un = C().on(async (co, x) => {
      if (!ok()) return koniec(); if (co === 'faza') return faza(x); if (!d && co !== 'klucze') return;
      if (co === 'pokoj') { if (r && r.pokoj.id === x) await odswiez(x); lista().catch(() => {}); }
      else if (co === 'odczyt') { if (r && r.pokoj.id === x) odswiez(x); } else if (co === 'lista') { lista().catch(() => {}); if (r) odswiez(r.pokoj.id); }
      else if (co === 'nowe') { for (const y of rooms.values()) await odszyfruj(y.pokoj.id, [...y.ev, ...y.rel].filter(e => (dec.get(e.id) || {}).blad)); if (ok() && d) { for (const y of d.rozmowy) await odszyfruj(y.id, [y.last, y.last_edit].filter(e => e && e.tresc && (dec.get(e.id) || {}).blad)); drawMsgs(); draw(); } }
      else if (co === 'klucze') sas(x);
    });
    // Porównanie symboli – po obu stronach ten sam obraz.
    function sas(p) {
      const h = $('#cz-sas');
      if (h) {   // nowe urządzenie
        if (!p) return; if (p.etap === 'symbole') { if (h.querySelector('.cz-sas')) return; h.innerHTML = `<p>Czy na drugim urządzeniu widać te same symbole, w tej samej kolejności?</p>${sasHtml(p)}<div class="cz-acts"><button type="button" class="btn btn-primary" data-sas-ok>Zgadzają się</button><button type="button" class="btn btn-secondary" data-sas-no>Nie</button></div>`; const o = $('.cz-opts'); if (o) o.hidden = true; h.querySelector('[data-sas-ok]').addEventListener('click', async e => { e.currentTarget.disabled = true; await S().symboleZgodne(); C().synchro(); }); h.querySelector('[data-sas-no]').addEventListener('click', async () => { await S().anulujPotwierdzanie(); ekran(box, 'niepotwierdzone'); toast('Urządzenie nie zostało potwierdzone.'); }); }
        else if (p.etap === 'anulowane') { ekran(box, 'niepotwierdzone'); toast('Potwierdzanie zostało przerwane.'); } else if (['potwierdzone', 'gotowe'].includes(p.etap)) h.innerHTML = '<p class="cz-wait-s">Czekam na drugie urządzenie i klucze rozmów…</p>'; return;
      }
      if (!gotowe || !p) { if (!p) pytam = false; return; }
      if (p.etap === 'prosba' && !pytam) { pytam = true; modal('Nowe urządzenie', '<p>Na Twoim koncie zalogowano nowe urządzenie, które prosi o dostęp do rozmów. <b>Potwierdź tylko wtedy, gdy masz je teraz przy sobie.</b></p>', { submit: 'Porównaj', cancel: 'To nie ja', onSubmit: async () => { await S().przyjmij(); C().synchro(); toast('Za chwilę zobaczysz symbole.'); } }); dlg().querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { S() && S().anulujPotwierdzanie(); pytam = false; })); }
      if (p.etap === 'symbole' && pytam !== 'symbole') { pytam = 'symbole'; modal('Porównaj symbole', `<p>Czy na nowym urządzeniu widać te same symbole, w tej samej kolejności?</p>${sasHtml(p)}`, { submit: 'Zgadzają się', cancel: 'Nie zgadzają się', onSubmit: async () => { await S().symboleZgodne(); C().synchro(); } }); dlg().querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { S() && S().anulujPotwierdzanie(); pytam = false; })); }
      if (p.etap === 'gotowe') { pytam = false; toast('Nowe urządzenie potwierdzone.'); } if (p.etap === 'anulowane') { pytam = false; toast('Potwierdzanie zostało przerwane.'); }
    }
    function koniec() { if (!live) return; live = false; clearInterval(zegar); un(); document.removeEventListener('visibilitychange', widok); if (nag) { const n = nag; nag = null; clearInterval(n.t); try { n.rec.stop(); } catch (e) { /* zatrzymane */ } n.st.getTracks().forEach(t => t.stop()); } if (audio) { audio.a.pause(); audio = null; } setTimeout(() => { if (!document.getElementById('cz') && C().faza() !== 'off') { wyczysc(); C().zamknij('off'); } }, 1500); }
    messenger.koniec = koniec; skok = messenger.skok; messenger.skok = null;
    box.classList.add('cz-gated'); ekran(box, 'laduje'); const f = await C().start(); if (ok()) await faza(f);
  }

  async function hubPage(root, path, alive) {
    const sp = U().urlParams(), skok = sp.get('z') ? { osoba: sp.get('z') } : sp.get('r') ? { pokoj: sp.get('r') } : sp.get('k') ? { ogloszenia: true } : sp.get('u') ? { ustawienia: true } : null;
    if (skok) { tab = 'wiadomosci'; pushed = false; sel = null; } else if (narrow() && !keep) { sel = null; pushed = false; }
    keep = false; if (location.search) history.replaceState({}, '', PATH);
    const mail = has('tasks.use') && window.MXT_ETAP4; if (!mail) tab = 'wiadomosci';
    const body = U().frame(root, path, 'Komunikator', tab === 'poczta' ? 'Poczta od klientów' : '', tab === 'poczta' ? '<button type="button" class="btn btn-secondary" id="cz-wroc">Wróć do czatów</button>' : '');
    const rerender = () => { keep = true; U().render(PATH, root); }, to = root.querySelector('#cz-wroc'); if (to) to.addEventListener('click', () => { tab = 'wiadomosci'; rerender(); });
    if (messenger.koniec) messenger.koniec(); if (tab === 'poczta') return window.MXT_ETAP4.customerMail(body, rerender, alive);
    body.addEventListener('cz-mail', rerender); messenger.skok = skok; await messenger(body, alive, mail);
  }
  window.MXT_MODULES.register(PATH, { title: 'Komunikator', perm: 'chat.use', render: hubPage });   // otwierany z górnego paska (public/app.js), bez pozycji w menu
})();
