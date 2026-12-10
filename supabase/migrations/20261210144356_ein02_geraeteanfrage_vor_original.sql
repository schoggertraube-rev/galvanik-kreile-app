-- A QR request can reserve a capture ID before a confirmed original exists.
-- Bound requests retain the tenant foreign key and the reserved ID cannot drift.
ALTER TABLE public.device_request
  ALTER COLUMN item_id DROP NOT NULL,
  ADD COLUMN reservierte_item_id uuid,
  ADD CONSTRAINT device_request_capture_identity CHECK (
    (item_id IS NOT NULL OR reservierte_item_id IS NOT NULL)
    AND (item_id IS NULL OR reservierte_item_id IS NULL OR item_id = reservierte_item_id)
  );
