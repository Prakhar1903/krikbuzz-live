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
