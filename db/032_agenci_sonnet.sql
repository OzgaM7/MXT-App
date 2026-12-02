-- MXT – agenci AI bez modelu Opus (decyzja właściciela 02.12.2026: koszt). Domyślny model: Claude Sonnet 5.5.
-- Jednorazowo (znacznik w mxt_maintenance): agenci ustawieni na Opus przechodzą na Sonnet. Prompty, limity i pozostałe
-- ustawienia bez zmian. Model każdego agenta można później zmienić w Ustawieniach AI. Idempotentna.

ALTER TABLE agent_settings ALTER COLUMN model SET DEFAULT 'claude-sonnet-5-5';

CREATE TABLE IF NOT EXISTS mxt_maintenance (key text PRIMARY KEY, done_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL DEFAULT '{}'::jsonb);
DO $$
DECLARE d jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM mxt_maintenance WHERE key = 'agenci-bez-opus-2026-12-02') THEN RETURN; END IF;
  SELECT coalesce(jsonb_agg(agent_id ORDER BY agent_id), '[]'::jsonb) INTO d FROM agent_settings WHERE model = 'claude-opus-5-5';
  UPDATE agent_settings SET model = 'claude-sonnet-5-5', updated_at = now() WHERE model = 'claude-opus-5-5';
  INSERT INTO mxt_maintenance (key, details) VALUES ('agenci-bez-opus-2026-12-02', jsonb_build_object('z', 'claude-opus-5-5', 'na', 'claude-sonnet-5-5', 'agenci', d));
END $$;
