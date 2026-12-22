# Day 2 Session 2.1C — Storage & Replay Benchmark Note

All measurements below were run against a dedicated local PostgreSQL 16 database (`krikbuzz_benchmark`) on `127.0.0.1:5434` with `SIMULATOR_ENABLED=false` (scheduler off). No Railway or production resources were touched.

## 1. Reproduction Commands

```bash
# 1. Create and migrate the isolated benchmark database
docker exec krikbuzz_postgres psql -U krikbuzz -d krikbuzz_dev -c "CREATE DATABASE krikbuzz_benchmark"
DATABASE_URL=postgresql://krikbuzz:krikbuzz_local_dev@127.0.0.1:5434/krikbuzz_benchmark \
  npm run db:deploy --workspace=@krikbuzz/api

# 2. Load 100,000 seeded balls (seed=20261221), VACUUM (ANALYZE), measure storage & EXPLAIN
node --import tsx scripts/benchmark/seed-100k.ts

# 3. Benchmark HTTP replay (warm cache, RSS, backpressure, parallel load)
node --import tsx scripts/benchmark/benchmark-http-replay.ts

# 4. Run 3,000-delivery write stress test through SimulatorService (WAL & HOT updates)
node --import tsx scripts/benchmark/benchmark-write-stress.ts

# 5. Estimate AI commentary storage overhead (10,000-ball NULL vs 100–150 char comparison)
node --import tsx scripts/benchmark/benchmark-commentary.ts
```

> **Note on bulk loading vs. normal writes**: `seed-100k.ts` uses batched `UNNEST` inserts to load 100,000 deliveries in ~8.9 s so storage and replay can be measured quickly. Production deliveries run one-at-a-time inside `advanceMatch` transactions, which is measured separately by `benchmark-write-stress.ts`.

---

## 2. Measured Storage & Write-Path Results

### 100,000-Ball Fixture (`VACUUM (ANALYZE)` applied before measuring)
- **Seed**: `20261221` | **Verified balls**: `100,000` (`seq` `1..100000`, `matches.last_seq = 100000`)
- **Cycles**: `430` total; final cycle (`430`) is **incomplete** (`status = 'active'`, 148 balls, innings 2, overs `3.5`)

| Table | Rows | Table + TOAST (bytes) | Indexes (bytes) | Total (bytes) |
| --- | ---: | ---: | ---: | ---: |
| `balls` | 100,000 | 22,740,992 | 7,667,712 | 30,408,704 |
| `match_cycles` | 430 | 1,097,728 | 172,032 | 1,269,760 |
| `match_runtime_state` | 1 | 98,304 | 16,384 | 114,688 |
| `matches` | 1 | 49,152 | 16,384 | 65,536 |

- **Measured sum (4 tables)**: `31,858,688` bytes (~30.38 MiB) | **Full `krikbuzz_benchmark` DB**: `39,861,271` bytes (~38.01 MiB)
- **Per-ball `balls` footprint**: **227.41 B/ball** (table+TOAST), **304.09 B/ball** (table+TOAST+indexes)
- **Representative replay batch `EXPLAIN (ANALYZE, BUFFERS)`** (`seq > 99500 AND seq <= 100000 LIMIT 500`):
  - Uses `Index Scan using balls_match_seq_unique on balls b` (`actual time=0.041..0.174 ms`, `Buffers: shared hit=20`), hash-joined to `match_cycles` (`32 kB`); total execution time **1.596 ms**.

### 3,000-Delivery Write Stress Test (`advanceMatch` tight loop)
- **Throughput**: `3,000` deliveries in `17,995 ms` (**166.71 deliveries/sec**) — ~417× faster than the 2.5 s production cadence, giving autovacuum far less time per delivery than production.
- **Snapshot size (`match_runtime_state.state_json`)**: Cycle 1 = `3,357 B`, Cycle 5 = `3,357 B`, Cycle 10 = `3,361 B` (bounded; no unbounded history growth).
- **WAL generated (instance-wide sample, no other active writers)**: `8,173,528` bytes total (**2,724.51 B/delivery**).
- **Tuple churn & autovacuum** (sampled ~1.5 s after run, before manual vacuum):
  - `matches`: `2,864` updates, `2,864` HOT updates (**100%** HOT), `59` estimated dead tuples, `0` autovacuums.
  - `match_runtime_state`: `2,863` updates, `2,702` HOT updates (**94.38%** HOT), `160` estimated dead tuples, `1` autovacuum during the run.
  - *Limitation*: A ~18 s burst is too short to prove long-term autovacuum equilibrium over weeks, though high HOT-update ratios keep heap bloat minimal.

### AI Commentary Storage Estimate (10,000-ball comparison)
- Without commentary (`NULL`): `3,072,000` bytes total (`2,318,336` table + `753,664` indexes)
- With varied 100–150 char commentary (avg `101.64` chars): `4,177,920` bytes total (`3,416,064` table + `761,856` indexes)
- **Estimated incremental cost**: **+109.77 B/ball** table+TOAST (**+110.59 B/ball** total with indexes).

### Storage Projections (34,560 deliveries/day at 1 ball / 2.5 s)
- **14-day evaluation scenario** (`483,840` balls): ~**140.3 MiB** base `balls` (~**197 MiB** with `match_cycles` + estimated commentary).
- **41-day upper bound** (`1,416,960` balls, through Jan 31): ~**410.9 MiB** base `balls`, ~**429 MiB** with `match_cycles`, and ~**578 MiB** including estimated commentary.
- **Unmeasured material costs**: WAL retention/archiving, Railway automated backups, B-tree index bloat over time, and future predictions/chat tables. Railway volume limits were not queried from the dashboard in this session.

---

## 3. HTTP Replay Benchmark Results

- **Process isolation**: The API server runs in a dedicated child Node.js process (`api-server-worker.ts`) while the load client runs in a separate process, preventing client-side JSON parsing from competing on the API's event loop or inflating its RSS.
- **Compression**: Disabled at the Express layer (`Content-Encoding: null`).
- **Loopback caveat**: All HTTP tests ran on `127.0.0.1` (zero remote WAN latency, API and client still share host CPU cores; Railway's edge proxy may apply gzip/brotli).

| Case | Concurrency | Requests | Errors / Validation Failures | Returned Balls | p50 / TTFB | p95 / Total |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `since=99900` | 10 | 150 | 0 / 0 | 100 (`99901..100000`) | `37.16 ms` | `92.61 ms` |
| `since=100000` | 10 | 150 | 0 / 0 | 0 | `10.90 ms` | `16.28 ms` |
| `since=0` (warm cache, 3 runs) | 1 | 3 | 0 / 0 | 100,000 (`1..100000`) | TTFB `11.60–16.72 ms` | Total `2.32–2.37 s` |

- **Full `since=0` payload**: `70,049,807` bytes (~66.80 MiB, **700.50 B/ball** uncompressed JSON), verified with strict `{"balls":[...]}` framing and contiguous sequence checks.
- **API process `VmRSS`** (sampled every 100 ms from `/proc/<apiPid>/status`): baseline `145.6–152.9 MB`, peak `148.4–155.0 MB`, delta **`+2.14 MB` to `+6.70 MB`** (streaming avoids buffering the 66.8 MiB payload).
- **Throttled backpressure run** (`7.84 s` download, 150 samples): `maxPoolTotal = 10`, `minPoolIdle = 9`, `maxPoolWaiting = 0`, `maxIdleInTransactionSessions = 0`, `maxActiveQueriesDuringThrottle = 1` — confirms connections are released between 500-ball batches.
- **5 parallel `since=0` replays** (`wallClock = 11.06 s`, `avg = 9.79 s`, all 5 intact, 0 errors):
  - `/api/health`: `p50` rose from `2.20 ms` → `65.16 ms` (`p95`: `2.82 ms` → `106.99 ms`, 0 errors).
  - `/api/matches`: `p50` rose from `5.54 ms` → `147.92 ms` (`p95`: `7.00 ms` → `237.03 ms`, 0 errors).
  - **Biggest bottleneck**: Because `/api/health` does not touch PostgreSQL and the client ran in a separate process, its latency jump under parallel replays isolates the bottleneck to the API server's single-threaded Node.js event-loop CPU (`JSON.stringify` and socket writes across 500-ball batches).
- **Uncompressed `since=0` wire-size projections**:
  - 14-day scenario (`483,840` balls): ~**338.9 MB** (~323.2 MiB) uncompressed.
  - 41-day upper bound (`1,416,960` balls): ~**992.6 MB** (~946.6 MiB) uncompressed (~1.15 GB with commentary).
  - *Tradeoff*: Preserving the `since=0` contract is safe for short-lived demos, while gzip/brotli at the proxy or an explicit retention floor (e.g., archiving older cycles) would be needed if multi-week full-history replays become common.

---

## 4. Plain-Language Architecture Notes

1. **Why sequence, ball, score snapshot, and RNG state commit together**:
   If the sequence number, ball row, scoreboard snapshot, or PRNG state were saved in separate transactions, a crash in between could leave a ball persisted with a stale score, or advance the RNG without saving the ball. Committing all four inside one PostgreSQL transaction guarantees every committed ball matches the exact score and RNG state that produced it.
2. **How reconnecting clients and high-water marks work**:
   A client remembers the highest `seq` it has already processed and requests `GET /api/matches/demo/balls?since=<lastSeq>`. Before streaming starts, the server reads `matches.last_seq` once as a fixed `highWaterSeq`. Even if the simulator commits new balls while the stream is in flight, the HTTP replay stops cleanly at `highWaterSeq`, and the client picks up anything newer via its live WebSocket subscription (or another `since` request).
3. **Why slow HTTP replay does not hold a PostgreSQL connection**:
   The replay endpoint fetches 500 balls, releases the `pg` pool connection immediately, and writes that batch to the HTTP socket (awaiting `'drain'` if the client is slow). Between batches, no PostgreSQL connection or transaction is held, though the Node.js process still pays CPU (`JSON.stringify`), network bandwidth, and open socket file descriptor time until the client finishes or disconnects.
4. **What this tells us about scaling & WebSocket testing**:
   PostgreSQL index-backed replay (`1.6 ms` per 500-ball batch) and single-row simulator writes (`166.7 balls/s`) have massive headroom. The main scaling pressure is Node.js event-loop CPU when multiple clients request huge `since=0` JSON replays simultaneously. Day 2.2 WebSockets will need separate fan-out testing because broadcasting one ball every 2.5 s to many connected sockets is a pub/sub and socket-write workload rather than a database-read workload.
