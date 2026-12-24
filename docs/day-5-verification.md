# Day 5 Session 5.4 Verification Report

- **Date**: 2026-12-24
- **Environment**: Local Ubuntu Linux, Node.js, PostgreSQL (disposable `_test` database), built `apps/web/dist`.
- **Fixture seed**: `20261221` (demo match `demo`).

## 1. Reproducible Verification Commands

Set `TEST_DATABASE_URL` to a disposable local PostgreSQL database ending in `_test`. Both load commands reset that database. Run them separately from other suites. They use simulated provider responses and never require Gemini credentials.

```bash
npm run typecheck --workspace=@krikbuzz/api
npm run typecheck --workspace=@krikbuzz/web
npm run build --workspace=@krikbuzz/api
npm run build --workspace=@krikbuzz/web
npm test -w @krikbuzz/api -- tests/ai tests/innings-summary tests/ask tests/commentary tests/chat tests/ws
npm run test --workspace=@krikbuzz/web
node --import tsx apps/api/tests/ws/run-session-54-load.ts
node --import tsx apps/api/tests/ws/run-session-54-load.ts --scheduled
```

## 2. Local load and replay

The run used PostgreSQL, the HTTP application and 50 WebSocket clients. Of these, 25 subscribed only to deliveries, 10 added commentary, five added chat and 10 subscribed to all streams. Latency runs from the post-commit callback to socket receipt on the same host. Replay has its own timer. Only the scheduled run measures simulator cadence. The accelerated runs exercise manual delivery creation. Different run lengths and concurrent local work make these unsuitable for ranking modes by speed.

| Mode | Frames | Median ms | P95 ms | P99 ms | Max ms | Peak provider calls in flight | Replay ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ai_idle | 1000/1000 | 11.12 | 24.51 | 29.15 | 29.8 | 0 | — |
| all_ai_active | 6500/6500 | 7.06 | 15.05 | 24.3 | 43.44 | 4 | 14.97 |
| ai_degraded | 1000/1000 | 8.19 | 14.97 | 16.74 | 17.27 | 2 | 9.01 |
| Scheduled | 1000/1000 | 9.16 | 37.66 | 43.37 | 43.93 | 2 | 14.3 |

All 9,500 live frames arrived in order, without gaps, duplicates or delays of one second or longer. The maximum scheduled gap was 2,570.48 ms. Ball-only clients received no optional events. One prediction settled in each run. A fresh connection in each AI run recovered six deliveries, six commentary publications and all accepted chat messages from three independent cursors. This measures recovery from supplied cursors, excluding offline time.

The accelerated active run crossed a match rollover. It produced 130 commentary lines and two ready recaps with three highlights each. During the simulated 503 outage, all five chat attempts failed closed, four deterministic questions succeeded and one interpretation returned unavailable. All 20 fallback lines and ten recap notifications reached their intended audiences. Before the worker fix, only 16 of 20 fallback lines were published within the test window.

## 3. Real Gemini check

Eight calls to `gemini-3.5-flash-lite` on an isolated seeded fixture, separate from load tests. No live credentials or raw provider responses are stored here.

| Feature | Observed result |
| --- | --- |
| Moderation | Safe and Hinglish messages returned 201 (1,237 and 6,021 ms). Abuse returned 422 (3,121 ms). Only two messages persisted. |
| Commentary | First call timed out at 8,004 ms. Retry succeeded in 1,953 ms. Sequences 119 and 120 contained the correct dot and six. |
| Ask | Gemini interpreted the top scorer query in 4,034 ms. The answer matched the database at 88 from 59. A subjective phrasing prompted clarification in 6,128 ms. Direct top scorer and World Cup refusal used no Gemini calls. |
| Summary | A valid plan returned in 5,418 ms. The worker saved a ready Gemini recap with three highlights. |

## 4. Capacity and limitations

The scheduler used 10 commentary calls for 20 deliveries. At 2.5 seconds per delivery that projects to 17,280 calls per day before partial batches and retries. Add roughly 297 summaries using the historical 100,000-ball fixture. For illustration, if each active fan sends one chat and one Gemini-dependent question every ten minutes continuously, daily totals would be 17,577 with no fans, 20,457 with ten, 31,977 with fifty and 46,377 with one hundred. These are demand estimates, not verified account limits. Check account quotas before deployment. Simulated 429 tests exercise admission and recovery without deliberately exhausting real quota.

## 5. UI verification

The browser tool was unavailable during this review. Two independent WebSocket clients each received balls 119 and 120, two commentary updates and one recap notification. React server rendering using the real local HTTP payloads and a delayed mock provider confirmed empty, processing and ready views with all three titles. A component test covers a failed refresh while reading a saved recap. This does not verify browser layout, hook behavior, focus or touch. Repeat the two-tab transition and 320 px, 390 px and desktop checks in both themes before release.
