'use strict';
const express = require('express'), cookieParser = require('cookie-parser');
const { pool } = require('./db');
const S = require('./lib/bezp/sesje'), U = require('./lib/bezp/ustawienia'), D = require('./lib/bezp/dostep'), J = require('./lib/bezp/dziennik'), { ipOf } = require('./lib/bezp/klient');

const PORT = +process.env.PORT || 3000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', +process.env.TRUST_PROXY || 0);
// Prawdziwy adres użytkownika (Render stoi za Cloudflare) – używają go limity logowania, sesje i dziennik.
app.use((req, res, next) => { Object.defineProperty(req, 'ip', { value: ipOf(req), configurable: true }); next(); });
// Załączniki PDF (Knowledge Base, materiały szkoleniowe) przesyłane jako base64 w JSON – większy limit tylko dla tych ścieżek.
app.use(['/api/wiedza', '/api/szkolenia/admin'], express.json({ limit: '15mb' }));
// Import montaży: arkusz Excel (do 5 MB) albo umowa / harmonogram PDF, skan lub zdjęcie (do 10 MB) – przesyłane jako base64. Asystent AI: załączniki w rozmowie.
app.use(['/api/d1/import/excel', '/api/d1/import/dokument', '/api/faktury/odczyt', '/api/d1/mp/odczyt', '/api/pomocnik'], express.json({ limit: '16mb' }));
// Zdjęcia z telefonu (zmniejszone w przeglądarce) i protokół z podpisem w zleceniach serwisowych.
app.use(['/api/serwisy/:id/zdjecia', '/api/serwisy/:id/protokol', '/api/moje/serwisy/:id/zdjecia', '/api/moje/serwisy/:id/protokol'], express.json({ limit: '4mb' }));
// Asystent telefoniczny: rozmowa z pełną transkrypcją od bota.
app.use('/api/asystent/webhook', express.json({ limit: '2mb' }));
app.use(cookieParser());
// Komunikator: zaszyfrowany plik jako surowe bajty (najwyżej 25 MB, dokładny limit w Strefie bezpieczeństwa) oraz klucze i szyfrogramy.
const CZAT_PLIK = /^\/api\/czat\/pokoje\/[0-9a-f-]{36}\/pliki$/i;
app.use((req, res, next) => req.method === 'POST' && CZAT_PLIK.test(req.path) ? S.current(req).then(u => u ? express.raw({ type: 'application/octet-stream', limit: '26mb' })(req, res, next) : res.status(401).json({ error: 'Brak aktywnej sesji' }), next) : next());
app.use(['/api/czat/e2e', '/api/czat/pokoje'], express.json({ limit: '2mb' }));
app.use(express.json({ limit: '200kb' }));
// Znak NUL (\u0000) w danych: PostgreSQL go nie przyjmuje (błąd 500) – odrzucamy od razu z czytelnym komunikatem.
const hasNul = v => typeof v === 'string' ? v.includes('\u0000') : v && typeof v === 'object' ? Object.entries(v).some(([k, x]) => k.includes('\u0000') || hasNul(x)) : false;
app.use('/api', (req, res, next) => !Buffer.isBuffer(req.body) && hasNul(req.body) ? res.status(400).json({ error: 'Dane zawierają niedozwolony znak (NUL). Usuń go i zapisz ponownie.' }) : next());
// Ochrona przed CSRF: zapisujące żądania API muszą być JSON-em (formularz z innej strony nie ustawi tego nagłówka).
app.use('/api', (req, res, next) => {
  const hasBody = +(req.headers['content-length'] || 0) > 0 || !!req.headers['transfer-encoding'];
  if ((['POST', 'PUT', 'PATCH'].includes(req.method) || (req.method === 'DELETE' && hasBody)) && !req.is('application/json')
    && !(req.is('application/octet-stream') && req.get('x-mxt-urzadzenie') && CZAT_PLIK.test('/api' + req.path)))
    return res.status(415).json({ error: 'Wymagany format JSON.' });
  next();
});
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    // HSTS: przeglądarka łączy się wyłącznie przez HTTPS (bez przekierowania z http, które da się przechwycić). Tylko na połączeniach HTTPS.
    ...(process.env.COOKIE_SECURE === '1' || req.secure || req.get('x-forwarded-proto') === 'https' ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; " +
      "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com; media-src 'self' https: blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  });
  next();
});

const { WERSJA } = require('./lib/statyczne');
app.use('/api', (req, res, next) => { res.set('X-MXT-Wersja', WERSJA); next(); });
const presence = require('./lib/obecnosc');   // kto jest online (Komunikator, Zespół)
app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true }); }
  catch (e) { res.status(503).json({ ok: false }); }
});

// Integracje (n8n, skrzynka pocztowa): bez sesji, uwierzytelnianie tokenem Bearer o określonym zakresie.
// Tryb awaryjny: przy zamkniętej aplikacji albo trybie tylko do odczytu integracje i bot też nie zapisują.
app.use(['/api/integracje', '/api/asystent/webhook'], (req, res, next) => U.get().then(({ a }) => a.lockdown || (a.odczyt && req.method !== 'GET') ? res.status(503).json({ error: 'Aplikacja jest chwilowo zamknięta dla integracji.' }) : next(), next));
app.use('/api/integracje', require('./routes/integracje'));

// Asystent telefoniczny: bot wysyła rozmowy z własnym kluczem (bez sesji), dlatego przed sprawdzaniem logowania.
app.use('/api/asystent/webhook', require('./routes/asystent').webhook);
// Logowanie i bezpieczeństwo własnego konta (routes/logowanie.js).
app.use('/api', require('./routes/logowanie'));
// Moduły: każde żądanie wymaga zalogowania, a potem przechodzi przez macierz uprawnień (lib/bezp/dostep.js) – brak przydziału = odmowa.
const FREE = /^\/(bezpieczenstwo|powiadomienia)(\/|$)/;   // działa także w trybie tylko do odczytu
app.use('/api', async (req, res, next) => {
  try {
    const u = await S.current(req);
    if (!u) return res.status(401).json({ error: 'Brak aktywnej sesji' });
    // Konto z hasłem startowym lub zresetowanym: dostęp do modułów dopiero po ustawieniu własnego hasła; tak samo obowiązkowe 2FA po terminie.
    if (u.must_change_password) return res.status(403).json({ error: 'Najpierw ustaw nowe hasło.', code: 'must_change_password' });
    if (u.must_setup_2fa) return res.status(403).json({ error: 'Najpierw włącz logowanie dwuskładnikowe.', code: 'must_setup_2fa' });
    const { a } = await U.get();
    if (a.odczyt && !['GET', 'HEAD'].includes(req.method) && !FREE.test(req.path)) return res.status(423).json({ error: 'Aplikacja działa w trybie tylko do odczytu. Zmiany są chwilowo wstrzymane.' });
    req.user = { ...u, type: 'user' };
    presence.touch(u.id);
    next();
  } catch (e) { next(e); }
}, D.guard, J.track);
app.use('/api', require('./routes/api'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Nie znaleziono' }));

require('./lib/statyczne')(app);

app.use((err, req, res, next) => {
  // Błędy klienta z parsera JSON (nie są awarią serwera): uszkodzony JSON → 400, za duże dane → 413.
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Za duże dane w jednym zapisie. Zmniejsz plik lub podziel dane.' });
  if (err && ['entity.parse.failed', 'encoding.unsupported', 'charset.unsupported', 'request.aborted'].includes(err.type)) return res.status(400).json({ error: 'Nieprawidłowy format danych (JSON).' });
  if (err && err.status >= 400 && err.status < 500 && err.expose) return res.status(err.status).json({ error: 'Nieprawidłowe żądanie.' });
  console.error(err);
  res.status(500).json({ error: 'Błąd serwera. Spróbuj ponownie.' });
});

const server = app.listen(PORT, () => {
  console.log('MXT działa na http://localhost:' + PORT);
  // Kolejka zadań w tle i harmonogram (dzienny raport zarządu). WORKERS=0 wyłącza je na tej instancji.
  if (process.env.WORKERS !== '0') {
    require('./lib/mail'); require('./lib/events'); require('./lib/monitoring');
    require('./lib/jobs').start(); require('./lib/scheduler').start();
  }
});
require('./lib/czat/ws').attach(server);   // sygnały na żywo dla Komunikatora
