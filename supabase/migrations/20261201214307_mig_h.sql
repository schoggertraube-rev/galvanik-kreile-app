-- MIG-H Teil 1: Postfachanbindung, Mailzustand und Wasserstand.

ALTER TABLE public.intake_item
  ADD COLUMN mail_zustand text NOT NULL DEFAULT 'neu'
    CHECK (mail_zustand IN ('neu', 'zugeordnet', 'wartet_auf_kunde', 'erledigt', 'aussortiert'));

ALTER TABLE public.intake_item DROP CONSTRAINT intake_item_kanal_chk;
ALTER TABLE public.intake_item ADD CONSTRAINT intake_item_kanal_chk CHECK (
  kanal IN ('mail','notiz','foto','datei','scan','weitergeleitet','system',
            'whatsapp','instagram','messenger','sms','telefon','formular')
);

CREATE TABLE public.kanal_anbindung (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  kanal text NOT NULL CHECK (kanal IN ('mail','whatsapp','instagram','messenger','sms','telefon','formular')),
  adapter text NOT NULL CHECK (adapter IN ('m365','gmail','imap_smtp','meta','sms_anbieter','formular')),
  konto text NOT NULL,
  einstellungen jsonb NOT NULL DEFAULT '{}',
  geheimnis_id uuid,
  status text NOT NULL DEFAULT 'nicht_verbunden' CHECK (status IN ('nicht_verbunden','verbunden','gestoert','pausiert')),
  zuletzt_ok_at timestamptz,
  fehler_code text,
  fehler_at timestamptz,
  fehler_anzahl integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kanal, konto)
);
CREATE UNIQUE INDEX kanal_anbindung_m365_konto_eindeutig
  ON public.kanal_anbindung (lower(btrim(konto))) WHERE kanal='mail' AND adapter='m365';

CREATE TABLE private.outlook_ordner_wasserstand (
  kanal_anbindung_id uuid NOT NULL REFERENCES public.kanal_anbindung(id),
  graph_ordner_id text NOT NULL,
  delta_link text NOT NULL,
  PRIMARY KEY (kanal_anbindung_id, graph_ordner_id)
);
ALTER TABLE private.outlook_ordner_wasserstand ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.outlook_ordner_wasserstand FROM PUBLIC, anon, authenticated;

CREATE TABLE public.kunde_kanal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  customer_id text NOT NULL,
  kanal text NOT NULL CHECK (kanal IN ('whatsapp','instagram','messenger','sms','telefon')),
  adresse text NOT NULL,
  einwilligung_at timestamptz,
  einwilligung_quelle text CHECK (einwilligung_quelle IN ('kunde_schrieb_zuerst','schriftlich','muendlich_protokolliert')),
  widerruf_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  is_test boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kanal, adresse),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES public.customers(tenant_id, id)
);

ALTER TABLE public.kanal_anbindung ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kunde_kanal ENABLE ROW LEVEL SECURITY;
CREATE POLICY kanal_anbindung_tenant_isolation ON public.kanal_anbindung
  USING (tenant_id=nullif(btrim(current_setting('app.tenant_id',true)),''))
  WITH CHECK (tenant_id=nullif(btrim(current_setting('app.tenant_id',true)),''));
CREATE POLICY kunde_kanal_tenant_isolation ON public.kunde_kanal
  USING (tenant_id=nullif(btrim(current_setting('app.tenant_id',true)),''))
  WITH CHECK (tenant_id=nullif(btrim(current_setting('app.tenant_id',true)),''));
REVOKE ALL ON public.kanal_anbindung, public.kunde_kanal FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.kanal_anbindung, public.kunde_kanal TO service_role;

-- Postfach-Abruf und Zuordnung.
ALTER TABLE public.company_settings
  ADD COLUMN postfach_abruf_minuten integer NOT NULL DEFAULT 5
    CHECK (postfach_abruf_minuten BETWEEN 1 AND 60),
  ADD COLUMN postfach_ausfall_toleranz_minuten integer NOT NULL DEFAULT 1440
    CHECK (postfach_ausfall_toleranz_minuten > 0),
  ADD COLUMN freemail_domaenen text[] NOT NULL DEFAULT '{}'::text[];

-- L-M4: Read marked questions and their one secured reply from existing receipts.
CREATE INDEX events_mail_question_source_idx
  ON public.events (tenant_id,(payload->>'itemId'),created_at DESC,id DESC)
  WHERE event_type='COMMUNICATION_MAIL_SENT_V1' AND status='success' AND event_schema_version=1
    AND payload->'antwortErwartet'='true'::jsonb;

CREATE UNIQUE INDEX intake_event_mail_question_answer_uidx
  ON public.intake_event (tenant_id,(nachher->>'mailSentEventId'))
  WHERE art='einsatz' AND nachher->>'action'='mail_question_answered';
