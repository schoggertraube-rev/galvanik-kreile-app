-- Ausschließlich TEST-Daten im isolierten Replay. Alle Änderungen werden zurückgerollt.
BEGIN;
DO $abnahme$
DECLARE
  mandant text := 'TEST-B3B-' || gen_random_uuid()::text;
  akteur uuid := gen_random_uuid();
  eingang uuid := gen_random_uuid();
  datei uuid := gen_random_uuid();
  zweite_datei uuid := gen_random_uuid();
  verletzte_regel text;
BEGIN
  PERFORM set_config('app.tenant_id', mandant, true);
  INSERT INTO public.app_users (id, tenant_id, email, full_name, role)
    VALUES (akteur, mandant, akteur::text || '@test.invalid', 'TEST Lager', 'werkstatt');
  INSERT INTO public.intake_item (id, tenant_id, client_key, kanal, quelle, erstellt_von)
    VALUES (eingang, mandant, eingang::text, 'foto', 'app', akteur);
  INSERT INTO public.intake_file (id, tenant_id, item_id, client_key, art, dateiname, mime, bytes, sha256,
    speicherpfad, aufgenommen_am, aufgenommen_von, reihenfolge, lesbar, geoeffnet, erkennung_status)
  VALUES
    (datei, mandant, eingang, datei::text, 'pdf', 'TEST-1.pdf', 'application/pdf', 32, repeat('1', 64),
      mandant || '/' || repeat('1', 64), statement_timestamp(), akteur, 1, true, false, 'fertig'),
    (zweite_datei, mandant, eingang, zweite_datei::text, 'pdf', 'TEST-2.pdf', 'application/pdf', 32, repeat('2', 64),
      mandant || '/' || repeat('2', 64), statement_timestamp(), akteur, 2, true, false, 'fertig');

  INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, seite_von, seite_bis, dokument_sha256,
    belegart, beleg_schluessel)
  VALUES
    (mandant, eingang, datei, 1, 1, repeat('1', 64), 'lieferschein', repeat('a', 64)),
    (mandant, eingang, datei, 2, 2, repeat('1', 64), 'lieferschein', repeat('b', 64)),
    (mandant, eingang, zweite_datei, NULL, NULL, repeat('2', 64), 'lieferschein', repeat('c', 64));

  BEGIN
    INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, dokument_sha256, belegart, beleg_schluessel)
    VALUES (mandant, eingang, zweite_datei, repeat('2', 64), 'lieferschein', repeat('d', 64));
    RAISE EXCEPTION 'TEST B3b-1: dieselbe ganze Datei zweimal angenommen';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS verletzte_regel = CONSTRAINT_NAME;
    IF verletzte_regel <> 'lager_belege_bezug_key' THEN RAISE; END IF;
  END;

  BEGIN
    INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, seite_von, dokument_sha256,
      belegart, beleg_schluessel)
    VALUES (mandant, eingang, datei, 3, repeat('1', 64), 'lieferschein', repeat('e', 64));
    RAISE EXCEPTION 'TEST B3b-1: unvollständigen Seitenbereich angenommen';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS verletzte_regel = CONSTRAINT_NAME;
    IF verletzte_regel <> 'lager_belege_seiten_check' THEN RAISE; END IF;
  END;
END
$abnahme$;
ROLLBACK;
