-- MXT – jednorazowe usunięcie danych testowych z produkcji (polecenie właściciela 01.12.2026: „Usuń wszystkie testowe dane”).
-- Usuwane są WYŁĄCZNIE wpisy o podanych identyfikatorach (spis z produkcji 01.12.2026) i tylko wtedy, gdy nadal
-- mają oznaczenie testowe ([TEST] w nazwie, konta test.*, rozmowa oznaczona jako testowa), oraz – na wyraźne polecenie
-- właściciela – anulowane zadanie „Faktura” i budynek „Dziewulskiego 21” (sprawdzane po nazwie). Znacznik w mxt_maintenance
-- sprawia, że blok wykonuje się raz – kolejne starty aplikacji go pomijają.
-- Zależności: wiersz, który nie może istnieć bez wpisu testowego (kolumna NOT NULL), jest usuwany razem z nim;
-- w pozostałych wierszach odwołanie jest czyszczone (NULL) – np. „utworzył” w prawdziwych wpisach zostaje bez konta testowego.

CREATE TABLE IF NOT EXISTS mxt_maintenance (
  key      text PRIMARY KEY,
  done_at  timestamptz NOT NULL DEFAULT now(),
  details  jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE mxt_maintenance ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION mxt_purge(tbl regclass, ids uuid[], depth int DEFAULT 0) RETURNS int LANGUAGE plpgsql AS $$
DECLARE r record; child uuid[]; total int := 0; n int := 0; has_id boolean;
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN 0; END IF;
  IF depth > 6 THEN RAISE EXCEPTION 'mxt_purge: zbyt głębokie powiązania (%)', tbl; END IF;
  FOR r IN SELECT c.conrelid::regclass AS ref, a.attname AS col, a.attnotnull AS nn, c.confdeltype::text AS dt
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = tbl AND array_length(c.conkey, 1) = 1 LOOP
    CONTINUE WHEN r.dt IN ('c', 'n');            -- ON DELETE CASCADE / SET NULL – zrobi to baza
    IF r.nn THEN
      SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = r.ref AND attname = 'id' AND NOT attisdropped) INTO has_id;
      IF has_id THEN
        EXECUTE format('SELECT array_agg(id) FROM %s WHERE %I = ANY($1)', r.ref, r.col) INTO child USING ids;
        total := total + mxt_purge(r.ref, child, depth + 1);
      ELSE
        EXECUTE format('DELETE FROM %s WHERE %I = ANY($1)', r.ref, r.col) USING ids;
      END IF;
    ELSE
      BEGIN
        EXECUTE format('UPDATE %s SET %I = NULL WHERE %I = ANY($1)', r.ref, r.col, r.col) USING ids;
      EXCEPTION WHEN check_violation OR not_null_violation THEN
        -- wiersz nie może istnieć bez tego odwołania (np. zlecenie zatwierdzone bez serwisanta) – jest częścią danych testowych
        EXECUTE format('SELECT array_agg(id) FROM %s WHERE %I = ANY($1)', r.ref, r.col) INTO child USING ids;
        total := total + mxt_purge(r.ref, child, depth + 1);
      END;
    END IF;
  END LOOP;
  EXECUTE format('DELETE FROM %s WHERE id = ANY($1)', tbl) USING ids;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN total + n;
END $$;

DO $$
DECLARE d jsonb := '{}'::jsonb; ids uuid[]; n int;
BEGIN
  IF EXISTS (SELECT 1 FROM mxt_maintenance WHERE key = 'usun-dane-testowe-2026-12-01') THEN RETURN; END IF;

  -- montaż [TEST] Blok Testowy 1 (MZ/2026/002) z protokołem
  SELECT array_agg(x.id) INTO ids FROM installations x LEFT JOIN buildings b ON b.id = x.building_id
    WHERE x.id = ANY('{8cd44675-dd23-492f-9219-ff3953ea59e5}'::uuid[]) AND (b.name LIKE '[TEST]%' OR x.site_name LIKE '[TEST]%');
  n := mxt_purge('installations', ids); d := d || jsonb_build_object('montaze', n);
  -- dokumenty: protokół odbioru montażu i umowa kontraktu testowego
  SELECT array_agg(id) INTO ids FROM documents WHERE id = ANY('{a67bdb47-2a5e-44bb-ba0c-2915ff96fa7a,fd8403b4-60ec-4c58-ab34-4eaec8c74cbb}'::uuid[]);
  n := mxt_purge('documents', ids); d := d || jsonb_build_object('dokumenty', n);
  -- kontrakt KT/2026/001 [TEST] Zadanie 8 – Kujawska SM
  SELECT array_agg(id) INTO ids FROM projects WHERE id = ANY('{06941d69-5e8f-4cdf-98dd-96bec8354b56}'::uuid[]) AND title LIKE '[TEST]%';
  n := mxt_purge('projects', ids); d := d || jsonb_build_object('kontrakty', n);
  -- pracownik [TEST] Jan Test i ekipa [TEST] Ekipa testowa
  SELECT array_agg(id) INTO ids FROM installers WHERE id = ANY('{bace8258-f7f9-49ed-a821-8e0ad22b8037}'::uuid[]) AND name LIKE '[TEST]%';
  n := mxt_purge('installers', ids); d := d || jsonb_build_object('pracownicy', n);
  SELECT array_agg(id) INTO ids FROM crews WHERE id = ANY('{17df7f85-35c8-4ba5-b19e-ce706568b07f}'::uuid[]) AND name LIKE '[TEST]%';
  n := mxt_purge('crews', ids); d := d || jsonb_build_object('ekipy', n);
  -- budynki [TEST] (5)
  SELECT array_agg(id) INTO ids FROM buildings WHERE id = ANY('{6bc05f9a-ab39-41f1-99f9-f004bcedac86,485fd8a3-4df5-4354-87a6-e7b2823a5dbb,63b8a883-10fc-4b98-bde3-94e570813f64,da2c3377-6a51-4254-8269-c80fe7a58845,c94d2de2-cd9d-4080-b068-089ed5fcb485}'::uuid[]) AND name LIKE '[TEST]%';
  n := mxt_purge('buildings', ids); d := d || jsonb_build_object('budynki', n);
  -- klienci [TEST] (3)
  SELECT array_agg(id) INTO ids FROM customers WHERE id = ANY('{b59de26d-6f03-4a61-b6d0-9eac4d7063e0,1a2b982f-510c-4014-ad26-b94a52a096bf,fdd169fd-82bc-4ebd-83e0-f2e0bfb75615}'::uuid[]) AND name LIKE '[TEST]%';
  n := mxt_purge('customers', ids); d := d || jsonb_build_object('klienci', n);
  -- testowa rozmowa asystenta telefonicznego (i jej zgłoszenie)
  SELECT array_agg(id) INTO ids FROM phone_calls WHERE id = ANY('{240310bc-09b2-4d93-ad43-ca8315efde49}'::uuid[]) AND is_test;
  n := mxt_purge('phone_calls', ids); d := d || jsonb_build_object('rozmowy', n);
  -- na polecenie właściciela: anulowane zadanie „Faktura” (Apator) i budynek „Dziewulskiego 21” (Toruń, bez historii)
  SELECT array_agg(id) INTO ids FROM tasks WHERE id = ANY('{1a768ba3-8134-4baf-aaaf-fd42ce31bd26}'::uuid[]) AND title = 'Faktura' AND status = 'anulowane';
  n := mxt_purge('tasks', ids); d := d || jsonb_build_object('zadania', n);
  SELECT array_agg(id) INTO ids FROM buildings WHERE id = ANY('{ba040203-00ea-4f39-ad00-e35de52ef5d1}'::uuid[]) AND name = 'Dziewulskiego 21';
  n := mxt_purge('buildings', ids); d := d || jsonb_build_object('budynek_dziewulskiego', n);
  -- konta testowe test.biuro, test.kierownik, test.monter, test.odczyty, test.serwis
  SELECT array_agg(id) INTO ids FROM users WHERE id = ANY('{7b2febf6-871c-434d-9be5-93ef53f19627,cea1a204-e06e-4f6d-b361-b0df475b26c5,7ed75247-987a-4908-a18e-5d61aacc5fb1,9e7cb373-bd6d-4649-8068-4bfb64b157dd,911b1825-a256-48f5-92e9-6ad74bb497c8}'::uuid[]) AND login LIKE 'test.%';
  n := mxt_purge('users', ids); d := d || jsonb_build_object('konta', n);

  INSERT INTO mxt_maintenance (key, details) VALUES ('usun-dane-testowe-2026-12-01', d);
  RAISE NOTICE 'Usunięto dane testowe: %', d;
EXCEPTION WHEN OTHERS THEN
  -- Błąd: wszystkie zmiany tego bloku są wycofane (nic nie zostaje usunięte w połowie), aplikacja startuje normalnie.
  RAISE WARNING 'Usuwanie danych testowych przerwane i wycofane: %', SQLERRM;
END $$;
