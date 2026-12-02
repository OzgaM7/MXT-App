-- MXT – montaż na osiedlu kończony budynek po budynku (02.12.2026). Idempotentna, tylko dodaje.
-- Monter zgłasza z telefonu „Zakończ montaż na budynku”: który budynek (adres z montażu albo wpisany) i w którym dniu.
-- Pierwszy zakończony budynek: montaż „W toku”; wszystkie budynki: „Wykonany” (biuro dostaje powiadomienie i robi protokół odbioru).
-- Pomyłkę monter cofa (wpis zostaje w historii z datą cofnięcia); ten sam budynek nie może być zakończony dwa razy.

CREATE TABLE IF NOT EXISTS installation_buildings_done (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_id uuid NOT NULL REFERENCES installations(id) ON DELETE CASCADE,
  building        text NOT NULL CHECK (length(btrim(building)) BETWEEN 1 AND 200),
  work_date       date NOT NULL,
  devices_count   int CHECK (devices_count IS NULL OR devices_count >= 0),
  notes           text NOT NULL DEFAULT '',
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_at    timestamptz,
  cancelled_by    uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS installation_buildings_done_inst_idx ON installation_buildings_done (installation_id);
-- Ten sam budynek (bez względu na wielkość liter i spacje) – jeden aktywny wpis na montaż.
CREATE UNIQUE INDEX IF NOT EXISTS installation_buildings_done_uniq ON installation_buildings_done (installation_id, lower(btrim(building))) WHERE cancelled_at IS NULL;
ALTER TABLE installation_buildings_done ENABLE ROW LEVEL SECURITY;
