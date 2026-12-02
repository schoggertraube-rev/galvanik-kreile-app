ALTER TABLE public.intake_file ADD CONSTRAINT intake_file_lager_original_key
  UNIQUE (tenant_id, item_id, id, sha256);

-- Seiten beginnen bei 1. Für die ganze Datei wird NULL/NULL im Fremdschlüssel zu 0/0.
ALTER TABLE public.supplier_invoice
  ADD COLUMN original_seiten_key integer[]
    GENERATED ALWAYS AS (ARRAY[coalesce(seite_von, 0), coalesce(seite_bis, 0)]) STORED NOT NULL,
  ADD CONSTRAINT supplier_invoice_lager_original_key UNIQUE (tenant_id, id, item_id, file_id, original_seiten_key);

ALTER TABLE public.lager_belege
  ADD COLUMN original_seiten_key integer[]
    GENERATED ALWAYS AS (ARRAY[coalesce(seite_von, 0), coalesce(seite_bis, 0)]) STORED NOT NULL,
  ADD CONSTRAINT lager_belege_rechnungsart_check CHECK ((rechnung_id IS NOT NULL) = (belegart = 'lieferantenrechnung')),
  ADD CONSTRAINT lager_belege_original_fkey FOREIGN KEY (tenant_id, item_id, datei_id, dokument_sha256)
    REFERENCES public.intake_file (tenant_id, item_id, id, sha256) ON DELETE RESTRICT,
  ADD CONSTRAINT lager_belege_rechnung_fkey FOREIGN KEY (tenant_id, rechnung_id, item_id, datei_id, original_seiten_key)
    REFERENCES public.supplier_invoice (tenant_id, id, item_id, file_id, original_seiten_key) ON DELETE RESTRICT,
  DROP CONSTRAINT lager_belege_tenant_id_item_id_fkey,
  DROP CONSTRAINT lager_belege_tenant_id_datei_id_fkey,
  DROP CONSTRAINT lager_belege_tenant_id_rechnung_id_fkey;

ALTER TABLE public.lager_wareneingang_positionen
  ADD UNIQUE (tenant_id, id, artikel_id),
  ADD UNIQUE (tenant_id, id, kein_lagerartikel);

-- Position und Belegzeilen können innerhalb einer Transaktion gemeinsam korrigiert werden.
ALTER TABLE public.lager_wareneingang_belegzeilen
  ADD COLUMN hat_nebenkosten boolean GENERATED ALWAYS AS (nebenkosten_art IS NOT NULL) STORED NOT NULL,
  ADD CONSTRAINT lager_belegzeile_position_artikel_fkey FOREIGN KEY (tenant_id, position_id, gebinde_artikel_id)
    REFERENCES public.lager_wareneingang_positionen (tenant_id, id, artikel_id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT lager_belegzeile_position_nebenkosten_fkey FOREIGN KEY (tenant_id, position_id, hat_nebenkosten)
    REFERENCES public.lager_wareneingang_positionen (tenant_id, id, kein_lagerartikel) DEFERRABLE INITIALLY DEFERRED;
