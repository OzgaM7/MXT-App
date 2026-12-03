-- MXT – magazyn (materiał powierzony), 03.12.2026: wczytywanie dokumentu z towarem (WZ, protokół przekazania) i edycja dokumentów.
-- Nowa tabela plików wczytanych dokumentów + dwie kolumny śladu edycji w cm_docs (tabela z migracji 034). Idempotentna.

CREATE TABLE IF NOT EXISTS cm_imports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  uuid NOT NULL REFERENCES customers(id),
  file_name    text NOT NULL DEFAULT '',
  file_mime    text NOT NULL,                       -- application/pdf, image/*, xlsx, text/csv
  file_data    bytea NOT NULL,                      -- oryginał (zdjęcie zapisane jako PDF)
  file_size    integer NOT NULL DEFAULT 0,
  sha256       text NOT NULL DEFAULT '',
  mode         text NOT NULL CHECK (mode IN ('ai', 'arkusz', 'reczny')),
  extracted    jsonb,
  ai_model     text,
  ai_usage     jsonb,
  ai_cost_usd  numeric(12, 6),
  ai_note      text NOT NULL DEFAULT '',
  doc_id       uuid REFERENCES cm_docs(id) ON DELETE SET NULL,   -- przyjęcie zapisane z tego pliku
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cm_imports_doc_idx ON cm_imports (doc_id);
CREATE INDEX IF NOT EXISTS cm_imports_sha_idx ON cm_imports (customer_id, sha256);
ALTER TABLE cm_imports ENABLE ROW LEVEL SECURITY;

ALTER TABLE cm_docs ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE cm_docs ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES users(id);
