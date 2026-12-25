CREATE TABLE gemini_request_budget (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  lifetime_requests bigint NOT NULL DEFAULT 0,
  quota_day date,
  daily_requests integer NOT NULL DEFAULT 0,
  quota_minute timestamptz,
  minute_requests integer NOT NULL DEFAULT 0
);

INSERT INTO gemini_request_budget DEFAULT VALUES;
