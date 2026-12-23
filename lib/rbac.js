'use strict';
// Role i uprawnienia MXT. Jedyne źródło prawdy dla backendu:
// każde chronione żądanie przechodzi przez requirePerm(), a odmowa trafia do audit_logs.
// Role nadawane od 01.12.2026 (ROLE_KEYS): Administrator / Właściciel, Kierownik, Księgowość, Pracownik – jedna rola na konto.
// Dawne role (właściciel, pracownik biura, osoba rozliczająca, magazynier, monter, serwisant, obsługa odczytów, dostęp
// ograniczony) zostają rozpoznawane dla zgodności (stare wpisy, API), ale nie są już nadawane w aplikacji.
const { audit } = require('./audit');
const { hidden } = require('./ukryte');

const ROLE_KEYS = ['administrator', 'kierownik', 'ksiegowosc', 'pracownik'];
const ROLE_HELP = {
  administrator: 'wszystko: działy, CRM, zlecenia, finanse, pulpit właściciela, konta i ustawienia',
  kierownik: `działy, CRM i zlecenia (montaże, serwisy z zatwierdzaniem, odczyty), oferty, polisy,${hidden('czesci') ? '' : ' sprzedaż części,'} magazyn i zakupy – bez finansów i kont`,
  ksiegowosc: 'finanse firmy, należności i zobowiązania, raporty i eksport (bez zarządzania zleceniami)',
  pracownik: 'tylko swoje: przypisane zadania, „Moje montaże”, „Moje serwisy”, „Moje zarobki”, wnioski, komunikator i powiadomienia – bez danych firmy'
};
const ROLES = {
  administrator: 'Administrator / Właściciel',
  kierownik: 'Kierownik',
  ksiegowosc: 'Księgowość',
  pracownik: 'Pracownik',
  wlasciciel: 'Właściciel',
  uzytkownik: 'Pracownik biura',
  rozliczajacy: 'Osoba rozliczająca',
  magazynier: 'Magazynier',
  monter: 'Monter',
  serwisant: 'Serwisant',
  odczyty: 'Obsługa odczytów',
  ograniczony: 'Dostęp ograniczony'
};
// Role, które można nadać jako dodatkowe (administrator i „dostęp ograniczony” są tylko rolą główną).
const EXTRA_ROLES = ['wlasciciel', 'uzytkownik', 'kierownik', 'rozliczajacy', 'ksiegowosc', 'magazynier', 'monter', 'serwisant', 'odczyty'];
// Biuro: praca w działach. Właściciel ma wgląd we wszystko (działy, finanse, analityka), bez administrowania systemem.
const OFFICE = ['administrator', 'wlasciciel', 'uzytkownik', 'kierownik', 'rozliczajacy'];
const MANAGERS = ['administrator', 'wlasciciel', 'kierownik'];
// Finanse i kadry (stawki): administrator / właściciel i księgowość – kierownik pracuje na działach, CRM i zleceniach.
const FINANCE = ['administrator', 'wlasciciel', 'ksiegowosc', 'rozliczajacy'];

const PERMISSIONS = {
  'departments.view':  { label: 'Dostęp do wszystkich działów', roles: [...OFFICE, 'ksiegowosc'] },
  'tasks.use':         { label: 'Zlecanie zadań i praca z modułami działów', roles: [...OFFICE, 'ksiegowosc'] },
  'tasks.own':         { label: 'Zadania przypisane do mnie: podgląd i zmiana statusu', roles: [...OFFICE, 'ksiegowosc', 'magazynier', 'pracownik', 'monter', 'serwisant', 'odczyty', 'ograniczony'] },
  'command.view':      { label: 'Start firmy i Zarząd AI (podgląd)', roles: OFFICE },
  'approvals.request': { label: 'Wnioski do akceptacji', roles: [...OFFICE, 'ksiegowosc', 'magazynier', 'pracownik', 'monter', 'serwisant', 'odczyty', 'ograniczony'] },
  'export.xlsx':       { label: 'Eksport danych do Excela', roles: [...OFFICE, 'ksiegowosc', 'magazynier'] },
  'search.global':     { label: 'Wyszukiwanie w całym systemie (wyniki tylko z dostępnych modułów)', roles: [...OFFICE, 'ksiegowosc', 'magazynier', 'serwisant', 'odczyty'] },
  'owner.dashboard':   { label: 'Dashboard właściciela: wynik firmy, działy, należności, alerty', roles: ['administrator', 'wlasciciel'] },
  'customers.delete':  { label: 'Klienci: usuwanie bez historii i anonimizacja danych (RODO)', roles: MANAGERS },
  'finance.view':      { label: 'Finanse firmy: należności, zobowiązania, przepływy, raporty działów', roles: FINANCE },
  'employees.manage':  { label: 'Pracownicy: kartoteka, stawki, dostępność, obciążenie, czas pracy zespołu', roles: ['administrator', 'wlasciciel'] },
  'chat.use':          { label: 'Komunikator: wiadomości między pracownikami', roles: [...OFFICE, 'ksiegowosc', 'magazynier', 'pracownik', 'monter', 'serwisant', 'odczyty', 'ograniczony'] },
  'chat.broadcast':    { label: 'Komunikator: komunikat do wszystkich pracowników', roles: ['administrator', 'wlasciciel'] },
  'time.own':          { label: 'Ewidencja własnego czasu pracy', roles: [...OFFICE, 'ksiegowosc', 'magazynier', 'monter', 'serwisant', 'odczyty', 'pracownik'] },
  'field.own':         { label: 'Moje montaże: tylko przydzielone montaże, bez finansów', roles: ['monter', 'pracownik'] },
  'earnings.own':      { label: 'Moje zarobki: własne wykonane prace i stawki', roles: ['monter', 'serwisant'] },
  'service.manage':    { label: 'Zlecenia serwisowe: przyjmowanie, przydzielanie serwisantów, terminy', roles: OFFICE },
  'service.approve':   { label: 'Zatwierdzanie wykonanych zleceń serwisowych', roles: MANAGERS },
  'plans.manage':      { label: 'Plany miesięczne działów (cele: montaże, serwisy, odczyty)', roles: MANAGERS },
  'service.own':       { label: 'Moje serwisy: tylko zlecenia przypisane do serwisanta', roles: ['serwisant', 'monter', 'pracownik'] },
  'readings.manage':   { label: 'Odczyty: obiekty, klienci, terminy i rejestrowanie wykonania (bez finansów)', roles: [...OFFICE, 'odczyty'] },
  'readings.admin':    { label: 'Odczyty: domyślne wyprzedzenie przypomnień, cofanie wpisów', roles: MANAGERS },
  'stock.view':        { label: 'Magazyn: stany, ruchy, rezerwacje (podgląd)', roles: [...OFFICE, 'ksiegowosc', 'magazynier'] },
  'stock.manage':      { label: 'Magazyn: przyjęcia, wydania, przesunięcia, inwentaryzacja', roles: ['administrator', 'kierownik', 'magazynier'] },
  'purchases.manage':  { label: 'Zakupy: dostawcy i zamówienia zakupu', roles: ['administrator', 'wlasciciel', 'kierownik', 'magazynier'] },
  'insurance.manage':  { label: 'Ubezpieczenia: rejestr podpisanych polis i przypomnienia', roles: ['administrator', 'wlasciciel', 'uzytkownik', 'kierownik'] },
  'parts.sell':        { label: 'Sprzedaż części: zamówienia, sprzedaż, zwroty', roles: [...OFFICE, 'magazynier'] },
  'board.convene':     { label: 'Zwoływanie posiedzeń Zarządu AI', roles: ['administrator'] },
  'approvals.decide':  { label: 'Zatwierdzanie decyzji we Wnioskach', roles: ['administrator'] },
  'finance.cancel':    { label: 'Anulowanie wpisów finansowych (z powodem, wpis trafia do archiwum)', roles: ['administrator'] },
  'users.manage':      { label: 'Konta pracowników: zakładanie, role, dezaktywacja, reset hasła', roles: ['administrator'] },
  'ai.settings':       { label: 'Ustawienia Agentów AI i Zarządu AI', roles: ['administrator'] },
  'security.audit':    { label: 'Bezpieczeństwo, wyłącznik wszystkich agentów', roles: ['administrator', 'wlasciciel'] },
  'training.admin':    { label: 'Panel administratora platformy szkoleniowej', roles: ['administrator'] },
  'automations.manage': { label: 'Automatyzacje, dzienny raport zarządu, integracje (n8n, poczta)', roles: ['administrator'] }
};

const rolesOf = user => !user ? [] : [...new Set([user.role, ...(Array.isArray(user.extra_roles) ? user.extra_roles : [])].filter(Boolean))];
// Konto powiązane z pracownikiem oznaczonym jako Monter / Serwisant (np. właściciel, który sam jeździ na montaże) widzi własne przydziały
// bez względu na rolę: „Moje montaże” i „Moje serwisy” pokazują wyłącznie zlecenia tego pracownika.
const BY_FUNCTION = { 'field.own': ['is_monter'], 'service.own': ['is_serwisant'], 'earnings.own': ['is_monter', 'is_serwisant'] };
const can = (user, perm) => !!user && user.type !== 'agent' && !!PERMISSIONS[perm] && (rolesOf(user).some(r => PERMISSIONS[perm].roles.includes(r)) || (BY_FUNCTION[perm] || []).some(f => user[f]));
const permsOf = user => Object.keys(PERMISSIONS).filter(p => can(user, p));

// Middleware: 403 + wpis w audit_logs, gdy brak uprawnienia.
const requirePerm = perm => async (req, res, next) => {
  if (can(req.user, perm)) return next();
  try {
    await audit(req, 'odmowa_dostepu', { status: 'odmowa', resource: req.method + ' ' + req.originalUrl.split('?')[0], details: { uprawnienie: perm } });
  } catch (e) { console.error('audit', e); }
  res.status(403).json({ error: 'Brak uprawnień do tej operacji.' });
};

module.exports = { ROLES, ROLE_KEYS, ROLE_HELP, EXTRA_ROLES, PERMISSIONS, rolesOf, can, permsOf, requirePerm };
