# Day 5 · Commentary engine (5.1A)

The standalone service accepts committed PublicBall values through
`generateForDelivery` or `generateForBatch`. Worker scheduling, persistence,
socket updates and the live UI belong to 5.1B and 5.1C. Generation is off by default.

## How the commentary stays grounded

1. Build facts from one delivery. Use its boundary flag, runs off the bat,
   extras, wicket type and free-hit flag. Four total runs need not be a boundary.
   Resolve player IDs from the roster. Unknown IDs use generic labels.
   The optional team context lists the first batting team followed by the chasing team.
2. Build an independent set of approved openings, endings and alternative sentences
   for each delivery. Gemini receives these choices, the sequence, outcome and free-hit
   flag. It chooses a tone and composes a line within those choices. This limits variety
   in exchange for factual control. No account data or chat history is needed.
3. Validate the JSON envelope, then each item. Require an exact match to an allowed
   sentence or opening plus ending for that sequence. Substitute {BATTER} and
   {BOWLER} locally and add the free-hit prefix. A sentence containing "no run"
   could still invent rain or reverse player roles. Keyword checks alone missed both.
4. On failure, return deterministic wording with source `fallback`, failureReason
   and retryability. Never publish raw rejected model output.

Batch calls require one match, one cycle and distinct sequences. Chunks run
sequentially within a call. The concurrency cap applies across calls on the same
service instance. Missing, duplicate and malformed items fall back independently.
Unknown sequences cannot produce an output. An invalid envelope fails the chunk.
A provider 429 sets a bounded shared cooldown for that commentary instance.

## Configuration and capacity

| Variable | Default |
| --- | --- |
| AI_COMMENTARY_ENABLED | false |
| AI_COMMENTARY_MODEL | gemini-3.5-flash-lite |
| AI_COMMENTARY_TIMEOUT_MS | 8000 |
| AI_COMMENTARY_MAX_CONCURRENCY | 2 |
| AI_COMMENTARY_BATCH_SIZE | 2 |

At one ball every 2.5 seconds, a day has 34,560 deliveries. Full batches of
1, 2, 3 and 4 need 34,560, 17,280, 11,520 and 8,640 requests respectively.
Partial flushes and retries increase volume. Waiting for a second ball adds
up to 2.5 seconds at nominal cadence. Actual quota and sustained capacity
remain unverified. Moderation and commentary may share provider quota.

## Verification

From the repository root, run the following with the local provider configuration.
The live command explicitly opts in even when the automatic worker is disabled.
It makes at most six requests and exits unsuccessfully on any fallback.

```sh
npm test -w @krikbuzz/api -- tests/commentary tests/ai tests/chat/chat.ai-moderator.test.ts tests/cricket
node --env-file=.env --import tsx apps/api/tests/commentary/verify-commentary.ts --live
```

The focused run passed 104 tests across 13 files. Two seeded T20 matches exercised
fallback and all permitted sentence combinations for each generated ball.
The real provider check used synthetic deliveries. All seven lines passed validation.

| Case | Provider duration (ms) |
| --- | ---: |
| Dot | 7883 |
| Four | 984 |
| Six | 5933 |
| Bowled | 6008 |
| No-ball plus four | 946 |
| Single and wide in one batch | 1388 |

## Worker handoff

Create one shared commentary service per worker. Generate once per ball after
commit, outside any database transaction and independently of ball fan-out.
Use match, cycle and sequence to guard writes. Keep pending work recoverable
after restart, bound retries and respect retryAfterMs. Persist validated AI
lines as ready. For exhausted failures, keep the deterministic text with a
failed status so it can be displayed accurately. Recover late updates for
already received balls separately from the delivery cursor.

---

# Day 5 — Asynchronous Commentary Worker, Database & Realtime Updates (Session 5.1B)

## 9. Session 5.1B Architecture

Session 5.1B integrates the Session 5.1A commentary engine into the live backend without blocking ball commits or WebSocket fan-out:

```
Simulator TX (BEGIN)
  -> Insert ball (commentary = NULL, commentary_status = 'pending')
  -> Update match_runtime_state & settle predictions
  -> registerCommentaryJobInTx (commentary_jobs) when AI_COMMENTARY_ENABLED=true
COMMIT
  ├──> WsHub.notifyMatch (independent ball fan-out)
  └──> CommentaryWorker.wake() (non-blocking)
         ├──> Claim due batch (SELECT ... FOR UPDATE SKIP LOCKED, same match+cycle) -> COMMIT & release DB conn
         ├──> commentaryService.generateForBatch(balls, teamContext) (no DB conn held!)
         └──> persistCommentaryPublication (short TX: verify lease_token, allocate match_commentary_state.last_commentary_seq, update balls, delete commentary_jobs)
                └──> WsHub.notifyCommentaryMatch -> commentary_updated frames
```

### Key Files Added/Updated
- `database/migrations/005_commentary_worker.sql` — `match_commentary_state`, `balls.commentary_seq`, `balls.commentary_source`, `balls.commentary_updated_at`, partial unique index `balls_match_commentary_seq_unique_idx`, and transient `commentary_jobs` table + `commentary_jobs_due_idx`.
- `apps/api/src/modules/commentary/commentary.repository.ts` — Transactional job registration, atomic `FOR UPDATE SKIP LOCKED` claiming, lease verification & publication sequence allocation, job rescheduling, and indexed recovery queries.
- `apps/api/src/modules/commentary/commentary.worker.ts` — Bounded concurrency (`activeBatches <= maxConcurrency`), bounded batch-wait (`maxBatchWaitMs`), exponential backoff + jitter retries, 429 cooldown deferral, terminal fallback (`status='failed'`, `source='fallback'`), and graceful shutdown.
- `apps/api/src/modules/simulator/simulator.service.ts` — Calls `registerCommentaryJobInTx` inside the delivery transaction when `commentaryEnabled` is true.
- `apps/api/src/modules/matches/matches.routes.ts` — Adds `GET /api/matches/:id/commentary?since=<commentarySeq>&limit=100` (max limit 500).
- `apps/api/src/modules/ws/ws.validation.ts`, `ws.types.ts`, `ws.hub.ts` — Adds `updates=commentary`, `commentarySince`, `commentary_updated`, `commentary_reset`, delivery-before-commentary ordering on live sockets, and independent commentary replay/dispatch.
- `apps/api/src/modules/admin/admin.routes.ts`, `apps/api/src/app.ts`, `apps/api/src/server.ts` — Lifecycle wiring and safe `commentary` operational metrics in `GET /api/admin/status`.

## 10. Database & Historical Row Semantics

- **Pre-feature historical balls**: Have `commentary_seq IS NULL`, `commentary_source IS NULL`, and no row in `commentary_jobs`. The worker never backfills or touches them.
- **Transient queue**: Completed/failed jobs are deleted from `commentary_jobs` inside the persistence transaction, keeping table size proportional only to active/retrying jobs.
- **Publication counter consistency**: `match_commentary_state.last_commentary_seq` is incremented via `INSERT ... ON CONFLICT DO UPDATE` inside the same short transaction as `UPDATE balls`, ensuring commit-ordered `commentary_seq` values even when balls complete out of order.

## 11. Session 5.1C Frontend Handoff Contract

- **REST**:
  - `GET /api/matches/:id/balls?since=<seq>` continues returning `commentary` and `commentaryStatus` (`'pending' | 'ready' | 'failed'`).
  - `GET /api/matches/:id/commentary?since=<commentarySeq>&limit=100` returns `{ matchId, latestCommentarySeq, updates, pagination: { hasMore, nextSince } }`.
- **WebSocket**:
  - Subscribe: `/ws?matchId=demo&since=<ballSeq>&updates=predictions,chat,commentary&chatSince=<chatSeq>&commentarySince=<commentarySeq>`
  - `commentary_updated`: `{ type: 'commentary_updated', matchId, cycleNumber, commentarySeq, ballSeq, commentary, commentaryStatus: 'ready' | 'failed', source: 'ai' | 'fallback' }`
  - `commentary_reset`: `{ type: 'commentary_reset', matchId, reason: 'CURSOR_AHEAD', latestCommentarySeq }`
- **UI Rendering Rules**:
  - `pending`: render deterministic delivery description immediately (no blank row).
  - `ready`: update matching ball (matched by `matchId` + `cycleNumber` + `ballSeq`) with persisted AI commentary; subtle AI indicator allowed.
  - `failed`: render persisted fallback text without an AI badge.
  - Never sort the ball timeline by `commentarySeq`, never duplicate ball rows, and never re-trigger boundary/wicket animations on commentary updates.

On first load, use the scorecard's `latestCommentarySeq`. PostgreSQL reads it
in the same snapshot as the recent deliveries. On reconnect, use the last
contiguous publication actually applied by the client. Background scorecard
refreshes must never advance this cursor because they cover only 12 deliveries.
A commentary reset replaces the publication cursor and refreshes the scorecard.

## 12. Local verification results (Session 5.1B)

The full API suite passed 264 tests in 31 files. Run the scripts below from
the repository root with an explicit disposable local TEST_DATABASE_URL
ending in _test. They truncate test tables. Only the last script calls Gemini.

```sh
node --import tsx apps/api/tests/ws/run-session-51b-load.ts
node --import tsx apps/api/tests/ws/run-session-51b-load.ts --slow
node --env-file=.env --import tsx apps/api/tests/commentary/verify-e2e-commentary.ts --live
```

Both loopback load runs used 50 sockets, 20 scheduled balls, a deterministic
commentary provider and 10 batches of two. Each run verified 1,000 ball frames,
600 commentary frames and 50 chat frames with zero gaps, duplicates or
ordering errors. No jobs remained. The slow run used one 7-second call and
nine 3-second calls. Its 940 connected ball samples exclude 60 offline deliveries.

| Local scenario | Ball p95 / max | Commentary fan-out p95 | Ball to commentary p95 | 10-client catch-up |
| --- | --- | --- | --- | --- |
| 150 ms simulated provider | 11.81 / 13.31 ms | 8.10 ms | 2.74 s | 130.66 ms |
| Slow simulated provider | 21.14 / 26.47 ms | 12.12 ms | 9.59 s | 154.08 ms |

In the slow run, each reconnect recovered six balls, six commentary publications
and two posts. A separate real Gemini run made two requests for three local
simulator deliveries. All three stored lines were ready with source ai, with
5.93–6.47 seconds from delivery creation to publication. REST, live frames
and reconnect frames matched. This short test does not verify sustained quota
or production network latency.

## 13. Interview Walkthrough Q&A (Session 5.1B)

1. **Why is AI commentary generated asynchronously?**
   External LLM calls take 1–8 seconds and can fail or rate-limit, whereas live balls commit every 2.5 seconds and must reach fans in <1 second.
2. **Why should Gemini never run inside a delivery transaction?**
   Holding a PostgreSQL transaction open during external HTTP I/O exhausts the connection pool, holds row locks on `matches`/`match_runtime_state`, and risks rolling back committed deliveries on AI failure.
3. **What happens if Gemini takes 8 seconds while balls arrive every 2.5 seconds?**
   The simulator commits balls independently and broadcasts them immediately; `commentary_jobs` buffers pending work up to `maxBatchSize` and `maxConcurrency` without blocking the scoreboard.
4. **Why use PostgreSQL for the work queue?**
   It keeps durability, transactional job registration with ball inserts, and crash recovery in one ACID database without introducing Redis/BullMQ operational complexity.
5. **What is `FOR UPDATE SKIP LOCKED`?**
   It lets a worker lock due rows while skipping rows already locked by another worker, preventing duplicate claims without lock contention.
6. **How do two workers avoid processing the same active job?**
   Each claim sets a unique `lease_token` and future `lease_until` inside a `FOR UPDATE SKIP LOCKED` transaction; other workers skip locked or unexpired leased rows.
7. **What happens if a worker crashes after claiming a job?**
   Its `lease_until` expires after `AI_COMMENTARY_LEASE_MS` (default 30s), allowing another worker to reclaim and complete the job.
8. **How does a lease token prevent stale updates?**
   `persistCommentaryPublication` locks `commentary_jobs` and requires `lease_token = $expected AND lease_until > clock_timestamp()`. A slow or stale worker whose lease was reclaimed is rejected.
9. **Is Gemini invocation exactly once?**
   No—external HTTP calls are at-least-once (e.g., crash after Gemini responds but before DB commit). However, DB persistence and publication are at-most-one per delivery.
10. **How do you guarantee one accepted published commentary result per delivery?**
    `persistCommentaryPublication` checks `balls.commentary_seq IS NULL AND balls.commentary_status = 'pending'` under `FOR UPDATE` before allocating `commentary_seq` and deleting the job.
11. **Why does commentary require an independent recovery cursor?**
    A fan can receive ball `100` while its commentary is still `pending`, disconnect, and reconnect after ball `101` commits. Replaying balls `> 100` would miss the late commentary update for ball `100`.
12. **What happens when ball 102 commentary finishes before ball 101?**
    Ball 102 gets `commentary_seq = N` and ball 101 gets `commentary_seq = N + 1`. Both are delivered and recoverable via `commentarySince`, while the ball timeline stays ordered by `ballSeq`.
13. **How does a disconnected fan recover commentary for a ball already received?**
    The client reconnects with `commentarySince=<lastCommentarySeq>` (or calls `GET /api/matches/:id/commentary?since=...`), receiving all `commentary_updated` events committed while offline.
14. **How do you distinguish genuine AI commentary from fallback?**
    `balls.commentary_status` is `'ready'` (`source: 'ai'`) for validated Gemini output and `'failed'` (`source: 'fallback'`) for terminal deterministic fallback.
15. **How do you avoid generating commentary separately for 100,000 fans?**
    Commentary is generated once per committed delivery by the background worker, stored on `balls`, and fanned out via a shared per-match `WsHub` dispatcher.
16. **What happens when Gemini quota is exhausted?**
    HTTP 429 triggers `providerCooldownUntilMs` deferral, bounded retries, and then terminal deterministic fallback so the match centre keeps running.
17. **Why might external provider quota become a bottleneck before WebSocket throughput?**
    The local check covered 50 sockets. Provider quota depends on delivery rate, batch size and retries, even with only one fan. Larger audiences require separate capacity testing.
18. **How would Redis pub/sub help across multiple server instances?**
    Multiple API replicas could publish `commentary_updated` notifications to a Redis channel so any replica's `WsHub` wakes up immediately instead of waiting for its 5s reconciliation poll.
19. **Why would PostgreSQL still be needed after adding Redis?**
    Redis pub/sub is fire-and-forget; PostgreSQL remains the durable source of truth for `commentary_jobs`, `balls`, `match_commentary_state`, and `commentarySince` reconnect replay.
20. **How do you prevent commentary failures from affecting fan chat moderation?**
    Commentary uses its own `commentary_jobs` queue, `commentaryWorker`, concurrency pool, and cooldown state, independent of chat moderation scheduling. Both workloads can still compete for shared provider quota.

---

# Day 5 — Live AI Commentary UI & Frontend Integration (Session 5.1C)

## 14. Session 5.1C Overview

Session 5.1C upgrades the frontend ball-by-ball feed into a real-time editorial **Live Commentary** experience integrated with the Session 5.1A/5.1B backend over the existing shared WebSocket connection.

### Updated Frontend Files
- `apps/web/src/types/liveMatch.ts` — Adds `CommentarySource`, `WsCommentaryUpdatedFrame`, `WsCommentaryResetFrame`, and `CommentaryRecoveryResponse`.
- `apps/web/src/services/matches.ts` — Adds `fetchCommentaryUpdates(matchId, sinceSeq, limit, signal)`.
- `apps/web/src/services/matchSocket.ts` — Adds `subscribeCommentary`, `commentarySince`, and strict `commentary_updated` / `commentary_reset` validation (requiring consistent `ready + ai` or `failed + fallback` pairing).
- `apps/web/src/utils/liveMatchReducer.ts` — Adds `lastCommentarySeq`, bounded `pendingCommentaryUpdates` (max 64), `hasVerifiedAiCommentary`, `commentaryDegraded`, `APPLY_COMMENTARY_UPDATE`, `APPLY_COMMENTARY_BATCH`, `SET_COMMENTARY_CURSOR`, and snapshot race protection for both `ready` and `failed` commentary.
- `apps/web/src/hooks/useLiveMatch.ts` — Uses `latestCommentarySeq` from the same repeatable-read scorecard snapshot as the visible balls, WebSocket `commentarySince` subscription, gap recovery (`recoverCommentaryFrom`), `commentary_reset` handling, and independent `retryCommentary`.
- `apps/web/src/utils/deliveryFormat.ts` — `formatFactualCommentary` preserves `failed` fallback text without setting `isAiGenerated: true`, and `buildCompletedOverSummaryMap` enforces contiguous `seq` and preceding-boundary checks to prevent incomplete-window over summary errors.
- `apps/web/src/components/matches/CommentaryFeed.tsx` — Editorial `LIVE COMMENTARY` header, honest `Live`/`Reconnecting…`/`Offline` pill, derived `AI commentary` badge, `Key moments` filter + loaded counts, signature 4/6/Wicket treatments, inline expandable `Delivery Details`, `React in Fan Chat`, `↑ N new balls` scroll preservation, and reduced-motion support.
- `apps/web/src/pages/HomePage.tsx` & `apps/web/src/styles/globals.css` — Wires `subscribeCommentary`, `retryCommentary`, `handleReactInChat` (via `createDeliveryReference` + `chat.selectDeliveryReference`), and `.kb-commentary-ai-enter`.
- `apps/web/tests/commentary.test.ts` — Unit/regression tests covering WebSocket parsing, URL builder, reducer race protection, bounded memory, filters, and over summaries.

## 15. Interview Walkthrough Q&A (Session 5.1C)

1. **Why does the scoreboard update before AI commentary?**
   Balls commit and broadcast immediately over WebSocket with `commentaryStatus: 'pending'`, so the UI renders the score and deterministic factual description on the first frame without waiting 1–8 seconds for Gemini.
2. **How do you attach delayed commentary to the correct ball?**
   `APPLY_COMMENTARY_UPDATE` matches `(matchId, cycleNumber, ballSeq)` against `feedDeliveries` (never array index or `over.ball` label) and updates only that delivery's commentary fields immutably.
3. **What happens if the second ball's commentary completes first?**
   The feed stays ordered by delivery `seq` (newest first). Ball 102 updates to `ready` while Ball 101 stays `pending` until its own `commentary_updated` arrives; `commentarySeq` is only used for cursor tracking.
4. **Why do you need a separate commentary cursor?**
   A fan can receive Ball 100 while `pending`, disconnect, and reconnect after Ball 101 commits. Replaying balls `> 100` would miss the completed commentary for Ball 100 unless `commentarySince` is tracked independently.
5. **How do you recover commentary for a ball already received before disconnection?**
   `useLiveMatch` passes `commentarySince` on reconnect (and `recoverCommentaryFrom` paginates `GET /api/matches/:id/commentary` on sequence gaps), applying only contiguous publications to existing rows. During recovery, later frames raise the recovery target without advancing the cursor. A failed page can be retried from the last verified publication.
6. **How do you prevent old REST snapshots from overwriting new commentary?**
   `mergeDeliveriesOldestFirst` preserves any existing terminal (`ready` or `failed`) non-empty commentary when an incoming snapshot still has `pending` or empty text.
7. **Why does a commentary update not re-trigger wicket or six animations?**
   `APPLY_COMMENTARY_UPDATE` never modifies `lastAnimatedSeq`, which is only updated when a genuinely new live ball arrives via `APPLY_BALL`.
8. **How do you distinguish AI commentary from fallback?**
   Only `commentaryStatus === 'ready'` (paired with `source === 'ai'`) sets `isAiGenerated: true` and renders the `AI` badge; `failed` persisted fallback text renders cleanly without any AI badge.
9. **How do you prevent memory growth during a continuously running match?**
   `feedDeliveries` is capped at `MAX_FEED_DELIVERIES` (150), `pendingCommentaryUpdates` is capped at 64, and commentary updates for balls older than the 150-ball window advance `lastCommentarySeq` without reinserting old rows.
10. **How does React in Chat preserve the selected delivery?**
    Clicking `React in Fan Chat` captures an immutable `ChatDeliveryReference` snapshot (`createDeliveryReference`) at click time and stores it in `useFanChat`, so newer balls or AI updates never alter the attached context.
11. **Why can an over contain more than six visual delivery markers?**
    Wides and no-balls are illegal deliveries that add runs and markers to the over without incrementing the 6-legal-ball count.
12. **How do you prevent screen-reader announcement overload?**
    Only newly committed live balls trigger `announceDelivery` into the `aria-live="polite"` region; replay catch-up and delayed `commentary_updated` arrivals never re-announce.

---

# Day 5 — Ask the Match: Grounded AI Backend (Session 5.2A)

## 16. Ask the Match Architecture

Ask the Match (`POST /api/matches/:id/ask`) uses a **structured-data Q&A** pipeline where Gemini interprets natural language into a strictly validated `AskPlan`, while PostgreSQL and the deterministic cricket statistics engine compute and render every fact:

```mermaid
flowchart LR
  Q["Untrusted Question"] --> V["Zod Validation + Rate Limit"]
  V --> N["Normalizer + Trap Filter"]
  N --> D{"Deterministic Match?"}
  D -- Yes --> S["REPEATABLE READ Snapshot"]
  D -- No --> G["Gemini Structured Intent (No DB Conn)"]
  G --> S
  S --> E["Cricket Statistics Engine"]
  E --> R["Server-Controlled Answer + Evidence"]
```

### Module Structure (`apps/api/src/modules/ask/`)
- `ask.types.ts` & `ask.schemas.ts` — Allowlisted `ASK_INTENTS`, `ASK_SCOPES`, `AskMatchResponse`, `AskEvidenceCard`, and strict `zod` schemas (`askRequestSchema`, `geminiAskPlanSchema`).
- `ask.normalizer.ts` — Unicode NFKC normalization, team/innings/over hints, and prompt-injection/external-cricket/future-prediction filtering.
- `ask.intents.ts` — Deterministic fast-path for common English, Hinglish (`"Current score kya hai?"`, `"Sabse zyada runs kisne banaye?"`, `"Kitne runs chahiye?"`), abbreviations (`CRR`, `RRR`, `SR`), and contextual pronoun follow-ups.
- `ask.gemini.ts` — Constrained Gemini intent interpreter (`temperature: 0`, `maxOutputTokens: 768`, bounded concurrency, rejects URLs/SQL/invalid schemas).
- `ask.repository.ts` — `readAskMatchSnapshot` using `REPEATABLE READ READ ONLY` MVCC isolation, scoped strictly to the active `cycle_id`.
- `ask.statistics.ts` — Pure cricket calculations (CRR, RRR, SR, economy using `legalBalls`, boundary vs wide/bye separation, tied leaders, partnerships, powerplay, tracking).
- `ask.rate-limit.ts` — Per-instance `express-rate-limit` (`ASK_RATE_LIMIT_GUEST=10/min` per IP, `ASK_RATE_LIMIT_USER=20/min` per user).
- `ask.service.ts` & `ask.routes.ts` — Orchestration, 60s bounded plan cache, safe structured logging, and `POST /api/matches/:id/ask`.

## 17. Session 5.2B Frontend Contract

- **Endpoint**: `POST /api/matches/:id/ask` (public with `optionalAuthenticate`; HTTP 401 on invalid Bearer token, HTTP 429 with `Retry-After` when rate-limited).
- **Request**: `{ "question": string (1..300), "context"?: { cycleNumber?, playerId?, teamId?, innings? } }`
- **Response** (`200 OK`):
  ```json
  {
    "answer": "Rohan Deshmukh leads the scoring with 9 runs from 9 balls, including 1 four and 0 sixes.",
    "status": "answered",
    "intent": "TOP_SCORER",
    "matchId": "demo",
    "cycleNumber": 1,
    "innings": 1,
    "asOfSeq": 18,
    "source": "match_data",
    "interpretation": "gemini",
    "evidence": [{ "type": "player", "label": "Rohan Deshmukh", "stats": [...] }],
    "suggestions": ["What is his strike rate?", "Who has hit the most sixes?"],
    "context": { "cycleNumber": 1, "playerId": "IND-02", "innings": 1 }
  }
  ```
- **Statuses**: `answered` | `unsupported` | `unavailable` | `clarification_required`.

## 18. Interview Walkthrough Q&A (Session 5.2A)

1. **How do you stop the LLM from inventing statistics?**
   Gemini never generates the final answer or numbers; it only returns a JSON `AskPlan` (`intent`, `scope`, `team`, `player`, `innings`, `over`, `window`). Every number and name is computed by `ask.statistics.ts` from PostgreSQL and rendered by server-side templates.
2. **Why don't you send the complete match history to Gemini?**
   Sending 240+ balls wastes tokens/latency and invites arithmetic hallucinations. Gemini receives the question, team and roster hints, and optional follow-up context. The server rejects extra fields, including free-text refusal explanations. A valid intent can still misinterpret a question.
3. **What happens when Gemini takes five seconds while two more balls are delivered?**
   No DB connection is held during Gemini interpretation. After Gemini returns, `readAskMatchSnapshot` opens a short `REPEATABLE READ READ ONLY` transaction and computes the answer from the latest consistent `asOfSeq`.
4. **How do you prevent previous simulated matches from contaminating current statistics?**
   `readAskMatchSnapshot` resolves the active `cycle_id` from `match_runtime_state` and filters `balls` by `WHERE match_id = $1 AND cycle_id = $2 AND seq <= $3`. Stale `context.cycleNumber` values are rejected.
5. **How do you handle prompt injection?**
   `ask.normalizer.ts` flags common injection/secret/off-topic patterns as `UNSUPPORTED`, Gemini's system instruction treats the question as untrusted data, and `ask.statistics.ts` has no SQL execution, filesystem, or user-table access.
6. **What happens when Gemini is unavailable?**
   Unambiguous questions still succeed via `tryDeterministicInterpret`. Non-deterministic questions return HTTP 200 with `status: 'unavailable'`, `source: 'unavailable'`, and `interpretation: 'fallback'` without guessing stats.
7. **How do you control AI API costs?**
   Deterministic fast-path handles common queries with 0 API calls, a bounded 60s plan cache (`MAX 200` entries) avoids repeat Gemini calls, and `ASK_AI_MAX_CONCURRENCY` + per-user/IP rate limits bound traffic.
8. **How do you guarantee that asking a question never blocks the scoreboard?**
   Ask runs on its own HTTP route with read-only MVCC snapshots (`REPEATABLE READ READ ONLY`), never acquires simulator locks, and shares no transaction with `advanceMatch` or `WsHub`.
9. **What would break first at 100,000 concurrent fans?**
   Provider quota, database pool contention and WebSocket bandwidth are candidates. The 50-client run does not establish capacity at 100,000 fans.
10. **How would you scale this architecture further?**
    Add a shared Redis rate limiter + shared plan cache across API replicas, route read-only snapshots to PostgreSQL read replicas, and expand deterministic/lightweight local intent coverage.

## 19. Session 5.2A verification

Use a disposable local PostgreSQL database ending in `_test` and set
`TEST_DATABASE_URL` in the shell. These checks reset that database. Run
one at a time from the repository root. Only the opt-in live check uses
Gemini credentials and provider quota.

```sh
npm test -w @krikbuzz/api -- tests/ask
node --env-file=.env --import tsx apps/api/tests/ask/verify-ask.ts --live
node --import tsx apps/api/tests/ws/run-session-52a-load.ts
node --import tsx apps/api/tests/ws/run-session-52a-load.ts --slow
```

The live check uses seed 20261221 and 18 deliveries. Four Gemini classifications
passed the HTTP answer checks for batting leader, bowling leader, player comparison
and boundary runs. Two separate local cases checked partnership and forecast refusal.
Observed Gemini-assisted request times ranged from 901 to 7,738 ms. The default
Ask timeout is 10 seconds. Provider failures return an unavailable response.
Send the returned cycle number with a player ID for pronoun follow-ups.

Local mixed-load results used 25 ball-only and 25 subscribed sockets, six
uncached controlled AI calls per run, 30 Ask requests, two chat messages,
a commentary worker and one first-over prediction. The test raises the guest
limit to 100 requests per minute. Separate HTTP tests enforce the limiter.

| Controlled delay | Ask successes | Ask p95 | Ball frames | Ball p95 | Ball max |
| --- | --- | --- | --- | --- | --- |
| 200 ms | 30/30 | 224.30 ms | 300/300 | 20.20 ms | 21.58 ms |
| 3,500 ms | 30/30 | 3,528.80 ms | 350/350 | 16.33 ms | 17.07 ms |

Both runs received 50 chat frames and 150 commentary frames and settled the
prediction for 10 points. No missing or duplicate balls. The longest observed
commit interval was 2.565 seconds rounded up. Timings use loopback and a
shared host clock from post-commit to socket receipt. Deployment latency,
provider availability under load and independent fan networks remain untested.

## 20. Session 5.2B — Ask the Match Frontend Architecture

Session 5.2B integrates the conversational Ask the Match experience into the existing match centre without adding dependencies or duplicating live WebSocket connections.

### Key Modules

- `apps/web/src/types/ask.ts`: Frontend contracts for `AskMatchResponse`, `AskEvidenceCard` (7 types: `player`, `team`, `comparison`, `delivery`, `over`, `partnership`, `stat`), `AskContextHint`, `AskTurnError`, and `ConversationTurn`.
- `apps/web/src/services/ask.ts`: Validates API payloads (`validateAskMatchResponse`), enforces `ASK_MAX_QUESTION_LENGTH = 300`, and executes `POST /api/matches/:id/ask` with `AbortSignal` and `ASK_REQUEST_TIMEOUT_MS = 15_000`.
- `apps/web/src/utils/askConversationReducer.ts`: Pure reducer (`MAX_ASK_TURNS = 30`) managing turn lifecycle (`pending`, `complete`, `error`, `cancelled`), cycle-aware context reset (`SYNC_CYCLE`), and cooldown timestamps.
- `apps/web/src/utils/askFreshness.ts`: Compares `response.cycleNumber` and `response.asOfSeq` against `activeCycleNumber`, `visibleSeq`, `connectionStatus`, and `matchStatus` (`current`, `newer_deliveries`, `catching_up`, `previous_cycle`, `offline`, `completed`, `unknown`).
- `apps/web/src/utils/askSuggestions.ts`: Derives phase-aware starter questions (`pre_match`, `powerplay`, `middle`, `death`, `chase`, `completed`) and deduplicates follow-up chips.
- `apps/web/src/hooks/useAskMatch.ts`: Mounted in `HomePage.tsx` so conversation history, draft input, active follow-up context, and rate-limit cooldown survive tab switches between `Live`, `Scorecard`, `Predictions`, `Leaderboard`, `Fan Chat`, `Ask the Match`, and `Match Info`.
- `apps/web/src/components/ask/`:
  - `MatchIntelligenceMark.tsx`: Original cricket-ball + seam + orbit + sparkle SVG mark.
  - `AskMatchPanel.tsx`: Lazy-loaded `/?tab=ask` workspace with `role="log"` conversation stream, cycle-change separator, `Jump to latest`, sticky composer, and desktop `AskMatchPulse` sidebar.
  - `AskEvidenceRenderer.tsx`: Distinct visual cards for all 7 backend evidence types with tabular numerals and responsive wrapping down to 320px.
  - `AskMessage.tsx`, `AskComposer.tsx`, `AskWelcome.tsx`, `AskMatchPulse.tsx`, `AskPreview.tsx`.

## 21. Session 5.2B Data Flow

```text
User (Live Preview / Starter / Composer / Follow-up)
  │
  ▼
useAskMatch (mounted in HomePage.tsx)
  ├─ AbortController (cancelPending / unmount / superseded request)
  ├─ askConversationReducer (bounded 30 turns, activeContext, cooldownUntilMs)
  └─ askMatchQuestion() ──► POST /api/matches/:id/ask
                                 │
                                 ▼
                    validateAskMatchResponse()
                                 │
        ┌────────────────────────┴────────────────────────┐
        ▼                                                 ▼
  AskMessage + AskEvidenceRenderer                 computeAskFreshness()
  (7 evidence cards + source/AI badges +           (compares response.asOfSeq
   deduplicated follow-up chips)                    vs live visibleSeq & cycle)
```

## 22. Session 5.2B Interview Walkthrough Q&As

1. **Why mount `useAskMatch` in `HomePage.tsx` instead of `AskMatchPanel.tsx`?**
   `AskMatchPanel` is lazy-loaded and conditionally mounted when `activeTab === 'ask'`. Lifting `useAskMatch` into `HomePage.tsx` keeps conversation history, draft text, follow-up context, and rate-limit cooldown intact when users switch to `Live` or `Scorecard` and return.
2. **How do you prevent stale responses or race conditions if a user cancels or switches matches?**
   Each request gets an `AbortController` and a unique `turnId`. Cancelling aborts the in-flight `fetch`, `validateAskMatchResponse` checks `matchId`, and the reducer only settles a turn if its `turnId` is still `pending`.
3. **How does live freshness work without polling the Ask endpoint?**
   The match centre already maintains `visibleSeq`, `activeCycleNumber`, and `connectionStatus` from the single shared WebSocket feed. `computeAskFreshness` derives freshness purely in memory by comparing each answer's `cycleNumber` and `asOfSeq` against live state, and offers a one-click `Refresh` only when new deliveries have arrived in the active cycle.
4. **How are follow-up questions grounded across turns without sending full chat transcripts?**
   The backend returns a compact `context` hint (`cycleNumber`, `playerId`, `teamId`, `innings`). `useAskMatch` stores it in `activeContext`, displays a removable `"Following up on <Player>"` chip in the composer, sends it on the next request, and automatically clears stale player context on `SYNC_CYCLE`.
5. **How do you handle `429 Too Many Requests` without drifting timers?**
   `useAskMatch` converts `retryAfterSeconds` into an absolute `cooldownUntilMs` timestamp and ticks a 1-second interval only while `cooldownUntilMs > Date.now()`, disabling send actions and showing a live countdown banner.
6. **How do you keep evidence cards trustworthy and prevent fabricated UI stats?**
   `AskEvidenceRenderer` renders only stats returned by the backend in `response.evidence`, validates response shapes in `validateAskMatchResponse`, and distinguishes `Match data` from `AI interpreted` metadata on every settled card.
7. **How is mobile usability (down to 320px) ensured?**
   `AskMatchPanel` uses `min-w-0` on grid tracks, the conversation section, and `role="log"` so long answers, evidence grids, and follow-up chips wrap within the viewport (`0px` horizontal overflow at `320×568`), with a `16px` mobile textarea font size to prevent iOS zoom.
8. **How is accessibility handled for screen readers and keyboards?**
   `MatchNavigation` supports arrow/Home/End keys; `AskMatchPanel` uses `role="log"`, a polite `aria-live` announcement region on answer arrival/error/cancel, `Enter` to send / `Shift+Enter` for newline / `Escape` to cancel or clear context, and `aria-expanded` on the About disclosure.
9. **How is bundle size kept small on initial page load?**
   `AskMatchPanel` is code-split via `React.lazy` and `Suspense`, so only the lightweight `AskPreview` card is loaded on the `Live` tab until the user opens `Ask the Match`.
10. **What happens when the simulated match rolls over to a new cycle?**
    `SYNC_CYCLE` updates `activeCycleNumber` and clears cycle-specific player context while keeping earlier turns visible below a `"New simulated match"` separator and marking prior-cycle answers as `Previous match (#N)` with refresh disabled.

## 23. Session 5.2B Verification

- Unit & reducer tests (`apps/web/tests/ask.test.ts`): `validateAskMatchResponse`, `askMatchQuestion`, `askConversationReducer`, `computeAskFreshness`, and `askSuggestions` — 8 test cases passing inside the 103-test `@krikbuzz/web` suite.
- Browser QA against built `apps/web/dist` + isolated local PostgreSQL harness (`http://127.0.0.1:4156`): verified Live sidebar `AskPreview` navigation, welcome starters, grounded stats & evidence cards, out-of-scope refusal, in-flight cancellation, live freshness + `Refresh`, Light/Dark themes, and `1440×900`, `390×844`, and `320×568` (`0px` horizontal overflow) viewports.

## 24. Session 5.3 — AI Innings Summary, Three Highlights & Recap UI

Session 5.3 implements requirement **G2**: every normally completed innings (overs completed, all out, or target reached) automatically produces a persistent innings recap with a headline and concise narrative selected by Gemini or the deterministic fallback, exactly three verified highlights, an interactive runs-per-over momentum chart, and phase breakdowns.

### Architecture & Innings Completion Flow

1. **Atomic job creation**: Inside `simulator.service.ts` (`advanceMatch`), when `result.inningsCompleted` is emitted, `registerInningsSummaryJobInTx` inserts a `pending` row into `innings_summaries` (`ON CONFLICT (match_id, cycle_number, innings) DO NOTHING`) using immutable boundaries `(matchId, cycleNumber, innings, startSeq, endSeq)`.
2. **Non-blocking delivery**: The transaction commits immediately without contacting Gemini. Live ball WebSocket fan-out, predictions settlement, and the next innings/cycle proceed with zero AI latency.
3. **Aborted cycles**: If `abort_and_restart` recovers an invalid runtime snapshot, unfinished innings do not emit `innings_completed` and receive no recap; previously completed `innings_summaries` rows remain intact.
4. **Bounded startup recovery**: `recoverRecentCompletedInningsJobs` inspects only the latest 2 non-aborted cycles for completed innings lacking an `innings_summaries` row.

### Database Schema (`006_innings_summaries.sql`)

- Table `innings_summaries` with `UNIQUE (match_id, cycle_number, innings)`, `innings IN (1, 2)`, `end_seq >= start_seq`, `status IN ('pending', 'processing', 'ready', 'fallback')`, `source IN ('gemini', 'deterministic')`, `schema_version`, `revision`, lease fields (`attempt_count`, `next_attempt_at`, `lease_expires_at`, `lease_token`, `last_error_code`), and `CHECK` constraints requiring exactly 3 highlights (`jsonb_array_length(highlights_json) = 3`) for `ready`/`fallback` rows.

### Asynchronous Worker & Resource Sharing

- `claimDueInningsSummaryJob` uses `FOR UPDATE SKIP LOCKED` and PostgreSQL `clock_timestamp()` to claim one job, commits the claim, and releases the DB connection before reading deliveries or calling Gemini.
- `completeInningsSummaryWithLease` uses a compare-and-set `WHERE id = $1 AND lease_token = $2 AND status = 'processing'` guard so a slow/stale worker cannot overwrite a newer completed summary.
- Failed retryable provider calls reschedule with bounded exponential backoff (`INNINGS_SUMMARY_RETRY_BASE_MS`, `INNINGS_SUMMARY_RETRY_MAX_MS`, `INNINGS_SUMMARY_MAX_ATTEMPTS`), then fall back to a persisted `deterministic` recap.

### Highlight Selection & Factual Guardrails

- `computeInningsSummaryFacts` (`innings-summary.statistics.ts`) derives batting, bowling, extras, partnerships, Powerplay/Middle/Death phases, and over-by-over momentum strictly from `[startSeq, endSeq]` in `(matchId, cycleNumber, innings)`.
- `selectInningsHighlights` (`innings-summary.highlights.ts`) deterministically scores candidates across `result`, `batting`, `bowling`, `momentum`, `partnership`, and `observation`, enforces category & player diversity, handles ties cleanly, and always produces **3** highlights.
- Gemini chooses a headline style, three distinct available clauses in reading order and a title style for each of three server-selected highlights. Strict validation rejects extra fields, repeated or unavailable clauses and arbitrary prose. The server renders whole verified statements, keeping each player with their own figures. This limits stylistic variation.
- Accuracy depends on the statistics code. Bowling figures charge bat runs, wides and no-ball penalties to the bowler and exclude byes and leg-byes. Older persisted recaps have not been regenerated.
- If a worker crashes during the last allowed attempt, the next worker can reclaim the expired lease and persist the data recap without another Gemini call.

### REST, WebSocket & Frontend State

- **REST**: `GET /api/matches/:id/innings-summaries?cycleNumber=<n>` (public guest access, `Cache-Control: no-store`, returns `cycleNumber`, `latestCompletedCycleNumber`, `asOfSeq`, `summaries` without exposing private worker/lease fields).
- **WebSocket**: Opt-in `updates=summaries` delivers `innings_summary_updated` (`matchId`, `cycleNumber`, `innings`, `endSeq`, `status`, `source`, `revision`) only after `conn.cursor >= frame.endSeq`. Ball-only `/ws?matchId=demo&since=<n>` clients receive zero summary frames.
- **Frontend**: `useInningsSummaries` caches up to 4 cycles in memory, reconciles on WebSocket notification / reconnect / visibility restoration, preserves `"Previous match"` across cycle rollover, and powers the lazy-loaded `Recap` tab (`InningsRecapPanel`, `InningsRecapHero`, `InningsHighlightCard`, `InningsMomentumChart`, `InningsPhaseBreakdown`), `InningsRecapPreview` on `Live`, and `"View innings recap"` on `Scorecard`.

### Environment Variables

- `INNINGS_SUMMARY_ENABLED` (default `true`), `INNINGS_SUMMARY_MODEL` (default `gemini-3.5-flash-lite`), `INNINGS_SUMMARY_TIMEOUT_MS` (default `10000`), `INNINGS_SUMMARY_MAX_ATTEMPTS` (default `2`), `INNINGS_SUMMARY_LEASE_MS` (default `30000`), `INNINGS_SUMMARY_POLL_MS` (default `3000`), `INNINGS_SUMMARY_RETRY_BASE_MS` (default `2000`), `INNINGS_SUMMARY_RETRY_MAX_MS` (default `20000`).

### Verification & Measured Results

Local review with seed `20261221` and real `gemini-3.5-flash-lite` requests on the corrected path

- India finished on 173/4 after 20 overs. Two HTTP 503 responses triggered the persisted Match data recap with three highlights.
- Australia reached 174/2 in 19.4 overs. Gemini returned a valid plan in 3,951 ms. The saved AI summary had three highlights and reported an eight-wicket win, McAllister's 83 from 51 balls and Menon's 1/35.
- At 2.5 seconds per delivery the 242-delivery fixture projects to about 286 innings per day before retries. At an estimated 20.5 KB per recap that is roughly 5.9 MB daily, excluding indexes, WAL and backups. Shorter matches increase demand.

Run `node --import tsx apps/api/tests/ws/run-session-53-load.ts` from the workspace root with `TEST_DATABASE_URL` pointing to a disposable local PostgreSQL database ending in `_test`. The runner resets that database. Run it separately from other tests.

- The accelerated loopback run used 25 ball-only and 25 mixed subscribers with a 3.5-second mock provider delay. All 550 live frames arrived in order exactly once. Median latency was 9.84 ms, p95 was 24.21 ms and maximum was 26.07 ms. Each mixed subscriber received one notice and ball-only clients received none. A fresh socket recovered six of six missed deliveries. One generation call served all clients. Reading the saved recap took 55.11 ms. These measurements exclude public network latency.

## 25. Session 5.3 Interview Walkthrough Q&As

1. **How do you generate an AI summary without delaying live cricket updates?**
   The simulator inserts a `pending` row in `innings_summaries` inside the final-ball transaction and commits immediately. A separate background worker claims the job, releases the DB connection, calls Gemini asynchronously, and broadcasts a lightweight `innings_summary_updated` invalidation.
2. **How do you guarantee exactly three meaningful highlights?**
   `selectInningsHighlights` deterministically scores candidates across batting, bowling, momentum, partnership, and result categories, applies category and player diversity passes, and falls back to verified innings observations so every completed innings has exactly 3 highlights (enforced by DB `CHECK (jsonb_array_length(highlights_json) = 3)`).
3. **How do you prevent Gemini from inventing player statistics?**
   The model can only select predefined choices. The server renders complete clauses from the stored innings, including the player, statistic and result. A model response cannot supply replacement text or numbers.

4. **Why does the backend choose the highlights instead of asking Gemini to choose them?**
   Selecting highlights deterministically on the server guarantees numerical accuracy, tie-breaking consistency, category diversity, and immutable `startSeq`/`endSeq`/`playerIds` evidence references. Gemini controls the editorial choices within that evidence.
5. **What happens if Gemini is unavailable for several minutes?**
   Retryable failures (`timeout`, `network_error`, `rate_limited`, `provider_error`) use bounded exponential backoff; once `attempt_count >= maxAttempts`, the worker persists a verified `deterministic` fallback (`Match data recap`) so viewers never see an infinite spinner.
6. **What happens if the backend crashes after the final ball commits but before the summary is generated?**
   The `pending` (or expired `processing`) row remains in PostgreSQL. On restart, `recoverRecentCompletedInningsJobs` and lease-expiration reclamation (`lease_expires_at <= clock_timestamp()`) pick up the job automatically.
7. **How do you stop multiple workers from generating the same summary?**
   `claimDueInningsSummaryJob` uses `FOR UPDATE SKIP LOCKED` to grant an exclusive `lease_token` UUID, and `completeInningsSummaryWithLease` enforces `WHERE id = $1 AND lease_token = $2 AND status = 'processing'`.
8. **How does a disconnected fan receive the summary after reconnecting?**
   On WebSocket reconnect synchronization (`onSynchronized`) and visibility restoration, `useInningsSummaries` reconciles via `GET /api/matches/:id/innings-summaries`, fetching persisted recaps without re-triggering Gemini.
9. **What happens when a new match starts before the previous summary is ready?**
   Each job is bound to immutable `(matchId, cycleNumber, innings, startSeq, endSeq)`. The previous cycle's summary finishes into its own row, and `latestCompletedCycleNumber` keeps `"Previous match"` accessible alongside `"Current match"`.
10. **What changes if 100,000 fans request the same innings recap?**
    Currently, one Gemini call generates the persisted row in PostgreSQL and all viewers share it via REST (`readInningsSummariesForMatch`). At 100k scale, we would add immutable `Cache-Control` / CDN caching for completed historical summaries (`ready`/`fallback` rows), request coalescing, PostgreSQL read replicas, and Redis-backed WebSocket fan-out across API replicas.

## 26. Session 5.4 — Shared AI Admission, Circuit Breaker & Combined Hardening

### Shared AI Coordinator (`apps/api/src/modules/ai/ai.coordinator.ts`)

All four Gemini workloads (`moderation`, `ask`, `commentary`, `innings_summary`) share one process-local `createAiCoordinator` instance created in `server.ts` and `app.ts`:

- **Global & Reserved Concurrency**: `maxTotalConcurrent = 6`, `maxBackgroundConcurrent = 3`. At least 3 slots remain reserved for interactive `moderation` and `ask` so commentary or innings-summary backlogs cannot starve interactive users.
- **Bounded Queue & Deadline Accounting**: Interactive callers wait at most `min(2000 ms, timeoutMs - 200 ms)` in a bounded queue (`maxInteractiveQueue = 12`), subtracting queue wait from `request.timeoutMs`. Background workers fail fast with `rate_limited` when background slots are full and reschedule via PostgreSQL backoff.
- **Cooldown and recovery** — Workloads using the same model share a circuit. A 429 respects Retry-After up to 60 seconds (default 15 seconds). Authentication errors cool down for 60 seconds. Three consecutive provider, network or timeout failures start exponential backoff. A queued request checks again before calling Gemini. A late success cannot end the cooldown. One recovery request tests the model when the timer expires. Other configured models remain independent.
- **Measurement** — Provider request counters count calls that reached the adapter. They exclude local queue refusals and cooldown skips. The limits apply to one API process. They do not enforce the account's token, minute or daily quotas.

### Workload Failure Behavior

| Workload | Failure behavior |
| --- | --- |
| Chat moderation | Fail closed with HTTP `503` (never approves unmoderated chat) |
| Abusive chat | HTTP `422` (`CHAT_MESSAGE_BLOCKED`) |
| Fan chat rate limit | HTTP `429` (rolling 5-per-10s PostgreSQL window) |
| Ball commentary | Bounded retries. While the worker is cooling down, due jobs publish grounded fallback text without another provider call. |
| Ask the Match | Deterministic fast-path answers when matched; honest unavailable/unsupported refusal when AI is needed and down |
| Innings summary | Bounded retry, then persisted 3-highlight `deterministic` (`Match data recap`) |
| Simulator / Scoreboard / Predictions / WS balls | No dependency on provider completion. Verify latency under load. |

### Projected Gemini Usage & Quota Considerations

At the 2,500 ms delivery cadence (`24` balls/min, `1,440` balls/hr, `34,560` balls/day):
- **Commentary** (batch size `2`): ~`12` req/min (`~720`/hr, `~17,280`/day) ideal; partial batches/retries can increase this in active matches.
- **Innings summaries**: ~`1` request per completed innings (`~180–297` innings/day depending on average innings length).
- **Moderation & Ask**: scale with user traffic; deterministic Ask fast-paths avoid Gemini for common score/leader/refusal queries.
- **Release risk**: Continuous `24/7` commentary at `~17k+` req/day can exceed free-tier Gemini RPD limits (`quota headroom unverified` without billing/console inspection). Production deployment should verify quota headroom or tune `AI_COMMENTARY_BATCH_SIZE` / `AI_COMMENTARY_ENABLED`.
