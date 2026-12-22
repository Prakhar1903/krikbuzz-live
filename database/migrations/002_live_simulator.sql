-- 002_live_simulator.sql
-- Adds persistent runtime state, cycle result summaries, and exact delivery
-- reconstruction columns on balls.

-- Prevent concurrent inserts while verifying that balls is empty before
-- adding NOT NULL columns without fabricated defaults.
LOCK TABLE balls IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM balls LIMIT 1) THEN
    RAISE EXCEPTION 'Migration 002 requires an empty balls table; backfill existing rows before applying.';
  END IF;
END $$;

ALTER TABLE balls
  ADD COLUMN penalty_runs SMALLINT NOT NULL,
  ADD COLUMN runs_run SMALLINT NOT NULL,
  ADD COLUMN is_free_hit BOOLEAN NOT NULL,
  ADD COLUMN boundary SMALLINT NULL,
  ADD COLUMN score_after_runs INTEGER NOT NULL,
  ADD COLUMN score_after_wickets SMALLINT NOT NULL,
  ADD COLUMN score_after_legal_balls INTEGER NOT NULL,
  ADD CONSTRAINT balls_penalty_runs_nonnegative_check CHECK (penalty_runs >= 0),
  ADD CONSTRAINT balls_runs_run_nonnegative_check CHECK (runs_run >= 0),
  ADD CONSTRAINT balls_boundary_check CHECK (boundary IS NULL OR boundary IN (4, 6)),
  ADD CONSTRAINT balls_score_after_runs_nonnegative_check CHECK (score_after_runs >= 0),
  ADD CONSTRAINT balls_score_after_wickets_check CHECK (score_after_wickets BETWEEN 0 AND 10),
  ADD CONSTRAINT balls_score_after_legal_balls_check CHECK (score_after_legal_balls BETWEEN 0 AND 120);

ALTER TABLE match_cycles
  ADD COLUMN result_summary JSONB NULL;

CREATE TABLE match_runtime_state (
  match_id TEXT PRIMARY KEY REFERENCES matches (id) ON DELETE RESTRICT,
  cycle_id UUID NOT NULL,
  state_json JSONB NOT NULL,
  -- Unsigned 32-bit PRNG state requires BIGINT because PostgreSQL INTEGER is signed.
  rng_state BIGINT NOT NULL,
  consecutive_illegal_deliveries INTEGER NOT NULL DEFAULT 0,
  next_delivery_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT match_runtime_state_cycle_belongs_to_match_fk
    FOREIGN KEY (cycle_id, match_id)
    REFERENCES match_cycles (id, match_id)
    ON DELETE RESTRICT,
  CONSTRAINT match_runtime_state_rng_state_u32_check
    CHECK (rng_state BETWEEN 0 AND 4294967295),
  CONSTRAINT match_runtime_state_consecutive_illegal_check
    CHECK (consecutive_illegal_deliveries >= 0)
);
