# Krikbuzz Live — Day 5 Assessment Audit (Session 5.5)

**Audit Date:** 2026-12-24 IST  
**Git HEAD:** `99a852f` (`master`, Day 3 pushed; Day 4 & Day 5 changes remain local, unstaged, uncommitted)  
**Latest environment** — Node 22.20.0, isolated PostgreSQL 17 databases on a private local socket. No production deployment or changes. Test seed 20261221.

## A. Contract audit

Set `TEST_DATABASE_URL` to a separate disposable local database ending in `_test`. Each runner resets that database. Use separate databases for concurrent runs. These runners start local servers on ephemeral ports and inject mock AI providers.

```sh
node --import tsx apps/api/tests/assessment/run-session-55-assessment.ts
node --import tsx apps/api/tests/ws/run-session-54-load.ts --contract-only
node --import tsx apps/api/tests/ws/run-session-54-load.ts --scheduled
node --import tsx apps/api/tests/ws/run-session-54-load.ts
npm run simulate:verify
```

All nine assessment checks passed. The runner uses public routes for the checks and calls the simulator directly to advance test fixtures. It assigns the admin role only inside its test database.

| Requirement | Evidence |
| --- | --- |
| M1 | Exact health response, signup and login, duplicate 409, untrusted role ignored, guest/fan/admin simulation 401/403/200 |
| M2 | All 120 persisted deliveries checked against cumulative runs, wickets, legal balls and overs. Final 173/4 in 20.0. The separate engine run completed 100 matches and 23,264 deliveries with zero failed invariants. |
| M3 | Received live sequence 2, disconnected, committed 3 and 4, then recovered exactly 3 and 4 from cursor 2. See load results below. |
| M4 | Submitted over 1 (second over), rejected duplicate and locked prediction, checked rank and points against stored over runs |
| M5 | Approved messages returned 201, abuse 422 and sixth attempt 429 |
| M6 | Direct and interpreted top scorer answers agreed with stored runs. Unsupported question refused. All 120 deliveries received commentary. |
| G2 | Ready first innings recap with three highlights |

## B. Local 50-client results

Post-commit callback to receipt in milliseconds. The two scheduled cohorts ran concurrently against separate local servers and databases. Each had 50 continuously connected clients. The additional replay connection after the measured run is excluded from live latency.

| Scenario | Frames | Median | P95 | P99 | Maximum | Longest scheduled interval |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 ball-only sockets | 1000/1000 | 8.12 | 36.3 | 39.49 | 39.84 | 2566.21 |
| 50 mixed sockets | 1000/1000 | 8.84 | 18 | 18.88 | 19.35 | 2563.04 |
| ai_idle (accelerated) | 1000/1000 | 10.47 | 17.41 | 20.59 | 21.36 | — |
| all_ai_active (accelerated) | 6500/6500 | 5.73 | 11.36 | 19.39 | 49.36 | — |
| ai_degraded (accelerated) | 1000/1000 | 5.57 | 12.08 | 13.65 | 14.09 | — |

All 10,500 frames arrived exactly once in order. No optional frames reached ball-only sockets. After each active run the additional socket requested six missed deliveries and six commentary publications using independent cursors, plus all accepted chat messages. The outage run persisted 20 fallback lines and a three-highlight fallback recap. All five chat attempts failed closed. Four direct questions succeeded and the interpretation-dependent question returned unavailable.

## C. Real Gemini verification and quota

Five real calls used the existing services on a separate synthetic fixture with `gemini-3.5-flash-lite`. Moderation approved a safe post (201) and blocked abuse (422). The worker persisted grounded dot and six commentary for sequences 119 and 120. The interpreted top scorer answer matched the database (88 from 59). The recap persisted with source Gemini and three highlights. All five provider requests returned 200. These outcomes establish access during this sample only.

**Account quota unverified.** Responses supplied no remaining quota headers. This chat had no access to the signed-in [AI Studio dashboard](https://aistudio.google.com/rate-limit). [Google's quota documentation](https://ai.google.dev/gemini-api/docs/rate-limits) describes project limits for requests and input tokens per minute and requests per day. The coordinator controls concurrency and backoff. It cannot guarantee daily capacity.

At a 2.5-second cadence, both scheduled runs used 10 commentary requests for 20 deliveries. Ideal daily demand is 17,280 commentary calls plus about 297 summaries, before chat, Ask, partial batches or retries. A larger batch setting alone will not reliably help. At 2.8 seconds of waiting, only two deliveries normally arrive before the deadline. Filling batches of three, four or six would require roughly 5, 7.5 or 12.5 seconds respectively before inference. The current settings were preserved.

The earlier Day 2 storage benchmark projected about 578 MiB over 41 days for balls, cycles and estimated commentary. It excludes later features, WAL, backups and bloat. Full replay from zero scales linearly. Recheck the live volume before relying on it.

## D. Browser and component evidence

**Current review** — Browser access was unavailable on repeated checks. 121 web tests passed, including server-rendered cases for completed overs, wides, tab relationships and unread labels. Recheck mobile, desktop, focus, themes and two-tab synchronization in a real browser before sign-off.

**Earlier browser report, not reproduced in this review**

Served built `apps/web/dist` via `apps/api/dist/server.js` (`NODE_ENV=production`, `SIMULATOR_ENABLED=true`, `AI_COMMENTARY_ENABLED=true`, `AI_PROVIDER=disabled` on `krikbuzz_test`). Verified by `browser` subagent:
- **Console / Page Errors:** 0 across all viewports and flows.
- **Desktop (`1440×900`, Dark & Light):** Scoreboard, `Connected` WS badge, live delivery updates across innings/cycle rollover, and theme switching all passed with crisp contrast.
- **Auth & Tabs:**
  - `/signup` (`Fan FiftyFive`) -> signed-in header & unlocked predictions.
  - **Live:** Ball-by-ball timeline, filters, `At the crease`, `Innings insights`, `Match situation`.
  - **Scorecard & Recap:** Batting/bowling tables, Fall of Wickets, `Innings 1 Review` with 3 key moments, runs-per-over SVG chart, and phase breakdown.
  - **Predictions & Leaderboard:** Submitted Over 16 (`6–10 runs`), verified lock, settlement (`+3` adjacent pts) across cycle rollover, and leaderboard update (`#2 Fan FiftyFive · 3 pts`).
  - **Ask the Match:** Grounded top-scorer answer with evidence card; out-of-scope World Cup 2031 question cleanly refused.
  - **Match Info:** Venue, format, status, lineups, cycle info.
  - **Fan Chat:** Rendered feed, match moments, and quick reactions cleanly; posting returned `503` as expected under `AI_PROVIDER=disabled`, and UI displayed the fail-closed alert with `Restore failed draft` and `Retry`. (The assessment runner uses mock moderation. See section C for the separate real calls.)
- **Responsive Overflow Checks:**
  - Tablet (`768×1024`): `753px <= 768px`, `0px` horizontal shift.
  - Mobile (`390×844`): `375px <= 390px`, `0px` horizontal shift, no clipped controls.
  - Narrow Mobile (`320×568`): `305px <= 320px`, `0px` horizontal shift, readable layout.

---

## E. Deployment & Release Readiness Checklist

- **Docker Build:** `docker build -t krikbuzz-live:audit-check .` succeeded (`node:22-bookworm-slim` multi-stage, non-root `USER node`, `HEALTHCHECK` on `/api/readiness`).
- **Railway Config (`railway.json`):** `preDeployCommand: "npm run db:deploy"`, `startCommand: "npm start"`, `healthcheckPath: "/api/readiness"`.
- **Production Env Reminders (`.env.example`):** Local defaults set `SIMULATOR_ENABLED=false` and `AI_COMMENTARY_ENABLED=false` for safety; on Railway production, ensure `SIMULATOR_ENABLED=true`, `AI_COMMENTARY_ENABLED=true`, `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `JWT_SECRET`, `CORS_ORIGIN`, and `DATABASE_URL` are configured.

---

## F. Strict Grading Simulation (Local Audit)

| Area | Max Points | Local Audit Status | Notes |
| --- | ---: | --- | --- |
| M1 Auth & Roles | 10 | **PASS** | Signup, login, Bearer JWT, server-enforced `fan`/`admin` (`401`/`403`/`200`). |
| M2 Live Feed & Data Model | 12 | **PASS** | Atomic `seq`, parameterized `pg`, cricket-accurate overs/CRR/RRR/target. |
| M3 Realtime & Reconnect | 20 | **PASS** | 50-client `< 1s` (`max 39.84 ms` scheduled), ordered `since=<seq>` replay. |
| M4 Predictions & Leaderboard | 15 | **PASS** | Pre-over locking, unique constraint, 10/3/0 scoring, live leaderboard. |
| M5 Fan Chat | 10 | **PASS** | Realtime WS chat, 5/10s rolling rate limit (`429`), abuse blocked (422), unavailable moderation fails closed (503). |
| M6 AI Commentary & Ask | 18 | **PASS** | Non-blocking worker with fallback; grounded Ask with intent validation & refusal. |
| M7 Product Quality & Docs | 15 | **PARTIAL** | Component tests passed. Visual verification pending. |
| G2 Innings Summary | Bonus | **PASS** | Durable job, 3 highlights, Gemini editorial plan + deterministic fallback. |
| G1 Redis Multi-Instance | Bonus | **PLANNED** | Documented in roadmap (`6.4`); single-instance hub currently active. |

**Release Blockers Remaining (Pre-Submission):**
1. Verify the active model quota and repeat the browser matrix.
2. Organize and push Day 4 & Day 5 commits (when explicitly authorized by owner).
3. Run `npm run db:deploy` and deploy to Railway, then re-verify `M1–M7 + G2` against the public HTTPS/WSS URL in incognito.
