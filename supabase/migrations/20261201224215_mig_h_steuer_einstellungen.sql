-- MIG-H: Steuerwerte.
ALTER TABLE public.company_settings
  ADD COLUMN ust_versteuerung text NOT NULL DEFAULT 'soll'
    CHECK (ust_versteuerung IN ('soll', 'ist')),
  ADD COLUMN kasse_tse text NOT NULL DEFAULT 'keine'
    CHECK (kasse_tse IN ('keine', 'extern')),
  ADD COLUMN storno_belegtyp text NOT NULL DEFAULT '384'
    CHECK (storno_belegtyp IN ('384', '381'));
