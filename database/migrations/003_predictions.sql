-- 003_predictions.sql
-- Adds persistent over-by-over fan predictions with database-level duplicate
-- protection, status/points consistency checks, and settlement/leaderboard indexes.
-- Note: Uses server-derived cycle_number (with match_id FK) rather than requiring
-- a pre-created match_cycles row so Over 1 of Cycle 1 or Cycle N+1 can be
-- predicted before its first delivery creates the match_cycles row.

CREATE TABLE predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE RESTRICT,
  cycle_number INTEGER NOT NULL,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  innings SMALLINT NOT NULL,
  over_number SMALLINT NOT NULL,
  bucket TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  points_awarded SMALLINT NULL,
  actual_runs INTEGER NULL,
  actual_bucket TEXT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  settled_at TIMESTAMPTZ NULL,
  settled_seq BIGINT NULL,
  CONSTRAINT predictions_cycle_number_positive_check CHECK (cycle_number > 0),
  CONSTRAINT predictions_innings_check CHECK (innings IN (1, 2)),
  CONSTRAINT predictions_over_number_check CHECK (over_number BETWEEN 0 AND 19),
  CONSTRAINT predictions_bucket_check CHECK (bucket IN ('0-5', '6-10', '11+')),
  CONSTRAINT predictions_status_check CHECK (status IN ('pending', 'settled', 'void')),
  CONSTRAINT predictions_points_check CHECK (
    points_awarded IS NULL OR points_awarded IN (0, 3, 10)
  ),
  CONSTRAINT predictions_actual_runs_nonnegative_check CHECK (
    actual_runs IS NULL OR actual_runs >= 0
  ),
  CONSTRAINT predictions_actual_bucket_check CHECK (
    actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+')
  ),
  CONSTRAINT predictions_settled_seq_positive_check CHECK (
    settled_seq IS NULL OR settled_seq > 0
  ),
  CONSTRAINT predictions_status_fields_consistency_check CHECK (
    (
      status = 'pending'
      AND points_awarded IS NULL
      AND actual_runs IS NULL
      AND actual_bucket IS NULL
      AND settled_at IS NULL
      AND settled_seq IS NULL
    )
    OR (
      status = 'settled'
      AND points_awarded IS NOT NULL
      AND actual_runs IS NOT NULL
      AND actual_bucket IS NOT NULL
      AND settled_at IS NOT NULL
      AND settled_seq IS NOT NULL
    )
    OR (
      status = 'void'
      AND points_awarded IS NULL
      AND actual_runs IS NULL
      AND actual_bucket IS NULL
      AND settled_at IS NOT NULL
      AND settled_seq IS NOT NULL
    )
  ),
  CONSTRAINT predictions_unique_user_over UNIQUE (
    match_id,
    cycle_number,
    user_id,
    innings,
    over_number
  )
);

-- Supports fast lookup of pending predictions when an over or innings completes.
CREATE INDEX predictions_settlement_pending_idx
  ON predictions (match_id, cycle_number, innings, over_number)
  WHERE status = 'pending';

-- Supports fetching a user's active, locked, and recent predictions for a match.
CREATE INDEX predictions_user_match_recent_idx
  ON predictions (match_id, user_id, submitted_at DESC);

-- Supports future cumulative leaderboard aggregation over settled predictions.
CREATE INDEX predictions_leaderboard_settled_idx
  ON predictions (match_id, user_id, points_awarded)
  WHERE status = 'settled';
