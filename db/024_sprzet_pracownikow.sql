-- MXT – ewidencja sprzętu wydanego pracownikom (decyzja właściciela 30.11.2026). Idempotentna, tylko dodaje.
-- Zastępuje w menu działu zakładkę „Urządzenia” (urządzenia pomiarowe i reklamacje zostają w bazie bez zmian).

CREATE TABLE IF NOT EXISTS equipment (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),        -- np. wkrętarka, laptop, telefon
  serial_no      text NOT NULL DEFAULT '',                                     -- numer seryjny / inwentarzowy (opcjonalnie)
  quantity       int NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  installer_id   uuid REFERENCES installers(id),                               -- pracownik, któremu wydano sprzęt
  department_id  text NOT NULL DEFAULT 'podzielniki-i-montaze',
  issued_at      date NOT NULL DEFAULT current_date,
  notes          text NOT NULL DEFAULT '',
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS equipment_installer_idx ON equipment (installer_id);
ALTER TABLE equipment ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS equipment_touch ON equipment;
CREATE TRIGGER equipment_touch BEFORE UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION mxt_touch_updated_at();
