-- HY-1: existing numeric device overrides stay valid. Only the handset may use an object.
ALTER TABLE public.company_settings
  DROP CONSTRAINT s16d_inaktivitaet_gueltig,
  ADD CONSTRAINT s16d_inaktivitaet_gueltig CHECK (
    inaktivitaet_abmelden_minuten >= 0
    AND jsonb_typeof(inaktivitaet_abmelden_geraete) = 'object'
    AND jsonb_typeof(inaktivitaet_abmelden_rollen) = 'object'
    AND NOT jsonb_path_exists(inaktivitaet_abmelden_geraete - 'handy', 'strict $.* ? (@.type() != "number")')
    AND NOT jsonb_path_exists(inaktivitaet_abmelden_rollen, 'strict $.* ? (@.type() != "number")')
    AND CASE jsonb_typeof(inaktivitaet_abmelden_geraete -> 'handy')
      WHEN 'number' THEN true
      WHEN 'object' THEN
        ((inaktivitaet_abmelden_geraete -> 'handy') - 'abmelden' - 'angemeldet_bleiben_tage') = '{}'::jsonb
        AND (
          NOT ((inaktivitaet_abmelden_geraete -> 'handy') ? 'abmelden')
          OR jsonb_typeof(inaktivitaet_abmelden_geraete #> '{handy,abmelden}') = 'boolean'
        )
        AND CASE
          WHEN NOT ((inaktivitaet_abmelden_geraete -> 'handy') ? 'angemeldet_bleiben_tage') THEN true
          WHEN jsonb_typeof(inaktivitaet_abmelden_geraete #> '{handy,angemeldet_bleiben_tage}') = 'number' THEN
            (inaktivitaet_abmelden_geraete #>> '{handy,angemeldet_bleiben_tage}')::numeric > 0
            AND mod((inaktivitaet_abmelden_geraete #>> '{handy,angemeldet_bleiben_tage}')::numeric, 1) = 0
          ELSE false
        END
      ELSE NOT (inaktivitaet_abmelden_geraete ? 'handy')
    END
  );
