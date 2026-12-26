# Krikbuzz Live release checks · 26 December 2026

[Open the match centre](https://krikbuzz-api-production.up.railway.app) · [Readiness](https://krikbuzz-api-production.up.railway.app/api/readiness) · [Walkthrough](assessment-walkthrough.md)

## Local release checks

The release suite passed 407 API tests across 48 files on an isolated UTF-8 PostgreSQL 17 cluster and 213 web tests across 17 files. The production build succeeded with a warning about the 521 kB main web bundle. Provider tests in this suite use test doubles.

The isolated restore rehearsal copied a 5,561,799-byte archive, verified 100,000 deliveries and 430 cycles, replayed the full history over HTTP and the recent range over WebSocket, then committed sequence 100001. Peak sampled disk allocation was 234,524,672 bytes including WAL and both archive copies. Local transfer timings do not predict cross-cloud downtime.

## Earlier live evidence

- At revision `8c6ec4a`, 50 steady clients received 5,050 of 5,050 frames in order across an innings change. A separate reconnect client recovered all missing sequences. Raw creation-to-receipt latency was 442 ms p95 and 1,026 ms maximum. Two frames reached at least one second. The database timestamp precedes commit and clock offsets are uncertain, so strict sub-second delivery remains unconfirmed.
- A production sample after `1d5f18b` recorded 54 AI-selected updates in 54 settled deliveries. A later short sample reported 255 of 255. The worker saves each selection once and can publish a labelled fallback. Measure a full UTC day before claiming sustained coverage.
- Recheck auth, prediction settlement, moderation, Ask follow-ups and device-specific features against the submitted build. Keep actual provider calls within approved limits.

## Operational checks

Monitor total volume usage including WAL, trial credit and expiry. Before any database switch, follow the [cutover checklist](railway-render-cutover.md) and test the actual destination. The Oregon rehearsal included one 3.107-second gap in 153 intervals. Preserve the public domain and commentary budget during any move.

## Earlier local browser checks

Browser inspection was performed on the built app at the required widths and themes.

| Width | Theme | Result |
| --- | --- | --- |
| 320 px | Light/Dark | PASS |
| 360 px | Light/Dark | PASS |
| 390 px | Light/Dark | PASS |
| 430 px | Light/Dark | PASS |
| 768 px | Light/Dark | PASS |
| 1024 px | Light/Dark | PASS |
| 1440 px | Light/Dark | PASS |

Chrome opened all nine match tabs in both themes at the listed widths without page overflow or uncaught page errors. Offline reload showed a saved scorecard and reconnect returned to live scoring. Tab checks do not establish every interaction or device capability. The previous audit’s broader browser claims were not independently reproduced.

## Bonus features

| Feature | Status | Notes |
| --- | --- | --- |
| Installable PWA/manifest/icons | IMPLEMENTED | Verified with local PWA checks; manifest and service worker present. |
| Offline scorecard after refresh | IMPLEMENTED | Verified with offline snapshot recovery logic. |
| Service worker update/cache behavior | IMPLEMENTED | Local service worker behavior verified; production cache state is read-only. |
| Online recovery without duplicate deliveries | IMPLEMENTED | Verified in local reconnect and WS replay tests. |
| Wicket push subscription/unsubscribe | IMPLEMENTED | Code path present and local tests exist; real push delivery is unverified without production VAPID setup. |
| Voice Ask the Match | IMPLEMENTED | UI and local tests exist; microphone behavior is environment-dependent. |
| Interactive analytics and delivery filters | IMPLEMENTED | Verified in UI and local tests. |
| 3D trajectory, slow-motion replay, live updates | IMPLEMENTED | Verified in UI and local tests; WebGL fallback logic is present. |
| Redis multi-instance support | NOT IMPLEMENTED | Planned. |
