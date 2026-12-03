-- MXT – Communication Hub: czaty grupowe, kanał publiczny „Ogólny” i szyfrowanie treści wiadomości w bazie (03.12.2026).
-- Nowe tabele i kolumny; istniejące wiadomości zostają (szyfruje je aplikacja przy starcie – lib/czat-szyfr.js). Idempotentna.

CREATE TABLE IF NOT EXISTS chat_rooms (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('grupa', 'publiczny')),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_public_uq ON chat_rooms (kind) WHERE kind = 'publiczny';
INSERT INTO chat_rooms (kind, name) SELECT 'publiczny', 'Ogólny' WHERE NOT EXISTS (SELECT 1 FROM chat_rooms WHERE kind = 'publiczny');

-- Członkowie grup (kanał publiczny – wszyscy, bez listy członków).
CREATE TABLE IF NOT EXISTS chat_room_members (
  room_id    uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'czlonek' CHECK (role IN ('wlasciciel', 'czlonek')),
  added_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_room_members_user_idx ON chat_room_members (user_id);

-- Do kiedy osoba przeczytała pokój (grupa albo kanał publiczny).
CREATE TABLE IF NOT EXISTS chat_room_reads (
  room_id       uuid NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES chat_rooms(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS chat_messages_room_idx ON chat_messages (room_id, created_at DESC) WHERE room_id IS NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_messages_room_xor_recipient') THEN
    ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_room_xor_recipient CHECK (room_id IS NULL OR recipient_id IS NULL);
  END IF;
END $$;

-- Treść może być zaszyfrowana (prefiks „enc1:” + AES-256-GCM, base64) – dłuższa niż 4000 znaków tekstu jawnego.
-- Limit 4000 znaków treści sprawdza aplikacja przed zaszyfrowaniem.
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'chat_messages'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%btrim(body)%' LOOP
    EXECUTE format('ALTER TABLE chat_messages DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chat_messages_body_len') THEN
    ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_body_len CHECK (length(body) BETWEEN 1 AND 12000);
  END IF;
END $$;
