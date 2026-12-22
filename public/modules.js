'use strict';
// Moduły MXT – etap 1: Centrum firmy, Zadania, Moje wnioski, Wnioski, Bezpieczeństwo, Ustawienia AI.
// Widoczność w interfejsie wynika z uprawnień z backendu; o dostępie zawsze decyduje serwer (403 + wpis w audycie).
(() => {
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = (...a) => window.MXT.api(...a);
  const go = p => window.MXT.go(p);
  const toast = m => window.MXT.toast(m);
  const me = () => window.MXT.user();
  const has = p => !!me() && (me().permissions || []).includes(p);
  let META = null;
  const meta = async () => META || (META = await api('meta'));

  // ---------- formatowanie ----------
  const dtf = new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const df = new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const fdt = v => v ? dtf.format(new Date(v)) : '–';
  const fd = v => v ? df.format(new Date(String(v).slice(0, 10) + 'T12:00:00')) : '–';
  const money = (a, c) => a == null ? '' : new Intl.NumberFormat('pl-PL', { style: 'currency', currency: c || 'PLN' }).format(Number(a));
  const TASK_ST = { nowe: 'Nowe', w_toku: 'W toku', zakonczone: 'Zakończone', anulowane: 'Anulowane' };
  const PRIO = { pilny: 'Pilny', wysoki: 'Wysoki', normalny: 'Normalny', niski: 'Niski' };
  const AP_ST = { oczekuje: 'Oczekuje', zatwierdzona: 'Zatwierdzona', odrzucona: 'Odrzucona', wykonana: 'Wykonana', wycofana: 'Wycofana' };
  const EV = { utworzenie: 'Zgłoszenie', zmiana: 'Zmiana treści', zatwierdzenie: 'Zatwierdzenie', odrzucenie: 'Odrzucenie', wykonanie: 'Wykonanie', wycofanie: 'Wycofanie' };
  const chip = (cls, txt) => `<span class="chip chip-${esc(cls)}">${esc(txt)}</span>`;
  // Data „dziś” wg czasu polskiego (toISOString() daje datę UTC – po północy jeszcze wczorajszą) i „dziś + n dni”.
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  const dayPlus = n => { const d = new Date(today() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  // ---------- nawigacja modułów ----------
  const ROUTES = {
    '/command-center': { title: 'Centrum firmy', perm: 'command.view', render: commandCenter },
    '/zadania': { title: 'Zadania', perm: 'tasks.use', render: tasksPage },
    '/ai-board': { title: 'Zarząd AI', perm: 'command.view', render: aiBoard },
    '/ai-workforce': { title: 'Agenci AI', perm: 'command.view', render: aiWorkforce },
    '/wnioski': { title: 'Wnioski', perm: 'approvals.request', render: approvalCenter },   // dawny adres „Moje wnioski”
    '/akceptacje': { title: 'Wnioski', perm: 'approvals.request', render: approvalCenter },
    '/bezpieczenstwo': { title: 'Bezpieczeństwo', perm: 'security.audit', render: securityPage, admin: true },
    '/ustawienia-ai': { title: 'Ustawienia AI', perm: 'ai.settings', render: aiSettings, admin: true }
  };
  const TABS = ['/command-center', '/zadania', '/ai-board', '/ai-workforce', '/akceptacje', '/bezpieczenstwo', '/ustawienia-ai'];

  // Trasa bez `perm` jest dostępna dla każdego zalogowanego (np. Powiadomienia); o danych i tak decyduje serwer.
  const allowed = (u, def) => !def.perm || (u.permissions || []).includes(def.perm);
  const MENU_EXTRA = [];
  function menu(u) {
    const items = (u.permissions || []).includes('departments.view') ? [{ label: 'Wybór działu', path: '/dzialy' }] : [];
    const office = (u.permissions || []).includes('departments.view');
    for (const p of TABS) if (allowed(u, ROUTES[p]) && !(office && FIELD.includes(p))) items.push({ label: ROUTES[p].title, path: p, admin: ROUTES[p].admin });
    for (const p of MENU_EXTRA) if (allowed(u, ROUTES[p]) && !TABS.includes(p)) items.push({ label: ROUTES[p].title, path: p, admin: ROUTES[p].admin });
    items.push({ label: 'Zmień hasło', path: '/zmiana-hasla' });
    return items;
  }

  // Grupy modułów MXT w menu bocznym. Odczyty pokazują się tu tylko kontom bez dostępu do działów
  // (biuro ma je w dziale); „Moje montaże” i „Moje serwisy” – każdemu, kto jest pracownikiem z funkcją Monter / Serwisant, także właścicielowi.
  const GROUP = { '/command-center': 'Zarządzanie', '/zadania': 'Zarządzanie', '/wnioski': 'Zarządzanie', '/akceptacje': 'Zarządzanie',
    '/crm': 'Firma', '/finanse': 'Firma', '/wiedza': 'Firma', '/bi': 'Firma',
    '/ai-board': 'Agenci AI', '/ai-workforce': 'Agenci AI', '/karta-wynikow': 'Agenci AI', '/ustawienia-ai': 'Agenci AI', '/automatyzacje': 'Agenci AI',
    '/bezpieczenstwo': 'Administracja', '/konta': 'Administracja' };
  const FIELD = ['/odczyty'];
  // Moduły ERP (własne strony z zakładkami) dostępne z tego samego menu bocznego.
  const ERP_NAV = { '/pulpit-wlasciciela': 'Zarządzanie', '/finanse': 'Firma', '/magazyn': 'Firma', '/pracownicy': 'Firma', '/szkolenia': 'Firma' };
  const NAV_ORDER = ['/pulpit-wlasciciela', '/command-center', '/zadania', '/akceptacje', '/finanse', '/crm', '/magazyn', '/pracownicy', '/wiedza', '/szkolenia', '/bi'];
  function navTabs(u) {
    const office = (u.permissions || []).includes('departments.view');
    const list = [...TABS, ...Object.keys(ERP_NAV)].filter((p, i, a) => a.indexOf(p) === i && ROUTES[p] && allowed(u, ROUTES[p]) && !(office && FIELD.includes(p)));
    const order = ['', 'Zarządzanie', 'Moja praca', 'Firma', 'Agenci AI', 'Administracja'];
    const pos = p => { const i = NAV_ORDER.indexOf(p); return i < 0 ? 999 + TABS.indexOf(p) : i; };
    // Krótkie nazwy do menu dolnego na telefonie (pełne nazwy się tam nie mieszczą, np. „Communication …”).
    const SHORT = { '/akceptacje': 'Wnioski', '/wnioski': 'Wnioski', '/moje-montaze': 'Montaże', '/moje-serwisy': 'Serwisy',
      '/powiadomienia': 'Powiadom.', '/pulpit-wlasciciela': 'Pulpit', '/command-center': 'Start', '/ai-workforce': 'Agenci AI', '/ustawienia-ai': 'AI',
      '/bezpieczenstwo': 'Audyt', '/karta-wynikow': 'Wyniki', '/szkolenia': 'Szkolenia', '/moj-czas': 'Mój czas' };
    return list.map(p => [p, ROUTES[p].title, GROUP[p] || ERP_NAV[p] || (office && p.startsWith('/moje-') ? 'Moja praca' : ''), SHORT[p]])
      .sort((a, b) => order.indexOf(a[2]) - order.indexOf(b[2]) || pos(a[0]) - pos(b[0]));
  }
  // Ramka modułów MXT – ten sam układ co działy i moduły ERP (menu boczne, ścieżka, nagłówek, menu dolne na telefonie).
  function frame(root, path, title, lead, actions) {
    document.body.classList.add('ws-mode');
    const scr = root.closest('.screen'); if (scr) scr.classList.add('screen-ws');
    const tabs = navTabs(me());
    // Moduł z górnego paska (Komunikator) nie ma pozycji w menu bocznym – 5. pole ukrywa ją, a nagłówek i ścieżka działają jak zwykle.
    if (!tabs.some(t => t[0] === path) && ROUTES[path]) ROUTES[path].topbar ? tabs.push([path, ROUTES[path].title, '', '', true]) : tabs.unshift([path, ROUTES[path].title, '']);
    const body = deptFrame(root, 'MXT', tabs, path, p => go(p));
    const h = root.querySelector('.ws-title'); if (h) h.textContent = title;
    const sub = root.querySelector('.ws-sub'); if (sub && lead) { sub.textContent = lead; sub.hidden = false; }
    const act = root.querySelector('.ws-actions'); if (act) act.innerHTML = actions || '';
    return body;
  }

  let renderSeq = 0;
  async function render(path, root) {
    const def = ROUTES[path], seq = ++renderSeq;
    // Strony działów mają własny układ (menu boczne) – klasa na ekranie i na body (pasek użytkownika w górnym pasku).
    const ws = (path.startsWith('/dzial/') || !!def.ws) && allowed(me(), def);
    document.body.classList.toggle('ws-mode', ws);
    const scr = root.closest('.screen'); if (scr) scr.classList.toggle('screen-ws', ws);
    root.classList.remove('mod-in'); void root.offsetWidth; root.classList.add('mod-in');
    if (!allowed(me(), def)) {
      root.innerHTML = `<div class="forbidden"><h1 class="mod-title">Brak dostępu</h1><p>Twoje konto nie ma uprawnień do modułu „${esc(def.title)}”.${def.admin ? ' Moduł jest dostępny tylko dla administratorów.' : ''}</p>
        <button type="button" class="btn btn-secondary" data-go="/">Przejdź do strony startowej</button></div>`;
      root.querySelector('[data-go]').addEventListener('click', () => go('/'));
      return;
    }
    try { await def.render(root, path, () => seq === renderSeq); }
    catch (e) {
      const b = root.querySelector('#mod-body') || root;
      b.innerHTML = `<div class="notice notice-error">${esc(e.status === 403 ? 'Brak uprawnień do tego modułu.' : e.message || 'Nie udało się wczytać danych.')}</div>`;
    }
  }

  // ---------- okno dialogowe ----------
  function modal(title, bodyHtml, { submit = 'Zapisz', danger = false, onSubmit, wide = false, cancel = '' } = {}) {
    const m = document.getElementById('modal'), box = document.getElementById('modal-box');
    const opener = m.hidden ? document.activeElement : modal.opener; modal.opener = opener;
    box.classList.toggle('modal-wide', wide);
    box.innerHTML = `<form class="modal-form" novalidate>
      <h2 class="modal-title" id="modal-title">${esc(title)}</h2>
      <div class="modal-content">${bodyHtml}</div>
      <p class="form-error" hidden></p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" data-close>${esc(cancel || (onSubmit ? 'Anuluj' : 'Zamknij'))}</button>
        ${onSubmit ? `<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(submit)}</button>` : ''}
      </div></form>`;
    const form = box.querySelector('form'), err = box.querySelector('.form-error');
    // Okno mogło zostać w międzyczasie zastąpione kolejnym (np. „Kolizja terminu” po próbie zapisu) – wtedy nie wolno go zamknąć.
    const close = () => {
      document.removeEventListener('keydown', onKey);
      if (!form.isConnected) return;
      m.hidden = true;
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    };
    // Wpisane dane nie znikają od przypadkowego kliknięcia obok okna albo Esc – odrzuca je dopiero przycisk „Anuluj”.
    let dirty = false;
    form.addEventListener('input', () => { dirty = true; }); form.addEventListener('change', () => { dirty = true; });
    const soft = () => {
      if (!onSubmit || !dirty) return close();
      err.textContent = `Masz niezapisane zmiany. Zapisz je albo kliknij „${cancel || 'Anuluj'}”, aby je odrzucić.`; err.hidden = false; err.scrollIntoView({ block: 'nearest' });
    };
    const onKey = e => {
      if (!form.isConnected) return document.removeEventListener('keydown', onKey);
      if (e.key === 'Escape') return soft();
      if (e.key !== 'Tab') return;   // klawisz Tab zostaje w oknie
      const f = [...form.querySelectorAll('a[href], button, input, select, textarea, summary')].filter(x => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || !form.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !form.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    box.querySelector('[data-close]').addEventListener('click', close);
    m.onmousedown = e => { m.dataset.down = e.target === m ? '1' : ''; };
    m.onclick = e => { if (e.target === m && m.dataset.down === '1') soft(); };   // zaznaczanie tekstu zakończone poza oknem go nie zamyka
    form.addEventListener('submit', async e => {
      e.preventDefault(); err.hidden = true;
      if (!onSubmit) return;   // okno tylko do podglądu (Enter w polu nie wywołuje zapisu)
      const btn = form.querySelector('[type=submit]'); if (btn.disabled) return;
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      try { await onSubmit(form); close(); }
      catch (x) { if (x && x.keepOpen) return; err.textContent = x.message || 'Nie udało się zapisać.'; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }
      finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    });
    m.hidden = false; box.scrollTop = 0;
    const f = box.querySelector('input, select, textarea, [type=submit]'); if (f) f.focus();
    return box;
  }
  const field = (id, label, input) => `<div class="field"><label for="${id}">${esc(label)}</label>${input}</div>`;
  const val = (form, n) => form.elements[n] ? form.elements[n].value : undefined;

  // ---------- formularz wniosku (Wnioski) ----------
  // Prosty wniosek: temat, opis, kwota (opcjonalnie), priorytet normalny/pilny. Decyzję podejmuje administrator / właściciel.
  async function requestForm(existing, after) {
    const prio = existing ? ((existing.payload || {}).priorytet || 'normalny') : 'normalny';
    modal(existing ? 'Zmień wniosek' : 'Nowy wniosek', `
      ${field('f-title', 'Temat', `<input id="f-title" name="title" maxlength="200" required placeholder="np. Urlop 10–14.12, zakup wiertarki, zaliczka" value="${esc(existing ? existing.title : '')}">`)}
      ${field('f-desc', 'Opis', `<textarea id="f-desc" name="description" rows="4" placeholder="Czego dotyczy wniosek i dlaczego">${esc(existing ? existing.description : '')}</textarea>`)}
      <div class="field-row">
        ${field('f-amount', 'Kwota w zł (opcjonalnie)', `<input id="f-amount" name="amount" type="number" min="0" step="0.01" inputmode="decimal" value="${existing && existing.amount != null ? esc(existing.amount) : ''}">`)}
        <div class="field"><span class="field-label">Priorytet</span><div class="seg ap-prio" role="radiogroup" aria-label="Priorytet">
          ${[['normalny', 'Normalny'], ['pilny', 'Pilny']].map(([k, v]) => `<label class="seg-b${prio === k ? ' seg-on' : ''}"><input type="radio" name="priority" value="${k}"${prio === k ? ' checked' : ''}> ${v}</label>`).join('')}
        </div></div>
      </div>`,
    { submit: existing ? 'Zapisz zmiany' : 'Wyślij wniosek', onSubmit: async f => {
      const pr = f.querySelector('[name=priority]:checked');
      const body = { title: val(f, 'title'), description: val(f, 'description'), amount: val(f, 'amount'), priority: pr ? pr.value : 'normalny' };
      if (existing) { await api('approvals/' + existing.id, body, 'PATCH'); toast('Wniosek zmieniony.'); }
      else { await api('approvals', { ...body, operation_type: 'wniosek', currency: 'PLN' }); toast('Wniosek wysłany do akceptacji.'); }
      if (after) after();
    } });
    const box = document.querySelector('.ap-prio');
    if (box) box.querySelectorAll('input').forEach(i => i.addEventListener('change', () => box.querySelectorAll('.seg-b').forEach(l => l.classList.toggle('seg-on', l.contains(i) && i.checked))));
  }

  // ---------- karta wniosku ----------
  const WN_ST = { oczekuje: 'Oczekuje', zatwierdzona: 'Zaakceptowany', odrzucona: 'Odrzucony', wykonana: 'Wykonany', wycofana: 'Wycofany' };
  function approvalCard(a, { admin, mine }) {
    const M = META || { operations: {} }, op = M.operations[a.operation_type] || { label: a.operation_type };
    const pilny = (a.payload || {}).priorytet === 'pilny';
    const acts = [];
    if (admin && a.status === 'oczekuje') acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="ok" data-id="${a.id}">Akceptuj</button><button type="button" class="btn btn-secondary btn-sm" data-act="no" data-id="${a.id}">Odrzuć</button>`);
    if ((mine || admin) && a.status === 'zatwierdzona' && a.operation_type !== 'wniosek') acts.push(`<button type="button" class="btn btn-primary btn-sm" data-act="exec" data-id="${a.id}">Wykonaj</button>`);
    if (mine && a.status === 'oczekuje') acts.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="edit" data-id="${a.id}">Zmień</button>`);
    if (mine && !admin && a.status === 'oczekuje') acts.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="withdraw" data-id="${a.id}">Wycofaj</button>`);
    if (admin) acts.push(`<button type="button" class="btn btn-ghost btn-sm ap-del" data-act="del" data-id="${a.id}">Usuń</button>`);
    return `<article class="ap-card ap-${esc(a.status)}${pilny && a.status === 'oczekuje' ? ' ap-pilny' : ''}">
      <div class="ap-top">
        <div class="ap-tags">${pilny ? chip('pilny', 'Pilny') + ' ' : ''}${chip(a.status, WN_ST[a.status] || a.status)}${a.operation_type !== 'wniosek' ? ` <span class="muted">${esc(op.label)}</span>` : ''}</div>
        ${a.amount != null ? `<div class="ap-amount">${esc(money(a.amount, a.currency))}</div>` : ''}
      </div>
      <h3 class="ap-title">${esc(a.title)}</h3>
      ${a.description ? (a.requested_by_type === 'agent' ? `<div class="ap-desc ap-desc-ai">${pre(a.description)}</div>` : `<p class="ap-desc">${esc(a.description)}</p>`) : ''}
      <p class="ap-who muted small">${esc(a.requested_by_label || a.requested_by)}${a.requested_by_type === 'agent' ? ' (agent AI)' : ''} · ${esc(fdt(a.created_at))}${a.decided_at ? ` · decyzja: ${esc(a.decided_by_name || 'automatycznie')}, ${esc(fdt(a.decided_at))}` : ''}</p>
      ${a.decision_note ? `<div class="ap-note"><b>Odpowiedź:</b> ${esc(a.decision_note)}</div>` : ''}
      ${acts.length ? `<div class="ap-actions">${acts.join('')}</div>` : ''}
    </article>`;
  }

  function bindApprovalActions(box, list, reload) {
    box.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = list.find(x => x.id === b.dataset.id); if (!a) return;
      const act = b.dataset.act;
      if (act === 'edit') return requestForm(a, reload);
      if (act === 'ok' || act === 'no') {
        const ok = act === 'ok';
        return modal(ok ? 'Akceptuj wniosek' : 'Odrzuć wniosek', `
          <p><b>${esc(a.title)}</b>${a.amount != null ? ' · ' + esc(money(a.amount, a.currency)) : ''}</p>
          <p class="muted small">Zgłosił(a): ${esc(a.requested_by_label || a.requested_by)}</p>
          ${field('f-note', 'Odpowiedź dla zgłaszającego' + (ok ? ' (opcjonalnie)' : ''), `<textarea id="f-note" name="note" rows="4" maxlength="2000"${ok ? '' : ' required'} placeholder="${ok ? 'np. Zgoda, proszę zamówić do piątku.' : 'Powód odrzucenia'}"></textarea>`)}`,
        { submit: ok ? 'Akceptuję' : 'Odrzucam', danger: !ok, onSubmit: async f => {
          await api('approvals/' + a.id + '/decyzja', { decision: ok ? 'zatwierdz' : 'odrzuc', version: a.version, note: val(f, 'note') });
          toast(ok ? 'Wniosek zaakceptowany – zgłaszający dostał odpowiedź.' : 'Wniosek odrzucony – zgłaszający dostał odpowiedź.'); reload();
        } });
      }
      if (act === 'exec') return modal('Wykonaj operację', `<p>Wykonać zatwierdzoną operację <b>${esc(a.title)}</b>?</p>`,
        { submit: 'Wykonaj', onSubmit: async () => { await api('approvals/' + a.id + '/wykonaj', {}); toast('Operacja wykonana.'); reload(); } });
      if (act === 'withdraw') return modal('Wycofaj wniosek', `<p>Wycofać wniosek <b>${esc(a.title)}</b>?</p>`,
        { submit: 'Wycofaj', danger: true, onSubmit: async () => { await api('approvals/' + a.id + '/wycofaj', {}); toast('Wniosek wycofany.'); reload(); } });
      if (act === 'del') return modal('Usuń wniosek', `<p>Usunąć wniosek <b>${esc(a.title)}</b>? Tej operacji nie można cofnąć.</p>`,
        { submit: 'Usuń', danger: true, onSubmit: async () => { await api('approvals/' + a.id, null, 'DELETE'); toast('Wniosek usunięty.'); reload(); } });
    }));
  }

  // ---------- Centrum firmy ----------
  // Skrót Pulpitu właściciela w Centrum firmy: bieżący miesiąc (bez kwot polis w przychodach) i najpilniejsze alerty.
  function ownerPanel(o) {
    const zl = n => money(n, 'PLN'), f = o.finance.total;
    const t = (l, v, sub, tone) => `<div class="hk${tone ? ' hk-' + tone : ''}"><span class="hk-l">${esc(l)}</span><span class="hk-v">${esc(v)}</span>${sub ? `<span class="hk-f">${esc(sub)}</span>` : ''}</div>`;
    return `<section class="panel cc-owner"><div class="panel-head"><h2 class="panel-title">Pulpit właściciela · ${esc(fd(o.od))} – ${esc(fd(o.do))}</h2>
        <button type="button" class="btn btn-primary btn-sm" data-go="/pulpit-wlasciciela">Otwórz pulpit właściciela</button></div>
      <div class="fin-kpis">${t('Przychody', zl(f.przychod), 'bez kwot polis')}${t('Koszty', zl(f.koszt))}${t('Wynik', zl(f.wynik), '', f.wynik < 0 ? 'danger' : '')}
        ${t('Należności po terminie', zl(o.receivables.po_terminie), '', o.receivables.po_terminie ? 'warn' : '')}${t('Zlecenia po terminie', o.ops.zlecenia_po_terminie, '', o.ops.zlecenia_po_terminie ? 'danger' : '')}</div>
    </section>`;
  }
  async function commandCenter(root, path, alive) {
    const body = frame(root, path, 'Centrum firmy', 'Stan firmy, alerty, zadania i decyzje w jednym miejscu.',
      `<button type="button" class="btn btn-secondary" id="cc-req">Zgłoś do akceptacji</button><button type="button" class="btn btn-primary" id="cc-task">Nowe zadanie</button>`);
    const reload = () => render(path, root);
    root.querySelector('#cc-task').addEventListener('click', () => taskForm(null, reload));
    root.querySelector('#cc-req').addEventListener('click', () => requestForm(null, reload));
    const ownerOn = has('owner.dashboard') && !!ROUTES['/pulpit-wlasciciela'];
    const [d, , own] = await Promise.all([api('command-center'), meta(), ownerOn ? api('wlasciciel').catch(() => null) : null]);
    if (!alive()) return;
    const k = d.kpi;
    const kpi = (label, value, tone, link) => `<button type="button" class="kpi kpi-${tone}"${link ? ` data-go="${link}"` : ' disabled'}><span class="kpi-v">${esc(value)}</span><span class="kpi-l">${esc(label)}</span></button>`;
    const tiles = [
      kpi('Otwarte zadania', k.otwarte, 'blue', '/zadania'),
      kpi('Po terminie', k.po_terminie, k.po_terminie ? 'warn' : 'neutral', '/zadania'),
      kpi('Moje zadania', k.moje, 'teal', '/zadania'),
      kpi(d.admin ? 'Oczekujące decyzje' : 'Moje wnioski w toku', k.oczekujace, k.oczekujace ? 'violet' : 'neutral', '/akceptacje'),
      kpi('Zakończone (7 dni)', k.zakonczone_7d, 'ok', '/zadania'),
      d.admin ? kpi('Odmowy dostępu (24 h)', k.odmowy_24h, k.odmowy_24h ? 'warn' : 'neutral', '/bezpieczenstwo') : kpi('Wyłącznik agentów', k.agenci_zatrzymani ? 'Włączony' : 'Gotowi', k.agenci_zatrzymani ? 'danger' : 'neutral')
    ].join('');
    // Jedna lista spraw: alerty pulpitu właściciela (kwoty, zlecenia) i alerty modułów – bez powtórek tego samego tematu.
    const urgent = own ? own.alerts.filter(a => a.level !== 'info') : [];
    const topics = urgent.map(a => a.text).join(' ').toLowerCase();
    const al = [...urgent, ...d.alerts.filter(a => !(own && ((/^Zadania po terminie/.test(a.text) && /zadania po terminie/.test(topics)) || (/^Montaże po terminie/.test(a.text) && /zlecenia po terminie/.test(topics)) || (/^Faktury po terminie/.test(a.text) && /należności po terminie/.test(topics)))))];
    const alerts = al.length ? al.map(a => `<li class="alert alert-${esc(a.level)}">${a.link ? `<button type="button" class="linkish" data-go="${a.link}">${esc(a.text)}</button>` : esc(a.text)}</li>`).join('')
      : '<li class="alert alert-none">Nic pilnego. Wszystko pod kontrolą.</li>';
    const tasks = d.tasks.length ? d.tasks.map(taskRow).join('') : `<p class="empty-inline">Nie masz otwartych zadań. <button type="button" class="linkish" id="cc-task2">Dodaj zadanie</button></p>`;
    const pend = d.pending.length ? d.pending.map(a => `<li class="pend"><div><b>${esc(a.title)}</b><span class="muted small">${esc((META.operations[a.operation_type] || {}).label || a.operation_type)} · ${esc(fdt(a.created_at))}${d.admin ? ' · ' + esc(a.requested_by_label) : ''}</span></div>
        <div class="pend-r">${a.amount != null ? `<span class="pend-amt">${esc(money(a.amount, a.currency))}</span>` : ''}${chip(a.status, AP_ST[a.status])}</div></li>`).join('')
      : `<p class="empty-inline">${d.admin ? 'Brak decyzji do podjęcia.' : 'Nie masz wniosków w toku.'}</p>`;
    body.innerHTML = `
      <section class="panel"><h2 class="panel-title">Wymaga uwagi</h2><ul class="alerts">${alerts}</ul></section>
      <section class="kpis" aria-label="Wskaźniki">${tiles}</section>
      ${own ? ownerPanel(own) : ''}
      <div class="cols">
        <section class="panel"><div class="panel-head"><h2 class="panel-title">Moje zadania i zlecone przeze mnie</h2><button type="button" class="linkish" data-go="/zadania">Wszystkie zadania →</button></div><div class="task-list">${tasks}</div></section>
        <section class="panel"><div class="panel-head"><h2 class="panel-title">${d.admin ? 'Oczekujące decyzje' : 'Moje wnioski'}</h2><button type="button" class="linkish" data-go="/akceptacje">Wnioski →</button></div><ul class="pend-list">${pend}</ul></section>
      </div>`;
    body.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    const t2 = body.querySelector('#cc-task2'); if (t2) t2.addEventListener('click', () => taskForm(null, reload));
    bindTaskRows(body, d.tasks, reload);
  }

  // ---------- Zadania ----------
  function taskRow(t) {
    return `<div class="task${t.overdue ? ' task-overdue' : ''}" data-task="${t.id}">
      <div class="task-main"><button type="button" class="task-title linkish" data-edit="${t.id}">${esc(t.title)}</button>
        <span class="muted small">${t.department_name ? esc(t.department_name) + ' · ' : ''}${t.assignee_login ? (t.assignee_type === 'agent' ? 'Agent AI: ' : 'Przypisane: ') + esc(t.assignee_login) : 'Nieprzypisane'}${t.due_date ? ' · termin ' + esc(fd(t.due_date)) : ''}${t.overdue ? ' · <b class="txt-warn">po terminie</b>' : ''}</span></div>
      <div class="task-side">${t.assignee_type === 'agent' ? chip('soon', 'Agent AI') : ''}${chip('p-' + t.priority, PRIO[t.priority])}
        <label class="visually-hidden" for="st-${t.id}">Status zadania</label>
        <select class="status-select st-${esc(t.status)}" id="st-${t.id}" data-status="${t.id}">${Object.entries(TASK_ST).map(([k, v]) => `<option value="${k}"${k === t.status ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
    </div>`;
  }
  function bindTaskRows(box, list, reload) {
    box.querySelectorAll('[data-status]').forEach(s => s.addEventListener('change', async () => {
      try { await api('tasks/' + s.dataset.status, { status: s.value }, 'PATCH'); toast('Status zmieniony.'); reload(); }
      catch (e) { toast(e.message); reload(); }
    }));
    box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => taskForm(list.find(t => t.id === b.dataset.edit), reload)));
  }
  // t z id = edycja; obiekt bez id = wartości domyślne nowego zadania (np. dział i agent).
  async function taskForm(t0, after) {
    const t = t0 && t0.id ? t0 : null, d0 = t0 || null;
    const M = await meta();
    const deps = '<option value="">– bez działu –</option>' + M.departments.map(d => `<option value="${d.id}"${d0 && d0.department_id === d.id ? ' selected' : ''}>${esc(d.name)}</option>`).join('');
    const users = '<option value="">– nieprzypisane –</option><optgroup label="Pracownicy">' + M.users.map(u => `<option value="${u.id}"${d0 && d0.assignee_id === u.id ? ' selected' : ''}>${esc(u.login)}</option>`).join('') + '</optgroup>' +
      ((M.agents || []).length ? '<optgroup label="Agenci AI">' + M.agents.map(g => `<option value="${esc(g.id)}"${d0 && d0.assignee_id === g.id ? ' selected' : ''}${g.is_active ? '' : ' disabled'}>${esc(g.display_name)} – ${esc(g.title)}${g.is_active ? '' : ' (wyłączony)'}</option>`).join('') + '</optgroup>' : '');
    const box = modal(t ? 'Edytuj zadanie' : 'Nowe zadanie', `
      ${field('t-title', 'Tytuł', `<input id="t-title" name="title" maxlength="200" required value="${esc(t ? t.title : '')}">`)}
      ${field('t-desc', 'Opis', `<textarea id="t-desc" name="description" rows="3">${esc(t ? t.description : '')}</textarea>`)}
      <div class="field-row">
        ${field('t-dep', 'Dział', `<select id="t-dep" name="department_id">${deps}</select>`)}
        ${field('t-user', 'Osoba odpowiedzialna', `<select id="t-user" name="assignee_id">${users}</select>`)}
      </div>
      <div class="field-row">
        ${field('t-prio', 'Priorytet', `<select id="t-prio" name="priority">${Object.entries(PRIO).map(([k, v]) => `<option value="${k}"${(t ? t.priority : 'normalny') === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)}
        ${field('t-due', 'Termin', `<input id="t-due" name="due_date" type="date" value="${esc(t && t.due_date ? String(t.due_date).slice(0, 10) : '')}">`)}
      </div>
      <p class="muted small">Zadanie możesz przydzielić agentowi AI. Agent analizuje i przygotowuje wynik; operacje wiążące zgłasza do Wniosków.</p>
      ${t ? `<p class="muted small">Utworzone przez ${esc(t.created_by_login || '–')} · ${esc(fdt(t.created_at))}</p><button type="button" class="btn btn-ghost btn-sm txt-danger" id="t-del">Usuń zadanie</button>` : ''}`,
    { submit: t ? 'Zapisz zmiany' : 'Dodaj zadanie', onSubmit: async f => {
      const b = { title: val(f, 'title'), description: val(f, 'description'), department_id: val(f, 'department_id') || null, assignee_id: val(f, 'assignee_id') || null, priority: val(f, 'priority'), due_date: val(f, 'due_date') || null };
      if (t) await api('tasks/' + t.id, { ...b, updated_at: t.updated_at }, 'PATCH'); else await api('tasks', b);
      toast(t ? 'Zadanie zapisane.' : 'Zadanie dodane.'); if (after) after();
    } });
    if (t && t.assignee_type === 'agent') agentTaskPanel(box, t, after);
    const del = box.querySelector('#t-del');
    if (del) del.addEventListener('click', () => modal('Usuń zadanie', `<p>Usunąć zadanie <b>${esc(t.title)}</b>? Tej operacji nie można cofnąć.</p>`,
      { submit: 'Usuń', danger: true, onSubmit: async () => { await api('tasks/' + t.id, null, 'DELETE'); toast('Zadanie usunięte.'); if (after) after(); } }));
  }

  const taskFilter = { scope: 'otwarte', department: '' };
  async function tasksPage(root, path, alive) {
    const body = frame(root, path, 'Zadania', 'Zlecanie i śledzenie pracy w działach.', `<button type="button" class="btn btn-primary" id="tk-new">Nowe zadanie</button>`);
    const reload = () => render(path, root);
    root.querySelector('#tk-new').addEventListener('click', () => taskForm(null, reload));
    const M = await meta();
    const q = new URLSearchParams();
    if (taskFilter.scope === 'moje') { q.set('scope', 'moje'); q.set('status', 'otwarte'); }
    else if (taskFilter.scope === 'otwarte') q.set('status', 'otwarte');
    else if (taskFilter.scope === 'zakonczone') q.set('status', 'zakonczone');
    if (taskFilter.department) q.set('department', taskFilter.department);
    if (taskFilter.limit) q.set('limit', taskFilter.limit);
    const list = await api('tasks?' + q);
    if (!alive()) return;
    const scopes = [['otwarte', 'Otwarte'], ['moje', 'Moje'], ['zakonczone', 'Zakończone'], ['wszystkie', 'Wszystkie']];
    body.innerHTML = `
      <div class="toolbar">
        <div class="seg" role="group" aria-label="Filtr zadań">${scopes.map(([k, v]) => `<button type="button" class="seg-b${taskFilter.scope === k ? ' seg-on' : ''}" data-scope="${k}" aria-pressed="${taskFilter.scope === k}">${v}</button>`).join('')}</div>
        <label class="visually-hidden" for="tk-dep">Dział</label>
        <select id="tk-dep" class="select-sm"><option value="">Wszystkie działy</option>${M.departments.map(d => `<option value="${d.id}"${taskFilter.department === d.id ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
      </div>
      <section class="panel">${list.length ? `<div class="task-list">${list.map(taskRow).join('')}</div>` : '<p class="empty-inline">Brak zadań w tym widoku. Dodaj pierwsze zadanie przyciskiem „Nowe zadanie”.</p>'}</section>`;
    body.querySelectorAll('[data-scope]').forEach(b => b.addEventListener('click', () => { taskFilter.scope = b.dataset.scope; taskFilter.limit = ''; reload(); }));
    body.querySelector('#tk-dep').addEventListener('change', e => { taskFilter.department = e.target.value; taskFilter.limit = ''; reload(); });
    bindTaskRows(body, list, reload);
    moreBar(body, list, n => { taskFilter.limit = n; reload(); });
    // Link z powiadomienia: /zadania?z=<id> otwiera zadanie (w razie potrzeby w widoku „Wszystkie”).
    const z = urlParams().get('z');
    if (z) {
      const t = list.find(x => x.id === z);
      if (t) { history.replaceState({}, '', path); taskForm(t, reload); }
      else if (taskFilter.scope !== 'wszystkie') { taskFilter.scope = 'wszystkie'; taskFilter.limit = ''; reload(); }
      else history.replaceState({}, '', path);
    }
  }

  // ---------- Wnioski ----------
  // Jedna zakładka dla wszystkich: pracownik widzi swoje wnioski, administrator / właściciel – wszystkie
  // (oczekujące, pilne na górze), akceptuje lub odrzuca z odpowiedzią pisemną i może usuwać wnioski.
  let apTab = 'oczekuje';
  async function approvalCenter(root, path, alive) {
    const admin = has('approvals.decide');
    const body = frame(root, path, 'Wnioski', admin ? 'Wnioski pracowników do akceptacji. Pilne są na górze listy.' : 'Twoje wnioski do administratora – urlop, zakup, zaliczka, sprawy organizacyjne.',
      `<button type="button" class="btn btn-primary" id="ac-new">Nowy wniosek</button>`);
    const reload = () => render('/akceptacje', root);
    root.querySelector('#ac-new').addEventListener('click', () => requestForm(null, reload));
    if (path !== '/akceptacje') history.replaceState({}, '', '/akceptacje');
    const tabs = admin ? [['oczekuje', 'Oczekujące'], ['historia', 'Rozpatrzone'], ['moje', 'Moje wnioski']] : [];
    if (admin && !tabs.some(t => t[0] === apTab)) apTab = 'oczekuje';
    const [list] = await Promise.all([api(!admin || apTab === 'moje' ? 'approvals/moje' : 'approvals?status=' + apTab), has('departments.view') ? meta() : null]);   // słownik tylko dla biura (bez odmowy dostępu w dzienniku)
    if (!alive()) return;
    const uid = me().id;
    const head = tabs.length ? `<div class="seg" role="tablist">${tabs.map(([k, v]) => `<button type="button" role="tab" class="seg-b${apTab === k ? ' seg-on' : ''}" aria-selected="${apTab === k}" data-tab="${k}">${v}</button>`).join('')}</div>` : '';
    const empty = !admin ? 'Nie masz jeszcze wniosków. Kliknij „Nowy wniosek”, aby zgłosić sprawę do akceptacji.'
      : apTab === 'oczekuje' ? 'Brak wniosków oczekujących na decyzję.' : apTab === 'historia' ? 'Brak rozpatrzonych wniosków.' : 'Nie masz własnych wniosków.';
    body.innerHTML = head + (list.length ? `<div class="ap-list">${list.map(a => approvalCard(a, { admin, mine: a.requested_by_type === 'user' && a.requested_by === uid })).join('')}</div>`
      : `<section class="panel"><p class="empty-inline">${empty}</p></section>`);
    body.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { apTab = b.dataset.tab; reload(); }));
    bindApprovalActions(body, list, reload);
  }

  // ---------- Bezpieczeństwo ----------
  const auditFilter = { status: '', actor_type: '', q: '' };
  const ACT_LABEL = { logowanie: 'Logowanie', wylogowanie: 'Wylogowanie', odmowa_dostepu: 'Odmowa dostępu' };
  async function securityPage(root, path, alive) {
    const body = frame(root, path, 'Bezpieczeństwo', 'Rejestr operacji użytkowników i agentów AI oraz wyłącznik bezpieczeństwa.');
    const reload = () => render(path, root);
    const q = new URLSearchParams(Object.entries(auditFilter).filter(([, v]) => v));
    const [stop, logs, M] = await Promise.all([api('security/agents-stop'), api('audit?' + q), meta()]);
    if (!alive()) return;
    const roles = M.roleKeys || Object.keys(M.roles);
    body.innerHTML = `
      <section class="panel kill ${stop.stopped ? 'kill-on' : ''}">
        <div class="kill-text"><h2 class="panel-title">Wyłącznik wszystkich agentów AI</h2>
          <p>${stop.stopped ? '<b>Agenci są zatrzymani.</b> Żadna operacja zgłoszona przez agenta nie zostanie przyjęta ani wykonana.' : 'Agenci mogą pracować w granicach swoich uprawnień.'}</p>
          ${stop.updated_by ? `<p class="muted small">Ostatnia zmiana: ${esc(stop.updated_by)} · ${esc(fdt(stop.updated_at))}${stop.reason ? ' · „' + esc(stop.reason) + '”' : ''}</p>` : ''}
</div>
        <button type="button" class="btn ${stop.stopped ? 'btn-primary' : 'btn-danger'} btn-kill" id="kill">${stop.stopped ? 'Wznów pracę agentów' : 'Zatrzymaj wszystkich agentów'}</button>
      </section>
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Rejestr operacji</h2></div>
        <form class="toolbar" id="af">
          <label class="visually-hidden" for="af-q">Szukaj</label><input id="af-q" name="q" class="select-sm" placeholder="Szukaj: akcja, login, zasób" value="${esc(auditFilter.q)}">
          <label class="visually-hidden" for="af-s">Status</label><select id="af-s" name="status" class="select-sm"><option value="">Każdy status</option>${[['ok', 'OK'], ['odmowa', 'Odmowa'], ['blad', 'Błąd']].map(([k, v]) => `<option value="${k}"${auditFilter.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
          <label class="visually-hidden" for="af-a">Kto</label><select id="af-a" name="actor_type" class="select-sm"><option value="">Wszyscy</option>${[['user', 'Użytkownicy'], ['agent', 'Agenci AI'], ['system', 'System'], ['anonim', 'Niezalogowani']].map(([k, v]) => `<option value="${k}"${auditFilter.actor_type === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
          <button type="submit" class="btn btn-secondary btn-sm">Filtruj</button>
        </form>
        <div class="table-wrap"><table class="table table-audit"><thead><tr><th>Czas</th><th>Kto</th><th>Akcja</th><th>Zasób</th><th>Status</th><th>Szczegóły</th></tr></thead><tbody id="audit-rows">${auditRows(logs)}</tbody></table></div>
        ${logs.length === 100 ? '<button type="button" class="btn btn-secondary btn-sm" id="more">Pokaż starsze</button>' : ''}
        ${logs.length ? '' : '<p class="empty-inline">Brak wpisów dla wybranych filtrów.</p>'}
      </section>
      <section class="panel panel-link"><h2 class="panel-title">Konta pracowników</h2>
        <p class="muted">Zakładanie kont, role, powiązanie z instalatorami, wyłączanie kont i reset hasła są w module „Konta i role”.</p>
        <button type="button" class="btn btn-secondary btn-sm" data-go-konta>Przejdź do kont</button></section>
      <section class="panel"><h2 class="panel-title">Role i uprawnienia</h2>
        <div class="table-wrap"><table class="table"><thead><tr><th>Uprawnienie</th>${roles.map(r => `<th class="c">${esc(M.roles[r])}</th>`).join('')}</tr></thead><tbody>
        ${Object.entries(M.permissions).map(([k, p]) => `<tr><td>${esc(p.label)}</td>${roles.map(r => `<td class="c">${p.roles.includes(r) ? '<b class="txt-ok">TAK</b>' : '<span class="muted">NIE</span>'}</td>`).join('')}</tr>`).join('')}
        </tbody></table></div>
        <p class="muted small">Konto ma jedną rolę (konta sprzed uproszczenia ról zachowują dawne uprawnienia do czasu zmiany roli). Aktywne konta: ${M.users.filter(u => u.is_active !== false).map(u => esc(u.login) + ' – ' + [u.role, ...(u.extra_roles || [])].map(r => esc(M.roles[r] || r)).join(' + ')).join(', ')}.</p></section>`;
    body.querySelector('#kill').addEventListener('click', () => {
      const stopping = !stop.stopped;
      modal(stopping ? 'Zatrzymać wszystkich agentów?' : 'Wznowić pracę agentów?', `
        <p>${stopping ? 'Wszystkie operacje zgłaszane i wykonywane przez agentów AI zostaną natychmiast zablokowane przez serwer.' : 'Agenci wrócą do pracy w granicach swoich uprawnień.'}</p>
        ${field('k-reason', 'Powód (zapisany w rejestrze)', `<input id="k-reason" name="reason" maxlength="500" ${stopping ? 'required' : ''}>`)}`,
      { submit: stopping ? 'Zatrzymaj agentów' : 'Wznów agentów', danger: stopping, onSubmit: async f => {
        if (stopping && !val(f, 'reason').trim()) throw new Error('Podaj powód zatrzymania.');
        await api('security/agents-stop', { stopped: stopping, reason: val(f, 'reason') });
        toast(stopping ? 'Agenci zatrzymani.' : 'Agenci wznowieni.'); reload();
      } });
    });
    body.querySelector('[data-go-konta]').addEventListener('click', () => go('/konta'));
    body.querySelector('#af').addEventListener('submit', e => {
      e.preventDefault(); const f = e.target;
      auditFilter.q = val(f, 'q').trim(); auditFilter.status = val(f, 'status'); auditFilter.actor_type = val(f, 'actor_type'); reload();
    });
    const more = body.querySelector('#more');
    if (more) {
      let last = logs[logs.length - 1].id;
      more.addEventListener('click', async () => {
        const q2 = new URLSearchParams(Object.entries(auditFilter).filter(([, v]) => v)); q2.set('przed', last);
        const next = await api('audit?' + q2);
        body.querySelector('#audit-rows').insertAdjacentHTML('beforeend', auditRows(next));
        if (next.length) last = next[next.length - 1].id;
        if (next.length < 100) more.remove();
      });
    }
  }
  function auditRows(rows) {
    const ACT_TYPE = { user: 'użytkownik', agent: 'agent AI', system: 'system', anonim: 'niezalogowany' };
    return rows.map(x => {
      // Puste wartości (null / brak) pomijamy – np. import faktury bez AI nie ma modelu ani kosztu.
      const ent = x.details ? Object.entries(x.details).filter(([, v]) => v != null && v !== '') : [];
      const det = ent.length ? ent.map(([k, v]) => esc(k) + ': ' + esc(typeof v === 'object' ? JSON.stringify(v) : v)).join(', ') : '';
      return `<tr class="${x.status === 'odmowa' ? 'row-deny' : ''}"><td class="nowrap">${esc(fdt(x.ts))}</td><td>${esc(x.actor_label || '–')}<div class="muted small">${esc(ACT_TYPE[x.actor_type] || x.actor_type)}</div></td>
        <td>${esc(ACT_LABEL[x.action] || x.action)}</td><td class="muted">${esc(x.resource || '')}</td>
        <td>${chip(x.status === 'ok' ? 'ok' : x.status === 'odmowa' ? 'deny' : 'warn', x.status === 'ok' ? 'OK' : x.status === 'odmowa' ? 'Odmowa' : 'Błąd')}</td><td class="muted small">${det}</td></tr>`;
    }).join('');
  }

  // =====================================================================
  // Etap 2: Zarząd AI – Zarząd AI, Agenci AI, Ustawienia AI
  // =====================================================================
  const STAGE = { otwarcie: 'Otwarcie posiedzenia', stanowisko: 'Stanowisko', rekomendacja: 'Rekomendacja CEO', pominiete: 'Pominięte' };
  const MEET_ST = { w_toku: 'W toku', oczekuje_decyzji: 'Czeka na decyzję', zakonczone: 'Zakończone', blad: 'Błąd' };
  const AG_ST = { aktywny: 'Aktywny', wylaczony: 'Wyłączony', zatrzymany: 'Zatrzymany' };
  const KIND = { test_promptu: 'Test promptu', zadanie: 'Zadanie', posiedzenie: 'Posiedzenie', raport: 'Raport' };
  const avatar = (a, size) => `<span class="avatar${size ? ' avatar-' + size : ''}" data-bg="${/^#[0-9a-f]{6}$/i.test(a.avatar_color || '') ? a.avatar_color : '#1a1a1a'}" aria-hidden="true">${esc(a.avatar || (a.display_name || '').slice(0, 3))}</span>`;
  const usd = n => new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(n) || 0);
  const modeNote = mode => mode === 'live'
    ? '<div class="notice notice-live">Tryb rzeczywisty: agenci korzystają z modeli Claude. Wywołania są płatne i liczone w limitach kosztów.</div>'
    : '<div class="notice notice-test"><b>Tryb testowy.</b> Agenci odpowiadają treściami symulowanymi z danych systemu, bez wywołań modelu Claude i bez kosztów. Tryb rzeczywisty włącza administrator serwera (AI_MODE=live i klucz ANTHROPIC_API_KEY).</div>';
  // Tekst agenta AI: bezpieczny podzbiór formatowania (najpierw escape, potem nagłówki „Sekcja:”, listy, **pogrubienie**),
  // żeby znaczniki Markdown nie pokazywały się jako gwiazdki. Treść promptów (podgląd wersji) – bez formatowania (plain).
  const plain = t => `<div class="ai-text">${esc(t)}</div>`;
  function pre(t) {
    const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>').replace(/\*\*/g, '')
      .replace(/(^|[\s(])\*([^*\s](?:[^*]*?[^*\s])?)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>');
    let html = '', list = null, m;
    const close = () => { if (list) { html += `</${list}>`; list = null; } };
    for (const raw of esc(String(t == null ? '' : t)).replace(/\r/g, '').split('\n')) {
      const l = raw.trimEnd();
      if ((m = l.match(/^\s*[-*•–]\s+(.*)$/))) { if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
      if ((m = l.match(/^\s*(\d{1,2})[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); html += `<ol start="${Number(m[1])}">`; list = 'ol'; } html += `<li>${inline(m[2])}</li>`; continue; }
      close();
      if (!l.trim() || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) continue;
      if ((m = l.match(/^\s*#{1,6}\s+(.*)$/)) || (m = l.match(/^\s*\*\*([^*]+?)\*\*:?\s*$/)) || (m = l.match(/^\s*([A-ZĄĆĘŁŃÓŚŹŻ][^.!?]{1,70}:)\s*$/))) {
        html += `<p class="ai-h">${inline(m[1].replace(/\*\*/g, ''))}</p>`; continue;
      }
      html += `<p>${inline(l)}</p>`;
    }
    close();
    return `<div class="ai-text ai-md">${html}</div>`;
  }

  function orgChart(agents) {
    const by = id => agents.find(a => a.id === id);
    const node = a => a ? `<div class="org-node org-${esc(a.status)}" title="${esc(a.title)}">${avatar(a)}<div><b>${esc(a.display_name)}</b><span>${esc(a.title)}</span></div></div>` : '';
    const dep = (name, ids) => `<div class="org-dep"><p class="org-dep-name">${esc(name)}</p>${ids.length ? ids.map(id => node(by(id))).join('') : '<p class="org-none">Bez agentów AI – platforma szkoleniowa</p>'}</div>`;
    return `<div class="org" aria-label="Struktura Zarządu AI i agentów">
      <div class="org-row">${node(by('ceo'))}</div>
      <div class="org-row org-board">${['cfo', 'coo', 'cso'].map(id => node(by(id))).join('')}</div>
      <div class="org-deps">${dep('Podzielniki i Montaże', ['handlowiec', 'technik', 'rozliczenia'])}${dep('Sprzedaż części i eksport', ['kierownik_sprzedazy', 'eksport'])}${dep('Ubezpieczenia', [])}</div>
    </div>`;
  }

  // ---------- Zarząd AI ----------
  let boardView = null;
  async function aiBoard(root, path, alive) {
    const admin = has('board.convene');
    const body = frame(root, path, 'Zarząd AI', 'CEO prowadzi posiedzenie, CFO, COO i CSO przedstawiają stanowiska, a administrator podejmuje decyzję.',
      admin ? `<button type="button" class="btn btn-secondary" id="bd-report">Przygotuj raport</button><button type="button" class="btn btn-primary" id="bd-new">Zwołaj posiedzenie</button>` : '');
    const reload = () => render(path, root);
    if (admin) {
      root.querySelector('#bd-new').addEventListener('click', () => modal('Zwołaj posiedzenie Zarządu AI', `
        <p class="muted">CEO otworzy posiedzenie, CFO, COO i CSO przedstawią stanowiska, CEO sformułuje rekomendację. Rekomendacja trafi do Wniosków.</p>
        ${field('b-topic', 'Temat posiedzenia', `<input id="b-topic" name="topic" maxlength="300" required placeholder="np. Czy uruchomić drugą ekipę montażową od stycznia?">`)}
        ${field('b-ctx', 'Kontekst dla zarządu (opcjonalnie)', `<textarea id="b-ctx" name="context" rows="4" maxlength="4000"></textarea>`)}`,
      { submit: 'Zwołaj posiedzenie', onSubmit: async f => { const m = await api('ai/posiedzenia', { topic: val(f, 'topic'), context: val(f, 'context') }); boardView = m.id; toast('Posiedzenie rozpoczęte.'); reload(); } }));
      const rb = root.querySelector('#bd-report');
      rb.addEventListener('click', async () => {
        rb.disabled = true;
        try { await api('ai/raporty', {}); toast('Raport przygotowany.'); reload(); } catch (x) { toast(x.message); rb.disabled = false; }
      });
    }
    if (boardView) return meetingView(body, boardView, alive, reload);
    const [ag, meetings, reports] = await Promise.all([api('ai/agenci'), api('ai/posiedzenia'), api('ai/raporty')]);
    if (!alive()) return;
    body.innerHTML = `${modeNote(ag.mode)}
      <section class="panel panel-dark"><h2 class="panel-title">Struktura organizacji AI</h2>${orgChart(ag.agents)}</section>
      <div class="cols">
        <section class="panel"><h2 class="panel-title">Posiedzenia</h2>${meetings.length ? `<ul class="meet-list">${meetings.map(m => `<li><button type="button" class="meet" data-meet="${m.id}">
          <span class="meet-t"><b>${esc(m.topic)}</b><span class="muted small">${esc(fdt(m.created_at))} · zwołał ${esc(m.convened_by_login)}${m.mode === 'test' ? ' · tryb testowy' : ''}</span></span>
          ${chip(m.decision || m.status, m.decision ? (m.decision === 'zatwierdzona' ? 'Zatwierdzona' : 'Odrzucona') : MEET_ST[m.status])}</button></li>`).join('')}</ul>`
          : `<p class="empty-inline">${admin ? 'Brak posiedzeń. Zwołaj pierwsze posiedzenie przyciskiem „Zwołaj posiedzenie”.' : 'Brak posiedzeń. Posiedzenia zwołują administratorzy.'}</p>`}</section>
        <section class="panel"><h2 class="panel-title">Raporty zarządu</h2>${reports.length ? reports.slice(0, 5).map((x, i) => `<details class="report"${i === 0 ? ' open' : ''}><summary><b>${esc(x.title)}</b> <span class="muted small">${esc(fdt(x.created_at))} · ${esc(x.created_by_login || 'harmonogram')}</span></summary>${pre(x.content)}${x.run_id && window.MXT_ETAP4 ? window.MXT_ETAP4.rateBar(x.run_id, x.my_rating) : ''}</details>`).join('')
          : `<p class="empty-inline">Brak raportów.${admin ? ' Użyj przycisku „Przygotuj raport” albo włącz dzienny raport w module Automatyzacje.' : ''}</p>`}</section>
      </div>`;
    body.querySelectorAll('[data-meet]').forEach(b => b.addEventListener('click', () => { boardView = b.dataset.meet; reload(); }));
    if (window.MXT_ETAP4) window.MXT_ETAP4.bindRate(body);
  }

  async function meetingView(body, id, alive, reload) {
    let m;
    try { m = await api('ai/posiedzenia/' + id); } catch (e) { boardView = null; throw e; }
    if (!alive()) return;
    const ap = m.approval;
    const decision = ap ? (ap.status === 'oczekuje'
      ? (m.canDecide ? `<div class="decide"><p>Rekomendacja czeka na Twoją decyzję (wersja v${esc(ap.version)} · <span class="mono">${esc(ap.payload_hash.slice(0, 12))}</span>).</p>
          <div class="ap-actions"><button type="button" class="btn btn-primary" data-dec="zatwierdz">Zatwierdź rekomendację</button><button type="button" class="btn btn-secondary" data-dec="odrzuc">Odrzuć</button></div></div>`
        : '<div class="decide"><p>Rekomendacja czeka na decyzję administratora.</p></div>')
      : `<div class="decide decide-${esc(ap.status)}"><p><b>${ap.status === 'zatwierdzona' || ap.status === 'wykonana' ? 'Zatwierdzona' : ap.status === 'odrzucona' ? 'Odrzucona' : esc(AP_ST[ap.status])}</b> przez ${esc(ap.decided_by_login || '–')} · ${esc(fdt(ap.decided_at))}</p>${ap.decision_note ? `<p class="muted">„${esc(ap.decision_note)}”</p>` : ''}</div>`) : '';
    body.innerHTML = `<div><button type="button" class="linkish" id="mt-back">← Wszystkie posiedzenia</button></div>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">${esc(m.topic)}</h2><span class="mt-head-r">${chip(m.status, MEET_ST[m.status])}${has('board.convene') ? '<button type="button" class="btn btn-ghost btn-sm mt-del" id="mt-del">Usuń posiedzenie</button>' : ''}</span></div>
        <p class="muted small">Zwołał ${esc(m.convened_by_login)} · ${esc(fdt(m.created_at))}${m.mode === 'test' ? ' · tryb testowy' : ''}</p>
        ${m.context ? `<p class="mt-ctx"><b>Kontekst:</b> ${esc(m.context)}</p>` : ''}
        ${m.status === 'w_toku' ? '<p class="notice">Posiedzenie trwa – protokół uzupełnia się na bieżąco.</p>' : ''}
        ${m.status === 'blad' ? `<p class="notice notice-error">Posiedzenie przerwane: ${esc(m.error)}</p>` : ''}
        <ol class="protocol">${m.contributions.map(c => `<li class="pc pc-${esc(c.stage)}">${avatar(c)}<div class="pc-body"><p class="pc-head"><b>${esc(c.display_name)}</b> <span class="muted small">${esc(c.title)} · ${esc(STAGE[c.stage])}${c.prompt_version ? ' · prompt v' + esc(c.prompt_version) : ''}</span></p>${pre(c.content)}${c.run_id && window.MXT_ETAP4 ? window.MXT_ETAP4.rateBar(c.run_id, c.my_rating) : ''}</div></li>`).join('')}</ol>
        ${decision}</section>`;
    body.querySelector('#mt-back').addEventListener('click', () => { boardView = null; reload(); });
    const del = body.querySelector('#mt-del');
    if (del) del.addEventListener('click', () => modal('Usuń posiedzenie', `<p>Usunąć posiedzenie <b>${esc(m.topic)}</b>?</p>
      <p class="muted">Zniknie protokół${ap ? ', rekomendacja z Wniosków' : ''}${ap && ap.status !== 'oczekuje' ? ', decyzja i jej wpis w pamięci agentów' : ''}. Tej operacji nie można cofnąć.</p>`,
      { submit: 'Usuń', danger: true, onSubmit: async () => { await api('ai/posiedzenia/' + m.id, null, 'DELETE'); boardView = null; toast('Posiedzenie usunięte.'); reload(); } }));
    if (window.MXT_ETAP4) window.MXT_ETAP4.bindRate(body);
    body.querySelectorAll('[data-dec]').forEach(b => b.addEventListener('click', () => {
      const ok = b.dataset.dec === 'zatwierdz';
      modal(ok ? 'Zatwierdź rekomendację zarządu' : 'Odrzuć rekomendację zarządu', `<p><b>${esc(m.topic)}</b></p>
        <p class="muted">Decyzja dotyczy wersji v${esc(ap.version)} rekomendacji i zostanie zapisana w protokole, we Wnioskach i w pamięci korporacyjnej agentów.</p>
        ${field('d-note', ok ? 'Komentarz (opcjonalnie)' : 'Powód odrzucenia', '<textarea id="d-note" name="note" rows="3"></textarea>')}`,
      { submit: ok ? 'Zatwierdzam' : 'Odrzucam', danger: !ok, onSubmit: async f => { await api('approvals/' + ap.id + '/decyzja', { decision: b.dataset.dec, version: ap.version, note: val(f, 'note') }); toast('Decyzja zapisana.'); reload(); } });
    }));
    if (m.status === 'w_toku') setTimeout(() => { if (alive()) reload(); }, 1500);
  }

  // ---------- Agenci AI ----------
  let wfAgent = null;
  async function aiWorkforce(root, path, alive) {
    const body = frame(root, path, 'Agenci AI', 'Profile agentów AI, statusy, historia zadań i wyniki.');
    const reload = () => render(path, root);
    if (wfAgent) return agentProfile(body, wfAgent, alive, reload);
    const d = await api('ai/agenci');
    if (!alive()) return;
    const card = a => {
      const pct = a.cost_limit > 0 ? Math.min(100, Math.round(a.month_cost / a.cost_limit * 100)) : 0;
      return `<button type="button" class="wf-card" data-agent="${esc(a.id)}">
        <div class="wf-top">${avatar(a, 'lg')}<div class="wf-name"><b>${esc(a.display_name)}</b><span class="muted small">${esc(a.title)}</span></div>${chip(a.status, AG_ST[a.status])}</div>
        <dl class="wf-stats"><div><dt>Uruchomienia</dt><dd>${esc(a.runs_total)}</dd></div><div><dt>Udane</dt><dd>${a.runs_total ? Math.round(a.runs_ok / a.runs_total * 100) + '%' : '–'}</dd></div>
          <div><dt>Zadania otwarte</dt><dd>${esc(a.open_tasks)}</dd></div><div><dt>Prompt</dt><dd>v${esc(a.prompt_version)}</dd></div></dl>
        <div class="wf-cost"><span class="small">Koszt w tym miesiącu: <b>${esc(usd(a.month_cost))}</b> z ${esc(usd(a.cost_limit))}</span><div class="bar" aria-hidden="true"><i data-w="${pct}"></i></div></div>
      </button>`;
    };
    const group = (t, list) => `<section class="panel"><h2 class="panel-title">${esc(t)}</h2><div class="wf-grid">${list.map(card).join('')}</div></section>`;
    body.innerHTML = modeNote(d.mode) + (d.stopped ? '<div class="notice notice-error">Wszyscy agenci są zatrzymani wyłącznikiem bezpieczeństwa.</div>' : '') +
      group('Zarząd AI', d.agents.filter(a => a.agent_group === 'zarzad')) +
      group('Podzielniki i Montaże', d.agents.filter(a => a.department_id === 'podzielniki-i-montaze')) +
      group('Sprzedaż części i eksport', d.agents.filter(a => a.department_id === 'sprzedaz-czesci-i-eksport')) +
      '<p class="small"><button type="button" class="linkish" data-go-sc>Karta wyników agentów →</button></p>';
    body.querySelectorAll('[data-agent]').forEach(b => b.addEventListener('click', () => { wfAgent = b.dataset.agent; reload(); }));
    const gsc = body.querySelector('[data-go-sc]'); if (gsc) gsc.addEventListener('click', () => go('/karta-wynikow'));
  }
  async function agentProfile(body, id, alive, reload) {
    const d = await api('ai/agenci/' + id);
    if (!alive()) return;
    const a = d.agent;
    body.innerHTML = `<div><button type="button" class="linkish" id="wf-back">← Wszyscy agenci</button></div>
      <section class="panel"><div class="wf-top">${avatar(a, 'lg')}<div class="wf-name"><h2 class="panel-title">${esc(a.display_name)}</h2><span class="muted">${esc(a.title)}${a.department_name ? ' · ' + esc(a.department_name) : ''}</span></div>${chip(a.status, AG_ST[a.status])}</div>
        <dl class="ap-meta"><div><dt>Model</dt><dd>${esc(a.model)}</dd></div><div><dt>Wysiłek</dt><dd>${esc(a.effort)}</dd></div><div><dt>Prompt</dt><dd>wersja ${esc(a.prompt_version)}</dd></div>
          <div><dt>Koszt (miesiąc)</dt><dd>${esc(usd(a.month_cost))} / ${esc(usd(a.cost_limit))}</dd></div><div><dt>Ostatnie uruchomienie</dt><dd>${esc(fdt(a.last_run))}</dd></div></dl>
        <h3 class="panel-sub">Narzędzia stanowiska</h3><ul class="tool-list">${a.tools.map(t => `<li>${esc(t.label)}</li>`).join('')}</ul>
        <h3 class="panel-sub">Operacje, które może zgłaszać</h3><ul class="tool-list">${a.operations.map(o => `<li>${esc(o.label)}</li>`).join('')}</ul></section>
      <section class="panel"><h2 class="panel-title">Historia uruchomień</h2>${d.runs.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Czas</th><th>Rodzaj</th><th>Temat</th><th>Status</th><th>Tryb</th><th class="num">Tokeny</th><th class="num">Koszt</th><th>Zlecił</th></tr></thead><tbody>
        ${d.runs.map(x => `<tr><td class="nowrap">${esc(fdt(x.created_at))}</td><td>${esc(KIND[x.kind] || x.kind)}</td><td>${esc(x.input_summary)}${x.error ? `<div class="small txt-danger">${esc(x.error)}</div>` : ''}</td>
          <td>${chip(x.status === 'ok' ? 'ok' : x.status === 'blad' ? 'deny' : 'warn', x.status === 'ok' ? 'OK' : x.status === 'blad' ? 'Błąd' : x.status === 'odmowa' ? 'Odmowa' : 'Zablokowane')}</td>
          <td>${x.mode === 'live' ? 'Claude' : 'testowy'}</td><td class="num">${esc(x.input_tokens + x.output_tokens)}</td><td class="num">${esc(usd(x.cost_usd))}</td><td>${esc(x.user_login || '–')}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="empty-inline">Agent nie był jeszcze uruchamiany.</p>'}</section>
      <div class="cols">
        <section class="panel"><h2 class="panel-title">Zadania agenta</h2>${d.tasks.length ? `<ul class="pend-list">${d.tasks.map(t => `<li class="pend"><div><b>${esc(t.title)}</b><span class="muted small">${t.due_date ? 'termin ' + esc(fd(t.due_date)) : 'bez terminu'}</span></div><div class="pend-r">${chip('p-' + t.priority, PRIO[t.priority])}${chip(t.status, TASK_ST[t.status])}</div></li>`).join('')}</ul>` : '<p class="empty-inline">Brak zadań. Zadanie dla agenta dodasz w module Zadania.</p>'}</section>
        <section class="panel"><h2 class="panel-title">Pamięć dostępna dla agenta</h2>${d.memory.length ? `<ul class="mem-list">${d.memory.map(x => `<li>${chip('soon', x.scope)} ${esc(x.content)}<span class="muted small"> · ${esc(fdt(x.created_at))}</span></li>`).join('')}</ul>` : '<p class="empty-inline">Pamięć jest pusta. Wpisy pojawiają się m.in. po decyzjach w sprawie rekomendacji zarządu.</p>'}</section>
      </div>`;
    body.querySelector('#wf-back').addEventListener('click', () => { wfAgent = null; reload(); });
  }

  // ---------- Ustawienia AI ----------
  let aiTab = 'zarzad', aiEdit = null;
  async function aiSettings(root, path, alive) {
    const body = frame(root, path, 'Ustawienia AI', 'Konfiguracja Zarządu AI i agentów działowych. Każda zmiana jest zapisywana w rejestrze operacji.');
    const reload = () => render(path, root);
    const d = await api('ai/ustawienia');
    if (!alive()) return;
    if (aiEdit) { const a = d.agents.find(x => x.id === aiEdit); if (a) return agentEditor(body, a, d, alive, reload); aiEdit = null; }
    const list = d.agents.filter(a => aiTab === 'zarzad' ? a.agent_group === 'zarzad' : a.agent_group === 'dzial');
    const card = a => `<article class="set-card">${avatar(a, 'lg')}<div class="set-main"><b>${esc(a.display_name)}</b><span class="muted small">${esc(a.title)}</span>
        <span class="small">${esc((d.models[a.model] || {}).label || a.model)} · prompt v${esc(a.prompt_version)} · limit ${esc(usd(a.cost_limit))}/mies.</span></div>
        <div class="set-side">${chip(a.status, AG_ST[a.status])}<button type="button" class="btn btn-secondary btn-sm" data-edit-agent="${esc(a.id)}">Edytuj</button></div></article>`;
    const deps = aiTab === 'dzial' ? [['podzielniki-i-montaze', 'Podzielniki i Montaże'], ['sprzedaz-czesci-i-eksport', 'Sprzedaż części i eksport']] : null;
    body.innerHTML = modeNote(d.mode) + `<div class="seg" role="tablist">${[['zarzad', 'Zarząd AI'], ['dzial', 'Agenci działowi']].map(([k, v]) => `<button type="button" role="tab" class="seg-b${aiTab === k ? ' seg-on' : ''}" aria-selected="${aiTab === k}" data-aitab="${k}">${v}</button>`).join('')}</div>` +
      (deps ? deps.map(([id, n]) => `<section class="panel"><h2 class="panel-title">${esc(n)}</h2><div class="set-list">${list.filter(a => a.department_id === id).map(card).join('')}</div></section>`).join('') +
        '<p class="muted small">Dział Ubezpieczenia nie ma agentów AI.</p>'
        : `<section class="panel"><div class="set-list">${list.map(card).join('')}</div></section>`);
    body.querySelectorAll('[data-aitab]').forEach(b => b.addEventListener('click', () => { aiTab = b.dataset.aitab; reload(); }));
    body.querySelectorAll('[data-edit-agent]').forEach(b => b.addEventListener('click', () => { aiEdit = b.dataset.editAgent; reload(); }));
  }

  function lineDiff(a, b) {
    const x = String(a).split('\n'), y = String(b).split('\n'), n = x.length, m = y.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0;
    while (i < n && j < m) { if (x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', x[i++]]); else out.push(['+', y[j++]]); }
    while (i < n) out.push(['-', x[i++]]); while (j < m) out.push(['+', y[j++]]);
    return out;
  }
  const diffHtml = (a, b) => `<pre class="diff">${lineDiff(a, b).map(([t, l]) => `<span class="d${t === '+' ? 'a' : t === '-' ? 'r' : 'n'}">${t} ${esc(l)}</span>`).join('\n')}</pre>`;

  function agentEditor(body, a, d, alive, reload) {
    const COLORS = ['#1a1a1a', '#c8131c', '#8a6d1f', '#0b7f86', '#9a5b00', '#1d7a46', '#4a4a4a'];   // czerń, czerwień i złoto MXT + kolory pomocnicze
    body.innerHTML = `<div><button type="button" class="linkish" id="ae-back">← Lista agentów</button></div>
      <form class="panel ae" id="ae" novalidate>
        <div class="wf-top"><span id="ae-av">${avatar(a, 'lg')}</span><div class="wf-name"><h2 class="panel-title">${esc(a.display_name)}</h2><span class="muted">${esc(a.title)}</span></div>${chip(a.status, AG_ST[a.status])}</div>
        <div class="field-row">
          ${field('ae-name', 'Nazwa wyświetlana', `<input id="ae-name" name="display_name" maxlength="60" value="${esc(a.display_name)}">`)}
          ${field('ae-av-t', 'Awatar (skrót, 1–4 znaki)', `<input id="ae-av-t" name="avatar" maxlength="4" value="${esc(a.avatar)}">`)}
          <div class="field"><span class="flabel">Kolor awatara</span><div class="swatches" role="radiogroup" aria-label="Kolor awatara">${COLORS.map(c => `<label class="sw"><input type="radio" name="avatar_color" value="${c}"${c === a.avatar_color ? ' checked' : ''}><span data-bg="${c}"></span><span class="visually-hidden">${c}</span></label>`).join('')}</div></div>
        </div>
        ${field('ae-prompt', 'Prompt systemowy (wersja ' + a.prompt_version + ')', `<textarea id="ae-prompt" name="prompt_text" rows="16" class="prompt-area" maxlength="20000">${esc(a.prompt_text)}</textarea>`)}
        <p class="muted small">Twarde reguły bezpieczeństwa (brak prawa zatwierdzania, tylko przypisane narzędzia, dane wyłącznie z systemu) dodaje i egzekwuje system – nie da się ich zmienić ani wyłączyć w prompcie.</p>
        <div class="field-row">
          ${field('ae-model', 'Model AI', `<select id="ae-model" name="model">${Object.entries(d.models).map(([k, v]) => `<option value="${k}"${k === a.model ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select>`)}
          ${field('ae-effort', 'Poziom wysiłku (głębia analizy)', `<select id="ae-effort" name="effort">${Object.entries(d.efforts).map(([k, v]) => `<option value="${k}"${k === a.effort ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`)}
          ${field('ae-temp', 'Temperatura (kreatywność): ' + Number(a.temperature).toFixed(2), `<input id="ae-temp" name="temperature" type="range" min="0" max="1" step="0.05" value="${esc(a.temperature)}">`)}
          ${field('ae-limit', 'Miesięczny limit kosztów (USD)', `<input id="ae-limit" name="cost_limit" type="number" min="0" step="1" value="${esc(a.cost_limit)}">`)}
        </div>
        <p class="muted small">Modele Claude 5.5 nie przyjmują parametru temperatury: wartość jest zapisywana w ustawieniach, a styl i głębię odpowiedzi kształtują prompt oraz poziom wysiłku. Koszt w tym miesiącu: ${esc(usd(a.month_cost))}.</p>
        <label class="toggle"><input type="checkbox" name="is_active"${a.is_active ? ' checked' : ''}> <span>Agent aktywny</span></label>
        <div class="cols cols-even">
          <div><h3 class="panel-sub">Przypisane narzędzia (podgląd)</h3><ul class="tool-list">${a.tools.map(t => `<li>${esc(t.label)}</li>`).join('')}</ul></div>
          <div><h3 class="panel-sub">Operacje do zgłaszania (podgląd)</h3><ul class="tool-list">${a.operations.map(o => `<li>${esc(o.label)}</li>`).join('')}</ul></div>
        </div>
        <p class="muted small">Zakres narzędzi wynika ze stanowiska i nie może zostać rozszerzony w ustawieniach.</p>
        <div class="ae-actions">
          <button type="button" class="btn btn-secondary" id="ae-test">Testuj prompt</button>
          <button type="button" class="btn btn-secondary" id="ae-hist">Historia wersji</button>
          <button type="button" class="btn btn-ghost" id="ae-def">Przywróć domyślny</button>
          <span class="ae-spacer"></span>
          <button type="submit" class="btn btn-primary">Zapisz zmiany</button>
        </div>
      </form>
      <section class="panel" id="ae-versions" hidden></section>`;
    const f = body.querySelector('#ae'), reloadEdit = reload;
    body.querySelector('#ae-back').addEventListener('click', () => { aiEdit = null; reload(); });
    const tl = f.querySelector('label[for="ae-temp"]');
    f.elements.temperature.addEventListener('input', e => { tl.textContent = 'Temperatura (kreatywność): ' + Number(e.target.value).toFixed(2); });
    const repaintAv = () => { body.querySelector('#ae-av').innerHTML = avatar({ avatar: f.elements.avatar.value.toUpperCase(), avatar_color: (f.querySelector('[name=avatar_color]:checked') || {}).value }, 'lg'); };
    f.elements.avatar.addEventListener('input', repaintAv); f.querySelectorAll('[name=avatar_color]').forEach(x => x.addEventListener('change', repaintAv));
    const collect = () => ({
      display_name: f.elements.display_name.value, avatar: f.elements.avatar.value, avatar_color: (f.querySelector('[name=avatar_color]:checked') || {}).value || a.avatar_color,
      prompt_text: f.elements.prompt_text.value, model: f.elements.model.value, effort: f.elements.effort.value, temperature: Number(f.elements.temperature.value),
      cost_limit: Number(f.elements.cost_limit.value), is_active: f.elements.is_active.checked
    });
    f.addEventListener('submit', e => {
      e.preventDefault();
      const n = collect(), labels = { display_name: 'Nazwa', avatar: 'Awatar', avatar_color: 'Kolor awatara', model: 'Model', effort: 'Poziom wysiłku', temperature: 'Temperatura', cost_limit: 'Limit kosztów', is_active: 'Status' };
      const ch = Object.keys(labels).filter(k => String(n[k]) !== String(k === 'temperature' || k === 'cost_limit' ? Number(a[k]) : a[k]));
      const promptChanged = n.prompt_text !== a.prompt_text;
      if (!ch.length && !promptChanged) return toast('Brak zmian do zapisania.');
      modal('Zapisać zmiany ustawień agenta?', `<p>Agent: <b>${esc(a.display_name)}</b></p><ul class="tool-list">${ch.map(k => `<li>${esc(labels[k])}: ${esc(k === 'is_active' ? (n[k] ? 'aktywny' : 'wyłączony') : a[k])} → <b>${esc(k === 'is_active' ? (n[k] ? 'aktywny' : 'wyłączony') : n[k])}</b></li>`).join('')}
        ${promptChanged ? `<li>Prompt systemowy: nowa wersja ${esc(a.prompt_version + 1)}</li>` : ''}</ul>${promptChanged ? '<h3 class="panel-sub">Zmiany w prompcie</h3>' + diffHtml(a.prompt_text, n.prompt_text) : ''}
        <p class="muted small">Zmiana zostanie zapisana w rejestrze operacji. Agenci użyją nowego promptu od następnego uruchomienia.</p>`,
      { submit: 'Zapisz', wide: true, onSubmit: async () => { const r = await api('ai/ustawienia/' + a.id, n, 'PUT'); toast(r.prompt_version ? 'Zapisano. Nowa wersja promptu: ' + r.prompt_version + '.' : 'Ustawienia zapisane.'); reloadEdit(); } });
    });
    body.querySelector('#ae-test').addEventListener('click', () => {
      const box = modal('Test promptu – ' + a.display_name, `<p class="muted">Wiadomość trafi do agenta z promptem z edytora (także niezapisanym). Test nie wykonuje żadnych operacji w systemie i nie używa narzędzi.</p>
        ${field('tp-msg', 'Wiadomość testowa', '<textarea id="tp-msg" name="message" rows="3" required>Przedstaw się i opisz krótko, za co odpowiadasz.</textarea>')}<div id="tp-out"></div>`,
      { submit: 'Wyślij do agenta', wide: true, onSubmit: async form => {
        const out = box.querySelector('#tp-out'); out.innerHTML = '<p class="muted">Agent przygotowuje odpowiedź…</p>';
        const r = await api('ai/ustawienia/' + a.id + '/test', { prompt_text: f.elements.prompt_text.value, message: val(form, 'message') });
        out.innerHTML = `<h3 class="panel-sub">Odpowiedź ${r.mode === 'live' ? '(Claude)' : '(tryb testowy)'}</h3>${pre(r.text)}<p class="muted small">Tokeny: ${esc(r.tokens.input)} wej. / ${esc(r.tokens.output)} wyj. · koszt ${esc(usd(r.cost_usd))}</p>`;
        throw Object.assign(new Error(''), { keepOpen: true });
      } });
    });
    body.querySelector('#ae-def').addEventListener('click', () => modal('Przywrócić domyślny prompt?', '<p>Domyślny prompt dostarczony z systemem zostanie zapisany jako nowa wersja. Historia zostaje zachowana.</p>',
      { submit: 'Przywróć domyślny', onSubmit: async () => { const r = await api('ai/ustawienia/' + a.id + '/domyslny', {}); toast('Przywrócono prompt domyślny jako wersję ' + r.prompt_version + '.'); reloadEdit(); } }));
    body.querySelector('#ae-hist').addEventListener('click', async () => {
      const sec = body.querySelector('#ae-versions');
      if (!sec.hidden) { sec.hidden = true; return; }
      const vs = await api('ai/ustawienia/' + a.id + '/wersje');
      const cur = vs.find(v => v.is_current) || vs[0];
      sec.innerHTML = `<h2 class="panel-title">Historia wersji promptu</h2><ol class="versions">${vs.map(v => `<li class="ver${v.is_current ? ' ver-cur' : ''}">
        <div class="ver-head"><b>Wersja ${esc(v.version)}</b> <span class="muted small">${esc(v.author)} · ${esc(fdt(v.created_at))}${v.restored_from ? ' · przywrócona z v' + esc(v.restored_from) : ''}</span>
          ${v.is_current ? chip('ok', 'Aktualna') : ''}${v.is_default ? chip('soon', 'Domyślna') : ''}</div>
        <div class="ver-acts"><button type="button" class="btn btn-ghost btn-sm" data-vdiff="${v.version}">${v.is_current ? 'Pokaż treść' : 'Różnice względem aktualnej'}</button>
          ${v.is_current ? '' : `<button type="button" class="btn btn-secondary btn-sm" data-vrest="${v.version}">Przywróć tę wersję</button>`}</div>
        <div class="ver-diff" id="vd-${v.version}" hidden></div></li>`).join('')}</ol>`;
      sec.hidden = false;
      sec.querySelectorAll('[data-vdiff]').forEach(b => b.addEventListener('click', () => {
        const v = vs.find(x => String(x.version) === b.dataset.vdiff), box = sec.querySelector('#vd-' + v.version);
        box.innerHTML = v.is_current ? plain(v.prompt_text) : diffHtml(v.prompt_text, cur.prompt_text) + '<p class="muted small">„−” treść tej wersji usunięta w aktualnej, „+” dodana w aktualnej.</p>';
        box.hidden = !box.hidden;
      }));
      sec.querySelectorAll('[data-vrest]').forEach(b => b.addEventListener('click', () => modal('Przywrócić wersję ' + b.dataset.vrest + '?', '<p>Treść tej wersji zostanie zapisana jako nowa, aktualna wersja promptu.</p>',
        { submit: 'Przywróć tę wersję', onSubmit: async () => { const r = await api('ai/ustawienia/' + a.id + '/przywroc', { version: Number(b.dataset.vrest) }); toast('Przywrócono jako wersję ' + r.prompt_version + '.'); reloadEdit(); } })));
    });
  }

  // ---------- zadania przydzielone agentom ----------
  async function agentTaskPanel(box, t, after) {
    const holder = document.createElement('div'); holder.className = 'agent-task';
    holder.innerHTML = `<h3 class="panel-sub">Agent AI: ${esc(t.assignee_login || t.assignee_id)}</h3>
      <button type="button" class="btn btn-secondary btn-sm" id="at-run">Uruchom agenta</button><div id="at-out"><p class="muted small">Wczytywanie wyników…</p></div>`;
    box.querySelector('.modal-content').append(holder);
    const rate = x => x.status === 'ok' && window.MXT_ETAP4 ? window.MXT_ETAP4.rateBar(x.id, x.my_rating) : '';
    const show = rows => { const o = holder.querySelector('#at-out'); o.innerHTML = rows.length ? rows.map(x => `<details class="report"${x === rows[0] ? ' open' : ''}><summary>${esc(fdt(x.created_at))} · ${x.mode === 'live' ? 'Claude' : 'tryb testowy'} · ${esc(x.user_login || '')}</summary>${x.error ? `<p class="txt-danger small">${esc(x.error)}</p>` : pre(x.output) + rate(x)}</details>`).join('') : '<p class="muted small">Agent nie pracował jeszcze nad tym zadaniem.</p>';
      if (window.MXT_ETAP4) window.MXT_ETAP4.bindRate(o); };
    try { show(await api('ai/zadania/' + t.id + '/wyniki')); } catch (e) { holder.querySelector('#at-out').innerHTML = `<p class="small txt-danger">${esc(e.message)}</p>`; }
    const runBtn = holder.querySelector('#at-run');
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true; holder.querySelector('#at-out').insertAdjacentHTML('afterbegin', '<p class="muted small" id="at-wait">Agent pracuje…</p>');
      try { await api('ai/zadania/' + t.id + '/uruchom', {}); show(await api('ai/zadania/' + t.id + '/wyniki')); toast('Agent zakończył pracę.'); }
      catch (x) { toast(x.message); const w = holder.querySelector('#at-wait'); if (w) w.remove(); }
      runBtn.disabled = false;
    });
  }

  // CSP (style-src 'self') blokuje atrybuty style w HTML – kolory i szerokości ustawiamy przez CSSOM.
  // Tylko wartości liczbowe: data-w bywa też identyfikatorem przycisku (filtry „Serwisy”/„Odczyty”: data-w="aktywne",
  // magazyny: data-w="<uuid>") – takim elementom nie wolno ustawiać szerokości (wcześniej dostawały width: 0%).
  const paint = n => {
    if (n.nodeType !== 1) return;
    const SEL = '[data-bg],[data-w],[data-h],[data-l]';
    const pc = v => { const x = String(v).trim() === '' ? NaN : Number(v); return Number.isFinite(x) ? Math.max(0, Math.min(100, x)) + '%' : null; };
    const set = (e, prop, v) => { const p = v == null ? null : pc(v); if (p) e.style[prop] = p; };
    const all = n.matches && n.matches(SEL) ? [n, ...n.querySelectorAll(SEL)] : n.querySelectorAll(SEL);
    for (const e of all) {
      if (e.dataset.bg) e.style.background = e.dataset.bg;
      set(e, 'width', e.dataset.w); set(e, 'height', e.dataset.h); set(e, 'left', e.dataset.l);
    }
  };
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(paint))).observe(document.documentElement, { childList: true, subtree: true });

  // Rejestracja modułów z innych plików (działy, CRM, finanse, wiedza, szkolenia) i wspólne komponenty UI.
  // tab: zakładka w nawigacji modułów (i pozycja w menu); menu: tylko pozycja w menu (np. Powiadomienia).
  function register(path, def, { tab = false, after = null, menu: inMenu = false } = {}) {
    ROUTES[path] = def;
    if (tab && !TABS.includes(path)) { const i = after ? TABS.indexOf(after) : -1; i >= 0 ? TABS.splice(i + 1, 0, path) : TABS.push(path); }
    if (inMenu && !MENU_EXTRA.includes(path)) MENU_EXTRA.push(path);
  }
  // ---------- ramka strony działu: menu boczne, ścieżka, nagłówek zakładki; na telefonie nagłówek działu i menu dolne ----------
  // Zakładka: [klucz, nazwa, grupa w menu bocznym (opcjonalnie), krótka nazwa do menu dolnego (opcjonalnie)].
  const IC = {
    kosz: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
    harmonogram: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
    serwisy: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    odczyty: '<circle cx="12" cy="13" r="8"/><path d="M12 13l4-4M12 5v1"/>',
    rozliczenia: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    oferty: '<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    rentownosc: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    ekipy: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
    budynki: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-3h4v3"/>',
    urzadzenia: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 7h4M9 12h6v4H9z"/>',
    sprzet: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8M3 13h18M11 13v2h2v-2"/>',
    reklamacje: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    kalkulacje: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
    eksport: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    historia: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    kursy: '<path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2zM8 7h8"/>',
    admin: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    postep: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
    rozmowy: '<path d="M21 16.5v3a2 2 0 0 1-2.2 2 19.5 19.5 0 0 1-8.5-3 19 19 0 0 1-5.8-5.8 19.5 19.5 0 0 1-3-8.6A2 2 0 0 1 3.5 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.7a2 2 0 0 1-.5 2.1L7.5 9.8a15.5 15.5 0 0 0 5.8 5.8l1.3-1.3a2 2 0 0 1 2.1-.4c.8.3 1.8.6 2.7.7a2 2 0 0 1 1.6 1.9z"/>',
    faktura: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    czat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
    megafon: '<path d="M3 10v4a1 1 0 0 0 1 1h3l5 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13"/>',
    zgloszenia: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
    integracja: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    zlecenia: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h4"/>',
    pulpit: '<path d="M3 14a9 9 0 0 1 18 0"/><path d="M12 14l4-4M3 18h18"/>',
    stany: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>', dokumenty: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 13h6M9 17h6"/>',
    dostawcy: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>', magazyny: '<path d="M3 21V9l9-6 9 6v12"/><path d="M8 21v-6h8v6"/>',
    kartoteka: '<rect x="3" y="5" width="18" height="15" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17a3.5 3.5 0 0 1 7 0M14 10h4M14 14h4"/>',
    nieobecnosci: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M9 14l6 4M15 14l-6 4"/>', czas: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    polisy: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>', odnowienia: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    przypomnienia: '<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"/>', klienci: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
    zamowienia: '<path d="M3 4h2l2.4 11h11.2L21 8H6.3"/><circle cx="9" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
    produkty: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    analityka: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', zakupy: '<path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    wyniki: '<path d="M3 20h18M5 16l4-5 4 3 6-8"/>', naleznosci: '<path d="M12 3v14M7 12l5 5 5-5"/><path d="M4 21h16"/>',
    zobowiazania: '<path d="M12 17V3M7 8l5-5 5 5"/><path d="M4 21h16"/>', przeplywy: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
    zatwierdz: '<path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="9"/>', wiedza: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M8 7h7"/>',
    ai: '<rect x="5" y="7" width="14" height="12" rx="3"/><path d="M12 3v4M9 12h.01M15 12h.01M9 16h6"/>',
    wiecej: '<path d="M4 6h16M4 12h16M4 18h16"/>', dot: '<circle cx="12" cy="12" r="3"/>',
    chev: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    up: '<path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>', down: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', ok: '<path d="M5 12l5 5L20 7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', views: '<path d="M4 6h16M4 12h10M4 18h6"/>', all: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'
  };
  const IC_PATH = { rozliczenie: 'wyniki', magazyn: 'stany', faktury: 'faktura', kontrakty: 'rozliczenia', '/command-center': 'pulpit', '/zadania': 'ok', '/wnioski': 'dokumenty', '/akceptacje': 'zatwierdz', '/crm': 'klienci', '/finanse': 'wyniki',
    '/wiedza': 'wiedza', '/komunikacja': 'czat', '/bi': 'analityka', '/ai-board': 'ai', '/ai-workforce': 'ai', '/karta-wynikow': 'rentownosc',
    '/ustawienia-ai': 'admin', '/automatyzacje': 'przeplywy', '/bezpieczenstwo': 'polisy', '/konta': 'kartoteka', '/odczyty': 'odczyty',
    '/moje-serwisy': 'serwisy', '/moje-montaze': 'harmonogram', '/pulpit-wlasciciela': 'wyniki', '/moj-czas': 'czas', '/finanse-firmy': 'naleznosci',
    '/magazyn': 'stany', '/pracownicy': 'nieobecnosci', '/szkolenia': 'postep' };
  const icon = (k, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[k] || IC[IC_PATH[k]] || IC.dot}</svg>`;
  function deptFrame(root, title, tabs, active, onTab) {
    const slug = (location.pathname.match(/^\/dzial\/([a-z-]+)/) || [])[1] || '';
    const deps = window.MXT.departments ? window.MXT.departments() : [];
    const dep = deps.find(d => d.slug === slug) || { slug, name: title }, isDept = deps.some(d => d.slug === slug);
    const cur = tabs.find(t => t[0] === active) || tabs[0] || [active, title];
    const groups = [];
    const shown = tabs.filter(t => !t[4]);
    for (const t of shown) { const g = t[2] || ''; let G = groups.find(x => x.name === g); if (!G) groups.push(G = { name: g, items: [] }); G.items.push(t); }
    const on = t => t[0] === cur[0];
    const item = (t, cls, short) => `<button type="button" class="${cls}${on(t) ? ' on' : ''}" data-dtab="${esc(t[0])}"${on(t) ? ' aria-current="page"' : ''}>${icon(t[0])}<span class="ws-l">${esc(short ? t[3] || t[1] : t[1])}</span><span class="ws-badge" data-badge="${esc(t[0])}" hidden></span></button>`;
    // W każdym dziale: skrót do Pulpitu właściciela (tylko role z dostępem do pulpitu).
    const ownerLink = isDept && has('owner.dashboard') && ROUTES['/pulpit-wlasciciela']
      ? `<div class="ws-group ws-owner"><button type="button" class="ws-i" data-go="/pulpit-wlasciciela">${icon('wyniki')}<span class="ws-l">Pulpit właściciela</span></button></div>` : '';
    const navList = cls => ownerLink + groups.map(g => `<div class="ws-group">${g.name ? `<p class="ws-gname">${esc(g.name)}</p>` : ''}${g.items.map(t => item(t, cls)).join('')}</div>`).join('');
    const logo = dep.logo ? `<img class="ws-logo" src="${esc(dep.logo.src)}" width="${dep.logo.w}" height="${dep.logo.h}" alt="${esc(dep.logo.alt)}">` : '';
    // Przełącznik obszaru: najpierw „Firma” (Pulpit właściciela, moduły firmy), potem działy. Bieżące miejsce jest zaznaczone.
    const onOwner = location.pathname === '/pulpit-wlasciciela', onFirm = !isDept && !onOwner && location.pathname !== '/dzialy';
    const DEP_IC = { 'podzielniki-i-montaze': 'odczyty', 'sprzedaz-czesci-i-eksport': 'produkty', ubezpieczenia: 'polisy', 'asystent-telefoniczny': 'rozmowy' };
    const popI = (go, ic, label, isOn) => `<button type="button" class="pop-i${isOn ? ' on' : ''}" data-go="${esc(go)}"${isOn ? ' aria-current="true"' : ''}>${icon(ic, 'ic ic-sm')}<span>${esc(label)}</span>${isOn ? icon('ok', 'ic ic-sm pop-check') : ''}</button>`;
    const firm = [has('owner.dashboard') && ROUTES['/pulpit-wlasciciela'] ? popI('/pulpit-wlasciciela', 'wyniki', 'Pulpit właściciela', onOwner) : '',
      allowed(me(), ROUTES['/command-center']) ? popI('/command-center', 'pulpit', 'Centrum firmy i moduły', onFirm) : ''].join('');
    const switcher = `<div class="ws-switch"><button type="button" class="ws-switch-b" data-pop aria-haspopup="true" aria-expanded="false">
        <span class="ws-switch-t"><span class="ws-k">${isDept ? 'Dział' : 'Firma'}</span><span class="ws-n">${esc(onOwner ? 'Pulpit właściciela' : dep.name)}</span></span>${icon('chev', 'ic ic-sm')}</button>
      <div class="pop ws-switch-menu" hidden>
        ${firm ? `<p class="pop-h">Firma</p>${firm}` : ''}
        <p class="pop-h">Działy</p>${deps.map(d => popI('/dzial/' + d.slug, DEP_IC[d.slug] || 'all', d.name, d.slug === slug)).join('')}
        ${popI('/dzialy', 'all', 'Wszystkie działy', location.pathname === '/dzialy')}</div></div>`;
    // Menu dolne (telefon): do 5 pozycji; przy większej liczbie 4 pierwsze + „Więcej” z pełną listą.
    const many = shown.length > 5, first = many ? shown.slice(0, 4) : shown, moreOn = many && shown.some(on) && !first.some(on);
    root.innerHTML = `<div class="ws" data-dept="${esc(slug)}">
      <aside class="ws-side" aria-label="Menu działu">${logo}${switcher}<nav class="ws-nav" aria-label="Funkcje działu">${navList('ws-i')}</nav></aside>
      <div class="ws-main">
        <div class="ws-top"><nav class="ws-crumbs" aria-label="Ścieżka">${isDept ? '<button type="button" data-go="/dzialy">Działy</button><span aria-hidden="true">/</span>' : ''}
          ${tabs.length > 1 ? `<button type="button" data-dtab-home>${esc(dep.name)}</button><span aria-hidden="true">/</span><b>${esc(cur[1])}</b>` : `<b>${esc(dep.name)}</b>`}</nav></div>
        <div class="ws-mhead">${logo}${switcher}</div>
        <div class="ws-content">
          <header class="ws-head"><div class="ws-head-t"><h1 class="ws-title">${esc(tabs.length > 1 ? cur[1] : dep.name)}</h1><p class="ws-sub" hidden></p></div><div class="ws-actions"></div></header>
          <div class="mod-body" id="mod-body"><p class="muted loading">Wczytywanie…</p></div>
        </div>
      </div>
      ${shown.length && tabs.length > 1 ? `<nav class="ws-bnav" aria-label="Funkcje działu">${first.map(t => item(t, 'ws-b', true)).join('')}
        ${many ? `<button type="button" class="ws-b${moreOn ? ' on' : ''}" data-pop aria-haspopup="true" aria-expanded="false">${icon('wiecej')}<span class="ws-l">Więcej</span><span class="ws-badge" data-badge="__more" hidden></span></button>
        <div class="pop ws-more" role="dialog" aria-label="Wszystkie funkcje działu" hidden><nav class="ws-nav">${navList('ws-i')}</nav></div>` : ''}</nav>` : ''}
    </div>`;
    root.querySelectorAll('[data-dtab]').forEach(b => b.addEventListener('click', () => { if (b.dataset.dtab !== cur[0]) onTab(b.dataset.dtab); }));
    const home = root.querySelector('[data-dtab-home]'); if (home) home.addEventListener('click', () => onTab(tabs[0][0]));
    root.querySelectorAll('.ws [data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    return root.querySelector('#mod-body');
  }
  // Licznik przy pozycji menu działu (np. serwisy do przydzielenia); tone: warn | danger.
  function wsBadge(root, key, n, tone = 'warn') {
    const set = (k, v, t) => root.querySelectorAll(`[data-badge="${k}"]`).forEach(b => { b.hidden = !v; b.textContent = v > 99 ? '99+' : String(v || ''); b.className = 'ws-badge ws-badge-' + t; });
    set(key, n, tone);
    // „Więcej” w menu dolnym sumuje liczniki ukrytych tam pozycji.
    const more = root.querySelector('[data-badge="__more"]');
    if (more) { let sum = 0, t = 'warn'; root.querySelectorAll('.ws-more [data-badge]').forEach(b => { const inBar = root.querySelector(`.ws-bnav > [data-dtab="${b.dataset.badge}"]`); if (!b.hidden && !inBar) { sum += parseInt(b.textContent, 10) || 0; if (b.classList.contains('ws-badge-danger')) t = 'danger'; } }); set('__more', sum, t); }
  }
  // Treść zakładki może podać podtytuł i przyciski nagłówka: <p data-ws-sub> i <div data-ws-actions> (przenoszone do nagłówka).
  function wsHoist(root) {
    const a = root.querySelector('.ws-actions'), s = root.querySelector('.ws-sub');
    const src = root.querySelector('.mod-body [data-ws-actions]'), ss = root.querySelector('.mod-body [data-ws-sub]');
    if (a) a.replaceChildren(...(src ? [...src.childNodes] : []));
    if (src) src.remove();
    if (s) { s.textContent = ss ? ss.textContent : ''; s.hidden = !ss; }
    if (ss) ss.remove();
  }
  // Rozwijane menu: przycisk [data-pop] otwiera następny element .pop; klik poza nim, wybór pozycji lub Escape zamyka.
  function closePops(except) {
    document.querySelectorAll('.pop:not([hidden])').forEach(p => {
      if (p === except) return;
      p.hidden = true;
      const b = p.previousElementSibling; if (b && b.hasAttribute('data-pop')) b.setAttribute('aria-expanded', 'false');
    });
  }
  document.addEventListener('click', e => {
    const t = e.target.closest ? e.target : null; if (!t) return;
    const b = t.closest('[data-pop]');
    if (b && b.nextElementSibling && b.nextElementSibling.classList.contains('pop')) {
      const p = b.nextElementSibling, open = p.hidden;
      closePops(p); p.hidden = !open; b.setAttribute('aria-expanded', String(open));
      return;
    }
    if (!t.closest('.pop') || t.closest('.pop button, .pop a')) closePops();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePops(); });

  // ---------- globalne wyszukiwanie (Ctrl+K / przycisk lupy): klienci, budynki, zlecenia, urządzenia, polisy… ----------
  // Wyniki tylko z modułów, do których konto ma uprawnienia (filtruje serwer: lib/search.js).
  let sp = null;
  function searchOpen(initial) {
    if (!has('search.global')) return;
    if (sp) { sp.querySelector('input').focus(); return; }
    sp = document.createElement('div');
    sp.className = 'sp';
    sp.innerHTML = `<div class="sp-box" role="dialog" aria-modal="true" aria-label="Szukaj w MXT">
      <div class="sp-in">${icon('search')}<label class="visually-hidden" for="sp-q">Szukaj</label>
        <input id="sp-q" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Szukaj: klient, telefon, adres, numer zlecenia, numer seryjny…" maxlength="80">
        <kbd>Esc</kbd></div>
      <div class="sp-res" id="sp-res" role="listbox" aria-label="Wyniki"><p class="sp-hint">Wpisz co najmniej 2 znaki.</p></div></div>`;
    document.body.append(sp);
    const input = sp.querySelector('input'), res = sp.querySelector('#sp-res');
    let timer = null, seq = 0, sel = -1;
    const close = () => { if (!sp) return; sp.remove(); sp = null; document.removeEventListener('keydown', onKey, true); };
    const items = () => [...res.querySelectorAll('.sp-i')];
    const mark = i => { const it = items(); sel = Math.max(0, Math.min(it.length - 1, i)); it.forEach((x, k) => x.setAttribute('aria-selected', String(k === sel))); if (it[sel]) it[sel].scrollIntoView({ block: 'nearest' }); };
    const open = el => { close(); go(el.dataset.link); };
    async function run() {
      const q = input.value.trim(), my = ++seq;
      if (q.length < 2) { res.innerHTML = '<p class="sp-hint">Wpisz co najmniej 2 znaki.</p>'; sel = -1; return; }
      let d; try { d = await api('szukaj?q=' + encodeURIComponent(q)); } catch (e) { if (my === seq) res.innerHTML = `<p class="sp-hint">${esc(e.message)}</p>`; return; }
      if (my !== seq || !sp) return;
      res.innerHTML = d.groups.length ? d.groups.map(g => `<section class="sp-g"><h3>${esc(g.label)}</h3>${g.items.map(x =>
        `<button type="button" class="sp-i" role="option" aria-selected="false" data-link="${esc(x.link)}"><b>${esc(x.title)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ''}</button>`).join('')}</section>`).join('')
        : `<p class="sp-hint">Nic nie znaleziono dla „${esc(q)}”.</p>`;
      items().forEach(b => b.addEventListener('click', () => open(b)));
      mark(0);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); mark(sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mark(sel - 1); }
      else if (e.key === 'Enter' && document.activeElement === input) { e.preventDefault(); const it = items()[sel]; if (it) open(it); }
    }
    document.addEventListener('keydown', onKey, true);
    sp.addEventListener('click', e => { if (e.target === sp) close(); });
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 180); });
    if (initial) { input.value = initial; run(); }
    input.focus();
  }
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { if (!me() || !has('search.global')) return; e.preventDefault(); searchOpen(); }
  });

  // ---------- zapisane widoki list: „Widoki ▾” – wybór, zapis bieżących filtrów, usuwanie (tylko własne) ----------
  // get(): bieżące ustawienia (obiekt), apply(params): zastosowanie zapisanego widoku.
  function savedViews(holder, module, get, apply) {
    holder.classList.add('dd', 'sv');
    holder.innerHTML = `<button type="button" class="btn btn-secondary btn-sm" data-pop aria-haspopup="true" aria-expanded="false">${icon('views', 'ic ic-sm')}Widoki${icon('chev', 'ic ic-sm')}</button>
      <div class="pop dd-menu sv-menu" hidden><p class="sv-empty">Wczytywanie…</p></div>`;
    const menu = holder.querySelector('.sv-menu');
    const load = async () => {
      let list = [];
      try { list = await api('widoki?modul=' + encodeURIComponent(module)); } catch (e) { menu.innerHTML = `<p class="sv-empty">${esc(e.message)}</p>`; return; }
      menu.innerHTML = (list.length ? list.map(v => `<div class="sv-row"><button type="button" class="pop-i sv-use" data-v="${esc(v.id)}">${esc(v.name)}</button>
          <button type="button" class="sv-del" data-del="${esc(v.id)}" aria-label="Usuń widok ${esc(v.name)}" title="Usuń">×</button></div>`).join('') : '<p class="sv-empty">Brak zapisanych widoków.</p>')
        + `<button type="button" class="pop-i pop-all" data-save>${icon('plus', 'ic ic-sm')}Zapisz bieżący widok…</button>`;
      menu.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => { const v = list.find(x => x.id === b.dataset.v); if (v) apply(v.params); }));
      menu.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async e => {
        e.stopPropagation();
        try { await api('widoki/' + b.dataset.del, null, 'DELETE'); toast('Widok usunięty.'); load(); } catch (x) { toast(x.message); }
      }));
      menu.querySelector('[data-save]').addEventListener('click', () => modal('Zapisz widok', field('sv-n', 'Nazwa widoku', '<input id="sv-n" name="name" required maxlength="80" placeholder="np. Ekipa 1 – aktywne">') +
        '<p class="muted small">Widok zapamiętuje bieżące filtry i sposób wyświetlania. Ta sama nazwa nadpisuje wcześniejszy widok.</p>',
      { submit: 'Zapisz', onSubmit: async f => { await api('widoki', { modul: module, nazwa: val(f, 'name'), params: get() }); toast('Widok zapisany.'); load(); } }));
    };
    holder.querySelector('[data-pop]').addEventListener('click', load);
  }

  // Parametry adresu dla ekranu działu. „tab” z linku (powiadomienie, wyszukiwarka) działa raz: usuwany z adresu od razu,
  // przed wczytaniem danych – inaczej po błędzie wczytywania każde przełączenie zakładki wracałoby do zakładki z linku.
  function urlParams() {
    const sp = new URLSearchParams(location.search);
    if (sp.has('tab')) { const q = new URLSearchParams(sp); q.delete('tab'); history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '')); }
    return sp;
  }
  // Lista ucięta po stronie serwera (domyślna porcja): „Pokazano X z Y” i „Pokaż więcej” – zamiast cichego znikania starszych rekordów.
  function moreBar(host, list, onMore) {
    const total = list && list.length ? Number(list[0].total_count) || 0 : 0;
    if (!host || !(total > list.length)) return;
    const d = document.createElement('div'); d.className = 'list-more';
    d.innerHTML = `<span>Pokazano ${list.length} z ${total}. Zawęź wyszukiwanie albo</span> <button type="button" class="btn btn-secondary btn-sm">Pokaż więcej</button>`;
    d.querySelector('button').addEventListener('click', () => onMore(Math.min(list.length * 2, 20000)));
    host.append(d);
  }
  // Sortowanie tabel po kliknięciu nagłówka kolumny (rosnąco / malejąco), bez ponownego pobierania danych.
  // Liczby i kwoty w formacie polskim, daty DD.MM.RRRR i RRRR-MM-DD, tekst wg alfabetu polskiego; puste na końcu.
  const sortVal = td => {
    const s = (td ? td.textContent : '').replace(/[\s ]+/g, ' ').trim();
    if (!s || s === '–' || s === '-') return null;
    let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:,? (\d{1,2}):(\d{2}))?/);
    if (m) return { n: Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) };
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return { n: Date.UTC(+m[1], +m[2] - 1, +m[3]) };
    const c = s.replace(/ /g, '');
    m = c.match(/^([-−]?\d+(?:\.\d{3})*(?:,\d+)?|[-−]?\d+(?:\.\d+)?)(?:zł|PLN|EUR|USD|GBP|%|h|szt\.?|dni|dzień|\/h)?$/i);
    if (m) return { n: Number(m[1].replace('−', '-').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) };
    return { t: s.toLocaleLowerCase('pl') };
  };
  document.addEventListener('click', e => {
    const th = e.target.closest('table.table > thead th');
    if (!th || e.target.closest('button, a, input, select') || !th.textContent.trim()) return;
    const table = th.closest('table'), tbody = table.tBodies[0];
    if (!tbody || table.closest('[data-nosort]')) return;
    const rows = [...tbody.rows];
    if (rows.length < 2 || rows.some(r => [...r.cells].some(c => c.colSpan > 1))) return;   // tabele z wierszami grupującymi – bez sortowania
    const idx = [...th.parentElement.cells].indexOf(th), dir = th.getAttribute('aria-sort') === 'ascending' ? -1 : 1;
    th.parentElement.querySelectorAll('th[aria-sort]').forEach(x => x.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', dir === 1 ? 'ascending' : 'descending');
    const key = new Map(rows.map(r => [r, sortVal(r.cells[idx])]));
    rows.sort((a, b) => {
      const x = key.get(a), y = key.get(b);
      if (!x || !y) return !x && !y ? 0 : !x ? 1 : -1;
      if ('n' in x && 'n' in y) return (x.n - y.n) * dir;
      if ('n' in x !== 'n' in y) return ('n' in x ? -1 : 1) * dir;
      return x.t.localeCompare(y.t, 'pl', { numeric: true }) * dir;
    });
    tbody.append(...rows);
  });

  // Tabele na telefonie: każda zwykła tabela zamienia się w karty „etykieta – wartość” (nagłówki kolumn jako etykiety), więc nic nie
  // jest ucięte z boku. Pomijane: tabele z wierszami grupującymi, macierze z wieloma kolumnami i oznaczone data-keep.
  function cardTable(t) {
    const heads = t.tHead && t.tHead.rows.length === 1 ? [...t.tHead.rows[0].cells] : [], body = t.tBodies[0];
    if (!body || heads.length < 2) return;
    const rows = [...t.tBodies].flatMap(b => [...b.rows]), own = t.classList.contains('table-cards');
    if (!own) {
      if (heads.length > 12 || t.closest('[data-keep]') || rows.some(r => r.cells.length !== heads.length)) return;
      t.classList.add('table-cards');
    }
    for (const r of [...rows, ...(t.tFoot ? t.tFoot.rows : [])]) {
      if (r.cells.length !== heads.length) continue;
      [...r.cells].forEach((c, i) => {
        const l = heads[i].textContent.trim();
        if (!c.dataset.label && l) c.dataset.label = l;
        const x = c.textContent.trim();
        c.classList.toggle('td-empty', i > 0 && (!x || x === '–' || x === '-') && !c.querySelector('button, a, input, select, img, svg'));
        if (!l && c.querySelector('button, a')) c.classList.add('td-actions-m');
      });
    }
  }
  let cardT = 0;
  const cardAll = () => { cardT = 0; document.querySelectorAll('table.table').forEach(cardTable); };
  new MutationObserver(ms => { if (!cardT && ms.some(m => m.addedNodes.length)) cardT = requestAnimationFrame(cardAll); }).observe(document.body, { childList: true, subtree: true });

  // Wspólny przycisk „Usuń” (lib/usun.js na serwerze): wpis bez historii – potwierdzenie i usunięcie; z historią – komunikat
  // z listą powiązań i podpowiedzią (wyłącz / anuluj). Po usunięciu ekran odświeża się w tym samym miejscu (moduł pamięta zakładkę).
  const delBtn = (url, name, hint, label = 'Usuń') => `<button type="button" class="btn btn-ghost btn-sm btn-del" data-usun="${esc(url)}" data-usun-n="${esc(name)}" data-usun-h="${esc(hint || '')}">${esc(label)}</button>`;
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-usun]'); if (!b) return;
    e.preventDefault();
    const url = b.dataset.usun, name = b.dataset.usunN, hint = b.dataset.usunH;
    let h;
    try { h = await api(url + '/powiazania'); } catch (x) { toast(x.message); return; }
    if (h.length) { toast(`${name} ma historię (${h.map(([l, n]) => n > 1 ? l + ': ' + n : l).join(', ')}) – nie można usunąć. ${hint}`); return; }
    modal('Usunąć: ' + name + '?', `<p><b>${esc(name)}</b> nie ma historii w systemie (zleceń, dokumentów, rozliczeń, ruchów). Usunięcia nie można cofnąć.</p>`,
      { submit: 'Usuń', danger: true, cancel: 'Wróć', onSubmit: async () => { await api(url, null, 'DELETE'); toast(name + ' – usunięto.'); setTimeout(() => go(location.pathname), 0); } });
  });

  // Krótka nazwa firmy na listach: „"METRONA POLSKA" SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ” → „METRONA POLSKA sp. z o.o.”.
  // Pełna nazwa zostaje w karcie klienta, formularzach i dokumentach.
  const firm = v => String(v || '').replace(/sp[óo][łl]ka\s+z\s+ograniczon[ąa]\s+odpowiedzialno[śs]ci[ąa]/gi, 'sp. z o.o.').replace(/sp[óo][łl]ka\s+akcyjna/gi, 'S.A.')
    .replace(/sp[óo][łl]ka\s+komandytowa/gi, 'sp.k.').replace(/sp[óo][łl]ka\s+jawna/gi, 'sp.j.').replace(/^["„”](.+?)["„”](?=\s|$)/, '$1').replace(/\s{2,}/g, ' ').trim();

  window.MXT_UI = { firm, delBtn, dayPlus, moreBar, urlParams, esc, api, go, toast, me, has, meta, modal, field, val, chip, fdt, fd, money, frame, deptFrame, wsBadge, wsHoist, icon, render, pre, avatar, usd, taskForm, today, searchOpen, savedViews };

  // Połączenie kilku modułów w jeden z zakładkami (np. „Agenci AI”). Dawne adresy prowadzą do właściwej zakładki.
  // parts: [[klucz, nazwa zakładki, dawna ścieżka]] – każda część zachowuje swoje uprawnienie i sposób wyświetlania.
  function combine(main, title, perm, parts, { admin = false } = {}) {
    const subs = parts.map(([k, label, p]) => ({ k, label, p, def: ROUTES[p] })).filter(s => s.def);
    let cur = subs[0].k;
    async function renderCombo(root, path, alive) {
      const s0 = subs.find(x => x.p === path);
      if (path !== main) { if (s0) cur = s0.k; history.replaceState({}, '', main + location.search); }
      const avail = subs.filter(s => allowed(me(), s.def));
      const s = avail.find(x => x.k === cur) || avail[0]; cur = s.k;
      await s.def.render(root, main, alive);
      if (!alive()) return;
      const h = root.querySelector('.ws-title'); if (h) h.textContent = title;
      const crumb = root.querySelector('.ws-crumbs b'); if (crumb) crumb.textContent = title;
      const body = root.querySelector('#mod-body');
      if (body && avail.length > 1 && !body.querySelector(':scope > .combo-tabs')) {
        body.insertAdjacentHTML('afterbegin', `<div class="seg combo-tabs" role="tablist">${avail.map(x => `<button type="button" role="tab" class="seg-b${x.k === cur ? ' seg-on' : ''}" aria-selected="${x.k === cur}" data-combo="${x.k}">${esc(x.label)}</button>`).join('')}</div>`);
        body.querySelectorAll('[data-combo]').forEach(b => b.addEventListener('click', () => { cur = b.dataset.combo; render(main, root); }));
      }
    }
    for (const s of subs) {
      ROUTES[s.p] = { title, perm, render: renderCombo, admin };
      if (s.p !== main) { const i = TABS.indexOf(s.p); if (i >= 0) TABS.splice(i, 1); const j = MENU_EXTRA.indexOf(s.p); if (j >= 0) MENU_EXTRA.splice(j, 1); }
    }
  }

  window.MXT_MODULES = { routes: ROUTES, render, menu, register, combine };
})();
