'use strict';
// Komunikator pracowników: kanał publiczny „Ogólny”, czaty grupowe, wiadomości prywatne 1:1
// i komunikaty administratora do wszystkich. Dla biura dodatkowo zakładka „Poczta od klientów”.
// Treść wiadomości jest w bazie zaszyfrowana (serwer – lib/czat-szyfr.js); powiadomienia nie zawierają treści.
(() => {
  const U = () => window.MXT_UI;
  const esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m), has = p => U().has(p), modal = (...a) => U().modal(...a);
  const PATH = '/komunikacja';
  let tab = 'wiadomosci', sel = null, q = '';

  const initials = n => String(n || '?').split(/[\s.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('') || '?';
  const tm = v => {
    const d = new Date(v), now = new Date();
    const same = d.toDateString() === now.toDateString();
    const y = new Date(now); y.setDate(now.getDate() - 1);
    const hm = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
    return same ? hm : d.toDateString() === y.toDateString() ? 'wczoraj ' + hm : d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }) + ' ' + hm;
  };
  const short = v => { const d = new Date(v), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }); };
  const avRoom = x => x.kind === 'publiczny' ? `<span class="cz-av cz-av-pub" aria-hidden="true">#</span>` : `<span class="cz-av cz-av-grp" aria-hidden="true">${U().icon('ekipy', 'ic ic-sm')}</span>`;

  function listHtml(d) {
    const f = q.toLowerCase(), match = s => !f || String(s).toLowerCase().includes(f);
    const people = d.people.filter(p => match(p.name + ' ' + p.login)), rooms = d.rooms.filter(x => match(x.name));
    const pub = rooms.filter(x => x.kind === 'publiczny'), groups = rooms.filter(x => x.kind === 'grupa');
    const b = d.broadcasts;
    const item = (key, av, name, sub, at, unread) => `<li><button type="button" class="cz-item${sel && sel.key === key ? ' cz-on' : ''}${unread ? ' cz-unread' : ''}" data-sel="${esc(key)}">
      ${av}<span class="cz-i-main"><span class="cz-i-top"><b>${esc(name)}</b>${at ? `<span class="cz-i-at">${esc(short(at))}</span>` : ''}</span>
      <span class="cz-i-sub">${sub}</span></span>${unread ? `<span class="cz-badge" aria-label="${unread} nieprzeczytanych">${unread}</span>` : ''}</button></li>`;
    const roomSub = x => x.last_body ? `<span class="muted">${x.last_mine ? 'Ty' : esc(String(x.last_sender || '').split(' ')[0])}: </span>${esc(x.last_body)}`
      : `<span class="muted">${x.kind === 'publiczny' ? 'Kanał dla wszystkich pracowników' : `${x.members_n} ${x.members_n < 5 ? 'osoby' : 'osób'}`}</span>`;
    return `<li class="cz-search"><label class="visually-hidden" for="cz-q">Szukaj</label><input id="cz-q" type="search" placeholder="Szukaj osoby lub grupy" value="${esc(q)}" autocomplete="off"></li>
      <li class="cz-sep">Kanały</li>
      ${pub.map(x => item('r:' + x.id, avRoom(x), x.name, roomSub(x), x.last_at, x.unread)).join('')}
      ${!f || match('Komunikaty do wszystkich') ? item('k', `<span class="cz-av cz-av-all" aria-hidden="true">${U().icon('megafon', 'ic ic-sm')}</span>`, 'Komunikaty do wszystkich',
        b.last_body ? esc(b.last_body) : '<span class="muted">Brak komunikatów</span>', b.last_at, b.unread) : ''}
      <li class="cz-sep cz-sep-act"><span>Grupy</span><button type="button" class="linkish cz-new" id="cz-new-group">+ Nowa grupa</button></li>
      ${groups.map(x => item('r:' + x.id, avRoom(x), x.name, roomSub(x), x.last_at, x.unread)).join('') || `<li class="cz-hint muted small">${f ? 'Brak grup.' : 'Utwórz czat dla kilku osób, np. ekipy albo projektu.'}</li>`}
      <li class="cz-sep">Pracownicy</li>
      ${people.map(p => item('z:' + p.id, `<span class="cz-av" aria-hidden="true">${esc(initials(p.name))}</span>`, p.name,
        p.last_body ? (p.last_mine ? '<span class="muted">Ty: </span>' : '') + esc(p.last_body) : `<span class="muted">${esc(p.role_label)}</span>`, p.last_at, p.unread)).join('')
        || '<li class="empty-inline">Brak osób.</li>'}`;
  }

  function msgsHtml(t, d) {
    if (!t.items.length) return `<p class="cz-empty">${t.kind === 'k' ? 'Brak komunikatów.' : t.kind === 'r' ? 'Napisz pierwszą wiadomość w tej rozmowie.' : 'Napisz pierwszą wiadomość.'}</p>`;
    let day = '', prev = null;
    return t.items.map(m => {
      const ds = new Date(m.created_at).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
      const sep = ds !== day ? `<div class="cz-day"><span>${esc(ds)}</span></div>` : '';
      if (sep) prev = null; day = ds;
      const mine = String(m.sender_id) === String(d.me.id);
      // W grupie i kanale: nazwa nadawcy nad pierwszą z kolejnych wiadomości tej samej osoby.
      const name = t.kind === 'r' && !mine && prev !== String(m.sender_id) ? `<div class="cz-from">${esc(m.sender_name)}</div>` : '';
      prev = String(m.sender_id);
      const meta = t.kind === 'k'
        ? `${esc(m.sender_name)} · ${esc(tm(m.created_at))}${m.read_count != null ? ` · odczytało ${esc(m.read_count)} z ${esc(m.recipients)}` : ''}`
        : `${esc(tm(m.created_at))}${mine && m.read_at ? ' · przeczytana' : ''}`;
      const canDel = t.kind === 'k' ? d.can_broadcast : t.kind === 'r' ? (mine || t.can_moderate) : mine;
      const del = canDel ? `<button type="button" class="linkish cz-del" data-del="${esc(m.id)}">Usuń</button>` : '';
      return `${sep}<div class="cz-m ${t.kind === 'k' ? 'cz-bc' : mine ? 'cz-mine' : 'cz-their'}">${name}<div class="cz-bubble">${esc(m.body)}</div><div class="cz-meta">${meta}${del}</div></div>`;
    }).join('');
  }

  async function loadThread() {
    if (!sel) return null;
    if (sel.key === 'k') return { kind: 'k', title: 'Komunikaty do wszystkich', sub: 'Ogłoszenia administratora dla całego zespołu', items: await api('czat/komunikaty') };
    if (sel.key.startsWith('r:')) {
      const x = await api('czat/pokoje/' + sel.key.slice(2));
      return { kind: 'r', room: x.room, members: x.members, can_moderate: x.can_moderate, title: x.room.name,
        sub: x.room.kind === 'publiczny' ? 'Kanał publiczny – widzą go wszyscy pracownicy' : x.members.map(m => m.name.split(' ')[0]).join(', '), items: x.messages };
    }
    const r = await api('czat/z/' + sel.key.slice(2));
    return { kind: 'z', title: r.peer.name, sub: r.peer.role_label + (r.peer.is_active ? '' : ' · konto wyłączone'), items: r.messages, peer: r.peer };
  }

  function threadHtml(t, d) {
    if (!t) return `<div class="cz-none"><span class="cz-none-ic">${U().icon('czat', 'ic')}</span><p><b>Wybierz rozmowę z listy</b></p><p class="muted">Kanał „Ogólny” widzą wszyscy, grupy – tylko ich członkowie, a wiadomości prywatne – tylko nadawca i odbiorca.</p></div>`;
    const canWrite = t.kind === 'z' ? t.peer.is_active : t.kind === 'r' ? true : d.can_broadcast;
    const av = t.kind === 'k' ? `<span class="cz-av cz-av-all" aria-hidden="true">${U().icon('megafon', 'ic ic-sm')}</span>` : t.kind === 'r' ? avRoom(t.room) : `<span class="cz-av" aria-hidden="true">${esc(initials(t.title))}</span>`;
    const acts = t.kind === 'r' && t.room.kind === 'grupa' ? `<button type="button" class="btn btn-ghost btn-sm" id="cz-manage">${t.room.my_role === 'wlasciciel' ? 'Zarządzaj grupą' : 'Członkowie'}</button>` : '';
    return `<header class="cz-head"><button type="button" class="btn btn-ghost btn-sm cz-back" id="cz-back" aria-label="Wróć do listy">←</button>
        ${av}<div class="cz-head-t"><b>${esc(t.title)}</b><div class="muted small">${esc(t.sub)}</div></div>${acts}</header>
      <div class="cz-msgs" id="cz-msgs" aria-live="polite">${msgsHtml(t, d)}</div>
      ${canWrite ? `<form class="cz-form" id="cz-form"><label class="visually-hidden" for="cz-text">${t.kind === 'k' ? 'Treść komunikatu do wszystkich' : 'Treść wiadomości'}</label>
        <textarea id="cz-text" name="body" rows="2" maxlength="4000" required placeholder="${t.kind === 'k' ? 'Komunikat do wszystkich pracowników…' : t.kind === 'r' ? `Napisz do: ${esc(t.title)}…` : 'Napisz wiadomość…'}"></textarea>
        <button type="submit" class="btn btn-primary">${t.kind === 'k' ? 'Wyślij do wszystkich' : 'Wyślij'}</button></form>`
        : `<p class="cz-ro muted small">${t.kind === 'k' ? 'Komunikaty do wszystkich wysyła administrator / właściciel.' : 'Konto tej osoby jest wyłączone.'}</p>`}`;
  }

  // Wybór osób (lista z wyszukiwaniem i polami wyboru) – nowa grupa i dodawanie członków.
  const pickHtml = (people, checked = [], id = 'gp') => `<div class="cz-pick"><label class="visually-hidden" for="${id}-q">Szukaj osoby</label><input id="${id}-q" type="search" class="cz-pick-q" placeholder="Szukaj osoby" autocomplete="off">
    <ul class="cz-pick-l">${people.map(p => `<li><label><input type="checkbox" name="m" value="${esc(p.id)}"${checked.includes(p.id) ? ' checked' : ''}> <span class="cz-av cz-av-sm" aria-hidden="true">${esc(initials(p.name))}</span> <span>${esc(p.name)}<span class="muted small"> · ${esc(p.role_label)}</span></span></label></li>`).join('') || '<li class="muted">Brak osób do dodania.</li>'}</ul></div>`;
  const bindPick = box => { const qi = box.querySelector('.cz-pick-q'); if (qi) qi.addEventListener('input', () => box.querySelectorAll('.cz-pick-l li').forEach(li => { li.hidden = !li.textContent.toLowerCase().includes(qi.value.toLowerCase()); })); };
  const picked = f => [...f.querySelectorAll('input[name=m]:checked')].map(i => i.value);

  function newGroup(d, rerender) {
    const box = modal('Nowa grupa', `${U().field('g-name', 'Nazwa grupy', '<input id="g-name" name="name" maxlength="80" required placeholder="np. Ekipa Solec Kujawski">')}
      <p class="field-label">Członkowie</p>${pickHtml(d.people)}`,
    { submit: 'Utwórz grupę', onSubmit: async f => {
      const members = picked(f);
      if (!members.length) throw new Error('Zaznacz co najmniej jedną osobę.');
      const g = await api('czat/grupy', { name: U().val(f, 'name'), members });
      toast('Grupa utworzona.'); sel = { key: 'r:' + g.id }; rerender();
    } });
    bindPick(box);
  }

  function manageGroup(t, d, rerender) {
    const owner = t.room.my_role === 'wlasciciel', memberIds = t.members.map(m => m.id);
    const others = d.people.filter(p => !memberIds.includes(p.id));
    const list = `<ul class="cz-members">${t.members.map(m => `<li><span class="cz-av cz-av-sm" aria-hidden="true">${esc(initials(m.name))}</span><span class="cz-mn">${esc(m.name)}${m.member_role === 'wlasciciel' ? ' <span class="chip chip-soon">właściciel</span>' : ''}</span>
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

  async function messenger(body, alive, rerender) {
    const t = await loadThread().catch(e => { sel = null; toast(e.message); return null; });   // najpierw rozmowa (oznacza przeczytane), potem lista
    const d = await api('czat');
    if (!alive()) return;
    window.MXT.chatCount();
    body.innerHTML = `<div class="cz${sel ? ' cz-open' : ''}"><ul class="cz-list" id="cz-list">${listHtml(d)}</ul><section class="cz-thread" id="cz-thread">${threadHtml(t, d)}</section></div>`;
    const box = body.querySelector('.cz'), list = body.querySelector('#cz-list');
    const scrollEnd = () => { const m = body.querySelector('#cz-msgs'); if (m) m.scrollTop = m.scrollHeight; };
    scrollEnd();
    const bindList = () => {
      list.querySelectorAll('[data-sel]').forEach(b => b.addEventListener('click', () => { sel = { key: b.dataset.sel }; rerender(); }));
      const ng = list.querySelector('#cz-new-group'); if (ng) ng.addEventListener('click', () => newGroup(d, rerender));
      const qi = list.querySelector('#cz-q');
      qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; list.innerHTML = listHtml(d); bindList(); const n = list.querySelector('#cz-q'); n.focus(); n.setSelectionRange(pos, pos); });
    };
    bindList();
    const back = body.querySelector('#cz-back'); if (back) back.addEventListener('click', () => { sel = null; rerender(); });
    const mg = body.querySelector('#cz-manage'); if (mg) mg.addEventListener('click', () => manageGroup(t, d, rerender));
    const bindDel = () => body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
      const k = t && t.kind === 'k';
      modal(k ? 'Usuń komunikat' : 'Usuń wiadomość', `<p>${k ? 'Usunąć ten komunikat? Zniknie u wszystkich pracowników.' : 'Usunąć tę wiadomość? Zniknie u wszystkich uczestników rozmowy.'}</p>`,
        { submit: 'Usuń', danger: true, onSubmit: async () => { await api(k ? 'czat/komunikaty/' + b.dataset.del : 'czat/wiadomosci/' + b.dataset.del, null, 'DELETE'); toast(k ? 'Komunikat usunięty.' : 'Wiadomość usunięta.'); rerender(); } });
    }));
    bindDel();
    const form = body.querySelector('#cz-form');
    if (form) {
      const ta = form.querySelector('textarea');
      if (window.matchMedia && matchMedia('(pointer: fine)').matches) ta.focus();
      ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia && matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit(); } });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return;
        if (t.kind === 'k') return modal('Komunikat do wszystkich', `<p>Wysłać ten komunikat do wszystkich pracowników? Każdy dostanie powiadomienie.</p><div class="cz-preview">${esc(text)}</div>`,
          { submit: 'Wyślij do wszystkich', onSubmit: async () => { const r = await api('czat/komunikaty', { body: text }); toast(`Komunikat wysłany do ${r.recipients} osób.`); ta.value = ''; rerender(); } });
        const btn = form.querySelector('button'); btn.disabled = true;
        try { await api(t.kind === 'r' ? 'czat/pokoje/' + t.room.id : 'czat/z/' + t.peer.id, { body: text }); ta.value = ''; rerender(); }
        catch (err) { toast(err.message); } finally { btn.disabled = false; }
      });
    }
    // Odświeżanie co 10 s (nowe wiadomości), tylko gdy strona jest widoczna i nic nie jest wpisywane.
    const timer = setInterval(async () => {
      if (!alive() || !document.body.contains(box)) return clearInterval(timer);
      if (document.hidden) return;
      try {
        const t2 = await loadThread(), d2 = await api('czat');
        if (!alive() || !document.body.contains(box)) return;
        Object.assign(d, d2); window.MXT.chatCount();
        if (!list.contains(document.activeElement)) { list.innerHTML = listHtml(d); bindList(); }
        const m = body.querySelector('#cz-msgs');
        if (t2 && m) {
          Object.assign(t, { can_moderate: t2.can_moderate, members: t2.members });
          const atEnd = m.scrollHeight - m.scrollTop - m.clientHeight < 40, html = msgsHtml(t2, d);
          if (m.innerHTML !== html) { m.innerHTML = html; bindDel(); if (atEnd) scrollEnd(); }
        }
      } catch (_) { /* brak sieci albo rozmowa usunięta – spróbuje za chwilę */ }
    }, 10000);
  }

  async function hubPage(root, path, alive) {
    const sp = U().urlParams();
    if (sp.get('z')) { sel = { key: 'z:' + sp.get('z') }; tab = 'wiadomosci'; }
    if (sp.get('r')) { sel = { key: 'r:' + sp.get('r') }; tab = 'wiadomosci'; }
    if (sp.get('k')) { sel = { key: 'k' }; tab = 'wiadomosci'; }
    if (location.search) history.replaceState({}, '', PATH);
    const mail = has('tasks.use') && window.MXT_ETAP4;
    if (!mail) tab = 'wiadomosci';
    const body = U().frame(root, path, 'Komunikator', 'Kanał ogólny, czaty grupowe, wiadomości prywatne i komunikaty do całego zespołu.', '');
    const rerender = () => U().render(PATH, root);
    const head = mail ? `<div class="seg" role="tablist">${[['wiadomosci', 'Wiadomości'], ['poczta', 'Poczta od klientów']].map(([k, v]) => `<button type="button" role="tab" class="seg-b${tab === k ? ' seg-on' : ''}" aria-selected="${tab === k}" data-cht="${k}">${v}</button>`).join('')}</div>` : '';
    body.innerHTML = head;
    const inner = document.createElement('div'); body.appendChild(inner);
    body.querySelectorAll('[data-cht]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.cht; rerender(); }));
    if (tab === 'poczta') await window.MXT_ETAP4.customerMail(inner, rerender, alive);
    else await messenger(inner, alive, rerender);
  }

  window.MXT_MODULES.register(PATH, { title: 'Komunikator', perm: 'chat.use', render: hubPage, topbar: true });   // otwierany z górnego paska (public/app.js), bez pozycji w menu
})();
