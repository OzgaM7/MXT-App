-- MXT – Strefa bezpieczeństwa: właściciel systemu, blokady i terminy dostępu, uprawnienia indywidualne, sesje i urządzenia,
-- 2FA i klucze dostępu, limity logowania, niezmienny dziennik, alerty, zgody na eksport, kosz, historia kopii zapasowych.
-- Tylko dodaje (kolumny, tabele, wyzwalacze) – nie usuwa ani nie zmienia istniejących danych. Idempotentna.
-- Cofnięcie: db/cofnij/036_strefa_bezpieczenstwa.cofnij (opis w docs/BEZPIECZENSTWO.md).

-- ---------- konta ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_owner            boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_at          timestamptz;                       -- blokada (np. podejrzenie przejęcia); dane i historia zostają
ALTER TABLE users ADD COLUMN IF NOT EXISTS blocked_reason      text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_expires_at   timestamptz;                       -- termin wygaśnięcia dostępu
ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password_until timestamptz;                       -- hasło tymczasowe działa najwyżej do tej chwili
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS require_2fa         boolean NOT NULL DEFAULT false;    -- 2FA wymuszone na tym koncie
ALTER TABLE users ADD COLUMN IF NOT EXISTS twofa_due_at        timestamptz;                       -- do kiedy konto musi włączyć 2FA (okres przejściowy)
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret         text;                              -- zaszyfrowany AES-256-GCM (lib/secrets.js)
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at     timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step      bigint NOT NULL DEFAULT 0;         -- ten sam kod nie działa drugi raz
CREATE UNIQUE INDEX IF NOT EXISTS users_one_owner_uidx ON users (is_owner) WHERE is_owner;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check' AND pg_get_constraintdef(oid) LIKE '%agent_ubezp%') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('administrator', 'wlasciciel', 'uzytkownik', 'kierownik', 'rozliczajacy',
      'ksiegowosc', 'magazynier', 'monter', 'serwisant', 'odczyty', 'ograniczony', 'pracownik', 'agent_ubezp'));
  END IF;
END $$;

-- Właściciel systemu: jednorazowo konto m.ozga (właściciel MXT). Później rolę przenosi wyłącznie sam właściciel.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM mxt_maintenance WHERE key = 'wlasciciel-systemu-2026-12') THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE is_owner) THEN
    UPDATE users SET is_owner = true WHERE login = 'm.ozga' AND role = 'administrator' AND is_active;
  END IF;
  IF EXISTS (SELECT 1 FROM users WHERE is_owner) THEN
    INSERT INTO mxt_maintenance (key, details) VALUES ('wlasciciel-systemu-2026-12', '{"konto": "m.ozga"}');
  END IF;
END $$;

-- Ochrona konta właściciela w samej bazie: błąd w aplikacji nie wystarczy, żeby je zablokować, usunąć, zdegradować ani podmienić hasło.
-- Zmiana wymaga ustawienia mxt.wlasciciel = 'tak' w tej samej transakcji (robi to tylko kod działający w imieniu właściciela).
CREATE OR REPLACE FUNCTION mxt_chron_wlasciciela() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('mxt.wlasciciel', true), '') = 'tak' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_owner THEN RAISE EXCEPTION 'Konto właściciela jest chronione.' USING ERRCODE = 'MXT01'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_owner THEN RAISE EXCEPTION 'Rolę właściciela nadaje tylko właściciel.' USING ERRCODE = 'MXT01'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.is_owner IS DISTINCT FROM OLD.is_owner OR (OLD.is_owner AND (NEW.role <> OLD.role OR NOT NEW.is_active OR NEW.login <> OLD.login
      OR NEW.blocked_at IS NOT NULL OR NEW.access_expires_at IS NOT NULL OR NEW.password_hash <> OLD.password_hash
      OR NEW.totp_secret IS DISTINCT FROM OLD.totp_secret OR NEW.totp_enabled_at IS DISTINCT FROM OLD.totp_enabled_at)) THEN
    RAISE EXCEPTION 'Konto właściciela jest chronione.' USING ERRCODE = 'MXT01';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mxt_wlasciciel ON users;
CREATE TRIGGER mxt_wlasciciel BEFORE INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION mxt_chron_wlasciciela();

-- ---------- uprawnienia: role indywidualne i wyjątki dla konta ----------
CREATE TABLE IF NOT EXISTS access_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  base_role  text NOT NULL,
  access     jsonb NOT NULL DEFAULT '{}'::jsonb,      -- { "obszar.czynnosc": true | false } – różnice względem roli bazowej
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS access_roles_name_uidx ON access_roles (lower(name));
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_role_id uuid REFERENCES access_roles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS user_access (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        text NOT NULL CHECK (key ~ '^[a-z_]+\.[a-z_]+$'),   -- obszar.czynnosc
  allow      boolean NOT NULL,
  expires_at timestamptz,                                          -- uprawnienie tymczasowe
  reason     text NOT NULL DEFAULT '',
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- ---------- sesje i urządzenia ----------
CREATE TABLE IF NOT EXISTS user_devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    text NOT NULL,                        -- skrót losowego znacznika urządzenia (ciasteczko HttpOnly)
  label         text NOT NULL DEFAULT '',             -- np. „Chrome · Windows”
  kind          text NOT NULL DEFAULT '',             -- komputer / telefon / tablet
  ip            text,
  country       text NOT NULL DEFAULT '',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  trusted_until timestamptz,                          -- do tej chwili logowanie bez drugiego składnika
  UNIQUE (user_id, token_hash)
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id           uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip           text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS country      text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS label        text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS kind         text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device_id    uuid REFERENCES user_devices(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS method       text NOT NULL DEFAULT 'haslo';   -- haslo / 2fa / kod / klucz / zaufane
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pending      boolean NOT NULL DEFAULT false;  -- hasło poprawne, brak drugiego składnika: bez dostępu
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS reauth_at    timestamptz;                     -- ostatnie ponowne potwierdzenie tożsamości
CREATE UNIQUE INDEX IF NOT EXISTS sessions_id_uidx ON sessions (id);

-- ---------- 2FA: kody odzyskiwania, klucze dostępu, jednorazowe wyzwania ----------
CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code_hash)
);
CREATE TABLE IF NOT EXISTS passkeys (
  id            text PRIMARY KEY,                     -- identyfikator klucza (base64url)
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key    bytea NOT NULL,
  counter       bigint NOT NULL DEFAULT 0,
  transports    text[] NOT NULL DEFAULT '{}',
  name          text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz
);
CREATE INDEX IF NOT EXISTS passkeys_user_idx ON passkeys (user_id);
CREATE TABLE IF NOT EXISTS auth_challenges (
  challenge  text PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose    text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS login_limits (
  key           text PRIMARY KEY,                     -- skrót: login + adres, login, adres
  fails         int NOT NULL DEFAULT 0,
  last_at       timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz
);

-- ---------- dziennik: moduł, wartości przed i po, brak możliwości zmiany ----------
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS module    text;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS old_value jsonb;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS new_value jsonb;
CREATE INDEX IF NOT EXISTS audit_logs_action_ts_idx ON audit_logs (action, ts DESC);
CREATE INDEX IF NOT EXISTS audit_logs_module_ts_idx ON audit_logs (module, ts DESC);
CREATE INDEX IF NOT EXISTS audit_logs_actor_ts_idx ON audit_logs (actor_id, ts DESC);
-- Zmiana wpisu: nigdy. Usunięcie: tylko retencja (mxt.retencja = 'tak') i tylko wpisy starsze niż 12 miesięcy.
CREATE OR REPLACE FUNCTION mxt_dziennik_staly() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND coalesce(current_setting('mxt.retencja', true), '') = 'tak' AND OLD.ts < now() - interval '365 days' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Dziennika zdarzeń nie można zmieniać ani usuwać.' USING ERRCODE = 'MXT02';
END $$;
DROP TRIGGER IF EXISTS mxt_dziennik ON audit_logs;
CREATE TRIGGER mxt_dziennik BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION mxt_dziennik_staly();
CREATE OR REPLACE FUNCTION mxt_dziennik_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Dziennika zdarzeń nie można wyczyścić.' USING ERRCODE = 'MXT02'; END $$;
DROP TRIGGER IF EXISTS mxt_dziennik_t ON audit_logs;
CREATE TRIGGER mxt_dziennik_t BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION mxt_dziennik_truncate();
-- Pieczęcie: skrót kolejnych porcji dziennika, każda zawiera skrót poprzedniej. Wykrywają zmianę zrobioną z pominięciem aplikacji.
CREATE TABLE IF NOT EXISTS audit_seals (
  id         bigserial PRIMARY KEY,
  from_id    bigint NOT NULL,
  to_id      bigint NOT NULL,
  rows       int NOT NULL,
  hash       text NOT NULL,
  prev_hash  text NOT NULL DEFAULT '',
  purged_at  timestamptz,                             -- wpisy usunięte zgodnie z retencją
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- alerty ----------
CREATE TABLE IF NOT EXISTS security_alerts (
  id         bigserial PRIMARY KEY,
  ts         timestamptz NOT NULL DEFAULT now(),
  last_ts    timestamptz NOT NULL DEFAULT now(),
  count      int NOT NULL DEFAULT 1,
  kind       text NOT NULL,
  level      text NOT NULL CHECK (level IN ('krytyczny', 'uwaga', 'info')),
  title      text NOT NULL,
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,    -- konto, którego dotyczy
  dedup      text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'nowy' CHECK (status IN ('nowy', 'w_toku', 'zamkniety')),
  handled_by uuid REFERENCES users(id) ON DELETE SET NULL,
  handled_at timestamptz,
  note       text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS security_alerts_open_uidx ON security_alerts (kind, dedup) WHERE status <> 'zamkniety';
CREATE INDEX IF NOT EXISTS security_alerts_ts_idx ON security_alerts (ts DESC);

-- ---------- eksport: zgody właściciela na duże zestawienia ----------
CREATE TABLE IF NOT EXISTS export_requests (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path       text NOT NULL,
  label      text NOT NULL DEFAULT '',
  rows       int NOT NULL DEFAULT 0,
  status     text NOT NULL DEFAULT 'oczekuje' CHECK (status IN ('oczekuje', 'zgoda', 'odmowa', 'wykorzystana')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS export_requests_user_idx ON export_requests (user_id, path, status);

-- ---------- kosz ----------
CREATE TABLE IF NOT EXISTS deleted_records (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name  text NOT NULL,
  record_id   text NOT NULL,
  label       text NOT NULL DEFAULT '',
  rows        jsonb NOT NULL,                         -- [{ t: tabela, r: wiersz }] – wpis i wiersze usuwane razem z nim
  links       jsonb NOT NULL DEFAULT '[]'::jsonb,     -- powiązania wyczyszczone przy usunięciu
  deleted_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_at  timestamptz NOT NULL DEFAULT now(),
  restored_by uuid REFERENCES users(id) ON DELETE SET NULL,
  restored_at timestamptz
);
CREATE INDEX IF NOT EXISTS deleted_records_at_idx ON deleted_records (deleted_at DESC);

-- ---------- kopie zapasowe ----------
CREATE TABLE IF NOT EXISTS backups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  trigger      text NOT NULL DEFAULT 'reczna' CHECK (trigger IN ('reczna', 'harmonogram')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'w_toku' CHECK (status IN ('w_toku', 'ok', 'blad')),
  place        text NOT NULL DEFAULT '' CHECK (place IN ('', 'zewnetrzne', 'pobrana', 'tymczasowa')),
  object_key   text NOT NULL DEFAULT '',
  size_bytes   bigint,
  sha256       text NOT NULL DEFAULT '',
  tables       int,
  rows         bigint,
  verified_at  timestamptz,                           -- plik odczytany ponownie, odszyfrowany, wiersze przeliczone
  restore_ok   boolean,                               -- próba odtworzenia w tabelach tymczasowych
  restore_at   timestamptz,
  removed_at   timestamptz,                           -- plik usunięty z magazynu zgodnie z ustawieniem
  error        text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS backups_started_idx ON backups (started_at DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['access_roles', 'user_access', 'user_devices', 'recovery_codes', 'passkeys', 'auth_challenges', 'login_limits',
    'audit_seals', 'security_alerts', 'export_requests', 'deleted_records', 'backups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
