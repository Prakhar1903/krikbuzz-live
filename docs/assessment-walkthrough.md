# Krikbuzz Live — 20-Minute Technical Walkthrough Guide

> Krikbuzz Live is a mobile-first T20 match centre with ball-by-ball scores, ordered reconnect replay, over predictions, a leaderboard, fan chat, and questions grounded in match data. React and Express use PostgreSQL for match state and WebSockets for delivery. The simulator drives an always-live demo, with analytics and an offline scorecard.

## Release evidence and submission checklist

**Baseline checked 25 December 2026.** The public link is [Krikbuzz Live](https://krikbuzz-api-production.up.railway.app). GitHub subsequently reported success for `1dade53`. See the [26 December audit](final-submission-audit.md) for the latest measurements and remaining checks.

| Scope | Evidence |
| --- | --- |
| Local regression | 382 API and 213 web tests passed. Typecheck, lint, and production builds passed. |
| Local simulation | 100 matches and 23,264 deliveries completed with zero failed invariants. |
| Local 50-client contract test | 1,000/1,000 frames, zero missing, duplicate, or out-of-order, and zero unexpected frame types. Post-commit delivery was 18.01 ms p95 and 19.44 ms max. Ordered reconnect took 14.27 ms, measured separately. Longest gap between scheduled deliveries was 2.57 s. |
| Local browser | Chromium at 320 px and 1440 px. Checked keyboard tab navigation and accessible names, loading and online error/retry, empty leaderboard, saved scorecard, and reconnect with two recovered deliveries. |
| Local database restore | The 100k fixture restored in sequence, and the first new ball was 100001. See the [cutover checklist](railway-render-cutover.md) for disk and timing measurements. |
| Public read-only smoke | Health, readiness, match listing, predictions, leaderboard, chat history, manifest, and service worker returned HTTP 200. REST recovered 105261–105262. A single public WebSocket delivered those two balls followed by live balls 105263–105264 in order. |
| Public limits | The wicket push endpoint reported that push was disabled. Installation and notification delivery on a real device are unverified. This public smoke sent no messages, predictions, credentials or AI requests and did not run a 50-client test. |

- [ ] Run the approved Railway-to-Render preflight. Verify TLS, transfer/restore time, target storage headroom, and database expiry after 31 January.
- [ ] Move PostgreSQL using the runbook, release the approved local changes, and verify the same Railway URL and sequence continuity. Switch Railway to Free separately and observe simulator cadence without viewers.
- [ ] Verify auth/roles, prediction settlement, chat moderation and rate limits, mobile browser behavior, and the 50-client delivery and reconnect check on the final public build. Record the exact revision, date and results here.
- [ ] Record live limitations accurately. Gemini was verified previously in a capped smoke test. The local suite uses mocked providers, and continuous real LLM commentary for every ball remains unverified on the free budget. Redis scaling is optional and remains unimplemented.

---

## 1. 20-Minute Walkthrough Structure

1. **Minutes 0–3 — Architecture & Data Model (`ARCHITECTURE.md`, `database/migrations/001..010`)**
   - Monorepo (`packages/shared`, `apps/api`, `apps/web`) with strict TypeScript and raw parameterized SQL (`pg`).
   - Single PostgreSQL transaction commits each delivery (`balls`), updates `matches.last_seq`, settles eligible predictions, and enqueues `commentary_jobs` / `innings_summaries` work.
2. **Minutes 3–7 — Realtime & Ordered Reconnect (`apps/api/src/modules/ws/`, `apps/web/src/hooks/useLiveMatch.ts`)**
   - `/ws?matchId=demo&since=<seq>` uses a per-socket cursor and `replaying` vs `live` state machine.
   - Replay drains committed rows up to a fixed high-water mark (`last_seq`), rechecks for concurrent commits, then receives contiguous committed rows directly. The shared dispatcher repairs gaps from PostgreSQL.
   - Frontend `liveMatchReducer` tracks `visibleSeq` separately from `contiguousSeq` so an HTTP `/scorecard` snapshot never skips missed deliveries during WebSocket catch-up.
3. **Minutes 7–11 — Predictions, Concurrency & Leaderboard (`apps/api/src/modules/predictions/`)**
   - `UNIQUE (match_id, cycle_number, innings, over_number, user_id)` enforces one prediction per fan per over at the database level.
   - Over-start locking checks both current match state and `SELECT ... FOR UPDATE` / transactional boundaries so predictions cannot slip in after an over begins.
   - Settlement runs atomically inside the over-completing ball transaction (`10` pts exact bucket, `3` pts adjacent, `0` pts otherwise).
4. **Minutes 11–16 — Grounded AI, Moderation & Shared Quota (`apps/api/src/modules/ai/`, `commentary/`, `ask/`, `innings-summary/`)**
   - **Shared `AiCoordinator`:** Enforces `maxTotalConcurrent = 6`, `maxBackgroundConcurrent = 3`, bounded interactive queue, deadline subtraction, and a shared 429/5xx cooldown with half-open single-probe recovery.
   - **Chat Moderation:** Fail-closed (`422` on abuse, `503` if moderation unavailable) + PostgreSQL rolling 5-per-10s rate limit (`429`).
   - **Commentary:** Asynchronous batched worker (`batchSize=2`, `maxBatchWaitMs=2800`), Granite selects compatible phrase IDs under an 8,000-neuron daily budget, and deterministic fallback so the 2.5s simulator is never blocked.
   - **Ask the Match:** Gemini classifies into a strict `intent` + `scope` JSON plan; PostgreSQL + server cricket stats compute every number; unsupported/future questions are explicitly refused.
   - **Innings Summary (G2):** Triggered once per `(match_id, cycle_number, innings)` on innings completion; server selects 3 verified highlights and Gemini picks from constrained editorial plan enums.
5. **Minutes 16–20 — Frontend Polish, Testing & Scaling Trade-offs**
   - Mobile-first (`320px`–`1440px`), Dark/Light themes, accessible tabs/live regions, suppressed replay animations.
   - Demonstrate the saved scorecard and ordered reconnect. Use the local 50-client results above and distinguish them from the public single-client smoke.

---

## 2. 25+ Anticipated Interview Questions & Concise Answers

1. **Why raw `pg` SQL instead of Prisma or TypeORM?**
   Full control over transactional boundaries, keyset pagination (`seq > $1`), `FOR UPDATE` locking, partial/composite indexes, and zero ORM query-generation overhead.
2. **How do you guarantee no ball is lost or duplicated on reconnect?**
   `seq` is allocated atomically in PostgreSQL; the WS hub drains `seq > cursor` up to `highWaterSeq`, rechecks for arrivals before switching to live, and the frontend deduplicates by `seq` while keeping `contiguousSeq` separate from `visibleSeq`.
3. **Why did you separate `visibleSeq` and `contiguousSeq` in `liveMatchReducer`?**
   If `/scorecard` returns `seq=65` (with recent balls `54..65`) while the client's contiguous history was at `42`, advancing the WS cursor to `65` would permanently skip `43..53`. Keeping `contiguousSeq=42` lets WS replay `43..65` cleanly.
4. **What happens if a client is too slow to read WebSocket frames?**
   The WS hub bounds per-socket `bufferedAmount` and closes slow consumers with code `4008` so one slow client never stalls the shared dispatcher or causes unbounded memory growth.
5. **What if a client sends a future `since` cursor (e.g., after a DB reset)?**
   The hub rejects with close code `4009` (`CURSOR_AHEAD_OF_MATCH`), signaling the client to refetch `/scorecard` and reset its cursor.
6. **How do you prevent race conditions when a fan submits a prediction right as an over starts?**
   Prediction eligibility is checked inside a transaction against the authoritative match state, and `balls` / `predictions` share the PostgreSQL consistency boundary.
7. **How is duplicate prediction prevention enforced?**
   Both application validation and a PostgreSQL `UNIQUE` constraint on `(match_id, cycle_number, innings, over_number, user_id)`.
8. **Why does the simulator run every 2.5 seconds and how does it recover on restart?**
   `createSimulatorScheduler` ticks every `2500ms`; `matches.last_seq` preserves ordering. The runtime row stores the cycle ID, snapshot, RNG state and next delivery time.
9. **How do you prevent AI commentary from slowing down the 2.5s simulator?**
   The ball transaction only inserts a lightweight `commentary_jobs` row. A separate background worker claims batches with leases, releases the DB connection before calling Granite, and uses deterministic fallback if Granite fails or times out.
10. **How do you stop Gemini from hallucinating cricket stats in Ask the Match?**
    Gemini never writes raw statistics; it only outputs a structured `{ intent, scope, team, player, ... }` plan validated by Zod. All runs, strike rates, and leaderboards are computed deterministically on the server from PostgreSQL.
11. **What happens if Gemini returns a 429 or 503 during a live match?**
    A 429 or three consecutive transient failures trigger a shared per-model cooldown, failing fast for background work (which falls back deterministically) and allowing a single half-open probe after cooldown expiry.
12. **Why fail-closed (503) on chat moderation instead of fail-open?**
    The assessment requires blocking abusive chat (`422`). Failing open during an outage would allow unmoderated abuse; failing closed with `503` and preserving the user's draft in the UI protects chat safety.
13. **How is chat rate limiting implemented?**
    PostgreSQL-backed rolling window (`5` attempts per `10` seconds per user across matches), returning HTTP `429` with retry guidance.
14. **Why batch commentary (`batchSize=2`, `maxBatchWaitMs=2800`)?**
    At 1 ball / 2.5s (`34,560` balls/day), batching 2 deliveries cuts Granite requests per minute in half (~12 RPM) when batches fill. Provider latency and retries add to the wait.
15. **How do you ensure innings summaries (G2) aren't regenerated per viewer?**
    `innings_summaries` has a unique key on `(match_id, cycle_number, innings)` and a lease-based job state (`pending` -> `ready` / `fallback`), generated once per completed innings.
16. **Why separate WS `updates` subscriptions (`ball` vs `chat,commentary,predictions,summaries`)?**
    Contract-only assessment clients connect to `/ws?matchId=demo&since=<seq>` and expect only `type: "ball"` frames. Opt-in `&updates=...` keeps the strict contract clean while powering the full UI over one socket.
17. **How does authentication work for REST and WebSockets?**
    Argon2id password hashing, signed Bearer JWTs, and server-side `fan`/`admin` role middleware (`401` unauthenticated, `403` forbidden on `/api/matches/:id/simulate`).
18. **What happens to `since=0` full replay at 100,000+ balls?**
    The REST replayer snapshots `last_seq` and streams bounded batches, releasing the DB connection between batches. Normal UI startup uses `/scorecard` + recent balls to avoid downloading full history.
19. **How would you scale WebSockets horizontally (G1)?**
    Add Redis pub/sub for post-commit wake-up notifications across API replicas while keeping PostgreSQL as the single source of truth for `seq` and replay, plus leader/advisory locking for the simulator.
20. **What breaks first at 100,000 concurrent fans?**
    Expect socket memory, outbound bandwidth, and simultaneous replays to dominate on one instance. The live dispatcher already serializes each frame once for the match and bounds slow-client buffers. Full-history replay still consumes per-request CPU and bandwidth. Measure the bottleneck, then partition socket fan-out across replicas and keep PostgreSQL authoritative for reconnect.
21. **How did you test WebSocket ordering and latency?**
    An earlier `run-session-54-load.ts --contract-only --scheduled` run used a local isolated database and 50 WebSocket clients. It delivered 1,000/1,000 frames in order with a 19.44 ms maximum post-commit latency. The timed reconnect result was recorded separately.
22. **How do you handle accessibility on live score updates?**
    ARIA `tablist`/`tabpanel` semantics, keyboard navigation, reduced-motion support, and suppressing `aria-live` announcements during historical replay so screen readers aren't flooded on reconnect.
23. **How do you prevent XSS in fan chat and AI outputs?**
    React escapes all rendered text by default (no `dangerouslySetInnerHTML`), and Zod strictly validates input lengths and JSON schemas on the server.
24. **Why is `VITE_*` not used for `GEMINI_API_KEY`?**
    API keys must never be bundled into client JS. All Gemini calls happen server-side inside `apps/api`.
25. **What is the difference between `/api/health` and `/api/readiness`?**
    `/api/health` returns `{ "status": "ok" }` for liveness checks; `/api/readiness` verifies PostgreSQL connectivity before Railway routes traffic to a new container.
