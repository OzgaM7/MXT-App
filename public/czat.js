'use strict';
// Communication Hub – komunikator pracowników: wiadomości prywatne 1:1 i komunikaty administratora do wszystkich.
// Dla biura dodatkowo zakładka „Poczta od klientów” (dawna skrzynka korespondencji z klientami).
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

  function listHtml(d) {
    const f = q.toLowerCase(), people = d.people.filter(p => !f || (p.name + ' ' + p.login).toLowerCase().includes(f));
    const b = d.broadcasts;
    const item = (key, av, name, sub, at, unread, extra = '') => `<li><button type="button" class="cz-item${sel && sel.key === key ? ' cz-on' : ''}${unread ? ' cz-unread' : ''}" data-sel="${esc(key)}">
      ${av}<span class="cz-i-main"><span class="cz-i-top"><b>${esc(name)}</b>${at ? `<span class="cz-i-at">${esc(short(at))}</span>` : ''}</span>
      <span class="cz-i-sub">${sub}</span></span>${unread ? `<span class="cz-badge" aria-label="${unread} nieprzeczytanych">${unread}</span>` : ''}${extra}</button></li>`;
    return `<li class="cz-search"><label class="visually-hidden" for="cz-q">Szukaj osoby</label><input id="cz-q" type="search" placeholder="Szukaj osoby" value="${esc(q)}" autocomplete="off"></li>
      ${item('k', `<span class="cz-av cz-av-all" aria-hidden="true">${U().icon('megafon', 'ic ic-sm')}</span>`, 'Komunikaty do wszystkich',
        b.last_body ? esc(b.last_body) : '<span class="muted">Brak komunikatów</span>', b.last_at, b.unread)}
      <li class="cz-sep">Pracownicy</li>
      ${people.map(p => item('z:' + p.id, `<span class="cz-av" aria-hidden="true">${esc(initials(p.name))}</span>`, p.name,
        p.last_body ? (p.last_mine ? '<span class="muted">Ty: </span>' : '') + esc(p.last_body) : `<span class="muted">${esc(p.role_label)}</span>`, p.last_at, p.unread)).join('')
        || '<li class="empty-inline">Brak osób.</li>'}`;
  }

  function msgsHtml(t, d) {
    if (!t.items.length) return `<p class="cz-empty">${t.kind === 'k' ? 'Brak komunikatów.' : 'Napisz pierwszą wiadomość.'}</p>`;
    let day = '';
    return t.items.map(m => {
      const ds = new Date(m.created_at).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
      const sep = ds !== day ? `<div class="cz-day"><span>${esc(ds)}</span></div>` : ''; day = ds;
      const mine = String(m.sender_id) === String(d.me.id);
      const meta = t.kind === 'k'
        ? `${esc(m.sender_name)} · ${esc(tm(m.created_at))}${m.read_count != null ? ` · odczytało ${esc(m.read_count)} z ${esc(m.recipients)}` : ''}`
        : `${esc(tm(m.created_at))}${mine && m.read_at ? ' · przeczytana' : ''}`;
      const del = t.kind === 'k' && d.can_broadcast ? `<button type="button" class="linkish cz-del" data-del="${esc(m.id)}">Usuń</button>` : '';
      return `${sep}<div class="cz-m ${t.kind === 'k' ? 'cz-bc' : mine ? 'cz-mine' : 'cz-their'}"><div class="cz-bubble">${esc(m.body)}</div><div class="cz-meta">${meta}${del}</div></div>`;
    }).join('');
  }

  async function loadThread() {
    if (!sel) return null;
    if (sel.key === 'k') return { kind: 'k', title: 'Komunikaty do wszystkich', sub: 'Ogłoszenia administratora dla całego zespołu', items: await api('czat/komunikaty') };
    const r = await api('czat/z/' + sel.key.slice(2));
    return { kind: 'z', title: r.peer.name, sub: r.peer.role_label + (r.peer.is_active ? '' : ' · konto wyłączone'), items: r.messages, peer: r.peer };
  }

  function threadHtml(t, d) {
    if (!t) return `<div class="cz-none"><span class="cz-none-ic">${U().icon('czat', 'ic')}</span><p><b>Wybierz osobę z listy</b></p><p class="muted">Wiadomości prywatne widzą tylko nadawca i odbiorca.${d.can_broadcast ? ' Komunikat do całego zespołu wyślesz w „Komunikaty do wszystkich”.' : ''}</p></div>`;
    const canWrite = t.kind === 'z' ? t.peer.is_active : d.can_broadcast;
    return `<header class="cz-head"><button type="button" class="btn btn-ghost btn-sm cz-back" id="cz-back" aria-label="Wróć do listy">←</button>
        ${t.kind === 'k' ? `<span class="cz-av cz-av-all" aria-hidden="true">${U().icon('megafon', 'ic ic-sm')}</span>` : `<span class="cz-av" aria-hidden="true">${esc(initials(t.title))}</span>`}
        <div><b>${esc(t.title)}</b><div class="muted small">${esc(t.sub)}</div></div></header>
      <div class="cz-msgs" id="cz-msgs" aria-live="polite">${msgsHtml(t, d)}</div>
      ${canWrite ? `<form class="cz-form" id="cz-form"><label class="visually-hidden" for="cz-text">${t.kind === 'k' ? 'Treść komunikatu do wszystkich' : 'Treść wiadomości'}</label>
        <textarea id="cz-text" name="body" rows="2" maxlength="4000" required placeholder="${t.kind === 'k' ? 'Komunikat do wszystkich pracowników…' : 'Napisz wiadomość…'}"></textarea>
        <button type="submit" class="btn btn-primary">${t.kind === 'k' ? 'Wyślij do wszystkich' : 'Wyślij'}</button></form>`
        : `<p class="cz-ro muted small">${t.kind === 'k' ? 'Komunikaty do wszystkich wysyła administrator / właściciel.' : 'Konto tej osoby jest wyłączone.'}</p>`}`;
  }

  async function messenger(body, alive, rerender) {
    const t = await loadThread().catch(e => { sel = null; toast(e.message); return null; });   // najpierw rozmowa (oznacza przeczytane), potem lista
    const d = await api('czat');
    if (!alive()) return;
    body.innerHTML = `<div class="cz${sel ? ' cz-open' : ''}"><ul class="cz-list" id="cz-list">${listHtml(d)}</ul><section class="cz-thread" id="cz-thread">${threadHtml(t, d)}</section></div>`;
    const box = body.querySelector('.cz'), list = body.querySelector('#cz-list');
    const scrollEnd = () => { const m = body.querySelector('#cz-msgs'); if (m) m.scrollTop = m.scrollHeight; };
    scrollEnd();
    const bindList = () => {
      list.querySelectorAll('[data-sel]').forEach(b => b.addEventListener('click', () => { sel = { key: b.dataset.sel }; rerender(); }));
      const qi = list.querySelector('#cz-q');
      qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; list.innerHTML = listHtml(d); bindList(); const n = list.querySelector('#cz-q'); n.focus(); n.setSelectionRange(pos, pos); });
    };
    bindList();
    const back = body.querySelector('#cz-back'); if (back) back.addEventListener('click', () => { sel = null; rerender(); });
    const bindDel = () => body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => modal('Usuń komunikat',
      '<p>Usunąć ten komunikat? Zniknie u wszystkich pracowników.</p>', { submit: 'Usuń', danger: true, onSubmit: async () => { await api('czat/komunikaty/' + b.dataset.del, null, 'DELETE'); toast('Komunikat usunięty.'); rerender(); } })));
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
        try { await api('czat/z/' + t.peer.id, { body: text }); ta.value = ''; rerender(); }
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
        Object.assign(d, d2);
        if (!list.contains(document.activeElement)) { list.innerHTML = listHtml(d); bindList(); }
        const m = body.querySelector('#cz-msgs');
        if (t2 && m) {
          const atEnd = m.scrollHeight - m.scrollTop - m.clientHeight < 40, html = msgsHtml(t2, d);
          if (m.innerHTML !== html) { m.innerHTML = html; bindDel(); if (atEnd) scrollEnd(); }
        }
      } catch (_) { /* brak sieci – spróbuje za chwilę */ }
    }, 10000);
  }

  async function hubPage(root, path, alive) {
    const sp = U().urlParams();
    if (sp.get('z')) { sel = { key: 'z:' + sp.get('z') }; tab = 'wiadomosci'; }
    if (sp.get('k')) { sel = { key: 'k' }; tab = 'wiadomosci'; }
    if (location.search) history.replaceState({}, '', PATH);
    const mail = has('tasks.use') && window.MXT_ETAP4;
    if (!mail) tab = 'wiadomosci';
    const body = U().frame(root, path, 'Communication Hub', 'Wiadomości między pracownikami i komunikaty do całego zespołu.', '');
    const rerender = () => U().render(PATH, root);
    const head = mail ? `<div class="seg" role="tablist">${[['wiadomosci', 'Wiadomości'], ['poczta', 'Poczta od klientów']].map(([k, v]) => `<button type="button" role="tab" class="seg-b${tab === k ? ' seg-on' : ''}" aria-selected="${tab === k}" data-cht="${k}">${v}</button>`).join('')}</div>` : '';
    body.innerHTML = head;
    const inner = document.createElement('div'); body.appendChild(inner);
    body.querySelectorAll('[data-cht]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.cht; rerender(); }));
    if (tab === 'poczta') await window.MXT_ETAP4.customerMail(inner, rerender, alive);
    else await messenger(inner, alive, rerender);
  }

  window.MXT_MODULES.register(PATH, { title: 'Communication Hub', perm: 'chat.use', render: hubPage }, { tab: true, after: '/wiedza' });
})();
