'use strict';
// Co Asystent AI potrafi zrobić w aplikacji. Każde działanie = jedno żądanie do API MXT (lib/asystent/api.js).
// Zasady są tutaj, w kodzie, a nie w poleceniu dla modelu:
//  - perm: działanie widzi tylko osoba, która ma to uprawnienie; odrazu: wykonuje się bez pytania (drobne i odwracalne),
//    wszystko inne czeka na „Zatwierdź”; wazne: plan opiniuje Zarząd AI, a decyduje administrator.
//  - klik: w zleceniu dla Agenta AI (agent.js) też czeka na „Zatwierdź”; usuwanie, wysyłka i sprawy ważne czekają zawsze (naKlik).
//  - pola: 'Nazwa' (! = wymagane) : typ. Typy: data, miesiac, koniec_dnia, liczba, tak (samo „tak”), prawda (tak albo nie), a|b|c (jedna wartość),
//    +a|b|c (kilka wartości), @tabela (identyfikator), @tabela[] (lista), teksty (lista), json (lista obiektów), obiekt, dlugi (długi tekst), kod.
// Konta, uprawnienia, bezpieczeństwo, ustawienia i reszta aplikacji: akcje-pelne.js – tylko dla kont z pełnymi uprawnieniami.
const { pool } = require('../../db');
const { can } = require('../rbac');
const { SCOPE, METHOD, RESULT } = require('../readings');
const { full } = require('../bezp/dostep');

const D1 = 'podzielniki-i-montaze', D1P = '/dzial/podzielniki-i-montaze?tab=', UBP = '/dzial/ubezpieczenia?tab=';
const DEPT = 'podzielniki-i-montaze|ubezpieczenia';
const NAMES = {   // wartości z listy → tekst na karcie
  'podzielniki-i-montaze': 'Ciepłomierze i podzielniki', 'ubezpieczenia': 'Ubezpieczenia', w_toku: 'w toku', zakonczone: 'zakończone', osoba_prywatna: 'osoba prywatna', spoldzielnia: 'spółdzielnia', wspolnota: 'wspólnota',
  zarzadca: 'zarządca', klient_zagraniczny: 'klient zagraniczny', w_realizacji: 'w realizacji', zakonczony: 'zakończony', przychod: 'przychód', pelny: 'pełny', czesciowy: 'częściowy', przychodzaca: 'przychodząca', wychodzaca: 'wychodząca', wewnetrzna: 'wewnętrzna',
  razem: 'wszyscy razem', rowno: 'po równo na osobę', zastap: 'ustaw wskazane osoby', dodaj: 'dopisz wskazane osoby', bez_zmian: 'bez zmian', PRZ: 'Przyjęcie od zleceniodawcy', WYD: 'Wydanie pracownikowi', ZWR: 'Zwrot od pracownika', ZUZ: 'Zużycie (zamontowano)', ZWZ: 'Zwrot do zleceniodawcy'
};
const REF = {   // tabela → nazwa rekordu na karcie (i sprawdzenie, że istnieje)
  users: `coalesce(nullif(full_name, ''), login) FROM users x WHERE is_active AND`, customers: 'name FROM customers x WHERE', installers: 'name FROM installers x WHERE is_active AND',
  buildings: `concat_ws(', ', name, address, city) FROM buildings x WHERE`, projects: `concat_ws(' – ', number, title) FROM projects x WHERE`, tasks: 'title FROM tasks x WHERE',
  installations: `x.number || coalesce(' – ' || coalesce(nullif(x.site_name, ''), (SELECT concat_ws(', ', b.name, b.address) FROM buildings b WHERE b.id = x.building_id)), '') FROM installations x WHERE`,
  service_orders: `concat_ws(' – ', number, nullif(client_name, ''), nullif(address, '')) FROM service_orders x WHERE`, reading_schedules: `(SELECT concat_ws(', ', b.name, b.address) FROM buildings b WHERE b.id = x.building_id) FROM reading_schedules x WHERE`,
  policies: `concat_ws(' – ', number, insurer) FROM policies x WHERE`, finance: `concat_ws(' – ', nullif(invoice_no, ''), nullif(counterparty, ''), amount || ' ' || currency) FROM finance x WHERE`, complaints: `concat_ws(' – ', number, title) FROM complaints x WHERE`,
  chat_rooms: 'name FROM chat_rooms x WHERE', offers: `concat_ws(' – ', number, title) FROM offers x WHERE`, stock_items: `concat_ws(' – ', sku, name) FROM stock_items x WHERE`, warehouses: 'name FROM warehouses x WHERE', suppliers: 'name FROM suppliers x WHERE',
  absences: `coalesce((SELECT coalesce(nullif(u.full_name, ''), u.login) FROM users u WHERE u.id = x.user_id) || ' ', '') || date_from || ' – ' || date_to FROM absences x WHERE`,
  // tylko w akcje-pelne.js
  konta: `coalesce(nullif(full_name, ''), login) || ' (' || login || ')' FROM users x WHERE`, pracownicy: 'name FROM installers x WHERE',
  wykonawcy: `x.name FROM (SELECT id, name FROM installers UNION ALL SELECT u.id, coalesce(nullif(u.full_name, ''), u.login) FROM users u) x WHERE`,
  approvals: `title || coalesce(' – ' || amount || ' ' || currency, '') FROM approvals x WHERE operation_type <> 'asystent.plan' AND`, approval_rules: `concat_ws(' – ', operation_type, nullif(description, '')) FROM approval_rules x WHERE`,
  access_roles: 'name FROM access_roles x WHERE', sessions: `concat_ws(' – ', (SELECT coalesce(nullif(u.full_name, ''), u.login) FROM users u WHERE u.id = x.user_id), label, ip) FROM sessions x WHERE`,
  user_devices: `concat_ws(' – ', (SELECT coalesce(nullif(u.full_name, ''), u.login) FROM users u WHERE u.id = x.user_id), label) FROM user_devices x WHERE`, security_alerts: 'title FROM security_alerts x WHERE',
  export_requests: `label || ' – wierszy: ' || rows || ', prosi ' || (SELECT coalesce(nullif(u.full_name, ''), u.login) FROM users u WHERE u.id = x.user_id) FROM export_requests x WHERE`, deleted_records: `table_name || ': ' || label FROM deleted_records x WHERE`,
  backups: `'kopia z ' || to_char(started_at AT TIME ZONE 'Europe/Warsaw', 'DD.MM.YYYY HH24:MI') FROM backups x WHERE`,
  communications: `concat_ws(' – ', nullif(email_from, ''), nullif(subject, '')) FROM communications x WHERE`, units: `'lok. ' || number || coalesce(', ' || (SELECT concat_ws(', ', b.name, b.address) FROM buildings b WHERE b.id = x.building_id), '') FROM units x WHERE`,
  devices: `concat_ws(' ', type, serial_no, model) FROM devices x WHERE`, crews: 'name FROM crews x WHERE', equipment: `concat_ws(' – ', name, nullif(serial_no, '')) FROM equipment x WHERE`,
  work_orders: `concat_ws(' – ', x.number, x.object_name) FROM work_orders x WHERE`, budynki_zrobione: `building || ', ' || work_date FROM installation_buildings_done x WHERE cancelled_at IS NULL AND`,
  prace: `x.n FROM (SELECT w.id, concat_ws(' – ', w.number, w.object_name) AS n FROM work_orders w UNION ALL SELECT d.id, i.number || ' – ' || d.building FROM installation_buildings_done d JOIN installations i ON i.id = d.installation_id WHERE d.cancelled_at IS NULL
    UNION ALL SELECT r.id, 'odczyt ' || r.done_at || coalesce(' – ' || (SELECT concat_ws(', ', b.name, b.address) FROM reading_schedules s JOIN buildings b ON b.id = s.building_id WHERE s.id = r.schedule_id), '') FROM readings r WHERE r.id NOT IN (SELECT id FROM work_orders) UNION ALL SELECT id, title FROM tasks UNION ALL SELECT id, concat_ws(' – ', number, title) FROM projects) x WHERE`,
  inne_prace: `x.n FROM (SELECT (value->>'id')::uuid AS id, concat_ws(' – ', value->>'nazwa', value->>'data', (value->>'ilosc') || ' × ' || (value->>'stawka') || ' zł') AS n FROM system_settings WHERE key LIKE 'zarobki.praca:%') x WHERE`,
  policy_reminders: `(SELECT concat_ws(' – ', p.number, p.insurer) FROM policies p WHERE p.id = x.policy_id) || ', koniec ' || x.end_date FROM policy_reminders x WHERE`,
  cm_items: `concat_ws(' – ', symbol, name) FROM cm_items x WHERE`, cm_docs: `concat_ws(' – ', kind, number) FROM cm_docs x WHERE`, stock_docs: `concat_ws(' – ', kind, number) FROM stock_docs x WHERE`,
  stock_reservations: `(SELECT i.name FROM stock_items i WHERE i.id = x.item_id) || ', ilość ' || qty FROM stock_reservations x WHERE`, purchase_orders: `number || coalesce(' – ' || (SELECT s.name FROM suppliers s WHERE s.id = x.supplier_id), '') FROM purchase_orders x WHERE`,
  zobowiazania: `x.n FROM (SELECT id, concat_ws(' – ', number, nullif(invoice_no, ''), total_value || ' zł') AS n FROM stock_docs UNION ALL SELECT id, concat_ws(' – ', nullif(invoice_no, ''), nullif(counterparty, ''), amount || ' ' || currency) FROM finance) x WHERE`,
  documents: `title FROM documents x WHERE kind IN ('wiedza', 'procedura') AND`, courses: 'title FROM courses x WHERE', modules: 'title FROM modules x WHERE', lessons: 'title FROM lessons x WHERE', quizzes: 'title FROM quizzes x WHERE',
  board_meetings: 'topic FROM board_meetings x WHERE', agents: 'name FROM agents x WHERE', agent_runs: `agent_id || ', ' || to_char(created_at AT TIME ZONE 'Europe/Warsaw', 'DD.MM.YYYY HH24:MI') FROM agent_runs x WHERE`,
  automations: 'name FROM automations x WHERE', integration_tokens: `name || ' (' || token_hint || ')' FROM integration_tokens x WHERE`, jobs: `kind || coalesce(' – ' || left(last_error, 80), '') FROM jobs x WHERE`,
  phone_calls: `to_char(started_at AT TIME ZONE 'Europe/Warsaw', 'DD.MM.YYYY HH24:MI') || coalesce(' – ' || nullif(caller_phone, ''), '') FROM phone_calls x WHERE`, phone_requests: `concat_ws(' – ', kind, nullif(caller_name, ''), nullif(address, '')) FROM phone_requests x WHERE`,
  user_views: 'name FROM user_views x WHERE', time_entries: `work_date || ', ' || hours || ' godz.' FROM time_entries x WHERE`
};
const KLUCZ = { agents: 'text', security_alerts: 'bigint', jobs: 'bigint' }, WZOR = { text: /^[a-z0-9_-]{1,60}$/i, bigint: /^\d{1,15}$/ };   // tabele bez identyfikatora uuid

const A = {
  // ---------- zadania, wnioski, komunikacja ----------
  'zadanie.dodaj': { perm: 'tasks.use', nazwa: 'Nowe zadanie', url: 'tasks', odrazu: true, link: '/zadania', pola: { title: 'Tytuł!', description: 'Opis', due_date: 'Termin:data', priority: 'Priorytet:niski|normalny|wysoki|pilny', assignee_id: 'Dla kogo:@users', department_id: 'Dział:' + DEPT, praca_typ: 'Rodzaj zlecenia (liczy się do zarobków):montaz|serwis|odczyt|inne', praca_ilosc: 'Ilość:liczba', praca_stawka: 'Stawka zł, tylko administrator; puste = stawka z konta:liczba', praca_klient: 'Zlecający (do protokołu):@customers', praca_miejsce: 'Miejsce wykonania', praca_przychod: 'Przychód ze zlecenia zł, tylko administrator:liczba' } },
  'zadanie.zmien': { perm: 'tasks.use', nazwa: 'Zmiana zadania', url: 'tasks/{id}', metoda: 'PATCH', odrazu: true, link: '/zadania', pola: { id: 'Zadanie!:@tasks', status: 'Status:nowe|w_toku|zakonczone|anulowane', due_date: 'Termin:data', priority: 'Priorytet:niski|normalny|wysoki|pilny', assignee_id: 'Dla kogo:@users', title: 'Tytuł', description: 'Opis', praca_typ: 'Rodzaj zlecenia (liczy się do zarobków):montaz|serwis|odczyt|inne', praca_ilosc: 'Ilość:liczba', praca_stawka: 'Stawka zł, tylko administrator; puste = stawka z konta:liczba', praca_klient: 'Zlecający (do protokołu):@customers', praca_miejsce: 'Miejsce wykonania', praca_przychod: 'Przychód ze zlecenia zł, tylko administrator:liczba', wykonano: 'Co zostało zrobione (do protokołu)' } },
  'zadanie.usun': { perm: 'tasks.use', nazwa: 'Usunięcie zadania', url: 'tasks/{id}', metoda: 'DELETE', link: '/zadania', pola: { id: 'Zadanie!:@tasks' } },
  'wniosek.zloz': { perm: 'approvals.request', nazwa: 'Wniosek do administratora', url: 'approvals', stale: { operation_type: 'wniosek' }, link: '/akceptacje', pola: { title: 'Tytuł!', description: 'Uzasadnienie', amount: 'Kwota (zł):liczba', priority: 'Priorytet:normalny|pilny' } },
  // szyfr: wiadomość wysyła przeglądarka osoby zatwierdzającej, zaszyfrowaną end-to-end – serwer jej nie wyśle (lib/asystent/plany.js).
  'wiadomosc.wyslij': { perm: 'chat.use', nazwa: 'Wiadomość do pracownika', url: 'czat/osoba/{user_id}', szyfr: true, link: '/komunikacja', pola: { user_id: 'Do kogo!:@users', body: 'Treść!' } },
  'wiadomosc.grupa': { perm: 'chat.use', nazwa: 'Wiadomość w grupie', url: 'czat/rozmowa/{room_id}', szyfr: true, link: '/komunikacja', pola: { room_id: 'Grupa!:@chat_rooms', body: 'Treść!' } },
  'komunikat.wyslij': { perm: 'chat.broadcast', nazwa: 'Komunikat do wszystkich pracowników', url: 'czat/ogloszenia', szyfr: true, link: '/komunikacja?k=1', pola: { body: 'Treść!' } },
  // ---------- klienci ----------
  'klient.dodaj': { perm: 'tasks.use', nazwa: 'Nowy klient', url: 'klienci', link: '/crm', pola: { name: 'Nazwa!', kind: 'Rodzaj!:osoba_prywatna|firma|wspolnota|spoldzielnia|zarzadca|klient_zagraniczny|inny', tax_id: 'NIP', address: 'Adres', email: 'E-mail', phone: 'Telefon', notes: 'Notatki' } },
  'klient.zmien': { perm: 'tasks.use', nazwa: 'Zmiana danych klienta', url: 'klienci/{id}', metoda: 'PATCH', link: '/crm', pola: { id: 'Klient!:@customers', name: 'Nazwa', tax_id: 'NIP', address: 'Adres', email: 'E-mail', phone: 'Telefon', notes: 'Notatki' } },
  'klient.notatka': { perm: 'tasks.use', nazwa: 'Wpis w historii klienta', url: 'klienci/{id}/komunikacja', link: '/crm', pola: { id: 'Klient!:@customers', channel: 'Rodzaj!:telefon|spotkanie|notatka|email', direction: 'Kierunek:przychodzaca|wychodzaca|wewnetrzna', subject: 'Temat!', body: 'Treść' } },
  'klient.email': { perm: 'tasks.use', nazwa: 'E-mail do klienta', url: 'komunikacja/email', wazne: true, link: '/komunikacja', pola: { customer_id: 'Klient!:@customers', to: 'Adres e-mail', subject: 'Temat!', body: 'Treść!' } },
  'klient.archiwizuj': { perm: 'tasks.use', nazwa: 'Przeniesienie klienta do archiwum', url: 'klienci/{id}/archiwizuj', link: '/crm', pola: { id: 'Klient!:@customers' } },
  'klient.usun': { perm: 'users.manage', nazwa: 'Usunięcie klienta', url: 'klienci/{id}', metoda: 'DELETE', wazne: true, link: '/crm', pola: { id: 'Klient!:@customers' } },
  // ---------- projekty i montaże ----------
  'budynek.dodaj': { perm: 'tasks.use', nazwa: 'Nowy budynek', url: 'd1/budynki', link: D1P + 'budynki', pola: { name: 'Nazwa!', address: 'Adres!', city: 'Miasto', postal_code: 'Kod', customer_id: 'Klient:@customers', units_count: 'Lokale:liczba', notes: 'Uwagi' } },
  'projekt.dodaj': { perm: 'tasks.use', nazwa: 'Nowy projekt', url: 'd1/kontrakty', wazne: true, link: D1P + 'projekty', pola: { customer_id: 'Zleceniodawca!:@customers', title: 'Nazwa!', value_net: 'Wartość netto (zł):liczba', start_date: 'Od:data', end_date: 'Do:data', notes: 'Notatki' } },
  'projekt.zmien': { perm: 'tasks.use', nazwa: 'Zmiana projektu', url: 'd1/kontrakty/{id}', metoda: 'PATCH', wazne: d => d.value_net !== undefined || ['anulowany', 'rozliczony'].includes(d.status), link: D1P + 'projekty', pola: { id: 'Projekt!:@projects', title: 'Nazwa', value_net: 'Wartość netto (zł):liczba', status: 'Status:oferta|w_realizacji|zakonczony|rozliczony|anulowany', end_date: 'Do:data', notes: 'Notatki' } },
  'projekt.notatka': { perm: 'tasks.use', nazwa: 'Notatka w projekcie', url: 'd1/projekty/{id}/notatka', link: D1P + 'projekty', pola: { id: 'Projekt!:@projects', text: 'Treść!' } },
  'projekt.osoba': { perm: 'tasks.use', nazwa: 'Osoba w zespole projektu', url: 'd1/projekty/{id}/zespol', link: D1P + 'projekty', pola: { id: 'Projekt!:@projects', user_id: 'Osoba!:@users', role: 'Rola' } },
  'montaz.dodaj': { perm: 'tasks.use', nazwa: 'Nowy montaż', url: 'd1/montaze', link: D1P + 'harmonogram', pola: { customer_id: 'Zleceniodawca!:@customers', site_name: 'Osiedle / obiekt!', addresses: 'Adresy budynków', buildings_count: 'Budynki:liczba', planned_date: 'Od!:data', planned_end: 'Do:data', worker_ids: 'Pracownicy:@installers[]', project_id: 'Projekt:@projects', scope: 'Zakres', devices_planned: 'Urządzenia:liczba', notes: 'Uwagi' } },
  'montaz.zmien': { perm: 'tasks.use', nazwa: 'Zmiana montażu', url: 'd1/montaze/{id}', metoda: 'PATCH', link: D1P + 'harmonogram', pola: { id: 'Montaż!:@installations', planned_date: 'Od:data', planned_end: 'Do:data', status: 'Status:zaplanowany|w_toku|wykonany|anulowany', worker_ids: 'Pracownicy:@installers[]', project_id: 'Projekt:@projects', scope: 'Zakres', devices_planned: 'Urządzenia:liczba', notes: 'Uwagi' } },
  'montaz.usun': { perm: 'tasks.use', nazwa: 'Usunięcie montażu', url: 'd1/montaze/{id}', metoda: 'DELETE', wazne: true, link: D1P + 'harmonogram', pola: { id: 'Montaż!:@installations' } },
  'montaz.planuj': { perm: 'tasks.use', nazwa: 'Przydział ludzi i terminów', opis: 'wiele montaży naraz: kto i kiedy; terminy tylko w dni robocze', url: 'd1/montaze/zbiorczo', budowa: 'planuj', link: D1P + 'harmonogram',
    pola: { ids: 'Montaże!:@installations[]', pracownicy: 'Przydział!:zastap|dodaj|bez_zmian', worker_ids: 'Pracownicy:@installers[]', podzial: 'Podział:razem|rowno', start: 'Od dnia:data', dziennie: 'Montaży dziennie:liczba', soboty: 'Także soboty:tak' } },
  'harmonogram.zapisz': { perm: 'tasks.use', nazwa: 'Montaże z dokumentu', opis: 'zapisuje CAŁY wczytany harmonogram / umowę / arkusz (dokument_id z wczytaj_dokument) i od razu przydziela ludzi. Nie przepisuj budynków ręcznie', budowa: 'harmonogram', link: D1P + 'harmonogram',
    pola: { dokument_id: 'Dokument!', project_id: 'Istniejący projekt:@projects', nowy_projekt: 'Nazwa nowego projektu', value_net: 'Wartość projektu netto (zł):liczba', zleceniodawca_id: 'Zleceniodawca:@customers', miasto: 'Miasto (gdy brak w dokumencie)', worker_ids: 'Pracownicy:@installers[]', podzial: 'Podział:razem|rowno', start: 'Rozłóż od dnia (puste = terminy z dokumentu):data', dziennie: 'Montaży dziennie:liczba', soboty: 'Także soboty:tak', pomin: 'Numery pozycji do pominięcia:json' } },
  'montaz.zakoncz_budynek': { perm: 'field.own', nazwa: 'Zakończony budynek', url: 'moje/montaze/{id}/budynki', link: '/moje-montaze', pola: { id: 'Montaż!:@installations', building: 'Budynek (adres)!', work_date: 'Dzień!:data', devices_count: 'Zamontowane urządzenia:liczba', notes: 'Uwagi' } },
  // ---------- serwisy, odczyty, reklamacje ----------
  'serwis.dodaj': { perm: 'service.manage', nazwa: 'Nowe zlecenie serwisowe', url: 'serwisy', link: D1P + 'serwisy', pola: { description: 'Opis usterki!', client_name: 'Klient', address: 'Adres', city: 'Miasto', unit: 'Lokal', contact_name: 'Kontakt', contact_phone: 'Telefon', priority: 'Priorytet:niski|normalny|wysoki|pilny', due_date: 'Zrobić do:data', customer_id: 'Klient z CRM:@customers', building_id: 'Budynek:@buildings', complaint_id: 'Reklamacja:@complaints', worker_id: 'Serwisant:@installers', planned_date: 'Termin wizyty:data' } },
  'serwis.przydziel': { perm: 'service.manage', nazwa: 'Przydział serwisu', url: 'serwisy/{id}/przydziel', link: D1P + 'serwisy', pola: { id: 'Serwis!:@service_orders', worker_id: 'Serwisant!:@installers', planned_date: 'Termin wizyty:data' } },
  'serwis.termin': { perm: 'service.manage', nazwa: 'Termin wizyty serwisowej', url: 'serwisy/{id}/termin', link: D1P + 'serwisy', pola: { id: 'Serwis!:@service_orders', planned_date: 'Termin wizyty!:data' } },
  'serwis.zatwierdz': { perm: 'service.approve', nazwa: 'Zatwierdzenie wykonanego serwisu', url: 'serwisy/{id}/zatwierdz', link: D1P + 'serwisy', pola: { id: 'Serwis!:@service_orders', notatka: 'Notatka' } },
  'serwis.anuluj': { perm: 'service.manage', nazwa: 'Anulowanie serwisu', url: 'serwisy/{id}/anuluj', link: D1P + 'serwisy', pola: { id: 'Serwis!:@service_orders', powod: 'Powód!' } },
  'odczyt.dodaj': { perm: 'readings.manage', nazwa: 'Obiekt w planie odczytów', url: 'odczyty', link: D1P + 'odczyty', pola: { building_id: 'Budynek!:@buildings', customer_id: 'Klient:@customers', scope: 'Zakres:' + Object.keys(SCOPE).join('|'), method: 'Sposób:' + Object.keys(METHOD).join('|'), cycle_months: 'Co ile miesięcy:liczba', next_due: 'Kolejny termin!:data', assigned_to: 'Odpowiada:@users', contact: 'Kontakt', notes: 'Uwagi' } },
  'odczyt.wykonano': { perm: 'readings.manage', nazwa: 'Wykonany odczyt', url: 'odczyty/{id}/wykonano', link: D1P + 'odczyty', pola: { id: 'Obiekt!:@reading_schedules', done_at: 'Dzień:data', result: 'Wynik:' + Object.keys(RESULT).join('|'), notes: 'Uwagi' } },
  'reklamacja.dodaj': { perm: 'tasks.use', nazwa: 'Nowa reklamacja', url: 'reklamacje', stale: { department_id: D1 }, link: D1P + 'reklamacje', pola: { title: 'Tytuł!', description: 'Opis', customer_id: 'Klient:@customers', building_id: 'Budynek:@buildings', installation_id: 'Montaż:@installations', serial_no: 'Numer urządzenia', reported_at: 'Zgłoszono:data' } },
  // ---------- ubezpieczenia ----------
  'polisa.dodaj': { perm: 'insurance.manage', nazwa: 'Nowa polisa', url: 'polisy', link: UBP + 'polisy', pola: { customer_id: 'Klient!:@customers', number: 'Numer polisy!', insurer: 'Towarzystwo!', insurance_type: 'Rodzaj ubezpieczenia!', signed_at: 'Podpisana!:data', start_date: 'Ochrona od!:data', end_date: 'Ochrona do!:data', total_amount: 'Składka (zł)!:liczba', margin_pct: 'Marża (%)!:liczba', description: 'Opis', notes: 'Uwagi' } },
  // ---------- finanse ----------
  'finanse.dodaj': { perm: 'finance.view', nazwa: 'Wpis finansowy', url: 'finanse', stale: { department_id: D1 }, wazne: d => Number(d.amount) >= 5000, link: '/finanse', pola: { kind: 'Rodzaj!:przychod|koszt', amount: 'Kwota netto!:liczba', currency: 'Waluta', entry_date: 'Data:data', invoice_no: 'Numer faktury', counterparty: 'Kontrahent', counterparty_tax_id: 'NIP', amount_gross: 'Brutto:liczba', due_date: 'Termin płatności:data', category: 'Kategoria', description: 'Opis', customer_id: 'Klient:@customers', project_id: 'Projekt:@projects' } },
  'faktura.zapisz': { perm: 'finance.view', nazwa: 'Faktura z dokumentu', opis: 'zapisuje wczytaną fakturę (dokument_id z wczytaj_dokument); podaj tylko pola, które mają być inne niż w dokumencie', budowa: 'faktura', link: D1P + 'faktury', pola: { dokument_id: 'Dokument!', kind: 'Rodzaj:przychod|koszt', project_id: 'Projekt:@projects', customer_id: 'Klient:@customers', category: 'Kategoria', description: 'Opis' } },
  'finanse.zaplacono': { perm: 'finance.view', nazwa: 'Faktura zapłacona', url: 'finanse/{id}/zaplacono', klik: true, link: '/finanse', pola: { id: 'Faktura!:@finance', paid_at: 'Zapłacono:data' } },
  'finanse.anuluj': { perm: 'finance.cancel', nazwa: 'Anulowanie wpisu finansowego', url: 'finanse/{id}/anuluj', wazne: true, link: '/finanse', pola: { id: 'Wpis!:@finance', powod: 'Powód!' } },
  'oferta.dodaj': { perm: 'tasks.use', nazwa: 'Szkic oferty', opis: 'wysłanie do klienta wymaga osobnej akceptacji w Ofertach', url: 'oferty', stale: { department_id: D1 }, link: D1P + 'oferty', pola: { customer_id: 'Klient!:@customers', title: 'Temat!', items: 'Pozycje! [{nazwa, ilosc, jm, koszt_pln, cena}]:json', margin_pct: 'Marża (%):liczba', discount_pct: 'Rabat (%):liczba', valid_until: 'Ważna do:data', terms: 'Warunki' } },
  // ---------- magazyny ----------
  'material.zleceniodawca': { perm: 'stock.manage', nazwa: 'Nowy zleceniodawca w Magazynie', url: 'd1/mp/zleceniodawcy', link: D1P + 'magazyn', pola: { customer_id: 'Klient!:@customers' } },
  'material.przyjmij': { perm: 'stock.manage', nazwa: 'Przyjęcie towaru z dokumentu', opis: 'przyjmuje wszystkie pozycje wczytanego WZ (dokument_id z wczytaj_dokument) do magazynu projektu', budowa: 'towar', link: D1P + 'magazyn', pola: { dokument_id: 'Dokument!', project_id: 'Projekt!:@projects', note: 'Uwagi' } },
  'material.dokument': { perm: 'stock.manage', nazwa: 'Dokument w Magazynie', url: 'd1/mp/dokumenty', link: D1P + 'magazyn', pola: { kind: 'Rodzaj!:PRZ|WYD|ZWR|ZUZ|ZWZ', project_id: 'Projekt!:@projects', installer_id: 'Pracownik:@installers', doc_date: 'Data:data', ext_no: 'Numer obcy', note: 'Uwagi', lines: 'Pozycje [{item_id, qty}] (item_id ze źródła material_pozycje):json', new_items: 'Nowe pozycje [{symbol, name, unit, qty}], tylko PRZ:json' } },
  'zakup.szkic': { perm: 'purchases.manage', nazwa: 'Szkic zamówienia u dostawcy', url: 'zakupy', wazne: true, link: '/magazyn?tab=zakupy', pola: { supplier_id: 'Dostawca!:@suppliers', expected_date: 'Dostawa:data', note: 'Uwagi', lines: 'Pozycje! [{item_id, qty, unit_price}]:json' } },
  // ---------- pracownicy ----------
  'nieobecnosc.dodaj': { perm: 'employees.manage', nazwa: 'Nieobecność pracownika', url: 'nieobecnosci', link: '/pracownicy?tab=nieobecnosci', pola: { user_id: 'Osoba!:@users', kind: 'Rodzaj!:urlop|l4|szkolenie|delegacja|inne', date_from: 'Od!:data', date_to: 'Do!:data', note: 'Uwagi' } },
  'czas.dodaj': { perm: 'time.own', nazwa: 'Czas pracy', url: 'czas', stale: { related_type: 'inne' }, link: '/pracownicy?tab=czas', pola: { work_date: 'Dzień!:data', hours: 'Godziny!:liczba', project_id: 'Projekt:@projects', note: 'Opis' } }
};
const PODSTAWOWE = Object.keys(A);
Object.assign(A, require('./akcje-pelne').PELNE);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, STEP = /^\{\{\s*(\d{1,2})\.(id|ids)\s*\}\}$/;
const parse = spec => { const i = spec.lastIndexOf(':'), typ = i > 0 ? spec.slice(i + 1) : 'tekst', l = i > 0 ? spec.slice(0, i) : spec; return { label: l.replace('!', ''), req: l.includes('!'), typ }; };
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const plDate = s => s.split('-').reverse().join('.');
// Zagnieżdżone dane zawsze w całości na karcie: nic, co zostanie wysłane, nie może być ukryte.
const WIDAC = /^(item_id|symbol|name|nazwa|qty|ilosc|unit|jm|cena|unit_price)$/;
const pary = (o, bez) => Object.entries(o).filter(([k, v]) => v != null && v !== '' && !(bez && bez.test(k))).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.map(x => x && typeof x === 'object' ? `(${pary(x)})` : x).join('; ') : typeof v === 'object' ? `(${pary(v)})` : v === true ? 'tak' : v === false ? 'nie' : v}`).join(', ');
const short = (s, n = 600) => s.length > n ? s.slice(0, n) + '…' : s;
const plNum = n => Number(n).toLocaleString('pl-PL', { maximumFractionDigits: 2 });

const wolno = (user, a) => !!a && (a.pelny ? full(user) : can(user, a.perm));
const available = user => Object.keys(A).filter(k => wolno(user, A[k]));
// Opis działań dla modelu (tylko te, do których osoba ma uprawnienia).
const pole = ([f, s]) => { const p = parse(s); return `${f}${p.req ? '*' : ''} ${p.typ === 'tekst' ? '' : `<${p.typ.replace('@', 'id: ')}> `}(${p.label})`; };
const opisz = k => { const a = A[k]; return `- ${k}: ${a.nazwa}${a.opis ? ` (${a.opis})` : ''}${a.odrazu ? ' [wykonuje się od razu]' : ''}. Pola: ${Object.entries(a.pola).map(pole).join('; ') || 'brak'}`; };
// Podstawowe działania z polami; pozostałe (pełne uprawnienia) tylko z nazwy – pola podaje narzędzie opis_dzialan.
const catalogText = user => {
  const l = available(user), p = l.filter(k => A[k].pelny);
  return l.filter(k => !A[k].pelny).map(opisz).join('\n') + (p.length ? `\n\nPOZOSTAŁE DZIAŁANIA (przed użyciem sprawdź pola narzędziem opis_dzialan):\n${p.map(k => `- ${k}: ${A[k].nazwa}`).join('\n')}` : '');
};
function details(user, list) {
  const want = (Array.isArray(list) ? list : [list]).map(String).slice(0, 25), out = want.map(k => wolno(user, A[k]) ? opisz(k) : `- ${k}: nie ma takiego działania albo ta osoba nie ma do niego uprawnień`);
  return out.join('\n');
}

async function refNames(table, ids) {
  const want = [...new Set(ids)];
  const rows = (await pool.query(`SELECT x.id::text AS id, ${REF[table]} x.id = ANY($1::${KLUCZ[table] || 'uuid'}[])`, [want])).rows;
  const m = new Map(rows.map(r => [r.id, Object.values(r)[1] || 'bez nazwy']));
  const miss = want.find(i => !m.has(i));
  if (miss) throw new Error(`Nie ma takiego rekordu (${table}: ${miss}). Identyfikatory bierz z pobierz_dane.`);
  return m;
}
// Sprawdzenie danych kroku i czytelny opis na kartę – z bazy, a nie ze słów modelu. n – numer kroku (odwołania tylko do wcześniejszych).
async function check(user, key, input, n) {
  const a = A[key];
  if (!wolno(user, a)) throw new Error(`Działanie „${key}” nie istnieje albo ta osoba nie ma do niego uprawnień.`);
  const d = {}, opis = [];
  for (const k of Object.keys(input || {})) if (!a.pola[k]) throw new Error(`${key}: nieznane pole „${k}”. Dostępne: ${Object.keys(a.pola).join(', ')}.`);
  for (const [k, spec] of Object.entries(a.pola)) {
    const p = parse(spec); let v = input ? input[k] : undefined, text;
    if (v === '' || v == null || (Array.isArray(v) && !v.length)) { if (p.req) throw new Error(`${key}: brakuje pola „${k}” (${p.label}).`); continue; }
    const wrong = what => { throw new Error(`${key}: pole „${k}” (${p.label}) – ${what}.`); };
    if (p.typ[0] === '@') {
      const many = p.typ.endsWith('[]'), table = p.typ.slice(1).replace('[]', ''), ref = !Array.isArray(v) && String(v).match(STEP);
      if (ref) { if (+ref[1] >= n || +ref[1] < 1) wrong('odwołanie tylko do wcześniejszego kroku'); d[k] = `{{${+ref[1]}.${many ? 'ids' : 'id'}}}`; opis.push([p.label, `z kroku ${+ref[1]}`]); continue; }
      const ids = (many ? (Array.isArray(v) ? v : [v]) : [v]).map(String);
      if (ids.some(i => !(WZOR[KLUCZ[table]] || UUID).test(i))) wrong('potrzebny identyfikator z pobierz_dane');
      if (ids.length > 300) wrong('najwyżej 300 pozycji');
      const m = await refNames(table, ids);
      d[k] = many ? [...new Set(ids)] : ids[0]; text = ids.length > 12 ? `${ids.length} pozycji` : ids.map(i => m.get(i)).join(', ');
    } else if (p.typ === 'data' || p.typ === 'koniec_dnia') { v = String(v); if (!isDate(v)) wrong('data w formacie RRRR-MM-DD'); d[k] = p.typ === 'data' ? v : v + 'T21:59:59Z'; text = plDate(v); }
    else if (p.typ === 'liczba') { v = Number(v); if (!Number.isFinite(v)) wrong('potrzebna liczba'); d[k] = v; text = plNum(v); }
    else if (p.typ === 'miesiac') { v = String(v); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) wrong('miesiąc w formacie RRRR-MM'); d[k] = v; text = v.split('-').reverse().join('.'); }
    else if (p.typ === 'prawda') { const t = ['true', 'tak'].includes(String(v)); if (!t && !['false', 'nie'].includes(String(v))) wrong('potrzebne true albo false'); d[k] = t; text = t ? 'tak' : 'nie'; }
    else if (p.typ === 'teksty') { v = (Array.isArray(v) ? v : String(v).split(/[\n,;]+/)).map(x => String(x).trim().slice(0, 200)).filter(Boolean); if (v.length > 1000) wrong('najwyżej 1000 pozycji'); d[k] = v; text = short(v.join(', '), 3000); }
    else if (p.typ === 'kod') { v = String(v); if (!/^[\w+=.-]{1,100}$/.test(v)) wrong('nieprawidłowe oznaczenie'); d[k] = v; text = v; }
    else if (p.typ === 'dlugi') { d[k] = String(v).trim().slice(0, 100000); text = short(d[k], 3000); }
    else if (p.typ === 'obiekt') {
      if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { wrong('potrzebny obiekt'); } }
      if (!v || typeof v !== 'object' || Array.isArray(v)) wrong('potrzebny obiekt');
      d[k] = v; text = short(pary(v), 3000);
    } else if (p.typ[0] === '+') { v = (Array.isArray(v) ? v : [v]).map(String); const z = v.find(x => !p.typ.slice(1).split('|').includes(x)); if (z !== undefined) wrong(`nieznana wartość „${z}”, dozwolone: ${p.typ.slice(1).replace(/\|/g, ', ')}`); d[k] = [...new Set(v)]; text = d[k].map(x => NAMES[x] || x).join(', '); }
    else if (p.typ === 'tak') { d[k] = v === true || v === 'true' || v === 'tak'; if (!d[k]) continue; text = 'tak'; }
    else if (p.typ === 'json') {
      if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { wrong('potrzebna lista'); } }
      if (!Array.isArray(v) || v.length > 300) wrong('potrzebna lista (do 300 pozycji)');
      d[k] = v;
      const items = v.filter(x => x && UUID.test(String(x.item_id || ''))).map(x => x.item_id), nm = new Map();
      if (items.length) for (const r of (await pool.query(`SELECT id, concat_ws(' – ', symbol, name) AS n FROM cm_items WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, concat_ws(' – ', sku, name) FROM stock_items WHERE id = ANY($1::uuid[])`, [items])).rows) nm.set(r.id, r.n);
      if (items.some(i => !nm.has(i))) wrong('nieznana pozycja magazynu');
      text = short(v.map(x => typeof x !== 'object' || !x ? String(x) : [nm.get(x.item_id) || [x.symbol, x.name || x.nazwa].filter(Boolean).join(' – '), [x.qty ?? x.ilosc, x.unit || x.jm].filter(y => y != null && y !== '').join(' '), x.cena ?? x.unit_price ? `po ${plNum(x.cena ?? x.unit_price)} zł` : '', pary(x, WIDAC)].filter(Boolean).join(', ')).join('\n'), 3000);
    } else if (p.typ === 'tekst') { d[k] = String(v).trim().slice(0, 8000); text = short(d[k]); }
    else { v = String(v); if (!p.typ.split('|').includes(v)) wrong(`dozwolone wartości: ${p.typ.replace(/\|/g, ', ')}`); d[k] = v; text = NAMES[v] || v.replace(/_/g, ' '); }
    opis.push([p.label.replace(/ \[.*/, ''), text]);
  }
  return { a, d, opis };
}
const important = (a, d) => typeof a.wazne === 'function' ? !!a.wazne(d) : !!a.wazne;

// Co w zleceniu dla Agenta AI czeka na „Zatwierdź”, mimo że polecenie wydała osoba z pełnymi uprawnieniami.
const naKlik = (a, d) => !!(a.haslo || a.szyfr || a.metoda === 'DELETE' || important(a, d) || (typeof a.klik === 'function' ? a.klik(d) : a.klik));
const wartosc = (v, d) => typeof v === 'function' ? v(d) : v;

module.exports = { A, PODSTAWOWE, available, catalogText, details, naKlik, wartosc, check, important, refNames, plDate, plNum, UUID, STEP };
