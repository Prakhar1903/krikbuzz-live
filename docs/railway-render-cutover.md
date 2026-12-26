# Railway to Render PostgreSQL cutover

Goal: keep the existing Krikbuzz API service and `https://krikbuzz-api-production.up.railway.app` through **31 January 2027** with no out-of-pocket spending. The URL stays assigned to the existing Railway service. Expect an interruption while the API is stopped. This checklist does not authorize a cloud change.

## Local evidence

Run `node --import tsx scripts/benchmark/rehearse-restore.ts` from the main checkout to reproduce the PostgreSQL 17 test. The fixture had 100,000 synthetic balls, seed `20261221`, and 430 cycles.

| Check | Measured locally |
| --- | --- |
| Custom-format archive | 5,563,155 bytes |
| Dump / copy / restore | 714 ms / 4 ms / 757 ms |
| Source / restored database | 48,278,675 / 44,723,347 bytes |
| Peak allocated space | 234,172,416 bytes during restore, including both archive copies and 117,452,800 bytes of WAL inside the cluster |
| REST replay | `since=0` returned 1–100000. `since=99400` returned 99401–100000. |
| WebSocket replay and live handoff | `since=99400` delivered 99401–100000, then live ball 100001. |
| First write after restore | The simulator advanced from 100000 to 100001. |

A second local run using the checklist's additional `--single-transaction` option restored in 701 ms, peaked at 234,369,024 allocated bytes, and repeated the same REST, WebSocket, and 100001 checks.

The peak covers two databases in a single local cluster. It is neither a Render sizing measurement nor an estimate of downtime. The rehearsal verified the fixture, simulator state, migration history and replay. Test the actual source schema, live data, network path and target storage separately.

## 0. Preflight checks

These commands are for a separately authorized rehearsal. Use an isolated Railway probe with the intended region, network policy, Node runtime, and approved app revision. Use a dedicated Render database named `krikbuzz_preflight_test`. Give the rehearsal no production database credentials or AI keys. Do not attach the probe to the public domain or production WebSockets. Remove any temporary access and resources after the rehearsal.

### TLS and reachability

- [ ] In **Render → PostgreSQL → Info → External connection**, record the full hostname and database name. Under **Networking**, check the permitted source IPs. Verify the actual Railway egress path from the probe and check it again after switching plans, when region or egress may change. Do not assume a stable outbound IP or widen the allowlist to make a failing test pass. Record any proposed access change for approval. [Render external connections and access controls](https://render.com/docs/postgresql-creating-connecting#external-connections)
- [ ] For libpq, prepare a private service entry named `kb_render_preflight` with the exact external hostname, `dbname=krikbuzz_preflight_test`, `sslmode=verify-full`, and an appropriate trusted CA bundle. Set `connect_timeout=5` and supply credentials as in step 2. Run the following from the approved Railway environment if libpq is available. Confirm the expected database, TLS 1.2 or newer, and a successful hostname check by the client.

```bash
psql -X -v ON_ERROR_STOP=1 --dbname='service=kb_render_preflight' \
  -c 'SELECT current_database(), 1 AS ok, ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()'
```

- [ ] Probe the actual app client from the built app's repository root. The existing pool passes `DATABASE_URL` to `pg` as-is, so a separate probe that injects an SSL options object could pass while the app fails. Use the intended app URL format with `?sslmode=verify-full` (or `&sslmode=verify-full` if it already has query parameters), its full Render hostname, and the rehearsal credentials. Set `KB_RENDER_PROBE_URL` as a secret and `KB_RENDER_PROBE_HOST` as the expected external hostname. Keep certificate and hostname verification enabled.

```bash
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { createDatabasePool } from './apps/api/dist/db/pool.js';

let pool;
try {
  const url = new URL(process.env.KB_RENDER_PROBE_URL ?? '');
  const expectedHost = process.env.KB_RENDER_PROBE_HOST;
  assert.equal(url.protocol, 'postgresql:');
  assert(expectedHost && url.hostname === expectedHost);
  assert.equal(url.pathname, '/krikbuzz_preflight_test');
  assert.deepEqual(url.searchParams.getAll('sslmode'), ['verify-full']);
  for (const key of ['host', 'hostaddr', 'dbname', 'database']) {
    assert(!url.searchParams.has(key));
  }
  pool = createDatabasePool(url.href);
  const { rows } = await pool.query({
    text: 'SELECT current_database() AS db, 1 AS ok, ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()',
    query_timeout: 5000,
  });
  const [row] = rows;
  assert.equal(row?.db, 'krikbuzz_preflight_test');
  assert.equal(row?.ok, 1);
  assert.equal(row?.ssl, true);
  assert.match(row.version, /^TLSv1\.[23]$/);
  console.log('PASS: app pool reached the expected rehearsal database over verified TLS');
} catch {
  console.error('FAIL: verify the probe URL, trust store, allowlist, and Railway egress privately');
  process.exitCode = 1;
} finally {
  await pool?.end();
}
JS
```

- [ ] No-go on certificate or hostname errors, unexplained connection timeouts, allowlist mismatch, an unexpected database, or plaintext. An SSL flag from PostgreSQL confirms encryption. Hostname validation comes from the client's verified TLS settings. A green laptop test is useful for triage but does not establish the Railway path.

### Transfer and restore

- [ ] Generate a synthetic archive from an isolated local fixture matching the deployed schema. Configure `kb_preflight_fixture` to use only the private local PostgreSQL socket and database `rehearsal_source_test`. Keep `kb_source` and `kb_target` reserved for the separately approved cutover. Check both rehearsal service definitions privately before running commands.
- [ ] Record the verified local baseline of **5,563,155 bytes**, **714 ms** dump, **4 ms** local copy, and **757 ms** restore. At 10 or 50 Mbps the payload alone would take about **4.45 s** or **0.89 s**, respectively. Exclude handshake, protocol overhead, retransmission, and server processing from those estimates. Label a timed `pg_restore` against Render as **combined network and restore time**. A local copy cannot measure the network stage. If the staging host differs from the backup host, time the actual copy separately and verify SHA-256 on both ends before restoring.

```bash
set -euo pipefail
umask 077
preflight_dir=$(mktemp -d "${BACKUP_ROOT:?}/krikbuzz-preflight.XXXXXX")
fixture_db=$(psql -XAt -v ON_ERROR_STOP=1 --dbname='service=kb_preflight_fixture' \
  -c "SELECT current_database() WHERE inet_server_addr() IS NULL")
test "$fixture_db" = rehearsal_source_test

archive="$preflight_dir/synthetic.dump"
/usr/bin/time -p pg_dump -Fc --dbname='service=kb_preflight_fixture' --file="$archive"
test -s "$archive"
pg_restore --list "$archive" > "$preflight_dir/archive-toc.txt"
sha256sum -- "$archive" > "$preflight_dir/archive.sha256"
sha256sum --check -- "$preflight_dir/archive.sha256"

# Run from the approved backup runner with the reviewed Render hostname.
[[ "${KB_RENDER_PROBE_HOST:?}" =~ ^[a-zA-Z0-9.-]+$ ]]
target_dsn="service=kb_render_preflight host=$KB_RENDER_PROBE_HOST dbname=krikbuzz_preflight_test sslmode=verify-full"
target_status=$(psql -XAt -v ON_ERROR_STOP=1 --dbname="$target_dsn" \
  -c "SELECT current_database() || ':' || (SELECT count(*) FROM pg_tables WHERE schemaname = 'public')
      FROM pg_stat_ssl WHERE pid = pg_backend_pid() AND ssl")
test "$target_status" = 'krikbuzz_preflight_test:0'
/usr/bin/time -p pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --dbname="$target_dsn" "$archive"
psql -X -v ON_ERROR_STOP=1 --dbname="$target_dsn" \
  -c 'SELECT pg_database_size(current_database()) AS database_bytes'
```

- [ ] Before restoring, check actual disk availability in the Render dashboard. During and after the run, record the highest observed volume usage, dashboard sampling interval, database bytes, and configured capacity. The SQL size excludes instance WAL and other databases. Use Render's volume metric for the capacity decision, including the projected production dataset, growth, WAL and any rehearsal data that will share the instance. If the dashboard cannot establish adequate headroom, the storage check is unresolved.
- [ ] Pass when the archive checksum is verified, the atomic restore succeeds, replay and state checks pass, and measured network/restore time and projected disk usage fit the approved outage and capacity limits with headroom. Record the timestamp, paths tested, sample size, and any unknowns. Synthetic timings do not guarantee production downtime.

### Railway Free eligibility and runtime reachability

- [ ] Before switching, check **Railway workspace → Plans and Usage** for exact trial expiry, the Free option, credit and reset date, and the project's total resource consumption. Compare peak API RAM against **0.5 GB per service**. Forecast CPU, memory, volume, cross-cloud database traffic, and public replay egress together through 31 January, including any retained Railway Postgres service and other workloads. Compare the total against the actual workspace allowance for each billing period. Confirm the Render expiry also covers the deadline. [Railway Free limits and sleep policy](https://docs.railway.com/pricing/free-plan) · [Render database expiry](https://render.com/docs/free#free-postgres)
- [ ] Before switching, run the isolated API against the rehearsal target. Keep background jobs off except the simulator for the explicitly approved cadence test. Verify readiness, TLS, and ordered replay. The before-switch probe verifies the current network path only. Confirm separately that the plan change can be reversed or that an approved recovery path exists.
- [ ] After switching and redeploying the existing service, recheck TLS, the exact hostname, readiness, and ordered REST and WebSocket replay. For the **unattended cadence** check, sample the last sequence through a direct read-only connection to Render, then close all test browsers and sockets and stop test probes against Railway for **at least 15 minutes**, beyond Railway's documented idle window. Query Render directly again before waking the API. Verify that the sequence increased continuously and inspect contiguous rows and recorded delivery timestamps during the window for gaps against the three-second requirement. Then reopen the public URL and verify live delivery and reconnect. HTTP polling or synthetic keep-alives against the API during the window would invalidate the test.
- [ ] No-go if eligibility, post-switch connectivity, memory, credit, expiry, or uninterrupted simulator cadence cannot be established. Do not claim Trial behavior proves Free behavior. A plan switch can stop the API and requires its own approval and post-switch verification.

## 1. Preflight and rehearsal

- [ ] Record the exact Railway trial expiry, the deployed Git SHA, the existing service and domain, and the original `DATABASE_URL` or Railway variable reference in a private credential store. Name the operator and approver, set an outage limit, and agree when to abandon the cutover. Keep code and schema changes out of this window.
- [ ] Provision Render Free only after approval. Around 10 January gives a 30-day database until around 9 February. Confirm the dashboard expiry is after 31 January, that 1 GB can hold the current data plus projected growth, and that both the rehearsal restore and the final restore have headroom. Render allows one Free instance per workspace. If the same instance is used for practice, use a separate disposable database and ensure the final target is empty and has enough capacity before freezing production. [Render Free PostgreSQL](https://render.com/docs/free#free-postgres)
- [ ] Verify the Railway source is reachable from the backup runner using an approved connection path. Confirm PostgreSQL major versions, install compatible `pg_dump` and `pg_restore` tools, and check that Render supports all source extensions and grants required by the app. Check ownership remapping and the permissions needed by Railway's pre-deploy command. Use the same toolchain for practice and cutover.
- [ ] Test the **full Render external hostname** from the actual Railway runtime or an isolated probe in the same Railway environment. Use TLS and verify the certificate and hostname with the client trust store. For libpq use `sslmode=verify-full` with a trusted CA store. For the app's installed `pg` version, test the exact `DATABASE_URL` and TLS settings that will be deployed. Keep credentials in service variables. Verify Render's allowlist works with actual Railway egress; record any required public-access decision before proceeding. Test `SELECT 1` and `SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()` and require a successful TLS connection. A laptop connection alone does not prove Railway reachability. [Render external connections](https://render.com/docs/postgresql-creating-connecting#external-connections)
- [ ] Rehearse dump, restore, pre-deploy, and app startup against an isolated target using the planned network path. Measure elapsed transfer time, disk pressure, and simulator write latency. Disable autonomous simulator, commentary, and push jobs on the rehearsal app and omit provider credentials. Record the expected deploy time and how the exact approved revision will be deployed after stopping the current deployment.
- [ ] Prove that rollback has a correctly sized **empty** destination available if a reverse restore is needed. The old Railway volume may lack room for a second copy. An empty database name alone does not prove disk headroom. Treat inability to do a safe reverse migration as a no-go unless the operator explicitly accepts repair-forward-only recovery.

## 2. Prepare the backup commands

Create private libpq service entries named `kb_source` and `kb_target` with the approved host, port, database, TLS and user settings. Supply passwords through a private `PGPASSFILE` with mode `0600` or an approved secret store. Keep both service definitions and archive paths off Git. Run with shell tracing disabled. Use an approved local encrypted filesystem with space for the dump and its verification copy. The archive contains private application data.

```bash
set -euo pipefail
umask 077
# BACKUP_ROOT must point to an existing private encrypted directory.
backup_dir=$(mktemp -d "${BACKUP_ROOT:?}/krikbuzz-cutover.XXXXXX")
archive="$backup_dir/railway-final.dump"
restore_archive="$backup_dir/railway-final-copy.dump"

# Run the dump only after completing the writer freeze in step 3.
/usr/bin/time -p pg_dump --dbname='service=kb_source' --format=custom --file="$archive"
test -s "$archive"
pg_restore --list "$archive" > "$backup_dir/archive-toc.txt"
cp -- "$archive" "$restore_archive"
cmp -- "$archive" "$restore_archive"
sha256sum -- "$archive" "$restore_archive" > "$backup_dir/archive-checksums.txt"
```

Before using either service entry, run `psql -X --dbname='service=kb_source' -c '\conninfo'` or the equivalent for `kb_target` in the private terminal and confirm the intended server and database. Include elapsed time and file size in the cutover record. Keep the verified dump for rollback.

## 3. Freeze Railway writers and restore Render

- [ ] Start the approved window and block concurrent deploys. In Railway, open **krikbuzz-api → Deployments** and use the active deployment's **⋯ → Remove** action, or the reviewed equivalent that stops the deployment while retaining the service and domain. Wait until all instances are stopped and no deploy is in progress. Stop other jobs and clients with write access. A front-end maintenance page or `SIMULATOR_ENABLED=false` alone cannot freeze chat, predictions, admin routes or workers. If the old writer can still restart or accept a mutation, stop the cutover. [Railway deployment actions](https://docs.railway.com/deployments/deployment-actions)
- [ ] Inspect source `pg_stat_activity`, confirm no app sessions or active writer jobs, and record the frozen snapshot below before dumping. Recheck the snapshot after the dump. An unexplained difference means the freeze failed. Take the final dump using step 2.
- [ ] Confirm the final target has no application tables, jobs or data. **Restore first.** The archive already contains schema, migration history and data. Running `db:deploy` before this restore would create conflicting objects.
- [ ] Restore atomically into the verified empty target. Stop on any error. Keep the frozen source as-is. Recreate or clean a failed target only under separate approval.

```bash
/usr/bin/time -p pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --dbname='service=kb_target' "$restore_archive"
```

### Compare the frozen source and restored target

- [ ] Record row counts for all application tables, including users, matches, balls, cycles, runtime state, predictions, chat and rate-limit state, commentary jobs and cursors, innings summaries, push subscriptions and outbox, Gemini budget, Cloudflare neuron budget, and schema migrations. Compare migration filenames and PostgreSQL sequence positions where applicable.
- [ ] Compare the exact `demo` snapshot from each database with `psql -X -v ON_ERROR_STOP=1` and the appropriate service entry. Verify the ordered replay digest over stored ball rows or compare the actual replay payloads in the rehearsal. Keep data extracts private.

```sql
SET TIME ZONE 'UTC';
SELECT m.id, m.last_seq, count(b.seq) AS balls, min(b.seq), max(b.seq)
FROM matches m LEFT JOIN balls b ON b.match_id = m.id
WHERE m.id = 'demo' GROUP BY m.id, m.last_seq;
SELECT md5(to_jsonb(s)::text) AS runtime_digest
FROM match_runtime_state s WHERE s.match_id = 'demo';
SELECT last_chat_seq FROM match_chat_state WHERE match_id = 'demo';
SELECT last_commentary_seq FROM match_commentary_state WHERE match_id = 'demo';
SELECT filename FROM schema_migrations ORDER BY filename;
```

- [ ] Record the frozen `last_seq` as **N**. No-go on mismatched counts or state, network failures, insufficient disk, or an outage estimate beyond the approved window.

## 4. Switch the existing Railway service

- [ ] Preserve the active Granite provider and 8,000-neuron daily cap. Compare the frozen and restored Cloudflare budget row before starting workers. Verify fresh commentary resumes with the existing cursor, without reprocessing historical deliveries.

- [ ] Keep the old deployment stopped. On **krikbuzz-api → Variables**, replace only `DATABASE_URL` with the verified Render URL and review staged changes. Keep the service, hostname, JWT secret, client origins and existing feature settings. Deploy the approved revision once with the staged variables. Verify its effective target without displaying credentials. [Railway variables](https://docs.railway.com/variables)
- [ ] Treat the deploy as the **writer handoff**. The repository's Railway config runs `npm run db:deploy` before startup, and the app can accept writes as soon as it becomes reachable. Keep Railway PostgreSQL frozen. From this point assume Render may have accepted changes unless you can prove otherwise.
- [ ] Check `/api/health` and `/api/readiness` on the original URL. Health alone does not prove database connectivity. Confirm one simulator is running. Use REST and WebSocket from a captured cursor before **N** to observe the stored tail and first new ball **N + 1**, then continuous ordered delivery. With the scheduler running, do not inject an extra admin delivery just to test sequence continuity.
- [ ] Verify full REST replay from `since=0` in the isolated cross-cloud rehearsal. On production start with a short bounded replay check. Schedule a single full public replay only if the bandwidth allowance can cover it. Probe reconnect across the cutover, open the scoreboard, and verify auth, predictions and chat with approved test accounts. Check cadence with no viewer connected. Separately authorize any 50-client load test or live AI check.
- [ ] Stop and evaluate rollback on readiness failure, unexpected first sequence, replay gaps, or unacceptable write latency. Keep the source and archive available until the acceptance checks and rollback window are complete.

## 5. Rollback

**Before Render has accepted any authoritative writes:** Stop any new deployment on Render's connection first. Establish that neither pre-deploy nor any worker or client wrote relevant state. If uncertain, follow the after-writes path. Restore the saved Railway database reference on the same API service, deploy the approved revision, and check health, readiness, and replay around **N**. Confirm the old source resumes at **N + 1** with only one writer.

**After Render has accepted writes:** Prefer repairing forward if Render remains available. To reverse safely, stop the API and all other writers, record a new frozen high-water mark **R**, take a fresh verified Render dump, and restore it into a **separate empty destination** with enough capacity. Compare counts, state, quotas and replay through **R** before switching. Preserve the old frozen snapshot and keep Render frozen during the reverse handoff. Verify the first new write is **R + 1**. If Render is inaccessible or there is no suitable destination, stop for incident review. Do not restore over the old populated source, switch to a stale database, or reopen writes on both databases.

## 6. Railway Free and expiry checkpoints

- [ ] Make the Trial-to-Free switch after the database cutover is stable, as a separate authorized operation. If the workspace offers Free only at expiry, prepare for Railway stopping the API, then select Free under **Plans** and redeploy the **existing** API service. Confirm the staged and effective `DATABASE_URL` still points to Render. Check HTTPS/WSS, TLS to Render, RAM, outbound usage, and simulator cadence without connected viewers. [Railway Free and Trial](https://docs.railway.com/pricing/free-plan)
- [ ] Monitor Render disk, errors and expiry, and Railway's remaining credit and egress through 31 January. Schedule a verified private export before Render expires and confirm the disposition of both backups and the old Railway volume. Availability through the deadline remains conditional on these checks and the free-tier limits.
