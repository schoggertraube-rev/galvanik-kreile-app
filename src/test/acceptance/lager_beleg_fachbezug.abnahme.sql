-- Ausschließlich TEST-Daten im isolierten Replay. Alle Änderungen werden zurückgerollt.
BEGIN;
DO $abnahme$
DECLARE
  mandant text := 'TEST-B3B-' || gen_random_uuid()::text;
  akteur uuid := gen_random_uuid();
  eingang uuid := gen_random_uuid();
  anderer_eingang uuid := gen_random_uuid();
  datei uuid := gen_random_uuid();
  zweite_datei uuid := gen_random_uuid();
  andere_datei uuid := gen_random_uuid();
  rechnung uuid := gen_random_uuid();
  ganze_rechnung uuid := gen_random_uuid();
  lagerbeleg uuid;
  wareneingang uuid;
  artikel text := 'TEST-' || gen_random_uuid()::text;
  anderer_artikel text := 'TEST-' || gen_random_uuid()::text;
  gebinde uuid;
  lagerposition uuid;
  andere_position uuid;
  kostenposition uuid;
  fall record;
  verletzte_regel text;
BEGIN
  PERFORM set_config('app.tenant_id', mandant, true);
  INSERT INTO public.app_users (id, tenant_id, email, full_name, role)
    VALUES (akteur, mandant, akteur::text || '@test.invalid', 'TEST Lager', 'werkstatt');
  INSERT INTO public.intake_item (id, tenant_id, client_key, kanal, quelle, erstellt_von)
    VALUES (eingang, mandant, eingang::text, 'foto', 'app', akteur),
      (anderer_eingang, mandant, anderer_eingang::text, 'foto', 'app', akteur);
  INSERT INTO public.intake_file (id, tenant_id, item_id, client_key, art, dateiname, mime, bytes, sha256,
    speicherpfad, aufgenommen_am, aufgenommen_von, reihenfolge, lesbar, geoeffnet, erkennung_status)
  VALUES
    (datei, mandant, eingang, datei::text, 'pdf', 'TEST-1.pdf', 'application/pdf', 32, repeat('1', 64),
      mandant || '/' || repeat('1', 64), statement_timestamp(), akteur, 1, true, false, 'fertig'),
    (zweite_datei, mandant, eingang, zweite_datei::text, 'pdf', 'TEST-2.pdf', 'application/pdf', 32, repeat('2', 64),
      mandant || '/' || repeat('2', 64), statement_timestamp(), akteur, 2, true, false, 'fertig'),
    (andere_datei, mandant, anderer_eingang, andere_datei::text, 'pdf', 'TEST-3.pdf', 'application/pdf', 32, repeat('3', 64),
      mandant || '/' || repeat('3', 64), statement_timestamp(), akteur, 1, true, false, 'fertig');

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

  INSERT INTO public.supplier_invoice (id, tenant_id, nummer_intern, item_id, file_id,
    seite_von, seite_bis, zahlstatus, unklar_grund, erfasst_von)
  VALUES (rechnung, mandant, 'TEST-1', eingang, datei, 3, 4, 'unklar', 'TEST Seiten', akteur),
    (ganze_rechnung, mandant, 'TEST-2', anderer_eingang, andere_datei, NULL, NULL, 'unklar', 'TEST Ganze Datei', akteur);

  FOR fall IN SELECT * FROM (VALUES
    (andere_datei, '3', 5, 5, 'lieferschein', NULL::uuid, 'lager_belege_original_fkey'),
    (datei, '2', 5, 5, 'lieferschein', NULL, 'lager_belege_original_fkey'),
    (datei, '1', 5, 5, 'lieferantenrechnung', NULL, 'lager_belege_rechnungsart_check'),
    (datei, '1', 5, 5, 'lieferschein', rechnung, 'lager_belege_rechnungsart_check'),
    (zweite_datei, '2', 3, 4, 'lieferantenrechnung', rechnung, 'lager_belege_rechnung_fkey'),
    (datei, '1', 3, 4, 'lieferantenrechnung', ganze_rechnung, 'lager_belege_rechnung_fkey'),
    (datei, '1', 3, 5, 'lieferantenrechnung', rechnung, 'lager_belege_rechnung_fkey'),
    (datei, '1', NULL, NULL, 'lieferantenrechnung', rechnung, 'lager_belege_rechnung_fkey')
  ) AS faelle(original, hashzeichen, von, bis, art, rechnung_id, regel)
  LOOP
    BEGIN
      INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, dokument_sha256, seite_von, seite_bis,
        belegart, rechnung_id, beleg_schluessel)
      VALUES (mandant, eingang, fall.original, repeat(fall.hashzeichen, 64), fall.von, fall.bis,
        fall.art, fall.rechnung_id, repeat('f', 64));
      RAISE EXCEPTION 'TEST B3b-1: Fall für % angenommen', fall.regel;
    EXCEPTION WHEN check_violation OR foreign_key_violation THEN
      GET STACKED DIAGNOSTICS verletzte_regel = CONSTRAINT_NAME;
      IF verletzte_regel <> fall.regel THEN RAISE; END IF;
    END;
  END LOOP;

  INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, dokument_sha256, seite_von, seite_bis,
    belegart, rechnung_id, beleg_schluessel)
  VALUES (mandant, eingang, datei, repeat('1', 64), 3, 4, 'lieferantenrechnung', rechnung, repeat('d', 64))
  RETURNING id INTO lagerbeleg;
  INSERT INTO public.lager_belege (tenant_id, item_id, datei_id, dokument_sha256,
    belegart, rechnung_id, beleg_schluessel)
  VALUES (mandant, anderer_eingang, andere_datei, repeat('3', 64), 'lieferantenrechnung', ganze_rechnung, repeat('e', 64));

  INSERT INTO public.inventory_items (id, tenant_id, name, basiseinheit)
  VALUES (artikel, mandant, 'TEST Artikel', 'l'), (anderer_artikel, mandant, 'TEST Fremder Artikel', 'l');
  INSERT INTO public.packaging_definitions (tenant_id, artikel_id, gebinde_schluessel, version, art, name,
    inhalt_menge, inhalt_einheit, gueltig_ab)
  VALUES (mandant, artikel, 'TEST Kanister', 1, 'kanister', 'TEST Kanister 20 l', 20, 'l', statement_timestamp())
  RETURNING id INTO gebinde;
  INSERT INTO public.lager_wareneingaenge (tenant_id) VALUES (mandant) RETURNING id INTO wareneingang;
  INSERT INTO public.lager_wareneingang_positionen (tenant_id, wareneingang_id, artikel_id, reihenfolge)
  VALUES (mandant, wareneingang, artikel, 1) RETURNING id INTO lagerposition;
  INSERT INTO public.lager_wareneingang_positionen (tenant_id, wareneingang_id, artikel_id, reihenfolge)
  VALUES (mandant, wareneingang, anderer_artikel, 2) RETURNING id INTO andere_position;
  INSERT INTO public.lager_wareneingang_positionen (tenant_id, wareneingang_id, kein_lagerartikel, reihenfolge)
  VALUES (mandant, wareneingang, true, 3) RETURNING id INTO kostenposition;

  SET CONSTRAINTS public.lager_belegzeile_position_artikel_fkey, public.lager_belegzeile_position_nebenkosten_fkey IMMEDIATE;
  INSERT INTO public.lager_wareneingang_belegzeilen (tenant_id, beleg_id, position_key, position_id, abgleich,
    gebinde_id, gebinde_artikel_id, nebenkosten_art)
  VALUES (mandant, lagerbeleg, 'artikel', lagerposition, 'erstbeleg', gebinde, artikel, NULL),
    (mandant, lagerbeleg, 'fracht', kostenposition, 'erstbeleg', NULL, NULL, 'fracht');

  FOR fall IN SELECT * FROM (VALUES
    (lagerposition, NULL::uuid, NULL::text, 'fracht', 'lager_belegzeile_position_nebenkosten_fkey'),
    (kostenposition, NULL, NULL, NULL, 'lager_belegzeile_position_nebenkosten_fkey'),
    (andere_position, gebinde, artikel, NULL, 'lager_belegzeile_position_artikel_fkey')
  ) AS faelle(position, gebinde_id, gebinde_artikel_id, nebenkosten_art, regel)
  LOOP
    BEGIN
      INSERT INTO public.lager_wareneingang_belegzeilen (tenant_id, beleg_id, position_key, position_id, abgleich,
        gebinde_id, gebinde_artikel_id, nebenkosten_art)
      VALUES (mandant, lagerbeleg, 'fehler', fall.position, 'erstbeleg',
        fall.gebinde_id, fall.gebinde_artikel_id, fall.nebenkosten_art);
      RAISE EXCEPTION 'TEST B3b-1: Fall für % angenommen', fall.regel;
    EXCEPTION WHEN foreign_key_violation THEN
      GET STACKED DIAGNOSTICS verletzte_regel = CONSTRAINT_NAME;
      IF verletzte_regel <> fall.regel THEN RAISE; END IF;
    END;
  END LOOP;

  BEGIN
    UPDATE public.lager_wareneingang_positionen SET artikel_id = anderer_artikel WHERE id = lagerposition;
    RAISE EXCEPTION 'TEST B3b-1: Artikel einer Position mit Gebinde geändert';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS verletzte_regel = CONSTRAINT_NAME;
    IF verletzte_regel <> 'lager_belegzeile_position_artikel_fkey' THEN RAISE; END IF;
  END;
END
$abnahme$;
ROLLBACK;
