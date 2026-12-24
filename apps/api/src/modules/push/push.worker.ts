import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import {
  claimDuePushJobs,
  getPushQueuePendingCount,
  markPushJobFailed,
  markPushJobSent,
  removeExpiredPushSubscription,
  reschedulePushJob,
  type ClaimedPushJob,
} from './push.repository.js';
import { createConfiguredPushSender } from './push.sender.js';
import type { PushSender, PushWorkerStatus } from './push.types.js';

export interface PushWorkerDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly sender: PushSender;
  readonly enabled: boolean;
  readonly concurrency?: number;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly leaseMs?: number;
  readonly pollMs?: number;
  readonly maxJobAgeMs?: number;
  readonly retryBaseMs?: number;
  readonly retryMaxMs?: number;
  readonly shutdownGraceMs?: number;
  readonly now?: () => number;
}

export interface PushWorker {
  readonly start: () => void;
  readonly wake: () => void;
  readonly stop: () => Promise<void>;
  readonly getStatus: () => Promise<PushWorkerStatus>;
}

export function createPushWorker(deps: PushWorkerDeps): PushWorker {
  const concurrency = Math.max(1, deps.concurrency ?? 4);
  const maxAttempts = Math.max(1, deps.maxAttempts ?? 3);
  const timeoutMs = Math.max(500, deps.timeoutMs ?? 5000);
  const leaseMs = Math.max(5000, deps.leaseMs ?? 30_000);
  const pollMs = Math.max(500, deps.pollMs ?? 5000);
  const maxJobAgeMs = Math.max(5000, deps.maxJobAgeMs ?? 60_000);
  const retryBaseMs = Math.max(100, deps.retryBaseMs ?? 1000);
  const retryMaxMs = Math.max(retryBaseMs, deps.retryMaxMs ?? 15_000);
  const shutdownGraceMs = Math.max(500, deps.shutdownGraceMs ?? 8000);
  const now = deps.now ?? (() => Date.now());

  const activeJobs = new Set<Promise<void>>();
  let running = false;
  let stopping = false;
  let pumping = false;
  let wakeDuringPump = false;
  let pumpScheduled = false;
  let pollTimer: NodeJS.Timeout | null = null;
  let sentCount = 0;
  let failedCount = 0;
  let expiredCount = 0;

  function schedulePump(): void {
    if (!deps.enabled || !deps.sender.isConfigured || !running || stopping || pumpScheduled) {
      return;
    }
    if (pumping) {
      wakeDuringPump = true;
      return;
    }
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      void pump();
    });
  }

  async function processJob(job: ClaimedPushJob): Promise<void> {
    if (now() - job.createdAtMs > maxJobAgeMs) {
      failedCount += 1;
      await markPushJobFailed(deps.pool, {
        jobId: job.id,
        leaseToken: job.leaseToken,
        errorCode: 'EXPIRED_AGE',
      });
      return;
    }

    const result = await deps.sender.send(
      { endpoint: job.endpoint, p256dh: job.p256dh, auth: job.auth },
      job.payloadJson,
      { timeoutMs, ttlSeconds: Math.ceil(maxJobAgeMs / 1000) },
    );

    if (result.ok) {
      sentCount += 1;
      await markPushJobSent(deps.pool, job.id, job.leaseToken);
      return;
    }

    if (result.kind === 'expired') {
      expiredCount += 1;
      await removeExpiredPushSubscription(deps.pool, {
        subscriptionId: job.subscriptionId,
        jobId: job.id,
        leaseToken: job.leaseToken,
        errorCode: result.errorCode,
      });
      return;
    }

    if (
      (result.kind === 'transient' || result.kind === 'rate_limited') &&
      job.attemptCount < maxAttempts
    ) {
      const exp = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.max(0, job.attemptCount - 1));
      const delayMs = result.retryAfterMs !== undefined ? Math.max(exp, result.retryAfterMs) : exp;
      await reschedulePushJob(deps.pool, {
        jobId: job.id,
        leaseToken: job.leaseToken,
        delayMs,
        errorCode: result.errorCode,
      });
      return;
    }

    failedCount += 1;
    await markPushJobFailed(deps.pool, {
      jobId: job.id,
      leaseToken: job.leaseToken,
      errorCode: result.errorCode,
    });
  }

  async function pump(): Promise<void> {
    if (pumping || !deps.enabled || !deps.sender.isConfigured || !running || stopping) {
      return;
    }
    pumping = true;
    try {
      while (running && !stopping && activeJobs.size < concurrency) {
        const capacity = concurrency - activeJobs.size;
        const claimed = await claimDuePushJobs(deps.pool, {
          limit: capacity,
          leaseMs,
        });
        if (!running || stopping || claimed.length === 0) {
          break;
        }
        for (const job of claimed) {
          const task = processJob(job)
            .catch((error) => {
              deps.logger.error(
                { err: error, matchId: job.matchId, ballSeq: job.ballSeq },
                'Push delivery job failed unexpectedly',
              );
            })
            .finally(() => {
              activeJobs.delete(task);
              if (running && !stopping) {
                schedulePump();
              }
            });
          activeJobs.add(task);
        }
      }
    } catch (error) {
      deps.logger.error({ err: error }, 'Push worker pump failed');
    } finally {
      pumping = false;
      if (wakeDuringPump) {
        wakeDuringPump = false;
        schedulePump();
      }
    }
  }

  function start(): void {
    if (!deps.enabled || !deps.sender.isConfigured || running || stopping) {
      return;
    }
    running = true;
    stopping = false;
    pollTimer = setInterval(() => {
      schedulePump();
    }, pollMs);
    pollTimer.unref();
    schedulePump();
    deps.logger.info({ concurrency, maxAttempts, leaseMs, pollMs }, 'Push worker started');
  }

  function wake(): void {
    if (!deps.enabled || !deps.sender.isConfigured || !running || stopping) {
      return;
    }
    schedulePump();
  }

  async function stop(): Promise<void> {
    stopping = true;
    running = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (activeJobs.size > 0) {
      await Promise.race([
        Promise.allSettled([...activeJobs]),
        new Promise((resolve) => setTimeout(resolve, shutdownGraceMs).unref()),
      ]);
    }
    stopping = false;
  }

  async function getStatus(): Promise<PushWorkerStatus> {
    const pendingCount = await getPushQueuePendingCount(deps.pool);
    return {
      enabled: deps.enabled && deps.sender.isConfigured,
      running,
      pendingCount,
      sentCount,
      failedCount,
      expiredCount,
    };
  }

  return { start, wake, stop, getStatus };
}

export function createConfiguredPushWorker(deps: {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly logger: Logger;
}): PushWorker {
  const sender = createConfiguredPushSender(deps.config, deps.logger);
  return createPushWorker({
    pool: deps.pool,
    logger: deps.logger,
    sender,
    enabled: deps.config.pushNotificationsEnabled && sender.isConfigured,
    concurrency: deps.config.pushWorkerConcurrency,
    maxAttempts: deps.config.pushWorkerMaxAttempts,
    timeoutMs: deps.config.pushWorkerTimeoutMs,
    leaseMs: deps.config.pushWorkerLeaseMs,
    pollMs: deps.config.pushWorkerPollMs,
    maxJobAgeMs: deps.config.pushWorkerMaxJobAgeMs,
  });
}
