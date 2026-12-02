-- PIN-Sicherheit: neue Einstellungen und ausschließlich bcrypt-Hashes.

ALTER TABLE public.app_users
  ADD COLUMN pin_wechsel_noetig boolean NOT NULL DEFAULT false;

UPDATE public.app_users
SET pin_hash = NULL, pin_wechsel_noetig = true
WHERE pin_hash IS NOT NULL AND pin_hash !~ '^\$2[aby]\$[0-9]{2}\$.{53}$';

ALTER TABLE public.app_users
  ADD CONSTRAINT app_users_pin_hash_bcrypt
  CHECK (pin_hash IS NULL OR pin_hash ~ '^\$2[aby]\$[0-9]{2}\$.{53}$') NOT VALID;

ALTER TABLE public.app_users
  VALIDATE CONSTRAINT app_users_pin_hash_bcrypt;

ALTER TABLE public.company_settings
  ADD COLUMN wartung_fehlversuche_grenze integer NOT NULL DEFAULT 10
  CHECK (wartung_fehlversuche_grenze BETWEEN 3 AND 50);
