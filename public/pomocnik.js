'use strict';
// Asystent AI pracownika: rozmowa, źródła odpowiedzi, przekazanie pytania administratorom. Serwer: routes/pomocnik.js.
// Rozmowa zostaje tylko na tym urządzeniu (usuwa ją „Nowa rozmowa” i wylogowanie – public/app.js).
(() => {
  const U = () => window.MXT_UI, esc = v => U().esc(v), api = (...a) => U().api(...a), toast = m => U().toast(m);
  const KEY = () => 'mxt-pomocnik:' + U().me().login;
  const load = () => { try { const x = JSON.parse(localStorage.getItem(KEY())); return Array.isArray(x) ? x : []; } catch (e) { return []; } };
  const save = l => { try { localStorage.setItem(KEY(), JSON.stringify(l.slice(-40))); } catch (e) { /* bez pamięci przeglądarki rozmowa trwa do zamknięcia strony */ } };
  let talk = null, owner = '', busy = false;
  const names = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' i ' + l[l.length - 1] : l[0] || 'administrator';

  function hints() {
    const h = U().has;
    return [h('field.own') || h('service.own') ? 'Co mam do zrobienia w tym tygodniu?' : 'Jakie mam otwarte zadania?', h('field.own') ? 'Jak zakończyć budynek bez zasięgu?' : null,
      'Jak złożyć wniosek o urlop?', 'Pomóż napisać wiadomość do klienta o zmianie terminu'].filter(Boolean);
  }
  function msgHtml(m, i, d) {
    if (m.role === 'user') return `<div class="cz-m cz-mine"><div class="cz-bubble">${esc(m.text)}</div></div>`;
    const src = (m.sources || []).map(s => s.link ? `<button type="button" class="linkish" data-src="${esc(s.link)}">${esc(s.title)}</button>` : `<span>${esc(s.title)}</span>`).join(' · ');
    return `<div class="cz-m cz-their pm-a${m.error ? ' pm-err' : ''}"><div class="cz-bubble">${U().pre(m.text)}</div>
      ${src ? `<div class="cz-meta">Źródło: ${src}</div>` : ''}
      ${m.forwarded ? `<div class="cz-meta pm-fwd">${U().icon('ok', 'ic ic-sm')} Pytanie wysłane. Odpowiada: ${esc(names(m.forwarded))}</div>`
        : d.recipients.length && m.q ? `<div class="cz-meta"><button type="button" class="linkish" data-fwd="${i}">Zapytaj człowieka: ${esc(names(d.recipients))}</button></div>` : ''}</div>`;
  }
  async function page(root, path, alive) {
    const body = U().frame(root, path, 'Asystent AI', 'Pomoc w codziennej pracy.', '<button type="button" class="btn btn-secondary" id="pm-new">Nowa rozmowa</button>');
    const d = await api('pomocnik');
    if (!alive()) return;
    if (owner !== U().me().login) { owner = U().me().login; talk = load(); }
    body.innerHTML = `<div class="cz pm"><section class="cz-thread">
      <div class="cz-msgs" id="pm-msgs" aria-live="polite"></div>
      <form class="cz-form" id="pm-form"><label class="visually-hidden" for="pm-text">Pytanie do asystenta</label>
        <textarea id="pm-text" name="message" rows="2" maxlength="2000" required placeholder="Zapytaj o montaż, procedurę albo aplikację…"></textarea>
        <button type="submit" class="btn btn-primary">Zapytaj</button></form></section></div>
      ${d.admin ? `<p class="muted small pm-admin">W tym miesiącu: ${esc(d.admin.pytania)} pytań, ${esc(d.admin.przekazane)} przekazanych, koszt ${esc(U().usd(d.admin.koszt))} z limitu ${esc(U().usd(d.admin.limit_usd))}. Materiały: ${esc(d.materials)}. <button type="button" class="linkish" id="pm-set">Ustawienia</button></p>` : ''}`;
    const msgs = body.querySelector('#pm-msgs'), form = body.querySelector('#pm-form'), ta = form.querySelector('textarea');
    const fine = window.matchMedia && matchMedia('(pointer: fine)').matches;
    function draw() {
      msgs.innerHTML = talk.length ? talk.map((m, i) => msgHtml(m, i, d)).join('') + (busy ? '<div class="cz-m cz-their pm-wait"><div class="cz-bubble">Szukam odpowiedzi…</div></div>' : '')
        : `<div class="cz-none pm-hello"><span class="cz-none-ic">${U().icon('ai', 'ic')}</span><p><b>W czym pomóc?</b></p>
          <p>Odpowiadam na podstawie szkoleń i dokumentów MXT oraz Twoich zleceń.${d.recipients.length ? ` Gdy nie mam pewności, pytanie wysyłam dalej: ${esc(names(d.recipients))}.` : ''}</p>
          <div class="pm-hints">${hints().map(h => `<button type="button" class="btn btn-secondary btn-sm" data-hint="${esc(h)}">${esc(h)}</button>`).join('')}</div></div>`;
      msgs.querySelectorAll('[data-hint]').forEach(b => b.addEventListener('click', () => send(b.dataset.hint)));
      msgs.querySelectorAll('[data-src]').forEach(b => b.addEventListener('click', () => U().go(b.dataset.src)));
      msgs.querySelectorAll('[data-fwd]').forEach(b => b.addEventListener('click', async () => {
        b.disabled = true; const m = talk[b.dataset.fwd];
        try { m.forwarded = (await api('pomocnik/przekaz', { message: m.q })).forwarded_to; save(talk); draw(); } catch (e) { toast(e.message); b.disabled = false; }
      }));
      msgs.scrollTop = msgs.scrollHeight;
    }
    async function send(text) {
      if (busy || !text.trim()) return;
      const mine = talk, history = talk.filter(m => !m.error).map(m => ({ role: m.role, text: m.text })).slice(-12);
      talk.push({ role: 'user', text }); busy = true; draw();
      let m;
      try { const r = await api('pomocnik', { message: text, history }); m = { role: 'assistant', text: r.text, sources: r.sources, forwarded: r.forwarded_to, q: text }; }
      catch (e) { m = { role: 'assistant', text: e.offline ? 'Brak internetu. Zapytaj ponownie, gdy wróci zasięg.' : e.message, error: true, q: e.data && e.data.can_forward ? text : null }; }
      busy = false;
      if (talk !== mine) return document.body.contains(msgs) && draw();   // w trakcie odpowiedzi zaczęto nową rozmowę albo się wylogowano
      talk.push(m); save(talk);
      if (document.body.contains(msgs)) { draw(); if (fine) ta.focus(); }
    }
    draw();
    if (fine) ta.focus();
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && fine) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', e => { e.preventDefault(); const t = ta.value.trim(); if (!t || busy) return; ta.value = ''; send(t); });
    root.querySelector('#pm-new').addEventListener('click', () => { talk = []; save(talk); draw(); });
    const set = body.querySelector('#pm-set');
    if (set) set.addEventListener('click', () => U().modal('Ustawienia Asystenta AI', `
      <label class="toggle"><input type="checkbox" name="enabled"${d.enabled ? ' checked' : ''}> Asystent włączony dla pracowników</label>
      ${U().field('pm-l', 'Miesięczny limit kosztów (USD)', `<input id="pm-l" name="limit_usd" type="number" min="0" max="1000" step="1" required value="${esc(d.admin.limit_usd)}">`)}
      <p class="muted small">Pytania bez pewnej odpowiedzi trafiają w Komunikatorze do wszystkich administratorów. Asystent uczy się z opublikowanych szkoleń, a biuru odpowiada też na podstawie Bazy wiedzy.</p>`,
    { submit: 'Zapisz', onSubmit: async f => { await api('pomocnik/ustawienia', { enabled: f.querySelector('[name=enabled]').checked, limit_usd: Number(U().val(f, 'limit_usd')) }, 'PUT'); toast('Zapisano.'); U().render(path, root); } }));
    const q = new URLSearchParams(location.search).get('q');   // pytanie wpisane na Start
    if (q) { history.replaceState(history.state, '', path); send(q); }
  }
  window.MXT_MODULES.register('/pomocnik', { title: 'Asystent AI', perm: 'chat.use', render: page });
})();
