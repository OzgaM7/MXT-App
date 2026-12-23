'use strict';
// Komunikator pracowników: kanał publiczny „Ogólny”, czaty grupowe, wiadomości prywatne 1:1
// i komunikaty administratora do wszystkich. Dla biura dodatkowo zakładka „Poczta od klientów”.
// Treść wiadomości jest w bazie zaszyfrowana (serwer – lib/czat-szyfr.js); powiadomienia nie zawierają treści.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), has = p => U().has(p), modal = (...a) => U().modal(...a);
  const PATH = '/komunikacja';
  let tab = 'wiadomosci', sel = null, q = '', keep = false, pushed = false;
  const narrow = () => window.matchMedia && matchMedia('(max-width: 899px)').matches;
  const fine = () => window.matchMedia && matchMedia('(pointer: fine)').matches;

  const initials = n => String(n || '?').split(/[\s.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('') || '?';
  const hm = v => new Date(v).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  const dayDiff = v => { const d = new Date(v), n = new Date(); return Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5); };
  const short = v => { const k = dayDiff(v); return k < 1 ? hm(v) : k === 1 ? 'wczoraj' : k < 7 ? new Date(v).toLocaleDateString('pl-PL', { weekday: 'short' }) : new Date(v).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }); };
  const dayName = v => { const k = dayDiff(v); return k < 1 ? 'Dzisiaj' : k === 1 ? 'Wczoraj' : new Date(v).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' }); };
  // „online” albo „ostatnio dziś o 14:32”
  const seenText = p => p.online ? 'online' : !p.last_seen ? '' : `ostatnio ${dayDiff(p.last_seen) < 1 ? 'dziś' : dayDiff(p.last_seen) === 1 ? 'wczoraj' : new Date(p.last_seen).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' })} o ${hm(p.last_seen)}`;
  // Stały kolor osoby (awatar i nazwa w grupie) – z identyfikatora konta.
  const tone = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 8; };
  const av = (p, cls = '') => `<span class="cz-av cz-t${tone(p.id)}${cls}${p.online ? ' cz-live' : ''}" aria-hidden="true">${esc(initials(p.name))}</span>`;
  const avRoom = x => x.kind === 'publiczny' ? '<span class="cz-av cz-av-pub" aria-hidden="true">#</span>' : `<span class="cz-av cz-av-grp" aria-hidden="true">${U().icon('ekipy', 'ic ic-sm')}</span>`;
  const avAll = () => `<span class="cz-av cz-av-all" aria-hidden="true">${U().icon('megafon', 'ic ic-sm')}</span>`;
  // Treść: adresy stron jako linki; same emoji – duże.
  const linked = t => esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  const onlyEmoji = t => t.length <= 14 && /^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|[\u{1f3fb}-\u{1f3ff}]|\s)+$/u.test(t);
  const EMOJI = ['👍', '👌', '🙏', '👏', '💪', '🙂', '😀', '😂', '😉', '😅', '🤔', '😎', '😕', '😡', '❤️', '🔥', '✅', '❌', '⚠️', '❓', '📞', '📷', '🔧', '🚗'];

  function listHtml(d) {
    const f = q.toLowerCase(), match = s => !f || String(s).toLowerCase().includes(f), b = d.broadcasts;
    const item = (key, pic, name, sub, at, unread) => `<li><button type="button" class="cz-item${sel === key ? ' cz-on' : ''}${unread ? ' cz-unread' : ''}" data-sel="${esc(key)}">
      ${pic}<span class="cz-i-main"><span class="cz-i-top"><b>${esc(name)}</b>${at ? `<span class="cz-i-at">${esc(short(at))}</span>` : ''}</span>
      <span class="cz-i-bot"><span class="cz-i-sub">${sub}</span>${unread ? `<span class="cz-badge" aria-label="${unread} nieprzeczytanych">${unread > 99 ? '99+' : unread}</span>` : ''}</span></span></button></li>`;
    const talks = [
      ...d.rooms.filter(x => match(x.name)).map(x => ({ at: x.last_at, top: x.kind === 'publiczny', html: item('r:' + x.id, avRoom(x), x.name,
        x.last_body ? `${x.last_mine ? 'Ty' : esc(String(x.last_sender || '').split(' ')[0])}: ${esc(x.last_body)}` : x.kind === 'publiczny' ? 'Kanał dla wszystkich' : `${x.members_n} ${x.members_n < 5 ? 'osoby' : 'osób'}`, x.last_at, x.unread) })),
      ...(match('Komunikaty do wszystkich') ? [{ at: b.last_at, top: true, html: item('k', avAll(), 'Komunikaty do wszystkich', b.last_body ? esc(b.last_body) : 'Ogłoszenia firmy', b.last_at, b.unread) }] : []),
      ...d.people.filter(p => p.last_at && match(p.name + ' ' + p.login)).map(p => ({ at: p.last_at, html: item('z:' + p.id, av(p), p.name, `${p.last_mine ? 'Ty: ' : ''}${esc(p.last_body)}`, p.last_at, p.unread) }))
    ].sort((x, y) => (y.at ? new Date(y.at) : 0) - (x.at ? new Date(x.at) : 0) || (y.top ? 1 : 0) - (x.top ? 1 : 0));
    const rest = d.people.filter(p => !p.last_at && match(p.name + ' ' + p.login)).sort((x, y) => (y.online ? 1 : 0) - (x.online ? 1 : 0));
    const on = d.people.filter(p => p.online);
    return `${!f && on.length ? `<li class="cz-now"><span class="cz-now-t">Online teraz: ${on.length}</span><span class="cz-now-l">${on.map(p => `<button type="button" data-sel="z:${esc(p.id)}" aria-label="Napisz: ${esc(p.name)}">${av(p)}<span>${esc(p.name.split(' ')[0])}</span></button>`).join('')}</span></li>` : ''}
      ${!f || match('Asystent AI') ? `<li><button type="button" class="cz-item" id="cz-ai"><span class="cz-av cz-av-ai" aria-hidden="true">${U().icon('ai', 'ic ic-sm')}</span><span class="cz-i-main"><span class="cz-i-top"><b>Asystent AI</b></span><span class="cz-i-bot"><span class="cz-i-sub">Pytania, polecenia, dokumenty</span></span></span></button></li>` : ''}
      ${talks.map(t => t.html).join('')}
      ${rest.length ? `<li class="cz-sep">Pozostali pracownicy</li>${rest.map(p => item('z:' + p.id, av(p), p.name, p.online ? '<span class="cz-on-t">online</span>' : esc(p.role_label), null, 0)).join('')}` : ''}
      ${f && !talks.length && !rest.length ? '<li class="empty-inline">Nic nie znaleziono.</li>' : ''}`;
  }

  const TICK = '<svg viewBox="0 0 16 11" aria-hidden="true"><path d="M1.5 6l3 3L11 2.2"/></svg>', TICKS = '<svg viewBox="0 0 18 11" aria-hidden="true"><path d="M1 6l3 3 6.5-6.8M7.6 8.4l.8.6L15 2.2"/></svg>';
  function msgsHtml(t, d) {
    if (!t.items.length) return `<p class="cz-empty">${t.kind === 'k' ? 'Brak komunikatów.' : 'Napisz pierwszą wiadomość.'}</p>`;
    // Kolejne wiadomości tej samej osoby (do 5 min) tworzą jeden blok: nazwa nad pierwszą, „ogonek” i awatar przy ostatniej.
    const same = (a, b) => a && b && String(a.sender_id) === String(b.sender_id) && Math.abs(new Date(b.created_at) - new Date(a.created_at)) < 3e5 && new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString();
    let day = '';
    return t.items.map((m, i) => {
      const dn = new Date(m.created_at).toDateString(), sep = dn !== day ? `<div class="cz-day"><span>${esc(dayName(m.created_at))}</span></div>` : ''; day = dn;
      const mine = String(m.sender_id) === String(d.me.id), first = !same(t.items[i - 1], m), last = !same(m, t.items[i + 1]);
      const canDel = !m.wait && (t.kind === 'k' ? d.can_broadcast : t.kind === 'r' ? (mine || t.can_moderate) : mine);
      const who = first && (t.kind === 'k' || (t.kind === 'r' && !mine)) ? `<span class="cz-from cz-n${tone(m.sender_id)}">${esc(m.sender_name)}</span>` : '';
      const state = m.wait ? '<span class="cz-wait">wysyłanie…</span>' : t.kind === 'k' ? (m.read_count != null ? `<span>odczytało ${esc(m.read_count)} z ${esc(m.recipients)}</span>` : '') : mine && t.kind === 'z' ? `<span class="cz-tick${m.read_at ? ' cz-read' : ''}" title="${m.read_at ? 'Przeczytana' : 'Dostarczona'}">${m.read_at ? TICKS : TICK}<span class="visually-hidden">${m.read_at ? 'przeczytana' : 'dostarczona'}</span></span>` : '';
      return `${sep}<div class="cz-m ${t.kind === 'k' ? 'cz-bc' : mine ? 'cz-mine' : 'cz-their'}${first ? ' cz-first' : ''}${last ? ' cz-last' : ''}" data-m="${esc(m.id)}">
        ${t.kind === 'r' && !mine ? `<span class="cz-side">${last ? av({ id: m.sender_id, name: m.sender_name }, ' cz-av-xs') : ''}</span>` : ''}
        <div class="cz-bubble${onlyEmoji(m.body) ? ' cz-big' : ''}">${who}<span class="cz-txt">${linked(m.body)}</span><span class="cz-meta"><time>${esc(hm(m.created_at))}</time>${state}</span></div>
        ${canDel ? `<button type="button" class="cz-del" data-del="${esc(m.id)}" aria-label="Usuń wiadomość" title="Usuń">${U().icon('kosz', 'ic ic-sm')}</button>` : ''}</div>`;
    }).join('');
  }

  async function loadThread(key) {
    if (!key) return null;
    if (key === 'k') return { key, kind: 'k', title: 'Komunikaty do wszystkich', sub: 'Ogłoszenia dla całego zespołu', items: await api('czat/komunikaty') };
    if (key.startsWith('r:')) {
      const x = await api('czat/pokoje/' + key.slice(2)), on = (x.members || []).filter(m => m.online).length;
      return { key, kind: 'r', room: x.room, members: x.members, can_moderate: x.can_moderate, title: x.room.name,
        sub: x.room.kind === 'publiczny' ? 'Kanał dla wszystkich pracowników' : `${x.members.length} ${x.members.length < 5 ? 'osoby' : 'osób'}, ${on} online`, items: x.messages };
    }
    const r = await api('czat/z/' + key.slice(2));
    return { key, kind: 'z', title: r.peer.name, sub: r.peer.is_active ? seenText(r.peer) || r.peer.role_label : 'konto wyłączone', items: r.messages, peer: r.peer };
  }
  const headAv = t => t.kind === 'k' ? avAll() : t.kind === 'r' ? avRoom(t.room) : av({ id: t.peer.id, name: t.title, online: t.peer.online });
  const headSub = t => `<span class="cz-h-sub${t.kind === 'z' && t.peer.online ? ' cz-on-t' : ''}">${esc(t.sub)}</span>`;

  function threadHtml(t, d) {
    if (!t) return `<div class="cz-none"><span class="cz-none-ic">${U().icon('czat', 'ic')}</span><p><b>Wybierz rozmowę</b></p><p>Kanał „Ogólny” widzą wszyscy, grupy tylko ich członkowie, a wiadomości prywatne tylko Ty i odbiorca.</p></div>`;
    const canWrite = t.kind === 'z' ? t.peer.is_active : t.kind === 'r' ? true : d.can_broadcast;
    const acts = t.kind === 'r' && t.room.kind === 'grupa' ? `<button type="button" class="btn btn-ghost btn-sm" id="cz-manage">${t.room.my_role === 'wlasciciel' ? 'Zarządzaj' : 'Członkowie'}</button>` : '';
    return `<header class="cz-head"><button type="button" class="cz-ib cz-back" id="cz-back" aria-label="Wróć do listy">${U().icon('left', 'ic')}</button>
        <span id="cz-h-av">${headAv(t)}</span><div class="cz-head-t"><b>${esc(t.title)}</b><span id="cz-h-sub">${headSub(t)}</span></div>${acts}</header>
      <div class="cz-msgs" id="cz-msgs" role="log" aria-live="polite">${msgsHtml(t, d)}</div>
      ${canWrite ? `<form class="cz-form" id="cz-form"><div class="cz-emo" id="cz-emo" hidden>${EMOJI.map(e => `<button type="button" data-emo="${e}">${e}</button>`).join('')}</div>
        <div class="cz-in"><button type="button" class="cz-ib" id="cz-emo-b" aria-label="Emoji" aria-expanded="false">${ICON.smile}</button><label class="visually-hidden" for="cz-text">${t.kind === 'k' ? 'Treść komunikatu do wszystkich' : 'Treść wiadomości'}</label>
        <textarea id="cz-text" name="body" rows="1" maxlength="4000" placeholder="${t.kind === 'k' ? 'Komunikat do wszystkich…' : 'Napisz wiadomość…'}"></textarea></div>
        <button type="submit" class="cz-send" aria-label="${t.kind === 'k' ? 'Wyślij do wszystkich' : 'Wyślij'}" disabled>${ICON.send}</button></form>`
        : `<p class="cz-ro">${t.kind === 'k' ? 'Komunikaty wysyła administrator.' : 'Konto tej osoby jest wyłączone.'}</p>`}`;
  }
  const ICON = {
    send: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.6 20.4 21 12.9c.8-.4.8-1.5 0-1.8L3.6 3.6c-.7-.3-1.4.3-1.2 1L4.3 11l8.7 1-8.7 1-1.9 6.4c-.2.7.5 1.3 1.2 1z"/></svg>',
    smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.6"/><path d="M8.3 14.2a4.4 4.4 0 0 0 7.4 0M9 9.6v.2M15 9.6v.2"/></svg>'
  };
  // Pole tekstowe rośnie z treścią (do ok. 6 linii).
  const grow = ta => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };

  // Wybór osób (lista z wyszukiwaniem i polami wyboru) – nowa grupa i dodawanie członków.
  const pickHtml = (people, checked = [], id = 'gp') => `<div class="cz-pick"><label class="visually-hidden" for="${id}-q">Szukaj osoby</label><input id="${id}-q" type="search" class="cz-pick-q" placeholder="Szukaj osoby" autocomplete="off">
    <ul class="cz-pick-l">${people.map(p => `<li><label><input type="checkbox" name="m" value="${esc(p.id)}"${checked.includes(p.id) ? ' checked' : ''}> ${av(p, ' cz-av-sm')} <span>${esc(p.name)}<span class="muted small"> · ${esc(p.role_label)}</span></span></label></li>`).join('') || '<li class="muted">Brak osób do dodania.</li>'}</ul></div>`;
  const bindPick = box => { const qi = box.querySelector('.cz-pick-q'); if (qi) qi.addEventListener('input', () => box.querySelectorAll('.cz-pick-l li').forEach(li => { li.hidden = !li.textContent.toLowerCase().includes(qi.value.toLowerCase()); })); };
  const picked = f => [...f.querySelectorAll('input[name=m]:checked')].map(i => i.value);

  function newGroup(d, rerender) {
    const box = modal('Nowa grupa', `${U().field('g-name', 'Nazwa grupy', '<input id="g-name" name="name" maxlength="80" required placeholder="np. Ekipa Solec Kujawski">')}
      <p class="field-label">Członkowie</p>${pickHtml(d.people)}`,
    { submit: 'Utwórz grupę', onSubmit: async f => {
      const members = picked(f);
      if (!members.length) throw new Error('Zaznacz co najmniej jedną osobę.');
      const g = await api('czat/grupy', { name: U().val(f, 'name'), members });
      toast('Grupa utworzona.'); sel = 'r:' + g.id; rerender();
    } });
    bindPick(box);
  }

  function manageGroup(t, d, rerender) {
    const owner = t.room.my_role === 'wlasciciel', memberIds = t.members.map(m => m.id);
    const others = d.people.filter(p => !memberIds.includes(p.id));
    const list = `<ul class="cz-members">${t.members.map(m => `<li>${av(m, ' cz-av-sm')}<span class="cz-mn">${esc(m.name)}${m.member_role === 'wlasciciel' ? ' <span class="chip chip-soon">właściciel</span>' : ''}</span>
      ${owner && m.id !== d.me.id ? `<label class="cz-rm"><input type="checkbox" name="rm" value="${esc(m.id)}"> usuń</label>` : ''}</li>`).join('')}</ul>`;
    const box = modal(owner ? 'Zarządzaj grupą' : 'Członkowie grupy', owner ? `${U().field('g-name', 'Nazwa grupy', `<input id="g-name" name="name" maxlength="80" required value="${esc(t.room.name)}">`)}
        <p class="field-label">Członkowie (${t.members.length})</p>${list}
        <p class="field-label">Dodaj osoby</p>${pickHtml(others, [], 'ga')}
        <div class="cz-danger"><button type="button" class="btn btn-ghost btn-sm txt-danger" id="g-del">Usuń grupę</button><button type="button" class="btn btn-ghost btn-sm" id="g-leave">Opuść grupę</button></div>`
      : `${list}<div class="cz-danger"><button type="button" class="btn btn-ghost btn-sm" id="g-leave">Opuść grupę</button></div>`,
    owner ? { submit: 'Zapisz zmiany', onSubmit: async f => {
      await api('czat/grupy/' + t.room.id, { name: U().val(f, 'name'), add: picked(f), remove: [...f.querySelectorAll('input[name=rm]:checked')].map(i => i.value) }, 'PATCH');
      toast('Grupa zaktualizowana.'); rerender();
    } } : { submit: 'Zamknij', onSubmit: async () => {} });
    bindPick(box);
    const leave = box.querySelector('#g-leave');
    if (leave) leave.addEventListener('click', () => modal('Opuść grupę', `<p>Opuścić grupę <b>${esc(t.room.name)}</b>? Nie zobaczysz już jej wiadomości.${owner ? ' Właścicielem zostanie inna osoba z grupy.' : ''}</p>`,
      { submit: 'Opuść', danger: true, onSubmit: async () => { await api('czat/grupy/' + t.room.id + '/opusc', {}); sel = null; toast('Opuszczono grupę.'); rerender(); } }));
    const del = box.querySelector('#g-del');
    if (del) del.addEventListener('click', () => modal('Usuń grupę', `<p>Usunąć grupę <b>${esc(t.room.name)}</b> razem ze wszystkimi wiadomościami? Tej operacji nie można cofnąć.</p>`,
      { submit: 'Usuń grupę', danger: true, onSubmit: async () => { await api('czat/grupy/' + t.room.id, null, 'DELETE'); sel = null; toast('Grupa usunięta.'); rerender(); } }));
  }

  const drafts = {};   // niewysłana treść każdej rozmowy (do odświeżenia strony)
  async function messenger(body, alive, rerender, mail) {
    let t = await loadThread(sel).catch(e => { sel = null; toast(e.message); return null; });   // najpierw rozmowa (oznacza przeczytane), potem lista
    const d = await api('czat');
    if (!alive()) return;
    window.MXT.chatCount();
    body.innerHTML = `<div class="cz${sel ? ' cz-open' : ''}"><aside class="cz-left"><div class="cz-top"><h2>Czaty</h2>${mail ? '<button type="button" class="btn btn-ghost btn-sm" data-cht="poczta">Poczta od klientów</button>' : ''}
        <button type="button" class="cz-ib" id="cz-new-group" aria-label="Nowa grupa" title="Nowa grupa">${U().icon('plus', 'ic')}</button></div>
        <div class="cz-search">${U().icon('search', 'ic ic-sm')}<label class="visually-hidden" for="cz-q">Szukaj</label><input id="cz-q" type="search" placeholder="Szukaj osoby lub grupy" value="${esc(q)}" autocomplete="off"></div>
        <ul class="cz-list" id="cz-list">${listHtml(d)}</ul></aside><section class="cz-thread" id="cz-thread">${threadHtml(t, d)}</section></div>`;
    const box = body.querySelector('.cz'), list = body.querySelector('#cz-list'), pane = body.querySelector('#cz-thread');
    const msgsBox = () => pane.querySelector('#cz-msgs'), scrollEnd = () => { const m = msgsBox(); if (m) m.scrollTop = m.scrollHeight; };
    const live = () => alive() && document.body.contains(box);
    const drawList = () => { const y = list.scrollTop; list.innerHTML = listHtml(d); list.scrollTop = y; };
    const drawMsgs = force => {
      const m = msgsBox(); if (!m || !t) return;
      const atEnd = m.scrollHeight - m.scrollTop - m.clientHeight < 60, html = msgsHtml(t, d);
      if (m.dataset.h === html) return;
      m.innerHTML = html; m.dataset.h = html; if (atEnd || force) scrollEnd();
    };
    function drawThread() { pane.innerHTML = threadHtml(t, d); box.classList.toggle('cz-open', !!t); bindThread(); scrollEnd(); }

    async function open(key) {
      if (key === sel && t) return;
      sel = key; drawList();
      if (narrow() && !pushed) { history.pushState(history.state, '', PATH); pushed = true; }   // „Wstecz” w telefonie wraca do listy
      try {
        const n = await loadThread(key);
        if (!live() || sel !== key) return;
        t = n; drawThread();
        Object.assign(d, await api('czat')); if (live()) { drawList(); window.MXT.chatCount(); }
      } catch (e) { sel = t ? t.key : null; toast(e.message); drawList(); }
    }
    function close() { if (pushed) return history.back(); sel = null; t = null; drawThread(); drawList(); }

    async function send(text) {
      const cur = t, m = { id: 'w' + Date.now(), sender_id: d.me.id, body: text, created_at: new Date().toISOString(), wait: true };
      cur.items.push(m); drawMsgs(true);
      try {
        const r = await api(cur.kind === 'r' ? 'czat/pokoje/' + cur.room.id : 'czat/z/' + cur.peer.id, { body: text });
        Object.assign(m, r, { body: text, wait: false });
        if (live() && t === cur) drawMsgs(true);
        refresh();
      } catch (e) {
        cur.items.splice(cur.items.indexOf(m), 1); toast(e.message);
        if (live() && t === cur) { drawMsgs(true); const ta = pane.querySelector('#cz-text'); if (ta && !ta.value) { ta.value = text; ta.dispatchEvent(new Event('input')); } } else drafts[cur.key] = text;
      }
    }
    function bindThread() {
      const back = pane.querySelector('#cz-back'); if (back) back.addEventListener('click', close);
      const mg = pane.querySelector('#cz-manage'); if (mg) mg.addEventListener('click', () => manageGroup(t, d, rerender));
      const form = pane.querySelector('#cz-form'); if (!form) return;
      const ta = form.querySelector('textarea'), btn = form.querySelector('.cz-send'), emo = form.querySelector('#cz-emo'), eb = form.querySelector('#cz-emo-b'), key = t.key;
      const sync = () => { btn.disabled = !ta.value.trim(); drafts[key] = ta.value; grow(ta); };
      ta.value = drafts[key] || ''; sync();
      if (fine()) ta.focus();
      ta.addEventListener('input', sync);
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine()) { e.preventDefault(); form.requestSubmit(); } });
      eb.addEventListener('click', () => { emo.hidden = !emo.hidden; eb.setAttribute('aria-expanded', String(!emo.hidden)); });
      emo.addEventListener('click', e => { const b = e.target.closest('[data-emo]'); if (!b) return; ta.setRangeText(b.dataset.emo, ta.selectionStart, ta.selectionEnd, 'end'); sync(); if (fine()) ta.focus(); });
      form.addEventListener('submit', e => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        const clear = () => { ta.value = ''; sync(); emo.hidden = true; if (fine()) ta.focus(); };
        if (t.kind === 'k') return modal('Komunikat do wszystkich', `<p>Wysłać ten komunikat do wszystkich pracowników? Każdy dostanie powiadomienie.</p><div class="cz-preview">${esc(text)}</div>`,
          { submit: 'Wyślij do wszystkich', onSubmit: async () => { const r = await api('czat/komunikaty', { body: text }); toast(`Komunikat wysłany do ${r.recipients} osób.`); clear(); refresh(true); } });
        clear(); send(text);
      });
    }
    // Usuwanie: na komputerze ikona przy wiadomości, na telefonie pokazuje się po jej dotknięciu.
    pane.addEventListener('click', e => {
      const b = e.target.closest('[data-del]');
      if (!b) { const m = e.target.closest('.cz-m'), was = m && m.classList.contains('cz-sel'); pane.querySelectorAll('.cz-sel').forEach(x => x.classList.remove('cz-sel')); if (m && !was && !e.target.closest('a')) m.classList.add('cz-sel'); return; }
      const k = t.kind === 'k';
      modal(k ? 'Usuń komunikat' : 'Usuń wiadomość', `<p>${k ? 'Usunąć ten komunikat? Zniknie u wszystkich pracowników.' : 'Usunąć tę wiadomość? Zniknie u wszystkich uczestników rozmowy.'}</p>`,
        { submit: 'Usuń', danger: true, onSubmit: async () => { await api((k ? 'czat/komunikaty/' : 'czat/wiadomosci/') + b.dataset.del, null, 'DELETE'); toast(k ? 'Komunikat usunięty.' : 'Wiadomość usunięta.'); refresh(); } });
    });
    list.addEventListener('click', e => { const b = e.target.closest('[data-sel]'); if (b) return open(b.dataset.sel); if (e.target.closest('#cz-ai')) U().go('/pomocnik'); });
    body.querySelector('#cz-new-group').addEventListener('click', () => newGroup(d, rerender));
    const qi = body.querySelector('#cz-q'); qi.addEventListener('input', () => { q = qi.value; drawList(); });
    bindThread(); scrollEnd();

    // Odświeżanie co 5 s (nowe wiadomości, przeczytane, kto jest online), tylko gdy strona jest widoczna.
    let at = false;
    async function refresh(force) {
      if (at && !force) return; at = true;
      try {
        const key = sel, n = await loadThread(key), d2 = await api('czat');
        if (!live()) return;
        Object.assign(d, d2); window.MXT.chatCount(); drawList();
        if (n && t && sel === key && t.key === key) {
          const wait = t.items.filter(m => m.wait);
          Object.assign(t, n); t.items = [...n.items, ...wait]; drawMsgs(force);
          pane.querySelector('#cz-h-sub').innerHTML = headSub(t); pane.querySelector('#cz-h-av').innerHTML = headAv(t);
        }
      } catch (_) { /* brak sieci albo rozmowa usunięta – spróbuje za chwilę */ } finally { at = false; }
    }
    const timer = setInterval(() => { if (!live()) return clearInterval(timer); if (!document.hidden) refresh(); }, 5000);
  }

  async function hubPage(root, path, alive) {
    const sp = U().urlParams(), want = sp.get('z') ? 'z:' + sp.get('z') : sp.get('r') ? 'r:' + sp.get('r') : sp.get('k') ? 'k' : null;
    if (want) { sel = want; tab = 'wiadomosci'; pushed = false; }
    else if (narrow() && !keep) { sel = null; pushed = false; }   // telefon: wejście i „Wstecz” pokazują listę
    keep = false;
    if (location.search) history.replaceState({}, '', PATH);
    const mail = has('tasks.use') && window.MXT_ETAP4;
    if (!mail) tab = 'wiadomosci';
    const body = U().frame(root, path, 'Komunikator', tab === 'poczta' ? 'Poczta od klientów' : '', tab === 'poczta' ? '<button type="button" class="btn btn-secondary" id="cz-wroc">Wróć do czatów</button>' : '');
    const rerender = () => { keep = true; U().render(PATH, root); };
    const to = root.querySelector('#cz-wroc'); if (to) to.addEventListener('click', () => { tab = 'wiadomosci'; rerender(); });
    if (tab === 'poczta') return window.MXT_ETAP4.customerMail(body, rerender, alive);
    await messenger(body, alive, rerender, mail);
    const pm = body.querySelector('[data-cht="poczta"]'); if (pm) pm.addEventListener('click', () => { tab = 'poczta'; rerender(); });
  }

  window.MXT_MODULES.register(PATH, { title: 'Komunikator', perm: 'chat.use', render: hubPage });   // otwierany z górnego paska (public/app.js), bez pozycji w menu
})();
