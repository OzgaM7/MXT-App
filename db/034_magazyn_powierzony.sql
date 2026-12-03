-- MXT – magazyn materiału powierzonego przez zleceniodawców (03.12.2026), dział Ciepłomierze i podzielniki.
-- Zleceniodawca (np. Mertona, Apator Powogaz) ma własny katalog pozycji (własne oznaczenia). Materiał przekazuje pod konkretny
-- projekt – każdy projekt to osobny podmagazyn. Reguły (wymuszane w bazie):
--   - pozycja jednego zleceniodawcy nie trafi do dokumentu innego zleceniodawcy,
--   - dokument dotyczy projektu tego samego zleceniodawcy,
--   - nie ma przesunięć między projektami (brak takiego rodzaju dokumentu).
-- Ruchy: PRZ przyjęcie od zleceniodawcy, WYD wydanie pracownikowi, ZWR zwrot od pracownika, ZUZ zużycie (zamontowano),
-- ZWZ zwrot do zleceniodawcy, KOR korekta stanu magazynu (inwentaryzacja, + albo −). Tylko nowe tabele. Idempotentna.

-- Zleceniodawcy magazynu: klienci jawnie dodani jako przekazujący materiał (nie każdy klient działu).
CREATE TABLE IF NOT EXISTS cm_clients (
  customer_id  uuid PRIMARY KEY REFERENCES customers(id),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cm_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  uuid NOT NULL REFERENCES customers(id),
  symbol       text NOT NULL CHECK (length(btrim(symbol)) BETWEEN 1 AND 60),   -- oznaczenie zleceniodawcy
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 200),
  unit         text NOT NULL DEFAULT 'szt.' CHECK (length(unit) BETWEEN 1 AND 10),
  notes        text NOT NULL DEFAULT '',
  is_active    boolean NOT NULL DEFAULT true,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cm_items_symbol_uidx ON cm_items (customer_id, lower(btrim(symbol)));

CREATE TABLE IF NOT EXISTS cm_docs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         text NOT NULL UNIQUE,
  kind           text NOT NULL CHECK (kind IN ('PRZ', 'WYD', 'ZWR', 'ZUZ', 'ZWZ', 'KOR')),
  doc_date       date NOT NULL DEFAULT current_date,
  customer_id    uuid NOT NULL REFERENCES customers(id),
  project_id     uuid NOT NULL REFERENCES projects(id),
  installer_id   uuid REFERENCES installers(id),                -- pracownik (WYD, ZWR, ZUZ)
  ext_no         text NOT NULL DEFAULT '',                      -- numer dokumentu zleceniodawcy (np. WZ, protokół przekazania)
  note           text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'zatwierdzony' CHECK (status IN ('zatwierdzony', 'anulowany')),
  cancel_reason  text NOT NULL DEFAULT '',
  cancelled_at   timestamptz,
  cancelled_by   uuid REFERENCES users(id),
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind NOT IN ('WYD', 'ZWR', 'ZUZ') OR installer_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS cm_docs_project_idx ON cm_docs (project_id, doc_date);
CREATE INDEX IF NOT EXISTS cm_docs_customer_idx ON cm_docs (customer_id, doc_date);

-- Pozycje dokumentu: ilość dodatnia; korekta (KOR) może być ujemna (zmniejszenie stanu).
CREATE TABLE IF NOT EXISTS cm_lines (
  id       bigserial PRIMARY KEY,
  doc_id   uuid NOT NULL REFERENCES cm_docs(id) ON DELETE CASCADE,
  item_id  uuid NOT NULL REFERENCES cm_items(id),
  qty      numeric(14, 3) NOT NULL CHECK (qty <> 0)
);
CREATE INDEX IF NOT EXISTS cm_lines_doc_idx ON cm_lines (doc_id);
CREATE INDEX IF NOT EXISTS cm_lines_item_idx ON cm_lines (item_id);

-- Reguły zleceniodawcy w bazie (niezależnie od aplikacji).
CREATE OR REPLACE FUNCTION cm_check_doc() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.customer_id = NEW.customer_id) THEN
    RAISE EXCEPTION 'Projekt nie należy do tego zleceniodawcy.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cm_docs_check ON cm_docs;
CREATE TRIGGER cm_docs_check BEFORE INSERT OR UPDATE OF customer_id, project_id ON cm_docs FOR EACH ROW EXECUTE FUNCTION cm_check_doc();

CREATE OR REPLACE FUNCTION cm_check_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cm_docs d JOIN cm_items i ON i.id = NEW.item_id WHERE d.id = NEW.doc_id AND i.customer_id = d.customer_id) THEN
    RAISE EXCEPTION 'Pozycja należy do innego zleceniodawcy.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT kind INTO k FROM cm_docs WHERE id = NEW.doc_id;
  IF k <> 'KOR' AND NEW.qty < 0 THEN RAISE EXCEPTION 'Ilość musi być dodatnia.' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cm_lines_check ON cm_lines;
CREATE TRIGGER cm_lines_check BEFORE INSERT OR UPDATE ON cm_lines FOR EACH ROW EXECUTE FUNCTION cm_check_line();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cm_clients', 'cm_items', 'cm_docs', 'cm_lines'] LOOP EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); END LOOP;
END $$;
