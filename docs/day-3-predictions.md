# Day 3 — Over Predictions, Automatic Settlement & Live Leaderboard

## Architecture Overview

```text
Fan Browser ── POST /api/matches/:id/predictions ──▶ Express (Zod + Auth)
                                                          │
                                                SELECT ... FOR UPDATE (matches row)
                                                          │
                                            evaluatePredictionContext() ──▶ INSERT predictions
                                                          ▲
                                                          │ (serialized on matches row lock)
SimulatorScheduler (2.5s) ──▶ advanceMatch() ─────────────┘
                                  │
                        1. allocateMatchSeq + insertBallRow
                        2. settlePredictionsInTransaction() [same PoolClient]
                           - over_completed -> set-based UPDATE WHERE status='pending'
                           - innings/match/aborted -> void remaining pending
                        3. COMMIT
                                  │
                                  ▼ (post-commit only)
                        WsHub.notifyMatch()
                           ├── /ws?matchId=demo&since=N              ──▶ { type: "ball", ... }
                           └── /ws?matchId=demo&since=N&updates=predictions
                                                                     ──▶ { type: "ball", ... }
                                                                     ──▶ { type: "predictions_updated", asOfSeq, ... }
```

## 1. Prediction API & Rules
- **`POST /api/matches/:id/predictions`** (Bearer auth required):
  - Body: `{ "innings": 1 | 2, "over": 0..19, "bucket": "0-5" | "6-10" | "11+", "expectedCycleNumber"?: number }`
  - Zero-based `over`: `0` = displayed Over 1, `7` = displayed Over 8, `19` = displayed Over 20.
- **`GET /api/matches/:id/predictions`** (`Cache-Control: no-store`, optional auth):
  - Returns `{ matchId, asOfSeq, cycleNumber, window, myPrediction, activePrediction, recentResults }`.
- **Prediction Window & First-Ball Locking**:
  - `hasCurrentOverStarted = (legalBalls % 6 !== 0) || (currentOverDeliveries.length > 0)`.
  - A wide or no-ball at `X.0` adds to `currentOverDeliveries` without incrementing `legalBalls`, immediately locking Over `X` and opening Over `X + 1`.
  - During Over 20 (`over = 19` after its first ball), `window.status` is `'unavailable'` (`FINAL_OVER_IN_PROGRESS`).
- **Scoring Matrix** (all extras—wides, no-balls, byes, leg-byes—count in `event.runsInOver`):
  - `0–5` runs → `"0-5"`, `6–10` runs → `"6-10"`, `11+` runs → `"11+"`.
  - Exact = `10` pts, Adjacent = `3` pts, Opposite = `0` pts.
  - *Examples*:
    - Actual runs = `4` (`"0-5"`): Predicted `0-5` → **10 pts** | Predicted `6-10` → **3 pts** | Predicted `11+` → **0 pts**
    - Actual runs = `8` (`"6-10"`): Predicted `0-5` → **3 pts** | Predicted `6-10` → **10 pts** | Predicted `11+` → **3 pts**
    - Actual runs = `14` (`"11+"`): Predicted `0-5` → **0 pts** | Predicted `6-10` → **3 pts** | Predicted `11+` → **10 pts**
- **Incomplete / Unplayed Overs**:
  - If an innings ends mid-over (`all_out` or `target_reached`), pending predictions for that incomplete over and any unplayed overs are marked `status = 'void'` (`points_awarded = NULL`, `actual_runs = NULL`). Void predictions do not affect points or accuracy.
  - If the 6th legal ball both completes an over and ends the innings, the completed over settles **first**, and only remaining unplayed overs are voided.

## 2. Leaderboard, Ranking & Database Indexes
- **`GET /api/matches/:id/leaderboard?limit=50&offset=0`** (optional auth; `Cache-Control: no-store` when authenticated):
  - **Cumulative scope**: Aggregates all `status = 'settled'` rows for `match_id` across all `demo` cycles.
  - **Competitive ranking**: `RANK() OVER (ORDER BY points DESC, exact_predictions DESC)` computed over the full eligible population **before** `LIMIT`/`OFFSET`. Display tie-break: `first_settled_at ASC, user_id ASC`.
  - **Accuracy**: `ROUND((exactPredictions / settledPredictions) * 100, 2)` (`null` when `settledPredictions === 0`).
- **Indexes (`003_predictions.sql`)**:
  - `predictions_settlement_pending_idx (match_id, cycle_number, innings, over_number) WHERE status = 'pending'`
  - `predictions_user_match_recent_idx (match_id, user_id, submitted_at DESC)`
  - `predictions_leaderboard_settled_idx (match_id, user_id, points_awarded) WHERE status = 'settled'`

## 3. Realtime Notifications & Reconnect
- Opt-in WebSocket URL: `/ws?matchId=demo&since=<seq>&updates=predictions` (omitting `updates` preserves the original ball-only stream).
- Frame: `{ "type": "predictions_updated", "matchId": "demo", "asOfSeq": 144, "cycleNumber": 3, "innings": 1, "over": 7, "reason": "over_completed", "leaderboardChanged": true }`.
- **Ordering & Privacy**: Notifications are emitted only after `COMMIT`, coalesced per subscribed socket, and flushed only after `conn.cursor >= asOfSeq` (so the ball always arrives first). No private user picks or emails are ever broadcast.
- The first physical delivery of an over, including a wide or no-ball, emits an `over_started` invalidation. Refresh prediction state on all prediction invalidations. Refresh the leaderboard when `leaderboardChanged` is true.
- **Reconnect**: Clients reconnect with `since=<lastBallSeq>&updates=predictions`, receive missed balls in order, and refresh predictions after synchronization. Standings refresh on reconnect and settlement when visible. Background views defer work until needed. If the sixth legal ball arrives without a matching notification for 400 ms, the client checks both resources. Only an explicit `CURSOR_AHEAD_OF_MATCH` recovery resets the sequence guards for both views.

## 4. Safe Local Test Commands & Observed Local Measurements
- **Focused API Suites** (against isolated `krikbuzz_test`):
  ```bash
  TEST_DATABASE_URL=postgresql://krikbuzz:krikbuzz_local_dev@127.0.0.1:5434/krikbuzz_test \
    npx --workspace=@krikbuzz/api vitest run tests/predictions tests/leaderboard tests/ws tests/simulator
  ```
- **Frontend Unit Tests & Typecheck**:
  ```bash
  npm run test --workspace=@krikbuzz/web && npm run typecheck --workspace=@krikbuzz/web
  ```
- **Observed Local Measurements (`krikbuzz_test`)**:
  - **50-client mixed realtime smoke test** (25 ball-only + 25 `updates=predictions`, 14 deliveries, 2 completed overs, 1 reconnect): `686 / 686` steady ball frames (`0` missing, `0` duplicates, `0` out-of-order), live ball latency `p50 = 8.54 ms`, `p95 = 20.77 ms`, `max = 23.93 ms` (`0 > 1000 ms`), reconnect recovered `10 / 10` missed balls, and a 25-client concurrent `GET /leaderboard` burst returned `25 / 25` `200 OK` (`p95 = 193.42 ms`).
  - **PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)`** (200 fans, 2,000 settled + 100 pending rows): set-based settlement used `predictions_settlement_pending_idx` (`4.08 ms`), leaderboard `RANK()` aggregation took `4.19 ms`, and user recent results used `predictions_user_match_recent_idx` (`0.09 ms`).

## 5. Limitations
- Single-instance PostgreSQL + in-memory `WsHub` (multi-instance Redis Pub/Sub fan-out is deferred).
- Rank movement indicators (`↑`/`↓`) are session-local in the frontend from consecutive confirmed snapshots.
- Legacy 3-field `POST /predictions` without `expectedCycleNumber` binds to the active/upcoming cycle under the lock.

---

## Interview Walkthrough Q&A

1. **How do you prevent a fan from predicting twice?**
   `UNIQUE (match_id, cycle_number, user_id, innings, over_number)` in PostgreSQL, mapping SQLSTATE `23505` on that constraint to `409 PREDICTION_ALREADY_EXISTS`.
2. **What happens if two requests arrive at the exact same time?**
   The match row lock serializes submissions. For two picks in the same open window, the unique index enforces the final result: one commits and the other receives `23505` → `409 PREDICTION_ALREADY_EXISTS`, never silently overwriting the first bucket.
3. **What happens when a fan submits at exactly the moment an over starts?**
   Both `advanceMatch` and `submitPrediction` acquire `SELECT ... FROM matches WHERE id = $1 FOR UPDATE`. Whichever acquires the lock first commits; the second reads the committed state and rejects if the over has started (`409 PREDICTION_LOCKED`).
4. **Why do you use a PostgreSQL row lock (`FOR UPDATE`)?**
   So eligibility evaluation and insertion see a consistent, serialized view of the match runtime state without race conditions between the 2.5s simulator and incoming HTTP requests.
5. **Why is a unique constraint still necessary if you have a row lock?**
   Defense-in-depth: the `UNIQUE` index guarantees data integrity at the storage level even if another code path or bug ever bypassed application-level checks.
6. **How do wides and no-balls affect the prediction window?**
   `hasCurrentOverStarted` checks `legalBalls % 6 !== 0 || currentOverDeliveries.length > 0`, so a wide or no-ball at `X.0` locks Over `X` immediately even though `legalBalls` stays `0`.
7. **How do you calculate prediction points?**
   Inside `advanceMatch`'s transaction, `over_completed.runsInOver` (which includes all extras) is mapped to `'0-5' | '6-10' | '11+'` and scored via a set-based `UPDATE predictions`: `10` for exact, `3` for adjacent, `0` for opposite.
8. **How do you prevent awarding the same points twice?**
   The settlement `UPDATE` filters `WHERE status = 'pending'`, and the leaderboard computes `SUM(points_awarded)` from `status = 'settled'` rows rather than incrementing a mutable counter.
9. **What happens if the server crashes during settlement?**
   Everything before `COMMIT` is rolled back by PostgreSQL cleanly; no `predictions_updated` WebSocket frame is emitted, and the next tick retries cleanly.
10. **Why is settlement part of the delivery transaction?**
    So ball insertion, sequence allocation, prediction settlement, and runtime snapshot update commit or roll back atomically.
11. **Why are WebSocket notifications emitted after `COMMIT`?**
    So subscribers never observe uncommitted data or receive false invalidations for rolled-back transactions, and `wsHub` flushes `predictions_updated` only once `conn.cursor >= asOfSeq`.
12. **Why send prediction invalidations instead of broadcasting every user's private prediction?**
    `/ws` is unauthenticated; broadcasting a match-level `predictions_updated` hint keeps user picks private and avoids per-fan DB queries on every ball.
13. **How does a disconnected fan recover a missed prediction result?**
    Reconnecting with `since=<lastBallSeq>` replays missed balls in order, and `onSynchronized` triggers `usePredictions` and `useLeaderboard` to refetch authoritative REST state, using `asOfSeq` + request-generation guards.
14. **How do leaderboard ties work?**
    `RANK() OVER (ORDER BY points DESC, exact_predictions DESC)` assigns identical competitive ranks when both points and exact counts match, leaving a gap after ties (`[1, 1, 3]`).
15. **Why calculate rank before pagination?**
    So ranks are global across all eligible participants rather than resetting to `1` on page 2.
16. **How does a fan outside the first page see their correct rank?**
    `GET /leaderboard` computes `me` from the full ranked CTE independently of `LIMIT`/`OFFSET`, and `PersonalStanding` renders `me`.
17. **How do you prevent stale HTTP responses from overwriting newer results?**
    `AbortController`, `requestGenRef`, `sessionEpochRef`, `lastAcceptedSeqRef`, and `(limit, offset)` matching discard older, cross-user, or cross-page responses; `POST` bumps `stateRequestGenRef` so a same-sequence `GET` cannot erase a newly locked pick.
18. **What happens when the match loops?**
    `createNextCycleState` increments `cycle_number`; predictions are scoped by `cycle_number` (so fans can predict Over 1 again in the new cycle), while the leaderboard aggregates `status = 'settled'` cumulatively across all cycles of `demo`.
19. **What happens when an innings ends before the over completes?**
    `innings_completed` voids any remaining `status = 'pending'` predictions for that innings (`points_awarded = NULL`, `actual_runs = NULL`), after settling any completed over on that delivery.
20. **What would become a bottleneck at 100,000 connected fans?**
    Single-process WebSocket fan-out and memory limits, PostgreSQL connection pool contention, `matches` row `FOR UPDATE` serialization, `SUM/RANK()` aggregation over large `predictions` tables, and thundering-herd REST `GET /leaderboard` bursts after each over. Future scaling would add Redis Pub/Sub across API replicas, single-leader simulator scheduling, short-TTL cached public leaderboard snapshots keyed by `asOfSeq`, and incrementally maintained totals.
