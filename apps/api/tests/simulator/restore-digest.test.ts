import pino from 'pino';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createSimulatorService } from '../../src/modules/simulator/index.js';
import {
  computeRuntimeDigest,
  fetchNormalizedSnapshot,
  normalizeUtcTimestamp,
} from '../../../../scripts/benchmark/restore-digest.js';
import { createTestPool, prepareTestDatabase } from '../helpers.js';

describe('Restore digest UTC normalization', () => {
  const pool = createTestPool();
  const logger = pino({ level: 'silent' });

  beforeEach(async () => {
    await prepareTestDatabase(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('produces identical digests for equivalent timestamps across time zones and fails on real data changes', () => {
    expect(normalizeUtcTimestamp('2026-12-26T05:30:00.123Z')).toBe('2026-12-26T05:30:00.123Z');
    expect(normalizeUtcTimestamp('2026-12-26T11:00:00.123+05:30')).toBe('2026-12-26T05:30:00.123Z');
    expect(normalizeUtcTimestamp('2026-12-25 21:30:00.123-08:00')).toBe('2026-12-26T05:30:00.123Z');

    expect(normalizeUtcTimestamp('2026-12-26 05:30:00.123456+00')).toBe('2026-12-26T05:30:00.123Z');
    const baseRow = {
      match_id: 'demo',
      cycle_id: '11111111-1111-4111-8111-111111111111',
      rng_state: 123456,
      consecutive_illegal_deliveries: 0,
      next_delivery_at: '2026-12-26T05:30:00.123Z',
      updated_at: '2026-12-26T05:29:57.500Z',
      state_json: { version: 1, runs: 42 },
    };

    const istEquivalent = {
      ...baseRow,
      next_delivery_at: '2026-12-26T11:00:00.123+05:30',
      updated_at: '2026-12-26 10:59:57.5+05:30',
      state_json: { runs: 42, version: 1 },
    };

    const pstEquivalent = {
      ...baseRow,
      next_delivery_at: new Date('2026-12-26T05:30:00.123Z'),
      updated_at: '2026-12-25T21:29:57.500-08:00',
    };

    const digestUtc = computeRuntimeDigest(baseRow);
    expect(digestUtc).not.toBeNull();
    expect(computeRuntimeDigest(istEquivalent)).toBe(digestUtc);
    expect(computeRuntimeDigest(pstEquivalent)).toBe(digestUtc);

    // Real data changes must produce a different digest
    expect(
      computeRuntimeDigest({ ...baseRow, updated_at: '2026-12-26T05:29:57.501Z' }),
    ).not.toBe(digestUtc);
    expect(computeRuntimeDigest({ ...baseRow, rng_state: 123457 })).not.toBe(digestUtc);
    expect(
      computeRuntimeDigest({ ...baseRow, state_json: { version: 1, runs: 43 } }),
    ).not.toBe(digestUtc);
  });

  it('produces identical PostgreSQL snapshot digests even when session TimeZone differs', async () => {
    const sim = createSimulatorService({
      pool,
      logger,
      defaultSeed: 20261221,
      intervalMs: 2500,
      recoveryPolicy: 'fail',
    });
    const res = await sim.advanceMatch('demo', { mode: 'manual' });
    expect(res.status).toBe('committed');

    const c1 = await pool.connect();
    try {
      const noReleaseClient = { query: c1.query.bind(c1), release: () => {} };
      await c1.query("SET TIME ZONE 'Asia/Kolkata'");
      const snapIst = await fetchNormalizedSnapshot({
        connect: async () => noReleaseClient,
      } as unknown as typeof pool);

      await c1.query("SET TIME ZONE 'America/Los_Angeles'");
      const snapPst = await fetchNormalizedSnapshot({
        connect: async () => noReleaseClient,
      } as unknown as typeof pool);

      expect(snapIst.runtimeDigest).not.toBeNull();
      expect(snapIst.runtimeDigest).toBe(snapPst.runtimeDigest);
      expect(snapIst).toEqual(snapPst);
    } finally {
      c1.release();
    }

    const snapPool = await fetchNormalizedSnapshot(pool);
    expect(snapPool.balls).toBe(1);
    expect(snapPool.runtimeDigest).not.toBeNull();
  });
});
