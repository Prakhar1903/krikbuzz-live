# Krikbuzz Live — Database Schema

Railway runs PostgreSQL 18 in production. Local Docker Compose runs PostgreSQL 16. Schema changes are managed through versioned SQL files in `database/migrations/` and applied by `apps/api/src/db/migrate.ts`.

## Entity Relationship Diagram

```mermaid
erDiagram
  users {
    uuid id PK
    text name
    text email UK
    text password_hash
    text role
    timestamptz created_at
    timestamptz updated_at
  }

  matches {
    text id PK
    text team_a
    text team_b
    text match_format
    text venue
    text status
    bigint last_seq
    timestamptz created_at
    timestamptz updated_at
  }

  match_cycles {
    uuid id PK
    text match_id FK
    integer cycle_number
    text status
    timestamptz started_at
    timestamptz ended_at
    timestamptz created_at
  }

  balls {
    uuid id PK
    text match_id FK
    uuid cycle_id FK
    bigint seq
    smallint innings
    integer over_number
    smallint ball_number
    text batter
    text non_striker
    text bowler
    smallint runs_off_bat
    smallint extras
    text extras_type
    smallint total_runs
    boolean is_legal
    boolean is_wicket
    text wicket_type
    text commentary
    text commentary_status
    double_precision shot_angle
    double_precision distance
    double_precision pitch_x
    double_precision pitch_y
    double_precision speed_kmh
    text length
    text shot_type
    timestamptz created_at
  }

  matches ||--o{ match_cycles : "hosts cycles"
  matches ||--o{ balls : "owns sequence"
  match_cycles ||--o{ balls : "groups deliveries"
```

## Implemented Tables (`001_initial_schema.sql`)

| Table | Primary Key | Key Constraints & Indexes |
| --- | --- | --- |
| `users` | `id UUID` | `UNIQUE (email)`, `email = lower(btrim(email))`, `char_length(btrim(name)) BETWEEN 2 AND 60`, non-empty `password_hash`, `role IN ('fan', 'admin')` (default `'fan'`). |
| `matches` | `id TEXT` | Supports exact ID `'demo'`. Checks for non-empty names/venue, `match_format IN ('T20','ODI','TEST')`, `status IN ('scheduled','live','completed')`, `last_seq >= 0`. |
| `match_cycles` | `id UUID` | FK `match_id → matches(id)`. `UNIQUE (match_id, cycle_number)`, `UNIQUE (id, match_id)` (supports composite FK), `cycle_number > 0`, `status IN ('active','completed','aborted')`, partial unique index `match_cycles_one_active_per_match_idx` enforcing at most one `active` cycle per match. |
| `balls` | `id UUID` | `UNIQUE (match_id, seq)` (also serves ordered replay—no redundant index added). Composite FK `(cycle_id, match_id) → match_cycles(id, match_id)` prevents attaching a ball to another match's cycle. Checks: `seq > 0`, `innings IN (1..4)`, `over_number >= 0`, `ball_number BETWEEN 1 AND 6`, non-negative runs, `total_runs = runs_off_bat + extras`, extras/type consistency, wicket/type consistency, nullable tracking and commentary fields, `commentary_status IN ('pending','ready','failed')`. |

*(Schema is created now so Day 2 builds directly on real constraints; no ball history is seeded on Day 1.)*

## Migrations & Seeding

- **Tracking table:** `schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ)`.
- **Concurrency safety:** `runMigrations()` acquires `pg_advisory_lock(42019001)` before reading or applying files, preventing two containers from racing during deployment.
- **Atomicity:** Each `.sql` file executes inside its own `BEGIN` / `COMMIT` transaction (rolled back on error). Reruns safely skip already-applied files.
- **Demo seed (`database/seeds/001_demo_match.sql`):** Inserts match `'demo'` (`India` vs `Australia`, `T20`, `Wankhede Stadium, Mumbai`, `scheduled`) using `ON CONFLICT (id) DO NOTHING`, so repeated runs never duplicate or overwrite an active match.
- **Admin seed (`apps/api/src/db/seed-admin.ts`):** Skips when both `ADMIN_EMAIL` and `ADMIN_PASSWORD` are unset; fails clearly if only one is set; hashes with Argon2id; leaves existing admins unchanged; **never promotes an existing `fan`** (throws `AdminSeedConflictError`).

## Cricket Domain Identifiers

| Field | Meaning | Example |
| --- | --- | --- |
| `match_id` | Stable match identifier | `'demo'` |
| `cycle_id` / `cycle_number` | One complete simulated game inside `'demo'` | Cycle `1`, then Cycle `2` |
| `innings` | Innings within a cycle (`1..4`) | `1` |
| `over_number` | Zero-based completed overs in the innings | `0` (first over) |
| `ball_number` | Position being attempted in the over (`1..6`) | `1`..`6` |
| `seq` | Monotonic, match-wide delivery sequence (`BIGINT`) | `101`, `102`, `103` |

### Why Sequence Numbers Differ from Ball Numbers

Start with 16 completed overs and four legal balls. The delivery label identifies the ball being attempted. The scoreboard shows how many legal balls have been completed.

| `seq` | Delivery label | `is_legal` | Event | Overs after delivery |
| --- | --- | --- | --- | --- |
| `101` | `16.5` | `true` | Fifth legal ball | `16.5` |
| `102` | `16.6` | `false` | Wide, one extra run | `16.5` |
| `103` | `16.6` | `true` | Sixth legal ball ends the over | `17.0` |

The wide adds a run and leaves the sixth ball to be bowled again. A replay from `?since=101` must return both `102` and `103` in order, even though they share the label `16.6`. When a new cycle begins, `matches.last_seq` continues from the previous cycle.

## Planned Atomic Sequence Allocation (Day 2)

```sql
BEGIN;
UPDATE matches
  SET last_seq = last_seq + 1,
      updated_at = now()
WHERE id = $1
RETURNING last_seq;

INSERT INTO balls (match_id, cycle_id, seq, ...)
VALUES ($1, $2, $returned_last_seq, ...);
COMMIT;
```

Running both statements inside **one transaction** lets PostgreSQL hold a row-level lock on the `matches` row until commit. Concurrent writers serialize automatically, failed inserts roll back the increment, and `UNIQUE (match_id, seq)` remains the final invariant. Actual delivery generation is implemented on Day 2.
