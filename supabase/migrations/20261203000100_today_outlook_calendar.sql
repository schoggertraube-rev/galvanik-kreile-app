ALTER TABLE public.company_settings
  ADD COLUMN today_calendar_id text CHECK (length(today_calendar_id) BETWEEN 1 AND 512),
  ADD COLUMN today_calendar_titles boolean NOT NULL DEFAULT false;
