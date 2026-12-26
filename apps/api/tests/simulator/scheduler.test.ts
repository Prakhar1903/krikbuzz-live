import { expect, it, vi } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import { createSimulatorScheduler } from '../../src/modules/simulator/simulator.scheduler.js';
import type { AdvanceMatchResult } from '../../src/modules/simulator/simulator.types.js';

it('keeps a single scheduled tick during a manual delivery and waits for it on shutdown', async () => {
  vi.useFakeTimers();

  let finishTick!: (result: AdvanceMatchResult) => void;
  const tick = new Promise<AdvanceMatchResult>((resolve) => {
    finishTick = resolve;
  });
  const advanceMatch = vi.fn(() => tick);
  const scheduler = createSimulatorScheduler({
    service: { advanceMatch, getLatestSeq: async () => 1, onDeliveryCommitted: () => () => {} },
    logger: createLogger('silent'),
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });

  try {
    scheduler.start();
    await vi.advanceTimersByTimeAsync(50);
    expect(advanceMatch).toHaveBeenCalledTimes(1);

    scheduler.markManualDelivery(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(advanceMatch).toHaveBeenCalledTimes(1);

    const stopped = vi.fn();
    const stopping = scheduler.stop().then(stopped);
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).not.toHaveBeenCalled();

    finishTick({ status: 'not_due', nextDeliveryInMs: 2500 });
    await stopping;
    expect(stopped).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3000);
    expect(advanceMatch).toHaveBeenCalledTimes(1);
  } finally {
    finishTick({ status: 'locked' });
    await scheduler.stop();
    vi.useRealTimers();
  }
});

it('compensates for slow database writes, avoids catch-up bursts, and restarts cleanly', async () => {
  vi.useFakeTimers();

  let seq = 0;
  let writeDelayMs = 1000;
  const commitTimes: number[] = [];

  const advanceMatch = vi.fn(async () => {
    await new Promise((r) => setTimeout(r, writeDelayMs));
    seq += 1;
    commitTimes.push(Date.now());
    return {
      status: 'committed',
      latestSeq: seq,
      ball: { seq, createdAt: new Date().toISOString() },
    } as unknown as AdvanceMatchResult;
  });

  const scheduler = createSimulatorScheduler({
    service: { advanceMatch, getLatestSeq: async () => seq, onDeliveryCommitted: () => () => {} },
    logger: createLogger('silent'),
    matchId: 'demo',
    intervalMs: 2500,
    enabled: true,
  });

  try {
    scheduler.start();
    // Initial wake-up at 50ms + 1000ms slow write => commit #1 at 1050ms
    await vi.advanceTimersByTimeAsync(1050);
    expect(commitTimes).toHaveLength(1);

    // Next wake-up compensated by 1000ms (1500ms wait) + 1000ms write => commit #2 at +2500ms
    await vi.advanceTimersByTimeAsync(2500);
    expect(commitTimes).toHaveLength(2);
    expect(commitTimes[1]! - commitTimes[0]!).toBe(2500);

    // Simulate a write slower than intervalMs (3200ms) -> clamped to 50ms min delay (no burst)
    writeDelayMs = 3200;
    await vi.advanceTimersByTimeAsync(1500 + 3200);
    expect(commitTimes).toHaveLength(3);

    // Stop and restart after downtime: should wait 50ms + writeDelayMs, never burst
    await scheduler.stop();
    writeDelayMs = 200;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(commitTimes).toHaveLength(3);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(250);
    expect(commitTimes).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1000);
    expect(commitTimes).toHaveLength(4);
  } finally {
    await scheduler.stop();
    vi.useRealTimers();
  }
});
