import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { WebSocket } from 'ws';
import { createApp } from '../../apps/api/src/app.js';
import { createLogger } from '../../apps/api/src/config/logger.js';
import { runMigrations } from '../../apps/api/src/db/migrate.js';
import { createSimulatorService } from '../../apps/api/src/modules/simulator/index.js';
import { createWsHub } from '../../apps/api/src/modules/ws/index.js';
import { createTestConfig } from '../../apps/api/tests/helpers.js';
import { seedBenchmarkFixture } from './seed-100k.js';

const run = promisify(execFile);
const sourceName = 'rehearsal_source_test';
const targetName = 'rehearsal_target_test';
const socketPort = 55471;
const lastSeq = 100_000;
const recentCursor = 99_400;
const logger = createLogger('silent');

async function measure<T>(task: () => Promise<T>) {
  const started = performance.now();
  const result = await task();
  return { result, elapsedMs: Math.round(performance.now() - started) };
}

async function snapshot(pool: Pool) {
  const { rows } = await pool.query(`
    SELECT (SELECT count(*)::int FROM balls) AS balls,
           (SELECT count(*)::int FROM match_cycles) AS cycles,
           (SELECT min(seq)::int FROM balls) AS first,
           (SELECT max(seq)::int FROM balls) AS last,
           m.last_seq::int AS latest,
           (SELECT to_jsonb(r) FROM match_runtime_state r WHERE r.match_id = m.id) AS runtime,
           (SELECT jsonb_agg(filename ORDER BY filename) FROM schema_migrations) AS migrations
    FROM matches m WHERE m.id = 'demo'
  `);
  return rows[0];
}

async function verifyReplay(pool: Pool) {
  const simulatorService = createSimulatorService({
    pool, logger, defaultSeed: 20261221, intervalMs: 2500, recoveryPolicy: 'fail',
  });
  const app = createApp({ pool, logger, simulatorService, config: createTestConfig() });
  const server = createServer(app);
  const hub = createWsHub({ pool, logger, server, simulatorService });
  let socket: WebSocket | undefined;

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `127.0.0.1:${address.port}`;

    async function checkRest(cursor: number, through: number) {
      const response = await fetch(`http://${base}/api/matches/demo/balls?since=${cursor}`, {
        signal: AbortSignal.timeout(30_000),
      });
      assert.equal(response.status, 200);
      const { balls } = await response.json() as { balls: { seq: number }[] };
      assert.equal(balls.length, through - cursor);
      for (const [index, ball] of balls.entries()) assert.equal(ball.seq, cursor + index + 1);
      return balls.length;
    }

    const restFullCount = await checkRest(0, lastSeq);
    const restRecentCount = await checkRest(recentCursor, lastSeq);
    const client = new WebSocket(`ws://${base}/ws?matchId=demo&since=${recentCursor}`);
    socket = client;
    let received = recentCursor;
    const advance = await new Promise<Awaited<ReturnType<typeof simulatorService.advanceMatch>>>(
      (resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`WebSocket stalled after seq ${received}`)), 15_000);
        timer.unref();
        function fail(error: unknown) {
          clearTimeout(timer);
          reject(error);
        }
        client.on('error', fail);
        client.on('close', () => fail(new Error('WebSocket closed before the check finished')));
        let write: ReturnType<typeof simulatorService.advanceMatch> | undefined;
        client.on('message', (raw) => {
          try {
            const frame = JSON.parse(raw.toString()) as { type: string; seq: number };
            assert.equal(frame.type, 'ball');
            assert.equal(frame.seq, ++received);
            if (received === lastSeq) {
              write = simulatorService.advanceMatch('demo', { mode: 'manual' });
              void write.catch(fail);
            }
            if (received === lastSeq + 1) {
              clearTimeout(timer);
              assert(write);
              resolve(write);
            }
          } catch (error) {
            fail(error);
          }
        });
      },
    );
    assert('ball' in advance);
    assert.equal(advance.ball.seq, lastSeq + 1);
    await checkRest(lastSeq, lastSeq + 1);
    return { restFullCount, restRecentCount, websocketFirst: recentCursor + 1,
      websocketLast: received, firstRestoredWrite: advance.ball.seq };
  } finally {
    socket?.terminate();
    await hub.stop();
    if (server.listening) await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

async function main() {
  const root = await mkdtemp(join('/var/tmp', 'krikbuzz-restore-'));
  const data = join(root, 'data');
  const sockets = join(root, 'sockets');
  const archive = join(root, 'source.dump');
  const copiedArchive = join(root, 'copy.dump');
  const bin = process.env.PG_BIN_DIR ?? '/usr/lib/postgresql/17/bin';
  // An explicit, minimal environment prevents inherited PostgreSQL service,
  // password and connection settings from redirecting or influencing CLI calls.
  const env = { PATH: process.env.PATH, LANG: 'C', PGHOST: sockets, PGPORT: String(socketPort) };
  const pg = (command: string, args: string[]) => run(join(bin, command), args, { env });
  let started = false;
  let source: Pool | undefined;
  let target: Pool | undefined;
  let phase = 'init';
  let sampling = true;
  const samples: { phase: string; at: string; rootBytes: number; clusterBytes: number; walBytes: number;
    sourceArchiveBytes: number; copiedArchiveBytes: number }[] = [];

  async function sampleDisk() {
    const observedPhase = phase;
    const breakdown = await run('du', ['-B1', '-a', '--max-depth=2', root]);
    const byPath = new Map(breakdown.stdout.trim().split('\n').map(line => {
      const [bytes, path] = line.split('\t');
      return [path, Number(bytes)] as const;
    }));
    samples.push({
      phase: observedPhase, at: new Date().toISOString(),
      rootBytes: byPath.get(root) ?? 0,
      clusterBytes: byPath.get(data) ?? 0, walBytes: byPath.get(join(data, 'pg_wal')) ?? 0,
      sourceArchiveBytes: byPath.get(archive) ?? 0, copiedArchiveBytes: byPath.get(copiedArchive) ?? 0,
    });
  }

  let samplingError: unknown;
  const sampler = (async () => {
    while (sampling) {
      await sampleDisk();
      await delay(100);
    }
  })().catch(error => { samplingError = error; });

  try {
    await mkdir(sockets, { mode: 0o700 });
    await pg('initdb', ['-D', data, '-A', 'trust', '--no-locale', '--encoding=UTF8']);
    await pg('pg_ctl', ['-D', data, '-l', join(root, 'pg.log'), '-o',
      `-k ${sockets} -c listen_addresses='' -p ${socketPort}`, '-w', 'start']);
    started = true;
    await pg('createdb', [sourceName]);
    await pg('createdb', [targetName]);
    const user = (await pg('psql', ['-XAt', '-d', 'postgres', '-c', 'SELECT current_user'])).stdout.trim();
    const poolFor = (database: string) => {
      const connectionString = new URL(`postgresql://127.0.0.1:${socketPort}/${database}`);
      connectionString.username = user;
      connectionString.searchParams.set('host', sockets);
      connectionString.searchParams.set('sslmode', 'disable');
      return new Pool({ connectionString: connectionString.href, connectionTimeoutMillis: 5000 });
    };
    source = poolFor(sourceName);
    target = poolFor(targetName);
    phase = 'seed';
    const migrations = await runMigrations(source);
    await seedBenchmarkFixture(source);
    const original = await snapshot(source);
    assert.equal(original.balls, lastSeq);
    assert.equal(original.latest, lastSeq);
    assert.equal(original.last, lastSeq);
    assert.equal(original.first, 1);

    phase = 'dump';
    const dump = await measure(() => pg('pg_dump', ['-Fc', '-f', archive, sourceName]));
    await sampleDisk();
    phase = 'copy';
    const copy = await measure(() => copyFile(archive, copiedArchive));
    await sampleDisk();
    phase = 'restore';
    const restore = await measure(() => pg('pg_restore', [
      '--exit-on-error', '--no-owner', '--no-acl', '-d', targetName, copiedArchive,
    ]));
    await sampleDisk();

    phase = 'verify';
    assert.deepEqual(await snapshot(target), original);
    assert.deepEqual(await runMigrations(target), { applied: [], skipped: migrations.applied });
    const getDatabaseBytes = async (pool: Pool): Promise<number> => {
      const result = await pool.query<{ bytes: string }>('SELECT pg_database_size(current_database()) AS bytes');
      return Number(result.rows[0].bytes);
    };
    const [sourceDatabaseBytes, targetDatabaseBytes] = await Promise.all([
      getDatabaseBytes(source), getDatabaseBytes(target),
    ]);
    const replay = await verifyReplay(target);
    await sampleDisk();
    sampling = false;
    await sampler;
    if (samplingError) throw samplingError;
    const peak = samples.reduce((max, item) => item.rootBytes > max.rootBytes ? item : max);
    console.log(JSON.stringify({
      dumpMs: dump.elapsedMs, copyMs: copy.elapsedMs, restoreMs: restore.elapsedMs,
      archiveBytes: (await stat(copiedArchive)).size,
      sourceDatabaseBytes, targetDatabaseBytes,
      diskSamples: samples.length, peakAllocated: peak, ...replay,
    }, null, 2));
  } finally {
    sampling = false;
    await sampler;
    try {
      await Promise.all([source?.end(), target?.end()]);
    } finally {
      if (started) await pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
      await rm(root, { recursive: true, force: true });
    }
  }
}

void main();
