-- 005_commentary_worker.sql
-- Adds durable pending commentary work tracking, match-scoped commentary
-- publication counters, and publication sequence/source metadata on balls.
-- Existing historical balls are intentionally left unqueued.

CREATE TABLE match_commentary_state (
  match_id TEXT PRIMARY KEY REFERENCES matches (id) ON DELETE CASCADE,
  last_commentary_seq BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT match_commentary_state_last_seq_nonnegative_check CHECK (last_commentary_seq >= 0)
);

ALTER TABLE balls
  ADD COLUMN commentary_seq BIGINT NULL,
  ADD COLUMN commentary_source TEXT NULL,
  ADD COLUMN commentary_updated_at TIMESTAMPTZ NULL,
  ADD CONSTRAINT balls_commentary_seq_positive_check CHECK (
    commentary_seq IS NULL OR commentary_seq > 0
  ),
  ADD CONSTRAINT balls_commentary_source_check CHECK (
    commentary_source IS NULL OR commentary_source IN ('ai', 'fallback')
  );

-- Serves ordered commentary recovery queries without touching historical NULL rows.
CREATE UNIQUE INDEX balls_match_commentary_seq_unique_idx
  ON balls (match_id, commentary_seq)
  WHERE commentary_seq IS NOT NULL;

-- Transient queue for active/retrying commentary work; completed rows are deleted.
CREATE TABLE commentary_jobs (
  ball_id UUID PRIMARY KEY REFERENCES balls (id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  cycle_id UUID NOT NULL,
  cycle_number INTEGER NOT NULL,
  ball_seq BIGINT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  lease_until TIMESTAMPTZ NULL,
  lease_token UUID NULL,
  last_failure_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT commentary_jobs_match_ball_seq_unique UNIQUE (match_id, ball_seq),
  CONSTRAINT commentary_jobs_attempt_nonnegative_check CHECK (attempt_count >= 0),
  CONSTRAINT commentary_jobs_ball_seq_positive_check CHECK (ball_seq > 0),
  CONSTRAINT commentary_jobs_cycle_number_positive_check CHECK (cycle_number > 0)
);

-- Supports due job claiming ordered by next_attempt_at and ball_seq.
CREATE INDEX commentary_jobs_due_idx
  ON commentary_jobs (next_attempt_at ASC, ball_seq ASC);
