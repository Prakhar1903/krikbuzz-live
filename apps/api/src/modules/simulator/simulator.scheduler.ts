import type { Logger } from 'pino';
import type { SimulatorService } from './simulator.service.js';
import {
  NewerSnapshotVersionError,
  SnapshotValidationError,
  type SimulatorStatus,
} from './simulator.types.js';

export interface SimulatorSchedulerDeps {
  readonly service: SimulatorService;
  readonly logger: Logger;
  readonly matchId: string;
  readonly intervalMs: number;
  readonly enabled: boolean;
}

export interface SimulatorScheduler {
  start: () => void;
  stop: () => Promise<void>;
  getStatus: () => Promise<SimulatorStatus>;
  markManualDelivery: (seq: number) => void;
}

const LOCK_RETRY_MS = 250;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;

export function createSimulatorScheduler(deps: SimulatorSchedulerDeps): SimulatorScheduler {
  let running = false;
  let stopping = false;
  let timer: NodeJS.Timeout | null = null;
  let inFlightTick: Promise<void> | null = null;
  let consecutiveFailures = 0;
  let lastSuccessfulDeliveryAt: string | null = null;
  let lastObservedSeq: number | null = null;

  function scheduleNext(delayMs: number): void {
    if (!running || stopping) return;
    if (timer) {
      clearTimeout(timer);
    }
    const clamped = Math.max(25, Math.round(delayMs));
    timer = setTimeout(() => {
      timer = null;
      inFlightTick = runTick().finally(() => {
        inFlightTick = null;
      });
    }, clamped);
    timer.unref();
  }

  async function runTick(): Promise<void> {
    if (!running || stopping) return;
    const startedAt = Date.now();

    try {
      const outcome = await deps.service.advanceMatch(deps.matchId, {
        mode: 'scheduled',
        intervalMs: deps.intervalMs,
      });

      consecutiveFailures = 0;

      if (outcome.status === 'committed') {
        lastObservedSeq = outcome.latestSeq;
        lastSuccessfulDeliveryAt = outcome.ball.createdAt;
        // Compensate for transaction duration so steady-state cadence stays
        // comfortably under 3 seconds.
        const elapsed = Date.now() - startedAt;
        scheduleNext(Math.max(50, deps.intervalMs - elapsed));
        return;
      }

      if (outcome.status === 'not_due') {
        scheduleNext(Math.min(deps.intervalMs, Math.max(50, outcome.nextDeliveryInMs + 15)));
        return;
      }

      // Locked by another worker or manual call; retry briefly.
      scheduleNext(LOCK_RETRY_MS);
    } catch (error) {
      if (error instanceof SnapshotValidationError || error instanceof NewerSnapshotVersionError) {
        // Fail-closed corruption or newer snapshot version stops the local
        // scheduler loop cleanly rather than thrashing.
        running = false;
        deps.logger.error(
          { err: error, matchId: deps.matchId },
          'Scheduler stopped due to incompatible or invalid runtime snapshot',
        );
        return;
      }

      consecutiveFailures += 1;
      const backoffMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (consecutiveFailures - 1));
      if (consecutiveFailures === 1 || consecutiveFailures % 5 === 0) {
        deps.logger.warn(
          {
            err: error,
            matchId: deps.matchId,
            retryCount: consecutiveFailures,
            backoffMs,
          },
          'Simulator database error; backing off before retry',
        );
      }
      scheduleNext(backoffMs);
    }
  }

  function start(): void {
    if (!deps.enabled) {
      deps.logger.info({ matchId: deps.matchId }, 'Simulator disabled by configuration');
      return;
    }
    if (running) return;
    running = true;
    stopping = false;
    deps.logger.info(
      { matchId: deps.matchId, intervalMs: deps.intervalMs },
      'Simulator scheduler started',
    );
    scheduleNext(50);
  }

  async function stop(): Promise<void> {
    if (!running && !timer && !inFlightTick) return;
    stopping = true;
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (inFlightTick) {
      await inFlightTick;
    }
    deps.logger.info({ matchId: deps.matchId }, 'Simulator scheduler stopped');
  }

  function markManualDelivery(seq: number): void {
    lastObservedSeq = seq;
    lastSuccessfulDeliveryAt = new Date().toISOString();
    // The manual transaction moves the persisted due time. The existing tick
    // will recheck it and schedule the next wake-up without starting a second loop.
  }

  async function getStatus(): Promise<SimulatorStatus> {
    let latestSeq = lastObservedSeq;
    try {
      latestSeq = await deps.service.getLatestSeq(deps.matchId);
      if (latestSeq !== null) {
        lastObservedSeq = latestSeq;
      }
    } catch {
      // Fall back to last observed seq if DB is temporarily unavailable.
    }

    return {
      enabled: deps.enabled,
      running,
      matchId: deps.matchId,
      intervalMs: deps.intervalMs,
      latestSeq,
      lastSuccessfulDeliveryAt,
      consecutiveFailures,
    };
  }

  return {
    start,
    stop,
    getStatus,
    markManualDelivery,
  };
}
