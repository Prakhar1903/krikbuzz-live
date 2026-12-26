import * as repository from '../../src/modules/commentary/commentary.repository.js';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { AiTextProvider, StructuredGenerationRequest } from '../../src/modules/ai/ai.types.js';
import {
  claimDueCommentaryJobs,
  createCommentaryService,
  createCommentaryWorker,
  getCommentaryHighWaterSeq,
  persistCommentaryPublication,
  rescheduleCommentaryJob,
  type CommentaryUpdateEvent,
} from '../../src/modules/commentary/index.js';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import { createTestConfig, createTestPool, prepareTestDatabase } from '../helpers.js';

function createSilentLogger() {
  return pino({ level: 'silent' });
}

function makeAiLineForPrompt(prompt: string): Array<{ seq: number; style: 'calm' | 'crisp' | 'excited'; line: string }> {
  const parsed = JSON.parse(prompt) as {
    deliveries: Array<{
      seq: number;
      outcome: string;
      openings?: string[];
      endings?: string[];
      alternatives?: string[];
    }>;
  };
  return parsed.deliveries.map((d) => {
    const line =
      d.alternatives && d.alternatives.length > 0
        ? d.alternatives[0]!
        : `${d.openings?.[0] ?? '{BOWLER} to {BATTER}, '}${d.endings?.[0] ?? 'no run.'}`;
    const style =
      d.outcome === 'four' || d.outcome === 'six' || d.outcome === 'wicket'
        ? ('excited' as const)
        : ('calm' as const);
    return { seq: d.seq, style, line };
  });
}

describe('Commentary Worker PostgreSQL Integration', () => {
  const pool = createTestPool();
  const logger = createSilentLogger();

  beforeAll(async () => {
    await prepareTestDatabase(pool);
  });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('registers one pending job when enabled, zero when disabled, zero on rollback, and ignores pre-feature historical balls', async () => {
    // Disabled simulator creates a pre-feature historical ball with pending status and no job row.
    const disabledSim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: false,
    });
    const preFeature = await disabledSim.advanceMatch('demo', { mode: 'manual' });
    expect(preFeature.status).toBe('committed');
    const jobsAfterDisabled = await pool.query('SELECT COUNT(*)::int AS c FROM commentary_jobs');
    expect(jobsAfterDisabled.rows[0]?.c).toBe(0);

    // Enabled simulator creates one job on commit, zero on rollback.
    const enabledSim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });

    await expect(
      enabledSim.advanceMatch('demo', {
        mode: 'manual',
        beforeCommitHook: async () => {
          throw new Error('Simulated TX failure');
        },
      }),
    ).rejects.toThrow('Simulated TX failure');

    const jobsAfterRollback = await pool.query('SELECT COUNT(*)::int AS c FROM commentary_jobs');
    expect(jobsAfterRollback.rows[0]?.c).toBe(0);

    const committed = await enabledSim.advanceMatch('demo', { mode: 'manual' });
    expect(committed.status).toBe('committed');

    const jobsAfterCommit = await pool.query<{ ball_seq: string }>(
      'SELECT ball_seq FROM commentary_jobs',
    );
    expect(jobsAfterCommit.rows).toHaveLength(1);
    if (committed.status === 'committed') {
      expect(Number(jobsAfterCommit.rows[0]!.ball_seq)).toBe(committed.latestSeq);
    }
  });

  it('claims, generates AI commentary, persists ready state, increments commentary_seq, and serves REST without re-invoking AI', async () => {
    let providerCalls = 0;
    const provider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson(req: StructuredGenerationRequest) {
        providerCalls += 1;
        return {
          ok: true,
          rawJsonText: JSON.stringify({ items: makeAiLineForPrompt(req.userText) }),
          durationMs: 12,
        };
      },
    };

    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });

    const service = createCommentaryService({
      provider,
      logger,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxConcurrency: 2,
      maxBatchSize: 2,
    });

    const worker = createCommentaryWorker({
      pool,
      logger,
      commentaryService: service,
      enabled: true,
      batchSize: 1,
      maxBatchWaitMs: 0,
      pollMs: 5000,
    });

    const events: CommentaryUpdateEvent[] = [];
    worker.onCommentaryUpdated((e) => {
      events.push(e);
    });

    const committed = await sim.advanceMatch('demo', { mode: 'manual' });
    expect(committed.status).toBe('committed');

    worker.start();
    const deadline = Date.now() + 3000;
    while (events.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await worker.stop();

    expect(providerCalls).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      matchId: 'demo',
      ballSeq: 1,
      commentarySeq: 1,
      commentaryStatus: 'ready',
      source: 'ai',
    });

    const remainingJobs = await pool.query('SELECT COUNT(*)::int AS c FROM commentary_jobs');
    expect(remainingJobs.rows[0]?.c).toBe(0);

    const app = createApp({
      config: createTestConfig({ aiCommentaryEnabled: true }),
      pool,
      logger,
      simulatorService: sim,
      commentaryWorker: worker,
    });

    const ballsRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body.balls[0].commentaryStatus).toBe('ready');
    expect(ballsRes.body.balls[0].commentary).toBe(events[0]!.commentary);

    const commRes = await request(app).get('/api/matches/demo/commentary?since=0&limit=10');
    expect(commRes.status).toBe(200);
    expect(commRes.body.latestCommentarySeq).toBe(1);
    expect(commRes.body.updates).toHaveLength(1);
    expect(commRes.body.updates[0].ballSeq).toBe(1);
    expect(providerCalls).toBe(1);
  });

  it('prevents concurrent duplicate claims, rejects stale lease owners, recovers expired leases, and preserves monotonic commentary_seq', async () => {
    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });

    await sim.advanceMatch('demo', { mode: 'manual' });
    await sim.advanceMatch('demo', { mode: 'manual' });

    // Two concurrent workers claiming batchSize=1 each get distinct jobs.
    const [claimA, claimB] = await Promise.all([
      claimDueCommentaryJobs(pool, { batchSize: 1, leaseMs: 1000 }),
      claimDueCommentaryJobs(pool, { batchSize: 1, leaseMs: 1000 }),
    ]);
    expect(claimA).toHaveLength(1);
    expect(claimB).toHaveLength(1);
    expect(claimA[0]!.ballSeq).not.toBe(claimB[0]!.ballSeq);

    // A third claim finds nothing while leases are active.
    const claimC = await claimDueCommentaryJobs(pool, { batchSize: 1, leaseMs: 1000 });
    expect(claimC).toHaveLength(0);

    // Force claimA's lease to expire and reclaim it with a new leaseToken.
    await pool.query(
      `UPDATE commentary_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE ball_id = $1`,
      [claimA[0]!.ballId],
    );
    expect(await rescheduleCommentaryJob(pool, {
      ...claimA[0]!, delayMs: 0, failureReason: 'timeout',
    })).toBe(false);
    const reclaimed = await claimDueCommentaryJobs(pool, { batchSize: 1, leaseMs: 10_000 });
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]!.ballId).toBe(claimA[0]!.ballId);
    expect(reclaimed[0]!.leaseToken).not.toBe(claimA[0]!.leaseToken);

    // Stale owner (claimA) cannot persist!
    const staleAttempt = await persistCommentaryPublication(pool, {
      ballId: claimA[0]!.ballId,
      matchId: 'demo',
      cycleId: claimA[0]!.cycleId,
      cycleNumber: claimA[0]!.cycleNumber,
      ballSeq: claimA[0]!.ballSeq,
      leaseToken: claimA[0]!.leaseToken,
      commentary: 'Stale line should not persist',
      status: 'ready',
      source: 'ai',
    });
    expect(staleAttempt).toEqual({ persisted: false, reason: 'stale_lease' });

    // Valid owners (claimB and reclaimed) persist concurrently in monotonic commentary_seq order.
    const [pubB, pubA] = await Promise.all([
      persistCommentaryPublication(pool, {
        ballId: claimB[0]!.ballId,
        matchId: 'demo',
        cycleId: claimB[0]!.cycleId,
        cycleNumber: claimB[0]!.cycleNumber,
        ballSeq: claimB[0]!.ballSeq,
        leaseToken: claimB[0]!.leaseToken,
        commentary: 'Valid line B',
        status: 'ready',
        source: 'ai',
      }),
      persistCommentaryPublication(pool, {
        ballId: reclaimed[0]!.ballId,
        matchId: 'demo',
        cycleId: reclaimed[0]!.cycleId,
        cycleNumber: reclaimed[0]!.cycleNumber,
        ballSeq: reclaimed[0]!.ballSeq,
        leaseToken: reclaimed[0]!.leaseToken,
        commentary: 'Valid line A',
        status: 'ready',
        source: 'ai',
      }),
    ]);

    expect(pubA.persisted).toBe(true);
    expect(pubB.persisted).toBe(true);
    if (pubA.persisted && pubB.persisted) {
      const seqs = [pubA.event.commentarySeq, pubB.event.commentarySeq].sort((x, y) => x - y);
      expect(seqs).toEqual([1, 2]);
    }
    expect(await getCommentaryHighWaterSeq(pool, 'demo')).toBe(2);
  });

  it('handles retries, 429 cooldown, terminal fallback, and non-blocking slow AI without holding DB connections', async () => {
    let callCount = 0;
    let releaseSlowCall!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowCall = resolve;
    });

    const provider: AiTextProvider = {
      name: 'gemini',
      async generateStructuredJson(req: StructuredGenerationRequest) {
        callCount += 1;
        if (callCount === 1) {
          return { ok: false, reason: 'rate_limited', retryAfterMs: 120, message: '429', durationMs: 5 };
        }
        if (callCount === 2) {
          await slowGate;
          return {
            ok: true,
            rawJsonText: JSON.stringify({ items: makeAiLineForPrompt(req.userText) }),
            durationMs: 100,
          };
        }
        return { ok: false, reason: 'timeout', message: 'timeout', durationMs: 50 };
      },
    };

    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
      commentaryEnabled: true,
    });
    await sim.advanceMatch('demo', { mode: 'manual' });

    const service = createCommentaryService({
      provider,
      logger,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxConcurrency: 2,
      maxBatchSize: 1,
    });

    const worker = createCommentaryWorker({
      pool,
      logger,
      commentaryService: service,
      enabled: true,
      batchSize: 1,
      maxBatchWaitMs: 0,
      maxAttempts: 2,
      retryBaseMs: 50,
      retryMaxMs: 200,
      pollMs: 500,
    });

    const events: CommentaryUpdateEvent[] = [];
    worker.onCommentaryUpdated((e) => {
      events.push(e);
    });
    worker.start();

    // Wait until callCount === 2 (inside slowGate).
    const waitStart = Date.now();
    while (callCount < 2 && Date.now() < waitStart + 3000) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(callCount).toBe(2);

    // While AI is in flight, verify zero idle-in-transaction sessions and simulator commits immediately!
    const idleInTx = await pool.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`,
    );
    expect(idleInTx.rows[0]?.c).toBe(0);

    const ball2 = await sim.advanceMatch('demo', { mode: 'manual' });
    expect(ball2.status).toBe('committed');

    releaseSlowCall();

    const deadline = Date.now() + 4000;
    while (events.length < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await worker.stop();

    expect(events).toHaveLength(2);
    const byBallSeq = new Map(events.map((e) => [e.ballSeq, e]));
    expect(byBallSeq.get(1)?.commentaryStatus).toBe('ready');
    expect(byBallSeq.get(1)?.source).toBe('ai');
    // Ball 2 exhausted maxAttempts=2 on timeout -> terminal fallback.
    expect(byBallSeq.get(2)?.commentaryStatus).toBe('failed');
    expect(byBallSeq.get(2)?.source).toBe('fallback');
    expect(byBallSeq.get(2)?.commentary.length).toBeGreaterThan(0);
  });

  it('returns a claim interrupted by shutdown without spending the only attempt', async () => {
    const sim = createSimulatorService({
      pool, logger, defaultSeed: 20261221, intervalMs: 2500,
      recoveryPolicy: 'fail', commentaryEnabled: true,
    });
    await sim.advanceMatch('demo', { mode: 'manual' });
    const generateForBatch = vi.fn(async () => []);
    const worker = createCommentaryWorker({
      pool, logger, enabled: true, batchSize: 1, maxAttempts: 1,
      commentaryService: { generateForBatch, async generateForDelivery() { throw new Error(); } },
    });
    const original = repository.claimDueCommentaryJobs;
    let stopped: Promise<void> | undefined;
    const spy = vi.spyOn(repository, 'claimDueCommentaryJobs').mockImplementationOnce(async (...args) => {
      const jobs = await original(...args);
      stopped = worker.stop();
      return jobs;
    });
    try {
      worker.start();
      await vi.waitFor(() => expect(stopped).toBeDefined());
      await stopped;
      expect(generateForBatch).not.toHaveBeenCalled();
      const jobs = await original(pool, { batchSize: 1, leaseMs: 10000 });
      expect(jobs[0]).toMatchObject({ attemptCount: 1, reclaimedExpiredLease: false });
    } finally {
      spy.mockRestore();
      await worker.stop();
    }
  });

  it('allows one budgeted crash recovery and bounds repeated abandoned leases', async () => {
    const sim = createSimulatorService({
      pool, logger, defaultSeed: 20261221, intervalMs: 2500,
      recoveryPolicy: 'fail', commentaryEnabled: true,
    });
    for (let i = 0; i < 2; i++) await sim.advanceMatch('demo', { mode: 'manual' });
    await claimDueCommentaryJobs(pool, { batchSize: 2, leaseMs: 10000 });
    await pool.query(`UPDATE commentary_jobs SET lease_until = clock_timestamp() - interval '1 second',
      attempt_count = ball_seq`);
    const calls: number[] = [];
    const worker = createCommentaryWorker({
      pool, logger, enabled: true, batchSize: 2, maxAttempts: 1, recoverExpiredLease: true,
      commentaryService: {
        async generateForDelivery() { throw new Error(); },
        async generateForBatch(balls) {
          calls.push(...balls.map(ball => ball.seq));
          return balls.map(ball => ({ ...ball, text: 'Recovered', source: 'ai' as const,
            outcome: 'generated' as const, retryable: false, durationMs: 1 }));
        },
      },
    });
    try {
      worker.start();
      await vi.waitFor(async () => expect(await getCommentaryHighWaterSeq(pool, 'demo')).toBe(2));
      expect(calls).toEqual([1]);
      const rows = await pool.query('SELECT commentary_status FROM balls ORDER BY seq');
      expect(rows.rows.map(row => row.commentary_status)).toEqual(['ready', 'failed']);
    } finally {
      await worker.stop();
    }
  });

  it('rolls back publication and recovers exhausted, missing or incorrect results', async () => {
    const sim = createSimulatorService({
      pool, logger, defaultSeed: 20261221, intervalMs: 2500,
      recoveryPolicy: 'fail', commentaryEnabled: true,
    });
    for (let i = 0; i < 5; i++) await sim.advanceMatch('demo', { mode: 'manual' });
    const [job] = await claimDueCommentaryJobs(pool, { batchSize: 1, leaseMs: 10000 });
    await expect(persistCommentaryPublication(pool, {
      ...job!, commentary: 'Must not persist', status: 'ready', source: 'ai',
      beforeCommitHook: async () => { throw new Error('rollback'); },
    })).rejects.toThrow('rollback');
    expect(await getCommentaryHighWaterSeq(pool, 'demo')).toBe(0);
    await pool.query("UPDATE commentary_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE ball_seq=1");
    await pool.query("UPDATE commentary_jobs SET created_at = clock_timestamp() - interval '5 minutes' WHERE ball_seq=2");
    const invoked: number[] = [];
    const worker = createCommentaryWorker({
      pool, logger, enabled: true, batchSize: 1, maxAttempts: 1, maxConcurrency: 1,
      commentaryService: {
        async generateForDelivery() { throw new Error('Unexpected single'); },
        async generateForBatch(balls) {
          const ball = balls[0]!;
          invoked.push(ball.seq);
          if (ball.seq === 3) throw new Error('adapter unavailable');
          if (ball.seq === 4) return [];
          return [{ ...ball, cycleNumber: 999, text: 'Incorrect cycle', source: 'ai',
            outcome: 'generated', retryable: false, durationMs: 1 }];
        },
      },
    });
    worker.start();
    try {
      const until = Date.now() + 4000;
      while (Date.now() < until && await getCommentaryHighWaterSeq(pool, 'demo') < 5) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(invoked).toEqual([3, 4, 5]);
      expect(await worker.getStatus()).toMatchObject({
        latestCommentarySeq: 5, pendingJobs: 0, leasedJobs: 0, terminalFallbackCount: 5,
      });
      const rows = await pool.query('SELECT commentary FROM balls');
      for (const row of rows.rows) expect(row.commentary).not.toMatch(/Incorrect cycle|Must not persist/);
    } finally {
      await worker.stop();
    }
  });
});
