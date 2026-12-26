ALTER TABLE gemini_request_budget
  ADD COLUMN summary_day date,
  ADD COLUMN summary_requests integer NOT NULL DEFAULT 0,
  ADD COLUMN summary_minute timestamptz,
  ADD COLUMN summary_minute_requests integer NOT NULL DEFAULT 0;
