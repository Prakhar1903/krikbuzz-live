# Krikbuzz Live — project handover

Updated 24 December 2026 IST · Full Stack Developer, Build · Round 2 · solo assessment

## Start here in a new chat

> Read PROJECT_CONTEXT.md and inspect the current working tree, including untracked files. Preserve all existing work. Start with the next checkpoint below, unless I request a different task. Do not stage, commit, push, deploy or change production without my explicit instruction. If I ask for a prompt, give me a detailed copyable IDE prompt and leave code unchanged.

**Next checkpoint — resolve the release gaps.** Check the signed-in Gemini quota and repeat real browser verification, then verify the public deployment when authorized. See [Session 5.5 findings](docs/day-5-assessment-audit.md).

- Open the **same local checkout**. Its directory is named `Kriqbuzz`, the app is **Krikbuzz Live** and the repository is [Prakhar1903/krikbuzz-live](https://github.com/Prakhar1903/krikbuzz-live). A fresh clone will omit uncommitted code and this handover.
- At the end of the local review, HEAD on `master` and the local tracking ref `origin/master` both read `99a852f` (Day 3). These refs changed independently during the review. No remote fetch was performed. The index was empty. Preserve all modified and untracked files, including Days 4–5 and this handover. Avoid reset, clean, stash, checkout and wholesale formatting.

- [Railway URL recorded in README](https://krikbuzz-api-production.up.railway.app) · [health](https://krikbuzz-api-production.up.railway.app/api/health) · [readiness](https://krikbuzz-api-production.up.railway.app/api/readiness). **Current production revision, uptime, billing, simulator, AI settings and public repo visibility were not checked for this handover.** Do not infer deployment from local code, a commit or a prior test report.
- Treat the organizer brief below as the grading contract. For implementation details prefer current code and tests over old prompts. [README](README.md), [ARCHITECTURE](ARCHITECTURE.md), [early roadmap](docs/future.md) and parts of the day notes still describe earlier stages.
- Preserve the user's work and budget. Ask before new dependencies. Run focused checks while iterating, then a proper release verification before submission. Give real results and distinguish browser checks, automated tests, real provider calls, mocks, local runs and live measurements. Never print secrets or commit environment files. Do not infer permission to spend money or submit the form.

## Organizer requirements and deadlines

From the supplied Round 2 brief. Solo build window opens 21 Dec 2026 at 00:00 IST. **Submission closes Sunday 27 Dec 2026 at 23:59 IST.** The brief calls for commits across five days. Use genuine development history and never backdate commits. The link must work unattended through **31 Jan 2027**. Links lock on submission. The FAQ mentions one recovery opportunity for inaccessible links. Verify everything first.

Any stack and AI tool are allowed. Understand every line shipped. Requirements score independently. Mandatory credit depends on the live link. Final ranking within the level uses **50% project and 50% 20-minute AI walkthrough**. The brief gives 100 core points plus up to 30 bonus, with project score capped at 100.

### Original problem statement

Krikbuzz Live: a live cricket match centre with AI

**Overview**

India watches cricket on its phone. When a match is on, millions of fans open the same screen at the same second: the score must update in under a second for everyone, a fan who loses network must catch up without missing a ball, and the app should feel alive with commentary, predictions and chat. Build Krikbuzz Live: a real-time match centre that any fan would keep open through a match.

**Architecture expected**

- Web client (mobile-first) with a live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat and "Ask the match".
- API (auth, matches, predictions, chat, ask) and a WebSocket hub that fans out every ball to every connected fan.
- A ball simulator (you build it) that drives an always-live demo match with id demo, at least one ball every 3 seconds, looping forever.
- Persistent storage for users, balls, predictions and chat. An LLM for commentary, Q&A and moderation (Gemini, Groq, OpenRouter, Bedrock...).

**Tech stack**

Any. Suggested: Next.js or React, Node (Express or NestJS) or Python (FastAPI) or Java (Spring Boot), Postgres or MongoDB, ws / Socket.IO / native WebSockets, Redis for pub/sub if you scale out.

**Required contract (our tests use it)**

- `GET /api/health → { "status": "ok" }`
- `POST /api/auth/signup {email,password,name} and POST /api/auth/login {email,password} → { "token": "...", "user": {...} }. Bearer token auth.`
- `GET /api/matches; GET /api/matches/:id/balls?since=<seq> → { "balls": [...] } every ball after seq.`
- `WebSocket at /ws?matchId=<id>&since=<seq>; every ball is a JSON message with "type": "ball" and an increasing integer "seq".`
- `POST /api/matches/:id/predictions {innings, over, bucket} with bucket 0-5, 6-10 or 11+.`
- `GET /api/matches/:id/leaderboard; POST /api/matches/:id/chat {text}; POST /api/matches/:id/ask {question} → { "answer": "..." }.`
- `POST /api/matches/:id/simulate is admin only.`

**Core requirements**


**Mandatory**

- M1 Auth and roles: sign up and log in; roles fan and admin enforced on the server.
- M2 Live feed: every delivery stored with a sequence number; scoreboard with runs, wickets, overs (legal balls only) and run rate, correct to the ball.
- M3 Realtime: WebSocket fan-out to every fan of a match within 1 second; a reconnecting client sends its last seq and gets every missed ball, in order, before live ones.
- M4 Predictions: before each over, fans predict the runs bucket for the next over. Locked when the over starts, one prediction per fan per over, scored after the over (10 for the right bucket, 3 for the next one), live leaderboard.
- M5 Fan chat: realtime chat per match, a rate limit (5 messages per 10 seconds), and AI moderation that blocks abuse (HTTP 422).
- M6 AI: (a) one line of AI commentary for every ball, generated from the ball data only and never blocking the live feed; (b) "Ask the match" answers questions like "who is the top scorer?" from your stored data, never inventing a number, and refusing what the data can't answer.
- M7 Product quality: responsive mobile UI, loading, empty and error states, keyboard and screen-reader basics.

**Good to have**

- G1 Scale the WebSocket hub across 2 instances with Redis pub/sub.
- G2 An AI innings summary with 3 highlights when an innings ends.

**Bonus**

Push notifications for wickets. A PWA that works offline for the scorecard. Voice "Ask the match".

### Evaluation checklist

| Area | What earns points | Points |
| --- | --- | ---: |
| Auth and roles | Secure auth, server-enforced roles | 10 |
| Live feed and data model | Sequenced balls, replay, correct scorecard | 12 |
| Realtime | 50 clients on the live link, every ball to every connected client within one second, ordered reconnect | 20 |
| Predictions and leaderboard | Locking, scoring, duplicate prevention | 15 |
| Fan chat | Realtime, rate limit, AI moderation | 10 |
| AI features | Grounded commentary, grounded answers, guardrails | 18 |
| Engineering | Contract and unit tests, documentation, commits, UX | 15 |
| Bonus | Working live bonus feature(s), subject to cap | +30 |

### Submission checklist

- [ ] Public GitHub repo created after the brief unlocked, genuine commits across the requested days, no secrets in files or history.
- [ ] Root README with clean setup, environment example, safe evaluator login instructions, actual feature status and AI usage log. Keep privileged credentials out of the public repo.
- [ ] Root ARCHITECTURE.md with current diagram, data model and trade-offs. Update stale day notes and roadmap.
- [ ] One stable live URL works in incognito, including same-origin API and secure WebSocket. Check public access, admin denial for fans and unattended operation through January.
- [ ] Test all required routes and user journeys on the submitted build. Record revision, date, evidence and any limitations.
- [ ] Prepare three lines within 600 characters covering what it does, how it is built and what comes next. The interview starts from this. Owner reviews links and attests to authorship and understanding before submission.

## Repository and local operation

Paths in this document are relative to the repository root so the handover travels with the project.

| Area | Entry points |
| --- | --- |
| Runtime | Node >=22.15, npm workspaces, strict TypeScript, shared package in `packages/shared` |
| API | Express 5, `apps/api/src/app.ts` for HTTP composition, `server.ts` for server, workers, WebSocket lifecycle and shutdown, `config/env.ts` for validated settings |
| Persistence | PostgreSQL, `pg`, parameterized SQL, ordered migrations in `database/migrations`. Local Compose uses PostgreSQL 16 on host port 5434 by default |
| Browser | React 19, Vite, Tailwind v4, React Router, Lucide, Inter and Barlow Condensed. Start in `apps/web/src/pages/HomePage.tsx` and `components/matches/MatchNavigation.tsx` |
| Live state | `apps/web/src/hooks/useLiveMatch.ts`, `services/matchSocket.ts`, `utils/liveMatchReducer.ts`, feature hooks, services and components |
| Tests | Vitest, Supertest, real PostgreSQL integration tests, real ws clients, focused scripts under `apps/api/tests`, frontend tests under `apps/web/tests` |
| Deploy | `railway.json` specifies Railpack, `npm run build`, predeploy `npm run db:deploy`, `npm start`, readiness probe. Express serves the compiled SPA and API together. Dockerfile and Compose offer local production-like checks |

Use the workspace scripts. Root-level legacy directories are not the main React/API workspaces. Inspect `package.json` before guessing commands.

### Local setup and checks

For a fresh local setup, use `npm ci` if dependencies are missing and create a local environment from `.env.example` only if no `.env` exists. Never overwrite an existing environment. Generate a private JWT secret locally if needed with `openssl rand -hex 32`. Keep development, test, benchmark and production databases separate. Verify target hosts and database names without printing credentials before migrations, seeding or tests.

```bash
git status --short --branch
git diff --cached --stat
git log -5 --oneline
docker compose up -d postgres
npm run build -w @krikbuzz/shared
npm run db:migrate
npm run db:seed
npm run dev
```

Default development UI is `http://localhost:5173`, API `http://localhost:4000`. Admin seeding is environment driven via `npm run admin:seed`. Use only dedicated local credentials. Confirm local simulator and AI flags before startup. Running a Gemini-enabled simulator can consume quota continuously.

**Test safety.** Set `TEST_DATABASE_URL` to a disposable local database ending in `_test`. Helpers check the actual database. Some tests and load scripts truncate tables. Never bypass the guards. Run suites sharing a database serially. Keep `krikbuzz_benchmark` separate with the simulator disabled. Build web assets before API suites that serve the SPA.

```bash
npm run build -w @krikbuzz/shared
npm run build -w @krikbuzz/web
npm test -w @krikbuzz/api -- tests/innings-summary
npm test -w @krikbuzz/web -- tests/inningsSummary.test.ts
npm run typecheck -w @krikbuzz/api
npm run typecheck -w @krikbuzz/web
git diff --check
git diff --cached --stat
```

For a full local release check use `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and a production-like startup. `npm run simulate:verify` exercises the cricket engine. Review each script before running it. Real-provider scripts and 50-client loads are separate from ordinary unit tests. Never use real Gemini for load generation.

Environment groups are defined in `apps/api/src/config/env.ts`. Review database, auth, client origin, trusted proxy, admin seed, `SIMULATOR_*`, `AI_PROVIDER`, `GEMINI_API_KEY`, `AI_MODERATION_*`, `AI_COMMENTARY_*`, `ASK_*` and `INNINGS_SUMMARY_*`. A local key was previously used successfully. Its continued validity and production configuration are unknown. No key belongs in the browser bundle.

## Work completed or present locally

### Day 1 — foundation and deployment

- Backend, migrations, seed, health/readiness, authentication, roles, admin status, auth tests, responsive home/auth/account/admin screens, theme switching, production SPA serving and Docker/Railway setup. See [early architecture](docs/architecture.md) and [database notes](docs/database.md).
- Argon2id password hashing and signed JWT Bearer tokens. Signup accepts name, email and password. Client-supplied role fields are stripped and public signup creates fans. Authorization remains server-side. Environment-driven admin seed avoids an interactive deployment shell.
- Health is independent of the database. Readiness checks dependencies. Preserve this difference. The Day 1 deployment record is historical.

### Day 2 — cricket, persistence, realtime and scoreboard

- **2.1A** Pure deterministic, serializable T20 engine with fictional India/Australia players. A legal ball advances overs, wides and no-balls do not. No-balls count as faced under this project's convention, wides do not. Distinguish penalty extras, runs run, runs off bat and true boundaries. Preserve free hits, strike rotation, bowling schedule, early chases, all-out, tied games and phase boundaries. Calculate rates from legal balls. 17.4 means 106 legal balls.
- **2.1B** Transactional simulator, versioned runtime snapshot, cycle transitions, scorecard, ordered REST replay and admin simulation. The default interval is 2,500 ms, capped at 2,700 ms. Scheduled workers skip locked rows and check due time under lock using database wall time. Manual advancement waits for the lock. Schedule from current time after downtime. Recovery policy can abort an invalid cycle and restart with sequence continuity. Preserve history.
- **2.1C** Storage and replay benchmarks. See [measurement report](docs/benchmark-2.1c.md) and `scripts/benchmark`.
- **2.2** Native HTTP upgrade through `ws`. Atomic match counter and ball insert, unique per-match sequence, shared dispatch after commit, bounded replay, reconciliation, heartbeat, slow-client protection and graceful shutdown. See `apps/api/src/modules/ws`.
- **2.3 / 2.3B** Stadium scoreboard, responsive compact sticky score, over strip, batting and bowling, partnership, run rate and chase information, ball feed, complete scorecard, match details, sharing, theme and connection states. Simulated tracking data supports later visualizations.
- **2.4** Day 2 commits exist at `f1d3b01`, `ad9a5fd`, `a8ffd6b`, `b7700fe`. Push, Railway deployment and live verification were requested previously. Confirm current live behavior independently before claiming a pass.

### Day 3 — predictions and leaderboard

- **3.1A/B** Persistence and eligibility, transactional settlement, REST leaderboard and opt-in invalidations. **3.2A/B** Prediction UI, podium and live ranks. **3.3** Integration and hardening work. See [Day 3 notes](docs/day-3-predictions.md).
- API over indices are 0–19, UI numbers 1–20. Use the server window. During over N predict N+1. The first recorded delivery locks that over, even a wide or no-ball. Optional `expectedCycleNumber` protects against rollover. Serialize submission against simulation and enforce uniqueness per fan, match, cycle, innings and over.
- Count all extras. Award 10 exact, 3 adjacent, 0 opposite. Settle completed overs first in the ball transaction, then void incomplete/unplayed predictions on innings end or aborted cycles. Voids do not affect accuracy. Repeated settlement only targets pending rows.
- Leaderboard aggregates settled predictions across cycles of the match. Rank by points then exact picks before pagination, with competitive ties. Public reads, optional authenticated `me`, invalid Bearer returns 401. Refetch predictions and standings on relevant notifications and reconnect.

### Day 4 — fan chat and moderation

- **4.1A/B** Stored chat, authenticated posting, rolling PostgreSQL limit of five attempts per user across matches in ten seconds, Gemini classification, input validation and bounded provider concurrency. **4.2** Ordered independent chat replay. **4.3A/B** Fan Chat, live preview, unread indicators, delivery references, contextual reactions/suggestions, cricket moments and mixed timeline. **4.4** Security, load and reconnect review. See [chat design](docs/day-4-chat.md) and [verification](docs/day-4-verification.md).
- Confirmed abuse returns 422. Rate limit returns 429. Unavailable moderation fails closed with 503. A provider quota error differs from a fan rate-limit error. Never publish unapproved text. Keep public match data separate from private account details.
- Use one shared connection. Persisted message order comes from chat sequence. Presentation-only cricket moments do not consume chat cursors. Recover missed messages independently of balls.

### Day 5 — Gemini and match intelligence

See [Day 5 design and reported results](docs/day-5-ai.md) and the API modules `ai`, `commentary`, `ask` and `innings-summary`.

- **5.1A** Grounded per-delivery commentary. Derive allowed phrases from the actual outcome, validate structured selections per sequence, resolve player names locally. A four-run extra is distinct from a boundary. Invalid generations get honest deterministic wording.
- **5.1B** Register commentary jobs in the ball transaction when enabled. Claim bounded same-cycle batches with leases, release connections before Gemini, retry within limits, publish through a separate commentary sequence and post-commit notification. Late updates can arrive for already displayed balls. **5.1C** Live commentary UI, pending and fallback states, recovery and merge without duplicate deliveries.
- **5.2A** Ask the Match uses deterministic intents and Gemini for structured interpretation. Validate plans against supported intents and player/team identities. PostgreSQL and server statistics supply facts and answer text. Refuse or clarify unsupported requests. Restrict context to the relevant match cycle. Optional auth, rate limits, bounded caching and provider timeouts.
- **5.2B** Conversational UI with suggested questions, English/Hinglish, player context, evidence cards for player, team, comparison, delivery, over, partnership and stat, copy/retry/refresh, freshness, desktop Match Pulse and responsive composer. Recent review fixed stale context, late responses, malformed nested evidence, invented missing zeroes, duplicate tabpanel, rate-limit drafts, keyboard focus, scrolling and historical labels. A refresh adds a new answer and keeps the original snapshot. Clearing context removes dependent suggestions.
- **5.3** Local code exists for G2, including migration 006, worker, recap API, summary subscription, `useInningsSummaries`, Recap tab, Live preview, scorecard navigation, hero, three highlight cards, SVG momentum chart, phase breakdown and tests. **Reviewed locally.** A normal completed innings schedules a job keyed by match/cycle/innings and bounded by final delivery sequences. The server computes facts and selects three highlights. Gemini chooses from verified headline options, orders three complete clauses and selects highlight title styles. Persist ready or deterministic fallback, then notify opted-in viewers. Reconcile from REST on reconnect and preserve previous-match access after rollover. Never generate per visitor.

### Schema progression

| Migration | Responsibility |
| --- | --- |
| `001_initial_schema.sql` | Users, matches, cycles, sequenced balls and initial constraints |
| `002_live_simulator.sql` | Delivery detail, match scheduling and persisted runtime |
| `003_predictions.sql` | Per-over picks, uniqueness and settlement |
| `004_chat.sql` | Chat persistence, sequencing and rate limiting |
| `005_commentary_worker.sql` | Pending jobs, publication cursor and commentary updates |
| `006_innings_summaries.sql` | Durable summary jobs, leases and completed recap content |

Apply in order. Inspect migration 002's preconditions on older databases. Never drop history to make a migration pass. Before authorized deployment confirm the production migration ledger and review new migrations against representative existing records.

## Realtime and API decisions to preserve

- Use the exact organizer endpoints above. Additional routes include `GET /api/readiness`, `GET /api/admin/status` and match-scoped GETs for `scorecard`, `predictions`, `leaderboard?limit=50&offset=0`, `chat`, `commentary?since=<commentarySeq>&limit=100` and `innings-summaries?cycleNumber=<n>`.
- Ball-only clients must receive ball frames with a top-level integer `seq`. Explicit `since=0` requests history. Omission starts at the live edge. Clients reconnect from the last contiguous applied sequence. Do not reset sequence at innings or cycle boundaries.
- The REST replayer snapshots `last_seq` and streams ordered batches through that bound, releasing the pool connection between reads and respecting backpressure. A midstream failure must signal a broken transfer. Normal UI startup uses a scorecard snapshot and bounded recovery. Avoid full-history downloads for routine browsing.
- The hub tracks a cursor and replay/live state per connection. Committed rows through the high-water mark go first. While replaying, notifications trigger another drain. Recheck before switching to live synchronously, then share per-match reads. Periodic reconciliation is a recovery path. Slow clients can be closed with 4008, future ball cursors use 4009 and require a fresh snapshot.
- Additional subscriptions are opt-in. Example `/ws?matchId=demo&since=123&updates=predictions,chat,commentary,summaries&chatSince=7&commentarySince=92`. Ball, chat and commentary cursors represent different streams. Predictions and summaries use lightweight invalidations followed by REST. Preserve ordering relative to the relevant committed ball.
- The frontend uses `?tab=live|scorecard|predictions|leaderboard|chat|ask|recap|info` with one value at a time. Keep the scoreboard and feed prominent on phones. Preserve sticky headers, accessible tab semantics, focus, reduced motion, empty/error/offline states, honest AI/fallback labels and simulated tracking disclosure.

## Prior evidence and limits

These are **historical local reports**, not new test runs or live grading evidence. Counts come from different snapshots and should not be added together.

| Checkpoint | Recorded outcome |
| --- | --- |
| Day 2 benchmark | Seed 20261221, 100,000 balls across 430 cycles. About 304 B/ball with indexes and 700.5 B/ball uncompressed JSON. Full warm localhost replay about 3 s. Concurrent full replays increased event-loop latency. |
| Day 3 backend | Reported 62 focused passes. Mixed 50-client test had 441/441 steady frames, live p95 11.58 ms, max 13.54 ms and five missed balls recovered. |
| Day 4 | Verification note records 222 API and 83 frontend passes, six synthetic real moderation calls, 50-client baseline/mixed runs and ten reconnects with no recorded missing, duplicate or out-of-order events. |
| Day 5 commentary | Notes record seven validated synthetic commentary lines including a batch. Provider latency varied significantly. Background processing remains essential. |
| Day 5 Ask UI | Previous check recorded 114 frontend passes, typecheck, lint and build, desktop/mobile and both themes. Three real Gemini interpretations. Aarav progressed from 8 off 6 to 24 off 9 after three deliveries. Refresh preserved history, his strike rate was 266.67, and rollover cleared player context. |
| Day 5 recap | Corrected local run had first innings fallback after two 503 responses and second innings Gemini success. The delayed mock test delivered 550/550 live frames and 6/6 replay frames. |

**Capacity risks.** At 2.5 s per delivery the simulator produces about 34,560 balls/day. Day 2 projected about 197 MiB for 14 days and 578 MiB for 41 days with estimated commentary and cycles, excluding later features, WAL, backups and bloat. Full replay could approach 993 MB uncompressed before commentary at 41 days. At 100,000 balls per 430 cycles, two innings per cycle implies roughly 297 innings/day at this cadence. Measure actual storage and provider requests, including retries and all AI consumers. Do not silently truncate history or change the replay contract. Check Railway credits, volume, usage, autovacuum, provider quotas and always-on hosting before relying on them through January.

## Session 5.3 local verification

- Corrected runs conceded, which had omitted runs off the bat. Recovered expired final-attempt jobs without another provider request. Prevented repeated recap reads, stale announcements, duplicate panel IDs and historical actions pointing to the current match. Existing stored recaps were not rewritten.
- Verified 46 API tests covering summaries, simulator and WebSockets, plus 118 web tests. Typecheck, focused lint and web build passed. The [AI notes](docs/day-5-ai.md) describe the reproducible load runner, Gemini response and fallback.
- Browser checks covered the completed chase, partial final over, keyboard navigation, phone layout, pinned second innings during rollover, and switching between saved and current matches. The accessibility tree cleared the old score on return.
- Carry into 5.4 the two-browser pending-to-ready transition across an outage, 320 px and light-theme checks, shared Gemini quota behavior and the combined AI workload. Verify on Railway separately after deployment is authorized.

## Session 5.4 local verification

- **Completed**: Added shared process-local `AiCoordinator` (`apps/api/src/modules/ai/ai.coordinator.ts`) wired across moderation, commentary, Ask, and innings summaries (`maxTotalConcurrent = 6`, `maxBackgroundConcurrent = 3`, bounded interactive queue, deadline subtraction, shared 429/5xx cooldown with half-open probe); added `ai-coordinator.test.ts`, `ai-cross-feature-consistency.test.ts`, `run-session-54-load.ts`, and `docs/day-5-verification.md`.
- **Reviewed 24 December** — Fixed stale and queued requests bypassing quota cooldowns, reserved a single recovery probe per model and kept fallback commentary flowing during outages. Corrected the load fixtures and added assertions for delivery order, AI sources, Ask classification, settlement and replay. The scheduled run delivered 1,000/1,000 frames with a maximum of 43.93 ms. Three accelerated runs delivered 8,500/8,500. Eight real Gemini calls exercised all four paths, including a successful commentary retry. See [verification](docs/day-5-verification.md).
- **Remaining** — Actual account headroom and public deployment are unverified. Two sockets and React markup were tested locally. Browser access was unavailable for the latest review. Preserve all Day 4 and Day 5 changes until explicitly authorized to stage, commit or push.

## Session 5.5 local M1–M7 audit (24 December 2026)

**5.5 reviewed locally.** Nine assessment checks, 317 API tests, 121 web tests and 100 simulated matches passed. Five real Gemini calls succeeded. The scheduled 50-client ball-only run delivered 1,000/1,000 frames with a 39.84 ms maximum. All scheduled and accelerated runs combined delivered 10,500/10,500. M7 visual checks and actual quota headroom remain open. The UI now omits unplayed markers after a chase ends and references only the mounted tab panel.

See the [assessment audit](docs/day-5-assessment-audit.md) and [walkthrough guide](docs/assessment-walkthrough.md). The original browser notes predate the current UI changes. The latest assessment used ephemeral local HTTP servers and isolated PostgreSQL test databases.

## Session 5.6 production readiness & sustainability (24 December 2026)

- Latest real Gemini recheck returned HTTP 402 twice. Prepaid credits are depleted. Account-specific RPM, TPM and RPD remain unknown. Estimated base demand is 17,577 calls/day before retries and interactive traffic.
- Prior browser evidence is historical. This review had no browser available. Frontend automated tests passed.
- Railway CLI verified API and Postgres online, 131/500 MB volume used. Estimated 22 days left with commentary, 34 days at base load. Capacity is insufficient through 31 January at projected cadence. Public leaderboard returned 404. Live socket received 43794–43796 in order. Balance and trial expiration remain unknown.

- **Docs added**: [Day 5 Production Readiness](docs/day-5-production-readiness.md).

## Session 5.7A.1 Granite benchmark repair (24 December 2026)

- Main checkout verified. Original 5.7A baseline was 0/24 accepted with 13,547.824128 projected neurons/day. The root credentials now load correctly in the API benchmark. The earlier 402 Gemini failure is historical. A replacement key previously passed moderation and was not used in this review.
- 34 new real Granite requests brought the cumulative ledger to 49/60 attempts and 52.328688/100 estimated neurons including prior reservations. No open request. Keep both worktree histories intact. Use `npm run benchmark:granite -- --rescore` for offline replay.
- Compact pairing projected 5,417 neurons/day before retries, 40/48 accepted across revised compact batches. Five held-out prompts repeated. On genuinely new adjacent pairs 10/16 passed. Incorrect extras and false dismissals still block production integration. No production activation or routing changes.
- 100 focused tests passed. See [full results and limitations](docs/day-5-cloudflare-benchmark.md). Prioritize an offline accuracy repair and fresh independent evaluation before 5.7B.

## Session 5.7A.2 Granite accuracy evaluation (24 December 2026)

- Completed ten sequential, user-authorized real Cloudflare Granite requests on a frozen seed-20261225 manifest of ten fresh adjacent pairs. The cumulative ledger is now 59/60 attempts and 56.387790/100 estimated neurons, with no in-flight reservation. No diagnostic or Gemini calls; the v1 report and original 0/24, 13,547.824128-neuron/day RED evidence remain unchanged.
- The original review recorded 14/20 correct and 9/20 validator passes. Rechecking the raw text against the actual deliveries gives 12 correct, 3 incorrect, 4 uncertain and 1 missing. One six was described as six boundaries and a two-wide total was ambiguous. The separate offline broadcast screen retained only “Caught! Wicket down.” That leaves 19/20 needing fallback. Use `npm run benchmark:granite -- --rescore` to see original metrics and offline screening separately. No fresh inference was used for this audit.
- The 10 pairs used 1,025 input and 244 output tokens, or 4.059102 estimated neurons. The projected daily cost is 7,014 neurons before retries and 7,716 with 10% retries. Dashboard usage is unverified. Preserve the last attempt and all original evidence.
- **Verdict: remain RED; no production integration.** See [Session 5.7A.2 results, examples and limitations](docs/day-5-cloudflare-benchmark.md). The earlier historical report and charges remain separate from the ignored v2 manifest/results artifacts.
- Final local checks: 107 focused AI, commentary and WebSocket tests across 12 suites, API typecheck, focused ESLint and API build passed. No staging, commit, push or deployment.

## Remaining roadmap in priority order

1. Confirm project-specific provider capacity and recheck the changed UI in both themes, including two-tab recovery and 320 px layouts.
2. **Release checkpoint — M1–M7 first.** When explicitly authorized, organize genuine commits, push, migrate and deploy. Verify public HTTPS/WSS, incognito auth and roles, `demo` cadence over innings/cycle transitions, correct stats, 50 connected fans, ordered replay, prediction locking/settlement/ties, 422 and 429 chat behavior, actual commentary and grounded Ask. Measure live latency separately from offline catch-up. Verify G2 on the live build. Avoid waiting until the deadline to discover hosting issues.
3. **6.1–6.3 — working bonus features.** Installable PWA with offline scorecard and honest stale timestamp, opt-in wicket push with permission and deduplication, voice Ask with editable transcript and text fallback. Verify platform support on the live site. Never cache private authenticated responses indiscriminately.
4. **6.4 — G1.** Two actual API instances and Redis pub/sub for post-commit wake-ups. Keep PostgreSQL authoritative, coordinate simulation, prevent duplicate delivery and preserve replay when notifications drop. Test clients on different instances. This remains planned.
5. **7.1–7.3 — cricket visualizations after mandatory live checks.** SVG wagon wheel from shot angle and distance, SVG pitch map from pitch coordinates and length filters, short SIX/WICKET CSS overlays, then a lazy-loaded 3D trajectory tab with replay and orbit controls. Use committed sequence events, skip animation backlogs, simulated tracking labels, text equivalents, reduced motion and a low-end 2D fallback. Keep score/feed first. Seek dependency approval before adding 3D libraries.
6. **7.4 — final release and walkthrough.** Regression, live smoke/load and reconnect, deployment checks, current documentation, AI usage log, test accounts, actual measured results and three-line submission draft. Verify both links before the owner submits.
7. **Deferred phases 10–13.** Keep profiles, achievements, win probability, tournaments, full stadium, fielders, Blender assets, player animation, slow motion, camera angles, flying stumps and simulated swing/spin for later. The user wants these retained as future work. Protect the graded scope and deadline first.

## Three walkthrough answers to practice

**How does a fan recover missed balls?** Commit the counter and ball atomically. Resume from the last contiguous cursor. Replay bounded ordered batches through a known committed boundary, recheck for arrivals, then switch to live. Deduplicate by sequence. Explain independent chat and commentary recovery and how snapshots handle a cursor reset.

**How do you stop the AI inventing stats?** Compute match facts on the server. Restrict commentary wording to the delivery. Ask uses a validated intent plan and server-rendered answers. Refuse unknown facts. Recaps use preselected highlights, validation and labeled fallback. Explain why swapped player statistics are a tougher test than checking allowed numbers.

**What breaks first at 100,000 fans?** Local tests showed serialization and socket writes become costly during concurrent full replays. At larger scale measure network egress, open sockets, event-loop delay, slow-client buffers, reconnect bursts, database pools and provider limits. Share serialization and reads, isolate slow clients, cache immutable recaps, coordinate replicas and use durable replay behind Redis wake-ups. Distinguish proposals from measured results.

Keep this document current after major milestones when requested. Record the date, exact revision or working-tree state, what ran, where it ran, failures and the next concrete action. Never include credentials.
