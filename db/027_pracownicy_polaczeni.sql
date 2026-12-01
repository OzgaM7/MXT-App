-- MXT – jedna lista pracowników (decyzja właściciela 01.12.2026). Idempotentna, tylko dodaje.
-- Pracownik (tabela installers) = osoba w firmie; konto (users) = logowanie do aplikacji (opcjonalne, powiązane 1:1).
-- Funkcje pracownika: Monter (przydział do montaży) i Serwisant (przydział do serwisów). Dla pracownika z kontem
-- funkcje odpowiadają rolom konta (monter / serwisant) – aplikacja pilnuje zgodności w obie strony.

ALTER TABLE installers ADD COLUMN IF NOT EXISTS is_monter boolean NOT NULL DEFAULT false;
ALTER TABLE installers ADD COLUMN IF NOT EXISTS is_serwisant boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS installers_user_uniq ON installers (user_id) WHERE user_id IS NOT NULL;

-- Jednorazowe połączenie list (znacznik w mxt_maintenance – przy kolejnych startach blok jest pomijany).
CREATE TABLE IF NOT EXISTS mxt_maintenance (key text PRIMARY KEY, done_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL DEFAULT '{}'::jsonb);
DO $$
DECLARE linked int := 0; created int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM mxt_maintenance WHERE key = 'pracownicy-polaczenie-2026-12-01') THEN RETURN; END IF;
  -- dotychczasowi pracownicy działu byli przydzielani do montaży
  UPDATE installers SET is_monter = true;
  -- pracownik bez konta + konto bez pracownika o tym samym imieniu i nazwisku (tylko jednoznaczne dopasowanie)
  WITH m AS (
    SELECT i.id AS iid, min(u.id::text)::uuid AS uid FROM installers i
      JOIN users u ON lower(btrim(u.full_name)) = lower(btrim(i.name)) AND btrim(u.full_name) <> ''
      WHERE i.user_id IS NULL AND NOT EXISTS (SELECT 1 FROM installers x WHERE x.user_id = u.id)
      GROUP BY i.id HAVING count(*) = 1),
    uq AS (SELECT * FROM m WHERE uid IN (SELECT uid FROM m GROUP BY uid HAVING count(*) = 1))
  UPDATE installers i SET user_id = uq.uid FROM uq WHERE i.id = uq.iid;
  GET DIAGNOSTICS linked = ROW_COUNT;
  -- każde konto bez pracownika – nowy pracownik (imię i nazwisko, telefon, e-mail, stanowisko z konta)
  INSERT INTO installers (name, phone, email, position, user_id, is_active, department_id)
    SELECT coalesce(nullif(btrim(u.full_name), ''), u.login), coalesce(u.phone, ''), coalesce(u.email, ''), coalesce(u.position, ''), u.id, u.is_active, 'podzielniki-i-montaze'
    FROM users u WHERE NOT EXISTS (SELECT 1 FROM installers i WHERE i.user_id = u.id);
  GET DIAGNOSTICS created = ROW_COUNT;
  -- funkcje z ról kont
  UPDATE installers i SET is_monter = i.is_monter OR (u.role = 'monter' OR 'monter' = ANY(u.extra_roles)),
      is_serwisant = i.is_serwisant OR (u.role = 'serwisant' OR 'serwisant' = ANY(u.extra_roles))
    FROM users u WHERE u.id = i.user_id;
  -- i odwrotnie: funkcje pracownika → role dodatkowe konta (konto i pracownik mają od teraz te same funkcje)
  UPDATE users u SET extra_roles = (SELECT array_agg(DISTINCT x) FROM unnest(u.extra_roles || CASE WHEN i.is_monter AND u.role <> 'monter' THEN ARRAY['monter'] ELSE '{}'::text[] END
      || CASE WHEN i.is_serwisant AND u.role <> 'serwisant' THEN ARRAY['serwisant'] ELSE '{}'::text[] END) x), updated_at = now()
    FROM installers i WHERE i.user_id = u.id AND ((i.is_monter AND u.role <> 'monter' AND NOT 'monter' = ANY(u.extra_roles))
      OR (i.is_serwisant AND u.role <> 'serwisant' AND NOT 'serwisant' = ANY(u.extra_roles)));
  INSERT INTO mxt_maintenance (key, details) VALUES ('pracownicy-polaczenie-2026-12-01', jsonb_build_object('polaczono', linked, 'utworzono', created));
END $$;
