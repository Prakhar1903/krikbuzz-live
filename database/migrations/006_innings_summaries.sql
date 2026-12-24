-- 006_innings_summaries.sql
-- Adds durable, idempotent innings summary jobs and persisted recaps.
-- Preserves all existing Day 1-5 tables and rows.

CREATE TABLE innings_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL,
  innings SMALLINT NOT NULL,
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  start_seq BIGINT NOT NULL,
  end_seq BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  source TEXT NULL,
  headline TEXT NULL,
  summary_text TEXT NULL,
  highlights_json JSONB NULL,
  statistics_json JSONB NULL,
  momentum_json JSONB NULL,
  facts_json JSONB NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  lease_expires_at TIMESTAMPTZ NULL,
  lease_token UUID NULL,
  last_error_code TEXT NULL,
  generated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT innings_summaries_unique_innings UNIQUE (match_id, cycle_number, innings),
  CONSTRAINT innings_summaries_cycle_positive_check CHECK (cycle_number > 0),
  CONSTRAINT innings_summaries_innings_check CHECK (innings IN (1, 2)),
  CONSTRAINT innings_summaries_start_seq_positive_check CHECK (start_seq > 0),
  CONSTRAINT innings_summaries_seq_range_check CHECK (end_seq >= start_seq),
  CONSTRAINT innings_summaries_status_check CHECK (
    status IN ('pending', 'processing', 'ready', 'fallback')
  ),
  CONSTRAINT innings_summaries_source_check CHECK (
    source IS NULL OR source IN ('gemini', 'deterministic')
  ),
  CONSTRAINT innings_summaries_source_status_check CHECK (
    source IS NULL
    OR (status = 'ready' AND source = 'gemini')
    OR (status = 'fallback' AND source = 'deterministic')
  ),
  CONSTRAINT innings_summaries_schema_version_check CHECK (schema_version > 0),
  CONSTRAINT innings_summaries_revision_nonnegative_check CHECK (revision >= 0),
  CONSTRAINT innings_summaries_attempt_nonnegative_check CHECK (attempt_count >= 0),
  CONSTRAINT innings_summaries_completed_content_check CHECK (
    (status IN ('pending', 'processing') AND source IS NULL)
    OR (
      status IN ('ready', 'fallback')
      AND source IS NOT NULL
      AND headline IS NOT NULL
      AND summary_text IS NOT NULL
      AND highlights_json IS NOT NULL
      AND jsonb_typeof(highlights_json) = 'array'
      AND jsonb_array_length(highlights_json) = 3
      AND statistics_json IS NOT NULL
      AND momentum_json IS NOT NULL
      AND generated_at IS NOT NULL
    )
  )
);

CREATE INDEX innings_summaries_due_idx
  ON innings_summaries (next_attempt_at ASC, created_at ASC)
  WHERE status IN ('pending', 'processing');

CREATE INDEX innings_summaries_match_cycle_idx
  ON innings_summaries (match_id, cycle_number DESC, innings ASC);
