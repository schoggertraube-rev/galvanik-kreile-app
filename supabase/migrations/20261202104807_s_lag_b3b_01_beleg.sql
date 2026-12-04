-- Belege und Lieferungen bleiben getrennt. Der Buchungsstand kommt aus dem Lagerjournal.
CREATE TABLE public.lager_belege (
  tenant_id text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  datei_id uuid NOT NULL,
  seite_von integer,
  seite_bis integer,
  dokument_sha256 text NOT NULL CHECK (dokument_sha256 ~ '^[0-9a-f]{64}$'),
  belegart text NOT NULL CHECK (belegart IN ('lieferschein', 'lieferantenrechnung')),
  belegnummer text CHECK (btrim(belegnummer) <> ''),
  belegdatum date,
  lieferant_id text,
  waehrung text CHECK (waehrung ~ '^[A-Z]{3}$'),
  rechnung_id uuid CHECK (rechnung_id IS NULL OR belegart = 'lieferantenrechnung'),
  beleg_schluessel text NOT NULL CHECK (beleg_schluessel ~ '^[0-9a-f]{64}$'),
  dublette_von_beleg_id uuid CHECK (dublette_von_beleg_id <> id),
  kein_lager boolean NOT NULL DEFAULT false,
  dublette_frage_beleg_id uuid CHECK (dublette_frage_beleg_id <> id),
  ort_id uuid,
  von_hand boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  erstellt_am timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT lager_belege_seiten_check CHECK (
    (seite_von IS NULL AND seite_bis IS NULL)
    OR (seite_von IS NOT NULL AND seite_bis IS NOT NULL AND 1 <= seite_von AND seite_von <= seite_bis)
  ),
  CONSTRAINT lager_belege_bezug_key UNIQUE NULLS NOT DISTINCT (tenant_id, item_id, datei_id, seite_von, seite_bis),
  CHECK (num_nonnulls(dublette_von_beleg_id, dublette_frage_beleg_id) <= 1),
  FOREIGN KEY (tenant_id, item_id) REFERENCES public.intake_item (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, datei_id) REFERENCES public.intake_file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, lieferant_id) REFERENCES public.customers (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, rechnung_id) REFERENCES public.supplier_invoice (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, dublette_von_beleg_id) REFERENCES public.lager_belege (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, dublette_frage_beleg_id) REFERENCES public.lager_belege (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ort_id) REFERENCES public.stock_locations (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX lager_belege_rechnung_key ON public.lager_belege (tenant_id, rechnung_id)
  WHERE rechnung_id IS NOT NULL;
CREATE UNIQUE INDEX lager_belege_schluessel_key ON public.lager_belege (tenant_id, beleg_schluessel)
  WHERE dublette_von_beleg_id IS NULL;
CREATE INDEX lager_belege_lieferant_idx ON public.lager_belege (tenant_id, lieferant_id, belegart, belegdatum);

CREATE TABLE public.lager_wareneingaenge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  lieferant_id text,
  bestell_nummer text,
  erstellt_am timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lieferant_id) REFERENCES public.customers (tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.lager_wareneingang_positionen (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  wareneingang_id uuid NOT NULL,
  artikel_id text,
  kein_lagerartikel boolean NOT NULL DEFAULT false,
  reihenfolge integer NOT NULL CHECK (reihenfolge > 0),
  mengenabweichung_erledigt_am timestamptz,
  mengenabweichung_erledigt_von uuid,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, wareneingang_id, id),
  UNIQUE (tenant_id, wareneingang_id, reihenfolge),
  CHECK (NOT (kein_lagerartikel AND artikel_id IS NOT NULL)),
  CHECK ((mengenabweichung_erledigt_am IS NULL) = (mengenabweichung_erledigt_von IS NULL)),
  FOREIGN KEY (tenant_id, wareneingang_id) REFERENCES public.lager_wareneingaenge (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, artikel_id) REFERENCES public.inventory_items (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, mengenabweichung_erledigt_von) REFERENCES public.app_users (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX lager_wareneingang_positionen_artikel_idx ON public.lager_wareneingang_positionen (tenant_id, artikel_id);

CREATE TABLE public.lager_wareneingang_belegzeilen (
  tenant_id text NOT NULL,
  beleg_id uuid NOT NULL,
  position_key text NOT NULL CHECK (position_key ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  position_id uuid NOT NULL,
  abgleich text NOT NULL CHECK (abgleich IN ('erstbeleg', 'nummer', 'lieferant_positionen', 'hand')),
  zuordnung_art text CHECK (zuordnung_art IN ('lieferantennummer', 'ean', 'gelernt', 'bezeichnung', 'hand', 'neu')),
  zuordnung_bestaetigt_von uuid,
  bezeichnung text,
  lieferanten_artikel_nr text,
  ean text,
  menge_beleg numeric CHECK (scale(menge_beleg) <= 3 AND abs(menge_beleg) < 100000000000),
  einheit_text text,
  gebinde_id uuid,
  gebinde_artikel_id text,
  faktor numeric CHECK (faktor > 0 AND scale(faktor) <= 6),
  menge_basis numeric CHECK (
    menge_basis IS NULL OR (menge_beleg IS NOT NULL AND faktor IS NOT NULL
      AND scale(menge_basis) <= 3 AND menge_basis = round(menge_beleg * faktor, 3))
  ),
  einzelpreis_basis numeric(14,6) CHECK (einzelpreis_basis >= 0),
  positions_netto numeric(14,2),
  nebenkosten_art text CHECK (nebenkosten_art IN ('fracht', 'verpackung', 'pfand', 'zuschlag', 'dienstleistung', 'sonstiges')),
  entfallen_am timestamptz,
  korrigiert_von uuid,
  buchung_nr integer NOT NULL DEFAULT 0 CHECK (buchung_nr >= 0),
  buchung_befehl_id uuid,
  ort_id uuid,
  PRIMARY KEY (tenant_id, beleg_id, position_key),
  CHECK ((gebinde_id IS NULL) = (gebinde_artikel_id IS NULL)),
  FOREIGN KEY (tenant_id, beleg_id) REFERENCES public.lager_belege (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, position_id) REFERENCES public.lager_wareneingang_positionen (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, zuordnung_bestaetigt_von) REFERENCES public.app_users (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, korrigiert_von) REFERENCES public.app_users (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, gebinde_artikel_id, gebinde_id)
    REFERENCES public.packaging_definitions (tenant_id, artikel_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ort_id) REFERENCES public.stock_locations (tenant_id, id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX lager_wareneingang_belegzeilen_buchung_key
  ON public.lager_wareneingang_belegzeilen (tenant_id, buchung_befehl_id) WHERE buchung_befehl_id IS NOT NULL;
CREATE INDEX lager_wareneingang_belegzeilen_position_idx ON public.lager_wareneingang_belegzeilen (tenant_id, position_id);

ALTER TABLE public.lager_belege ENABLE ROW LEVEL SECURITY;
CREATE POLICY lager_belege_mandant ON public.lager_belege
  USING (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''))
  WITH CHECK (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''));
ALTER TABLE public.lager_wareneingaenge ENABLE ROW LEVEL SECURITY;
CREATE POLICY lager_wareneingaenge_mandant ON public.lager_wareneingaenge
  USING (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''))
  WITH CHECK (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''));
ALTER TABLE public.lager_wareneingang_positionen ENABLE ROW LEVEL SECURITY;
CREATE POLICY lager_wareneingang_positionen_mandant ON public.lager_wareneingang_positionen
  USING (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''))
  WITH CHECK (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''));
ALTER TABLE public.lager_wareneingang_belegzeilen ENABLE ROW LEVEL SECURITY;
CREATE POLICY lager_wareneingang_belegzeilen_mandant ON public.lager_wareneingang_belegzeilen
  USING (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''))
  WITH CHECK (tenant_id = nullif(btrim(current_setting('app.tenant_id', true)), ''));

REVOKE ALL ON TABLE public.lager_belege, public.lager_wareneingaenge,
  public.lager_wareneingang_positionen, public.lager_wareneingang_belegzeilen
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.lager_belege, public.lager_wareneingaenge,
  public.lager_wareneingang_positionen, public.lager_wareneingang_belegzeilen TO service_role;

CREATE TRIGGER today_mark_insert_v1 AFTER INSERT ON public.lager_belege
  REFERENCING NEW TABLE AS today_new FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_update_v1 AFTER UPDATE ON public.lager_belege
  REFERENCING OLD TABLE AS today_old NEW TABLE AS today_new
  FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_insert_v1 AFTER INSERT ON public.lager_wareneingaenge
  REFERENCING NEW TABLE AS today_new FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_update_v1 AFTER UPDATE ON public.lager_wareneingaenge
  REFERENCING OLD TABLE AS today_old NEW TABLE AS today_new
  FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_insert_v1 AFTER INSERT ON public.lager_wareneingang_positionen
  REFERENCING NEW TABLE AS today_new FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_update_v1 AFTER UPDATE ON public.lager_wareneingang_positionen
  REFERENCING OLD TABLE AS today_old NEW TABLE AS today_new
  FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_insert_v1 AFTER INSERT ON public.lager_wareneingang_belegzeilen
  REFERENCING NEW TABLE AS today_new FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
CREATE TRIGGER today_mark_update_v1 AFTER UPDATE ON public.lager_wareneingang_belegzeilen
  REFERENCING OLD TABLE AS today_old NEW TABLE AS today_new
  FOR EACH STATEMENT EXECUTE FUNCTION private.today_mark_inventory_items_v1();
