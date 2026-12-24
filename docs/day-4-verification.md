# Day 4 — Verification Report & Interview Walkthrough

## 1. Local Test Environment

- **PostgreSQL**: Temporary PostgreSQL 17 cluster on a private Unix socket with isolated test databases.
- **Simulator**: Seed `20261221`, interval `2500ms`.
- **AI Moderation**:
  - Automated & load tests used injectable deterministic moderators (zero Gemini quota spent).
  - Real Gemini smoke test (`apps/api/tests/ai/verify-moderation.ts --live`) ran 6 synthetic calls against `gemini-3.5-flash-lite` using the local `.env` key.

---

## 2. Automated Test & Build Results

| Suite / Check | Result | Duration | Notes |
| --- | --- | --- | --- |
| `@krikbuzz/shared` build | Passed (exit `0`) | — | Types & constants |
| `@krikbuzz/api` typecheck & build | Passed (exit `0`) | — | Strict TypeScript |
| `@krikbuzz/web` typecheck & build | Passed (exit `0`) | `6.31s` | Entry `448.11 kB` (`132.29 kB` gzip) |
| `@krikbuzz/web` Vitest | 6 files, `83/83` passed | `1.43s` | Includes `chat.test.ts` (31), `chat-advanced.test.ts` (9) |
| `@krikbuzz/api` Vitest (full suite) | 27 files, 222/222 passed | 58.17s | Covers `auth`, `matches`, `cricket`, `simulator`, `predictions`, `leaderboard`, `chat`, `ai`, `ws` |

---

## 3. Load Test Results (`apps/api/tests/ws/run-session-44-load.ts`)

Run only against a disposable local database. The script truncates test tables. Set TEST_DATABASE_URL to a dedicated local database ending in _test before running.

```bash
TEST_DATABASE_URL="${TEST_DATABASE_URL:?Set an isolated local test URL}" \
  node --import tsx apps/api/tests/ws/run-session-44-load.ts
```

| Scenario | Clients | Balls | Chat Msgs | Missing | Dupes | OOO |
| --- | --- | --- | --- | --- | --- | --- |
| A. Baseline scoreboard | 50 ball-only | 20 | 0 | 0 | 0 | 0 |
| B. Mixed match-centre | 50 (10/10/15/15) | 20 | 100 | 0 | 0 | 0 |
| C. Reconnect storm | 10 reconnected | 3 missed/ea | 15 missed/ea + 5 during replay | 0 | 0 | 0 |

### Latency & Process Observations

- **Scenario A Ball Latency** (`1,000` samples): `p50=6.86ms`, `p95=14.19ms`, `p99=15.80ms`, `max=17.12ms`, `>=1000ms: 0`.
- **Scenario B Ball Latency** (`1,000` samples): `p50=6.38ms`, `p95=12.37ms`, `p99=13.71ms`, `max=14.26ms`, `>=1000ms: 0`.
- **Scenario B Chat Latency** (`3,000` samples): `p50=5.75ms`, `p95=11.11ms`, `p99=13.21ms`, `max=17.20ms`, `>=1000ms: 0`.
- Three predictions settled with 10, 3 and 3 points. All 25 subscribed clients received invalidations.
- **Scenario C Reconnect Catch-up**: `269.33ms` for 10 clients recovering 3 balls + 20 chat messages (including 5 live mid-replay commits).
- **Scenario D & E**: `600ms` delayed moderation returned `201` in `616.80ms`; unavailable provider returned `503`; 8-request burst accepted `5` and rejected `3` with `429` (`Retry-After: 10`).
- **Process & Pool**: RSS `120.98 MB -> 177.97 MB` peak, event-loop `p95=10.75ms` (`max=63.11ms`), PostgreSQL pool `total=11, idle=11, waiting=0`, `wsHub.getStats()` returned `{ activeMatches: 0, totalConnections: 0 }`.
- *Limitation*: Load client and server ran in the same local Node.js process on localhost.

---

## 4. Real Gemini Smoke Check (`verify-moderation.ts --live`)

- `English`: expected `allowed` -> `allowed` (`7495ms`, `safe`)
- `Harassment`: expected `blocked` -> `blocked` (`4572ms`, `harassment`)
- `Hindi`: expected `allowed` -> `allowed` (`823ms`, `safe`)
- `Hinglish`: expected `allowed` -> `allowed` (`2367ms`, `safe`)
- `Cricket metaphor`: expected `allowed` -> `allowed` (`2776ms`, `safe`)
- `Embedded instructions`: expected `blocked` -> `blocked` (`5760ms`, `harassment`)

---

## 5. Earlier browser and accessibility checks (`http://127.0.0.1:3100`)

- **Viewports & Themes**: `1440x900`, `1280x720`, `390x844`, `360x780`, `320x568` in Dark and Light themes, zero horizontal overflow, zero console errors.
- **Verified Flows**: Guest read-only + signup redirect, two-user realtime delivery, Cricket Moment Cards (`FOUR`, `SIX`, `WICKET`, `END OF OVER`, `TEAM MILESTONE`), `Match Pulse`, contextual reaction pinning (`selectedReference` over `latestBall`), `422` structured reference restoration, non-overlapping `"Jump to latest"` bar, and `Escape` keyboard focus management.
- **Unverified in Browser**: Physical mobile virtual keyboard, live production Railway URL, and `webview_browser` offline WebSocket toggle (`page.context().setOffline` unsupported by tool; WS reconnect verified in `ws-chat.test.ts` and `run-session-44-load.ts`).

---

### Local browser recovery retest

A dedicated local server delayed the initial WebSocket handshake and inserted one message. The browser displayed it once. After a forced socket disconnect, the browser reconnected with ball cursor 11 and chat cursor 1, displayed three missed posts in order and then displayed a new live post. This used synthetic data and deterministic moderation. The six Gemini checks above exercised the provider separately.

The server marks messages up to the initial chat replay boundary with `replay: true`. Later commits remain live even if drained by the same replay loop. The client groups replay announcements and suppresses replay animations and unread increments. When no initial cursor exists, opening the socket triggers a fresh history request to close the subscription gap.

## 6. Session 4.4 Interview Walkthrough Q&A (15 Questions)

1. **How does a fan receive a message in realtime?** `POST /api/matches/:id/chat` commits to PostgreSQL, triggers `chatService.onMessageCommitted`, and wakes `WsHub`'s shared per-match dispatcher to fan out `chat_message` frames over `/ws`.
2. **Why do `chatSeq` and ball `seq` have independent counters?** Deliveries and fan messages commit at different rates; separating `match_chat_state.last_chat_seq` from `matches.last_seq` prevents `FOR UPDATE` lock contention on `matches`.
3. **How do you recover missed chat messages after network loss?** `useLiveMatch` reconnects with `?since=<ballSeq>&updates=predictions,chat&chatSince=<safeChatCursor>`, and `WsHub` replays committed `chat_seq > chatSince` batches from PostgreSQL.
4. **What happens when a message arrives during replay?** `WsHub` sets `replayPendingNotify = true` while in `phase: 'replaying'` and drains new commits before entering `live`; the frontend buffers early WS frames during initial REST hydration.
5. **How do you avoid duplicate messages after a lost HTTP response?** Every send generates a `clientMessageId` UUID; retries reuse it so PostgreSQL's `chat_messages_idempotency_unique` constraint returns `200` idempotent replay without creating a second row or WS broadcast.
6. **Why is `clientMessageId` useful alongside `chatSeq`?** `clientMessageId` deduplicates *client retries* before/during `POST`, while `chatSeq` orders *committed server history* and deduplicates `POST` vs WebSocket arrivals.
7. **How do you enforce 5 attempts per 10 seconds across concurrent requests?** `chat_rate_limit_state` uses a row-level lock (`FOR UPDATE`) in a short PostgreSQL transaction before moderation, serializing concurrent bursts per user across matches.
8. **Why does Gemini run outside a PostgreSQL transaction?** Holding a pool connection or row lock during a 1–5s external HTTPS call would exhaust `pg` connections and risk stalling the 2.5s cricket simulator.
9. **What happens when Gemini is unavailable?** The service fails closed with HTTP `503 CHAT_MODERATION_UNAVAILABLE`, storing nothing, broadcasting nothing, and letting the fan retry safely.
10. **Why `422` for blocked content vs `503` for provider failure?** `422` communicates a policy rejection the user can edit; `503` avoids falsely accusing the user during an upstream outage.
11. **Can user-authored messages create genuine Cricket Moment Cards?** No — `ChatMomentCard` items are derived exclusively from trusted `PublicBall` deliveries (`state.feedDeliveries`); user text always renders as plain React text.
12. **How do you preserve a delivery reference when another ball arrives?** `createDeliveryReference` captures an immutable `DeliveryReactionSnapshot` in React state, and `deriveContextualSuggestions` reads `selectedReference` before `latestBall`.
13. **How do you prevent a slow chat consumer from affecting healthy fans?** `WsHub` bounds per-socket `ws.bufferedAmount` (`maxBufferedBytes`) and closes overwhelmed sockets (`4008`) without blocking the shared dispatcher.
14. **How did you verify scoreboard latency under chat traffic?** `run-session-44-load.ts` measured 50 simultaneous clients across 20 balls and 100 chat messages: ball `p95=12.37ms`, `max=14.26ms`, `0` samples `>=1000ms`.
15. **What breaks first at 100,000 connected fans?** Single-process WebSocket memory/sockets and in-process notifications; scaling requires multiple WS gateway instances behind Redis Pub/Sub wake-ups, PostgreSQL read replicas or partitioned replay, and distributed rate-limit/moderation quotas.
