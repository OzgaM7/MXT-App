'use strict';
// Pozostałe działania aplikacji: tylko dla kont z pełnymi uprawnieniami (właściciel i administrator z pełnymi uprawnieniami).
// Razem z akcje.js obejmują każdy zapis, jaki da się zrobić w aplikacji. Pilnuje tego test/agent.js: nowa trasa API musi
// dostać tu działanie albo wpis w POMINIETE z powodem.
//  - klik: czeka na „Zatwierdź” także w zleceniu dla Agenta AI (pieniądze, uprawnienia, wysyłka na zewnątrz, nieodwracalne). Usuwanie czeka zawsze.
//  - haslo: serwer wymaga świeżego potwierdzenia hasłem / 2FA. Agent tego nie obchodzi – pyta przeglądarka osoby zatwierdzającej.
//  - uwaga: skutki pokazane na karcie. Hasła tymczasowe i klucze z odpowiedzi widzi raz osoba, która zatwierdziła (plany.js).
const { SCOPE, METHOD } = require('../readings');
const { ROLES, EXTRA_ROLES } = require('../rbac');
const { ACTIONS, AREAS, validKey } = require('../bezp/dostep');
const catalog = require('../ai/catalog');
const { EVENTS } = require('../events');

const D1 = '/dzial/podzielniki-i-montaze?tab=', UB = '/dzial/ubezpieczenia?tab=', BZ = '/bezpieczenstwo?tab=', TEL = '/dzial/asystent-telefoniczny', DEPT = 'podzielniki-i-montaze|ubezpieczenia';
const keys = o => Object.keys(o).join('|');
const klik = l => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, { klik: true, ...v }]));
const id = (label, table) => ({ id: `${label}!:@${table}` });
const usun = (nazwa, url, label, table, link, more = {}) => ({ nazwa, url, metoda: 'DELETE', link, pola: id(label, table), ...more });
const KLUCZE = Object.entries(AREAS).flatMap(([a, x]) => Object.keys(x.base).map(c => `${a}.${c}`)).filter(validKey);
const ROLE = Object.keys(ROLES).join('|');

const SERWIS = { description: 'Opis', client_name: 'Klient', address: 'Adres', city: 'Miasto', unit: 'Lokal', contact_name: 'Kontakt', contact_phone: 'Telefon', contact_email: 'E-mail', priority: 'Priorytet:niski|normalny|wysoki|pilny', due_date: 'Zrobić do:data', received_at: 'Otrzymano:data', customer_id: 'Klient z CRM:@customers', building_id: 'Budynek:@buildings', complaint_id: 'Reklamacja:@complaints' };
const PROTOKOL = { czynnosci: 'Wykonane czynności!', uzyte: 'Użyte materiały', uwagi: 'Uwagi', potwierdzajacy: 'Kto potwierdził po stronie klienta', kto: 'Kto wykonał:@wykonawcy[]' };
const POLISA = { number: 'Numer polisy', insurer: 'Towarzystwo', insurance_type: 'Rodzaj ubezpieczenia', signed_at: 'Podpisana:data', start_date: 'Ochrona od:data', end_date: 'Ochrona do:data', total_amount: 'Składka (zł):liczba', margin_pct: 'Marża (%):liczba', description: 'Opis', notes: 'Uwagi', customer_id: 'Klient:@customers' };
const TOWAR = { name: 'Nazwa', kind: 'Rodzaj', unit: 'Jednostka', category: 'Kategoria', manufacturer: 'Producent', catalog_no: 'Numer katalogowy', description: 'Opis', location: 'Miejsce', purchase_price: 'Cena zakupu:liczba', sale_price: 'Cena sprzedaży:liczba', min_qty: 'Stan minimalny:liczba', supplier_id: 'Dostawca:@suppliers', department_id: 'Dział:' + DEPT };
const DOSTAWCA = { tax_id: 'NIP', email: 'E-mail', phone: 'Telefon', address: 'Adres', contact: 'Osoba kontaktowa', payment_days: 'Termin płatności (dni):liczba', notes: 'Uwagi' };
const OSOBA = { name: 'Imię i nazwisko', phone: 'Telefon', email: 'E-mail', position: 'Stanowisko', qualifications: 'Kwalifikacje', is_monter: 'Monter:prawda', is_serwisant: 'Serwisant:prawda', crew_id: 'Ekipa:@crews' };
const LEKCJA = { title: 'Tytuł', kind: 'Rodzaj:tekst|wideo', content: 'Treść lekcji:dlugi', video_url: 'Adres filmu (https)', duration_min: 'Czas (min):liczba', sort_order: 'Kolejność:liczba' };
const PRACA = { nazwa: 'Rodzaj pracy!', ilosc: 'Ilość!:liczba', data: 'Dzień!:data', stawka: 'Stawka (zł)!:liczba', opis: 'Opis' };
const WIEDZA = { content: 'Treść:dlugi', tags: 'Tagi:teksty', for_agents: 'Dostępny dla agentów AI:prawda' };
const PYTANIA = 'Pytania [{pytanie, odpowiedzi: [..], poprawna: numer od 0}]';

const PELNE = {
  // ---------- wnioski i zasady ----------
  ...klik({
    'wniosek.decyzja': { nazwa: 'Decyzja w sprawie wniosku', url: 'approvals/{id}/decyzja', budowa: 'wniosek', link: '/akceptacje', pola: { ...id('Wniosek', 'approvals'), decision: 'Decyzja!:zatwierdz|odrzuc', note: 'Uzasadnienie' } },
    'wniosek.wykonaj': { nazwa: 'Oznaczenie wniosku jako wykonanego', url: 'approvals/{id}/wykonaj', link: '/akceptacje', pola: id('Wniosek', 'approvals') },
    'wniosek.zasada': { nazwa: 'Zasada automatycznej zgody', url: 'approval-rules', uwaga: 'Operacje mieszczące się w zasadzie przejdą bez Twojej decyzji.', link: '/akceptacje', pola: { operation_type: 'Typ operacji!:dokument.przygotuj|cena.zmiana|rabat.udziel', max_amount: 'Najwyższa kwota:liczba', currency: 'Waluta', max_per_day: 'Najwięcej dziennie:liczba', valid_until: 'Ważna do:data', description: 'Opis' } }
  }),
  'wniosek.zmien': { nazwa: 'Zmiana wniosku', url: 'approvals/{id}', metoda: 'PATCH', link: '/akceptacje', pola: { ...id('Wniosek', 'approvals'), title: 'Tytuł', description: 'Uzasadnienie', amount: 'Kwota:liczba' } },
  'wniosek.wycofaj': { nazwa: 'Wycofanie wniosku', url: 'approvals/{id}/wycofaj', link: '/akceptacje', pola: id('Wniosek', 'approvals') },
  'wniosek.usun': usun('Usunięcie wniosku', 'approvals/{id}', 'Wniosek', 'approvals', '/akceptacje'),
  'wniosek.zasada_wylacz': { nazwa: 'Wyłączenie zasady automatycznej zgody', url: 'approval-rules/{id}/wylacz', link: '/akceptacje', pola: id('Zasada', 'approval_rules') },

  // ---------- konta pracowników i uprawnienia ----------
  ...klik({
    'konto.dodaj': { nazwa: 'Nowe konto pracownika', url: 'konta', uwaga: 'Hasło tymczasowe zobaczysz raz, po zatwierdzeniu. Działa 24 godziny.', link: '/pracownicy', pola: { login: 'Login!', full_name: 'Imię i nazwisko!', role: 'Rola!:' + ROLE, extra_roles: 'Dodatkowe funkcje:+' + EXTRA_ROLES.join('|'), email: 'E-mail', phone: 'Telefon', installer_id: 'Połącz z kartoteką pracownika:@pracownicy' } },
    'konto.zmien': { nazwa: 'Zmiana konta', url: 'konta/{id}', metoda: 'PATCH', link: '/pracownicy', pola: { ...id('Konto', 'konta'), full_name: 'Imię i nazwisko', email: 'E-mail', phone: 'Telefon', role: 'Rola:' + ROLE, extra_roles: 'Dodatkowe funkcje (cała lista):+' + EXTRA_ROLES.join('|'), is_active: 'Konto aktywne:prawda', notify_email: 'Kopie powiadomień na e-mail:prawda', installer_id: 'Połącz z kartoteką pracownika:@pracownicy' } },
    'konto.haslo_tymczasowe': { nazwa: 'Nowe hasło tymczasowe', url: 'konta/{id}/reset-hasla', uwaga: 'Obecne hasło przestanie działać. Nowe zobaczysz raz, po zatwierdzeniu.', link: '/pracownicy', pola: id('Konto', 'konta') },
    'konto.zablokuj': { nazwa: 'Zablokowanie konta', url: 'bezpieczenstwo/konta/{id}/blokada', uwaga: 'Osoba od razu traci dostęp. Historia zostaje.', link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), powod: 'Powód' } },
    'konto.odblokuj': { nazwa: 'Odblokowanie konta', url: 'bezpieczenstwo/konta/{id}/odblokuj', link: BZ + 'dostep', pola: id('Konto', 'konta') },
    'konto.wymus_haslo': { nazwa: 'Wymuszenie zmiany hasła', url: 'bezpieczenstwo/konta/{id}/wymus-haslo', link: BZ + 'dostep', pola: id('Konto', 'konta') },
    'konto.termin': { nazwa: 'Termin wygaśnięcia dostępu', opis: 'bez daty = bez terminu', url: 'bezpieczenstwo/konta/{id}/termin', link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), data: 'Dostęp do:data' } },
    'konto.2fa_wymagane': { nazwa: 'Obowiązkowe 2FA', url: 'bezpieczenstwo/konta/{id}/2fa-wymagane', link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), wlacz: 'Wymagane!:prawda' } },
    'konto.2fa_reset': { nazwa: 'Usunięcie 2FA z konta', url: 'bezpieczenstwo/konta/{id}/2fa-reset', haslo: true, uwaga: 'Osoba zaloguje się samym hasłem i skonfiguruje 2FA od nowa.', link: BZ + 'dostep', pola: id('Konto', 'konta') },
    'konto.wyloguj': { nazwa: 'Wylogowanie ze wszystkich urządzeń', url: 'bezpieczenstwo/konta/{id}/wyloguj', link: BZ + 'dostep', pola: id('Konto', 'konta') },
    'konto.pelne_uprawnienia': { nazwa: 'Pełne uprawnienia administratora', url: 'bezpieczenstwo/konta/{id}/pelne', haslo: true, uwaga: 'Pełne uprawnienia dają dostęp do finansów, kopii zapasowych i trybu awaryjnego. Nadaje i odbiera je tylko właściciel.', link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), wlacz: 'Nadać (nie = odebrać)!:prawda' } },
    'uprawnienie.ustaw': { nazwa: 'Uprawnienie konta', opis: 'bez pola zezwol = wróć do uprawnień z roli; „do” = tylko na czas', url: 'bezpieczenstwo/konta/{id}/uprawnienie', metoda: 'PUT', stale: { zezwol: null }, link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), klucz: 'Uprawnienie!:' + KLUCZE.join('|'), zezwol: 'Zezwól (nie = odmów):prawda', do: 'Ważne do:koniec_dnia', powod: 'Powód' } },
    'uprawnienie.rola_indywidualna': { nazwa: 'Rola indywidualna konta', opis: 'bez pola rola = zdejmij rolę indywidualną', url: 'bezpieczenstwo/konta/{id}/rola', metoda: 'PUT', link: BZ + 'dostep', pola: { ...id('Konto', 'konta'), rola: 'Rola:@access_roles' } },
    'rola.dodaj': { nazwa: 'Nowa rola indywidualna', url: 'bezpieczenstwo/role', link: BZ + 'dostep', pola: { nazwa: 'Nazwa!', rola: 'Rola bazowa!:' + Object.keys(ROLES).filter(x => x !== 'administrator').join('|'), dostep: 'Różnice {uprawnienie: true/false}:obiekt' } },
    'rola.zmien': { nazwa: 'Zmiana roli indywidualnej', opis: 'zastępuje całą rolę', url: 'bezpieczenstwo/role/{id}', metoda: 'PATCH', link: BZ + 'dostep', pola: { ...id('Rola', 'access_roles'), nazwa: 'Nazwa!', rola: 'Rola bazowa!:' + Object.keys(ROLES).filter(x => x !== 'administrator').join('|'), dostep: 'Różnice {uprawnienie: true/false}!:obiekt' } },

    // ---------- bezpieczeństwo ----------
    'sesja.zakoncz': { nazwa: 'Wylogowanie urządzenia', url: 'bezpieczenstwo/sesje/{id}', metoda: 'DELETE', link: BZ + 'logowania', pola: id('Sesja', 'sessions') },
    'urzadzenie.nie_ufaj': { nazwa: 'Cofnięcie zaufania urządzeniu', url: 'bezpieczenstwo/urzadzenia/{id}/cofnij', link: BZ + 'logowania', pola: id('Urządzenie', 'user_devices') },
    'alert.obsluz': { nazwa: 'Obsługa alertu bezpieczeństwa', url: 'bezpieczenstwo/alerty/{id}', metoda: 'PATCH', link: BZ + 'historia', pola: { ...id('Alert', 'security_alerts'), status: 'Status!:w_toku|zamkniety', notatka: 'Notatka' } },
    'dziennik.sprawdz': { nazwa: 'Kontrola nienaruszalności dziennika', klik: false, url: 'audit/sprawdz', link: BZ + 'historia', pola: {} },
    'bezpieczenstwo.ustawienia': { nazwa: 'Ustawienia bezpieczeństwa', url: 'bezpieczenstwo/ustawienia', metoda: 'PUT', haslo: true, link: BZ + 'ochrona', pola: { admin_bezczynnosc_min: 'Wylogowanie administratora po (min):liczba', bezczynnosc_h: 'Wylogowanie pracownika po (godz.):liczba', sesja_admin_h: 'Najdłuższa sesja administratora (godz.):liczba', sesja_dni: 'Najdłuższa sesja (dni):liczba', zaufane_dni: 'Zaufane urządzenie (dni):liczba', zaufane_admin_dni: 'Zaufane urządzenie administratora (dni):liczba', okres_2fa_dni: 'Czas na włączenie 2FA (dni):liczba', eksport_blokada: 'Blokada eksportu:prawda', eksport_limit: 'Eksport bez zgody do (wierszy):liczba', pobrania_h: 'Alert przy pobraniach na godzinę:liczba', kosz_dni: 'Kosz (dni):liczba', dziennik_mies: 'Dziennik (miesiące):liczba', alert_email: 'Alerty także e-mailem:prawda', kopie_godzina: 'Godzina kopii:liczba', kopie_zostaw: 'Ile kopii zostawiać:liczba', kopie_test_dni: 'Próba odtworzenia co (dni):liczba' } },
    'eksport.decyzja': { nazwa: 'Decyzja o eksporcie danych', url: 'bezpieczenstwo/eksporty/{id}/decyzja', link: BZ + 'ochrona', pola: { ...id('Prośba', 'export_requests'), zgoda: 'Zgoda!:prawda' } },
    'kosz.przywroc': { nazwa: 'Przywrócenie z kosza', klik: false, url: 'bezpieczenstwo/kosz/{id}/przywroc', link: BZ + 'ochrona', pola: id('Usunięty wpis', 'deleted_records') },
    'kopia.wykonaj': { nazwa: 'Kopia zapasowa', url: 'bezpieczenstwo/kopie', haslo: true, link: BZ + 'ochrona', pola: {} },
    'kopia.sprawdz': { nazwa: 'Próba odtworzenia kopii', url: 'bezpieczenstwo/kopie/{id}/test', haslo: true, link: BZ + 'ochrona', pola: id('Kopia', 'backups') },
    'awaryjne.operacja': { nazwa: 'Tryb awaryjny', url: 'bezpieczenstwo/awaryjny', haslo: true, stale: d => ({ potwierdzenie: d.operacja === 'lockdown' ? 'LOCKDOWN' : 'POTWIERDZAM' }), link: BZ + 'ochrona',
      uwaga: d => d.wlacz === false ? 'Przywraca normalną pracę w tym zakresie.' : ({ wyloguj: 'Wszyscy poza Tobą zostaną wylogowani.', hasla: 'Każdy pracownik musi ustawić nowe hasło i zostanie wylogowany.', logowania: 'Pracownicy nie zalogują się do odwołania.', odczyt: 'Nikt nie zapisze zmian do odwołania.', eksport: 'Nikt nie pobierze danych do odwołania.', zawieszenie: 'Wszyscy pracownicy tracą dostęp do odwołania.', lockdown: 'Dostęp tracą wszyscy poza kontami z pełnymi uprawnieniami.' })[d.operacja],
      pola: { operacja: 'Operacja!:wyloguj|hasla|logowania|odczyt|eksport|zawieszenie|lockdown', wlacz: 'Włączyć (nie = wyłączyć)!:prawda' } },
    'wlasciciel.przekaz': { nazwa: 'Przekazanie roli właściciela', url: 'bezpieczenstwo/wlasciciel', haslo: true, stale: { potwierdzenie: 'PRZEKAZUJĘ' }, uwaga: 'Tracisz rolę właściciela. Cofnąć może to tylko nowy właściciel.', link: BZ + 'ochrona', pola: { konto: 'Nowy właściciel!:@konta' } },

    // ---------- komunikator: zarządzanie ----------
    'komunikator.ustawienia': { nazwa: 'Ustawienia komunikatora', url: 'bezpieczenstwo/komunikator/ustawienia', metoda: 'PUT', haslo: true, uwaga: 'Krótszy czas przechowywania trwale usuwa starsze wiadomości.', link: BZ + 'komunikator', pola: { wylaczony: 'Komunikator wyłączony:prawda', pliki: 'Wysyłanie plików:prawda', glosowe: 'Wiadomości głosowe:prawda', grupy_prywatne: 'Grupy prywatne tworzą:wszyscy|admin', plik_mb: 'Największy plik (MB):liczba', usuwanie_min: 'Usuwanie własnych wiadomości do (min):liczba', firmowe_mies: 'Rozmowy firmowe trzymaj (miesiące, 0 = zawsze):liczba', prywatne_dni: 'Rozmowy prywatne trzymaj (dni, 0 = zawsze):liczba' } },
    'komunikator.osoba': { nazwa: 'Dostęp osoby do komunikatora', url: 'bezpieczenstwo/komunikator/osoby/{id}', link: BZ + 'komunikator', pola: { ...id('Konto', 'konta'), blokada: 'Zablokowana:prawda', bez_plikow: 'Bez wysyłania plików:prawda' } },
    'komunikator.urzadzenie_usun': { nazwa: 'Odłączenie urządzenia od komunikatora', url: 'bezpieczenstwo/komunikator/urzadzenia/{id}/{urzadzenie}', metoda: 'DELETE', link: BZ + 'komunikator', pola: { ...id('Konto', 'konta'), urzadzenie: 'Urządzenie (ze źródła komunikator)!:kod' } },
    'komunikator.kanal': { nazwa: 'Zmiana kanału firmowego', url: 'bezpieczenstwo/komunikator/kanaly/{id}', link: BZ + 'komunikator', pola: { ...id('Kanał', 'chat_rooms'), dodaj: 'Dodać:@users[]', usun: 'Usunąć:@konta[]', archiwum: 'W archiwum:prawda', tylko_admin: 'Piszą tylko administratorzy:prawda' } }
  }),
  'konto.usun': usun('Usunięcie konta', 'konta/{id}', 'Konto', 'konta', '/pracownicy'),
  'rola.usun': usun('Usunięcie roli indywidualnej', 'bezpieczenstwo/role/{id}', 'Rola', 'access_roles', BZ + 'dostep'),
  'grupa.dodaj': { nazwa: 'Nowa grupa w komunikatorze', url: 'czat/grupy', link: '/komunikacja', pola: { strefa: 'Rodzaj!:prywatna|firmowa', name: 'Nazwa!', members: 'Osoby!:@users[]' } },
  'grupa.zmien': { nazwa: 'Zmiana grupy', url: 'czat/grupy/{id}', metoda: 'PATCH', link: '/komunikacja', pola: { ...id('Grupa', 'chat_rooms'), name: 'Nazwa', add: 'Dodać:@users[]', remove: 'Usunąć:@konta[]', tylko_admin: 'Piszą tylko administratorzy:prawda', znikanie_s: 'Znikające wiadomości (sekundy, 0 = nie):liczba' } },
  'grupa.archiwum': { nazwa: 'Archiwum rozmowy', url: 'czat/pokoje/{id}/archiwum', link: '/komunikacja', pola: { ...id('Rozmowa', 'chat_rooms'), archiwum: 'W archiwum!:prawda' } },
  'grupa.opusc': { nazwa: 'Opuszczenie grupy', url: 'czat/grupy/{id}/opusc', klik: true, link: '/komunikacja', pola: id('Grupa', 'chat_rooms') },
  'grupa.usun': usun('Usunięcie grupy prywatnej z historią', 'czat/grupy/{id}', 'Grupa', 'chat_rooms', '/komunikacja', { uwaga: 'Historia tej rozmowy przepadnie u wszystkich.' }),
  'rozmowa.moje': { nazwa: 'Wyciszenie lub przypięcie rozmowy', url: 'czat/pokoje/{id}/moje', metoda: 'PATCH', link: '/komunikacja', pola: { ...id('Rozmowa', 'chat_rooms'), wycisz_h: 'Wycisz na (godz.: 0, 1, 8, 24, 168, 87600):liczba', przypieta: 'Przypięta:prawda' } },

  // ---------- klienci, oferty, reklamacje, poczta ----------
  'klient.przywroc': { nazwa: 'Przywrócenie klienta z archiwum', url: 'klienci/{id}/przywroc', link: '/crm', pola: id('Klient', 'customers') },
  'klient.anonimizuj': { nazwa: 'Anonimizacja klienta (RODO)', url: 'klienci/{id}/anonimizuj', wazne: true, uwaga: 'Danych osobowych nie da się przywrócić.', link: '/crm', pola: { ...id('Klient', 'customers'), powod: 'Powód!' } },
  'wiadomosc_email.przypisz': { nazwa: 'Przypisanie e-maila do klienta', url: 'komunikacja/{id}/przypisz', link: '/komunikacja?tab=poczta', pola: { ...id('Wiadomość e-mail', 'communications'), customer_id: 'Klient!:@customers' } },
  'wiadomosc_email.szkic': { nazwa: 'Szkic odpowiedzi na e-mail', url: 'komunikacja/{id}/szkic-odpowiedzi', link: '/komunikacja?tab=poczta', pola: { ...id('Wiadomość e-mail', 'communications'), agent_id: 'Agent AI:@agents' } },
  'oferta.zmien': { nazwa: 'Zmiana oferty', url: 'oferty/{id}', metoda: 'PATCH', link: D1 + 'oferty', pola: { ...id('Oferta', 'offers'), customer_id: 'Klient:@customers', title: 'Temat', currency: 'Waluta', items: 'Pozycje (cała lista) [{nazwa, ilosc, jm, koszt_pln, cena}]:json', margin_pct: 'Marża (%):liczba', discount_pct: 'Rabat (%):liczba', valid_until: 'Ważna do:data', terms: 'Warunki' } },
  'oferta.usun': usun('Usunięcie oferty', 'oferty/{id}', 'Oferta', 'offers', D1 + 'oferty'),
  ...klik({
    'oferta.wyslij': { nazwa: 'Oferta do wysłania klientowi', opis: 'tworzy wniosek; e-mail wychodzi po jego zatwierdzeniu', url: 'oferty/{id}/wyslij', link: D1 + 'oferty', pola: id('Oferta', 'offers') },
    'oferta.wynik': { nazwa: 'Wynik oferty', url: 'oferty/{id}/wynik', link: D1 + 'oferty', pola: { ...id('Oferta', 'offers'), przyjeta: 'Przyjęta przez klienta!:prawda' } }
  }),
  'reklamacja.zmien': { nazwa: 'Zmiana reklamacji', url: 'reklamacje/{id}', metoda: 'PATCH', link: D1 + 'reklamacje', pola: { ...id('Reklamacja', 'complaints'), status: 'Status:zgloszona|w_analizie|w_naprawie|rozwiazana|odrzucona', resolution: 'Rozwiązanie', description: 'Opis' } },
  'reklamacja.usun': usun('Usunięcie reklamacji', 'reklamacje/{id}', 'Reklamacja', 'complaints', D1 + 'reklamacje'),

  // ---------- budynki, lokale, urządzenia ----------
  'budynek.zmien': { nazwa: 'Zmiana budynku', url: 'd1/budynki/{id}', metoda: 'PATCH', link: D1 + 'budynki', pola: { ...id('Budynek', 'buildings'), name: 'Nazwa', address: 'Adres', city: 'Miasto', postal_code: 'Kod', customer_id: 'Klient:@customers', units_count: 'Lokale:liczba', heating_type: 'Ogrzewanie', notes: 'Uwagi' } },
  'budynek.archiwizuj': { nazwa: 'Budynek do archiwum', url: 'd1/budynki/{id}/archiwizuj', link: D1 + 'budynki', pola: id('Budynek', 'buildings') },
  'budynek.przywroc': { nazwa: 'Budynek z archiwum', url: 'd1/budynki/{id}/przywroc', link: D1 + 'budynki', pola: id('Budynek', 'buildings') },
  'budynek.usun': usun('Usunięcie budynku', 'd1/budynki/{id}', 'Budynek', 'buildings', D1 + 'budynki'),
  'lokal.dodaj': { nazwa: 'Lokale w budynku', opis: 'jeden lokal (number) albo seria', url: 'd1/budynki/{id}/lokale', link: D1 + 'budynki', pola: { ...id('Budynek', 'buildings'), number: 'Numer', floor: 'Piętro', occupant: 'Lokator', phone: 'Telefon', area_m2: 'Powierzchnia (m²):liczba', notes: 'Uwagi', seria: 'Seria {od, do, prefiks}:obiekt' } },
  'lokal.zmien': { nazwa: 'Zmiana lokalu', url: 'd1/lokale/{id}', metoda: 'PATCH', link: D1 + 'budynki', pola: { ...id('Lokal', 'units'), number: 'Numer', floor: 'Piętro', occupant: 'Lokator', phone: 'Telefon', area_m2: 'Powierzchnia (m²):liczba', notes: 'Uwagi', is_active: 'Aktywny:prawda' } },
  'lokal.usun': usun('Usunięcie lokalu', 'd1/lokale/{id}', 'Lokal', 'units', D1 + 'budynki'),
  'urzadzenie.dodaj': { nazwa: 'Nowe urządzenia', url: 'd1/urzadzenia', link: D1 + 'urzadzenia', pola: { type: 'Typ!:podzielnik|wodomierz|cieplomierz|modul_radiowy|inny', building_id: 'Budynek!:@buildings', installation_id: 'Montaż:@installations', serials: 'Numery seryjne!:teksty', model: 'Model', location: 'Miejsce', status: 'Status:magazyn|zamontowane', installed_at: 'Zamontowano:data', notes: 'Uwagi' } },
  'urzadzenie.zmien': { nazwa: 'Zmiana urządzenia', url: 'd1/urzadzenia/{id}', metoda: 'PATCH', link: D1 + 'urzadzenia', pola: { ...id('Urządzenie', 'devices'), status: 'Status:magazyn|zamontowane|zdemontowane|wadliwe', location: 'Miejsce', model: 'Model', manufacturer: 'Producent', radio_id: 'Numer radiowy', legalization_until: 'Legalizacja do:data', unit_id: 'Lokal:@units', notes: 'Uwagi', powod: 'Powód zmiany' } },
  'urzadzenie.zdarzenie': { nazwa: 'Zdarzenie w historii urządzenia', url: 'd1/urzadzenia/{id}/zdarzenia', link: D1 + 'urzadzenia', pola: { ...id('Urządzenie', 'devices'), kind: 'Rodzaj!:montaz|demontaz|wymiana|serwis|legalizacja|przeniesienie|inne', event_date: 'Data:data', description: 'Opis!' } },
  'urzadzenie.usun': usun('Usunięcie urządzenia', 'd1/urzadzenia/{id}', 'Urządzenie', 'devices', D1 + 'urzadzenia'),

  // ---------- projekty i zlecenia ----------
  'projekt.ustawienia': { nazwa: 'Ustawienia projektu', url: 'd1/projekty/{id}', metoda: 'PATCH', klik: d => d.value_net !== undefined || ['anulowany', 'rozliczony'].includes(d.status), link: D1 + 'projekty', pola: { ...id('Projekt', 'projects'), title: 'Nazwa', manager_id: 'Kierownik projektu:@users', billing: 'Rozliczanie:po_zleceniu|miesiecznie|ryczalt', status: 'Status:oferta|w_realizacji|zakonczony|rozliczony|anulowany', start_date: 'Od:data', end_date: 'Do:data', value_net: 'Wartość netto (zł):liczba' } },
  'projekt.budzet': { nazwa: 'Budżet projektu', opis: 'zastępuje cały budżet', url: 'd1/projekty/{id}/budzet', metoda: 'PUT', klik: true, link: D1 + 'projekty', pola: { ...id('Projekt', 'projects'), lines: 'Pozycje [{kind: przychod|koszt, category: montaz|serwis|odczyty|materialy|robocizna|transport|podwykonawcy|inne, amount, note}]!:json' } },
  'projekt.osoba_usun': { nazwa: 'Usunięcie osoby z projektu', url: 'd1/projekty/{id}/zespol/{uid}', metoda: 'DELETE', link: D1 + 'projekty', pola: { ...id('Projekt', 'projects'), uid: 'Osoba!:@konta' } },
  'projekt.protokol_miesieczny': { nazwa: 'Protokół miesięczny projektu', url: 'd1/projekty/{id}/protokol-miesieczny', link: D1 + 'projekty', pola: { ...id('Projekt', 'projects'), miesiac: 'Miesiąc!:miesiac' } },
  'projekt.usun': usun('Usunięcie projektu', 'd1/kontrakty/{id}', 'Projekt', 'projects', D1 + 'projekty'),
  'plan.ustaw': { nazwa: 'Cele miesiąca', url: 'd1/plany', metoda: 'PUT', link: D1 + 'pulpit', pola: { miesiac: 'Miesiąc!:miesiac', cele: 'Cele {montaze, urzadzenia, serwisy, odczyty, przychod}!:obiekt' } },
  'zlecenie.rozlicz': { nazwa: 'Rozliczenie zlecenia', opis: 'z kwotą dodaje przychód w Finansach', url: 'd1/zlecenia/rozlicz', klik: true, link: D1 + 'projekty', pola: { typ: 'Rodzaj!:montaz|serwis|odczyt', id: 'Zlecenie!:@work_orders', kwota: 'Kwota netto:liczba', faktura: 'Numer faktury', data: 'Data:data', termin_platnosci: 'Termin płatności:data', opis: 'Opis', customer_id: 'Klient:@customers' } },
  'zlecenie.zamknij': { nazwa: 'Zamknięcie rozliczonego serwisu', url: 'd1/zlecenia/zamknij', klik: true, link: D1 + 'serwisy', pola: id('Serwis', 'service_orders') },
  'zlecenie.projekt': { nazwa: 'Przypięcie zlecenia do projektu', opis: 'bez projektu = odepnij', url: 'd1/zlecenia/projekt', link: D1 + 'projekty', pola: { typ: 'Rodzaj!:montaz|serwis|odczyt', id: 'Zlecenie!:@work_orders', projekt: 'Projekt:@projects' } },
  'montaz.budynek_usun': { nazwa: 'Cofnięcie zakończonego budynku', url: 'd1/montaze/{id}/budynki/{bid}', metoda: 'DELETE', link: D1 + 'harmonogram', pola: { ...id('Montaż', 'installations'), bid: 'Zakończony budynek!:@budynki_zrobione' } },
  'montaz.odbior': { nazwa: 'Odbiór montażu', opis: 'protokół odbioru od zleceniodawcy; montażu nie da się potem zmienić', url: 'd1/montaze/{id}/protokol', klik: true, link: D1 + 'harmonogram', pola: { ...id('Montaż', 'installations'), accepted_by: 'Kto odebrał!', notes: 'Uwagi' } },
  'montaz.zakoncz': { nazwa: 'Zakończenie zlecenia montażu', opis: 'montaż przydzielony wydającemu polecenie', url: 'moje/montaze/{id}/zakoncz', link: '/moje-montaze', pola: { ...id('Montaż', 'installations'), powod: 'Dlaczego nie wszystkie budynki' } },
  'montaz.moj_budynek_usun': { nazwa: 'Cofnięcie własnego zgłoszenia budynku', url: 'moje/montaze/{id}/budynki/{bid}', metoda: 'DELETE', link: '/moje-montaze', pola: { ...id('Montaż', 'installations'), bid: 'Zakończony budynek!:@budynki_zrobione' } },
  'protokol.decyzja': { nazwa: 'Decyzja o protokole', opis: 'odpowiedź na pytanie „Wygenerować protokół?”; zmien = zmiana wcześniejszej odmowy', url: 'protokoly/{kind}/{id}/decyzja', klik: true, link: D1 + 'protokoly', pola: { kind: 'Rodzaj!:montaz|serwis|odczyt|zadanie', id: 'Zlecenie!:@prace', generuj: 'Wygenerować protokół!:prawda', zmien: 'Zmień wcześniejszą decyzję:tak' } },
  'protokol.przychod': { nazwa: 'Przychód ze zlecenia', url: 'protokoly/{kind}/{id}/przychod', metoda: 'PUT', klik: true, link: D1 + 'protokoly', pola: { kind: 'Rodzaj!:montaz|serwis|odczyt|zadanie', id: 'Zlecenie!:@prace', kwota: 'Kwota (zł)!:liczba' } },

  // ---------- serwisy ----------
  'serwis.zmien': { nazwa: 'Zmiana zlecenia serwisowego', url: 'serwisy/{id}', metoda: 'PATCH', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), ...SERWIS } },
  'serwis.weryfikacja': { nazwa: 'Serwis do weryfikacji', url: 'serwisy/{id}/weryfikacja', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), notatka: 'Notatka' } },
  'serwis.odbierz': { nazwa: 'Odebranie serwisu serwisantowi', url: 'serwisy/{id}/odbierz', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), powod: 'Powód!' } },
  'serwis.do_poprawy': { nazwa: 'Serwis do poprawy', url: 'serwisy/{id}/do-poprawy', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), powod: 'Co poprawić!' } },
  'serwis.notatka': { nazwa: 'Notatka w serwisie', url: 'serwisy/{id}/notatka', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), notatka: 'Treść!', czynnosc: 'To wykonana czynność:tak' } },
  'serwis.protokol': { nazwa: 'Wykonanie serwisu', url: 'serwisy/{id}/protokol', link: D1 + 'serwisy', pola: { ...id('Serwis', 'service_orders'), ...PROTOKOL } },
  'serwis.usun': usun('Usunięcie serwisu', 'serwisy/{id}', 'Serwis', 'service_orders', D1 + 'serwisy'),
  'moj_serwis.status': { nazwa: 'Status mojego serwisu', url: 'moje/serwisy/{id}/status', link: '/moje-serwisy', pola: { ...id('Serwis', 'service_orders'), status: 'Status!:zaplanowane|w_realizacji|ponowna_wizyta', planned_date: 'Termin wizyty:data', notatka: 'Notatka' } },
  'moj_serwis.notatka': { nazwa: 'Notatka w moim serwisie', url: 'moje/serwisy/{id}/notatka', link: '/moje-serwisy', pola: { ...id('Serwis', 'service_orders'), notatka: 'Treść!', czynnosc: 'To wykonana czynność:tak' } },
  'moj_serwis.protokol': { nazwa: 'Wykonanie mojego serwisu', url: 'moje/serwisy/{id}/protokol', link: '/moje-serwisy', pola: { ...id('Serwis', 'service_orders'), ...PROTOKOL } },

  // ---------- odczyty ----------
  'odczyt.zmien': { nazwa: 'Zmiana planu odczytów', url: 'odczyty/{id}', metoda: 'PATCH', link: D1 + 'odczyty', pola: { ...id('Obiekt', 'reading_schedules'), scope: 'Zakres:' + keys(SCOPE), method: 'Sposób:' + keys(METHOD), cycle_months: 'Co ile miesięcy:liczba', next_due: 'Kolejny termin:data', remind_days: 'Przypomnij (dni wcześniej):liczba', assigned_to: 'Odpowiada:@users', customer_id: 'Klient:@customers', contact: 'Kontakt', access_notes: 'Dostęp do lokali', notes: 'Uwagi', is_active: 'Aktywny:prawda' } },
  'odczyt.cofnij': { nazwa: 'Cofnięcie ostatniego odczytu', url: 'odczyty/{id}/cofnij', klik: true, link: D1 + 'odczyty', pola: { ...id('Obiekt', 'reading_schedules'), powod: 'Powód!' } },
  'odczyt.usun': usun('Usunięcie obiektu z planu odczytów', 'odczyty/{id}', 'Obiekt', 'reading_schedules', D1 + 'odczyty'),
  'odczyt.klient': { nazwa: 'Nowy klient do odczytów', url: 'odczyty/klienci', link: D1 + 'odczyty', pola: { kind: 'Rodzaj!:wspolnota|spoldzielnia|zarzadca|firma|klient_zagraniczny|inny', name: 'Nazwa!', address: 'Adres', email: 'E-mail', phone: 'Telefon' } },
  'odczyt.ustawienia': { nazwa: 'Ustawienia odczytów', url: 'odczyty/ustawienia', metoda: 'PUT', link: D1 + 'odczyty', pola: { remind_days: 'Przypomnij (dni wcześniej)!:liczba', cycle_months: 'Domyślny cykl (miesiące)!:liczba' } },
  'odczyt.wartosci': { nazwa: 'Wartości odczytu', url: 'd1/odczyty/{id}/wartosci', link: D1 + 'odczyty', pola: { ...id('Obiekt', 'reading_schedules'), read_at: 'Dzień!:data', source: 'Źródło:reczny|mobilny|radiowy', values: 'Wartości [{device_id, value, status, note}]!:json' } },
  'odczyt.import': { nazwa: 'Import odczytów z czytnika', url: 'd1/odczyty/{id}/import', link: D1 + 'odczyty', pola: { ...id('Obiekt', 'reading_schedules'), read_at: 'Dzień!:data', csv: 'Wiersze „numer;wartość”!:dlugi' } },
  'odczyt.protokol': { nazwa: 'Protokół z odczytów', url: 'd1/odczyty/{id}/protokol', link: D1 + 'odczyty', pola: { ...id('Obiekt', 'reading_schedules'), read_at: 'Dzień!:data' } },

  // ---------- pracownicy, ekipy, sprzęt ----------
  'pracownik.dodaj': { nazwa: 'Nowy pracownik w kartotece', url: 'd1/instalatorzy', link: '/pracownicy', pola: { ...OSOBA, name: 'Imię i nazwisko!', department_id: 'Dział:podzielniki-i-montaze|ubezpieczenia|biuro' } },
  'pracownik.zmien': { nazwa: 'Zmiana w kartotece pracownika', url: 'd1/instalatorzy/{id}', metoda: 'PATCH', link: '/pracownicy', pola: { ...id('Pracownik', 'pracownicy'), ...OSOBA, department_id: 'Dział:podzielniki-i-montaze|ubezpieczenia|biuro', is_active: 'Aktywny:prawda' } },
  'pracownik.usun': usun('Usunięcie z kartoteki', 'd1/instalatorzy/{id}', 'Pracownik', 'pracownicy', '/pracownicy'),
  'ekipa.dodaj': { nazwa: 'Nowa ekipa', url: 'd1/ekipy', link: '/pracownicy', pola: { name: 'Nazwa!', leader: 'Prowadzący', phone: 'Telefon' } },
  'ekipa.zmien': { nazwa: 'Zmiana ekipy', url: 'd1/ekipy/{id}', metoda: 'PATCH', link: '/pracownicy', pola: { ...id('Ekipa', 'crews'), name: 'Nazwa', leader: 'Prowadzący', phone: 'Telefon', is_active: 'Aktywna:prawda' } },
  'ekipa.usun': usun('Usunięcie ekipy', 'd1/ekipy/{id}', 'Ekipa', 'crews', '/pracownicy'),
  'sprzet.dodaj': { nazwa: 'Nowy sprzęt', url: 'd1/sprzet', link: '/pracownicy', pola: { name: 'Nazwa!', serial_no: 'Numer seryjny', quantity: 'Ilość:liczba', installer_id: 'Wydany komu:@installers', issued_at: 'Wydano:data', notes: 'Uwagi' } },
  'sprzet.zmien': { nazwa: 'Zmiana sprzętu', url: 'd1/sprzet/{id}', metoda: 'PATCH', link: '/pracownicy', pola: { ...id('Sprzęt', 'equipment'), name: 'Nazwa', serial_no: 'Numer seryjny', quantity: 'Ilość:liczba', installer_id: 'Wydany komu:@installers', issued_at: 'Wydano:data', notes: 'Uwagi' } },
  'sprzet.usun': usun('Usunięcie sprzętu', 'd1/sprzet/{id}', 'Sprzęt', 'equipment', '/pracownicy'),
  'nieobecnosc.usun': usun('Usunięcie nieobecności', 'nieobecnosci/{id}', 'Nieobecność', 'absences', '/pracownicy?tab=nieobecnosci'),
  'czas.usun': usun('Usunięcie wpisu czasu pracy', 'czas/{id}', 'Wpis', 'time_entries', '/pracownicy?tab=czas'),
  ...klik({
    'kadry.zmien': { nazwa: 'Dane kadrowe', url: 'pracownicy/{id}', metoda: 'PATCH', link: '/pracownicy', pola: { ...id('Konto', 'konta'), position: 'Stanowisko', hourly_rate: 'Stawka godzinowa (zł):liczba', employment: 'Zatrudnienie:umowa_o_prace|zlecenie|b2b|inne', hired_at: 'Zatrudniono:data', hr_notes: 'Uwagi kadrowe' } },
    'stawki.ustaw': { nazwa: 'Stawki za wykonane prace', opis: 'pola pominięte zostają bez zmian', url: 'zarobki/stawki/{id}', metoda: 'PUT', budowa: 'stawki', link: '/pracownicy', pola: { ...id('Pracownik', 'wykonawcy'), montaz: 'Montaż (zł):liczba', montaz_za: 'Montaż – za:budynek|urzadzenie', serwis: 'Serwis (zł):liczba', odczyt: 'Odczyt (zł):liczba', inne: 'Inne prace (cała lista) [{nazwa, stawka}]:json', od: 'Obowiązuje od:data' } },
    'zarobki.praca_dodaj': { nazwa: 'Inna praca do zarobków', url: 'zarobki/osoba/{id}/prace', link: '/pracownicy?tab=zarobki', pola: { ...id('Pracownik', 'wykonawcy'), ...PRACA } },
    'zarobki.praca_zatwierdz': { nazwa: 'Potwierdzenie lub zmiana zgłoszonej pracy', url: 'zarobki/prace/{id}', metoda: 'PUT', link: '/pracownicy?tab=zarobki', pola: { ...id('Zgłoszona praca', 'inne_prace'), ...PRACA } },
    'zarobki.kto': { nazwa: 'Kto wykonał pracę', url: 'zarobki/kto/{id}', metoda: 'PUT', link: '/pracownicy?tab=zarobki', pola: { ...id('Praca', 'prace'), osoby: 'Wykonawcy!:@wykonawcy[]' } },
    'zarobki.podzial': { nazwa: 'Podział wspólnych prac', uwaga: 'Przelicza także poprzednie miesiące.', url: 'zarobki/ustawienia', metoda: 'PUT', link: '/pracownicy?tab=zarobki', pola: { podzial: 'Podział!:rowno|calosc' } }
  }),
  'zarobki.praca_usun': usun('Usunięcie innej pracy', 'zarobki/prace/{id}', 'Praca', 'inne_prace', '/pracownicy?tab=zarobki'),
  'moje_prace.dodaj': { nazwa: 'Zgłoszenie własnej innej pracy', url: 'zarobki/moje/prace', link: '/moje-zarobki', pola: PRACA },
  'moje_prace.usun': usun('Usunięcie własnego zgłoszenia', 'zarobki/moje/prace/{id}', 'Praca', 'inne_prace', '/moje-zarobki'),

  // ---------- ubezpieczenia ----------
  'polisa.zmien': { nazwa: 'Zmiana polisy', url: 'polisy/{id}', metoda: 'PATCH', klik: d => d.total_amount !== undefined || d.margin_pct !== undefined, link: UB + 'polisy', pola: { ...id('Polisa', 'policies'), ...POLISA, powod_zmiany: 'Powód zmiany' } },
  'polisa.odnow': { nazwa: 'Odnowienie polisy', opis: 'łączy starą polisę z nową, wcześniej dodaną', url: 'polisy/{id}/odnow', link: UB + 'polisy', pola: { ...id('Kończąca się polisa', 'policies'), nowa_polisa: 'Nowa polisa!:@policies' } },
  'polisa.zakoncz': { nazwa: 'Zakończenie polisy', url: 'polisy/{id}/zakoncz', klik: true, link: UB + 'polisy', pola: { ...id('Polisa', 'policies'), powod: 'Powód!' } },
  'polisa.wznow': { nazwa: 'Wznowienie polisy', url: 'polisy/{id}/wznow', link: UB + 'polisy', pola: id('Polisa', 'policies') },
  'polisa.anuluj': { nazwa: 'Anulowanie polisy', url: 'polisy/{id}/anuluj', klik: true, link: UB + 'polisy', pola: { ...id('Polisa', 'policies'), powod: 'Powód!' } },
  'polisa.przywroc': { nazwa: 'Przywrócenie polisy', url: 'polisy/{id}/przywroc', link: UB + 'polisy', pola: id('Polisa', 'policies') },
  'polisa.przypomnienie': { nazwa: 'Obsłużone przypomnienie o polisie', url: 'polisy/przypomnienia/{id}/obsluz', link: UB + 'odnowienia', pola: { ...id('Przypomnienie', 'policy_reminders'), notatka: 'Notatka' } },
  'polisa.ustawienia': { nazwa: 'Kto dostaje przypomnienia o polisach', url: 'polisy/ustawienia', metoda: 'PUT', link: UB + 'odnowienia', pola: { recipients: 'Osoby (cała lista)!:@users[]' } },

  // ---------- magazyny i zakupy ----------
  'material.zleceniodawca_usun': usun('Usunięcie zleceniodawcy z Magazynu', 'd1/mp/zleceniodawcy/{id}', 'Zleceniodawca', 'customers', D1 + 'magazyn'),
  'material.pozycja_dodaj': { nazwa: 'Nowa pozycja materiału', url: 'd1/mp/pozycje', link: D1 + 'magazyn', pola: { customer_id: 'Zleceniodawca!:@customers', symbol: 'Oznaczenie!', name: 'Nazwa!', unit: 'Jednostka', notes: 'Uwagi' } },
  'material.pozycja_zmien': { nazwa: 'Zmiana pozycji materiału', url: 'd1/mp/pozycje/{id}', metoda: 'PATCH', link: D1 + 'magazyn', pola: { ...id('Pozycja', 'cm_items'), symbol: 'Oznaczenie', name: 'Nazwa', unit: 'Jednostka', notes: 'Uwagi', is_active: 'Aktywna:prawda' } },
  'material.pozycja_usun': usun('Usunięcie pozycji materiału', 'd1/mp/pozycje/{id}', 'Pozycja', 'cm_items', D1 + 'magazyn'),
  'material.dokument_zmien': { nazwa: 'Zmiana dokumentu w Magazynie', opis: 'podaj cały dokument, ze wszystkimi pozycjami', url: 'd1/mp/dokumenty/{id}', metoda: 'PATCH', link: D1 + 'magazyn', pola: { ...id('Dokument', 'cm_docs'), project_id: 'Projekt!:@projects', installer_id: 'Pracownik:@installers', doc_date: 'Data!:data', ext_no: 'Numer obcy', note: 'Uwagi', lines: 'Pozycje [{item_id, qty}]!:json' } },
  'material.dokument_anuluj': { nazwa: 'Anulowanie dokumentu w Magazynie', url: 'd1/mp/dokumenty/{id}/anuluj', klik: true, link: D1 + 'magazyn', pola: { ...id('Dokument', 'cm_docs'), powod: 'Powód!' } },
  'material.dokument_usun': usun('Usunięcie dokumentu z Magazynu', 'd1/mp/dokumenty/{id}', 'Dokument', 'cm_docs', D1 + 'magazyn'),
  'magazyn.dodaj': { nazwa: 'Nowy magazyn', url: 'magazyn/magazyny', link: '/magazyn', pola: { code: 'Kod!', name: 'Nazwa!', kind: 'Rodzaj:glowny|samochod|punkt|inny' } },
  'magazyn.zmien': { nazwa: 'Zmiana magazynu', url: 'magazyn/magazyny/{id}', metoda: 'PATCH', link: '/magazyn', pola: { ...id('Magazyn', 'warehouses'), name: 'Nazwa', is_active: 'Aktywny:prawda' } },
  'magazyn.usun': usun('Usunięcie magazynu', 'magazyn/magazyny/{id}', 'Magazyn', 'warehouses', '/magazyn'),
  'towar.dodaj': { nazwa: 'Nowa pozycja w magazynie firmy', url: 'magazyn/pozycje', link: '/magazyn', pola: { ...TOWAR, sku: 'Indeks!', name: 'Nazwa!', qty: 'Stan początkowy:liczba' } },
  'towar.zmien': { nazwa: 'Zmiana pozycji w magazynie firmy', url: 'magazyn/pozycje/{id}', metoda: 'PATCH', link: '/magazyn', pola: { ...id('Pozycja', 'stock_items'), ...TOWAR, sku: 'Indeks', is_active: 'Aktywna:prawda' } },
  'towar.usun': usun('Usunięcie pozycji z magazynu firmy', 'magazyn/pozycje/{id}', 'Pozycja', 'stock_items', '/magazyn'),
  'magazyn.dokument': { nazwa: 'Dokument magazynowy', url: 'magazyn/dokumenty', link: '/magazyn', pola: { kind: 'Rodzaj!:PZ|WZ|RW|ZW|MM|INW', warehouse_id: 'Magazyn!:@warehouses', to_warehouse_id: 'Magazyn docelowy (MM):@warehouses', lines: 'Pozycje [{item_id, qty, unit_cost (PZ), unit_price (WZ), counted (INW)}]!:json', project_id: 'Projekt:@projects', related_type: 'Zlecenie – rodzaj (RW, ZW):installation|service_order|reading|project', related_id: 'Zlecenie lub projekt:@prace', supplier_id: 'Dostawca:@suppliers', customer_id: 'Klient:@customers', invoice_no: 'Numer faktury', due_date: 'Termin płatności:data', doc_date: 'Data:data', note: 'Uwagi' } },
  'magazyn.dokument_anuluj': { nazwa: 'Anulowanie dokumentu magazynowego', url: 'magazyn/dokumenty/{id}/anuluj', klik: true, link: '/magazyn', pola: { ...id('Dokument', 'stock_docs'), powod: 'Powód!' } },
  'magazyn.rezerwacja': { nazwa: 'Rezerwacja towaru', url: 'magazyn/rezerwacje', link: '/magazyn', pola: { item_id: 'Pozycja!:@stock_items', warehouse_id: 'Magazyn!:@warehouses', qty: 'Ilość!:liczba', related_type: 'Na co:installation|service_order|project|inne', related_id: 'Zlecenie lub projekt:@prace', note: 'Uwagi' } },
  'magazyn.rezerwacja_anuluj': { nazwa: 'Zwolnienie rezerwacji', url: 'magazyn/rezerwacje/{id}/anuluj', link: '/magazyn', pola: id('Rezerwacja', 'stock_reservations') },
  'dostawca.dodaj': { nazwa: 'Nowy dostawca', url: 'magazyn/dostawcy', link: '/magazyn?tab=dostawcy', pola: { name: 'Nazwa!', ...DOSTAWCA } },
  'dostawca.zmien': { nazwa: 'Zmiana dostawcy', url: 'magazyn/dostawcy/{id}', metoda: 'PATCH', link: '/magazyn?tab=dostawcy', pola: { ...id('Dostawca', 'suppliers'), name: 'Nazwa', ...DOSTAWCA, is_active: 'Aktywny:prawda' } },
  'dostawca.usun': usun('Usunięcie dostawcy', 'magazyn/dostawcy/{id}', 'Dostawca', 'suppliers', '/magazyn?tab=dostawcy'),
  'zakup.propozycje': { nazwa: 'Szkice zamówień dla braków', opis: 'tworzy szkice dla pozycji poniżej stanu minimalnego', url: 'zakupy/propozycje', link: '/magazyn?tab=zakupy', pola: {} },
  'zakup.zmien': { nazwa: 'Zmiana szkicu zamówienia', opis: 'podaj całe zamówienie', url: 'zakupy/{id}', metoda: 'PUT', link: '/magazyn?tab=zakupy', pola: { ...id('Zamówienie', 'purchase_orders'), expected_date: 'Dostawa:data', note: 'Uwagi', lines: 'Pozycje [{item_id, qty, unit_price}]!:json' } },
  'zakup.zamow': { nazwa: 'Zamówienie wysłane do dostawcy', opis: 'oznacza zamówienie jako złożone', url: 'zakupy/{id}/zamow', klik: true, link: '/magazyn?tab=zakupy', pola: id('Zamówienie', 'purchase_orders') },
  'zakup.przyjmij': { nazwa: 'Przyjęcie dostawy', url: 'zakupy/{id}/przyjmij', link: '/magazyn?tab=zakupy', pola: { ...id('Zamówienie', 'purchase_orders'), lines: 'Przyjęte pozycje [{line_id, qty, unit_price}] (line_id ze źródła zakup)!:json', invoice_no: 'Numer faktury', due_date: 'Termin płatności:data' } },
  'zakup.anuluj': { nazwa: 'Anulowanie zamówienia', url: 'zakupy/{id}/anuluj', klik: true, link: '/magazyn?tab=zakupy', pola: id('Zamówienie', 'purchase_orders') },
  'zakup.usun': usun('Usunięcie szkicu zamówienia', 'zakupy/{id}', 'Zamówienie', 'purchase_orders', '/magazyn?tab=zakupy'),

  // ---------- finanse ----------
  'finanse.zaplata': { nazwa: 'Oznaczenie zobowiązania jako zapłacone', opis: 'tylko zapis w aplikacji, bez przelewu', url: 'finanse-erp/zaplata', klik: true, link: '/finanse', pola: { source: 'Źródło!:pz|finanse', id: 'Dokument!:@zobowiazania', paid_at: 'Zapłacono:data' } },
  'kurs.pobierz': { nazwa: 'Kursy walut z NBP', url: 'kursy/pobierz', link: '/finanse', pola: {} },
  'kurs.reczny': { nazwa: 'Kurs waluty wpisany ręcznie', url: 'kursy/reczny', klik: true, link: '/finanse', pola: { code: 'Waluta!', rate_pln: 'Kurs (zł)!:liczba', effective_date: 'Z dnia!:data' } },

  // ---------- wiedza i szkolenia ----------
  'wiedza.dodaj': { nazwa: 'Nowy dokument w Wiedzy', url: 'wiedza', link: '/wiedza', pola: { title: 'Tytuł!', kind: 'Rodzaj:wiedza|procedura', department_id: 'Dział:' + DEPT, ...WIEDZA, content: 'Treść!:dlugi' } },
  'wiedza.wersja': { nazwa: 'Nowa wersja dokumentu w Wiedzy', opis: 'podaj całą treść', url: 'wiedza/{id}/wersja', link: '/wiedza', pola: { ...id('Dokument', 'documents'), title: 'Tytuł', ...WIEDZA, content: 'Treść!:dlugi', note: 'Co się zmieniło' } },
  'kurs.dodaj': { nazwa: 'Nowe szkolenie', url: 'szkolenia/admin/kursy', link: '/szkolenia', pola: { title: 'Tytuł!', description: 'Opis', is_published: 'Widoczne dla pracowników:prawda' } },
  'kurs.zmien': { nazwa: 'Zmiana szkolenia', url: 'szkolenia/admin/kursy/{id}', metoda: 'PATCH', link: '/szkolenia', pola: { ...id('Szkolenie', 'courses'), title: 'Tytuł', description: 'Opis', is_published: 'Widoczne dla pracowników:prawda' } },
  'kurs.usun': usun('Usunięcie szkolenia', 'szkolenia/admin/kursy/{id}', 'Szkolenie', 'courses', '/szkolenia'),
  'modul.dodaj': { nazwa: 'Nowy moduł szkolenia', url: 'szkolenia/admin/moduly', link: '/szkolenia', pola: { course_id: 'Szkolenie!:@courses', title: 'Tytuł!', sort_order: 'Kolejność:liczba' } },
  'modul.zmien': { nazwa: 'Zmiana modułu', url: 'szkolenia/admin/moduly/{id}', metoda: 'PATCH', link: '/szkolenia', pola: { ...id('Moduł', 'modules'), title: 'Tytuł', sort_order: 'Kolejność:liczba' } },
  'modul.usun': usun('Usunięcie modułu', 'szkolenia/admin/moduly/{id}', 'Moduł', 'modules', '/szkolenia'),
  'lekcja.dodaj': { nazwa: 'Nowa lekcja', url: 'szkolenia/admin/lekcje', link: '/szkolenia', pola: { module_id: 'Moduł!:@modules', ...LEKCJA, title: 'Tytuł!', kind: 'Rodzaj!:tekst|wideo' } },
  'lekcja.zmien': { nazwa: 'Zmiana lekcji', url: 'szkolenia/admin/lekcje/{id}', metoda: 'PATCH', link: '/szkolenia', pola: { ...id('Lekcja', 'lessons'), module_id: 'Moduł:@modules', ...LEKCJA } },
  'lekcja.usun': usun('Usunięcie lekcji', 'szkolenia/admin/lekcje/{id}', 'Lekcja', 'lessons', '/szkolenia'),
  'test.dodaj': { nazwa: 'Nowy test', url: 'szkolenia/admin/testy', link: '/szkolenia', pola: { course_id: 'Szkolenie!:@courses', module_id: 'Moduł:@modules', title: 'Tytuł!', pass_pct: 'Próg (%):liczba', questions: PYTANIA + '!:json', sort_order: 'Kolejność:liczba' } },
  'test.zmien': { nazwa: 'Zmiana testu', url: 'szkolenia/admin/testy/{id}', metoda: 'PATCH', link: '/szkolenia', pola: { ...id('Test', 'quizzes'), title: 'Tytuł', pass_pct: 'Próg (%):liczba', questions: PYTANIA + ':json' } },
  'test.usun': usun('Usunięcie testu', 'szkolenia/admin/testy/{id}', 'Test', 'quizzes', '/szkolenia'),

  // ---------- agenci AI, asystent telefoniczny, automatyzacje ----------
  'zarzad.posiedzenie': { nazwa: 'Posiedzenie Zarządu AI', opis: 'uruchamia płatną pracę agentów', url: 'ai/posiedzenia', link: '/ai-board', pola: { topic: 'Temat!', context: 'Okoliczności' } },
  'zarzad.posiedzenie_usun': usun('Usunięcie posiedzenia Zarządu AI', 'ai/posiedzenia/{id}', 'Posiedzenie', 'board_meetings', '/ai-board'),
  'zarzad.raport': { nazwa: 'Raport Zarządu AI', opis: 'uruchamia płatną pracę agentów', url: 'ai/raporty', link: '/ai-board', pola: {} },
  'agent.zadanie': { nazwa: 'Uruchomienie zadania przez agenta AI', url: 'ai/zadania/{id}/uruchom', link: '/zadania', pola: id('Zadanie przydzielone agentowi', 'tasks') },
  'agent.ocena': { nazwa: 'Ocena pracy agenta AI', url: 'ai/uruchomienia/{id}/ocena', link: '/ai-board', pola: { ...id('Praca agenta', 'agent_runs'), rating: 'Ocena (-1 albo 1)!:liczba', comment: 'Komentarz' } },
  ...klik({
    'agent.ustawienia': { nazwa: 'Ustawienia agenta AI', url: 'ai/ustawienia/{id}', metoda: 'PUT', link: '/ustawienia-ai', pola: { ...id('Agent', 'agents'), display_name: 'Nazwa', avatar: 'Skrót (do 4 znaków)', avatar_color: 'Kolor (#rrggbb)', model: 'Model:' + keys(catalog.MODELS), temperature: 'Temperatura (0–1):liczba', effort: 'Wysiłek:' + keys(catalog.EFFORTS), cost_limit: 'Limit miesięczny (USD):liczba', is_active: 'Włączony:prawda', prompt_text: 'Polecenie agenta (całe):dlugi' } },
    'agent.polecenie_domyslne': { nazwa: 'Domyślne polecenie agenta AI', url: 'ai/ustawienia/{id}/domyslny', link: '/ustawienia-ai', pola: id('Agent', 'agents') },
    'agent.polecenie_wersja': { nazwa: 'Wcześniejsza wersja polecenia agenta AI', url: 'ai/ustawienia/{id}/przywroc', link: '/ustawienia-ai', pola: { ...id('Agent', 'agents'), version: 'Numer wersji (ze źródła agent_wersje)!:liczba' } },
    'agenci.zatrzymaj': { nazwa: 'Wyłącznik wszystkich agentów AI', uwaga: d => d.stopped ? 'Zatrzyma też mnie: nie wykonam następnych poleceń, dopóki nie włączysz agentów w Ustawieniach AI.' : '', url: 'security/agents-stop', link: '/ustawienia-ai', pola: { stopped: 'Zatrzymani!:prawda', reason: 'Powód' } },
    'telefon.klucz': { nazwa: 'Nowy klucz asystenta telefonicznego', uwaga: 'Poprzedni klucz przestanie działać. Nowy zobaczysz raz, po zatwierdzeniu.', url: 'asystent/integracja/klucz', link: TEL, pola: {} },
    'telefon.ustawienia': { nazwa: 'Przechowywanie zapisów rozmów', uwaga: 'Starsze zapisy rozmów zostaną trwale usunięte.', url: 'asystent/integracja/ustawienia', metoda: 'PUT', link: TEL, pola: { retencja_dni: 'Dni!:liczba' } },
    'automatyzacja.raport': { nazwa: 'Codzienny raport', opis: 'podaj wszystkie pola; godzina w zapisie 07:30', url: 'automatyzacje/raport-dzienny', metoda: 'PUT', link: '/automatyzacje', pola: { enabled: 'Włączony!:prawda', time: 'Godzina!', recipients: 'Adresy e-mail (cała lista):teksty' } },
    'automatyzacja.raport_uruchom': { nazwa: 'Codzienny raport teraz', url: 'automatyzacje/raport-dzienny/uruchom', link: '/automatyzacje', pola: {} },
    'automatyzacja.dodaj': { nazwa: 'Nowa automatyzacja', url: 'automatyzacje/reguly', link: '/automatyzacje', pola: { name: 'Nazwa!', event: 'Gdy!:' + keys(EVENTS), action: 'Zrób!:zadanie|email|webhook', params: 'Ustawienia (zadanie: {title, description, priority, assignee_id, due_days}; email: {recipients, subject, body}; webhook: {url})!:obiekt' } },
    'automatyzacja.wlacz': { nazwa: 'Włączenie lub wyłączenie automatyzacji', url: 'automatyzacje/reguly/{id}', metoda: 'PATCH', link: '/automatyzacje', pola: { ...id('Automatyzacja', 'automations'), is_active: 'Włączona!:prawda' } },
    'integracja.token': { nazwa: 'Nowy token integracji', uwaga: 'Token zobaczysz raz, po zatwierdzeniu.', url: 'automatyzacje/tokeny', link: '/automatyzacje', pola: { name: 'Nazwa!', scopes: 'Zakres!:+poczta|zadania' } },
    'integracja.token_uniewaznij': { nazwa: 'Unieważnienie tokenu integracji', url: 'automatyzacje/tokeny/{id}/uniewaznij', link: '/automatyzacje', pola: id('Token', 'integration_tokens') },
    'poczta.test': { nazwa: 'Próbny e-mail', url: 'automatyzacje/test-poczty', link: '/automatyzacje', pola: { to: 'Adres!' } },
    'kolejka.ponow': { nazwa: 'Ponowienie nieudanego zadania systemu', url: 'automatyzacje/kolejka/{id}/ponow', link: '/automatyzacje', pola: id('Zadanie systemu', 'jobs') }
  }),
  'automatyzacja.usun': usun('Usunięcie automatyzacji', 'automatyzacje/reguly/{id}', 'Automatyzacja', 'automations', '/automatyzacje'),
  'telefon.test': { nazwa: 'Próbne połączenie asystenta telefonicznego', url: 'asystent/integracja/test', link: TEL, pola: {} },
  'telefon.rozmowa': { nazwa: 'Ocena rozmowy telefonicznej', url: 'asystent/rozmowy/{id}/ocena', link: TEL, pola: { ...id('Rozmowa', 'phone_calls'), status: 'Ocena!:nowa|sprawdzona|blad_danych', uwaga: 'Uwaga' } },
  'telefon.zgloszenie': { nazwa: 'Obsługa zgłoszenia telefonicznego', url: 'asystent/zgloszenia/{id}', metoda: 'PATCH', link: TEL, pola: { ...id('Zgłoszenie', 'phone_requests'), status: 'Status:nowe|w_toku|zalatwione|anulowane', notatka: 'Notatka' } },

  // ---------- własne ustawienia ----------
  'powiadomienia.przeczytane': { nazwa: 'Powiadomienia oznaczone jako przeczytane', url: 'powiadomienia/przeczytane', link: '/start', pola: {} },
  'powiadomienia.ustawienia': { nazwa: 'Kopie powiadomień na e-mail', url: 'powiadomienia/ustawienia', metoda: 'PUT', link: '/konto', pola: { notify_email: 'Włączone!:prawda' } },
  'powiadomienia.test': { nazwa: 'Próbne powiadomienie dla mnie', url: 'powiadomienia/test', link: '/konto', pola: {} },
  'widok.usun': usun('Usunięcie zapisanego widoku', 'widoki/{id}', 'Widok', 'user_views', '/start')
};
for (const a of Object.values(PELNE)) a.pelny = true;

// Zapisy, których Agent celowo nie robi. Klucz = metoda i trasa („*” = dowolny dalszy ciąg).
const ZALACZNIK = 'odczyt pliku robi narzędzie wczytaj_dokument', KRYPTO = 'szyfrowanie end-to-end działa tylko w przeglądarce uczestnika rozmowy', URZ = 'dotyczy konkretnego telefonu lub przeglądarki';
const POMINIETE = {
  '* /czat/e2e/*': KRYPTO, 'POST /czat/para': KRYPTO, 'POST /czat/pokoje/:id/wiadomosci': KRYPTO + ' – wiadomości wysyłają działania wiadomosc.* i komunikat.wyslij', 'POST /czat/pokoje/:id/pliki': KRYPTO, 'POST /czat/pokoje/:id/przeczytane': 'oznacza się samo po otwarciu rozmowy',
  'PATCH /czat/wiadomosci/:id': KRYPTO + ' – Agent nie widzi treści wiadomości', 'DELETE /czat/wiadomosci/:id': KRYPTO + ' – Agent nie widzi treści wiadomości', 'PUT /czat/ustawienia': URZ,
  '* /powiadomienia/push': URZ, '* /pomocnik*': 'sam Agent AI', '* /agent*': 'sam Agent AI', '* /ghost*': 'moduł ukryty', '* /czesci*': 'moduł ukryty', '* /sprzedaz*': 'moduł ukryty', '* /eksport*': 'moduł ukryty',
  'POST /serwisy/:id/zdjecia': 'zdjęcie dodaje osoba na miejscu', 'POST /moje/serwisy/:id/zdjecia': 'zdjęcie dodaje osoba na miejscu',
  'POST /szkolenia/lekcje/:id/ukonczona': 'szkolenie kończy pracownik osobiście', 'POST /szkolenia/testy/:id/podejscie': 'test rozwiązuje pracownik osobiście',
  'POST /klienci/:id/odslon': 'odsłania pełny PESEL lub numer dokumentu – tylko człowiek na ekranie', 'POST /widoki': 'zapisuje filtry otwartego ekranu',
  'POST /d1/import/excel': ZALACZNIK, 'POST /d1/import/dokument': ZALACZNIK, 'POST /d1/import/dokument/:id/zatwierdz': 'robi to harmonogram.zapisz', 'POST /d1/mp/odczyt': ZALACZNIK, 'POST /faktury/odczyt': ZALACZNIK, 'POST /polisy/:id/dokument': 'plik polisy dodaje się na karcie polisy',
  'POST /kursy/przelicz': 'samo obliczenie, nic nie zapisuje', 'POST /oferty/kalkulacja': 'samo obliczenie, nic nie zapisuje', 'POST /ai/ustawienia/:id/test': 'próbna rozmowa z agentem na ekranie ustawień'
};
module.exports = { PELNE, POMINIETE };
