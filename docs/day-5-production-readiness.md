# Krikbuzz Live — Day 5 Production Readiness & Sustainability Report (Session 5.6)

**Verification Date:** 2026-12-24 IST  
**Git HEAD:** `99a852f` (`master`, Day 3 pushed; Day 4 & Day 5 changes remain local, unstaged, uncommitted)  
**Assessment Deadline:** Live link must remain operational through **31 January 2027** (**38 days** remaining from 2026-12-24).

---

## 1. Review verdict on 24 December IST

**Hold submission.** The configured Gemini project has exhausted its prepaid credits. The Railway database has insufficient space for continuous full-history operation through 31 January. No billing or production settings were changed. The interval between the two dates is 38 days. Allow up to 39 days to cover the entire last day.

The review used a private local PostgreSQL 17 cluster, controlled AI in load tests, two live Gemini requests, authenticated Railway CLI metrics and public read-only HTTP and WebSocket checks. Browser results below are historical. No browser was available for an independent rerun.

## 2. Gemini Configuration & Account Quota Evidence

### Server-Side Configuration (`apps/api/src/config/env.ts`, `ai.coordinator.ts`)
- **Provider:** `AI_PROVIDER=gemini` (local test harnesses use `disabled` or mock providers).
- **Model across all 4 AI features:** `gemini-3.5-flash-lite` (`AI_MODERATION_MODEL`, `AI_COMMENTARY_MODEL`, `ASK_AI_MODEL`, `INNINGS_SUMMARY_MODEL`). All share the same Google AI Studio project quota.
- **Timeouts & Retries:** Moderation `8,000 ms` (no retry, fail-closed `503`); Ask `10,000 ms`; Commentary `8,000 ms`, `maxAttempts=3`, exponential backoff `2,000–30,000 ms`, `maxJobAgeMs=90,000 ms`; Innings Summary `10,000 ms`, `maxAttempts=2`.
- **Shared `AiCoordinator`:** `maxTotalConcurrent=6`, `maxBackgroundConcurrent=3` (reserves at least 3 slots for interactive moderation/Ask), `maxInteractiveQueue=12`, `maxInteractiveWaitMs=2,000 ms`, shared per-model cooldown (`15,000–60,000 ms`, `failureThreshold=3`) with single half-open recovery probe.
- **Commentary Batching Defaults:** `AI_COMMENTARY_BATCH_SIZE=2`, `AI_COMMENTARY_MAX_BATCH_WAIT_MS=2,800 ms`, `AI_COMMENTARY_POLL_MS=5,000 ms`.

### Account-Specific Quota & Real Gemini Measurements
- **Current provider status — blocked.** The application moderation request and a second minimal diagnostic both returned HTTP 402. Gemini reported RESOURCE_EXHAUSTED and depleted prepaid credits. No further provider calls were made. A daily reset alone cannot resolve this billing condition. The [AI Studio limits dashboard](https://aistudio.google.com/rate-limit) remains unavailable here. RPM, TPM, RPD and remaining capacity are unknown. See [Google billing](https://ai.google.dev/gemini-api/docs/billing) and [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits).
- The shared coordinator now waits at least 15 minutes before one recovery probe after 402. It honors longer Retry-After and structured retry delays, and explicit per-day quota violations pause the model until midnight Pacific. These cooldowns are process-local and reset on restart. The 60-second cap applies to locally computed transient backoff.
- The following earlier samples predate the failure. Their token counts do not establish application prompt costs or available capacity.

- **Real Gemini Token & Latency Sample (5 calls, `gemini-3.5-flash-lite`, 2026-12-24):**
  - `moderation_safe`: HTTP `200`, `1,220 ms`, `STOP`, `17` prompt + `11` output = **`28` tokens**, valid JSON.
  - `moderation_abuse`: HTTP `200`, `5,283 ms`, `STOP`, `16` prompt + `12` output = **`28` tokens**, valid JSON.
  - `commentary_batch_2`: HTTP `200`, `5,142 ms`, `STOP`, `81` prompt + `52` output = **`133` tokens**, valid JSON.
  - `ask_interpret`: HTTP **`503 UNAVAILABLE`** in `1,447 ms` (real transient outage; earlier Session 5.5 run succeeded in `956 ms`).
  - `innings_summary`: HTTP `200`, `7,218 ms`, `STOP`, `38` prompt + `62` output = **`100` tokens**, valid JSON.

---

## 3. Daily AI Demand & Batching Analysis

### Simulator & Cricket Baseline (Verified Locally)
- **Simulator Cadence:** 1 ball / `2,500 ms` = **24 deliveries/min** = **1,440/hour** = **34,560 deliveries/day**.
- **100-Match Simulation (`runBatchSimulation(100, 20261221)`):** `23,264` deliveries across `200` innings = **`116.32` deliveries/innings** (`232.64` deliveries/match) -> **`297.1` innings summaries/day**.

### Commentary Batching Experiment (`2,500 ms` cadence, `250 ms` provider latency)
| `batchSize` | `maxBatchWaitMs` | Effective Batch Size | Theoretical RPM | Projected RPD | Earliest Wait | Avg Delay | Max Delay |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2,800 ms | `1.00` | `24.00` | `34,560` | 250 ms | 250 ms | 250 ms |
| 2 (default) | 2,800 ms | `2.00` | `12.00` | `17,280` | 250 ms | 1,500 ms | 2,750 ms |
| 3 | 2,800 ms | **`2.00`** | `12.00` | `17,280` | 550 ms | 1,800 ms | 3,050 ms |
| 4 | 2,800 ms | **`2.00`** | `12.00` | `17,280` | 550 ms | 1,800 ms | 3,050 ms |
| 6 | 2,800 ms | **`2.00`** | `12.00` | `17,280` | 550 ms | 1,800 ms | 3,050 ms |

*Critical Finding:* Because `maxBatchWaitMs = 2,800 ms` expires before ball #3 arrives (`5,000 ms`), raising `batchSize` above `2` without raising `maxBatchWaitMs` yields **zero** RPD savings. Reaching effective batch size `4` requires `maxBatchWaitMs >= 7,700 ms` (increasing max commentary delay to ~`8s`).

### Daily Demand Scenarios (Default `batchSize=2`: `17,280` commentary + `297` summaries = `17,577` base RPD)
| Daily scenario | Chat | Gemini Ask | Projected calls before retries |
|---|---:|---:|---:|
| Idle | 0 | 0 | 17,577 |
| Light | 100 | 50 | 17,727 |
| Active | 500 | 200 | 18,277 |
| High | 1,000 | 500 | 19,077 |

Idle demand averages 12.21 requests/minute. A burst of 50 chat and 50 Gemini Ask attempts in one minute adds up to 100 requests before admission controls. For a 5% retry allowance multiply daily demand by 1.05. Measure actual production prompt tokens and compare peak minute and daily totals with the project's limits before enabling continuous generation. Paid status alone does not establish capacity.

During outages the scoreboard continues. Factual fallback descriptions and recaps do not establish AI coverage. Deterministic Ask paths can still answer supported queries. Chat requiring AI moderation returns 503 and preserves drafts.

## 4. Browser & Accessibility Verification Summary

Earlier IDE report, not independently reproduced in this review. Reported against built `apps/web/dist` served by `apps/api/dist/server.js` (`SIMULATOR_ENABLED=true`, `AI_PROVIDER=disabled`) across Sessions 5.5 (`127.0.0.1:4158`) and 5.6 (`127.0.0.1:4159`):
- **Console / Page Errors:** `0` across all runs.
- **Viewports Tested (all `0px` horizontal overflow, zero clipped header controls):**
  - Mobile: `320×568`, `360×800`, `375×812`, `390×844`, `430×932`, Mobile Landscape `667×375`
  - Tablet: `768×1024`, `820×1180`, `1024×768`
  - Desktop: `1280×720`, `1440×900`, `1920×1080`, `200%` zoom equivalent (`640×360`)
- **Themes & Flows:** Dark & Light themes, `/signup`, Live, Scorecard, Recap, Predictions (lock + `+3` settlement across cycle rollover), Leaderboard, Ask (grounded + refusal), Match Info all passed. Fan Chat UI rendered cleanly and showed the `503` draft-recovery banner under `AI_PROVIDER=disabled` (controlled-provider `201`/`422`/`429` verified in `run-session-55-assessment.ts`).
- **Accessibility:** Tab order, `ArrowLeft`/`ArrowRight` + `Enter`/`Space` tablist navigation, visible focus rings, and focus stability during live ball updates verified in Chromium. *(Note: `[role="tabpanel"]` has `tabindex="0"`, adding one extra tab stop before panel actions; screen-reader audio output was not tested.)*
- **Two-Tab Sync & Reconnect:** Two tabs synced to identical score/overs (`IND 87/2 (10.5)`). Browser `setOffline()` simulation is **BLOCKED** in the sandbox (`webview_browser` does not expose `context.setOffline`); ordered reconnect recovery was verified via `ws` integration/load tests.

---

## 5. Railway Hosting, Storage & Egress Sustainability

### Live checks and measured usage

[Live deployment](https://krikbuzz-api-production.up.railway.app) returned 200 for health, readiness and matches. The leaderboard returned 404. One socket replayed 43794 and 43795 and received 43796 live. The three frames ranged from 713 to 718 bytes. This establishes ordered delivery on one connection. It does not identify the precise deployed revision or verify 50 production clients.

Railway CLI showed both services online. Its Dec 21–23 billing window showed $0.1852 workspace usage, with API $0.1289 and Postgres $0.0564 (rounded). The one-day metrics summary showed 141 MB and 100 MB memory respectively, each below 0.01 vCPU. At [published rates](https://docs.railway.com/pricing/plans), 0.241 GB sustained costs about $2.41 per 30 days for memory alone. At those CPU levels add under $0.40 per 30 days. This implies roughly $3.05–3.56 over 38 days before disk, traffic, AI or workload changes. The short historical billing window includes different activity. Neither the unused balance nor the account expiry was verified. Check the actual workspace against [Railway trial and Free terms](https://docs.railway.com/pricing/free-plan). Trial credit alone cannot cover 38 more days of trial eligibility. The CLI also warned that railway.json support changes on 1 January 2027. Check migration requirements before the next deployment, especially predeploy migrations and readiness.

### Storage is the immediate hosting constraint

Railway reported **131 MB used of 500 MB**, leaving **369 MB**. Measurements after migrations 001–006 and VACUUM ANALYZE, fixture seed 20261221:

- 100,000 deliveries across 430 cycles used 30,416,896 bytes for balls and 1,269,760 bytes for cycles including indexes. Base rate 316.87 bytes per delivery.
- Paired 10,000-row fixtures used 3,088,384 bytes without commentary and 4,718,592 with 101.64-character commentary, publication metadata and recovery index. Increment 163.02 bytes per delivery. Real updates may use more space.
- 34,560 deliveries/day at 2.5 seconds each. Decimal MB below. Existing usage already includes the existing match history.

| Additional days | Added base MB | Added with commentary MB | Total with commentary MB |
|---:|---:|---:|---:|
| 1 | 11.0 | 16.6 | 147.6 |
| 7 | 76.7 | 116.1 | 247.1 |
| 14 | 153.3 | 232.2 | 363.2 |
| 30 | 328.5 | 497.5 | 628.5 |
| 38 | 416.1 | 630.2 | 761.2 |
| 39 | 427.1 | 646.8 | 777.8 |
| 41 | 449.0 | 680.0 | 811.0 |

At this pace the nominal remaining space lasts about 34 days for base data (around 27 January) or 22 days with commentary (around 15 January). Allow for different platform units, WAL retention, tables, jobs, summaries, predictions, chat, indexes and bloat. The 80% threshold arrives sooner, around 16 days with commentary. Use at least 1.1 GB total for 30% headroom over the 39-day commentary estimate alone and allow additional room for other data. Confirm capacity and budget for a larger persistent database or migrate to an eligible larger database before enabling continuous commentary. Preserve sequence history. No retention, compression, migration or plan changes were applied.

At 715 bytes per ball, one fan uses about 1.03 MB/hour and 50 use 51.5 MB/hour, 309 MB/6 hours or 1.24 GB/day for balls alone. Six missed balls cost about 4.3 KB and 120 about 86 KB. Separate commentary frames, TLS, other features and initial assets add traffic. The older 700.5-byte HTTP estimate implies 920 MB for 38 days of new replay data alone. Avoid full history on normal page load.

## 6. Final M1–M7 + G1/G2 Status Matrix

| Req | Description | Local Status | Production Status | Remaining Action |
| --- | --- | --- | --- | --- |
| **M1** | Auth & Roles (`fan`/`admin`) | **PASS** | **BLOCKED** (no production sign-in test) | Re-verify after Day 5 deploy |
| **M2** | Live Feed & Cricket Scoring | **PASS** | **PARTIAL** (live progression) | Re-verify after Day 5 deploy |
| **M3** | WS Fan-Out (`<1s`) & Ordered Reconnect | **PASS** | **PARTIAL** (one socket) | Re-verify 50 clients after deploy |
| **M4** | Predictions & Leaderboard | **PASS** | **NOT DEPLOYED** (`404`) | Commit, push, migrate, deploy |
| **M5** | Fan Chat, 5/10s Limit & AI Moderation | **PARTIAL** | **NOT DEPLOYED** | Deploy + verify `GEMINI_API_KEY` |
| **M6A** | Non-Blocking AI Commentary | **PARTIAL** | **NOT DEPLOYED** | Enable `AI_COMMENTARY_ENABLED=true` + check quota |
| **M6B** | Grounded Ask the Match | **PARTIAL** | **NOT DEPLOYED** | Commit, push, migrate, deploy |
| **M7** | Responsive UI, Themes & A11y | **PARTIAL** | **PARTIAL** (browser unavailable) | Deploy Day 5 frontend build |
| **G1** | Redis Multi-Instance WS Scaling | **NOT IMPLEMENTED** | **NOT DEPLOYED** | Planned Day 6 (6.4) |
| **G2** | AI Innings Summary (3 Highlights) | **PARTIAL** | **NOT DEPLOYED** | Commit, push, migrate, deploy |

## 7. Independent local regression results

319 API and 121 frontend tests passed. Typecheck, lint and production build passed. The 50-client test used isolated PostgreSQL and controlled AI responses.

| Workload | Live frames | p95 ms | Maximum ms |
|---|---:|---:|---:|
| Scheduled ball-only | 1,000/1,000 | 16.21 | 20.62 |
| Accelerated idle | 1,000/1,000 | 11.24 | 13.31 |
| Accelerated mixed | 6,500/6,500 | 11.07 | 43.51 |
| Accelerated outage | 1,000/1,000 | 12.59 | 14.96 |

Zero gaps, duplicates, ordering errors or live frames over one second. Maximum scheduled interval 2,568.44 ms. Local loopback timings exclude public network latency.
