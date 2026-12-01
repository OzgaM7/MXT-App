-- MXT – Communication Hub: komunikator pracowników (01.12.2026).
-- Wiadomości prywatne 1:1 między kontami oraz komunikaty administratora do wszystkich pracowników.
-- Tylko nowe tabele – istniejące dane nie są zmieniane. Idempotentna (uruchamiana przy każdym starcie).

CREATE TABLE IF NOT EXISTS chat_messages (
  id            bigserial PRIMARY KEY,
  sender_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id  uuid REFERENCES users(id) ON DELETE CASCADE,    -- NULL = komunikat do wszystkich pracowników
  body          text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz,                                   -- wiadomości prywatne: odczyt przez odbiorcę
  CHECK (recipient_id IS NULL OR recipient_id <> sender_id)
);
CREATE INDEX IF NOT EXISTS chat_messages_pair_idx ON chat_messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at DESC) WHERE recipient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_messages_unread_idx ON chat_messages (recipient_id, sender_id) WHERE read_at IS NULL AND recipient_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_messages_broadcast_idx ON chat_messages (created_at DESC) WHERE recipient_id IS NULL;

-- Odczyt komunikatów do wszystkich (osobno dla każdego konta).
CREATE TABLE IF NOT EXISTS chat_broadcast_reads (
  message_id  bigint NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);
