# Krikbuzz Live — Day 1 Technical Walkthrough

A plain-language interview guide covering the **implemented Day 1 system**. Where future features are mentioned, they are explicitly labeled *(planned)*.

---

## A. End-to-End Request Flows

1. **Opening the website:** The browser hits `https://krikbuzz-api-production.up.railway.app/`. Express serves `apps/web/dist/index.html` with Helmet security headers (`script-src 'self'`).
2. **React initializes:** `<head>` runs `/theme-init.js` synchronously to set the saved theme before first paint. Then `apps/web/src/main.tsx` mounts `<App />`, wrapping routes in `ThemeProvider` and `AuthProvider`.
3. **Match information loads:** `HomePage.tsx` calls `fetchMatches()` → `GET /api/matches` → `listMatches(pool)` queries PostgreSQL `matches` → `selectDemoMatch()` selects `id === 'demo'` explicitly (never assumes index `0`).
4. **Creating an account:** `SignupPage.tsx` validates fields locally (never trims password; never sends `confirmPassword` or `role`) and sends `POST /api/auth/signup` via `apiRequest()`.
5. **Password hashing:** `auth.routes.ts` validates with `signupSchema` (stripping unknown fields including `role`). `signupFan()` in `auth.service.ts` calls `hashPassword()` (Argon2id: 64 MiB, `timeCost: 3`, `parallelism: 4`).
6. **PostgreSQL stores the user:** `createFanUser()` in `auth.queries.ts` executes a parameterized `INSERT` with `'fan'` hardcoded. Concurrent duplicate signups collide on `UNIQUE (email)` (`23505`), which becomes HTTP `409 EMAIL_ALREADY_EXISTS`.
7. **JWT is generated:** `signAccessToken()` in `apps/api/src/utils/jwt.ts` signs `{ role }` with `algorithm: 'HS256'`, `subject: user.id`, and numeric `expiresIn` seconds validated at startup by `loadAppConfig()`.
8. **Frontend stores the session:** `AuthContext.tsx` (`establishSession`) saves the token in `sessionStorage` (`krikbuzz_auth_token`) and memory, and updates React state immediately.
9. **Refreshing the page:** `AuthProvider` detects the stored token on mount, sets `status = 'restoring'` (preventing unauthorized flashes), and calls `GET /api/auth/me`.
10. **Backend validates the token:** `createAuthenticateMiddleware()` checks the `Bearer` header, calls `verifyAccessToken()` (`algorithms: ['HS256']`), then calls `findUserById()` in PostgreSQL so deleted users and role changes take effect immediately.
11. **Fan tries to open `/admin`:** Client `ProtectedRoute` shows Access Denied. Even if a fan calls `GET /api/admin/status` directly with `curl`, `requireRole('admin')` rejects with HTTP `403 FORBIDDEN`.
12. **Admin opens `/admin`:** `AdminPage.tsx` fetches `GET /api/admin/status`, receives live `{ status, service, environment, database, uptimeSeconds, nodeVersion }` with zero secrets.
13. **Signing out:** `logout()` increments `requestSeqRef`, aborts in-flight requests, deletes the token from `sessionStorage`, and clears React state inside `startTransition()` so navigating to `/` does not race with `ProtectedRoute`.
14. **Network disconnects & reconnects:** `AppLayout.tsx` shows an offline banner. Both `HomePage` and `AuthProvider` listen for `window`'s `online` event and automatically retry failed match/session fetches.
15. **PostgreSQL temporarily unavailable:** `GET /api/health` stays `200 {"status":"ok"}` (never touches PG). `GET /api/readiness` times out/catches and returns safe `503 SERVICE_UNAVAILABLE`. `pool.on('error')` prevents Node from crashing on idle disconnects; subsequent queries reconnect automatically.

---

## B. File-by-File Walkthrough

### Backend (`apps/api`)

| File | Responsibility | Key Functions | Why It Exists | If Removed |
| --- | --- | --- | --- | --- |
| `apps/api/src/app.ts` | Builds Express app + SPA serving | `createApp`, `isApiOrWsPath`, `hasFileExtension` | Separates HTTP routing from port binding | Tests couldn't run Supertest cleanly; prod wouldn't serve UI |
| `apps/api/src/server.ts` | Starts server & graceful shutdown | `shutdown` | Loads env, creates pool, handles `SIGTERM`/`SIGINT` | App never listens or drops in-flight requests on restart |
| `apps/api/src/config/env.ts` | Validates runtime env vars | `loadAppConfig`, `getDatabaseUrl`, `getAdminSeedConfig` | Fails fast on missing/weak secrets or bad `JWT_EXPIRES_IN` | Silent misconfiguration (e.g., ms vs seconds token expiry) |
| `apps/api/src/db/pool.ts` | PG pool & readiness probe | `createDatabasePool`, `withTransaction`, `checkDatabaseReadiness` | Manages connections & catches idle disconnect errors | Idle DB drops crash Node; readiness hangs forever |
| `apps/api/src/db/migrate.ts` | Versioned SQL migration runner | `runMigrations` | Runs SQL in order with advisory lock & transactions | Concurrent deploys corrupt schema or fail on rerun |
| `apps/api/src/db/seed-admin.ts` | Non-interactive admin seed | `runAdminSeed`, `AdminSeedConflictError` | Safely creates admin from env without promoting fans | No repeatable Railway admin setup |
| `apps/api/src/middleware/auth.ts` | Auth & RBAC guards | `createAuthenticateMiddleware`, `requireRole` | Enforces JWT validity + live DB role checks | Protected endpoints exposed or stale roles trusted |
| `apps/api/src/middleware/rate-limit.ts` | Auth brute-force throttling | `createAuthRateLimiter` | Caps signup/login attempts per IP with JSON `429` | Password stuffing / resource exhaustion |
| `apps/api/src/middleware/error-handler.ts` | Consistent JSON errors | `createErrorHandler`, `notFoundHandler` | Maps `AppError`, `ZodError`, bad JSON, 413, 500 safely | Stack traces or HTML errors leak to clients |
| `apps/api/src/modules/auth/auth.schemas.ts` | Request validation | `signupSchema`, `loginSchema` | Validates bounds, normalizes email, strips unknown fields | Invalid input or client-supplied `role` reaches service |
| `apps/api/src/modules/auth/auth.queries.ts` | Parameterized user SQL | `createFanUser`, `findUserAuthByEmail`, `findUserById` | Isolates SQL and forces `role = 'fan'` on signup | SQL injection risk or accidental mass assignment |
| `apps/api/src/modules/auth/auth.service.ts` | Auth business logic | `signupFan`, `loginUser` | Coordinates hashing, `23505` conflict, generic `401`, JWT | Duplicate email races or user-enumeration leaks |
| `apps/api/src/modules/auth/auth.routes.ts` | HTTP route wiring | `createAuthRouter` | Connects `/signup`, `/login`, `/me` | Auth API unavailable |
| `apps/api/src/utils/jwt.ts` | Token sign/verify | `signAccessToken`, `verifyAccessToken` | Pins `HS256` and validates `sub` & `role` claims | Algorithm-confusion or malformed payload bugs |
| `apps/api/src/utils/password.ts` | Password hashing | `hashPassword`, `verifyPassword` | Encapsulates Argon2id parameters | Plaintext or weak password storage |

### Frontend (`apps/web`)

| File | Responsibility | Key Functions / Exports | Why It Exists | If Removed |
| --- | --- | --- | --- | --- |
| `apps/web/src/main.tsx` | App bootstrap | `createRoot` | Imports self-hosted fonts, theme CSS, and mounts React | Blank screen |
| `apps/web/src/App.tsx` | Route definitions | `App` | Wraps providers and maps `/`, `/login`, `/signup`, `/account`, `/admin`, `*` | No navigation |
| `apps/web/src/contexts/AuthContext.tsx` | Session state & recovery | `AuthProvider`, `restoreSession`, `signup`, `login`, `logout`, `expireSession` | Centralizes auth, race guards, reconnect retry, `startTransition` logout | Auth state desyncs across header and pages |
| `apps/web/src/contexts/auth-state.ts` | Pure auth helpers | `isRequestCurrent`, `readStoredToken`, `writeStoredToken` | Keeps race-guard and `sessionStorage` logic unit-testable | Harder to test and guard stale responses |
| `apps/web/src/contexts/ThemeContext.tsx` | Theme state | `ThemeProvider`, `toggleTheme`, `setThemePreference` | Syncs OS preference, `localStorage`, `<meta name="color-scheme">`, cross-tab storage | Manual theme switching breaks or drifts |
| `apps/web/src/services/api.ts` | Typed `fetch` client | `apiRequest`, `buildApiPath`, `ApiError` | Enforces relative `/api`, header+body timeout, error classification | Inconsistent errors, hanging fetches, lost sessions |
| `apps/web/src/components/auth/ProtectedRoute.tsx` | Route guard | `ProtectedRoute` | Handles restoring spinner, transient retry, login redirect, access denied | Flash of protected/login content |
| `apps/web/src/pages/HomePage.tsx` | Match Centre screen | `HomePage`, `loadMatch`, `handleShare` | Fetches `/api/matches`, handles share, retry, online recovery | No homepage |
| `apps/web/src/components/matches/MatchScoreboard.tsx` | Broadcast scoreboard | `MatchScoreboard`, `LiveScoreData` | Renders floodlit stadium + teams, ready for Day 2 live scores | No signature UI |
| `apps/web/src/pages/LoginPage.tsx` | Sign in page | `LoginPage` | Accessible form with `autoComplete`, generic error, safe redirect | Users cannot sign in |
| `apps/web/src/pages/SignupPage.tsx` | Sign up page | `SignupPage` | Validates locally, never sends `confirmPassword` or `role` | Users cannot register |
| `apps/web/src/pages/AccountPage.tsx` | Profile & appearance | `AccountPage` | Shows real user fields, 3-state theme picker, sign out | No account management |
| `apps/web/src/pages/AdminPage.tsx` | Admin runtime view | `AdminPage`, `loadStatus` | Displays real `/api/admin/status` metrics & handles role revocation | No admin status view |

### Infrastructure

| File | Responsibility | Why It Exists |
| --- | --- | --- |
| `package.json` | Root npm workspaces & scripts | Single command surface for dev, build, test, lint, DB |
| `packages/shared/src/index.ts` | Shared TypeScript types & constants | Prevents API/frontend contract drift (`DEMO_MATCH_ID`, `PublicUser`, etc.) |
| `database/migrations/001_initial_schema.sql` | Initial relational schema | Versioned DB invariants for users, matches, cycles, and balls |
| `compose.yaml` | Local PG + optional `prod` app profile | Safe `127.0.0.1:5434` dev DB plus reproducible containerized stack |
| `Dockerfile` | Multi-stage production image | Reproducible, non-root `node:22-bookworm-slim` build with native Argon2 |
| `railway.json` | Railway deployment settings | Pins `RAILPACK` builder, build/pre-deploy/start commands, and `/api/readiness` |

---

## C. 40 Interview Questions & Concise Answers

1. **Why this stack?** Proven, boring reliability: TypeScript + Express + PostgreSQL + React + Vite keep every layer easy to reason about, test, and scale without ORM or framework lock-in.
2. **Why TypeScript?** Strict mode catches mismatched API payloads, nullable fields, and bad refactors at compile time instead of during a live match.
3. **Why a monorepo?** Sharing `@krikbuzz/shared` types ensures the backend and frontend agree on roles, matches, and error shapes from one source of truth.
4. **Why PostgreSQL over MongoDB?** Cricket data needs strict invariants (unique sequence per match, valid cycle ownership, consistent run totals) and transactional updates—ideal for PostgreSQL.
5. **Why direct SQL instead of Prisma?** Zero hidden queries or generated client overhead, full control over row locks, advisory locks, and composite foreign keys.
6. **What is a database migration?** A versioned, ordered SQL script tracked in `schema_migrations` so every environment reaches the exact same schema reproducibly.
7. **Why PostgreSQL advisory locks?** `pg_advisory_lock` prevents two booting replicas from applying the same migration concurrently.
8. **How does connection pooling work?** `pg.Pool` reuses up to 15 open TCP connections across requests instead of paying TCP/TLS/auth setup per query.
9. **What happens during concurrent signup?** Both requests pass app logic, hash their password, and run `INSERT`. PostgreSQL's `UNIQUE (email)` lets one commit (`201`) and rejects the other (`23505` → `409`).
10. **Why hash passwords?** If the database leaks, attackers cannot read plaintext passwords or reuse them on other sites.
11. **How does Argon2id work?** It is a salted, memory-hard hashing function combining resistance to GPU cracking (Argon2d) and side-channel attacks (Argon2i).
12. **How does JWT authentication work?** The server signs a header + payload (`sub`, `role`, `exp`) with `JWT_SECRET`. Clients send `Authorization: Bearer <token>`, and the server verifies the signature and expiration.
13. **Authentication vs authorization?** Authentication verifies *who* you are (`authenticate` middleware → `401`). Authorization checks *what* you can do (`requireRole('admin')` → `403`).
14. **Why re-read the user's role from PostgreSQL?** So deleting a user or demoting an admin takes effect on the very next request rather than waiting up to `1h` for the JWT to expire.
15. **Can someone become admin via frontend state?** No. Even if they bypass `ProtectedRoute` in DevTools, `/api/admin/status` checks `req.user.role` loaded from PostgreSQL on the server.
16. **401 vs 403?** `401` = unauthenticated (no/bad/expired token). `403` = authenticated, but insufficient permissions.
17. **How do parameterized queries stop SQL injection?** User values are sent separately as `$1`, `$2` parameters; PostgreSQL never parses them as executable SQL syntax.
18. **Why rate-limit auth endpoints?** To slow down credential stuffing and CPU exhaustion from expensive Argon2id verification.
19. **What is CORS?** A browser policy controlling which origins can read cross-origin responses. We allowlist `CLIENT_ORIGIN` explicitly (and use same-origin serving in prod).
20. **What does Helmet do?** Sets defensive HTTP headers including CSP (`script-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options`, and HSTS.
21. **Why `sessionStorage`?** It scopes the Bearer token to one browser tab and clears automatically when the tab closes—less persistent than `localStorage`.
22. **Its security limitations?** JavaScript can still read `sessionStorage` if an XSS flaw exists. Mitigations: strict Helmet CSP, React auto-escaping, zero `dangerouslySetInnerHTML`. HttpOnly cookies + CSRF would be stronger long-term.
23. **Does logout invalidate a copied JWT immediately?** No—Day 1 uses stateless JWTs without a server denylist. Logout removes the client copy immediately, while a stolen token remains valid until `exp` (`1h`).
24. **How do you stop stale auth responses?** Every transition increments `requestSeqRef` and aborts prior `AbortController` requests; late responses are dropped if `isRequestCurrent()` returns `false`.
25. **Why separate `/api/health` and `/api/readiness`?** Health checks whether Node can serve HTTP (even during a DB outage); readiness checks whether PostgreSQL answers so load balancers route traffic safely.
26. **Why did losing a DB connection crash Node?** In `pg`, an unhandled `'error'` event emitted by an idle client becomes an uncaught exception and exits Node.
27. **How did you fix it?** Attached `pool.on('error', ...)` in `apps/api/src/db/pool.ts` to log a warning while `pg` discards the dead client and opens a fresh one on the next query.
28. **Why separate `app.ts` and `server.ts`?** So Supertest imports `createApp()` without binding a TCP port or running shutdown handlers.
29. **How does Express serve React production assets?** `express.static(apps/web/dist, { index: false })` serves compiled JS/CSS/images with MIME types and cache headers; extensionless `GET`/`HEAD` requests fall back to `index.html`.
30. **Why must `/api/*` precede SPA fallback?** Otherwise typos like `/api/typo` would return `200 text/html` instead of `404 application/json`.
31. **How does multi-stage Docker building work?** Stage 1 (`build`) installs devDependencies and compiles TypeScript/Vite. Stage 2 (`runtime`) copies only compiled `dist/`, SQL files, and `--omit=dev` packages—smaller and safer.
32. **Why run as non-root (`USER node`)?** Limits blast radius if a runtime vulnerability is ever exploited inside the container.
33. **Why separate `match_cycles`?** The `demo` match replays repeatedly; `match_cycles` preserves each game's history cleanly while enforcing at most one `active` cycle.
34. **Why does every delivery need `seq`?** To order deliveries monotonically across cycles, detect gaps, and replay missed balls after reconnects.
35. **Why can't over number be used for replay?** Illegal deliveries (wides, no-balls) repeat the same displayed ball number, and new cycles reset overs back to `0.1`.
36. *(Planned — Day 2)* **How will WebSockets integrate?** Attach a WebSocket server to the HTTP server created in `server.ts`, handling upgrades on the already-reserved `/ws` path.
37. *(Planned — Day 2)* **How will reconnect recovery work?** Clients send `?matchId=demo&since=<lastSeq>`, fetch missed balls from PostgreSQL (`WHERE seq > $since ORDER BY seq`), and deduplicate by `seq`.
38. *(Planned — Day 5)* **How will Redis support two instances?** Both replicas subscribe to Redis Pub/Sub so whichever instance generates a ball publishes it once, and both push it to their own WebSocket clients.
39. *(Planned — Day 2/5)* **How to avoid duplicate delivery generation?** Atomic transactional `UPDATE matches SET last_seq = last_seq + 1 ... RETURNING last_seq` + `INSERT INTO balls`, backed by `UNIQUE (match_id, seq)` and a coordinated simulator lease across replicas.
40. *(Planned — scale analysis)* **What breaks first at 100,000 concurrent fans?** I’d first measure memory and open file descriptors per connection. During a delivery burst, I’d also track outbound bandwidth, event-loop lag and the 99th percentile of delivery latency. A 1 KB update sent to 100,000 fans means about 100 MB of outbound data per ball before protocol overhead. Redis Pub/Sub can distribute each update to several WebSocket servers, but each server still has to send it to its fans. I’d cap per-client queues so slow connections can’t exhaust memory, then let disconnected fans replay from their last `seq`. I’d load-test a mass reconnect separately to see how much replay traffic PostgreSQL can handle.

---

## D. Actual Day 1 Bugs Encountered & Lessons Learned

| Bug | Symptom | Root Cause | Fix & Verification | Lesson |
| --- | --- | --- | --- | --- |
| **PG idle disconnect crash** | Node exited when an idle DB connection dropped | Unhandled `pg.Pool` `'error'` event | Added `pool.on('error')` (`dc29b53`); verified via `pg_terminate_backend` test | Always handle emitter error events on pools |
| **Unsafe test DB guard** | Substring check could allow resetting non-test DBs | Weak `.includes('test')` & unchecked query params | Strict `_test` regex, distinct from `DATABASE_URL`, verified `SELECT current_database()` (`dc29b53`) | Verify live target identity before destructive tests |
| **Clean-checkout typecheck fail** | `apps/api` failed if `packages/shared` wasn't built first | Exports pointed only to `./dist` | Root `typecheck` builds `@krikbuzz/shared` first (`9888fb2`) | Test builds from a clean state |
| **JWT expiry config bug** | Numeric string `'60'` treated as 60 **ms** by `jsonwebtoken` | Library quirk for numeric strings | Strict regex requiring `s/m/h/d/w` unit, converted to integer seconds (`dc29b53`) | Validate unit semantics at startup |
| **Tailwind v4 button contrast** | Light-mode primary CTA text rendered dark on royal blue | Unlayered `a`/`button { color: inherit }` beat `@layer utilities` | Wrapped base resets in `@layer base` (`b50e06a` → refined); visually verified white on `#155EEF` | Always inspect real rendered UI, not just code |
| **Railway ignored `railway.json` initially** | First deploy skipped pre-deploy settings | Service overrides needed in Railway dashboard | Configured build/pre-deploy/start/healthcheck on service and pinned `RAILPACK` (`b75f5e4`) | Verify effective deployed settings |
| **Response-body timeout gap** | Stalled JSON body after headers hung forever | Timeout cleared right after `fetch()` resolved | Kept `AbortController` timer active through `response.json()` (`d8befc4`) | Timeout the entire HTTP body read |
| **Auth race conditions** | Slow `/me` or superseded login could overwrite state | Async completion order not guarded | Added `requestSeqRef` + `AbortController` across all auth transitions (`d8befc4`) | Guard async state with generation counters |
| **Sign-out redirect race** | Protected route redirected to `/login` during home nav | Auth state update ran at higher priority than Router nav | Wrapped logout state clears in `startTransition()` (`212599b`) | Keep coupled React 19 state + navigation transitions aligned |

---

## E. Five-Minute Demo Script

- **0:00–1:00 (Product & opening):** Open `https://krikbuzz-api-production.up.railway.app`. Show the floodlit Match Centre scoreboard loading the real `demo` fixture from PostgreSQL. Explain that Day 1 intentionally shows `SCHEDULED` with no fabricated scores.
- **1:00–2:00 (UI, themes, responsive):** Toggle light ↔ dark mode, refresh to prove CSP-safe persistence (`/theme-init.js`), click **Share match**, and resize to mobile (`390px`) to show `IND vs AUS` and clean stacking.
- **2:00–3:00 (Auth & session):** Open `/signup` or `/login`, point out password show/hide and inline validation, sign in with a test fan account, refresh `/account` to prove `/api/auth/me` session restoration. Ready file: `apps/web/src/contexts/AuthContext.tsx`.
- **3:00–4:00 (Authorization):** As a fan, visit `/admin` → Access Denied (and mention `/api/admin/status` returns `403` server-side). Sign in as admin (never display the password) to show live runtime/DB metrics. Ready file: `apps/api/src/middleware/auth.ts`.
- **4:00–5:00 (DB, Docker, roadmap):** Open `database/migrations/001_initial_schema.sql` and `Dockerfile`. Mention `UNIQUE(match_id, seq)`, `match_cycles`, non-root Docker build, private Railway PostgreSQL, and how Day 2 plugs the 2.5s simulator and `/ws` straight into this foundation.

---

## F. Working With AI Assistance

I used AI assistance as a pairing accelerator while owning the architecture, review, and verification: breaking the assessment into scoped daily sessions (Day 1 = foundation, auth, UI, Docker, docs), reviewing generated code rather than accepting it blindly, running real PostgreSQL/Docker/browser verification, fixing bugs uncovered by tests and visual inspection (such as the idle pool crash, Tailwind `@layer base` contrast bug, response-body timeout, and logout transition race), and keeping unbuilt future features honestly separated from working code.
