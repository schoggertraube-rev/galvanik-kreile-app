-- U5b: derive non-null key parts without rewriting either event reference.
ALTER TABLE private.order_production_snapshots
  ADD COLUMN snapshot_origin_key text GENERATED ALWAYS AS (coalesce(origin_event_id, '')) STORED,
  ADD COLUMN snapshot_reversal_key text GENERATED ALWAYS AS (coalesce(reverses_event_id, '')) STORED,
  ADD COLUMN snapshot_positive_target_key text GENERATED ALWAYS AS (
    CASE WHEN direction = -1 THEN ''::text ELSE NULL::text END
  ) STORED,
  ADD CONSTRAINT order_production_snapshot_key_parts_chk CHECK (
    (origin_event_id IS NULL OR origin_event_id <> '')
    AND (reverses_event_id IS NULL OR reverses_event_id <> '')
  );

-- Builds on the receipt identity from 20261110224803, including its reversal reference.
ALTER TABLE private.order_production_snapshots
  DROP CONSTRAINT order_production_snapshot_receipt_identity,
  ADD PRIMARY KEY (event_id, item_id, component, snapshot_origin_key, snapshot_reversal_key),
  ADD CONSTRAINT order_production_exact_positive_fkey
    FOREIGN KEY (reverses_event_id, item_id, component, snapshot_origin_key, snapshot_positive_target_key)
    REFERENCES private.order_production_snapshots
      (event_id, item_id, component, snapshot_origin_key, snapshot_reversal_key)
    ON DELETE RESTRICT;

DROP INDEX private.order_production_one_reversal;
CREATE UNIQUE INDEX order_production_one_reversal ON private.order_production_snapshots
  (reverses_event_id, item_id, component, snapshot_origin_key) WHERE direction = -1;

-- The command writes the event and its snapshot in one transaction.
ALTER TABLE public.events
  DROP CONSTRAINT events_offline_original_v1_contract_chk,
  ADD CONSTRAINT events_offline_original_v1_contract_chk CHECK (
    NOT coalesce(payload ? 'offlineOriginal', false)
    OR (event_type IN (
      'ORDER_ITEM_FINISHED_CHANGED_V1', 'ORDER_ITEM_EXTRA_WORK_CHANGED_V1',
      'ORDER_ITEM_QUANTITY_REPORTED_V1', 'ORDER_ITEM_QUANTITY_REVERSED_V1'
    ) AND private.valid_offline_original_event_v1(payload->'offlineOriginal', user_id, client_event_id))
  ) NOT VALID;

-- Extend the existing helpers without replacing their accumulated historical rules.
DO $migration$
DECLARE
  body text;
  clock_anchor constant text := 'source.event_type=''ORDER_ITEM_FINISHED_CHANGED_V1'' AND source.payload->>''finished''=''true''';
  reversal_anchor constant text := 'OR source.event_type=''ORDER_FREEZE_CORRECTED_V1'')';
  positive_anchor constant text := 'OR source.event_type=''ORDER_FROZEN_V1'')';
  supplement_anchor constant text := 'original.event_type=''ORDER_ITEM_FINISHED_CHANGED_V1'' AND original.item_id=base.item_id AND original.payload->>''finished''=''true''';
  original_anchor constant text := 'WHERE event_id=NEW.reverses_event_id AND item_id=NEW.item_id AND component=NEW.component;';
  count_anchor constant text := 'AND (NEW.valuation<>''nachberechnet''';
BEGIN
  SELECT pg_get_functiondef('private.order_production_time_v1(public.events)'::regprocedure) INTO STRICT body;
  IF strpos(body, clock_anchor) = 0 THEN RAISE EXCEPTION 'U5B_CLOCK_SOURCE_CONTRACT_CHANGED'; END IF;
  EXECUTE replace(body, clock_anchor,
    '(' || clock_anchor || ' OR source.event_type=''ORDER_ITEM_QUANTITY_REPORTED_V1'')');

  SELECT pg_get_functiondef(
    'private.offline_production_supplement_v1(public.events,private.order_production_snapshots)'::regprocedure
  ) INTO STRICT body;
  IF strpos(body, supplement_anchor) = 0 THEN
    RAISE EXCEPTION 'U5B_OFFLINE_SUPPLEMENT_CONTRACT_CHANGED';
  END IF;
  EXECUTE replace(body, supplement_anchor, $supplement$
    original.item_id=base.item_id AND (
      original.event_type='ORDER_ITEM_FINISHED_CHANGED_V1' AND original.payload->>'finished'='true'
      OR original.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1'
         AND base.unit='stueck'
         AND base.quantity=(original.payload->'meldung'->>'gut')::numeric
    )$supplement$);

  SELECT pg_get_functiondef('private.guard_order_production_snapshot()'::regprocedure) INTO STRICT body;
  IF strpos(body, reversal_anchor) = 0 OR strpos(body, positive_anchor) = 0
     OR strpos(body, count_anchor) = 0 OR strpos(body, original_anchor) = 0 THEN
    RAISE EXCEPTION 'U5B_PRODUCTION_SOURCE_CONTRACT_CHANGED';
  END IF;
  body := replace(body, original_anchor, $original$
    WHERE event_id=NEW.reverses_event_id AND item_id=NEW.item_id AND component=NEW.component
      AND origin_event_id IS NOT DISTINCT FROM NEW.origin_event_id AND direction=1;
$original$);
  body := replace(body, reversal_anchor, $source$
   OR source.event_type='ORDER_ITEM_QUANTITY_REVERSED_V1'
      AND NEW.component IN ('base','pricing') AND source.item_id=NEW.item_id
      AND source.payload->>'reversesEventId'=(CASE WHEN NEW.component='base'
        THEN NEW.reverses_event_id ELSE NEW.origin_event_id END)
      AND EXISTS (SELECT 1 FROM public.events original_event
        WHERE original_event.id=source.payload->>'reversesEventId'
          AND original_event.tenant_id=NEW.tenant_id AND original_event.order_id=NEW.order_id
          AND original_event.item_id=NEW.item_id
          AND original_event.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1'
          AND original_event.status='success')
   OR source.event_type='ORDER_FREEZE_CORRECTED_V1')$source$);
  body := replace(body, positive_anchor, $source$
   OR source.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' AND source.item_id=NEW.item_id
      AND NEW.unit='stueck'
      AND jsonb_typeof(source.payload->'meldung'->'gut')='number'
      AND NEW.quantity=(source.payload->'meldung'->>'gut')::numeric
      AND NEW.quantity>0 AND NEW.quantity=trunc(NEW.quantity)
      AND jsonb_typeof(source.payload->'gesamtStueckzahl')='number'
      AND (source.payload->>'gesamtStueckzahl')::numeric>0
      AND (source.payload->>'gesamtStueckzahl')::numeric=trunc((source.payload->>'gesamtStueckzahl')::numeric)
      AND NEW.quantity<=(source.payload->>'gesamtStueckzahl')::numeric
   OR source.event_type='ORDER_FROZEN_V1')$source$);
  body := replace(body, count_anchor, $source$
    AND NOT (source.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' AND EXISTS (
      SELECT 1 FROM public.events prior WHERE prior.id=positive.event_id
        AND prior.tenant_id=NEW.tenant_id AND prior.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1'
    ))
    AND (NEW.valuation<>'nachberechnet'$source$);
  IF strpos(body, 'RETURN NEW;') = 0 THEN
    RAISE EXCEPTION 'U5B_PRODUCTION_RETURN_CONTRACT_CHANGED';
  END IF;
  body := replace(body, 'RETURN NEW;', $sum$
 IF source.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' AND NEW.direction=1 AND NEW.component='base' THEN
  PERFORM 1 FROM public.orders
   WHERE tenant_id=NEW.tenant_id AND id=NEW.order_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.events prior
    WHERE prior.tenant_id=NEW.tenant_id AND prior.order_id=NEW.order_id AND prior.item_id=NEW.item_id
      AND prior.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1' AND prior.status='success' AND prior.id<>source.id
      AND prior.payload->'gesamtStueckzahl' IS DISTINCT FROM source.payload->'gesamtStueckzahl'
  ) OR NEW.quantity + coalesce((
    SELECT sum(positive.quantity)
    FROM private.order_production_snapshots positive
    JOIN public.events prior ON prior.id=positive.event_id AND prior.tenant_id=positive.tenant_id
    WHERE positive.tenant_id=NEW.tenant_id AND positive.order_id=NEW.order_id AND positive.item_id=NEW.item_id
      AND positive.component='base' AND positive.direction=1
      AND prior.event_type='ORDER_ITEM_QUANTITY_REPORTED_V1'
      AND NOT EXISTS (
        SELECT 1 FROM private.order_production_snapshots negative
        WHERE negative.tenant_id=positive.tenant_id AND negative.order_id=positive.order_id
          AND negative.item_id=positive.item_id AND negative.component='base' AND negative.direction=-1
          AND negative.reverses_event_id=positive.event_id
      )
  ),0) > (source.payload->>'gesamtStueckzahl')::numeric THEN
    RAISE EXCEPTION 'U5B_PRODUCTION_QUANTITY_CONFLICT';
  END IF;
 END IF;
 RETURN NEW;
$sum$);
  EXECUTE body;
END
$migration$;
