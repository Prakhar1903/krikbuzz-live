import { renderFallbackCommentary } from './commentary.fallback.js';
import { buildCommentaryFacts } from './commentary.facts.js';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import type { AiCoordinator } from '../ai/index.js';
import {
  claimDueCommentaryJobs,
  getCommentaryQueueSnapshot,
  peekDueCommentaryJobs,
  persistCommentaryPublication,
  rescheduleCommentaryJob,
  type ClaimedCommentaryJob,
} from './commentary.repository.js';
import {
  createConfiguredCommentaryService,
  type CommentaryService,
} from './commentary.service.js';
import type {
  CommentaryGenerationResult,
  CommentaryUpdateEvent,
  CommentaryUpdateListener,
  CommentaryWorkerStatus,
} from './commentary.types.js';

export interface CommentaryWorkerDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly commentaryService: CommentaryService;
  readonly enabled: boolean;
  readonly matchId?: string;
  readonly maxConcurrency?: number;
  readonly batchSize?: number;
  readonly maxBatchWaitMs?: number;
  readonly maxAttempts?: number;
  readonly recoverExpiredLease?: boolean;
  readonly retryBaseMs?: number;
  readonly retryMaxMs?: number;
  readonly leaseMs?: number;
  readonly pollMs?: number;
  readonly maxJobAgeMs?: number;
  readonly shutdownGraceMs?: number;
  readonly now?: () => number;
  readonly random?: () => number;
}

export interface CommentaryWorker {
  readonly start: () => void;
  readonly wake: () => void;
  readonly stop: () => Promise<void>;
  readonly getStatus: (matchId?: string) => Promise<CommentaryWorkerStatus>;
  readonly onCommentaryUpdated: (listener: CommentaryUpdateListener) => () => void;
}

export function createCommentaryWorker(deps: CommentaryWorkerDeps): CommentaryWorker {
  const defaultMatchId = deps.matchId ?? 'demo';
  const maxConcurrency = Math.max(1, deps.maxConcurrency ?? 2);
  const batchSize = Math.max(1, deps.batchSize ?? 2);
  const maxBatchWaitMs = Math.max(0, deps.maxBatchWaitMs ?? 2800);
  const maxAttempts = Math.max(1, deps.maxAttempts ?? 3);
  const retryBaseMs = Math.max(100, deps.retryBaseMs ?? 2000);
  const retryMaxMs = Math.max(retryBaseMs, deps.retryMaxMs ?? 30_000);
  const leaseMs = Math.max(5000, deps.leaseMs ?? 30_000);
  const pollMs = Math.max(500, deps.pollMs ?? 5000);
  const maxJobAgeMs = Math.max(5000, deps.maxJobAgeMs ?? 90_000);
  const shutdownGraceMs = Math.max(500, deps.shutdownGraceMs ?? 9500);
  const now = deps.now ?? (() => Date.now());
  const random = deps.random ?? (() => Math.random());

  const listeners = new Set<CommentaryUpdateListener>();
  const activeBatches = new Set<Promise<void>>();

  let running = false;
  let stopping = false;
  let pumpScheduled = false;
  let pumping = false;
  let pendingPump: Promise<void> | undefined;
  let wakeDuringPump = false;
  let pollTimer: NodeJS.Timeout | null = null;
  let batchWaitTimer: NodeJS.Timeout | null = null;
  let cooldownTimer: NodeJS.Timeout | null = null;

  let providerCooldownUntilMs = 0;
  let completedAiCount = 0;
  let terminalFallbackCount = 0;
  let providerFailureCount = 0;
  let lastSuccessfulGenerationAt: string | null = null;

  function onCommentaryUpdated(listener: CommentaryUpdateListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async function emitUpdated(event: CommentaryUpdateEvent): Promise<void> {
    for (const listener of listeners) {
      try {
        await listener(event);
      } catch (error) {
        deps.logger.error(
          { err: error, matchId: event.matchId, commentarySeq: event.commentarySeq },
          'Post-commit commentary listener failed',
        );
      }
    }
  }

  function clearTimers(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (batchWaitTimer) {
      clearTimeout(batchWaitTimer);
      batchWaitTimer = null;
    }
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
  }

  function schedulePump(): void {
    if (!deps.enabled || !running || stopping || pumpScheduled) {
      return;
    }
    if (pumping) {
      wakeDuringPump = true;
      return;
    }
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      pendingPump = pump();
    });
  }

  function scheduleBatchWait(delayMs: number): void {
    if (!running || stopping || batchWaitTimer) {
      return;
    }
    batchWaitTimer = setTimeout(() => {
      batchWaitTimer = null;
      schedulePump();
    }, Math.max(10, delayMs));
    batchWaitTimer.unref();
  }

  function scheduleCooldownWake(untilMs: number): void {
    if (!running || stopping) {
      return;
    }
    const delayMs = Math.max(50, untilMs - now());
    if (cooldownTimer) {
      clearTimeout(cooldownTimer);
    }
    cooldownTimer = setTimeout(() => {
      cooldownTimer = null;
      schedulePump();
    }, delayMs);
    cooldownTimer.unref();
  }

  function computeRetryDelayMs(attemptCount: number, retryAfterMs?: number): number {
    const exp = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.max(0, attemptCount - 1));
    const jitter = Math.round(exp * 0.2 * random());
    const withJitter = Math.min(retryMaxMs, exp + jitter);
    return retryAfterMs !== undefined ? Math.max(withJitter, retryAfterMs) : withJitter;
  }

  async function processJobResult(
    job: ClaimedCommentaryJob,
    result: CommentaryGenerationResult,
  ): Promise<void> {
    if (result.source === 'ai' && result.outcome === 'generated') {
      const persisted = await persistCommentaryPublication(deps.pool, {
        ballId: job.ballId,
        matchId: job.matchId,
        cycleId: job.cycleId,
        cycleNumber: job.cycleNumber,
        ballSeq: job.ballSeq,
        leaseToken: job.leaseToken,
        commentary: result.text,
        status: 'ready',
        source: 'ai',
      });

      if (persisted.persisted) {
        completedAiCount += 1;
        lastSuccessfulGenerationAt = new Date(now()).toISOString();
        await emitUpdated(persisted.event);
      } else {
        deps.logger.warn(
          { matchId: job.matchId, ballSeq: job.ballSeq, reason: persisted.reason },
          'Skipped stale or duplicate AI commentary publication',
        );
      }
      return;
    }

    if (result.failureReason === 'concurrency_saturated' && now() - job.createdAtMs < maxJobAgeMs) {
      await rescheduleCommentaryJob(deps.pool, {
        ballId: job.ballId,
        leaseToken: job.leaseToken,
        delayMs: 500,
        failureReason: 'concurrency_saturated',
        decrementAttempt: true,
      });
      return;
    }

    providerFailureCount += 1;
    if (result.retryAfterMs !== undefined && result.retryAfterMs > 0) {
      const candidateUntil = now() + result.retryAfterMs;
      if (candidateUntil > providerCooldownUntilMs) {
        providerCooldownUntilMs = candidateUntil;
        scheduleCooldownWake(providerCooldownUntilMs);
      }
    }

    const jobAgeMs = Math.max(0, now() - job.createdAtMs);
    const canRetry =
      result.retryable && job.attemptCount < maxAttempts && jobAgeMs < maxJobAgeMs;

    if (canRetry) {
      const delayMs = Math.min(maxJobAgeMs - jobAgeMs, computeRetryDelayMs(job.attemptCount, result.retryAfterMs));
      await rescheduleCommentaryJob(deps.pool, {
        ballId: job.ballId,
        leaseToken: job.leaseToken,
        delayMs,
        failureReason: result.failureReason ?? 'provider_error',
      });
      return;
    }

    // Terminal fallback: persist trusted deterministic text with status='failed' and source='fallback'.
    const persisted = await persistCommentaryPublication(deps.pool, {
      ballId: job.ballId,
      matchId: job.matchId,
      cycleId: job.cycleId,
      cycleNumber: job.cycleNumber,
      ballSeq: job.ballSeq,
      leaseToken: job.leaseToken,
      commentary: result.text,
      status: 'failed',
      source: 'fallback',
    });

    if (persisted.persisted) {
      terminalFallbackCount += 1;
      await emitUpdated(persisted.event);
    }
  }

  // Even a broken adapter or a crashed final attempt must eventually
  // produce a factual line, without sending expired history to Gemini.
  function fallback(job: ClaimedCommentaryJob, retryable: boolean): CommentaryGenerationResult {
    return {
      matchId: job.matchId, cycleNumber: job.cycleNumber, seq: job.ballSeq,
      text: renderFallbackCommentary(buildCommentaryFacts(job.ball, job.teamContext)),
      source: 'fallback', outcome: 'fallback', failureReason: 'provider_error',
      retryable, durationMs: 0,
    };
  }

  let generation = 0;
  async function runBatch(jobs: ClaimedCommentaryJob[], epoch: number): Promise<void> {
    // A provider cooldown blocks inference, not publication. Keep draining
    // due jobs with grounded text rather than building an unbounded backlog.
    const eligible = providerCooldownUntilMs > now() ? [] : jobs.filter((job) => {
      // A killed process may never have received its response. Allow one
      // budgeted recovery only for abandoned leases, never ordinary failures.
      const recovery = deps.recoverExpiredLease && job.reclaimedExpiredLease &&
        job.attemptCount === maxAttempts + 1;
      return (job.attemptCount <= maxAttempts || recovery) && now() - job.createdAtMs < maxJobAgeMs;
    });
    const bySeq = new Map<number, CommentaryGenerationResult | null>();
    if (eligible.length) {
      try {
        const results = await deps.commentaryService.generateForBatch(
          eligible.map((j) => j.ball), eligible[0]!.teamContext,
        );
        for (const result of results) {
          bySeq.set(result.seq, bySeq.has(result.seq) ? null : result);
        }
      } catch {
        deps.logger.error({ count: eligible.length }, 'Commentary batch generation failed');
      }
    }
    for (const job of jobs) {
      if (epoch !== generation) return;
      const result = bySeq.get(job.ballSeq);
      const valid = result && result.matchId === job.matchId &&
        result.cycleNumber === job.cycleNumber && result.text.trim().length > 0;
      try {
        await processJobResult(job, valid ? result : fallback(job, eligible.includes(job)));
      } catch (error) {
        deps.logger.error(
          { err: error, matchId: job.matchId, ballSeq: job.ballSeq },
          'Failed to persist commentary job outcome',
        );
      }
    }
  }

  async function pump(): Promise<void> {
    if (pumping || !deps.enabled || !running || stopping) {
      return;
    }

    pumping = true;
    try {
      while (running && !stopping && activeBatches.size < maxConcurrency) {
        if (batchSize > 1 && maxBatchWaitMs > 0) {
          const peek = await peekDueCommentaryJobs(deps.pool);
          if (!running || stopping) break;
          if (peek.dueCount === 0) {
            break;
          }
          if (peek.dueCount < batchSize && peek.oldestAgeMs < maxBatchWaitMs) {
            scheduleBatchWait(maxBatchWaitMs - peek.oldestAgeMs);
            break;
          }
        }

        if (!running || stopping) break;
        const claimed = await claimDueCommentaryJobs(deps.pool, {
          batchSize,
          leaseMs,
        });

        if (!running || stopping) {
          // Shutdown raced the claim. No provider call was made for these jobs.
          await Promise.all(claimed.map(job => rescheduleCommentaryJob(deps.pool, {
            ballId: job.ballId, leaseToken: job.leaseToken, delayMs: 0,
            failureReason: 'shutdown', decrementAttempt: true,
          })));
          break;
        }
        if (claimed.length === 0) {
          break;
        }

        if (batchWaitTimer) {
          clearTimeout(batchWaitTimer);
          batchWaitTimer = null;
        }

        const batchPromise = runBatch(claimed, generation).catch(() => {
          deps.logger.error('Commentary batch failed; unfinished work will recover after lease expiry');
        }).finally(() => {
          activeBatches.delete(batchPromise);
          if (running && !stopping) {
            schedulePump();
          }
        });
        activeBatches.add(batchPromise);
      }
    } catch (error) {
      deps.logger.error({ err: error }, 'Commentary worker pump failed');
    } finally {
      pumping = false;
      if (wakeDuringPump) {
        wakeDuringPump = false;
        schedulePump();
      }
    }
  }

  function start(): void {
    if (!deps.enabled || running || stopping) {
      return;
    }
    running = true;
    stopping = false;
    pollTimer = setInterval(() => {
      schedulePump();
    }, pollMs);
    pollTimer.unref();
    schedulePump();
    deps.logger.info(
      { maxConcurrency, batchSize, maxBatchWaitMs, maxAttempts, leaseMs, pollMs },
      'Commentary worker started',
    );
  }

  function wake(): void {
    if (!deps.enabled || !running || stopping) {
      return;
    }
    schedulePump();
  }

  async function stop(): Promise<void> {
    if (!running && !stopping) {
      return;
    }
    stopping = true;
    running = false;
    clearTimers();

    if (pendingPump || activeBatches.size > 0) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.allSettled([pendingPump, ...activeBatches]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, shutdownGraceMs);
          timer.unref();
        }),
      ]);
      if (timer) {
        clearTimeout(timer);
      }
    }
    generation += 1;
    stopping = false;
    deps.logger.info('Commentary worker stopped');
  }

  async function getStatus(matchId = defaultMatchId): Promise<CommentaryWorkerStatus> {
    const snapshot = await getCommentaryQueueSnapshot(deps.pool, matchId);
    const currentMs = now();
    return {
      enabled: deps.enabled,
      running,
      activeBatches: activeBatches.size,
      configuredConcurrency: maxConcurrency,
      configuredBatchSize: batchSize,
      pendingJobs: snapshot.pendingJobs,
      leasedJobs: snapshot.leasedJobs,
      retryJobs: snapshot.retryJobs,
      oldestPendingAgeMs: snapshot.oldestPendingAgeMs,
      completedAiCount,
      terminalFallbackCount,
      providerFailureCount,
      providerCooldownUntil:
        providerCooldownUntilMs > currentMs
          ? new Date(providerCooldownUntilMs).toISOString()
          : null,
      lastSuccessfulGenerationAt,
      latestCommentarySeq: snapshot.latestCommentarySeq,
    };
  }

  return {
    start,
    wake,
    stop,
    getStatus,
    onCommentaryUpdated,
  };
}

export function createConfiguredCommentaryWorker(params: {
  readonly config: AppConfig;
  readonly pool: Pool;
  readonly logger: Logger;
  readonly commentaryService?: CommentaryService;
  readonly aiCoordinator?: AiCoordinator;
}): CommentaryWorker {
  const commentaryService =
    params.commentaryService ??
    createConfiguredCommentaryService({
      config: params.config,
      pool: params.pool,
      logger: params.logger,
      aiCoordinator: params.aiCoordinator,
    });

  return createCommentaryWorker({
    pool: params.pool,
    logger: params.logger,
    commentaryService,
    enabled: params.config.aiCommentaryEnabled,
    matchId: params.config.simulatorMatchId,
    maxConcurrency: params.config.aiCommentaryMaxConcurrency,
    batchSize: params.config.aiCommentaryBatchSize,
    maxBatchWaitMs: params.config.aiCommentaryMaxBatchWaitMs,
    maxAttempts: params.config.aiCommentaryMaxAttempts,
    recoverExpiredLease: params.config.aiCommentaryProvider === 'cloudflare',
    retryBaseMs: params.config.aiCommentaryRetryBaseMs,
    retryMaxMs: params.config.aiCommentaryRetryMaxMs,
    leaseMs: Math.max(params.config.aiCommentaryLeaseMs, params.config.aiCommentaryTimeoutMs + 5000),
    pollMs: params.config.aiCommentaryPollMs,
    maxJobAgeMs: params.config.aiCommentaryMaxJobAgeMs,
  });
}
