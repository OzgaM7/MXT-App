# Bezpieczeństwo MXT App

Moduł „Strefa bezpieczeństwa”: menu → Ustawienia → Strefa bezpieczeństwa (administratorzy; część operacji tylko właściciel).

## Gdzie co jest w kodzie
| Zagadnienie | Pliki |
|---|---|
| Uprawnienia: obszar × czynność, domyślnie odmowa | `lib/bezp/dostep.js` (każda nowa trasa API musi mieć tu regułę – inaczej odpowiada 404) |
| Sesje, bezczynność, zaufane urządzenia, limity logowania | `lib/bezp/sesje.js` |
| 2FA, kody odzyskiwania, klucze dostępu | `lib/bezp/dwa.js`, `routes/logowanie.js`, `public/konto.js` |
| Hierarchia kont i ochrona właściciela | `lib/bezp/konta.js` oraz wyzwalacz `mxt_wlasciciel` w bazie |
| Dziennik, pieczęcie, retencja | `lib/bezp/dziennik.js`, `lib/audit.js`, wyzwalacze `mxt_dziennik*` |
| Alerty, eksport, kosz, maskowanie | `lib/bezp/alerty.js`, `eksport.js`, `kosz.js`, `maska.js` |
| Kopie zapasowe | `lib/bezp/kopie.js`, `lib/bezp/s3.js` |
| Ekran | `routes/bezpieczenstwo.js`, `public/bezpieczenstwo.js` |
| Testy | `test/bezpieczenstwo.js` (własna, jednorazowa baza lokalna) |

## Właściciel i administrator z pełnymi uprawnieniami
- **Właściciel** (`users.is_owner`) – jedno konto, chronione także w bazie. Tylko on nadaje pełne uprawnienia i przekazuje swoją rolę.
- **Administrator z pełnymi uprawnieniami** – wpis `system.wlasciciel` w `user_access` (Dostęp → osoba → „Nadaj pełne uprawnienia”). Może wszystko to, co właściciel: finanse, konta, ustawienia, kopie, tryb awaryjny; LOCKDOWN go nie odcina. Nie zmieni ani nie zablokuje konta właściciela. Uprawnienie znika przy zmianie roli.
- W kodzie: `D.full(user)` oznacza „może to co właściciel”, a `is_owner` – ochronę samego konta.

## Kopie zapasowe poza Render
Bez magazynu kopię wykonuje i pobiera ręcznie właściciel. Automatyczne kopie działają po ustawieniu na serwerze (Render → Environment):

| Zmienna | Znaczenie |
|---|---|
| `BACKUP_S3_ENDPOINT` | adres magazynu zgodnego z S3, np. `https://<konto>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | nazwa zasobnika (prywatnego) |
| `BACKUP_S3_KEY`, `BACKUP_S3_SECRET` | klucz z prawem zapisu, odczytu i usuwania tylko w tym zasobniku |
| `BACKUP_S3_REGION` | region; dla Cloudflare R2 zostaw puste |
| `MXT_BACKUP_KEY` | opcjonalny osobny klucz szyfrowania kopii (min. 32 znaki); bez niego używany jest `MXT_SECRET_KEY` |

Kopia ma stan „Prawidłowa” dopiero po ponownym pobraniu z magazynu, odszyfrowaniu i przeliczeniu wierszy każdej tabeli. **Bez klucza szyfrowania kopii nie da się odczytać** – przechowuj go poza Render, np. w menedżerze haseł.

### Odtworzenie
1. Utwórz nową, pustą bazę PostgreSQL.
2. Uruchom: `DATABASE_URL=<nowa baza> MXT_SECRET_KEY=<klucz> node scripts/odtworz-kopie.js plik.mxtkopia`. Skrypt odmawia pracy z niepustą bazą.
3. Ustaw na serwerze `DATABASE_URL` nowej bazy.

Powrót do dowolnej minuty (PITR) zapewnia wyłącznie hosting bazy. Aplikacja nie ma do tego wglądu – sprawdź w panelu Render.

## Właściciel stracił telefon albo hasło
1. Kod odzyskiwania („Nie mam telefonu” przy logowaniu) albo klucz dostępu.
2. Gdy ich nie ma: Render → Shell → `node scripts/odzyskaj-wlasciciela.js <login>`. Skrypt ustawia hasło tymczasowe na 24 godziny, wyłącza 2FA i tryb awaryjny oraz zostawia wpis w dzienniku. Wymaga dostępu do serwera; w aplikacji nie ma żadnej furtki.

Pozostałym osobom 2FA resetuje administrator, a administratorom – właściciel (Dostęp → osoba → Zresetuj 2FA).

## Wycofanie zmian w bazie
Migracja `db/036_strefa_bezpieczenstwa.sql` tylko dodaje tabele i kolumny. Cofa ją `db/cofnij/036_strefa_bezpieczenstwa.cofnij`:
1. Wykonaj kopię bazy.
2. Wdróż wersję aplikacji sprzed migracji (v75). Inaczej start serwera utworzy tabele ponownie.
3. `psql "$DATABASE_URL" -f db/cofnij/036_strefa_bezpieczenstwa.cofnij`

Cofnięcie usuwa dane samego modułu: alerty, kosz, wyjątki uprawnień i konfigurację 2FA. Dane firmy i dziennik zostają.

## Komunikator
Szyfrowanie end-to-end, urządzenia i kody odzyskiwania: `docs/KOMUNIKATOR.md`.

## Znane ograniczenia
- Lokalizacja z adresu IP pokazuje tylko kraj i jest przybliżona. Baza krajów jest w pakiecie npm, adresy nie są nigdzie wysyłane.
- Osoby z biura widzą cały dział, do którego mają dostęp. Pracownicy terenowi widzą tylko przydzielone im zlecenia.
- Osoba z pełnym dostępem do bazy może wyłączyć wyzwalacze. Zmianę wpisów starszych niż 5 minut wykryją pieczęcie, których bez klucza serwera nie da się przeliczyć.
- Liczniki masowego pobierania i usuwania są w pamięci serwera – działają dla jednej instancji aplikacji i zerują się przy restarcie.
