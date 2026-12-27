# Krikbuzz Live

A mobile-first cricket match centre for a continuously simulated India–Australia T20. Follow every delivery, predict the next over, and ask questions about the scorecard. If your connection drops, the feed catches up from the last ball you received.

**[Open the live match](https://krikbuzz-api-production.up.railway.app)** · [Architecture](ARCHITECTURE.md) · [Database](docs/database.md) · [Technical walkthrough](docs/assessment-walkthrough.md)

## Explore the match

| What to try | Where to find it |
| --- | --- |
| Follow the chase | [Live](https://krikbuzz-api-production.up.railway.app/) shows the score, current over and partnership. Focus mode hides secondary panels. Scroll back in commentary and use **Jump to live** to catch up. |
| Compare players | Open a name in the [scorecard](https://krikbuzz-api-production.up.railway.app/?tab=scorecard) to compare current figures and form across recent simulated matches. |
| Find the turning point | In [Trends](https://krikbuzz-api-production.up.railway.app/?tab=analytics&view=trends), inspect a delivery, compare cumulative scores and see how the win estimate changed. |
| Replay a delivery | Open the [3D stadium](https://krikbuzz-api-production.up.railway.app/?tab=analytics&view=stadium), select **Replay**, then try the bowler’s view and half speed. The live match continues while you watch. |
| Check an answer | Ask [“Who is the top scorer?”](https://krikbuzz-api-production.up.railway.app/?tab=ask) and follow up with “What is his strike rate?” Compare the evidence with the scorecard. |
| Join the crowd | Sign in to chat or [predict the next over](https://krikbuzz-api-production.up.railway.app/?tab=predictions). An exact bucket earns 10 points and an adjacent bucket earns 3. Open **More → Leaderboard** for standings or **Account** for achievements. |

The simulator targets one delivery every 2.5 seconds. The teams play repeated T20 matches with fictional players. Tracking, trajectories and win estimates are simulations. Estimates describe the current game state and carry no betting or forecasting guarantee.

### On a phone

Use **Card** for the scorecard and **Stats** for analytics. The compact scoreboard keeps the chase and last six deliveries visible while you browse. After an online visit, the offline view shows a dated, read-only scorecard until connectivity returns. Voice input and wicket alerts require browser support and permission. Devices without WebGL 2 get a 2D ground.

## Run locally

Install Node.js 22.15 or later, npm, Docker Compose and OpenSSL. From the repository root, install dependencies and prepare a local configuration.

```bash
npm ci
cp -n .env.example .env
openssl rand -hex 32
```

Set `JWT_SECRET` in `.env` to the generated value and set `SIMULATOR_ENABLED=true`. The example database settings match the bundled PostgreSQL service on port 5434.

```bash
docker compose up -d --wait
npm run build
npm run db:deploy
npm run dev
```

Open [localhost:5173](http://localhost:5173). Vite proxies the API and WebSocket traffic to Express on port 4000. The database setup applies migrations and seeds the `demo` match. To create an administrator, set both `ADMIN_EMAIL` and `ADMIN_PASSWORD` before running `npm run db:deploy`. Public signups always create fans.

### Optional AI services

The simulator and live scores work without provider credentials. Keep secrets in the server environment. See [.env.example](.env.example) for timeouts, budgets and feature flags.

| Feature | Configuration | When unavailable |
| --- | --- | --- |
| Commentary | Set `AI_COMMENTARY_ENABLED=true`, `AI_COMMENTARY_PROVIDER=cloudflare`, `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` | The worker uses a labelled factual fallback on failure or budget exhaustion |
| Chat moderation | Set `AI_PROVIDER=gemini` and `GEMINI_API_KEY` | The API returns 503 and keeps the message out of chat |
| Ask the Match | Set the Gemini key and `ASK_AI_ENABLED=true` | Supported questions can use the deterministic interpreter |
| Innings highlights | Set the Gemini key and `INNINGS_SUMMARY_ENABLED=true` | The scorecard remains available independently |

Granite selects a phrase for each delivery from server-approved options. The server validates the selection and inserts verified player names. The default application budget is 8,000 neurons per UTC day. Gemini has a separate request budget with capacity reserved for moderation.

## API quick reference

Use `Authorization: Bearer <token>` for protected requests. Replace `:id` with `demo`. Signup and login return `{ token, user }`.

| Method and path | Access | Request or result |
| --- | --- | --- |
| `GET /api/health` | Public | `{"status":"ok"}` |
| `GET /api/readiness` | Public | PostgreSQL availability |
| `POST /api/auth/signup` | Public | `{ email, password, name }` |
| `POST /api/auth/login` | Public | `{ email, password }` |
| `GET /api/auth/me` | Signed in | Current user |
| `GET /api/matches` | Public | Current scores and sequence numbers |
| `GET /api/matches/:id/scorecard` | Public | Innings and player statistics |
| `GET /api/matches/:id/players/:playerId?limit=5` | Public | Current figures and recent completed cycles. Choose 5 or 10. |
| `GET /api/matches/:id/achievements` | Signed in | Personal prediction progress, streaks and earned achievements |
| `GET /api/matches/:id/balls?since=42` | Public | All deliveries after sequence 42, in order |
| `GET /api/matches/:id/predictions` | Optional token | Current prediction window |
| `POST /api/matches/:id/predictions` | Signed in | `{ innings, over, bucket }` with zero-based over and bucket `0-5`, `6-10` or `11+` |
| `GET /api/matches/:id/leaderboard` | Optional token | Ranked standings and personal results when signed in |
| `POST /api/matches/:id/chat` | Signed in | `{ text }` · 422 for abuse, 429 for rate limiting |
| `POST /api/matches/:id/ask` | Optional token | `{ question }` returns an answer with supporting context when available |
| `POST /api/matches/:id/simulate` | Admin | Advance one delivery |
| `GET /api/admin/status` | Admin | Runtime and database status |

### Stream live balls

Run this in the browser console on the match page. Omit `since` to join live play. After a disconnect, pass the last contiguous sequence you processed. Explicit `since=0` requests the entire history.

```js
const url = new URL('/ws?matchId=demo', location.href);
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const socket = new WebSocket(url);
socket.onmessage = ({ data }) => {
  const ball = JSON.parse(data);
  console.log(ball.seq, ball.label, ball.scoreAfter);
};
// Call socket.close() when finished.
```

## Verification

Tests reset the database named by `TEST_DATABASE_URL`. Use a dedicated local database ending in `_test`, separate from the development database. The Compose setup provides one.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` · `npm run lint` | Check the TypeScript workspaces and code style |
| `npm test` | Run API and web tests with simulated AI providers |
| `npm run simulate:verify` | Check scoring invariants over generated matches |
| `node --import tsx scripts/benchmark/rehearse-restore.ts` | Rehearse a 100,000-ball backup, restore and replay with local PostgreSQL tools |
| `node scripts/live-railway-check.mjs` | Check the public API and replay-to-live handoff in read-only mode |

For browser checks, open the live demo on desktop and mobile, interrupt the connection, then compare the recovered score with the latest scorecard. The [walkthrough](docs/assessment-walkthrough.md) explains how the live 50-client test was measured and where timing uncertainty remains.

## Deployment

The [Dockerfile](Dockerfile) packages the API, the built React app and database scripts. For a local container build, use `docker compose --profile prod up --build -d` and check [readiness](http://127.0.0.1:4000/api/readiness). Stop with `docker compose --profile prod down` to preserve the volume.

[Railway configuration](.railway/railway.ts) builds with `npm run build`, runs `npm run db:deploy` before startup and serves the app with `npm start`. The deployment runs a single API instance. Multi-instance WebSocket distribution remains future work.
