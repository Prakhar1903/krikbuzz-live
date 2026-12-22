import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import pino from 'pino';
import { createDatabasePool } from '../../apps/api/src/db/pool.js';
import { assertBenchmarkDatabase, getBenchmarkDatabaseUrl, percentile, round2 } from './common.js';

interface StreamStats {
  readonly statusCode: number;
  readonly contentEncoding: string | null;
  readonly ttfbMs: number;
  readonly totalMs: number;
  readonly totalBytes: number;
  readonly count: number;
  readonly firstSeq: number | null;
  readonly lastSeq: number | null;
  readonly contiguous: boolean;
  readonly validFrame: boolean;
}

async function readProcessRssBytes(pid: number): Promise<number> {
  const statusText = await fs.readFile(`/proc/${pid}/status`, 'utf8');
  const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(statusText);
  if (!match?.[1]) {
    throw new Error(`Unable to read VmRSS for PID ${pid}`);
  }
  return Number(match[1]) * 1024;
}

function streamReplay(
  baseUrl: string,
  path: string,
  options: { readonly throttleMs?: number; readonly throttleEveryBytes?: number } = {},
): Promise<StreamStats> {
  return new Promise((resolve, reject) => {
    const startNs = process.hrtime.bigint();
    let ttfbMs = 0;
    let totalBytes = 0;
    let count = 0;
    let firstSeq: number | null = null;
    let lastSeq: number | null = null;
    let contiguous = true;
    let startedArray = false;
    let carry = '';
    let throttleAcc = 0;

    const url = new URL(path, baseUrl);
    const req = http.request(url, { method: 'GET' }, (res) => {
      const statusCode = res.statusCode ?? 0;
      const contentEncoding =
        typeof res.headers['content-encoding'] === 'string'
          ? res.headers['content-encoding']
          : null;

      res.on('data', (chunk: Buffer) => {
        if (ttfbMs === 0) {
          ttfbMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        }
        totalBytes += chunk.length;
        const text = carry + chunk.toString('utf8');

        let pos = 0;
        if (!startedArray) {
          const prefix = '{"balls":[';
          if (text.length < prefix.length) {
            carry = text;
            return;
          }
          if (!text.startsWith(prefix)) {
            reject(new Error(`Unexpected response prefix: ${text.slice(0, 40)}`));
            res.destroy();
            return;
          }
          startedArray = true;
          pos = prefix.length;
        }

        // Parse top-level ball objects incrementally without buffering the whole payload.
        let depth = 0;
        let inString = false;
        let escaped = false;
        let objStart = -1;

        for (let i = pos; i < text.length; i += 1) {
          const ch = text[i];
          if (inString) {
            if (escaped) {
              escaped = false;
            } else if (ch === '\\') {
              escaped = true;
            } else if (ch === '"') {
              inString = false;
            }
            continue;
          }

          if (ch === '"') {
            inString = true;
            continue;
          }
          if (ch === '{') {
            if (depth === 0) objStart = i;
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
            if (depth === 0 && objStart !== -1) {
              const objJson = text.slice(objStart, i + 1);
              const parsed = JSON.parse(objJson) as { seq?: number };
              const seq = parsed.seq;
              if (typeof seq !== 'number') {
                contiguous = false;
              } else {
                if (firstSeq === null) firstSeq = seq;
                if (lastSeq !== null && seq !== lastSeq + 1) {
                  contiguous = false;
                }
                lastSeq = seq;
              }
              count += 1;
              objStart = -1;
              pos = i + 1;
            }
          }
        }

        carry = objStart !== -1 ? text.slice(objStart) : text.slice(pos);

        if (options.throttleMs && options.throttleEveryBytes) {
          throttleAcc += chunk.length;
          if (throttleAcc >= options.throttleEveryBytes) {
            throttleAcc = 0;
            res.pause();
            setTimeout(() => {
              if (!res.destroyed) res.resume();
            }, options.throttleMs);
          }
        }
      });

      res.on('end', () => {
        const totalMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        const validFrame = startedArray && carry === ']}';
        if (!validFrame) {
          reject(
            new Error(
              `Incomplete or malformed JSON frame (startedArray=${startedArray}, trailing=${JSON.stringify(carry)})`,
            ),
          );
          return;
        }
        resolve({
          statusCode,
          contentEncoding,
          ttfbMs: round2(ttfbMs),
          totalMs: round2(totalMs),
          totalBytes,
          count,
          firstSeq,
          lastSeq,
          contiguous,
          validFrame,
        });
      });

      res.on('error', reject);
    });

    req.on('error', reject);
    req.end();
  });
}

async function runConcurrentRequests(
  baseUrl: string,
  path: string,
  totalRequests: number,
  concurrency: number,
  expectation?: {
    readonly expectedCount: number;
    readonly expectedFirstSeq: number | null;
    readonly expectedLastSeq: number | null;
  },
): Promise<{
  readonly count: number;
  readonly errors: number;
  readonly validationFailures: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly expectedCount: number | null;
}> {
  const latencies: number[] = [];
  let errors = 0;
  let validationFailures = 0;
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (true) {
      const current = nextIdx;
      nextIdx += 1;
      if (current >= totalRequests) return;

      const startNs = process.hrtime.bigint();
      try {
        const res = await fetch(`${baseUrl}${path}`);
        const rawText = await res.text();
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;

        if (res.status !== 200) {
          errors += 1;
          continue;
        }

        if (expectation) {
          const parsed = JSON.parse(rawText) as { balls?: Array<{ seq?: unknown }> };
          const balls = parsed.balls;
          if (!Array.isArray(balls) || balls.length !== expectation.expectedCount) {
            validationFailures += 1;
            continue;
          }
          if (expectation.expectedCount > 0) {
            let ok = true;
            for (let i = 0; i < balls.length; i += 1) {
              const expectedSeq = (expectation.expectedFirstSeq ?? 0) + i;
              if (balls[i]?.seq !== expectedSeq) {
                ok = false;
                break;
              }
            }
            if (!ok || balls[balls.length - 1]?.seq !== expectation.expectedLastSeq) {
              validationFailures += 1;
              continue;
            }
          }
        }

        latencies.push(elapsedMs);
      } catch {
        errors += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  latencies.sort((a, b) => a - b);
  return {
    count: totalRequests,
    errors,
    validationFailures,
    p50Ms: round2(percentile(latencies, 50)),
    p95Ms: round2(percentile(latencies, 95)),
    expectedCount: expectation ? expectation.expectedCount : null,
  };
}

async function startApiWorker(dbUrl: string): Promise<{
  readonly child: ChildProcess;
  readonly port: number;
  readonly pid: number;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', ['--import', 'tsx', 'scripts/benchmark/api-server-worker.ts'], {
      env: { ...process.env, BENCHMARK_DATABASE_URL: dbUrl },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const onMessage = (msg: unknown) => {
      if (
        typeof msg === 'object' &&
        msg !== null &&
        (msg as { type?: string }).type === 'ready'
      ) {
        child.off('message', onMessage);
        const ready = msg as { port: number; pid: number };
        resolve({ child, port: ready.port, pid: ready.pid });
      }
    };

    child.on('message', onMessage);
    child.once('exit', (code) => {
      reject(new Error(`API worker exited prematurely with code ${code}: ${stderr}`));
    });
  });
}

async function requestPoolStats(
  child: ChildProcess,
): Promise<{ total: number; idle: number; waiting: number }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('message', onMessage);
      reject(new Error('Timed out waiting for poolStats IPC'));
    }, 1000);

    const onMessage = (msg: unknown) => {
      if (
        typeof msg === 'object' &&
        msg !== null &&
        (msg as { type?: string }).type === 'poolStats'
      ) {
        clearTimeout(timer);
        child.off('message', onMessage);
        const stats = msg as { total: number; idle: number; waiting: number };
        resolve({ total: stats.total, idle: stats.idle, waiting: stats.waiting });
      }
    };

    child.on('message', onMessage);
    child.send({ type: 'getPoolStats' });
  });
}

function assertValidFullReplay(stats: StreamStats, label: string): void {
  if (
    stats.statusCode !== 200 ||
    !stats.validFrame ||
    stats.count !== 100_000 ||
    stats.firstSeq !== 1 ||
    stats.lastSeq !== 100_000 ||
    !stats.contiguous
  ) {
    throw new Error(`${label} failed integrity check: ${JSON.stringify(stats)}`);
  }
}

async function main(): Promise<void> {
  const dbUrl = getBenchmarkDatabaseUrl();
  const logger = pino({ level: 'silent' });
  const observerPool = createDatabasePool(dbUrl, logger);
  await assertBenchmarkDatabase(observerPool);

  const worker = await startApiWorker(dbUrl);
  const baseUrl = `http://127.0.0.1:${worker.port}`;

  try {
    // Warmup API and DB
    await fetch(`${baseUrl}/api/health`);
    await fetch(`${baseUrl}/api/matches`);
    await streamReplay(baseUrl, '/api/matches/demo/balls?since=99900');
    const warmupFull = await streamReplay(baseUrl, '/api/matches/demo/balls?since=0');
    assertValidFullReplay(warmupFull, 'warmupFull');

    // 1. Short reconnects (150 requests each, concurrency 10), validating every response
    const since99900 = await runConcurrentRequests(
      baseUrl,
      '/api/matches/demo/balls?since=99900',
      150,
      10,
      { expectedCount: 100, expectedFirstSeq: 99_901, expectedLastSeq: 100_000 },
    );
    const since100000 = await runConcurrentRequests(
      baseUrl,
      '/api/matches/demo/balls?since=100000',
      150,
      10,
      { expectedCount: 0, expectedFirstSeq: null, expectedLastSeq: null },
    );

    // 2. Full replay warm-cache (3 runs) + 100ms API-PID VmRSS sampling
    const fullRuns: Array<
      StreamStats & { baselineRssBytes: number; peakRssBytes: number; deltaRssBytes: number }
    > = [];
    for (let i = 0; i < 3; i += 1) {
      const baselineRssBytes = await readProcessRssBytes(worker.pid);
      let peakRssBytes = baselineRssBytes;
      const rssTimer = setInterval(async () => {
        try {
          const current = await readProcessRssBytes(worker.pid);
          if (current > peakRssBytes) peakRssBytes = current;
        } catch {
          // Ignore transient proc read errors
        }
      }, 100);

      const stats = await streamReplay(baseUrl, '/api/matches/demo/balls?since=0');
      clearInterval(rssTimer);
      assertValidFullReplay(stats, `fullReplayRun-${i + 1}`);
      fullRuns.push({
        ...stats,
        baselineRssBytes,
        peakRssBytes,
        deltaRssBytes: peakRssBytes - baselineRssBytes,
      });
    }

    // 3. Throttled full replay (backpressure) + API pool & pg_stat_activity sampling
    const poolSamples: Array<{ total: number; idle: number; waiting: number }> = [];
    let maxIdleInTx = 0;
    let maxActiveQueries = 0;
    let sampleCount = 0;

    const bpTimer = setInterval(async () => {
      try {
        const pStats = await requestPoolStats(worker.child);
        poolSamples.push(pStats);
        const act = await observerPool.query<{ state: string; count: string }>(
          `SELECT COALESCE(state, 'unknown') AS state, COUNT(*)::text AS count
           FROM pg_stat_activity
           WHERE datname = 'krikbuzz_benchmark' AND pid <> pg_backend_pid()
           GROUP BY state`,
        );
        sampleCount += 1;
        for (const row of act.rows) {
          if (row.state === 'idle in transaction') {
            maxIdleInTx = Math.max(maxIdleInTx, Number(row.count));
          }
          if (row.state === 'active') {
            maxActiveQueries = Math.max(maxActiveQueries, Number(row.count));
          }
        }
      } catch {
        // Ignore sampling errors
      }
    }, 50);

    const throttledRun = await streamReplay(baseUrl, '/api/matches/demo/balls?since=0', {
      throttleEveryBytes: 128 * 1024,
      throttleMs: 12,
    });
    clearInterval(bpTimer);
    assertValidFullReplay(throttledRun, 'throttledRun');

    // 4. Unloaded baseline vs 5 parallel full replays probing /api/health & /api/matches
    const baselineHealth = await runConcurrentRequests(baseUrl, '/api/health', 100, 1);
    const baselineMatches = await runConcurrentRequests(baseUrl, '/api/matches', 100, 1);

    const healthLatencies: number[] = [];
    const matchesLatencies: number[] = [];
    let healthErrors = 0;
    let matchesErrors = 0;
    let probing = true;

    const probeLoop = (async () => {
      while (probing) {
        const hStart = process.hrtime.bigint();
        try {
          const hRes = await fetch(`${baseUrl}/api/health`);
          await hRes.text();
          const hMs = Number(process.hrtime.bigint() - hStart) / 1e6;
          if (hRes.status === 200) healthLatencies.push(hMs);
          else healthErrors += 1;
        } catch {
          healthErrors += 1;
        }

        const mStart = process.hrtime.bigint();
        try {
          const mRes = await fetch(`${baseUrl}/api/matches`);
          await mRes.text();
          const mMs = Number(process.hrtime.bigint() - mStart) / 1e6;
          if (mRes.status === 200) matchesLatencies.push(mMs);
          else matchesErrors += 1;
        } catch {
          matchesErrors += 1;
        }

        await new Promise((r) => setTimeout(r, 40));
      }
    })();

    const parallelStartNs = process.hrtime.bigint();
    const parallelRuns = await Promise.all(
      Array.from({ length: 5 }, () => streamReplay(baseUrl, '/api/matches/demo/balls?since=0')),
    );
    const parallelTotalMs = round2(Number(process.hrtime.bigint() - parallelStartNs) / 1e6);
    probing = false;
    await probeLoop;

    for (let i = 0; i < parallelRuns.length; i += 1) {
      assertValidFullReplay(parallelRuns[i]!, `parallelRun-${i + 1}`);
    }

    healthLatencies.sort((a, b) => a - b);
    matchesLatencies.sort((a, b) => a - b);

    const sampleFull = fullRuns[0]!;
    const bytesPerBall = round2(sampleFull.totalBytes / sampleFull.count);

    console.log(
      JSON.stringify(
        {
          apiProcessPid: worker.pid,
          clientProcessPid: process.pid,
          shortReconnects: {
            concurrency: 10,
            since99900,
            since100000,
          },
          fullReplayWarmCache: {
            runs: fullRuns,
            bytesPerBallJson: bytesPerBall,
          },
          backpressureSampledRun: {
            throttledRun,
            poolSamplesCount: poolSamples.length,
            maxPoolTotal: Math.max(...poolSamples.map((s) => s.total), 0),
            minPoolIdle: Math.min(...poolSamples.map((s) => s.idle), 999),
            maxPoolWaiting: Math.max(...poolSamples.map((s) => s.waiting), 0),
            pgStatSamples: sampleCount,
            maxIdleInTransactionSessions: maxIdleInTx,
            maxActiveQueriesDuringThrottle: maxActiveQueries,
          },
          parallelFullReplays: {
            concurrency: 5,
            wallClockMs: parallelTotalMs,
            allValidatedIntact: parallelRuns.every(
              (r) =>
                r.statusCode === 200 &&
                r.validFrame &&
                r.count === 100_000 &&
                r.firstSeq === 1 &&
                r.lastSeq === 100_000 &&
                r.contiguous,
            ),
            avgTotalMs: round2(
              parallelRuns.reduce((acc, r) => acc + r.totalMs, 0) / parallelRuns.length,
            ),
            baselineHealth,
            underLoadHealth: {
              count: healthLatencies.length + healthErrors,
              errors: healthErrors,
              p50Ms: round2(percentile(healthLatencies, 50)),
              p95Ms: round2(percentile(healthLatencies, 95)),
            },
            baselineMatches,
            underLoadMatches: {
              count: matchesLatencies.length + matchesErrors,
              errors: matchesErrors,
              p50Ms: round2(percentile(matchesLatencies, 50)),
              p95Ms: round2(percentile(matchesLatencies, 95)),
            },
          },
        },
        null,
        2,
      ),
    );
  } finally {
    worker.child.send({ type: 'shutdown' });
    await new Promise<void>((resolve) => {
      worker.child.once('exit', () => resolve());
      setTimeout(() => {
        worker.child.kill('SIGTERM');
        resolve();
      }, 2000);
    });
    await observerPool.end();
  }
}

void main();
