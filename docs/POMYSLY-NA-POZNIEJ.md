# Pomysły na później

## Express Parts (Części samochodowe) i GHOST – wracamy w drugiej połowie 2027 r.

Decyzja z 22.12.2026: oba moduły są ukryte w całej aplikacji. Kod i dane zostają. Na produkcji dział części był w dniu ukrycia pusty (0 zamówień, klientów i wpisów finansowych).
Włączenie: `lib/ukryte.js` albo zmienna `UKRYTE_MODULY` na serwerze. Proces sprzedaży części jest cały czas sprawdzany testami.

## Telefoniczny agent AI (Pipecat + Claude) – zapisane 2026-12-09

**Źródło:** post na Instagramie (neuralka), „Telefoniczny agent za 8 000 USD”. Teza posta: Claude jako mózg agenta głosowego na otwartej bibliotece [pipecat-ai/pipecat](https://github.com/pipecat-ai/pipecat) odbiera telefony, rezerwuje zlecenia i wpisuje je do kalendarza. Firmy płacą za taką „recepcjonistkę, która nigdy nie śpi”.

**Stan w MXT:** to już jest zbudowane, ale jeszcze nie uruchomione.
- Bot **„Ola”** w folderze `recepcja/` (Pipecat, Twilio, Deepgram, Claude Haiku, Cartesia/ElevenLabs). Szczegóły w `recepcja/README.md`.
- Bot odbiera telefon 24/7, sprawdza wolne terminy, rezerwuje wizyty, przyjmuje zgłoszenia i przekazuje rozmowę do pracownika.
- Każda rozmowa trafia do aplikacji MXT, do modułu „Asystent telefoniczny” (menu → Firma). Wizyta serwisowa od razu staje się zleceniem w module Serwisy.
- Ma 35 testów bez sieci.

**Co zostało do uruchomienia:**
1. Konto Twilio i pakiet regulacyjny MXT (KRS/CEIDG, adres), zakup polskiego numeru.
2. Klucze do Deepgram, Cartesia (albo ElevenLabs) i Anthropic.
3. Serwer dla `recepcja/server.py` i webhook numeru ustawiony na `/voice` (awaryjnie `/awaria`).
4. Token webhooka z zakładki „Integracja z botem” w aplikacji.
5. RODO: klauzula informacyjna, umowy powierzenia z dostawcami, decyzja o nagrywaniu rozmów.
6. Rozmowy próbne, potem przełączenie numeru firmowego.

**Koszt według planu:** ok. 0,03 USD za minutę, czyli ok. 30 USD za 900 minut miesięcznie. Do tego numer (ok. 3 USD) i Cartesia (49 USD miesięcznie).

**Pomysł na sprzedaż:** to samo rozwiązanie można oferować innym firmom serwisowym jako usługę.
