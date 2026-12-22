import pino from 'pino';
import { createDatabasePool } from '../../apps/api/src/db/pool.js';
import { DEMO_MATCH_CONFIG } from '../../apps/api/src/modules/cricket/index.js';
import { createSimulatorService } from '../../apps/api/src/modules/simulator/index.js';
import { assertBenchmarkDatabase, getBenchmarkDatabaseUrl, round2 } from './common.js';

const DELIVERIES_TO_RUN = 3000;

interface TableStatsRow {
  readonly relname: string;
  readonly n_tup_upd: string;
  readonly n_tup_hot_upd: string;
  readonly n_dead_tup: string;
  readonly last_autovacuum: string | null;
  readonly autovacuum_count: string;
}

async function readTableStats(
  queryFn: (sql: string) => Promise<{ rows: TableStatsRow[] }>,
): Promise<Record<string, {
  upd: number;
  hotUpd: number;
  deadTup: number;
  lastAutovacuum: string | null;
  autovacuumCount: number;
}>> {
  const res = await queryFn(
    `SELECT
       relname,
       n_tup_upd::text,
       n_tup_hot_upd::text,
       n_dead_tup::text,
       last_autovacuum::text,
       autovacuum_count::text
     FROM pg_stat_user_tables
     WHERE relname IN ('matches', 'match_runtime_state')`,
  );
  const out: Record<string, {
    upd: number;
    hotUpd: number;
    deadTup: number;
    lastAutovacuum: string | null;
    autovacuumCount: number;
  }> = {};
  for (const r of res.rows) {
    out[r.relname] = {
      upd: Number(r.n_tup_upd),
      hotUpd: Number(r.n_tup_hot_upd),
      deadTup: Number(r.n_dead_tup),
      lastAutovacuum: r.last_autovacuum,
      autovacuumCount: Number(r.autovacuum_count),
    };
  }
  return out;
}

async function main(): Promise<void> {
  const dbUrl = getBenchmarkDatabaseUrl();
  const logger = pino({ level: 'silent' });
  const pool = createDatabasePool(dbUrl, logger);

  try {
    await assertBenchmarkDatabase(pool);

    // Reset krikbuzz_benchmark to a fresh scheduled demo match so the 3,000-ball
    // write stress test exercises cycle initialization and ~12+ cycle transitions.
    await pool.query(
      'TRUNCATE TABLE match_runtime_state, balls, match_cycles, matches RESTART IDENTITY',
    );
    await pool.query(
      `INSERT INTO matches (id, team_a, team_b, match_format, venue, status, last_seq)
       VALUES ($1, $2, $3, $4, $5, 'scheduled', 0)`,
      [
        DEMO_MATCH_CONFIG.matchId,
        'India',
        'Australia',
        DEMO_MATCH_CONFIG.format,
        DEMO_MATCH_CONFIG.venue,
      ],
    );

    // Allow PostgreSQL stats collector to settle before capturing baseline.
    await new Promise((r) => setTimeout(r, 1200));

    const beforeStats = await readTableStats((sql) => pool.query<TableStatsRow>(sql));
    const beforeLsnRes = await pool.query<{ lsn: string }>('SELECT pg_current_wal_lsn()::text AS lsn');
    const beforeLsn = beforeLsnRes.rows[0]?.lsn;

    const service = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    const snapshotSizes: Array<{ cycleNumber: number; seq: number; bytes: number }> = [];
    const seenCycles = new Set<number>();

    const startMs = Date.now();
    for (let i = 0; i < DELIVERIES_TO_RUN; i += 1) {
      const outcome = await service.advanceMatch(DEMO_MATCH_CONFIG.matchId, { mode: 'manual' });
      if (outcome.status !== 'committed') {
        throw new Error(`Unexpected advanceMatch status at iteration ${i}: ${outcome.status}`);
      }
      const cycle = outcome.ball.cycleNumber;
      if (!seenCycles.has(cycle) && (cycle === 1 || cycle === 5 || cycle === 10)) {
        seenCycles.add(cycle);
        const snapRes = await pool.query<{ bytes: number }>(
          'SELECT octet_length(state_json::text)::int AS bytes FROM match_runtime_state WHERE match_id = $1',
          [DEMO_MATCH_CONFIG.matchId],
        );
        snapshotSizes.push({
          cycleNumber: cycle,
          seq: outcome.ball.seq,
          bytes: snapRes.rows[0]?.bytes ?? 0,
        });
      }
    }
    const elapsedMs = Date.now() - startMs;

    const afterLsnRes = await pool.query<{ lsn: string; wal_bytes: string }>(
      'SELECT pg_current_wal_lsn()::text AS lsn, pg_wal_lsn_diff(pg_current_wal_lsn(), $1::pg_lsn)::text AS wal_bytes',
      [beforeLsn],
    );
    const totalWalBytes = Number(afterLsnRes.rows[0]?.wal_bytes ?? '0');

    // Wait for PostgreSQL stats collector to publish updates, then read in a fresh transaction
    // BEFORE any manual VACUUM.
    await new Promise((r) => setTimeout(r, 1500));
    const afterStats = await readTableStats((sql) => pool.query<TableStatsRow>(sql));

    const computeDelta = (table: 'matches' | 'match_runtime_state') => {
      const b = beforeStats[table];
      const a = afterStats[table];
      const deltaUpd = (a?.upd ?? 0) - (b?.upd ?? 0);
      const deltaHot = (a?.hotUpd ?? 0) - (b?.hotUpd ?? 0);
      return {
        deltaUpd,
        deltaHotUpd: deltaHot,
        hotUpdateSharePct: deltaUpd > 0 ? round2((deltaHot / deltaUpd) * 100) : 0,
        nDeadTupAfter: a?.deadTup ?? 0,
        lastAutovacuum: a?.lastAutovacuum ?? null,
        autovacuumCountAfter: a?.autovacuumCount ?? 0,
        autovacuumDelta: (a?.autovacuumCount ?? 0) - (b?.autovacuumCount ?? 0),
      };
    };

    console.log(
      JSON.stringify(
        {
          writeStress: {
            deliveriesCommitted: DELIVERIES_TO_RUN,
            elapsedMs,
            deliveriesPerSec: round2((DELIVERIES_TO_RUN / elapsedMs) * 1000),
            snapshotSizesAcrossCycles: snapshotSizes,
          },
          wal: {
            beforeLsn,
            afterLsn: afterLsnRes.rows[0]?.lsn,
            totalWalBytes,
            walBytesPerDelivery: round2(totalWalBytes / DELIVERIES_TO_RUN),
          },
          churnStats: {
            matches: computeDelta('matches'),
            match_runtime_state: computeDelta('match_runtime_state'),
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

void main();
