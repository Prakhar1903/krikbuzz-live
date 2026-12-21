# Krikbuzz Live

A mobile-first cricket match centre designed for live scoring, real-time fan engagement, and grounded AI-powered match insights.

**Live demo:** [https://krikbuzz-api-production.up.railway.app](https://krikbuzz-api-production.up.railway.app)

> **Day 1 status:** The full-stack foundation, authentication, authorization, PostgreSQL schema, responsive Match Centre UI, production Docker image, and Railway deployment are complete. The match simulator currently displays the seeded `demo` fixture (`scheduled`)—no fake scores or ball history are generated yet.

## Screenshots

| Match Centre (Desktop Light) | Match Centre (Desktop Dark) |
| --- | --- |
| ![Match Centre desktop light theme](docs/assets/desktop-light.png) | ![Match Centre desktop dark theme](docs/assets/desktop-dark.png) |

| Match Centre (Mobile) | Sign In (Desktop Split Layout) |
| --- | --- |
| ![Match Centre mobile light theme](docs/assets/mobile-light.png) | ![Sign in page desktop](docs/assets/desktop-login.png) |

## Feature Status

| Area | Status | Notes |
| --- | --- | --- |
| Authentication (signup, login, logout, session restore) | Implemented | Argon2id + HS256 JWT Bearer (`sessionStorage`) |
| Fan & admin role-based authorization | Implemented | Re-checked against PostgreSQL on every protected request |
| PostgreSQL schema, migrations, & idempotent seeds | Implemented | `users`, `matches`, `match_cycles`, `balls` with advisory locking |
| Responsive Match Centre & scoreboard foundation | Implemented | Real `/api/matches` data (`demo`: India vs Australia, T20) |
| Brand identity, light/dark themes, CSP-safe init | Implemented | Custom SVG logo, stadium WebP assets, `color-scheme` toggle |
| Account page & protected Admin status page | Implemented | Real backend runtime metrics; guest/fan blocked |
| Offline detection & automatic reconnect recovery | Implemented | Re-fetches failed match & session requests on `online` |
| Production Express static serving & Dockerfile | Implemented | Same-origin API + SPA fallback + non-root container |
| Railway production deployment | Implemented | HTTPS live app + private PostgreSQL |
| Cricket simulator & WebSocket broadcasting | Planned (Day 2) | 1 delivery every 2.5s, atomic `seq`, replay on reconnect |
| Over predictions, leaderboard, & fan chat | Planned (Day 3) | Server-side locking, AI moderation |
| AI commentary & Ask the Match | Planned (Day 4) | Grounded in backend-computed stats |
| Redis Pub/Sub horizontal scaling | Planned (Day 5) | Two backend replicas + coordinated simulator |
| Offline PWA, notifications, voice, & SVG analytics | Planned (Day 6) | Wagon wheel, pitch map, Manhattan, Worm |
| Optional lightweight 3D trajectory replay | Planned (Day 7) | Only after mandatory features are verified live |

## Technology Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Monorepo | npm workspaces | Shares `@krikbuzz/shared` types across API and web |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4 | Mobile-first UI with strict typing and fast builds |
| Routing & icons | React Router DOM, Lucide React | Client-side navigation and crisp vector icons |
| Typography | Inter Variable, Barlow Condensed (`@fontsource`) | Self-hosted UI and broadcast scoreboard fonts |
| Backend | Node.js >= 22.15, Express 5, TypeScript (strict) | REST API and same-origin production static server |
| Database | PostgreSQL 16, `pg` (node-postgres) | Relational storage with parameterized SQL |
| Validation & security | Zod, Argon2id, `jsonwebtoken`, Helmet, CORS, `express-rate-limit` | Input validation, auth, headers, and rate limiting |
| Logging & testing | Pino, `pino-http`, Vitest, Supertest | Redacted structured logs and integration tests |
| Containers & hosting | Docker, Docker Compose, Railway | Reproducible local/prod runtime and HTTPS hosting |

## Architecture Overview

In production, a single Express 5 server serves both `/api/*` endpoints and the compiled React SPA (`apps/web/dist`), keeping authentication and API requests same-origin.

```mermaid
flowchart LR
  Browser["Browser (React SPA)"] -->|"Same-origin HTTPS /api/*"| Express["Express 5 Server"]
  Browser -->|"Static assets & SPA routes"| Express
  Express -->|"Parameterized SQL (pg Pool)"| PG["PostgreSQL (Private)"]
```

See [docs/architecture.md](docs/architecture.md) for request lifecycles and engineering tradeoffs, and [docs/database.md](docs/database.md) for the ER diagram and constraints.

## Local Development

**Prerequisites:** Node.js `>= 22.15`, npm, Docker, and Docker Compose.

```bash
# 1. Install workspace dependencies from the lockfile
npm ci

# 2. Create your local environment file and add a JWT secret
cp .env.example .env
openssl rand -hex 32   # Paste the output into JWT_SECRET in .env

# 3. Start local PostgreSQL (bound to 127.0.0.1:5434; creates krikbuzz_dev and krikbuzz_test)
docker compose up -d --wait

# 4. Build packages (database scripts execute compiled apps/api/dist/db/*.js)
npm run build

# 5. Apply migrations, seed the demo match, and optionally seed ADMIN_EMAIL/ADMIN_PASSWORD
npm run db:deploy

# 6. Start Express (port 4000) and Vite (port 5173, proxying /api and /ws)
npm run dev
```

Open `http://localhost:5173`.

## Environment Variables

| Variable | Required | Default / Example | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `4000` | HTTP listen port (injected by Railway in prod) |
| `HOST` | No | `0.0.0.0` | Listen interface |
| `DATABASE_URL` | **Yes** | `postgresql://.../krikbuzz_dev` | Application PostgreSQL connection string |
| `TEST_DATABASE_URL` | Tests | `postgresql://.../krikbuzz_test` | Must end in `_test` and differ from `DATABASE_URL` |
| `JWT_SECRET` | **Yes** | *(min 32 chars)* | Generate with `openssl rand -hex 32` |
| `JWT_EXPIRES_IN` | No | `1h` | Positive integer + unit: `s`, `m`, `h`, `d`, or `w` |
| `CLIENT_ORIGIN` | No | `http://localhost:5173` | Comma-separated allowed CORS origins |
| `TRUST_PROXY` | No | `false` | Set to `1` behind a single reverse proxy (Railway) |
| `AUTH_RATE_LIMIT_WINDOW_MS` | No | `900000` | Auth rate-limit window in milliseconds |
| `AUTH_RATE_LIMIT_MAX` | No | `30` | Max signup/login attempts per IP per window |
| `READINESS_TIMEOUT_MS` | No | `2000` | Bounded DB check timeout for `/api/readiness` |
| `LOG_LEVEL` | No | `info` | Pino level (`fatal`..`trace` or `silent`) |
| `ADMIN_EMAIL` | Optional | *(empty)* | Set together with `ADMIN_PASSWORD` to seed an admin |
| `ADMIN_PASSWORD` | Optional | *(empty)* | Skipped when both unset; never promotes an existing fan |

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts API (`:4000`) and Vite (`:5173`) together via `scripts/dev.mjs` |
| `npm run dev:api` | Builds `@krikbuzz/shared` and starts Express with `tsx --watch` |
| `npm run dev:web` | Starts the Vite frontend dev server |
| `npm run build` | Compiles `@krikbuzz/shared`, `@krikbuzz/api`, and `@krikbuzz/web` |
| `npm start` | Starts the compiled Express server (`apps/api/dist/server.js`) |
| `npm run typecheck` | Builds `@krikbuzz/shared` and typechecks all three workspaces |
| `npm run lint` | Runs ESLint across TypeScript/TSX sources |
| `npm run format` / `format:check` | Formats or checks formatting with Prettier |
| `npm run test` | Builds shared + web and runs API + web Vitest suites |
| `npm run test:api` | Runs backend integration tests against `TEST_DATABASE_URL` |
| `npm run test:web` | Runs frontend unit tests |
| `npm run db:migrate` | Runs pending SQL migrations (requires prior `npm run build`) |
| `npm run db:seed` | Runs idempotent SQL seeds (requires prior `npm run build`) |
| `npm run admin:seed` | Runs non-interactive Argon2id admin seed (requires prior `npm run build`) |
| `npm run db:deploy` | Runs migrations, demo seed, and optional admin seed in order |

## API Contract

| Method | Endpoint | Auth | Purpose | Status |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Liveness check (`{"status":"ok"}`); never touches DB | Implemented |
| `GET` | `/api/readiness` | Public | Bounded PostgreSQL check (`200` / `503`) | Implemented |
| `POST` | `/api/auth/signup` | Public (rate-limited) | Creates a `fan` user; ignores client `role` fields | Implemented |
| `POST` | `/api/auth/login` | Public (rate-limited) | Verifies credentials; returns JWT + public user | Implemented |
| `GET` | `/api/auth/me` | Bearer JWT | Returns authenticated user from PostgreSQL | Implemented |
| `GET` | `/api/matches` | Public | Lists seeded match metadata (`demo`) | Implemented |
| `GET` | `/api/admin/status` | Bearer JWT (`admin`) | Returns non-sensitive runtime & DB status | Implemented |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Planned | Replay missed deliveries after reconnect | Planned (Day 2) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Planned | Real-time ball broadcast stream | Planned (Day 2) |
| `POST` | `/api/matches/:id/simulate` | Planned | Simulator control endpoint | Planned (Day 2) |
| `POST` | `/api/matches/:id/predictions` | Planned | Submit over prediction | Planned (Day 3) |
| `GET` | `/api/matches/:id/leaderboard` | Planned | Match leaderboard | Planned (Day 3) |
| `POST` | `/api/matches/:id/chat` | Planned | Fan chat message | Planned (Day 3) |
| `POST` | `/api/matches/:id/ask` | Planned | Grounded AI match Q&A | Planned (Day 4) |

**Auth status codes:** `401 Unauthorized` means authentication is missing, invalid, or expired. `403 Forbidden` means the user is authenticated, but their server-side role lacks permission (e.g., a `fan` calling `/api/admin/status`). Signup always assigns `'fan'` explicitly and ignores any `role` field sent by the client.

```bash
# Signup (placeholder values)
curl -X POST http://localhost:4000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Cricket Fan","email":"fan@example.com","password":"YourSecurePassword123!"}'

# Login
curl -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"fan@example.com","password":"YourSecurePassword123!"}'

# Current user
curl http://localhost:4000/api/auth/me \
  -H "Authorization: Bearer <token>"

# List matches
curl http://localhost:4000/api/matches
```

## Testing

API integration tests run against a real, isolated PostgreSQL database (`*_test` name enforced and compared against `DATABASE_URL` and `SELECT current_database()` before any reset).

```bash
npm run test:api    # API, PostgreSQL constraints, concurrency, rate limit, idle reconnect, static serving
npm run test:web    # API client, error classification, auth race guard, redirects, form validation
npm run test        # Full test suite
```

Key verified behaviors include concurrent `Promise.all` duplicate signup handling (1× `201`, 4× `409`), real `express-rate-limit` `429` enforcement, recovery after idle PostgreSQL connection termination, delivery sequence uniqueness across match cycles, and Express static/SPA fallback routing.

## Docker

The multi-stage [Dockerfile](Dockerfile) builds all three workspaces on `node:22-bookworm-slim`, installs production dependencies with workspace links intact, runs as the non-root `node` user, and includes migrations, seeds, and compiled frontend assets.

```bash
# Validate and run the full production-like stack (PostgreSQL + migrate + app)
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose --profile prod up --build -d

# App is served at http://127.0.0.1:4000
curl http://127.0.0.1:4000/api/readiness

# Stop containers while preserving the PostgreSQL volume
docker compose --profile prod down
```

> **Warning:** Adding `-v` to `docker compose down -v` permanently deletes the `krikbuzz_pgdata` volume and all stored database data.

Normal `docker compose up -d` starts **only** PostgreSQL for local development.

## Production Deployment (Railway)

- **URL:** [https://krikbuzz-api-production.up.railway.app](https://krikbuzz-api-production.up.railway.app)
- **Project / Service / Environment:** `krikbuzz-live` / `krikbuzz-api` / `production`
- **Builder:** `RAILPACK` (explicitly set in [railway.json](railway.json) so the presence of `Dockerfile` does not switch builders automatically)
- **Effective service settings:**
  - Build: `npm run build`
  - Pre-deploy: `npm run db:deploy`
  - Start: `npm start`
  - Health check: `/api/readiness`
- **Database:** Railway PostgreSQL on private networking only (no public TCP proxy enabled).
- **Secrets:** Managed exclusively in Railway variables (`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CLIENT_ORIGIN`, `TRUST_PROXY=1`, `NODE_ENV=production`, optional `ADMIN_EMAIL` / `ADMIN_PASSWORD`). Never commit `.env` files or secrets.

*(Railway CLI notes `railway.json` Config as Code deprecation starting 2027-01-01; the current service settings are sufficient for Day 1 and can be migrated to `.railway/railway.ts` before that deadline.)*

## Limitations & Roadmap

- The `demo` match is currently static metadata (`scheduled`); live simulation, WebSockets, predictions, chat, and AI begin on Day 2+.
- JWT logout removes the token from the client immediately; without a server-side denylist or refresh tokens, a copied token remains valid until `exp` (`1h`).
- Full roadmap: [docs/future.md](docs/future.md)
- Interview walkthrough guide: [docs/walkthrough/day-1.md](docs/walkthrough/day-1.md)
