# Krikbuzz Live — Architecture

This root-level overview summarizes the **implemented Day 1 architecture** of Krikbuzz Live. For full sequence diagrams, see [docs/architecture.md](docs/architecture.md); for the relational schema and ER diagram, see [docs/database.md](docs/database.md); for planned Day 2–7 work, see [docs/future.md](docs/future.md).

## System Overview

In production, a single Express 5 HTTP server serves both the REST API (`/api/*`) and the compiled React single-page application (`apps/web/dist`) from the same origin, backed by a private PostgreSQL 18 database on Railway. Local Docker Compose uses PostgreSQL 16.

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
  Server -.->|"Reserved path: /ws (JSON 404 today)"| WS["Future WebSocket Server (Day 2)"]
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
   - `/api/*` and reserved `/ws` return JSON `404` before static middleware. Missing asset paths with file extensions return `404`, not `index.html`.
   - Helmet enforces `script-src 'self'` (no `'unsafe-inline'`); `/theme-init.js` loads externally in `<head>` to prevent theme flashing without relaxing CSP.
5. **Health vs readiness:**
   - `GET /api/health` returns `200 {"status":"ok"}` with zero external calls.
   - `GET /api/readiness` performs a bounded `SELECT 1` check (`503` on outage). `pool.on('error')` handles idle disconnects so Node.js stays up and reconnects automatically.

## Database Summary

Four versioned tables live in `database/migrations/001_initial_schema.sql`:

- `users` — normalized unique email, Argon2id hash, constrained `'fan' | 'admin'` role.
- `matches` — text primary key supporting `'demo'`, `last_seq BIGINT` for future atomic delivery sequence allocation.
- `match_cycles` — separates repeated simulated games under `'demo'`, enforcing at most one `active` cycle per match via partial unique index.
- `balls` — enforces `UNIQUE (match_id, seq)`, composite FK `(cycle_id, match_id) → match_cycles (id, match_id)`, non-negative runs, `total_runs = runs_off_bat + extras`, nullable tracking/commentary fields, and supports multiple illegal deliveries sharing the same displayed `ball_number`.

No delivery rows or fake scores are populated on Day 1.

## Key Engineering Decisions

- **PostgreSQL + direct parameterized SQL (`pg`):** Full control over relational invariants, row-level locking, advisory locks, and transactions with zero ORM abstraction overhead.
- **Same-origin production serving:** Simplifies cookies/CORS/CSP and removes cross-origin setup friction while keeping `/api` cleanly separated.
- **Multi-stage Debian slim Docker image:** Ensures native `argon2` compatibility, preserves npm workspace symlinks (`@krikbuzz/shared`), and runs as non-root `node`.
- **Honest Day 1 scope:** Simulator, WebSockets (`/ws`), Redis Pub/Sub, predictions, chat, and AI are intentionally deferred to Days 2–7 and documented in [docs/future.md](docs/future.md).

## Known Day 1 Tradeoffs & Next Steps

- Stateless JWTs have no server-side denylist or refresh token flow yet (copied tokens remain valid until `exp`, default `1h`; DB lookup still enforces deletions and role changes immediately).
- `sessionStorage` reduces cross-tab persistence compared to `localStorage` but remains readable if XSS occurs (mitigated by strict CSP and React escaping; `HttpOnly` cookies + CSRF are a natural hardening upgrade).
- Day 2 attaches the 2.5s simulator, atomic `matches.last_seq` allocation, and `/ws` WebSocket broadcasts onto this foundation.
