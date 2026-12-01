CREATE FUNCTION private.lager_darf_inventur_abschliessen(p_akteur uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $funktion$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users
    WHERE tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), '')
      AND id = p_akteur AND active AND role IN ('admin', 'meister')
  );
$funktion$;

REVOKE ALL ON FUNCTION private.lager_darf_inventur_abschliessen(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.lager_darf_inventur_abschliessen(uuid) TO service_role;

CREATE OR REPLACE FUNCTION private.lager_inventur_abschluss_vorbereiten(p_session uuid, p_akteur uuid, p_methode text)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $funktion$
DECLARE
  mandant text := nullif(btrim(current_setting('app.tenant_id', true)), '');
  sitzung record;
  anzahl integer;
  zeile record;
  kuerzel text;
BEGIN
  IF mandant IS NULL OR NOT private.lager_darf_inventur_abschliessen(p_akteur)
  THEN RAISE EXCEPTION 'LAGER_INVENTUR_ABSCHLUSS_RECHT_FEHLT' USING ERRCODE = '42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('lager-inventur:' || mandant,0));
  SELECT s.status, s.stichtag INTO sitzung FROM public.inventory_sessions s
    WHERE s.tenant_id = mandant AND s.id = p_session FOR UPDATE;
  IF NOT FOUND OR sitzung.status <> 'offen'
    OR ((sitzung.stichtag + time '23:59:59') AT TIME ZONE 'Europe/Berlin') > statement_timestamp()
  THEN RAISE EXCEPTION 'LAGER_INVENTUR_ABSCHLUSS_KONFLIKT' USING ERRCODE = '23505'; END IF;

  IF EXISTS (SELECT 1 FROM public.inventory_counts z
    WHERE z.tenant_id = mandant AND z.session_id = p_session AND z.counted_qty IS NOT NULL
      AND z.bewegung_revision IS DISTINCT FROM private.lager_inventur_bewegungsrevision(z.artikel_id,z.ort_id,
        greatest(z.counted_at,(sitzung.stichtag + time '23:59:59') AT TIME ZONE 'Europe/Berlin'))
  ) THEN RAISE EXCEPTION 'LAGER_INVENTUR_ZAEHLUNG_VERALTET' USING ERRCODE = '23505'; END IF;
  UPDATE public.inventory_sessions SET status = 'abschliessend'  WHERE tenant_id = mandant AND id = p_session;

  INSERT INTO public.inventory_lines (tenant_id, session_id, position, artikel_id, ort_id, snapshot)
  SELECT mandant, p_session,
    row_number() OVER (ORDER BY z.stockwerk NULLS LAST,z.bereich NULLS LAST,z.kurznummer NULLS LAST,z.artikel_id,z.ort_id),
    z.artikel_id, z.ort_id, jsonb_build_object(
      'artikelId',z.artikel_id,'kurznummer',z.kurznummer,'artikelName',z.artikel_name,
      'rubrikName',z.rubrik_name,'ortId',z.ort_id,
      'stockwerk',z.stockwerk,'bereich',z.bereich,'orttyp',z.orttyp,'einheit',z.einheit,'stichtagAm',z.stichtag_am,
      'soll',z.soll::text,'rohIst',z.roh_ist::text,'ist',z.ist::text,'differenz',z.differenz::text,
      'zwischenmenge',z.zwischenmenge::text,'sollQualitaet',z.soll_qualitaet,'istQualitaet',z.ist_qualitaet,
      'countedBy',z.counted_by,'countedAt',z.counted_at,'ek',z.ek::text,'preisquelleId',z.preisquelle_id,
      'preisquelle',z.preisquelle,'wertEur',z.wert_eur::text,'differenzEur',z.differenz_eur::text,
      'bewertung',z.bewertung,'bewertungsmethode',p_methode,'grund',z.grund,'klaerstatus',z.klaerstatus)
  FROM private.lager_inventur_zeilen(p_session, p_methode) z;
  GET DIAGNOSTICS anzahl = ROW_COUNT;

  FOR zeile IN
    SELECT zeilen.id, zeilen.artikel_id, zeilen.ort_id, zeilen.snapshot, artikel.stamm_version, ort.bad_id
    FROM public.inventory_lines zeilen
    JOIN public.inventory_items artikel ON artikel.tenant_id = zeilen.tenant_id AND artikel.id = zeilen.artikel_id
    JOIN public.stock_locations ort ON ort.tenant_id = zeilen.tenant_id AND ort.id = zeilen.ort_id
    WHERE zeilen.tenant_id = mandant AND zeilen.session_id = p_session
      AND zeilen.snapshot->>'klaerstatus' = 'abweichung'
      AND (zeilen.snapshot->>'differenz')::numeric <> 0
    ORDER BY zeilen.position
  LOOP
    kuerzel := encode(sha256(convert_to(p_session::text || ':' || zeile.id::text || ':' || zeile.snapshot::text, 'UTF8')), 'hex');
    PERFORM private.lager_journal_anhaengen(zeile.id, kuerzel, p_akteur,
      jsonb_build_array(jsonb_build_object(
        'artikel_id',zeile.artikel_id,'art','count_correction','menge',trim_scale((zeile.snapshot->>'differenz')::numeric),
        'ort_id',zeile.ort_id,'einheit',zeile.snapshot->>'einheit','fachzeit',zeile.snapshot->>'stichtagAm',
        'revision',zeile.stamm_version,'mengenqualitaet',zeile.snapshot->>'istQualitaet','geschaeftsgrund','inventur',
        'eigentum','eigen','bad_id',zeile.bad_id,
        'bestandsart',CASE WHEN zeile.snapshot->>'orttyp' IN ('werkstatt','bad_prozess')
          THEN 'werkstatt_prozess' ELSE 'verfuegbar' END,
        'notiz','Inventur ' || to_char(sitzung.stichtag,'DD.MM.YYYY')
      )));
  END LOOP;
  RETURN anzahl;
END;
$funktion$;

CREATE OR REPLACE FUNCTION private.lager_inventur_abschluss_bestaetigen(
  p_session uuid, p_befehl uuid, p_akteur uuid, p_csv uuid, p_csv_sha text, p_csv_bytes bytea,
  p_pdf uuid DEFAULT NULL, p_pdf_sha text DEFAULT NULL, p_pdf_bytes bytea DEFAULT NULL,
  p_xlsx uuid DEFAULT NULL, p_xlsx_sha text DEFAULT NULL, p_xlsx_bytes bytea DEFAULT NULL,
  p_fehlende_orte text[] DEFAULT ARRAY[]::text[]
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $funktion$
DECLARE mandant text := nullif(btrim(current_setting('app.tenant_id', true)), '');
BEGIN
  IF mandant IS NULL OR p_befehl IS NULL OR p_csv IS NULL OR p_csv_sha IS NULL
    OR (p_pdf IS NULL) <> (p_pdf_sha IS NULL) OR (p_pdf IS NOT NULL AND p_pdf = p_csv)
    OR (p_xlsx IS NULL) <> (p_xlsx_sha IS NULL) OR (p_xlsx IS NOT NULL AND (p_xlsx = p_csv OR p_xlsx = p_pdf))
    OR NOT private.lager_darf_inventur_abschliessen(p_akteur)
  THEN RAISE EXCEPTION 'LAGER_INVENTUR_ARCHIVBELEG_UNGUELTIG' USING ERRCODE = '22023'; END IF;
  IF p_fehlende_orte IS NULL OR (SELECT count(DISTINCT id) FROM unnest(p_fehlende_orte) AS x(id))<>cardinality(p_fehlende_orte)
    THEN RAISE EXCEPTION 'LAGER_INVENTUR_FEHLSTELLEN_UNGUELTIG' USING ERRCODE='22023'; END IF;
  IF cardinality(p_fehlende_orte)>0 AND EXISTS (SELECT 1 FROM unnest(p_fehlende_orte) AS x(id)
    LEFT JOIN public.orders o ON o.tenant_id=mandant AND o.id=x.id WHERE o.id IS NULL)
    THEN RAISE EXCEPTION 'LAGER_INVENTUR_FEHLSTELLE_FREMD' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lager-inventur:' || mandant,0));
  UPDATE public.inventory_sessions SET
    status = 'abgeschlossen', abgeschlossen_von = p_akteur, abgeschlossen_am = statement_timestamp(),
    abschluss_befehl_id = p_befehl, csv_dokument_id = p_csv, csv_sha256 = p_csv_sha, csv_inhalt = p_csv_bytes,
    pdf_dokument_id = p_pdf, pdf_sha256 = p_pdf_sha, pdf_inhalt = p_pdf_bytes,
    xlsx_dokument_id = p_xlsx, xlsx_sha256 = p_xlsx_sha, xlsx_inhalt = p_xlsx_bytes,
    fehlende_auftragsorte = p_fehlende_orte
  WHERE tenant_id = mandant AND id = p_session AND status = 'abschliessend';
  IF NOT FOUND THEN RAISE EXCEPTION 'LAGER_INVENTUR_ABSCHLUSS_KONFLIKT' USING ERRCODE = '23505'; END IF;
  INSERT INTO public.events (id,tenant_id,event_type,description,payload,status,user_id,client_event_id,
    event_schema_version,aggregate_version,correlation_id)
  VALUES (gen_random_uuid()::text,mandant,'LAGER_INVENTUR_ABSCHLUSS_V1','Inventur abgeschlossen',
    jsonb_build_object('sessionId',p_session,'csvDokumentId',p_csv,'csvSha256',p_csv_sha,
      'pdfDokumentId',p_pdf,'pdfSha256',p_pdf_sha,'xlsxDokumentId',p_xlsx,'xlsxSha256',p_xlsx_sha),
    'success',p_akteur,p_befehl,1,1,p_session);
  RETURN p_session;
END;
$funktion$;

CREATE OR REPLACE FUNCTION private.lager_inventur_nachtrag_starten(
  p_neu uuid,p_ursprung uuid,p_akteur uuid,p_grund text
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $funktion$
DECLARE
  mandant text := nullif(btrim(current_setting('app.tenant_id', true)), '');
  kalender date;
BEGIN
  IF mandant IS NULL OR p_neu IS NULL OR p_ursprung IS NULL OR p_grund IS NULL
    OR btrim(p_grund) = '' OR length(p_grund) > 2000
    OR NOT private.lager_darf_inventur_abschliessen(p_akteur)
  THEN RAISE EXCEPTION 'LAGER_INVENTUR_NACHTRAG_UNGUELTIG' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lager-inventur:' || mandant,0));
  SELECT stichtag INTO kalender FROM public.inventory_sessions
  WHERE tenant_id = mandant AND id = p_ursprung AND art = 'stichtag' AND status = 'abgeschlossen';
  IF NOT FOUND THEN RAISE EXCEPTION 'LAGER_INVENTUR_URSPRUNG_FEHLT' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.inventory_sessions (id,tenant_id,stichtag,art,ursprung_id,nachtrag_grund,erstellt_von)
  VALUES (p_neu,mandant,kalender,'nachtrag',p_ursprung,p_grund,p_akteur) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_sessions
    WHERE tenant_id = mandant AND id = p_neu AND art = 'nachtrag' AND ursprung_id = p_ursprung
      AND nachtrag_grund = p_grund AND erstellt_von = p_akteur
  ) THEN RAISE EXCEPTION 'LAGER_INVENTUR_NACHTRAG_KONFLIKT' USING ERRCODE = '23505'; END IF;
  RETURN p_neu;
END;
$funktion$;
