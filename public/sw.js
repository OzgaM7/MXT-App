// Service worker MXT: zapamiętuje pliki aplikacji, żeby działała jak zainstalowana (PWA), i pokazuje powiadomienia push.
// Zapytania /api/* zawsze idą do serwera (bez cache).
// Listę plików i skrót wersji wstawia serwer (lib/statyczne.js), więc każde wydanie ma własną, spójną pamięć.
const CACHE = 'mxt-v78-__WERSJA__';
const SHELL = ['/', /*PLIKI*/, '/logo-app.png', '/logos/podzielniki.png', '/logos/ubezpieczenia.png', '/manifest.webmanifest', '/icons/mxt-app-192.png', '/icons/mxt-app-48.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    // Strony: najpierw sieć (świeża wersja), bez sieci – zapamiętana aplikacja.
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  // Pliki z wersją w adresie i czcionki się nie zmieniają: z pamięci. Pozostałe (loga, ikony): z pamięci, w tle odświeżane z sieci.
  const fixed = url.searchParams.has('v') || url.pathname.endsWith('.woff2') || url.pathname.startsWith('/vendor/');
  e.respondWith(caches.match(e.request).then(hit => {
    if (hit && fixed) return hit;
    const net = fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

// ---------- powiadomienia push (lib/notify.js) ----------
// Treść: { title, body, url, tag }. Adres zawsze wewnątrz aplikacji (ścieżka zaczynająca się od „/”).
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'MXT', body: e.data ? e.data.text() : '' }; }
  const url = typeof d.url === 'string' && d.url.startsWith('/') && !d.url.startsWith('//') ? d.url : '/powiadomienia';
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || 'MXT', { body: d.body || '', tag: d.tag || undefined, icon: '/icons/mxt-app-192.png', badge: '/icons/mxt-app-badge-96.png', data: { url } }),
    // Otwarta aplikacja odświeża licznik na dzwonku.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.forEach(c => c.postMessage({ type: 'mxt-push' })))
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/powiadomienia';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => new URL(x.url).origin === location.origin);
    if (c) return c.focus().then(w => (w || c).navigate ? (w || c).navigate(url) : null).catch(() => self.clients.openWindow(url));
    return self.clients.openWindow(url);
  }));
});
