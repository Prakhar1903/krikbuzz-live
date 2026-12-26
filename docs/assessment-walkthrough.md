# Technical walkthrough

[Open the demo](https://krikbuzz-api-production.up.railway.app) · [Architecture](../ARCHITECTURE.md) · [Schema](database.md)

## Follow one ball from the simulator to the screen

Open the live match and compare a wide with the next legal ball. Both receive a sequence number, but only the legal ball advances the over. The [cricket engine](../apps/api/src/modules/cricket/) computes the result. The [simulator service](../apps/api/src/modules/simulator/simulator.service.ts) writes the result, cursor and snapshot in one transaction. A rollback leaves the previous delivery as the latest committed state.

## Recover from a lost connection

Record the latest sequence, disconnect for several balls and reconnect with that cursor. The [hub](../apps/api/src/modules/ws/ws.hub.ts) replays the missing range, rechecks for new commits and switches to live delivery. The [client](../apps/web/src/hooks/useLiveMatch.ts) keeps a separate contiguous cursor so a newer scorecard cannot hide a feed gap.

A regression test in [ws.test.ts](../apps/api/tests/ws/ws.test.ts) checks that the hub sends the committed ball immediately and repairs a missed notification from storage. For a load test, connect all viewers first and measure only subsequent live deliveries. Report reconnect replay separately.

## Follow a prediction through settlement

Use two signed-in windows to submit a prediction for the same upcoming over. The database enforces one choice per user and over. The first delivery closes the window. The over-completing transaction awards 10, 3 or 0 points and the hub signals subscribers to refresh the leaderboard. Inspect [prediction rules](../apps/api/src/modules/predictions/predictions.rules.ts) and [settlement](../apps/api/src/modules/predictions/predictions.settlement.ts).

## Trace an AI decision

Ask who leads the scoring, then ask for that player's strike rate. The [Ask module](../apps/api/src/modules/ask/) resolves the question against stored statistics. Try a question about tomorrow's result to see how the system handles missing evidence.

For a delivery, the [Granite selector](../apps/api/src/modules/ai/granite.phrase-selector.ts) builds a short list of compatible phrases. The model selects an ID. Server code verifies the ID and inserts player names. The [worker](../apps/api/src/modules/commentary/commentary.worker.ts) publishes the result asynchronously. The first delivery in a pair may wait for the next one. On failure the feed can show a factual fallback with its own source label.

## Interpret the measurements

| Scope | Observation |
| --- | --- |
| 26 December 2026 local release checks | 407 API and 213 web tests passed. Local tests use simulated AI providers. |
| Local restore rehearsal | Restored 100,000 deliveries across 430 cycles. The next committed delivery was 100001. |
| Public WebSocket test at revision `8c6ec4a` | 50 steady clients received 5,050 of 5,050 frames in order. A separate reconnect client recovered the missing range. |
| Public timing limitation | Raw creation-to-receipt latency was 442 ms at p95 and 1,026 ms at maximum. Two frames reached at least one second. The timestamp precedes commit and clocks differ, so a strict one-second guarantee remains unverified. |
| Live Granite sample | 54 of 54 settled updates used AI-selected phrases. Daily coverage depends on quota, retries and provider availability. |

At 100,000 viewers, measure socket buffers, event-loop delay and outbound bandwidth first. A future multi-instance hub could distribute notifications through Redis and recover missed notifications through the same PostgreSQL replay path.
