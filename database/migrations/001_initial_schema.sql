-- 001_initial_schema.sql
-- Krikbuzz Live initial relational schema.
--
-- Future atomic delivery sequence allocation pattern (Day 2 simulator):
-- Inside a single database transaction:
--   BEGIN;
--   UPDATE matches
--     SET last_seq = last_seq + 1,
--         updated_at = now()
--   WHERE id = $1
--   RETURNING last_seq;
--   INSERT INTO balls (match_id, cycle_id, seq, ...)
--   VALUES ($1, $2, $returned_last_seq, ...);
--   COMMIT;
-- PostgreSQL acquires a row-level lock on the matches row for the duration of
-- the transaction, serializing sequence allocation across concurrent workers
-- (even across multiple Node.js replicas) and preventing duplicate or reused seq
-- values across match cycles. The UNIQUE (match_id, seq) constraint acts as the
-- final database-level safety net.

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_name_length_check CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  CONSTRAINT users_email_normalized_check CHECK (
    email = lower(btrim(email)) AND char_length(email) > 3 AND position('@' IN email) > 1
  ),
  CONSTRAINT users_email_unique UNIQUE (email),
  CONSTRAINT users_password_hash_nonempty_check CHECK (char_length(btrim(password_hash)) > 0),
  CONSTRAINT users_role_check CHECK (role IN ('fan', 'admin'))
);

CREATE TABLE matches (
  id TEXT PRIMARY KEY,
  team_a TEXT NOT NULL,
  team_b TEXT NOT NULL,
  match_format TEXT NOT NULL,
  venue TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  last_seq BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT matches_id_nonempty_check CHECK (char_length(btrim(id)) > 0),
  CONSTRAINT matches_teams_nonempty_check CHECK (
    char_length(btrim(team_a)) > 0 AND char_length(btrim(team_b)) > 0
  ),
  CONSTRAINT matches_venue_nonempty_check CHECK (char_length(btrim(venue)) > 0),
  CONSTRAINT matches_format_check CHECK (match_format IN ('T20', 'ODI', 'TEST')),
  CONSTRAINT matches_status_check CHECK (status IN ('scheduled', 'live', 'completed')),
  CONSTRAINT matches_last_seq_nonnegative_check CHECK (last_seq >= 0)
);

CREATE TABLE match_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE RESTRICT,
  cycle_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT match_cycles_cycle_number_positive_check CHECK (cycle_number > 0),
  CONSTRAINT match_cycles_status_check CHECK (status IN ('active', 'completed', 'aborted')),
  CONSTRAINT match_cycles_ended_after_start_check CHECK (
    ended_at IS NULL OR ended_at >= started_at
  ),
  CONSTRAINT match_cycles_active_no_end_check CHECK (
    status <> 'active' OR ended_at IS NULL
  ),
  CONSTRAINT match_cycles_match_cycle_number_unique UNIQUE (match_id, cycle_number),
  -- Supports the composite foreign key from balls(cycle_id, match_id)
  -- ensuring every delivery references a cycle belonging to the same match.
  CONSTRAINT match_cycles_id_match_unique UNIQUE (id, match_id)
);

-- Enforce at most one active cycle per match at the database level.
CREATE UNIQUE INDEX match_cycles_one_active_per_match_idx
  ON match_cycles (match_id)
  WHERE status = 'active';

CREATE TABLE balls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches (id) ON DELETE RESTRICT,
  cycle_id UUID NOT NULL,
  seq BIGINT NOT NULL,
  innings SMALLINT NOT NULL,
  over_number INTEGER NOT NULL,
  ball_number SMALLINT NOT NULL,
  batter TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_off_bat SMALLINT NOT NULL DEFAULT 0,
  extras SMALLINT NOT NULL DEFAULT 0,
  extras_type TEXT NULL,
  total_runs SMALLINT NOT NULL,
  is_legal BOOLEAN NOT NULL DEFAULT true,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  wicket_type TEXT NULL,
  commentary TEXT NULL,
  commentary_status TEXT NOT NULL DEFAULT 'pending',
  shot_angle DOUBLE PRECISION NULL,
  distance DOUBLE PRECISION NULL,
  pitch_x DOUBLE PRECISION NULL,
  pitch_y DOUBLE PRECISION NULL,
  speed_kmh DOUBLE PRECISION NULL,
  length TEXT NULL,
  shot_type TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Also serves replay queries filtering by match_id and ordering by seq.
  -- Do not add a separate redundant index on (match_id, seq).
  CONSTRAINT balls_match_seq_unique UNIQUE (match_id, seq),
  CONSTRAINT balls_cycle_belongs_to_match_fk
    FOREIGN KEY (cycle_id, match_id)
    REFERENCES match_cycles (id, match_id)
    ON DELETE RESTRICT,
  CONSTRAINT balls_seq_positive_check CHECK (seq > 0),
  CONSTRAINT balls_innings_check CHECK (innings IN (1, 2, 3, 4)),
  CONSTRAINT balls_over_number_nonnegative_check CHECK (over_number >= 0),
  CONSTRAINT balls_ball_number_check CHECK (ball_number BETWEEN 1 AND 6),
  CONSTRAINT balls_players_nonempty_check CHECK (
    char_length(btrim(batter)) > 0
    AND char_length(btrim(non_striker)) > 0
    AND char_length(btrim(bowler)) > 0
  ),
  CONSTRAINT balls_runs_off_bat_nonnegative_check CHECK (runs_off_bat >= 0),
  CONSTRAINT balls_extras_nonnegative_check CHECK (extras >= 0),
  CONSTRAINT balls_extras_type_check CHECK (
    extras_type IS NULL OR extras_type IN ('wide', 'no_ball', 'bye', 'leg_bye', 'penalty')
  ),
  CONSTRAINT balls_extras_consistency_check CHECK (
    (extras = 0 AND extras_type IS NULL) OR (extras > 0 AND extras_type IS NOT NULL)
  ),
  CONSTRAINT balls_total_runs_check CHECK (total_runs = runs_off_bat + extras),
  CONSTRAINT balls_wicket_consistency_check CHECK (is_wicket = true OR wicket_type IS NULL),
  CONSTRAINT balls_commentary_status_check CHECK (
    commentary_status IN ('pending', 'ready', 'failed')
  ),
  CONSTRAINT balls_distance_nonnegative_check CHECK (distance IS NULL OR distance >= 0),
  CONSTRAINT balls_speed_positive_check CHECK (speed_kmh IS NULL OR speed_kmh > 0)
);
