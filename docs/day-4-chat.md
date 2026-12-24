# Day 4 — Fan Chat, Rate Limiting & Real AI Moderation

> **Status Note**: Sessions 4.1A (chat database, REST API, rate limiting), 4.1B (Gemini provider, AI moderation, concurrency/timeout protection), 4.2 (realtime WebSocket fan chat, opt-in `updates=chat`, independent replay/live handoff, gap/reset handling), 4.3A (Fan Chat UI, Live preview, shared WebSocket integration, race-free hydration, moderation/rate-limit UX), and 4.3B (Cricket Moment Cards, presentation-only mixed timeline, delivery references, contextual suggestions, Match Pulse, and bundle code-splitting) are implemented locally.

---

## 1. Architecture & Moderation Pipeline

```text
POST /api/matches/:id/chat (Bearer JWT)
  1. Authenticate + Zod strict validation (<= 300 Unicode code points)
  2. Match exists check (read-only)
  3. Completed clientMessageId idempotency check (200 replay / 409 conflict)
  4. PostgreSQL rolling rate-limit TX (5 attempts / 10s per user across matches)
     └── COMMIT before moderation (429 + Retry-After if exceeded; no AI call)
  5. AI Moderation Pipeline (outside any PostgreSQL transaction/connection)
     ├── Deterministic safety check (unmistakable severe abuse/threats/scams)
     ├── Cooldown check (bounded backoff on provider 429)
     ├── Process-local concurrency guard (AI_MODERATION_MAX_CONCURRENCY, default 5)
     └── Gemini REST generateContent (HTTPS, x-goog-api-key header, timeout 8000ms)
         └── Strict Zod validation of {"classification": "<enum>"}
  6. Short insert TX (match_chat_state FOR UPDATE -> chat_seq -> INSERT chat_messages)
  7. Post-commit chatService.onMessageCommitted()
```

---

## 2. Gemini Provider & Configuration

- **Provider**: Google Gemini REST API (`https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`).
- **Default Model**: `gemini-3.5-flash-lite` (current generally available low-latency model supporting `responseMimeType: "application/json"` and `responseJsonSchema`; `gemini-2.5-flash-lite` returned 404 `no longer available to new users`). Configurable via `AI_MODERATION_MODEL` (strictly validated against `/^[a-z0-9][a-z0-9.-]{1,63}$/i`).
- **Environment Variables** (in `.env`, ignored by `.gitignore`):
  - `AI_PROVIDER=gemini` (`gemini` | `disabled`)
  - `GEMINI_API_KEY=` (server-side only, passed via `x-goog-api-key` header)
  - `AI_MODERATION_MODEL=gemini-3.5-flash-lite`
  - `AI_MODERATION_TIMEOUT_MS=8000` (`500..10000`)
  - `AI_MODERATION_MAX_CONCURRENCY=5` (`1..20`, process-local)
- **Missing-Credential Behavior**: The API starts normally, `/api/health`, scoreboard, predictions, leaderboard, and `GET /chat` all work; `POST /chat` fails closed with `503 CHAT_MODERATION_UNAVAILABLE`.

---

## 3. Moderation Policy, Multilingual Support & Safety

- **Allowed**: English, Devanagari Hindi, Hinglish, emoji, friendly banter, sporting criticism, and cricket metaphors (`"killer delivery"`, `"attack the stumps"`, `"smash it for six"`, `"dead ball"`).
- **Blocked (`422 CHAT_MESSAGE_BLOCKED`)**: Targeted personal abuse/slurs (English, Hindi, Hinglish, or obfuscated), hate speech, credible threats, sexual harassment, credential scams, and malicious spam.
- **Prompt-Injection Controls**: Trusted instructions reside in `systemInstruction`; candidate fan text is isolated in `contents[0].parts[0].text` (`role: "user"`) and treated as untrusted data. Only a strict JSON enum (`safe | harassment | hate | threat | sexual_harassment | severe_abuse | scam | spam`) is accepted via `z.strictObject`.
- **Fail-Closed Policy**: Any timeout, network error, 429, 5xx, invalid JSON, unknown enum, or concurrency saturation returns `{ status: 'unavailable' }` (`503 CHAT_MODERATION_UNAVAILABLE`), never persisting unverified messages and never falsely accusing the user (`422`).
- **Privacy & Quota**: Only the candidate message and moderation instruction are transmitted (no user IDs, names, emails, JWTs, or match history). Note that free-tier Gemini API usage may be subject to Google's published Gemini API data-use terms; future UI will disclose external AI moderation on public chat.

---

## 4. Safe Local Setup & Verification Commands

1. Create a key in Google AI Studio and place it in your local Git-ignored `.env`:
   ```env
   GEMINI_API_KEY=
   ```
2. Run automated provider + integration tests (mocked fetch + real `krikbuzz_test` PostgreSQL):
   ```bash
   TEST_DATABASE_URL="${TEST_DATABASE_URL:?Set an isolated local test database URL ending in _test}" \
     npx --workspace=@krikbuzz/api vitest run tests/ai tests/chat
   ```

---

### Live provider check

From the repository root, run this command only when you intend to use provider quota.

```bash
node --env-file-if-exists=.env --import tsx apps/api/tests/ai/verify-moderation.ts --live
```

This check submits up to six synthetic messages sequentially and stops on the first provider outage. It uses the same model, policy and timeout as the application. It never reads chat history or writes to a database. A local rule hit cannot count as a Gemini success. The regular test suite mocks provider calls, including tests that exercise the default Express configuration against PostgreSQL.

Only a single completed candidate with final text and a valid classification can approve a message. A provider 429 starts a process-local cooldown of up to 60 seconds. The fan receives 503 during this outage. A fan exceeding the separate PostgreSQL limit receives 429.

### Local verification on 22 December 2026

The initial 5-second deadline timed out on a safe English message. A diagnostic run with a 10-second ceiling classified all six synthetic cases as expected in 885–4,804 ms. English, Hindi, Hinglish and cricket metaphors passed. Targeted abuse and abuse with embedded instructions were blocked. These examples are a smoke test, not an accuracy estimate.

The configured deadline is now 8 seconds. With that deadline, the Express endpoint and a disposable PostgreSQL database returned 201 for a safe message (2,753 ms), 200 for its idempotent retry (12 ms, no additional Gemini request), and 422 for targeted abuse (2,614 ms). Only the safe message appeared in storage and public history. Both fresh messages went to Gemini. This verifies local integration only.

## 5. Interview Walkthrough Q&A (Summary)

1. **Why Gemini?** Low-latency `gemini-3.5-flash-lite` supports strict JSON schema output, Hindi/Hinglish understanding, and simple HTTPS REST integration with header auth.
2. **Why an LLM instead of a profanity blacklist?** Blacklists miss Hinglish/obfuscated abuse and falsely block cricket metaphors like `"killer delivery"` or `"attack the stumps"`.
3. **Why combine deterministic checks + AI?** Deterministic rules reject unmistakable severe abuse/scams in <1ms without spending API quota, while ambiguous/contextual text goes to Gemini.
4. **Why separate `systemInstruction` and `user` content + strict Zod?** Defense-in-depth against prompt injection: candidate text cannot alter the schema, and non-conforming JSON fails closed (`503`).
5. **Why `422` vs `503` vs `429`?** `422` = confirmed policy violation; `503` = moderation service unavailable (fail-closed without blaming the user); `429` = fan exceeded 5 attempts/10s (short-circuited before AI).
6. **Why no DB transaction during AI moderation?** Holding a PostgreSQL connection or `FOR UPDATE` lock during a 3.5s external HTTP call would exhaust the pool and risk stalling the 2.5s cricket simulator.
7. **How is the API key protected?** Loaded only server-side via `env.ts`, sent only in `x-goog-api-key` header (never URL query strings), redacted in Pino logs, and never exposed to `apps/web` or `VITE_*`.
8. **What changes at 100,000 fans?** Per-process concurrency guards would be paired with distributed quota/circuit-breaker state in Redis and async moderation queues if needed, while keeping the fail-closed contract.

---

## 6. Session 4.2 — Realtime WebSocket Fan Chat & Ordered Reconnect

### 6.1 Shared Service Wiring & Single `/ws` Endpoint

- `apps/api/src/server.ts` instantiates a single `ChatService` via `createConfiguredChatService({ config, pool, logger })` and passes it to both `createApp` (REST routes) and `createWsHub` (WebSocket hub).
- `apps/api/src/app.ts` uses `createConfiguredChatService` as its standalone fallback when `chatService` is not injected.
- One `/ws` endpoint serves ball deliveries, prediction updates, and fan chat without opening separate sockets per feature.

### 6.2 Strict Query Validation (`ws.validation.ts`)

`parseWsUpgradeRequest` preserves backward compatibility while adding strict opt-in chat subscriptions:

- `matchId` (required): must exist in `matches`, else HTTP `404`.
- `since` (optional): non-negative safe integer (`0` = full ball replay; omitted = live edge).
- `updates` (optional): comma-separated unique subset of `predictions` and `chat` (e.g. `updates=chat`, `updates=predictions,chat`, `updates=chat,predictions`, including URL-encoded commas `%2C`). Duplicate values, empty tokens, unknown values, or repeated `updates=` parameters return HTTP `400`.
- `chatSince` (optional): non-negative safe integer (`0` = full chat replay; omitted = live edge). **Rejected with HTTP `400`** unless `chat` is included in `updates`. Repeated `chatSince=` or negative/non-integer/unsafe values return HTTP `400`.

### 6.3 Independent Replay-to-Live State Machine (`ws.hub.ts`)

Each subscribed socket owns an independent `ChatConnectionState`:

```ts
interface ChatConnectionState {
  cursor: number;
  phase: 'replaying' | 'live';
  replayPendingNotify: boolean;
}
```

- **Omitted `chatSince`**: initialized at PostgreSQL's `last_chat_seq` (`getChatHighWaterSeq`), `phase: 'live'`.
- **Explicit `chatSince` > high-water**: emits `{ type: 'chat_reset', matchId, reason: 'CURSOR_AHEAD', latestChatSeq: highWater }` without closing the cricket connection, resets `cursor = highWater`, and enters `phase: 'live'`.
- **Explicit `chatSince` < high-water**: starts in `phase: 'replaying'` and pumps bounded batches (`chatReplayBatchSize`, default `50`) using `readChatMessagesInRange(pool, { matchId, afterSeq, throughSeq, limit })` while releasing PostgreSQL connections between batches.
- **Handoff** — Replay checks the database high-water mark again after each pass. A wake-up during that check forces another pass. Once caught up, the socket switches to live delivery and wakes the dispatcher.
- **Deleted messages** — A short final batch means the range was scanned. Advance to its upper bound even if deleted rows left gaps.
- **Shared live dispatcher & reconciliation**: All `live` chat sockets on a match share one `runChatDispatch` query (`readChatMessagesInRange` from `min(live cursors)` to `highWater`), coalescing concurrent wake-ups (`notifyChatMatch`). A shared `reconcileTimer` (default `5000ms`) wakes both ball and chat dispatchers for active matches so missed post-commit callbacks recover automatically.
- **Backpressure** — Replay waits up to two seconds for the next frame to fit. Chat replay uses 75% of the 1 MiB socket limit to leave space for balls. A timeout or live buffer overflow closes only the slow socket with code 4008.
- **Graceful shutdown**: `wsHub.stop()` unsubscribes both `simulatorService` and `chatService` listeners, clears timers, and closes sockets cleanly before `pool.end()`.

### 6.4 WebSocket Chat Frames (`ws.types.ts`)

```json
{
  "type": "chat_message",
  "matchId": "demo",
  "chatSeq": 42,
  "message": {
    "id": "...",
    "matchId": "demo",
    "chatSeq": 42,
    "author": { "id": "...", "name": "Aarav" },
    "text": "What a shot!",
    "createdAt": "2026-12-22T..."
  }
}
```

```json
{
  "type": "chat_reset",
  "matchId": "demo",
  "reason": "CURSOR_AHEAD",
  "latestChatSeq": 18
}
```

---

## 7. Session 4.2 local verification

Run from the repository root with TEST_DATABASE_URL pointing to a disposable local PostgreSQL database ending in _test. The test helper resets data. Run these commands sequentially.

```sh
npm exec -w @krikbuzz/api -- vitest run tests/ws tests/chat tests/ai tests/predictions tests/leaderboard tests/simulator
node --import tsx apps/api/tests/ws/run-mixed-smoke.ts
```

The regression run passed 97 tests in 14 files. The backlog test paused replay after 500 of 2,000 messages, committed another five messages and a ball, and verified all 2,005 messages in order. Both the steady and replaying sockets received the ball during the pause.

The mixed test used 50 local clients, including 15 ball-only, 10 with predictions, 10 with chat and 15 with both. Moderation used an injected test double. These are loopback measurements from one run.

| Stream | Steady recipients | Received / expected | Live p95 | Live max |
| --- | ---: | ---: | ---: | ---: |
| Balls | 49 | 588 / 588 | 11.43 ms | 12.42 ms |
| Chat | 24 | 600 / 600 | 23.41 ms | 38.66 ms |

- Twelve balls completed two overs. Chat accepted 25 messages, blocked one and rate-limited two. No missing, duplicate or out-of-order frames were observed.
- One combined client disconnected at ball 4 and chat 18. Recovery took 16 ms for three missed balls and six missed messages. The test captures the committed sequence bounds before reconnect and checks subsequent live traffic separately.
- Prediction updates reached 24 steady subscribers with no unexpected recipients. Three fans appeared on the leaderboard.

---

## 8. Session 4.3A Frontend Handoff

- **Socket URL**: Connect with `updates=predictions,chat` (and `chatSince=<lastAppliedChatSeq>` on reconnect after initial `GET /api/matches/:id/chat` hydration).
- **Cursor separation**: Maintain `chatCursor` separately from `ballSeq`. Never advance `chatCursor` from ball frames or `ballSeq` from `chat_message` frames.
- **Reset handling** — On `chat_reset`, discard stale chat state, use `frame.latestChatSeq` as the new baseline and refresh history via REST. Merge concurrent live messages by sequence without moving the cursor backwards.
- **Optimistic UI**: Generate a UUID `clientMessageId` per user send so retries after network drops are idempotent (`200` replay) and do not duplicate messages.

---

## 9. Session 4.2 Interview Walkthrough Q&A (30 Questions)

1. **Why share one `/ws` connection instead of opening a second WebSocket for chat?** One connection shares the handshake, heartbeat and reconnect logic across streams.
2. **Why make chat opt-in via `updates=chat`?** Existing ball-only and prediction-only clients do not receive unexpected `chat_message` traffic or pay serialization/bandwidth costs.
3. **Why keep `since` (balls) and `chatSince` (chat) as separate cursors?** Cricket deliveries and chat messages advance independently; coupling them to one sequence would force artificial gaps or cross-table locks.
4. **Why is `chatSince` rejected when `updates` omits `chat`?** Fail-fast validation catches client protocol bugs immediately with HTTP `400` rather than silently ignoring a requested replay.
5. **What happens if `chatSince` is omitted on connect?** The hub reads `last_chat_seq` (`getChatHighWaterSeq`) and starts at the live edge, matching `since` behavior for balls.
6. **How do you prevent a client from missing messages committed while `chatSince=0` replay is in flight?** The socket stays in `phase: 'replaying'`, sets `replayPendingNotify = true` on any post-commit wake-up, and loops until `cursor >= highWater` with no pending notifications before switching to `live`.
7. **How do you prevent replay and live writes from interleaving out of order?** Only one state machine owns `chat.cursor` per socket; live dispatch skips sockets whose `chat.phase === 'replaying'`.
8. **Why release PostgreSQL connections between replay batches?** Holding one pool client per reconnecting fan across 20+ batches would exhaust the connection pool during a thundering-herd reconnect.
9. **How are deleted-message sequence gaps handled during replay and live dispatch?** `chat_seq` is monotonic and never reused. Deleted rows are absent from range reads, and `cursor` advances to the queried `throughSeq` when fewer than `limit` rows return, avoiding stuck cursors.
10. **What does `chat_reset` (`CURSOR_AHEAD`) mean?** The client's `chatSince` exceeds PostgreSQL's `last_chat_seq` (e.g., DB reset or stale client state). The hub emits `chat_reset`, resets `cursor` to `highWater`, and keeps the cricket stream open.
11. **Why not close the whole WebSocket on `CURSOR_AHEAD` for chat?** A chat cursor mismatch shouldn't interrupt live ball-by-ball scoreboard updates.
12. **Why is `chat_messages.chat_seq` allocated on `match_chat_state` instead of `matches`?** Updating `matches` would contend with the simulator's `FOR UPDATE` lock on `matches` every 2.5 seconds.
13. **Why does Test D pause `beforeInsertCommitHook` and observe `GET /chat`?** To prove PostgreSQL `READ COMMITTED` / `REPEATABLE READ` isolation hides uncommitted messages from both REST and WebSocket subscribers until `COMMIT`.
14. **Why does `chatService.sendMessage` notify listeners only after `withTransaction` resolves?** Notifying before `COMMIT` would risk broadcasting messages that later roll back, or waking dispatchers before `readChatMessagesInRange` can see the row.
15. **What if an in-process post-commit notification is dropped or missed?** `reconcileTimer` periodically wakes `runChatDispatch` for matches with connected chat subscribers, repairing missed notifications from PostgreSQL.
16. **How does the hub avoid N+1 database queries for 1,000 live chat subscribers?** `runChatDispatch` computes `min(cursor)` across all `live` chat sockets on that match, reads a shared high-water mark and one range per batch, and fans out the resulting frames in memory.
17. **What happens if a single chat client has a slow network and fills its TCP send buffer?** `trySendImmediate` checks `ws.bufferedAmount` against `maxBufferedBytes` and terminates/closes (`4008`) only the slow client so healthy clients and the simulator stay unaffected.
18. **Why does `trySendImmediate` allow a single frame when `ws.bufferedAmount === 0` even if the frame exceeds a tiny test `maxBufferedBytes`?** So a single normal frame isn't rejected on an empty buffer, while any second queued frame when `currentBuffered > 0` triggers backpressure.
19. **Why share one `ChatService` instance in `server.ts`?** So `POST /api/matches/:id/chat` in Express triggers the exact `onMessageCommitted` listener registered by `WsHub`.
20. **How are `422` blocked and `429` rate-limited chat attempts prevented from hitting WebSockets?** Both throw `AppError` before `insertAcceptedMessageInTransaction` and `notifyListeners`.
21. **Why do `200` idempotent retries emit zero WebSocket frames?** Fast-path and `23505` conflict recovery return early with `idempotentReplay: true` before `notifyListeners`.
22. **How are `ball` and `chat_message` frames distinguished by clients?** Every frame has a top-level `type` discriminant (`"ball"`, `"prediction_update"`, `"over_started"`, `"chat_message"`, `"chat_reset"`).
23. **Why does `WsChatMessageFrame` include top-level `matchId` and `chatSeq`?** Clients can route and deduplicate frames without deep-inspecting nested DTOs.
24. **How is graceful shutdown handled for chat WebSockets?** `wsHub.stop()` unsubscribes `chatService` listeners, clears heartbeat/reconcile timers, closes upgraded sockets, and resolves before `pool.end()`.
25. **Why keep `reconcileIntervalMs` configurable in `WsHubOptions`?** Production uses a low-frequency 5s safety net while integration tests can set 80ms to verify missed-notification recovery deterministically.
26. **What happens if a fan sends a message right as a match cycle ends?** Chat sequences are match-scoped (`match_chat_state.match_id`), so chat continues seamlessly across match cycles without resetting `chatSeq`.
27. **Why use `clientMessageId` idempotency on REST `POST` instead of sending chat over WebSocket?** REST `POST` cleanly integrates with existing JWT auth, Zod validation, `429 Retry-After` headers, `422`/`503` HTTP status codes, and Express rate limiting.
28. **How would this scale horizontally across multiple Node instances?** Replace the in-process `chatService.onMessageCommitted` wake-up with Redis Pub/Sub (`chat:notify:<matchId>`) as a wake-up signal while keeping PostgreSQL as the source of truth for replay and ordering.
29. **Why not use Redis Streams as the primary chat store right now?** PostgreSQL already provides transactional sequence allocation, foreign keys, `clientMessageId` uniqueness, and single-store durability without adding operational complexity in Day 4.
30. **Can cricket continue while a fan catches up on chat?** The backlog test verifies that a ball arrives while chat replay is paused, then checks all 2,005 chat sequences in order.

---

## 10. Session 4.3A — Frontend Fan Chat Architecture & Integration

```text
                    Match Centre (HomePage)
                              |
                Shared WebSocket (useLiveMatch)
                              |
           +------------------+------------------+
           |                  |                  |
         Balls           Predictions            Chat
           |                  |                  |
      Scoreboard         Leaderboard        useFanChat
                                                 |
                                       +---------+---------+
                                       |                   |
                                  ChatPreview         FanChatPanel
```

```text
Composer -> Authenticated REST POST -> Rate Limit (429) -> AI Moderation (422/503)
         -> PostgreSQL Commit -> WebSocket Broadcast -> Canonical Accepted Message
```

### 10.1 Key Frontend Design Decisions

- **Single Shared Socket (`useLiveMatch.ts`, `matchSocket.ts`)**: `HomePage` subscribes with `updates=predictions,chat` and passes `getChatSince`, `onChatMessage`, and `onChatReset` via refs so typing, tab switches, theme changes, or unread updates never reconnect the WebSocket.
- **Race-Free Hydration (`useFanChat.ts`, `fanChatReducer.ts`)**:
  - Initial `GET /api/matches/:id/chat?limit=30` runs independently of the cricket socket.
  - WebSocket `chat_message` frames arriving before hydration completes are buffered in `pendingBuffer` and merged chronologically by `(id, chatSeq)` when hydration resolves.
  - When a socket opens without a chat cursor, reconcile from the initial snapshot through the first catch-up page’s high-water mark, even if no new frames arrive. Keep the earlier cursor for reconnects until all pages succeed.
  - `epoch` increments on match change and `chat_reset` (`latestChatSeq`) so stale in-flight requests cannot overwrite newer state.
- **Idempotency & Private Pending State (`ChatComposer.tsx`)**:
  - Each logical send generates `crypto.randomUUID()`. Unconfirmed network/timeout/503 retries reuse the same `clientMessageId`; editing the draft generates a fresh UUID.
  - `POST` and `chat_message` WS arrivals deduplicate by canonical `(id, chatSeq)`. `APPLY_POST_MESSAGE` never advances `safeRecoveryCursor` past unseen earlier messages.
- **Rate Limit, Moderation & Accessibility**:
  - `ApiError` parses `Retry-After` headers; `429` drives a wall-clock deadline countdown (`rateLimitSecondsLeft`).
  - `422` shows calm inline feedback without publishing; `503` offers retry without implying abuse.
  - Untrusted message text renders strictly as React text with `dir="auto"` and `unicode-bidi: isolate` (no `dangerouslySetInnerHTML`, no auto-linked URLs).
  - Unread badge updates only for other users' live messages when the chat tab is inactive, hidden, or scrolled up; older pagination anchors `scrollTop` by `scrollHeight` delta.

### 10.2 Session 4.3A Verification & Known Limitations

- **Frontend Unit/Reducer Tests (`npm run test --workspace=@krikbuzz/web`)**: **5 test files, 73/73 passed** (including 30 tests in `tests/chat.test.ts`).
- **Reconnect check** — A local WebSocket interruption after chat 6 recovered messages 7–9 in order. Message 10 arrived live and the unsent draft survived.
- **Earlier browser QA (`http://127.0.0.1:3100` against `krikbuzz_test` + local mock moderator)**:
  - Verified Desktop (`1440x900`) and Mobile (`390x844`, `320x568`) in Dark and Light themes with zero horizontal overflow and zero console errors.
  - Verified guest read-only flow, signup redirect (`?next=/%3Ftab%3Dchat`), quick reactions, Hindi/emoji rendering, `422` moderation block, `429` countdown, two-user realtime delivery, Live tab `ChatPreview` updates, and unread badge increment/clear.
- **Limitations**: Local browser QA used a deterministic mock moderator (`"abusive"` -> `422`) to avoid spending Gemini quota; `503` and `chat_reset` UI paths are covered by unit/reducer tests and backend WS tests rather than live fault injection in the browser.

---

## 11. Session 4.3A Interview Walkthrough Q&A

1. **Why share one WebSocket?** Avoids duplicate connections/heartbeats while `updates=predictions,chat` keeps ball, prediction, and chat streams independent.
2. **Why REST POST to send and WebSocket to receive?** REST cleanly handles JWT auth, Zod validation, `429 Retry-After`, `422` moderation, and `503` fail-closed responses; WS fans out committed messages only.
3. **Why separate `since` and `chatSince`?** Ball sequences and chat sequences advance independently; decoupling prevents cross-feature locks or gaps.
4. **What happens on network loss?** `useLiveMatch` reconnects with `?since=<ballSeq>&updates=predictions,chat&chatSince=<safeChatCursor>`, recovering missed balls and chat independently while preserving drafts.
5. **How do you prevent history hydration from losing live messages?** WS frames arriving during `INITIAL_LOAD` buffer in `pendingBuffer`, and bounded `since=` catch-up closes any gap before finalizing `safeRecoveryCursor`.
6. **Why a separate `safeRecoveryCursor`?** A single `POST` response (`seq 7`) can resolve before an earlier fan's `seq 6` arrives via WS; `safeRecoveryCursor` only advances from ordered WS or contiguous REST catch-up.
7. **How are deleted-message sequence gaps handled?** The reducer sorts by `chatSeq` without assuming `next === prev + 1`, and never re-fetches on legitimate gaps.
8. **What if WS arrives before `POST` resolves (or vice versa)?** Both funnel into `mergeChatMessagesChronologically`, deduplicating by canonical `(id, chatSeq)`.
9. **How do retries avoid duplicate messages?** `clientMessageId` (UUID) is preserved across unchanged network/`503` retries so the server returns `200` idempotent replay.
10. **Why is `clientMessageId` per logical submission?** Editing a failed draft clears `retryCandidateRef` so the modified message gets a new UUID instead of colliding (`409`).
11. **Why are pending messages private?** Unmoderated text must never appear in shared timelines or previews before Gemini approves and PostgreSQL commits it.
12. **Difference between `422` and `503`?** `422` = confirmed policy violation; `503` = moderation unavailable (fail-closed without blaming the fan, with retry).
13. **How does the rolling rate limit affect UI?** `429` reads `Retry-After`, disables sending against a wall-clock deadline (`Date.now() + delay`), and preserves the draft.
14. **How do you prevent XSS in chat?** Message text and names render purely as React text nodes with `dir="auto"` isolation — no `dangerouslySetInnerHTML`, Markdown, or auto-links.
15. **Why does `chat_reset` preserve the scoreboard?** `onChatReset` only increments chat `epoch` and re-hydrates chat; it never touches `liveMatchReducer`.
16. **How is scroll position preserved when loading older history?** `ChatMessageList` captures `scrollHeight` before prepending and adjusts `scrollTop += newScrollHeight - prevScrollHeight` in `useLayoutEffect`.
17. **How does unread count avoid double-counting?** Only `APPLY_WS_MESSAGE` increments `unreadCount` when `msg.chatSeq > (safeRecoveryCursor ?? 0)`, `!isChatVisible`, and `author.id !== currentUserId`.
18. **What happens at match cycle rollover?** Chat is match-scoped (`match_chat_state`), so chat history and `chatSeq` continue uninterrupted across cycles.
19. **What happens on account switch / sign-out?** `useFanChat` watches `currentUserId` and clears private `draft`, `pendingSubmission`, `retryCandidateRef`, and `rateLimitDeadlineMs`.
20. **What becomes expensive at 100,000 concurrent fans?** Fan-out across multiple Node instances (solved later with Redis Pub/Sub wake-ups) and DOM size on very long sessions (mitigated by `MAX_WINDOW_CHAT_MESSAGES = 500` when near bottom).

---

## 12. Session 4.3B — Cricket-Specific Fan Chat, Moments & Bundle Optimization

```text
                 Existing Shared WebSocket
                            |
             +--------------+--------------+
             |                             |
         Ball frames                  Chat frames
             |                             |
       Live match state                Fan chat state
             |                             |
       Cricket moments               Accepted messages
             |                             |
             +--------------+--------------+
                            |
                  Derived visual timeline
                            |
                    Fan Chat interface
```

```text
Composer -> Selected delivery + editable fan text -> Unicode validation (300 code points)
         -> Authenticated REST POST -> Rate Limit (429) -> AI Moderation (422/503)
         -> PostgreSQL commit -> WebSocket broadcast -> Canonical accepted message
```

### 12.1 Key Session 4.3B Additions & Hardening

- **Cricket Moment Cards (`chatMoments.ts`, `ChatMomentCard.tsx`)**: Purely derived from `state.feedDeliveries` for `activeCycleId` (`match_complete > innings_complete > wicket > team_milestone > six > four > over_complete`). Enforces `boundary === 4 | 6`, `isWicket && !isFreeHit`, `isOverProvablyComplete` (contiguous `seq` + contiguous predecessor proving no dropped leading wide/no-ball), `runsBefore = scoreAfter.runs - totalRuns` for milestones, `resolveDeliveryBattingTeam`, and deterministic IDs (`moment:<matchId>:<cycleId>:<ballSeq>:<kind>`).
- **Presentation-Only Mixed Timeline (`chatTimeline.ts`, `ChatMessageList.tsx`)**: Keeps `chatSeq` and `ballSeq` strictly independent; interleaves bounded recent moments by `createdAt`, collapses consecutive moments to the latest event (`+N earlier`), uses `ResizeObserver` + `[data-chat-seq]` anchor preservation, places `"Jump to latest"` in a non-overlapping bar above the composer, and suppresses replay entrance animations/coalesces announcements on reconnect.
- **Delivery References & Immutable Snapshots (`chatDeliveryReference.ts`, `useFanChat.ts`)**: Captures a stable ball snapshot (`[C<cycle> · <TEAM> · <LABEL> · <OUTCOME>]` + `deliverySnapshot`) as a structured reference. `ChatSubmissionSnapshot` restores `originalDraft` + structured `selectedReference` on `422`/`429`/`503`/`409` without flattening prefixes, and disables ordinary send while `pendingSubmission.status === 'uncertain'`.
- **Authoritative Contextual Suggestions (`chatSuggestions.ts`, `ChatComposer.tsx`)**: Derives suggestions strictly from `selectedReference.deliverySnapshot` first, then `latestBall`, then generic cricket fallbacks (so `"Match reactions"` never disappears), with `relatedTarget` focus containment and cursor-aware `insertSuggestionAtCursor`.
- **Advanced Match Pulse & Mobile Toolbar (`ChatMatchPulse.tsx`, `ChatComposer.tsx`)**: Adds `TeamFlag`, CRR/RRR, clamped chase progress bar, `CurrentOverStrip`, pure-CSS `Recent overs` mini bar chart (with `W` wicket markers), and mobile latest-ball button (`lg:hidden`).
- **Bundle Code Splitting (`App.tsx`, `HomePage.tsx`)**: Lazy-loads `AccountPage`, `AdminPage`, `LoginPage`, `SignupPage`, `NotFoundPage`, `FullScorecard`, `PredictionsPanel`, `LeaderboardPanel`, and `FanChatPanel` while keeping `HomePage`, `useLiveMatch`, and `useFanChat` eager. Main entry chunk dropped from `540.11 kB` (`148.68 kB` gzip) to `447.79 kB` (`132.25 kB` gzip), eliminating Vite's `>500 kB` warning.

---

## 13. Session 4.3B Interview Walkthrough Q&A

1. **Why are cricket moments derived on the frontend?** `PublicBall` deliveries already stream to the browser; deriving presentation moments avoids duplicating data in PostgreSQL or coupling chat sequences to ball sequences.
2. **Why are there two separate sequence numbers?** Deliveries and fan messages commit independently; separate monotonic sequences (`seq` and `chatSeq`) prevent cross-table `FOR UPDATE` lock contention.
3. **Can `chatSeq` be compared with ball `seq`?** No — they belong to separate domains and are never compared numerically.
4. **How do you place a wicket between fan messages?** `mergeChatTimeline` interleaves the two already-ordered streams by server `createdAt` timestamp without ever reordering messages or moments within their own stream.
5. **What happens if server timestamps are identical?** Deterministic tie-breaking (`momMs <= msgMs`) places the cricket moment before the message consistently.
6. **How do you prevent duplicate cricket moments?** `deriveCricketMoments` deduplicates deliveries by `seq` and assigns deterministic IDs (`moment:<matchId>:<cycleId>:<ballSeq>:<kind>`).
7. **Why does a cricket moment not count as an unread message?** `unreadCount` is incremented solely by `APPLY_WS_MESSAGE` for other fans' accepted chat messages.
8. **Why does a delivery reference use plain text?** Preserves the strict `{ text, clientMessageId }` REST contract without adding a new migration or reply endpoint.
9. **Can users forge a system moment by typing `[IND · 12.4 · SIX]`?** No — user text always renders as an ordinary `ChatMessage` bubble; only `state.feedDeliveries` produces `ChatMomentCard` separators.
10. **How is delivery context included in AI moderation?** The composed prefix + fan text is validated and sent together in `POST /chat`, so Gemini moderates the complete message.
11. **What happens when another ball arrives during composition?** `selectedReference` stores a snapshot, so newer deliveries never overwrite the selected ball.
12. **How is the original idempotency key preserved?** Unchanged retries reuse `retryCandidateRef.current.clientMessageId`; editing the draft clears it so a modified message gets a fresh UUID.
13. **What happens if a user reconnects after several wickets?** `lastAnimatedSeq` is `null` on initial load and reconnect replay, preventing replay animation storms.
14. **How do you keep the user's reading position stable?** `ChatMessageList` anchors on the first visible `[data-chat-seq]` element's viewport `top` before prepending older history.
15. **How do you prevent the scoreboard from scrolling the page?** All chat scrolling happens inside `ChatMessageList`'s `overflow-y-auto` container (`overscroll-contain`), and `CurrentOverStrip` scrolls horizontally only within its strip.
16. **How do you prevent unnecessary message rerenders?** `ChatMessage` and `ChatMomentCard` are wrapped in `React.memo`, and `moments`/`timeline` are memoized via `useMemo`.
17. **Why choose CSS/SVG instead of a chart library?** Zero extra bundle weight or dependencies for a 5-bar `Recent overs` trend and boundary-arc motif.
18. **What trade-offs exist in the bounded timeline?** `MAX_WINDOW_CHAT_MESSAGES = 500` caps DOM size during live following while `Load earlier messages` fetches older history on demand.
19. **How did you reduce the frontend bundle size?** Route-level and tab-level `React.lazy` + `Suspense` reduced the initial JS entry from `540.11 kB` to `445.69 kB` (`131.47 kB` gzip).
20. **What would need to change for 100,000 concurrent fans?** Redis Pub/Sub for multi-instance WebSocket fan-out wake-ups and distributed rate-limit/moderation circuit breakers, while keeping PostgreSQL as the replay source of truth.
