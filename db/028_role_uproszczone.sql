-- MXT – uproszczone role (decyzja właściciela 01.12.2026): Administrator / Właściciel, Kierownik, Księgowość, Pracownik.
-- Dodaje rolę „pracownik” (dawne role zostają dozwolone w bazie dla zgodności, ale nie są już nadawane) i jednorazowo
-- przenosi konta na nowe role. Role dodatkowe są zerowane – konto ma jedną rolę. Idempotentna (znacznik w mxt_maintenance).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check' AND pg_get_constraintdef(oid) LIKE '%pracownik%') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('administrator', 'wlasciciel', 'uzytkownik', 'kierownik', 'rozliczajacy',
      'ksiegowosc', 'magazynier', 'monter', 'serwisant', 'odczyty', 'ograniczony', 'pracownik'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS mxt_maintenance (key text PRIMARY KEY, done_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL DEFAULT '{}'::jsonb);
DO $$
DECLARE d jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM mxt_maintenance WHERE key = 'role-uproszczone-2026-12-01') THEN RETURN; END IF;
  -- Nowa rola = najszersza z ról konta (głównej i dodatkowych):
  --   administrator, właściciel                                   → Administrator / Właściciel
  --   pracownik biura, kierownik, osoba rozliczająca, magazynier   → Kierownik
  --   księgowość                                                  → Księgowość
  --   monter, serwisant, obsługa odczytów, dostęp ograniczony      → Pracownik
  SELECT coalesce(jsonb_object_agg(login, jsonb_build_object('z', role || CASE WHEN cardinality(extra_roles) > 0 THEN '+' || array_to_string(extra_roles, '+') ELSE '' END, 'na', nowa)), '{}'::jsonb)
    INTO d FROM (SELECT login, role, extra_roles,
      CASE WHEN ARRAY[role] || extra_roles && ARRAY['administrator', 'wlasciciel'] THEN 'administrator'
           WHEN ARRAY[role] || extra_roles && ARRAY['uzytkownik', 'kierownik', 'rozliczajacy', 'magazynier'] THEN 'kierownik'
           WHEN ARRAY[role] || extra_roles && ARRAY['ksiegowosc'] THEN 'ksiegowosc'
           ELSE 'pracownik' END AS nowa
    FROM users) x;
  UPDATE users SET role = CASE
      WHEN ARRAY[role] || extra_roles && ARRAY['administrator', 'wlasciciel'] THEN 'administrator'
      WHEN ARRAY[role] || extra_roles && ARRAY['uzytkownik', 'kierownik', 'rozliczajacy', 'magazynier'] THEN 'kierownik'
      WHEN ARRAY[role] || extra_roles && ARRAY['ksiegowosc'] THEN 'ksiegowosc'
      ELSE 'pracownik' END,
    extra_roles = '{}', updated_at = now();
  INSERT INTO mxt_maintenance (key, details) VALUES ('role-uproszczone-2026-12-01', d);
END $$;
