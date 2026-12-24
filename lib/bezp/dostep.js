'use strict';
// Macierz uprawnień: obszar × czynność. Każde żądanie API jest tu przypisane do obszaru i czynności (classify) i sprawdzane
// przed wejściem do modułu; adres bez przypisania jest odrzucany. Podstawę daje rola (lib/rbac.js), wyjątki – rola
// indywidualna i uprawnienia nadane kontu (na stałe albo do wybranej chwili). Właściciel ma wszystko.
const { hidden } = require('../ukryte');

const ACTIONS = { podglad: 'Podgląd', dodawanie: 'Dodawanie', edycja: 'Edycja', usuwanie: 'Usuwanie', eksport: 'Eksport', pobieranie: 'Pobieranie dokumentów', zatwierdzanie: 'Zatwierdzanie', finanse: 'Dane finansowe' };
const all = (p, more = {}) => ({ podglad: p, dodawanie: p, edycja: p, usuwanie: p, pobieranie: p, ...more });
// base: czynność → uprawnienia roli, z których wystarczy jedno. Brak wpisu = w tym obszarze nie ma takiej czynności.
// perms: uprawnienia modułu, które otwiera wyjątek „zezwól” (działają tylko w tym obszarze).
const AREAS = {
  podzielniki: { label: 'Ciepłomierze i podzielniki', hint: 'montaże, projekty, budynki, urządzenia, protokoły', perms: ['tasks.use', 'departments.view', 'export.xlsx'],
    base: { podglad: ['departments.view', 'tasks.use'], dodawanie: ['orders.edit'], edycja: ['orders.edit'], usuwanie: ['orders.edit'], eksport: ['export.xlsx'], pobieranie: ['tasks.use'], finanse: ['finance.view'] } },
  serwis: { label: 'Serwisy', hint: 'zlecenia serwisowe', perms: ['service.manage', 'service.approve', 'export.xlsx'], base: all(['service.manage'], { eksport: ['export.xlsx'], zatwierdzanie: ['service.approve'] }) },
  odczyty: { label: 'Odczyty', hint: 'terminy, wykonanie, wartości', perms: ['readings.manage', 'export.xlsx', 'departments.view'], base: all(['readings.manage'], { eksport: ['readings.manage'] }) },
  magazyn: { label: 'Magazyn i zakupy', hint: 'materiał powierzony, stany, dostawcy', perms: ['stock.view', 'stock.manage', 'purchases.manage', 'departments.view'],
    base: { podglad: ['stock.view', 'service.manage', 'parts.sell'], dodawanie: ['stock.manage', 'purchases.manage', 'service.manage', 'parts.sell'], edycja: ['stock.manage', 'purchases.manage', 'service.manage', 'parts.sell'],
      usuwanie: ['stock.manage', 'purchases.manage'], pobieranie: ['stock.view'] } },
  ubezpieczenia: { label: 'Ubezpieczenia', hint: 'polisy; dane finansowe = marża i prowizja', perms: ['insurance.manage'], base: all(['insurance.manage'], { finanse: ['finance.view'] }) },
  czesci: { label: 'Części samochodowe', hint: 'zamówienia, sprzedaż, eksport', perms: ['parts.sell', 'tasks.use', 'export.xlsx'], hidden: hidden('czesci'),
    base: all(['parts.sell', 'tasks.use'], { eksport: ['export.xlsx'], finanse: ['finance.view'] }) },
  klienci: { label: 'Klienci i oferty', hint: 'kartoteka, oferty, poczta', perms: ['tasks.use', 'customers.delete'],
    base: { podglad: ['tasks.use', 'insurance.manage'], dodawanie: ['tasks.use', 'insurance.manage'], edycja: ['tasks.use', 'insurance.manage'], usuwanie: ['customers.delete', 'tasks.use'], pobieranie: ['tasks.use'], finanse: ['finance.view'] } },
  finanse: { label: 'Finanse firmy', hint: 'przychody, koszty, faktury, wyniki', perms: ['finance.view', 'finance.cancel', 'export.xlsx'], owner: true, base: all(['finance.view'], { usuwanie: ['finance.cancel'], eksport: ['finance.view'], finanse: ['finance.view'] }) },
  zespol: { label: 'Zespół i wynagrodzenia', hint: 'kartoteka, stawki, zarobki, decyzje o protokołach', perms: ['employees.manage'], owner: true,
    base: { podglad: ['employees.manage'], dodawanie: ['employees.manage'], edycja: ['employees.manage'], usuwanie: ['employees.manage'], zatwierdzanie: ['employees.manage'], finanse: ['employees.manage'] } },
  zadania: { label: 'Zadania i wnioski', hint: 'zatwierdzanie = decyzje we Wnioskach', perms: ['tasks.own', 'tasks.use', 'approvals.decide'],
    base: { podglad: ['tasks.own'], dodawanie: ['tasks.use'], edycja: ['tasks.own'], usuwanie: ['tasks.use'], zatwierdzanie: ['approvals.decide'] } },
  wiedza: { label: 'Wiedza i szkolenia', hint: 'procedury, kursy', perms: ['tasks.use', 'training.admin'], base: { podglad: ['tasks.use'], dodawanie: ['tasks.use'], edycja: ['tasks.use'], usuwanie: ['training.admin'], pobieranie: ['tasks.use'] } }
};
// Uprawnienia modułów, które należą do jednego obszaru: wyjątek dla konta zmienia je w całej aplikacji (menu, wyszukiwarka, asystent).
const OWN = { 'finance.view': 'finanse.podglad', 'finance.cancel': 'finanse.usuwanie', 'insurance.manage': 'ubezpieczenia.podglad', 'service.manage': 'serwis.podglad', 'service.approve': 'serwis.zatwierdzanie',
  'readings.manage': 'odczyty.podglad', 'stock.view': 'magazyn.podglad', 'stock.manage': 'magazyn.edycja', 'employees.manage': 'zespol.podglad', 'customers.delete': 'klienci.usuwanie', 'approvals.decide': 'zadania.zatwierdzanie' };
// Dostęp do pieniędzy, wynagrodzeń i decyzji nadaje oraz odbiera wyłącznie właściciel.
const ownerOnly = key => { const [a, c] = key.split('.'); return !!(AREAS[a] && AREAS[a].owner) || c === 'finanse' || key === 'zadania.zatwierdzanie'; };
const validKey = key => { const [a, c] = String(key).split('.'); return !!(AREAS[a] && !AREAS[a].hidden && AREAS[a].base[c]); };

// Pełne uprawnienia właściciela: konto właściciela albo administrator, któremu właściciel je nadał (wpis w user_access).
// Klucz nie jest zwykłym wyjątkiem: validKey go odrzuca, a nadaje i odbiera go wyłącznie właściciel (POST /bezpieczenstwo/konta/:id/pelne).
const FULL = 'system.wlasciciel';
const full = u => !!u && u.type !== 'agent' && (!!u.is_owner || (u.role === 'administrator' && !!u.wyjatki && u.wyjatki[FULL] === true));
const FULL_SQL = `(u.is_owner OR (u.role = 'administrator' AND EXISTS (SELECT 1 FROM user_access x WHERE x.user_id = u.id AND x.key = '${FULL}' AND x.allow AND (x.expires_at IS NULL OR x.expires_at > now()))))`;

const exceptions = u => u.wyjatki_ || (u.wyjatki_ = { ...(u.rola_dostep || {}), ...(u.wyjatki || {}) });
/** Czy konto może wykonać czynność w obszarze. */
function may(user, area, action) {
  const A = AREAS[area];
  if (!user || user.type === 'agent' || !A || !A.base[action]) return false;
  if (full(user)) return true;
  const { can } = require('../rbac'), ex = exceptions(user), key = area + '.' + action;
  if (action !== 'podglad' && !may(user, area, 'podglad')) return false;
  if (key in ex) return !!ex[key];
  return A.base[action].some(p => can(user, p));
}
const accessOf = user => Object.entries(AREAS).filter(([, A]) => !A.hidden).flatMap(([a, A]) => Object.keys(A.base).filter(c => may(user, a, c)).map(c => a + '.' + c));

// ---------- żądanie → obszar i czynność ----------
const ID = '[0-9a-f]{8}-[0-9a-f-]{27}';
const R = (re, area, action) => [new RegExp('^' + re.replace(/:id/g, '[^/]+') + '$', 'i'), area, action];
const RULES = [
  // Własne sprawy zalogowanej osoby i ekrany wspólne: dostęp do poszczególnych danych sprawdza moduł.
  R('/(moje|powiadomienia|widoki|czat|pomocnik|ghost|czas|konto)(/.*)?', 'wlasne'), R('/(szukaj|meta|command-center)', 'wlasne'),
  R('/zarobki/moje(/.*)?', 'wlasne'), R('/approvals/moje', 'wlasne'), R('/approvals/:id/decyzja', 'zadania', 'zatwierdzanie'), R('/approvals(/:id(/(wycofaj|wykonaj))?)?', 'wlasne'),
  R('/protokoly/[a-z]+/:id/pdf', 'wlasne', 'pobieranie'), R('/protokoly/[a-z]+/:id/decyzja', 'zespol', 'zatwierdzanie'), R('/protokoly/[a-z]+/:id/przychod', 'zespol', 'finanse'),
  R('/protokoly/[a-z]+/:id', 'wlasne'), R('/protokoly', 'podzielniki'), R('/dokumenty/:id/plik', 'wlasne', 'pobieranie'),
  // System: wyłącznie uprawnienia roli (nie da się ich nadać wyjątkiem).
  // Rozmowy i zgłoszenia z asystenta telefonicznego to dane klientów.
  R('/asystent/eksport', 'klienci', 'podglad'), R('/asystent(/.*)?', 'klienci'),
  R('/audit/xlsx', 'system', 'eksport'), R('/(ai|automatyzacje|konta|audit|security|bezpieczenstwo|approval-rules|wlasciciel|kursy)(/.*)?', 'system'),
  // Finanse.
  R('/(finanse|finanse-erp|faktury|bi)(/.*)?', 'finanse'), R('/d1/(rentownosc|rozliczenie-projektow(/.*)?|zlecenia/(rozlicz|zamknij)|projekty/:id/budzet)', 'finanse'), R('/eksport/d1/(finanse|rentownosc)', 'finanse', 'eksport'),
  R('/zarobki(/.*)?', 'zespol', 'finanse'), R('/(pracownicy|nieobecnosci)(/.*)?', 'zespol'), R('/klienci/:id/anonimizuj', 'klienci', 'usuwanie'),
  R('/tasks(/.*)?', 'zadania'), R('/serwisy/:id/(zatwierdz|do-poprawy)', 'serwis', 'zatwierdzanie'), R('/serwisy(/.*)?', 'serwis'), R('/eksport/d1/serwisy', 'serwis', 'eksport'),
  R('/(d1/)?odczyty(/.*)?', 'odczyty'), R('/eksport/d1/odczyty', 'odczyty', 'eksport'), R('/(magazyn|zakupy|d1/mp)(/.*)?', 'magazyn'),
  R('/polisy/:id/anuluj', 'ubezpieczenia', 'usuwanie'), R('/polisy(/.*)?', 'ubezpieczenia'), R('/(czesci|sprzedaz|eksport)(/zamowienia(/.*)?|/analityka|/' + ID + ')?', 'czesci'),
  R('/(klienci|oferty|komunikacja)(/.*)?', 'klienci'), R('/szkolenia/(lekcje/:id/ukonczona|testy/:id/podejscie)', 'wiedza', 'podglad'), R('/(wiedza|szkolenia)(/.*)?', 'wiedza'),
  R('/eksport/d1/[a-z-]+', 'podzielniki', 'eksport'), R('/(d1|reklamacje)(/.*)?', 'podzielniki')
];
const FILE = /\/(plik|pdf|protokol|zaswiadczenie)$|\.pdf$/, EXPORT = /\/(eksport|xlsx)$/;
function classify(method, path) {
  const p = path.replace(/\/+$/, '') || '/', hit = RULES.find(([re]) => re.test(p));
  if (!hit) return null;
  const action = method === 'GET' || method === 'HEAD' ? (FILE.test(p) ? 'pobieranie' : EXPORT.test(p) && p !== '/eksport' ? 'eksport' : 'podglad')
    : method === 'DELETE' ? 'usuwanie' : method === 'POST' && !new RegExp('/' + ID + '/', 'i').test(p + '/') ? 'dodawanie' : /\/anuluj$/.test(p) && hit[1] === 'finanse' ? 'usuwanie' : 'edycja';
  return { area: hit[1], action: hit[2] || action };
}

/** Strażnik wszystkich modułów: domyślnie odmowa. */
async function guard(req, res, next) {
  const c = classify(req.method, req.path);
  if (!c) return res.status(404).json({ error: 'Nie znaleziono' });
  req.obszar = c.area; req.czynnosc = c.action;
  if (!AREAS[c.area] || may(req.user, c.area, c.action)) return next();
  await denied(req, { obszar: AREAS[c.area].label, czynnosc: ACTIONS[c.action] });
  res.status(403).json({ error: 'Brak uprawnień do tej operacji.' });
}
// Odmowa: wpis w dzienniku i alert, gdy ta sama osoba próbuje wielokrotnie.
async function denied(req, details) {
  const { audit } = require('../audit'), A = require('./alerty'), u = req.user;
  try {
    await audit(req, 'odmowa_dostepu', { status: 'odmowa', resource: req.method + ' ' + req.originalUrl.split('?')[0], details });
    if (u && A.hit('odmowa:' + u.id, 10 * 60e3) === 8) await A.raise({ kind: 'niedozwolony_dostep', level: 'uwaga', userId: u.id, dedup: u.id,
      title: `${u.full_name || u.login}: wielokrotne próby wejścia do niedozwolonych danych`, details: { konto: u.login, ...details, proby_10_min: 8 } });
  } catch (e) { console.error('odmowa', e.message); }
}
// Wyjątek „zezwól” otwiera uprawnienie modułu tylko w obszarze, którego dotyczy bieżące żądanie.
// Agent ubezpieczeniowy: kartoteka klientów (routes/biznes.js ogranicza ją do klientów ubezpieczeń) bez ofert i poczty.
const insuranceOnly = u => !!u && !require('../rbac').can(u, 'tasks.use') && require('../rbac').can(u, 'insurance.manage') && !exceptions(u)['klienci.podglad'];
const grantedHere = (req, perm) => { if (perm === 'tasks.use' && req.obszar === 'klienci' && /^\/api\/klienci(\/|\?|$)/.test(req.originalUrl) && insuranceOnly(req.user) && may(req.user, 'klienci', req.czynnosc)) return true; const A = AREAS[req.obszar]; return !!A && A.perms.includes(perm) && !!req.user && exceptions(req.user)[req.obszar + '.' + req.czynnosc] === true && may(req.user, req.obszar, req.czynnosc); };

module.exports = { FULL, FULL_SQL, full, insuranceOnly, ACTIONS, AREAS, OWN, ownerOnly, validKey, exceptions, may, accessOf, classify, guard, denied, grantedHere };
