-- MXT – import faktur (PDF / skan, odczyt AI) w finansach działu (01.12.2026).
-- Tylko nowe kolumny (z wartościami domyślnymi) – istniejące dane nie są zmieniane. Idempotentna.

-- Wczytane pliki: oprócz umów montażowych także faktury (plik PDF zostaje przy wpisie finansowym).
ALTER TABLE doc_imports ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'montaz';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'doc_imports_purpose_check') THEN
    ALTER TABLE doc_imports ADD CONSTRAINT doc_imports_purpose_check CHECK (purpose IN ('montaz', 'faktura'));
  END IF;
END $$;

-- Wpis finansowy: plik faktury, kontrahent (sprzedawca kosztu albo nabywca spoza CRM), kwota brutto (informacyjnie).
ALTER TABLE finance ADD COLUMN IF NOT EXISTS invoice_file_id uuid REFERENCES doc_imports(id);
ALTER TABLE finance ADD COLUMN IF NOT EXISTS counterparty text NOT NULL DEFAULT '';
ALTER TABLE finance ADD COLUMN IF NOT EXISTS counterparty_tax_id text NOT NULL DEFAULT '';
ALTER TABLE finance ADD COLUMN IF NOT EXISTS amount_gross numeric(14, 2);
CREATE INDEX IF NOT EXISTS finance_invoice_no_idx ON finance (lower(trim(invoice_no))) WHERE invoice_no <> '';
