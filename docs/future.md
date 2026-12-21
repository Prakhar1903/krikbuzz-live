# Krikbuzz Live — Future Roadmap

Everything below is **planned** work scheduled after Day 1. None of these features are implemented today.

## Day 2 — Cricket Engine and Real-Time Infrastructure

- Always-live `demo` match simulator emitting one delivery every 2.5 seconds.
- Persistent delivery history inside `balls` with accurate cricket scoring (legal/illegal deliveries, extras, wickets, strike rotation).
- Automatic innings transitions and continuous `match_cycles` looping while `matches.last_seq` keeps increasing.
- Atomic transactional sequence allocation (`UPDATE matches ... RETURNING last_seq` + `INSERT INTO balls`).
- WebSocket broadcasting on the reserved `/ws?matchId=<id>&since=<seq>` route.
- Missed-ball replay via `GET /api/matches/:id/balls?since=<seq>` and duplicate prevention on reconnect.
- Live scoreboard updates (`LiveScoreData` slot already typed in `MatchScoreboard.tsx`), delivery feed UI, and 50-client load testing.
- Simulator control endpoint: `POST /api/matches/:id/simulate`.

## Day 3 — Fan Engagement

- Over-by-over predictions (`POST /api/matches/:id/predictions`) with database uniqueness preventing duplicate entries per user and over.
- Prediction rules:
  - Predict over `N + 1` when over `N` starts.
  - Lock predictions server-side at the first delivery of over `N + 1`.
  - Include extras in the over run total.
  - Void predictions for an incomplete final over.
  - Exact run bucket awards **10 points**; adjacent bucket awards **3 points**.
- Live leaderboard (`GET /api/matches/:id/leaderboard`) with automatic scoring.
- Real-time fan chat (`POST /api/matches/:id/chat`) with rate limiting and AI moderation.

## Day 4 — AI

- Asynchronous AI ball commentary updating `balls.commentary` and `commentary_status`.
- Grounded match Q&A (`POST /api/matches/:id/ask`) backed strictly by server-calculated statistics, refusing unsupported questions.
- AI innings summary with three key highlights.
- Fail-closed chat moderation when the moderation service is unavailable or errors.

## Day 5 — Scaling and Product Quality

- Redis Pub/Sub fan-out across two backend instances.
- Coordinated simulator ownership so only one instance emits deliveries for `demo`.
- End-to-end WebSocket reliability checks across reconnects and instance restarts.
- Mobile UX and accessibility refinement plus mandatory live-link verification.

## Day 6 — Bonus and Analytics

- Offline PWA shell and cached scorecard, wicket push notifications, and voice question input.
- Native SVG analytics: wagon wheel, pitch map, Manhattan chart, and Worm chart.
- Restrained CSS broadcast overlays for fours, sixes, and wickets.

## Day 7 — Final Verification

- Optional lightweight 3D ball trajectory replay with playback controls (begins only after all mandatory features work on the live URL).
- Performance audits, final documentation, and interview walkthrough rehearsal.

## Proposed Future Database Tables

- `innings` — structured innings totals, wickets, overs, and targets per cycle.
- `predictions` — user over-bucket predictions, lock status, and awarded points.
- `chat_messages` — fan chat history with moderation status.
- `innings_summaries` — AI-generated summaries and highlights per innings.
- `push_subscriptions` — browser notification endpoints for wicket alerts.

## Beyond the Evaluation-Ready Release

- **Phase 10:** Advanced admin dashboard, user profiles, achievements, and prediction streaks.
- **Phase 11:** Win probability curves, deeper historical analytics, and multiple tournaments.
- **Phase 12:** Full 3D stadium environment with Blender models, animated players, and fielders.
- **Phase 13:** Swing/spin ball physics, multiple camera angles, slow-motion replays, and flying stumps.
