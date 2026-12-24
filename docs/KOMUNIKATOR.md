# Komunikator MXT (szyfrowanie end-to-end)

## Jak to działa
- **Biblioteka:** `@matrix-org/matrix-sdk-crypto-wasm` (Olm i Megolm, podpisy krzyżowe, porównanie symboli, kopia kluczy). Nie ma własnej kryptografii. Pliki szyfruje ta sama biblioteka, przed wysłaniem.
- **Urządzenia:** każde ma własne klucze. Nowe urządzenie potwierdza się innym urządzeniem (te same symbole) albo kodem odzyskiwania. Klucze rozmów trafiają tylko na potwierdzone urządzenia.
- **Serwer** przechowuje szyfrogramy. Baza odrzuca wiadomość bez poprawnej koperty Megolm (`chat_events_e2ee`), a przeglądarka bez gotowego szyfrowania nic nie wysyła.
- **Zmiana uczestników** wymusza nowy klucz rozmowy. Usunięta osoba nie dostaje nowych wiadomości ani kluczy do nich.
- **Starsze wiadomości** (`chat_messages`) zostają w osobnej sekcji z oznaczeniem, że nie były szyfrowane end-to-end. Serwer szyfruje je w bazie kluczem `MXT_SECRET_KEY`.

| | Prywatna | Firmowa |
|---|---|---|
| Kto czyta | tylko uczestnicy | uczestnicy, zawsze także właściciel (widoczny na liście) |
| Historia dla nowej osoby | nie | tak |
| Znikające wiadomości | do wyboru | wyłączone, włączyć może tylko administrator |
| Usuwanie | autor | autor przez ustalony czas (domyślnie 15 min), potem administrator |
| Edycja | zastępuje treść | poprzednie wersje zostają |
| Potwierdzenia odczytu | można wyłączyć | zawsze |

Kanały firmowe tworzą się i uzupełniają same (`lib/czat/kanaly.js`): Ogłoszenia, Ogólny, Zarząd, działy, Serwisy, Odczyty i grupy projektów. Skład wynika z uprawnień i przydziałów. Zakończony projekt archiwizuje rozmowę. Ukryte moduły nie mają kanałów.

## Kod
- Serwer: `routes/czat.js` (rozmowy, wiadomości, pliki), `routes/czat-e2e.js` (urządzenia, klucze, kopia, blokada), `routes/bezp-komunikator.js` (panel), `lib/czat/`.
- Przeglądarka: `public/e2e.js` (silnik), `public/czat-sesja.js` (sesja, połączenie, jedna karta), `public/czat.js` (ekran).
- Testy: `test/komunikator.js` (serwer z prawdziwą biblioteką), `test/ui-czat.js` (kilka osób i urządzeń w przeglądarce).

## Panel
Strefa bezpieczeństwa → Komunikator: stan szyfrowania, osoby, urządzenia, kanały, pliki, przechowywanie, zdarzenia i awaryjne wyłączenie. Panel nie pokazuje treści ani nazw rozmów prywatnych.

## Ograniczenia
- Aplikację podaje ten sam serwer, więc szyfrowanie w przeglądarce zakłada, że serwer i repozytorium nie zostały przejęte. Podmieniony kod mógłby odczytać wiadomości na urządzeniu.
- Serwer widzi metadane: kto, z kim, kiedy, wielkość wiadomości i plików oraz nazwy grup. Reakcje i treść są szyfrowane.
- Skład grupy podaje serwer. Zmiany składu widać w rozmowie; w rozmowie dwóch osób przeglądarka pilnuje, że są w niej tylko te dwie.
- Do osoby, która jeszcze nie zalogowała się do nowej wersji, nie można napisać (nie ma kluczy).
- Utrata wszystkich urządzeń i kodu odzyskiwania oznacza utratę zaszyfrowanej historii. Administrator jej nie odzyska.
- Jednorazowe wyświetlenie i znikanie nie chronią przed zrzutem ekranu ani zdjęciem telefonu. Plik jednorazowy, który nie jest zdjęciem, odbiorca może zapisać.
- Treść wpisana do Asystenta AI trafia na serwer i do Claude. Wiadomość przygotowana przez asystenta jest usuwana z planu po wysłaniu.
- Przeglądarka na iPhonie może usunąć klucze strony dawno nieotwieranej. Zainstaluj aplikację i zapisz kod odzyskiwania.

## Wycofanie migracji 037
`db/cofnij/037_komunikator_e2ee.cofnij` przywraca poprzedni układ. **Usuwa wiadomości E2EE i klucze**, starsze wiadomości zostają. Najpierw kopia zapasowa, potem wdrożenie wersji 77.
