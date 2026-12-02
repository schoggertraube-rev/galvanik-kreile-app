BEGIN;

DO $$
DECLARE
  fixture_id uuid := gen_random_uuid();
  violated_constraint text;
BEGIN
  INSERT INTO public.app_users (id, tenant_id, email, full_name, role, active)
  VALUES (fixture_id, 'TEST-pin-hash-' || fixture_id, fixture_id || '@example.invalid',
          'TEST PIN-Hash', 'werkstatt', true);

  BEGIN
    UPDATE public.app_users SET pin_hash = '1234' WHERE id = fixture_id;
    RAISE EXCEPTION 'Klartext-PIN wurde nicht abgelehnt';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint IS DISTINCT FROM 'app_users_pin_hash_bcrypt' THEN
      RAISE;
    END IF;
  END;
END $$;

ROLLBACK;
