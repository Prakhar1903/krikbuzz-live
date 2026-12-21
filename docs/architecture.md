# Krikbuzz Live — Architecture (Day 1)

This document describes the **implemented Day 1 architecture**. Planned Day 2+ additions (simulator, WebSockets, Redis, AI) are noted separately and are not built yet.

## 1. Current System Architecture

```mermaid
flowchart TB
  User["Fan / Admin Browser"] -->|"HTTPS (same origin)"| Railway["Railway Edge (TLS + Reverse Proxy)"]
  Railway -->|"HTTP :PORT (trust proxy = 1)"| Express["Express 5 (apps/api)"]
  subgraph ExpressApp["Express 5 Middleware & Routes"]
    Pino["pino-http (redacted logs)"]
    Helmet["Helmet CSP + CORS + 100kb JSON"]
    API["/api/* routers"]
    Static["express.static(apps/web/dist) + SPA fallback"]
    Err["Central error handler"]
  end
  Express --> ExpressApp
  API -->|"pg Pool (max 15)"| PG["PostgreSQL 18 (Private Network)"]
  Express -.->|"Reserved path: /ws (JSON 404 today)"| WS["Future WebSocket Upgrade (Day 2)"]
```

## 2. Signup & Login Request Lifecycle

```mermaid
sequenceDiagram
  actor User
  participant UI as React Form (SignupPage / LoginPage)
  participant API as apiRequest (fetch + timeout)
  participant MW as Rate Limit + Zod Validation
  participant Svc as auth.service.ts
  participant DB as PostgreSQL (users)

  User->>UI: Submit form
  UI->>UI: Client validation (password never trimmed)
  UI->>API: POST /api/auth/signup or /login
  API->>MW: JSON body (same-origin)
  MW->>Svc: Validated input (unknown fields like role stripped)
  alt Signup
    Svc->>Svc: hashPassword() with Argon2id
    Svc->>DB: INSERT ... role = 'fan'
    DB-->>Svc: User row (or 23505 -> HTTP 409)
  else Login
    Svc->>DB: SELECT user + password_hash by normalized email
    Svc->>Svc: verifyPassword() with Argon2id
    Note right of Svc: Identical 401 message for unknown email & bad password
  end
  Svc->>Svc: signAccessToken() (HS256, exp in seconds)
  Svc-->>API: 201/200 { token, user }
  API-->>UI: AuthResponse
  UI->>UI: establishSession() -> sessionStorage + memory
```

## 3. Authenticated Request Lifecycle

```mermaid
sequenceDiagram
  participant UI as React App (AuthContext / AdminPage)
  participant MW as authenticate + requireRole
  participant DB as PostgreSQL (users)
  participant Route as Route Handler (/me, /admin/status)

  UI->>MW: GET /api/admin/status (Authorization: Bearer <token>)
  MW->>MW: verifyAccessToken() (algorithms: ['HS256'])
  alt Missing / invalid / expired token
    MW-->>UI: 401 UNAUTHORIZED / INVALID_TOKEN
  else Valid signature & exp
    MW->>DB: findUserById(sub)
    alt User deleted
      MW-->>UI: 401 INVALID_TOKEN
    else User exists
      MW->>MW: Attach live DB req.user (role reflects DB changes immediately)
      MW->>Route: requireRole('admin')
      alt role !== 'admin'
        Route-->>UI: 403 FORBIDDEN
      else role === 'admin'
        Route-->>UI: 200 runtime status (no secrets)
      end
    end
  end
```

## 4. Session Restoration After Browser Refresh

```mermaid
sequenceDiagram
  participant Browser
  participant Auth as AuthProvider (AuthContext.tsx)
  participant API as GET /api/auth/me

  Browser->>Auth: Page load / refresh
  Auth->>Auth: readStoredToken() from sessionStorage
  alt No token
    Auth->>Auth: status = 'unauthenticated'
  else Token present
    Auth->>Auth: status = 'restoring' (prevents unauthorized flash)
    Auth->>API: Increment requestSeqRef, send Bearer token
    alt 200 OK
      API-->>Auth: { user }
      Auth->>Auth: If isRequestCurrent(), set authenticated
    else 401 Unauthorized
      API-->>Auth: INVALID_TOKEN
      Auth->>Auth: Clear token, show expiry notice
    else Network / timeout / 5xx
      API-->>Auth: ApiError
      Auth->>Auth: Keep token in sessionStorage; retry on 'online' event
    end
  end
```

## 5. Key Structural Patterns

- **npm workspaces monorepo:** `packages/shared` exports TypeScript contract types (`PublicUser`, `AuthResponse`, `PublicMatch`, `ApiErrorBody`, `DEMO_MATCH_ID`). Both `apps/api` and `apps/web` import `@krikbuzz/shared` without duplicating interfaces.
- **App vs server separation:** `apps/api/src/app.ts` exports `createApp()` without binding a port. `apps/api/src/server.ts` loads env config, creates the pool/logger, calls `app.listen()`, and handles `SIGTERM`/`SIGINT` graceful shutdown. Supertest exercises the exact Express app in memory.
- **Middleware order:** `disable('x-powered-by')` → `trust proxy` → `pinoHttp` (redacting auth headers/cookies) → `helmet()` → explicit `cors()` allowlist → `express.json({ limit: '100kb' })` → `/api/*` routes → JSON `404` guard for unknown `/api/*` and reserved `/ws` → `express.static(apps/web/dist)` → extension-aware `404` / `index.html` SPA fallback → centralized `createErrorHandler()`.
- **Database pooling & recovery:** `createDatabasePool()` in `apps/api/src/db/pool.ts` creates a `pg.Pool` (`max: 15`, `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 5_000`) and attaches `pool.on('error', ...)` so idle backend disconnects log a warning instead of crashing Node.js.
- **Health vs readiness:** `GET /api/health` returns `{"status":"ok"}` with zero external calls (event loop liveness). `GET /api/readiness` runs a bounded `SELECT 1` race against `READINESS_TIMEOUT_MS` (default `2000ms`), returning `503` when PostgreSQL is unavailable.
- **Frontend reliability:**
  - `apiRequest()` wraps both `fetch()` **and** `response.json()` under one `AbortController` timer (`12_000ms`) so stalled bodies still time out.
  - `AuthContext` guards async `restoreSession`, `signup`, `login`, `logout`, and `expireSession` with a monotonic `requestSeqRef` counter and `AbortController`.
  - `logout()` clears `sessionStorage` and wraps React state clears in `startTransition()` so navigating away from a protected route does not flash a redirect to `/login`.
  - Both `HomePage` and `AuthProvider` listen for browser `online` events to automatically retry failed requests when connectivity returns.
- **Production static serving:** `apps/api/src/utils/paths.ts` resolves `getRepoRoot()` relative to `import.meta.url` so `apps/web/dist` and `database/` resolve consistently from any working directory or inside Docker. Hashed `/assets/*` files are served with immutable caching; `index.html` uses `no-cache`. Missing files with extensions (e.g., `/assets/missing.js`) return `404`, never `index.html`.
- **Theme FOUC prevention under strict CSP:** Helmet sets `script-src 'self'` (no `'unsafe-inline'`). `apps/web/public/theme-init.js` loads synchronously in `<head>` to apply the stored `krikbuzz-theme` preference to `<meta name="color-scheme">` and `data-theme` before first paint without weakening CSP.

## 6. Key Engineering Decisions

| Decision | Rationale |
| --- | --- |
| **PostgreSQL** | Strong relational constraints (`UNIQUE`, composite FKs, partial indexes), ACID transactions for future sequence allocation, and advisory locks for safe migrations. |
| **Direct parameterized SQL (`pg`)** | Zero ORM magic, full visibility over queries, constraints, transactions, and row-level locks—ideal for interview walkthroughs and predictable performance. |
| **Argon2id** | Memory-hard password hashing (`64 MiB`, `timeCost: 3`, `parallelism: 4`) resistant to GPU/ASIC brute-force attacks. |
| **HS256 JWT (short TTL)** | Stateless verification with algorithm pinning (`algorithms: ['HS256']`) paired with a DB user lookup for immediate role revocation/deletion checks. |
| **Same-origin deployment** | Eliminates production CORS preflight friction, simplifies CSP, keeps API calls relative (`/api/*`), and reduces deployment overhead on Day 1. |
| **Separate `health` & `readiness`** | Keeps process liveness distinct from DB dependency health so transient DB blips do not look like a dead HTTP process. |
| **Separate `match_cycles` from `matches`** | Allows the single `demo` match ID to loop indefinitely through fresh T20 games while preserving historical cycles and strictly increasing `seq` values. |
| **Multi-stage Docker (`node:22-bookworm-slim`)** | Provides glibc compatibility for native `argon2`, minimal runtime dependencies, preserved npm workspace links, and non-root execution (`USER node`). |

## 7. Current vs Future Architecture

Day 1 runs as a single Node.js instance serving HTTP and static assets over PostgreSQL. Day 2 adds the match simulator loop and `/ws` WebSocket upgrades on the same HTTP server. Day 5 adds Redis Pub/Sub so two API replicas can coordinate simulator ownership and broadcast deliveries to all connected clients.
