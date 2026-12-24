'use strict';
// Sygnały na żywo (WebSocket /ws/czat). Kanałem idzie wyłącznie informacja „jest coś nowego” – dane klient pobiera przez API,
// więc każdą operację i tak sprawdzają te same uprawnienia. Bez WebSocketu aplikacja odpytuje serwer co kilka sekund.
const { WebSocketServer } = require('ws'), cookieParser = require('cookie-parser')();
const S = require('../bezp/sesje'), { ipOf } = require('../bezp/klient'), W = require('./wspolne');

const live = new Map();   // id konta → zbiór połączeń
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
/** Sygnał dla kont: { t: 'r', r: pokój } – nowe zdarzenie; { t: 'k' } – klucze lub przesyłki; { t: 'l' } – lista rozmów. */
function signal(ids, m) { for (const id of new Set([...(ids || [])].map(String))) for (const ws of live.get(id) || []) send(ws, m); }
const close = ids => { for (const id of ids ? ids.map(String) : [...live.keys()]) for (const ws of live.get(id) || []) ws.close(4001); };

async function who(req) {
  const c = await W.settings(); if (c.wylaczony) return null;
  const u = await S.current(req);
  return u && !u.must_change_password && !u.must_setup_2fa && require('../rbac').can(u, 'chat.use') ? u : null;
}
// Żądanie „upgrade” nie przechodzi przez Express – uzupełniamy to, czego potrzebuje sprawdzenie sesji.
function shim(req) {
  req.get = n => req.headers[String(n).toLowerCase()];
  req.app = { get: () => +process.env.TRUST_PROXY || 0 };
  Object.defineProperty(req, 'ip', { value: ipOf(req) || req.socket.remoteAddress, configurable: true });
  return new Promise(ok => cookieParser(req, {}, () => ok(req)));
}
function attach(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', async (req, socket, head) => {
    const no = code => { socket.write(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    try {
      socket.on('error', () => {});
      if (req.url.split('?')[0] !== '/ws/czat') return no('404 Not Found');
      // Tylko z tej samej strony (ochrona przed przejęciem połączenia przez obcą witrynę).
      const origin = req.headers.origin; let host = ''; try { host = new URL(origin).host; } catch (e) { /* brak nagłówka */ }
      if (!host || host !== (req.headers['x-forwarded-host'] || req.headers.host)) return no('403 Forbidden');
      await shim(req);
      const u = await who(req); if (!u) return no('401 Unauthorized');
      const id = String(u.id);
      if ((live.get(id) || new Set()).size >= 12) return no('429 Too Many Requests');
      wss.handleUpgrade(req, socket, head, ws => {
        if (!live.has(id)) live.set(id, new Set());
        live.get(id).add(ws); ws.alive = true; ws.req = req;
        ws.on('pong', () => { ws.alive = true; }); ws.on('message', () => {}); ws.on('error', () => {});
        ws.on('close', () => { const s = live.get(id); if (s) { s.delete(ws); if (!s.size) live.delete(id); } });
      });
    } catch (e) { console.error('ws:', e.message); no('500 Internal Server Error'); }
  });
  // Co 30 s: czy połączenie żyje i czy sesja nadal jest ważna (wylogowanie, blokada konta, tryb awaryjny).
  setInterval(() => { for (const set of live.values()) for (const ws of set) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping(); ws.req.headers['x-mxt-tlo'] = '1';
    who(ws.req).then(u => { if (!u) ws.close(4001); }).catch(() => {});
  } }, 30000).unref();
}
module.exports = { attach, signal, close, count: () => live.size };
