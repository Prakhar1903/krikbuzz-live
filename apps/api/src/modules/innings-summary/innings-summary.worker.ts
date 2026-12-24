import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from '../../config/env.js';
import type { AiCoordinator } from '../ai/index.js';
import { buildDeterministicInningsSummary } from './innings-summary.fallback.js';
import { selectInningsHighlights } from './innings-summary.highlights.js';
import {
  claimDueInningsSummaryJob,
  completeInningsSummaryWithLease,
  readInningsSourceDataForJob,
  recoverRecentCompletedInningsJobs,
  rescheduleInningsSummaryWithLease,
  type ClaimedInningsSummaryJob,
} from './innings-summary.repository.js';
import {
  createConfiguredInningsSummaryService,
  type InningsSummaryService,
} from './innings-summary.service.js';
import { computeInningsSummaryFacts } from './innings-summary.statistics.js';
import type { InningsSummaryUpdateEvent } from './innings-summary.types.js';

export type InningsSummaryUpdateListener = (
  event: InningsSummaryUpdateEvent,
) => void | Promise<void>;

export interface InningsSummaryWorkerDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly summaryService: InningsSummaryService;
  readonly enabled?: boolean;
  readonly matchId?: string;
  readonly maxAttempts?: number;
  readonly retryBaseMs?: number;
  readonly retryMaxMs?: number;
  readonly leaseMs?: number;
  readonly pollMs?: number;
  readonly shutdownGraceMs?: number;
}

export interface InningsSummaryWorker {
  readonly start: () => void;
  readonly wake: () => void;
  readonly stop: () => Promise<void>;
  readonly processOneJob: () => Promise<boolean>;
  readonly onSummaryUpdated: (listener: InningsSummaryUpdateListener) => () => void;
}

export function createInningsSummaryWorker(
  deps: InningsSummaryWorkerDeps,
): InningsSummaryWorker {
  const enabled = deps.enabled ?? true;
  const defaultMatchId = deps.matchId ?? 'demo';
  const maxAttempts = Math.max(1, deps.maxAttempts ?? 2);
  const retryBaseMs = Math.max(100, deps.retryBaseMs ?? 2000);
  const retryMaxMs = Math.max(retryBaseMs, deps.retryMaxMs ?? 20_000);
  const leaseMs = Math.max(5000, deps.leaseMs ?? 30_000);
  const pollMs = Math.max(500, deps.pollMs ?? 3000);
  const shutdownGraceMs = Math.max(500, deps.shutdownGraceMs ?? 8000);

  const listeners = new Set<InningsSummaryUpdateListener>();
  let running = false;
  let stopping = false;
  let pumping = false;
  let wakeQueued = false;
  let pollTimer: NodeJS.Timeout | null = null;
  let activeTask: Promise<void> | null = null;

  function onSummaryUpdated(listener: InningsSummaryUpdateListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async function emitUpdated(event: InningsSummaryUpdateEvent): Promise<void> {
    for (const listener of listeners) {
      try {
        await listener(event);
      } catch (error) {
        deps.logger.error(
          { err: error, matchId: event.matchId, cycleNumber: event.cycleNumber, innings: event.innings },
          'Post-commit innings summary listener failed',
        );
      }
    }
  }

  async function executeJob(job: ClaimedInningsSummaryJob): Promise<void> {
    const sourceData = await readInningsSourceDataForJob(deps.pool, job);
    const battingTeamId = job.innings === 1 ? 'india' : 'australia';
    const bowlingTeamId = job.innings === 1 ? 'australia' : 'india';

    const { statistics, momentum, facts } = computeInningsSummaryFacts({
      matchId: job.matchId,
      cycleNumber: job.cycleNumber,
      innings: job.innings,
      battingTeamId: sourceData.completedSummary?.battingTeamId ?? battingTeamId,
      bowlingTeamId: sourceData.completedSummary?.bowlingTeamId ?? bowlingTeamId,
      battingTeam: job.battingTeam,
      bowlingTeam: job.bowlingTeam,
      startSeq: job.startSeq,
      endSeq: job.endSeq,
      deliveries: sourceData.deliveries,
      completedSummary: sourceData.completedSummary,
      matchResult: sourceData.matchResult,
    });

    const baseHighlights = selectInningsHighlights({ statistics, momentum });
    // An expired final lease still needs publication, without spending another AI request.
    const fallback = buildDeterministicInningsSummary({ statistics, highlights: baseHighlights });
    const outcome = job.attemptCount > maxAttempts
      ? { ...fallback, status: 'fallback' as const, source: 'deterministic' as const,
          retryable: false, errorCode: 'ATTEMPTS_EXHAUSTED', retryAfterMs: undefined }
      : await deps.summaryService.generateRecap({
      statistics,
      facts,
      baseHighlights,
    });

    if (
      outcome.status === 'fallback' &&
      outcome.retryable &&
      job.attemptCount < maxAttempts
    ) {
      const backoff = Math.min(
        retryMaxMs,
        retryBaseMs * Math.pow(2, Math.max(0, job.attemptCount - 1)),
      );
      const delayMs = outcome.retryAfterMs ? Math.max(backoff, outcome.retryAfterMs) : backoff;
      await rescheduleInningsSummaryWithLease(deps.pool, {
        id: job.id,
        leaseToken: job.leaseToken,
        delayMs,
        errorCode: outcome.errorCode ?? 'PROVIDER_RETRY',
      });
      return;
    }

    const finalStatus = outcome.status;
    const finalSource = outcome.source;
    const finalHeadline = outcome.headline || fallback.headline;
    const finalSummary = outcome.summary || fallback.summary;
    const finalHighlights = outcome.highlights.length === 3 ? outcome.highlights : fallback.highlights;

    const committed = await completeInningsSummaryWithLease(deps.pool, {
      id: job.id,
      leaseToken: job.leaseToken,
      status: finalStatus,
      source: finalSource,
      headline: finalHeadline,
      summaryText: finalSummary,
      highlights: finalHighlights,
      statistics,
      momentum,
      facts,
      lastErrorCode: outcome.errorCode,
    });

    if (!committed) {
      deps.logger.warn(
        { matchId: job.matchId, cycleNumber: job.cycleNumber, innings: job.innings },
        'Skipped stale innings summary completion due to lost lease',
      );
      return;
    }

    await emitUpdated({
      matchId: job.matchId,
      cycleNumber: job.cycleNumber,
      innings: job.innings,
      endSeq: job.endSeq,
      status: finalStatus,
      source: finalSource,
      revision: committed.revision,
    });
  }

  async function processOneJob(): Promise<boolean> {
    const job = await claimDueInningsSummaryJob(deps.pool, {
      leaseMs,
      maxAttempts,
    });
    if (!job) return false;
    await executeJob(job);
    return true;
  }

  async function pump(): Promise<void> {
    if (!running || stopping) return;
    if (pumping) {
      wakeQueued = true;
      return;
    }
    pumping = true;
    try {
      do {
        wakeQueued = false;
        while (running && !stopping) {
          const processed = await processOneJob();
          if (!processed) break;
        }
      } while (wakeQueued && running && !stopping);
    } catch (error) {
      deps.logger.error({ err: error }, 'Innings summary worker pump failed');
    } finally {
      pumping = false;
    }
  }

  function wake(): void {
    if (!running || stopping) return;
    if (pumping) {
      wakeQueued = true;
      return;
    }
    const task = pump().finally(() => {
      if (activeTask === task) activeTask = null;
    });
    activeTask = task;
  }

  function start(): void {
    if (!enabled || running) return;
    running = true;
    stopping = false;

    void recoverRecentCompletedInningsJobs(deps.pool, defaultMatchId)
      .then((count) => {
        if (count > 0) {
          deps.logger.info({ matchId: defaultMatchId, count }, 'Recovered missing innings summary jobs');
        }
        wake();
      })
      .catch((error) => {
        deps.logger.error({ err: error }, 'Failed bounded innings summary recovery on startup');
      });

    pollTimer = setInterval(() => {
      wake();
    }, pollMs);
    pollTimer.unref?.();
  }

  async function stop(): Promise<void> {
    stopping = true;
    running = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (activeTask) {
      await Promise.race([
        activeTask,
        new Promise<void>((resolve) => setTimeout(resolve, shutdownGraceMs)),
      ]);
    }
  }

  return {
    start,
    wake,
    stop,
    processOneJob,
    onSummaryUpdated,
  };
}

export function createConfiguredInningsSummaryWorker(params: {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly config: AppConfig;
  readonly aiCoordinator?: AiCoordinator;
}): InningsSummaryWorker {
  const summaryService = createConfiguredInningsSummaryService({
    config: params.config,
    logger: params.logger,
    aiCoordinator: params.aiCoordinator,
  });

  return createInningsSummaryWorker({
    pool: params.pool,
    logger: params.logger,
    summaryService,
    enabled: true,
    matchId: params.config.simulatorMatchId,
    maxAttempts: params.config.inningsSummaryMaxAttempts,
    retryBaseMs: params.config.inningsSummaryRetryBaseMs,
    retryMaxMs: params.config.inningsSummaryRetryMaxMs,
    leaseMs: Math.max(params.config.inningsSummaryLeaseMs, params.config.inningsSummaryTimeoutMs + 5000),
    pollMs: params.config.inningsSummaryPollMs,
  });
}
