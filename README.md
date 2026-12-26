# Krikbuzz Live

A mobile-first cricket match centre designed for live scoring, real-time fan engagement, and grounded AI-powered match insights.

**Live demo:** [https://krikbuzz-api-production.up.railway.app](https://krikbuzz-api-production.up.railway.app)

> **Live demo** — The simulated India–Australia T20 loops with a delivery every 2.5 seconds by default. See the [walkthrough](docs/assessment-walkthrough.md) for test evidence and limitations.

## Screenshots

| Match Centre (Desktop Light)                                       | Match Centre (Desktop Dark)                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| ![Match Centre desktop light theme](docs/assets/desktop-light.png) | ![Match Centre desktop dark theme](docs/assets/desktop-dark.png) |

| Match Centre (Mobile)                                            | Sign In (Desktop Split Layout)                         |
| ---------------------------------------------------------------- | ------------------------------------------------------ |
| ![Match Centre mobile light theme](docs/assets/mobile-light.png) | ![Sign in page desktop](docs/assets/desktop-login.png) |

## Feature Status

| Area                                                    | Status          | Notes                                                             |
| ------------------------------------------------------- | --------------- | ----------------------------------------------------------------- |
| Authentication (signup, login, logout, session restore) | Implemented     | Argon2id + HS256 JWT Bearer (`sessionStorage`)                    |
| Fan & admin role-based authorization                    | Implemented     | Re-checked against PostgreSQL on every protected request          |
| PostgreSQL schema, migrations, & idempotent seeds       | Implemented     | `users`, `matches`, `match_cycles`, `balls` with advisory locking |
| Responsive Match Centre & scoreboard foundation         | Implemented     | Real `/api/matches` data (`demo`: India vs Australia, T20)        |
| Brand identity, light/dark themes, CSP-safe init        | Implemented     | Custom SVG logo, stadium WebP assets, `color-scheme` toggle       |
| Account page & protected Admin status page              | Implemented     | Real backend runtime metrics; guest/fan blocked                   |
| Offline detection & automatic reconnect recovery        | Implemented     | Re-fetches failed match & session requests on `online`            |
| Production Express static serving & Dockerfile          | Implemented     | Same-origin API + SPA fallback + non-root container               |
| Railway production deployment                           | Implemented     | HTTPS live app + private PostgreSQL                               |
| Cricket simulator & WebSocket broadcasting              | Implemented | 1 delivery every 2.5s, atomic `seq`, replay on reconnect          |
| Over predictions, leaderboard, & fan chat               | Implemented | Server-side locking, AI moderation                                |
| AI commentary & Ask the Match                           | Implemented | Grounded in backend-computed stats                                |
| Redis Pub/Sub horizontal scaling                        | Planned | Two backend replicas + coordinated simulator                      |
| Offline PWA, notifications, voice, & SVG analytics      | Implemented | Wagon wheel, pitch map, delivery filters                           |
| Optional lightweight 3D trajectory replay               | Implemented | Simulated tracking, slow motion and replay                   |

## Technology Stack

| Layer                 | Technology                                                        | Purpose                                            |
| --------------------- | ----------------------------------------------------------------- | -------------------------------------------------- |
| Monorepo              | npm workspaces                                                    | Shares `@krikbuzz/shared` types across API and web |
| Frontend              | React 19, TypeScript, Vite, Tailwind CSS v4                       | Mobile-first UI with strict typing and fast builds |
| Routing & icons       | React Router DOM, Lucide React                                    | Client-side navigation and crisp vector icons      |
| Typography            | Inter Variable, Barlow Condensed (`@fontsource`)                  | Self-hosted UI and broadcast scoreboard fonts      |
| Backend               | Node.js >= 22.15, Express 5, TypeScript (strict)                  | REST API and same-origin production static server  |
| Database              | PostgreSQL 18 (Railway), 16 (Docker Compose), `pg`                | Relational storage with parameterized SQL          |
| Validation & security | Zod, Argon2id, `jsonwebtoken`, Helmet, CORS, `express-rate-limit` | Input validation, auth, headers, and rate limiting |
| Logging & testing     | Pino, `pino-http`, Vitest, Supertest                              | Redacted structured logs and integration tests     |
| Containers & hosting  | Docker, Docker Compose, Railway                                   | Reproducible local/prod runtime and HTTPS hosting  |

## Architecture Overview

In production, a single Express 5 server serves both `/api/*` endpoints and the compiled React SPA (`apps/web/dist`), keeping authentication and API requests same-origin.

```mermaid
flowchart LR
  Browser["Browser (React SPA)"] -->|"Same-origin HTTPS /api/*"| Express["Express 5 Server"]
  Browser -->|"Static assets & SPA routes"| Express
  Browser <-->|"WebSocket /ws"| Express
  Express -->|"Parameterized SQL (pg Pool)"| PG["PostgreSQL (Private)"]
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the root-level overview, [docs/architecture.md](docs/architecture.md) for full request lifecycles and engineering tradeoffs, and [docs/database.md](docs/database.md) for the ER diagram and constraints.

## Local Development

**Prerequisites:** Node.js `>= 22.15`, npm, Docker, and Docker Compose.

```bash
# 1. Install workspace dependencies from the lockfile
npm ci

# 2. Create your local environment file and add a JWT secret
cp -n .env.example .env
# Set SIMULATOR_ENABLED=true in .env for the live demo.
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

| Variable                    | Required | Default / Example                | Notes                                                   |
| --------------------------- | -------- | -------------------------------- | ------------------------------------------------------- |
| `NODE_ENV`                  | No       | `development`                    | `development`, `test`, or `production`                  |
| `PORT`                      | No       | `4000`                           | HTTP listen port (injected by Railway in prod)          |
| `HOST`                      | No       | `0.0.0.0`                        | Listen interface                                        |
| `DATABASE_URL`              | **Yes**  | `postgresql://.../krikbuzz_dev`  | Application PostgreSQL connection string                |
| `TEST_DATABASE_URL`         | Tests    | `postgresql://.../krikbuzz_test` | Must end in `_test` and differ from `DATABASE_URL`      |
| `JWT_SECRET`                | **Yes**  | _(min 32 chars)_                 | Generate with `openssl rand -hex 32`                    |
| `JWT_EXPIRES_IN`            | No       | `1h`                             | Positive integer + unit: `s`, `m`, `h`, `d`, or `w`     |
| `CLIENT_ORIGIN`             | No       | `http://localhost:5173`          | Comma-separated allowed CORS origins                    |
| `TRUST_PROXY`               | No       | `false`                          | Set to `1` behind a single reverse proxy (Railway)      |
| `AUTH_RATE_LIMIT_WINDOW_MS` | No       | `900000`                         | Auth rate-limit window in milliseconds                  |
| `AUTH_RATE_LIMIT_MAX`       | No       | `30`                             | Max signup/login attempts per IP per window             |
| `READINESS_TIMEOUT_MS`      | No       | `2000`                           | Bounded DB check timeout for `/api/readiness`           |
| `LOG_LEVEL`                 | No       | `info`                           | Pino level (`fatal`..`trace` or `silent`)               |
| `ADMIN_EMAIL`               | Optional | _(empty)_                        | Set together with `ADMIN_PASSWORD` to seed an admin     |
| `ADMIN_PASSWORD`            | Optional | _(empty)_                        | Skipped when both unset; never promotes an existing fan |

## Available Scripts

| Command                           | Description                                                               |
| --------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                     | Starts API (`:4000`) and Vite (`:5173`) together via `scripts/dev.mjs`    |
| `npm run dev:api`                 | Builds `@krikbuzz/shared` and starts Express with `tsx --watch`           |
| `npm run dev:web`                 | Starts the Vite frontend dev server                                       |
| `npm run build`                   | Compiles `@krikbuzz/shared`, `@krikbuzz/api`, and `@krikbuzz/web`         |
| `npm start`                       | Starts the compiled Express server (`apps/api/dist/server.js`)            |
| `npm run typecheck`               | Builds `@krikbuzz/shared` and typechecks all three workspaces             |
| `npm run lint`                    | Runs ESLint across TypeScript/TSX sources                                 |
| `npm run format` / `format:check` | Formats or checks formatting with Prettier                                |
| `npm run test`                    | Builds shared + web and runs API + web Vitest suites                      |
| `npm run test:api`                | Runs backend integration tests against `TEST_DATABASE_URL`                |
| `npm run test:web`                | Runs frontend unit tests                                                  |
| `npm run db:migrate`              | Runs pending SQL migrations (requires prior `npm run build`)              |
| `npm run db:seed`                 | Runs idempotent SQL seeds (requires prior `npm run build`)                |
| `npm run admin:seed`              | Runs non-interactive Argon2id admin seed (requires prior `npm run build`) |
| `npm run db:deploy`               | Runs migrations, demo seed, and optional admin seed in order              |

## API Contract

| Method | Endpoint                             | Auth                  | Purpose                                              | Status          |
| ------ | ------------------------------------ | --------------------- | ---------------------------------------------------- | --------------- |
| `GET`  | `/api/health`                        | Public                | Liveness check (`{"status":"ok"}`); never touches DB | Implemented     |
| `GET`  | `/api/readiness`                     | Public                | Bounded PostgreSQL check (`200` / `503`)             | Implemented     |
| `POST` | `/api/auth/signup`                   | Public (rate-limited) | Creates a `fan` user; ignores client `role` fields   | Implemented     |
| `POST` | `/api/auth/login`                    | Public (rate-limited) | Verifies credentials; returns JWT + public user      | Implemented     |
| `GET`  | `/api/auth/me`                       | Bearer JWT            | Returns authenticated user from PostgreSQL           | Implemented     |
| `GET`  | `/api/matches`                       | Public                | Lists current match scores (`demo`)                 | Implemented     |
| `GET`  | `/api/admin/status`                  | Bearer JWT (`admin`)  | Returns non-sensitive runtime & DB status            | Implemented     |
| `GET`  | `/api/matches/:id/balls?since=<seq>` | Public | Replay missed deliveries after reconnect             | Implemented |
| `GET`  | `/api/matches/:id/scorecard`         | Public | Match snapshot for scoreboard and reconnect recovery | Implemented |
| `WS`   | `/ws?matchId=<id>&since=<seq>`       | Public | Real-time ball broadcast stream                      | Implemented |
| `POST` | `/api/matches/:id/simulate`          | Admin JWT | Admin simulator control endpoint                     | Implemented |
| `POST` | `/api/matches/:id/predictions`       | Bearer JWT | Submit over prediction                               | Implemented |
| `GET`  | `/api/matches/:id/leaderboard`       | Optional JWT | Match leaderboard                                    | Implemented |
| `POST` | `/api/matches/:id/chat`              | Bearer JWT | Fan chat message                                     | Implemented |
| `POST` | `/api/matches/:id/ask`               | Optional JWT | Grounded AI match Q&A                                | Implemented |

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

## Test Login Instructions

No hardcoded default passwords or shared credentials are committed to this repository.

### 1. Fan account (self-service)

You can create a fresh fan account directly on the live app or locally:

1. Open [https://krikbuzz-api-production.up.railway.app/signup](https://krikbuzz-api-production.up.railway.app/signup) (or `http://localhost:5173/signup`).
2. Enter any name (2–60 chars), email address, and password (8–128 chars).
3. Submitting creates a `fan` account (the server always forces `role = 'fan'` and ignores any client-supplied role).
4. Visit `/account` to inspect the restored session across refresh, and `/admin` to verify that fans receive **Access denied** (`403 Forbidden` from `GET /api/admin/status`).

### 2. Admin account (environment-seeded)

The admin account is provisioned non-interactively via `npm run admin:seed` (also executed by `npm run db:deploy`). It never prints credentials and refuses to promote an existing `fan` account.

- **Local testing:** Set both variables in `.env` (using your own disposable values), then run `npm run db:deploy`:
  ```env
  ADMIN_EMAIL=admin.local@example.com
  ADMIN_PASSWORD=<8-to-128-char-password>
  ```
- **Live evaluation:** If you have dedicated admin credentials, [sign in](https://krikbuzz-api-production.up.railway.app/login) and open the [admin panel](https://krikbuzz-api-production.up.railway.app/admin) to check service and database status.
- **Without live admin credentials:** Use the local seed above to test admin access. On the live site, you can verify that a fan sees **Access denied**. If live admin access is required, request it from the project owner through a private channel. Keep credentials out of public issues and commits.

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

See the [database cutover and rollback checklist](docs/railway-render-cutover.md) before changing hosting.

### Live scoring and commentary

The simulator targets a 2.5-second interval measured from the match lock query so database work counts toward the interval. After commit the hub broadcasts the public ball directly to clients waiting for that sequence. It replays gaps from PostgreSQL. Reconnect with the last contiguous sequence. Omitting `since` joins live play and explicit `since=0` requests the entire history.

For Cloudflare Workers AI, set `AI_COMMENTARY_PROVIDER=cloudflare`, configure the account ID and token privately, then enable `AI_COMMENTARY_ENABLED`. Migration 010 persists a daily budget of 8,000 neurons by default. Granite selects compatible phrase IDs for up to two deliveries at a time. The server validates each selection and fills in player names. Commentary arrives separately and may use a labelled fallback on quota exhaustion or provider failure.

Run `node scripts/live-railway-check.mjs` for a read-only check of the public API, recent replay and five live deliveries. The optional `--allow-production-writes` flag creates a fan account, attempts a prediction, posts chat and queries Ask. It requires operator approval and can use provider quota. See the [release audit](docs/final-submission-audit.md).

### Free-tier Gemini for chat and Ask the Match

Use a dedicated Gemini project that AI Studio identifies as **Free tier**, with billing disabled. Confirm its active limits for the configured model before enabling AI. For a free project with at least 100 requests/day and 15 requests/minute, this profile leaves headroom:

| Railway variable | Value |
| --- | --- |
| `AI_PROVIDER` | `gemini` |
| `ASK_AI_ENABLED` | `true` |
| `GEMINI_DAILY_REQUEST_LIMIT` | `100` |
| `GEMINI_MODERATION_RESERVE` | `40` |
| `GEMINI_LIFETIME_REQUEST_LIMIT` | Remove this variable. An empty value is parsed as zero. |

Keep the Gemini key server-side. The six-request minute cap still applies across features. With the settings above, other Gemini workloads can consume up to the first 60 daily reservations, leaving at least 40 for moderation. The five-request lifetime cap used for the smoke test persists in PostgreSQL and does not reset on redeploy. Removing the variable lets the daily and minute limits govern new requests without resetting the database. Stage these settings for an approved release, then verify safe chat returns 201, abusive chat returns 422, and a contextual paraphrase returns `interpretation: "gemini"`. The existing commentary and innings summary settings are outside this change.

If quota runs out, chat returns 503 without publishing the message. Ask still answers supported questions with its deterministic interpreter. Railway logs can distinguish `Local Gemini budget denied request before provider call` from an upstream HTTP error.


## AI Usage Log

Krikbuzz Live is being built incrementally with AI assistance as a pairing tool while keeping full ownership over architecture, code review, testing, and debugging. Every generated change is reviewed, tested against real PostgreSQL/Docker/browser environments, and adjusted when assumptions break.

| Date / Session                                                        | How AI Was Used                                                                                                                                                                                                                         | Issues Caught & Human/Verification Checks                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dec 21 — Day 1, Session 1** (Backend, DB, Auth, Railway)            | Scaffolded npm workspaces monorepo (`packages/shared`, `apps/api`), Express 5 app/server split, SQL migrations with advisory locking, Argon2id/HS256 JWT auth, and 44 initial Vitest + Supertest tests.                                 | Verified real PostgreSQL concurrency (`Promise.all` duplicate signup) and rate limiting (`429`); subsequently fixed idle `pg.Pool` disconnect crashes, strict `_test` DB guard + `SELECT current_database()`, clean-checkout shared typecheck, `JWT_EXPIRES_IN` unit parsing, and dependency audit advisories (61 passing tests). Configured Railway `RAILPACK` service settings and pre-deploy migrations.                                             |
| **Dec 21 — Day 1, Session 2** (Frontend, Design, Express Integration) | Generated original Krikbuzz SVG logo, optimized floodlit stadium WebP backdrops, built React 19 + Tailwind CSS v4 Match Centre, split-screen auth pages, Account/Admin views, theme toggle, Express static serving, and frontend tests. | Browser visual review caught a Tailwind v4 cascade bug (unlayered `a`/`button` resets overriding `@layer utilities` primary button contrast), desktop above-the-fold clipping, Australia `2:1` flag framing, and mobile `/login` top spacing—all fixed and re-verified. Also fixed stalled response-body timeouts, auth race guards, `online` reconnect recovery, and `startTransition()` logout navigation race. Deployed and smoke-tested on Railway. |
| **Dec 21 — Day 1, Session 3** (Hardening, Docker, Docs, GitHub)       | Performed focused security/DB/accessibility review, added multi-stage non-root `Dockerfile`, `.dockerignore`, and Compose `prod` profile, wrote `README.md`, `ARCHITECTURE.md`, and `docs/*`, and created/pushed the GitHub repo.       | Verified 23/23 WCAG 2.2 AA token contrast ratios, 20/20 isolated Docker runtime checks (native Argon2id, restart persistence, `SIGTERM` shutdown, zero `.env` files), 77/77 tests, and `0` audit vulnerabilities. Fixed Node 22 `--watch` `ENOENT` crash on missing `.env` (`scripts/dev-api.mjs`) and corrected the `16.5` → `16.6` wide-ball example in `docs/database.md`.                                                                           |

## Limitations & Roadmap

- The simulator and sockets run on one instance. Provider-backed features depend on credentials and quota. A fallback line does not count as verified AI commentary.
- JWT logout removes the token from the client immediately; without a server-side denylist or refresh tokens, a copied token remains valid until `exp` (`1h`).
- Full roadmap: [docs/future.md](docs/future.md)
- [20-minute interview walkthrough](docs/assessment-walkthrough.md)
