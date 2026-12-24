-- MXT – Komunikator z szyfrowaniem end-to-end (24.12.2026): rozmowy prywatne i firmowe, klucze urządzeń (Olm/Megolm), pliki.
-- Tylko nowe tabele i kolumny. Dotychczasowe wiadomości zostają w chat_messages (szyfrowane kluczem serwera, bez E2EE) i są w aplikacji
-- oznaczone jako starsze. Idempotentna (uruchamiana przy każdym starcie). Cofnięcie: db/cofnij/037_komunikator_e2ee.cofnij

-- ---------- rozmowy ----------
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS strefa      text NOT NULL DEFAULT 'prywatna';
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS auto_key    text;          -- kanał tworzony z działu, projektu lub zlecenia, np. „projekt:<id>”
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS pair_key    text;          -- rozmowa 1:1: „<mniejszy id>:<większy id>”
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS pisza       text NOT NULL DEFAULT 'wszyscy';
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS znikanie_s  int  NOT NULL DEFAULT 0;
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS archived_why text NOT NULL DEFAULT '';   -- auto (projekt zakończony) / reczne
ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS reopened_at timestamptz;                 -- otwarty ręcznie mimo zakończonego projektu
ALTER TABLE chat_rooms DROP CONSTRAINT IF EXISTS chat_rooms_kind_check;
ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_kind_check CHECK (kind IN ('grupa', 'publiczny', 'para', 'kanal'));
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_rooms_strefa_check') THEN
    ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_strefa_check CHECK (strefa IN ('prywatna', 'firmowa') AND pisza IN ('wszyscy', 'admin') AND znikanie_s BETWEEN 0 AND 31536000
      AND (kind <> 'para' OR (strefa = 'prywatna' AND pair_key IS NOT NULL)) AND (kind NOT IN ('kanal', 'publiczny') OR strefa = 'firmowa')) NOT VALID;
  END IF;
END $$;
UPDATE chat_rooms SET strefa = 'firmowa', auto_key = 'ogolny', name = 'MXT – Ogólny' WHERE kind = 'publiczny' AND auto_key IS NULL;
ALTER TABLE chat_rooms VALIDATE CONSTRAINT chat_rooms_strefa_check;
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_auto_uidx ON chat_rooms (auto_key) WHERE auto_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_pair_uidx ON chat_rooms (pair_key) WHERE pair_key IS NOT NULL;

ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS zrodlo      text NOT NULL DEFAULT 'reczny';   -- auto = z uprawnień i przydziałów
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS od_id       bigint NOT NULL DEFAULT 0;        -- rozmowa prywatna: widoczne wiadomości dopiero od dołączenia
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS last_id     bigint NOT NULL DEFAULT 0;        -- ostatnia przeczytana
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS read_at     timestamptz;
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS wyciszona_do timestamptz;
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS przypieta_at timestamptz;
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS historia    text NOT NULL DEFAULT '';         -- potrzebna / wyslana (klucze starszych wiadomości kanału firmowego)
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS historia_od uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE chat_room_members ADD COLUMN IF NOT EXISTS historia_at timestamptz;
-- Osoby ręcznie usunięte z kanału automatycznego: nie wracają same.
CREATE TABLE IF NOT EXISTS chat_room_excluded (
  room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (room_id, user_id)
);

-- Rozmowy 1:1 z dotychczasowymi wiadomościami: tylko dwie osoby, które je prowadziły (właściciel nie jest dopisywany).
INSERT INTO chat_rooms (kind, strefa, name, pair_key, created_at)
  SELECT 'para', 'prywatna', 'Rozmowa', least(sender_id, recipient_id) || ':' || greatest(sender_id, recipient_id), min(created_at)
  FROM chat_messages WHERE recipient_id IS NOT NULL GROUP BY 4 ON CONFLICT DO NOTHING;
INSERT INTO chat_room_members (room_id, user_id)
  SELECT r.id, u.id FROM chat_rooms r CROSS JOIN LATERAL unnest(string_to_array(r.pair_key, ':')::uuid[]) AS x(id) JOIN users u ON u.id = x.id
  WHERE r.kind = 'para' ON CONFLICT DO NOTHING;

-- ---------- wiadomości (wyłącznie szyfrogramy) ----------
CREATE SEQUENCE IF NOT EXISTS chat_rev_seq;
CREATE TABLE IF NOT EXISTS chat_events (
  id           bigserial PRIMARY KEY,
  room_id      uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_id    uuid,                                               -- bez klucza obcego: usunięcie konta nie kasuje historii; NULL = wpis systemowy
  device_id    text,
  typ          text NOT NULL CHECK (typ IN ('wiadomosc', 'edycja', 'reakcja', 'system')),
  target_id    bigint REFERENCES chat_events(id) ON DELETE CASCADE,
  txn          uuid,
  tresc        jsonb,                                              -- szyfrogram Megolm; NULL = usunięta albo wpis systemowy
  meta         jsonb,                                              -- wpis systemowy: zdarzenie bez treści rozmów
  wazna        boolean NOT NULL DEFAULT false,
  raz          boolean NOT NULL DEFAULT false,                     -- zdjęcie lub plik jednorazowego wyświetlenia
  pliki        boolean NOT NULL DEFAULT false,
  pinned_at    timestamptz,
  pinned_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  deleted_at   timestamptz,
  deleted_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  rev          bigint NOT NULL DEFAULT nextval('chat_rev_seq'),
  UNIQUE (sender_id, txn),
  -- Baza nie przyjmie treści jawnej: dozwolone są wyłącznie pola szyfrogramu Megolm.
  CONSTRAINT chat_events_e2ee CHECK (CASE WHEN typ = 'system' THEN tresc IS NULL ELSE meta IS NULL AND (tresc IS NULL OR (
    tresc->>'algorithm' = 'm.megolm.v1.aes-sha2' AND length(tresc->>'ciphertext') BETWEEN 40 AND 200000 AND tresc->>'ciphertext' ~ '^[A-Za-z0-9+/]+$'
    AND (tresc - ARRAY['algorithm', 'ciphertext', 'device_id', 'sender_key', 'session_id']) = '{}'::jsonb)) END)
);
CREATE INDEX IF NOT EXISTS chat_events_room_idx ON chat_events (room_id, id DESC);
CREATE INDEX IF NOT EXISTS chat_events_rev_idx ON chat_events (room_id, rev);
CREATE INDEX IF NOT EXISTS chat_events_target_idx ON chat_events (target_id) WHERE target_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_events_expires_idx ON chat_events (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id    uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  owner_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  event_id   bigint REFERENCES chat_events(id) ON DELETE CASCADE,  -- NULL = jeszcze niewysłany albo paczka kluczy
  dla        uuid REFERENCES users(id) ON DELETE CASCADE,          -- zaszyfrowana paczka kluczy historii dla jednej osoby
  size       int NOT NULL,
  data       bytea NOT NULL,                                       -- plik zaszyfrowany na urządzeniu nadawcy
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_files_event_idx ON chat_files (event_id);
CREATE INDEX IF NOT EXISTS chat_files_loose_idx ON chat_files (created_at) WHERE event_id IS NULL;
CREATE TABLE IF NOT EXISTS chat_file_opens (                       -- pliki jednorazowe: kto już otworzył
  file_id   uuid NOT NULL REFERENCES chat_files(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, user_id)
);

-- ---------- klucze publiczne i urządzenia ----------
CREATE TABLE IF NOT EXISTS chat_devices (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  text NOT NULL CHECK (device_id ~ '^[A-Z0-9]{10}$'),
  token_hash text NOT NULL,                                        -- skrót znacznika urządzenia
  store_key  text NOT NULL,                                        -- klucz lokalnej bazy urządzenia (zaszyfrowany kluczem serwera); nie odszyfrowuje wiadomości
  keys       jsonb,                                                -- klucze publiczne z podpisami
  fallback   jsonb,
  fallback_uzyty boolean NOT NULL DEFAULT false,
  potwierdzone boolean NOT NULL DEFAULT false,                     -- podpis właściciela urządzenia sprawdzony przez serwer
  label      text NOT NULL DEFAULT '',
  kind       text NOT NULL DEFAULT '',
  user_device_id uuid REFERENCES user_devices(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);
CREATE TABLE IF NOT EXISTS chat_otk (                              -- jednorazowe klucze publiczne
  user_id uuid NOT NULL, device_id text NOT NULL, key_id text NOT NULL, key jsonb NOT NULL,
  PRIMARY KEY (user_id, device_id, key_id),
  FOREIGN KEY (user_id, device_id) REFERENCES chat_devices(user_id, device_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS chat_identity (                         -- tożsamość osoby: klucze publiczne, którymi potwierdza swoje urządzenia
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  master jsonb NOT NULL, self_signing jsonb NOT NULL, user_signing jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_todevice (                         -- zaszyfrowane przesyłki między urządzeniami (klucze sesji)
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL, device_id text NOT NULL,
  sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL, content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, device_id) REFERENCES chat_devices(user_id, device_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chat_todevice_dev_idx ON chat_todevice (user_id, device_id, id);
CREATE SEQUENCE IF NOT EXISTS chat_devlist_seq;
CREATE TABLE IF NOT EXISTS chat_devlist (                          -- numer ostatniej zmiany kluczy osoby
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seq bigint NOT NULL
);

-- ---------- odzyskiwanie historii: serwer przechowuje tylko szyfrogramy ----------
CREATE TABLE IF NOT EXISTS chat_backup (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  version int NOT NULL, public_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_backup_keys (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  session_id text NOT NULL, data jsonb NOT NULL,
  PRIMARY KEY (user_id, room_id, session_id)
);
CREATE TABLE IF NOT EXISTS chat_recovery (                         -- sekrety konta zaszyfrowane kodem odzyskiwania, którego serwer nie zna
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  blob jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- ustawienia osoby ----------
CREATE TABLE IF NOT EXISTS chat_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  potwierdzenia boolean NOT NULL DEFAULT true,
  aktywnosc     boolean NOT NULL DEFAULT true,
  ukryj_nadawce boolean NOT NULL DEFAULT false,
  pin_hash      text,
  blokada_klucz boolean NOT NULL DEFAULT false,                    -- odblokowanie odciskiem, twarzą lub kluczem dostępu
  blokada_min   int NOT NULL DEFAULT 5 CHECK (blokada_min BETWEEN 1 AND 240),
  blocked_at    timestamptz,                                       -- blokada komunikatora przez administratora
  blocked_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  bez_plikow    boolean NOT NULL DEFAULT false
);

-- Dostęp tylko przez aplikację (jak w migracji 036).
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['chat_room_excluded', 'chat_events', 'chat_files', 'chat_file_opens', 'chat_devices', 'chat_otk', 'chat_identity', 'chat_todevice', 'chat_devlist', 'chat_backup', 'chat_backup_keys', 'chat_recovery', 'chat_prefs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
