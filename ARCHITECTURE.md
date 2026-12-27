# Krikbuzz Live architecture

[Live demo](https://krikbuzz-api-production.up.railway.app) · [Setup and API](README.md) · [Database](docs/database.md) · [Walkthrough](docs/assessment-walkthrough.md)

A single Node.js process serves the React application, REST API and WebSocket hub. PostgreSQL stores the authoritative match state and ordered delivery history. A slow AI request can delay commentary while scores continue to advance.

```mermaid
flowchart LR
  UI["React client"] <-->|HTTPS| API["Express API"]
  UI <-->|WebSocket| Hub["Match hub"]
  Timer["Simulator scheduler"] --> Engine["Cricket engine"]
  Engine -->|Atomic write| DB[(PostgreSQL)]
  Engine -->|After commit| Hub
  API <-->|Queries and commands| DB
  DB -->|Replay and gap recovery| Hub
  DB <-->|Claim jobs and persist results| Worker["Commentary and summary workers"]
  Worker -->|Updates| Hub
  Worker <-->|Phrase selection| Granite["Cloudflare Granite"]
  Worker <-->|Highlights| Gemini["Gemini"]
  API <-->|Moderation and question interpretation| Gemini
```

## Data model

The [database guide](docs/database.md) covers the schema. Three identifiers explain how the looping demo stays consistent.

- **Match and sequence.** `matches.last_seq` identifies the latest committed delivery. A ball belongs to a match and has a sequence that continues across innings and demo restarts. Two wides can have the same displayed ball number, so replay uses the sequence.
- **Cycle, innings and over.** Each simulated contest has its own cycle. Predictions include this scope and the fan ID so a pick for over 4 cannot settle against over 4 of the next contest.
- **User identity.** A bearer token identifies a stored user. Chat authorship, predictions and personal achievements use that identity. A player in the simulated scorecard has a separate player ID.

## Engineering trade-offs

| Decision | Benefit | Cost and mitigation |
| --- | --- | --- |
| Keep a runtime snapshot and an ordered ball history | The scoreboard can load current state quickly while reconnecting fans recover individual deliveries. | Both representations must agree, so one transaction updates them. History grows continuously. Monitor volume usage and test any archive against full replay before retiring rows. |
| Run one WebSocket hub | One process can share a match read across many viewers without a broker. | A restart disconnects every viewer. Clients resume from their cursors. Scaling to multiple hubs requires cross-instance notifications. |
| Publish scores before commentary | Model latency cannot hold up delivery publication. | A line can arrive after the next ball. The client associates it with the original delivery and tracks a separate commentary cursor. |
| Constrain AI to verified facts | Phrase selection and validated question plans keep scoring arithmetic on the server. | Language can repeat and some questions cannot be answered. The UI labels fallback commentary and unsupported questions receive a refusal or clarification. |
| Require moderation before chat publication | An unavailable classifier cannot let unchecked messages through. | Chat can return HTTP 503 during a provider outage. The live score stream continues independently. |

## From a delivery to a screen

1. The [scheduler](apps/api/src/modules/simulator/simulator.scheduler.ts) starts a due tick. Scheduled writes use a row lock with `SKIP LOCKED` so a second worker can skip a busy match. An authorized manual delivery waits for the lock.
2. The [simulator service](apps/api/src/modules/simulator/simulator.service.ts) loads the snapshot and seeded random state. The [cricket engine](apps/api/src/modules/cricket/) applies the delivery. Wides and no-balls receive distinct sequences while leaving the legal-ball count unchanged.
3. One transaction persists the ball, snapshot and match cursor, settles eligible predictions and queues applicable background jobs. Failure rolls back the whole transaction. The next due time accounts for work performed after the match lock query. A delayed tick schedules from the current attempt to avoid a burst after downtime.
4. After commit, the [WebSocket hub](apps/api/src/modules/ws/ws.hub.ts) serializes the public ball once. A connected fan waiting for exactly that sequence receives it immediately. A gap triggers an ordered database read. The hub coalesces commentary wake-ups across recipients.

## Reconnect and replay

Suppose a fan has processed sequence 42. The connection drops, and 43 through 45 commit before the fan reconnects.

```mermaid
sequenceDiagram
  participant Fan
  participant Hub
  participant DB as PostgreSQL
  Fan->>Hub: Connect with matchId=demo and since=42
  Hub->>DB: Read last_seq
  DB-->>Hub: 45
  Hub->>DB: Read 42 < seq <= 45 in order
  Hub-->>Fan: 43, 44, 45
  Note over Hub,DB: Delivery 46 commits during replay
  Hub->>DB: Recheck last_seq and fetch the gap
  Hub-->>Fan: 46
  Hub->>Hub: Switch to live when caught up
  Hub-->>Fan: 47
```

Each connection tracks its own cursor. During replay, new commits signal that another pass may be needed. The hub checks for pending work before switching to live delivery. Bounded queries release the database connection between batches. The client can reconnect from its last processed sequence if the server closes a slow socket.

The [web client](apps/web/src/hooks/useLiveMatch.ts) tracks the latest visible score separately from the last contiguous delivery. A fresh scorecard can therefore appear while the feed fills a gap. The client shows a recovery notice only after a reconnect.

The default stream carries ball frames. Clients can request `updates=predictions,chat,commentary,summaries`. Chat and commentary have separate recovery cursors because those events can arrive between deliveries or after a later ball.

## Predictions, chat and identity

- **Predictions.** The server checks eligibility against the locked match state. A unique database key admits one entry per fan, match cycle, innings and over. The first delivery locks the over, including an illegal delivery. A completed over awards 10 points for an exact bucket, 3 for a neighboring bucket and 0 otherwise. Unfinished overs are voided when the innings ends. Leaderboard updates follow commit.
- **Chat.** The server limits each fan to five attempts in ten seconds. Moderation blocks abuse with HTTP 422. If moderation is unavailable, the server returns 503. Only committed messages reach subscribers.
- **Identity.** Signup assigns the fan role. Argon2id hashes passwords with bounded concurrency to limit memory use. Bearer tokens identify users and the server checks the stored role for privileged actions. Client logout clears the local token. An already copied token can remain valid until expiry.

## Player profiles, achievements and trends

The [player query](apps/api/src/modules/players/players.queries.ts) reads the active runtime snapshot and the last five or ten completed cycles in one read-only, repeatable-read transaction. It skips aborted cycles. A profile shows the sampled demo history separately from current figures. Comparing two players uses the same public profile contract.

The [achievements route](apps/api/src/modules/achievements/achievements.routes.ts) takes the fan ID from the authenticated request. It orders that fan’s prediction history by cycle, innings and over, then derives counts, streaks and milestones. The response is private and uncached. No additional badge writer runs during delivery settlement.

[Trends](apps/web/src/components/matches/TrendsPanel.tsx) uses ordered deliveries to draw runs per over, cumulative scores and partnerships. The [win estimate](apps/web/src/utils/winProbability.ts) is a versioned client-side calculation based on the innings, runs, wickets, legal balls and target. A confirmed result takes precedence. The estimate has no role in settlement, match simulation or the official score.

## Browser rendering and offline recovery

- **Live view.** The compact score and full scoreboard read the same match state. Commentary starts with up to 20 deliveries. Scrolling into history holds the reading position while the live cursor advances. Jump to live releases that view. Local preferences store focus mode, scoreboard layout and commentary filter separately from connection state.
- **Stadium.** The browser checks WebGL 2 before importing the canvas, React Three Fiber and Three.js. The renderer requests frames during delivery playback or camera movement and stops when hidden or offscreen. Replay holds a selected delivery while the live stream advances. Returning to live uses the current state. Reduced motion offers static replay and unsupported graphics fall back to a 2D ground.
- **Offline scorecard.** The [build plugin](apps/web/sw-preload.ts) follows static imports of the application entry and full scorecard. The [service worker](apps/web/sw/sw.js) tries the network first for the home document and caches versioned assets. The saved scorecard is read-only and never supplies the reconnect cursor. Authentication responses and private API traffic stay outside the shell cache.

## AI boundaries

| Feature | Model decision | Server responsibility |
| --- | --- | --- |
| Commentary | Granite selects an ID from the compatible phrases for each delivery | Validate IDs, substitute player names, save the source and publish the line |
| Ask the Match | Gemini can interpret a question and its follow-up context | Validate the plan, query stored cricket facts and decline unsupported questions |
| Innings summary | Gemini can select an editorial plan for the highlights | Derive statistics and three highlights from the completed innings |
| Fan chat | Gemini classifies the submitted message | Apply rate limits and enforce the moderation decision before publication |

The [commentary worker](apps/api/src/modules/commentary/commentary.worker.ts) claims jobs with leases and releases its database connection before inference. With the current profile, a batch holds up to two deliveries and waits up to 2.8 seconds to fill. A viewer can see the score before the associated line arrives. Invalid selections, provider outages or exhausted budgets can produce a labelled deterministic fallback.

Cloudflare neuron reservations and Gemini request limits use separate PostgreSQL records. The [Cloudflare budget](apps/api/src/modules/ai/cloudflare.budget.ts) reserves estimated usage before inference and reconciles returned token counts against the reservation day. Unknown usage retains the reservation. The application cap does not measure other workloads sharing the account.

## Capacity and failure modes

The service currently runs one hub. At 100,000 viewers, sending even a 700-byte payload to each viewer would require about 70 MB per delivery before protocol overhead. Socket buffers, outbound traffic and event-loop time would compete with HTTP requests. Large historical replays also consume CPU and bandwidth.

A multi-instance design would distribute connections across hubs and publish committed match IDs and sequences through Redis. Each hub could repair missed notifications from PostgreSQL using the existing cursor logic. The database lock would still coordinate simulator writers. Redis distribution has yet to be implemented.

For operations, track delivery gaps, commit-to-receipt latency, slow-socket disconnects, database volume growth and AI queue age separately. A healthy HTTP endpoint alone cannot establish that the simulator is advancing.
