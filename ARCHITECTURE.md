# Krikbuzz Live — Architecture

The API, simulator and WebSocket hub share one Node process. PostgreSQL holds the ordered delivery log, match snapshot, predictions, chat and worker queues. See the [release audit](docs/final-submission-audit.md) for measured results.

## System Overview

In production, a single Express 5 HTTP server serves both the REST API (`/api/*`) and the compiled React single-page application (`apps/web/dist`) from the same origin, backed by a private PostgreSQL database on Railway. Local Docker Compose uses PostgreSQL 16.

```mermaid
flowchart TB
  Browser["Browser (React 19 SPA)"] -->|"Same-origin HTTPS"| Edge["Railway Edge (TLS + Proxy)"]
  Edge -->|"HTTP :PORT (trust proxy = 1)"| Server["Express 5 (apps/api)"]
  subgraph App["Express 5 Pipeline"]
    MW["pino-http (redacted) → Helmet CSP → CORS → 100kb JSON"]
    API["/api/health, /api/readiness, /api/auth/*, /api/matches, /api/admin/*"]
    SPA["express.static(apps/web/dist) + extension-aware SPA fallback"]
    Err["Centralized JSON error handler"]
  end
  Server --> App
  API -->|"pg Pool (max 15, parameterized SQL)"| PG["PostgreSQL 18 (Private Network)"]
  Server <-->|"/ws"| WS["Live delivery and ordered replay"]
```

## Monorepo Layout

| Workspace / Directory                  | Role                                                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` (`@krikbuzz/shared`) | Shared TypeScript types and constants (`PublicUser`, `AuthResponse`, `PublicMatch`, `ApiErrorBody`, `DEMO_MATCH_ID`).                             |
| `apps/api` (`@krikbuzz/api`)           | Express 5 REST API, Zod validation, Argon2id/JWT auth, PostgreSQL pool, versioned migration runner, seed scripts, and production static serving.  |
| `apps/web` (`@krikbuzz/web`)           | React 19 + TypeScript + Vite + Tailwind CSS v4 frontend with Match Centre, auth pages, account page, protected admin page, and light/dark themes. |
| `database/migrations/`                 | Ordered, transactional SQL schema migrations tracked in `schema_migrations` under `pg_advisory_lock`.                                             |
| `database/seeds/`                      | Idempotent SQL seeds (default `demo` match: India vs Australia, T20, Wankhede Stadium, Mumbai).                                                   |
| `scripts/`                             | Minimal Node.js dev launchers (`dev.mjs` for dual servers, `dev-api.mjs` avoiding Node 22 `--watch` ENOENT on missing `.env`).                    |
| `Dockerfile` & `compose.yaml`          | Multi-stage `node:22-bookworm-slim` non-root container (`USER node`), local PostgreSQL on `127.0.0.1:5434`, and optional `prod` Compose profile.  |
| `railway.json`                         | Pins `RAILPACK` builder, build (`npm run build`), pre-deploy (`npm run db:deploy`), start (`npm start`), and readiness probe (`/api/readiness`).  |

## Core Request & Security Flow

1. **App vs server separation:** `apps/api/src/app.ts` builds the Express app without opening a port (used directly by Supertest). `apps/api/src/server.ts` loads/validates env config, initializes the logger and PG pool, listens on `0.0.0.0:$PORT`, and handles `SIGTERM`/`SIGINT` graceful shutdown.
2. **Authentication & authorization:**
   - Signup (`POST /api/auth/signup`) strips unknown fields (including `role`), hashes passwords with Argon2id (`64 MiB`, `timeCost: 3`, `parallelism: 4`), forces `role = 'fan'`, and relies on PostgreSQL `UNIQUE (email)` (`23505` → `409`) for concurrent safety.
   - Login (`POST /api/auth/login`) returns identical `401 INVALID_CREDENTIALS` responses for unknown emails and wrong passwords.
   - At startup, `loadAppConfig()` validates `JWT_EXPIRES_IN` and converts the duration to seconds. The signer uses that duration to set each token’s expiration time (`exp`). On every protected request, `verifyAccessToken()` checks the signature using only `HS256` and rejects expired tokens.
   - `authenticate` re-queries `users` in PostgreSQL on every protected request so deleted users and role changes take effect immediately; `requireRole('admin')` enforces RBAC server-side (`401` guest, `403` fan, `200` admin).
3. **Frontend session & reliability:**
   - Bearer JWT is stored in `sessionStorage` (`krikbuzz_auth_token`) + React memory (never `localStorage`).
   - `AuthContext` guards async transitions (`restoreSession`, `signup`, `login`, `logout`, `expireSession`) with a monotonic `requestSeqRef` + `AbortController`.
   - `apiRequest()` keeps one timeout active across both `fetch()` and `response.json()`.
   - `logout()` clears React auth state inside `startTransition()` so leaving a protected route does not race with a `/login` redirect.
   - Transient network errors preserve the stored token and retry automatically on the browser `online` event.
4. **Routing & CSP:**
   - Unknown API paths return JSON `404`. The HTTP upgrade handler accepts WebSockets at `/ws`. Missing asset paths with file extensions return `404`, not `index.html`.
   - Helmet enforces `script-src 'self'` (no `'unsafe-inline'`); `/theme-init.js` loads externally in `<head>` to prevent theme flashing without relaxing CSP.
5. **Health vs readiness:**
   - `GET /api/health` returns `200 {"status":"ok"}` with zero external calls.
   - `GET /api/readiness` performs a bounded `SELECT 1` check (`503` on outage). `pool.on('error')` handles idle disconnects so Node.js stays up and reconnects automatically.

## Database Summary

Four versioned tables live in `database/migrations/001_initial_schema.sql`:

- `users` — normalized unique email, Argon2id hash, constrained `'fan' | 'admin'` role.
- `matches` — text primary key supporting `'demo'`, `last_seq BIGINT` for atomic delivery sequence allocation.
- `match_cycles` — separates repeated simulated games under `'demo'`, enforcing at most one `active` cycle per match via partial unique index.
- `balls` — enforces `UNIQUE (match_id, seq)`, composite FK `(cycle_id, match_id) → match_cycles (id, match_id)`, non-negative runs, `total_runs = runs_off_bat + extras`, nullable tracking/commentary fields, and supports multiple illegal deliveries sharing the same displayed `ball_number`.

Later migrations add simulator state, prediction settlement, fan chat, commentary, summaries, push subscriptions and provider budgets. Migration 010 records Cloudflare neuron reservations separately from Gemini usage.

The simulator locks the match, advances its snapshot and commits the new ball and sequence together. The hub immediately sends that committed row to contiguous clients. Other clients catch up in bounded batches. Background workers perform inference outside the transaction and publish updates with independent cursors.

## Key Engineering Decisions

- **PostgreSQL + direct parameterized SQL (`pg`):** Full control over relational invariants, row-level locking, advisory locks, and transactions with zero ORM abstraction overhead.
- **Same-origin production serving:** Simplifies cookies/CORS/CSP and removes cross-origin setup friction while keeping `/api` cleanly separated.
- **Multi-stage Debian slim Docker image:** Ensures native `argon2` compatibility, preserves npm workspace symlinks (`@krikbuzz/shared`), and runs as non-root `node`.
- **Scaling:** One process owns connected sockets. Multiple replicas would need cross-instance wake-ups and reconciliation against PostgreSQL.

## Known tradeoffs

- Stateless JWTs have no server-side denylist or refresh token flow yet (copied tokens remain valid until `exp`, default `1h`; DB lookup still enforces deletions and role changes immediately).
- `sessionStorage` reduces cross-tab persistence compared to `localStorage` but remains readable if XSS occurs (mitigated by strict CSP and React escaping; `HttpOnly` cookies + CSRF are a natural hardening upgrade).
