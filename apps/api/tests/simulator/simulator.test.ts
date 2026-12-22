import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadAppConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { runMigrations } from '../../src/db/migrate.js';
import { runSeeds } from '../../src/db/seed.js';
import {
  applyDelivery,
  createInitialMatchState,
  createNextCycleState,
  createSeededRng,
  DEMO_MATCH_CONFIG,
  generateDeliveryOutcome,
  generateSimulatedTracking,
  getPlayer,
  restoreRng,
} from '../../src/modules/cricket/index.js';
import {
  createSimulatorService,
  NewerSnapshotVersionError,
  SnapshotValidationError,
  type CommittedDeliveryEvent,
} from '../../src/modules/simulator/index.js';
import { createTestPool, prepareTestDatabase, TEST_JWT_SECRET } from '../helpers.js';

describe('Simulator persistence, concurrency, recovery, and lifecycle', () => {
  let pool: Pool;
  const logger = createLogger('silent');

  beforeAll(async () => {
    pool = createTestPool();
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('validates simulator env constraints including <= 2700 ms ceiling and explicit booleans', () => {
    const base = { DATABASE_URL: 'postgresql://localhost/dev', JWT_SECRET: TEST_JWT_SECRET };
    expect(loadAppConfig(base).simulatorEnabled).toBe(false);
    expect(loadAppConfig({ ...base, SIMULATOR_ENABLED: 'true' }).simulatorEnabled).toBe(true);
    expect(() => loadAppConfig({ ...base, SIMULATOR_ENABLED: 'yes' })).toThrow();
    expect(() => loadAppConfig({ ...base, SIMULATOR_INTERVAL_MS: '2701' })).toThrow();
    expect(() => loadAppConfig({ ...base, SIMULATOR_INTERVAL_MS: '999' })).toThrow();
    expect(loadAppConfig({ ...base, SIMULATOR_INTERVAL_MS: '2700' }).simulatorIntervalMs).toBe(2700);
  });

  it('applies migration 002 idempotently, preserves demo seed, and round-trips u32 RNG > 2147483647', async () => {
    const rerun = await runMigrations(pool);
    expect(rerun.applied).toHaveLength(0);
    await runSeeds(pool);

    const service = createSimulatorService({
      pool,
      logger,
      defaultSeed: 4_000_000_123, // > 2^31 - 1
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    const r1 = await service.advanceMatch('demo', { mode: 'manual' });
    expect(r1.status).toBe('committed');
    if (r1.status !== 'committed') return;
    expect(r1.latestSeq).toBe(1);

    // Re-running seed must not reset an active live match
    await runSeeds(pool);
    const matchRes = await pool.query<{ status: string; last_seq: string }>(
      "SELECT status, last_seq::text FROM matches WHERE id = 'demo'",
    );
    expect(matchRes.rows[0]).toEqual({ status: 'live', last_seq: '1' });

    const rtRes = await pool.query<{ rng_state: string }>(
      "SELECT rng_state::text FROM match_runtime_state WHERE match_id = 'demo'",
    );
    expect(Number(rtRes.rows[0]?.rng_state)).toBeGreaterThan(0);
  });

  it('rolls back sequence and emits no event on transaction failure, and isolates listener failures', async () => {
    const service = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    const emitted: CommittedDeliveryEvent[] = [];
    service.onDeliveryCommitted((evt) => {
      emitted.push(evt);
    });

    await expect(
      service.advanceMatch('demo', {
        mode: 'manual',
        beforeCommitHook: () => {
          throw new Error('Simulated DB commit failure');
        },
      }),
    ).rejects.toThrow('Simulated DB commit failure');

    expect(emitted).toHaveLength(0);
    const matchAfterRollback = await pool.query<{ last_seq: string; status: string }>(
      "SELECT last_seq::text, status FROM matches WHERE id = 'demo'",
    );
    expect(matchAfterRollback.rows[0]).toEqual({ last_seq: '0', status: 'scheduled' });
    const ballCount = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM balls');
    expect(ballCount.rows[0]?.count).toBe('0');

    // Listener failure must not fail a committed delivery
    service.onDeliveryCommitted(() => {
      throw new Error('Listener boom');
    });
    const ok = await service.advanceMatch('demo', { mode: 'manual' });
    expect(ok.status).toBe('committed');
    expect(emitted).toHaveLength(1);
    expect(await service.getLatestSeq('demo')).toBe(1);
  });

  it('matches an uninterrupted seeded simulation across restarts and preserves state', async () => {
    const seed = 77777;
    const poolA = createTestPool();
    const serviceA = createSimulatorService({
      pool: poolA,
      logger,
      defaultSeed: seed,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    const persistedSeqs: Array<{ seq: number; totalRuns: number; isFreeHit: boolean }> = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await serviceA.advanceMatch('demo', { mode: 'manual' });
      if (res.status === 'committed') {
        persistedSeqs.push({
          seq: res.ball.seq,
          totalRuns: res.ball.totalRuns,
          isFreeHit: res.ball.isFreeHit,
        });
      }
    }
    await poolA.end();

    // Recreate pool & service (simulating process restart) and generate 6 more deliveries
    const poolB = createTestPool();
    try {
      const serviceB = createSimulatorService({
        pool: poolB,
        logger,
        defaultSeed: 999_999, // Different env seed must NOT override persisted rng_state
        intervalMs: 2500,
        recoveryPolicy: 'fail',
      });

      for (let i = 0; i < 6; i += 1) {
        const res = await serviceB.advanceMatch('demo', { mode: 'manual' });
        if (res.status === 'committed') {
          persistedSeqs.push({
            seq: res.ball.seq,
            totalRuns: res.ball.totalRuns,
            isFreeHit: res.ball.isFreeHit,
          });
        }
      }
    } finally {
      await poolB.end();
    }

    // Pure uninterrupted reference run with initial seed
    const rng = createSeededRng(seed);
    let pureState = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    let consecutiveIllegal = 0;
    const pureSeqs: Array<{ seq: number; totalRuns: number; isFreeHit: boolean }> = [];
    for (let i = 0; i < 12; i += 1) {
      const outcome = generateDeliveryOutcome(pureState, rng, undefined, {
        consecutiveIllegalDeliveries: consecutiveIllegal,
      });
      const bowler = getPlayer(pureState.currentInningsState.currentBowlerId);
      const tracking = generateSimulatedTracking(outcome, bowler.bowlingStyle, rng);
      const res = applyDelivery(pureState, outcome, tracking, DEMO_MATCH_CONFIG);
      consecutiveIllegal = res.delivery.isLegal ? 0 : consecutiveIllegal + 1;
      pureSeqs.push({
        seq: i + 1,
        totalRuns: res.delivery.totalRuns,
        isFreeHit: res.delivery.isFreeHit,
      });
      pureState = res.state;
    }

    expect(persistedSeqs).toEqual(pureSeqs);
  });

  it('handles fail vs abort_and_restart snapshot recovery policies and preserves newer versions', async () => {
    const failService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    await failService.advanceMatch('demo', { mode: 'manual' });
    await failService.advanceMatch('demo', { mode: 'manual' });

    // Newer schema_version must be preserved intact without aborting
    await pool.query(
      `UPDATE match_runtime_state
       SET state_json = jsonb_set(state_json, '{schema_version}', '99'::jsonb)
       WHERE match_id = 'demo'`,
    );
    await expect(failService.advanceMatch('demo', { mode: 'manual' })).rejects.toBeInstanceOf(
      NewerSnapshotVersionError,
    );
    const activeAfterNewer = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM match_cycles WHERE match_id = 'demo' AND status = 'active'",
    );
    expect(activeAfterNewer.rows[0]?.count).toBe('1');

    // A mostly valid snapshot with one missing field must also trigger recovery.
    await pool.query(
      `UPDATE match_runtime_state
       SET state_json = jsonb_set(state_json, '{schema_version}', '1'::jsonb)
             #- '{match_state,currentInningsState,currentOverDeliveries}',
           next_delivery_at = clock_timestamp() - interval '1 second'
       WHERE match_id = 'demo'`,
    );
    await expect(failService.advanceMatch('demo', { mode: 'manual' })).rejects.toMatchObject({
      name: SnapshotValidationError.name,
      message: expect.stringContaining('currentOverDeliveries'),
    });

    // Switch to 'abort_and_restart' policy and verify concurrent recovery creates exactly 1 replacement cycle
    const recoverService = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'abort_and_restart',
    });

    const [r1, r2] = await Promise.all([
      recoverService.advanceMatch('demo', { mode: 'scheduled' }),
      recoverService.advanceMatch('demo', { mode: 'scheduled' }),
    ]);

    const committed = [r1, r2].filter((r) => r.status === 'committed');
    expect(committed).toHaveLength(1);
    if (committed[0]?.status === 'committed') {
      expect(committed[0].latestSeq).toBe(3);
      expect(committed[0].cycleNumber).toBe(2);
    }

    const cycles = await pool.query<{ status: string; cycle_number: number }>(
      "SELECT status, cycle_number FROM match_cycles WHERE match_id = 'demo' ORDER BY cycle_number ASC",
    );
    expect(cycles.rows).toEqual([
      { status: 'aborted', cycle_number: 1 },
      { status: 'active', cycle_number: 2 },
    ]);

    const ballsCount = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM balls WHERE match_id = 'demo'",
    );
    expect(ballsCount.rows[0]?.count).toBe('3');
  });

  it('allocates distinct consecutive sequences under concurrent manual calls and coordinates dual scheduled workers', async () => {
    const worker1 = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    const worker2 = createSimulatorService({
      pool: createTestPool(),
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    // Two competing scheduled workers race on the same due opportunity
    const [s1, s2] = await Promise.all([
      worker1.advanceMatch('demo', { mode: 'scheduled' }),
      worker2.advanceMatch('demo', { mode: 'scheduled' }),
    ]);

    const scheduledCommitted = [s1, s2].filter((r) => r.status === 'committed');
    expect(scheduledCommitted).toHaveLength(1);

    // Not-yet-due tick immediately after generates nothing
    const notDue = await worker1.advanceMatch('demo', { mode: 'scheduled' });
    expect(notDue.status).toBe('not_due');

    // Overdue match generates 1 ball (not a burst) and resets due time from clock_timestamp()
    await pool.query(
      "UPDATE match_runtime_state SET next_delivery_at = clock_timestamp() - interval '30 seconds' WHERE match_id = 'demo'",
    );
    const overdue = await worker1.advanceMatch('demo', { mode: 'scheduled' });
    expect(overdue.status).toBe('committed');
    if (overdue.status === 'committed') {
      expect(overdue.latestSeq).toBe(2);
    }
    const afterOverdue = await worker1.advanceMatch('demo', { mode: 'scheduled' });
    expect(afterOverdue.status).toBe('not_due');

    // 5 concurrent manual requests allocate consecutive distinct sequences 3..7
    const manualResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        (idx % 2 === 0 ? worker1 : worker2).advanceMatch('demo', { mode: 'manual' }),
      ),
    );
    const seqs = manualResults
      .filter((r) => r.status === 'committed')
      .map((r) => (r.status === 'committed' ? r.latestSeq : -1))
      .sort((a, b) => a - b);
    expect(seqs).toEqual([3, 4, 5, 6, 7]);
  });

  it('transitions from completed cycle 1 into cycle 2 while keeping seq monotonically increasing', async () => {
    // Seed a near-complete match state (1 delivery away from completing cycle 1)
    let state = createInitialMatchState(DEMO_MATCH_CONFIG, 1);
    for (let i = 0; i < 120; i += 1) {
      state = applyDelivery(state, {
        kind: 'legal_runs',
        runsOffBat: 1,
        penaltyRuns: 0,
        runsRun: 1,
        boundary: null,
        wicket: null,
      }).state;
    }
    // Innings 2: 119 legal balls with 100 runs (target 121 -> chasing team needs 21 off 1 ball -> defending team wins)
    for (let i = 0; i < 119; i += 1) {
      state = applyDelivery(state, {
        kind: 'legal_runs',
        runsOffBat: 0,
        penaltyRuns: 0,
        runsRun: 0,
        boundary: null,
        wicket: null,
      }).state;
    }

    const cycleRes = await pool.query<{ id: string }>(
      "INSERT INTO match_cycles (match_id, cycle_number, status) VALUES ('demo', 1, 'active') RETURNING id",
    );
    const cycle1Id = cycleRes.rows[0]!.id;
    await pool.query("UPDATE matches SET status = 'live', last_seq = 239 WHERE id = 'demo'");
    await pool.query(
      `INSERT INTO match_runtime_state (match_id, cycle_id, state_json, rng_state, consecutive_illegal_deliveries)
       VALUES ('demo', $1, $2::jsonb, $3, 0)`,
      [cycle1Id, JSON.stringify({ schema_version: 1, match_state: state }), restoreRng(123).getState()],
    );

    const service = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });

    // Delivery 240 completes cycle 1
    const finalBall = await service.advanceMatch('demo', { mode: 'manual' });
    expect(finalBall.status).toBe('committed');
    if (finalBall.status !== 'committed') return;
    expect(finalBall.latestSeq).toBe(240);
    expect(finalBall.events.some((e) => e.type === 'match_completed')).toBe(true);

    const c1 = await pool.query<{ status: string; result_summary: unknown }>(
      'SELECT status, result_summary FROM match_cycles WHERE id = $1',
      [cycle1Id],
    );
    expect(c1.rows[0]?.status).toBe('completed');
    expect(c1.rows[0]?.result_summary).toBeTruthy();

    // Next delivery starts cycle 2 at seq 241
    const nextCycleBall = await service.advanceMatch('demo', { mode: 'manual' });
    expect(nextCycleBall.status).toBe('committed');
    if (nextCycleBall.status !== 'committed') return;
    expect(nextCycleBall.latestSeq).toBe(241);
    expect(nextCycleBall.cycleNumber).toBe(2);

    const activeCycles = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM match_cycles WHERE match_id = 'demo' AND status = 'active'",
    );
    expect(activeCycles.rows[0]?.count).toBe('1');
    expect(createNextCycleState).toBeTypeOf('function');
  });
});
