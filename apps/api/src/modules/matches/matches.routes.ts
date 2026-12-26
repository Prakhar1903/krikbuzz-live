import { Router, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { ApiErrorBody } from '@krikbuzz/shared';
import { requireRole } from '../../middleware/auth.js';
import { AppError } from '../../utils/errors.js';
import {
  getCommentaryHighWaterSeq,
  readCommentaryUpdatesInRange,
} from '../commentary/commentary.repository.js';
import type { SimulatorScheduler } from '../simulator/simulator.scheduler.js';
import type { SimulatorService } from '../simulator/simulator.service.js';
import {
  fetchCycleBallBatch,
  fetchBallBatch,
  getCycleBallBounds,
  getMatchHighWaterSeq,
  getScorecardSnapshot,
  listMatches,
} from './matches.queries.js';
import {
  emptySimulateBodySchema,
  parseBoundedLimitQueryParam,
  parseOptionalNonNegativeIntQueryParam,
  parseSinceQueryParam,
} from './matches.schemas.js';

const DEFAULT_REPLAY_BATCH_SIZE = 500;
const DEFAULT_CYCLE_PAGE_SIZE = 200;
const MAX_CYCLE_PAGE_SIZE = 500;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MatchesRouterDeps {
  readonly pool: Pool;
  readonly logger: Logger;
  readonly authenticate: RequestHandler;
  readonly simulatorService: SimulatorService;
  readonly simulatorScheduler: SimulatorScheduler;
  readonly replayBatchSize?: number;
  /** Optional test hook executed between replay batches. */
  readonly onReplayBatchSent?: (batchIndex: number) => void | Promise<void>;
}

function waitForDrain(res: Response): Promise<void> {
  return new Promise((resolve) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

async function writeChunk(res: Response, chunk: string): Promise<boolean> {
  if (res.destroyed || res.writableEnded) {
    return false;
  }
  const ok = res.write(chunk);
  if (!ok) {
    await waitForDrain(res);
  }
  return !res.destroyed && !res.writableEnded;
}

export function createMatchesRouter(deps: MatchesRouterDeps): Router {
  const router = Router();
  const batchSize = deps.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE;

  const adminSimulateLimiter = rateLimit({
    windowMs: 60_000,
    max: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many manual simulation requests. Please slow down.',
        },
      };
      res.status(429).json(body);
    },
  });

  router.get('/', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const matches = await listMatches(deps.pool);
    res.status(200).json({ matches });
  });

  router.get('/:id/scorecard', async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const scorecard = await getScorecardSnapshot(deps.pool, matchId);
    if (!scorecard) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    res.status(200).json(scorecard);
  });

  router.get('/:id/cycles/:cycleId/balls', async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    const cycleId = String(req.params.cycleId ?? '').trim();
    if (!matchId || !UUID_REGEX.test(cycleId)) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match cycle was not found.');
    }

    const since = parseSinceQueryParam(req.query.since);
    const requestedThrough = parseOptionalNonNegativeIntQueryParam(
      req.query.through,
      'through',
    );
    const limit = parseBoundedLimitQueryParam(
      req.query.limit,
      DEFAULT_CYCLE_PAGE_SIZE,
      MAX_CYCLE_PAGE_SIZE,
    );
    const bounds = await getCycleBallBounds(deps.pool, matchId, cycleId);
    if (!bounds) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match cycle was not found.');
    }
    if (requestedThrough !== undefined && requestedThrough > bounds.latestSeq) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Query parameter "through" cannot exceed the cycle sequence.',
      );
    }

    const highWaterSeq = requestedThrough ?? bounds.latestSeq;
    const rows = await fetchCycleBallBatch(deps.pool, {
      matchId,
      cycleId,
      afterSeq: since,
      throughSeq: highWaterSeq,
      limit: limit + 1,
    });
    const hasMore = rows.length > limit;
    const balls = hasMore ? rows.slice(0, limit) : rows;
    res.status(200).json({
      matchId,
      cycleId,
      cycleNumber: bounds.cycleNumber,
      firstSeq: bounds.firstSeq,
      highWaterSeq,
      balls,
      pagination: {
        hasMore,
        nextSince: balls.length > 0 ? balls[balls.length - 1]!.seq : since,
      },
    });
  });

  router.get('/:id/balls', async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    const since = parseSinceQueryParam(req.query.since);

    // Capture fixed high-water sequence once before streaming begins.
    const highWaterSeq = await getMatchHighWaterSeq(deps.pool, matchId);
    if (highWaterSeq === null) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    if (highWaterSeq <= since) {
      res.status(200).json({ balls: [] });
      return;
    }

    // Fetch the first batch BEFORE sending headers so a DB error here still
    // flows through the standard JSON error middleware.
    let cursor = since;
    let firstBatch = await fetchBallBatch(deps.pool, {
      matchId,
      afterSeq: cursor,
      highWaterSeq,
      limit: batchSize,
    });

    if (firstBatch.length === 0) {
      res.status(200).json({ balls: [] });
      return;
    }

    let clientDisconnected = false;
    const onClose = () => {
      clientDisconnected = true;
    };
    req.on('close', onClose);

    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    try {
      let wroteFirstItem = false;
      if (!(await writeChunk(res, '{"balls":['))) {
        return;
      }

      let batchIndex = 0;
      let currentBatch = firstBatch;
      firstBatch = [];

      while (currentBatch.length > 0 && !clientDisconnected) {
        const parts: string[] = [];
        for (const ball of currentBatch) {
          parts.push((wroteFirstItem ? ',' : '') + JSON.stringify(ball));
          wroteFirstItem = true;
          cursor = ball.seq;
        }

        if (!(await writeChunk(res, parts.join('')))) {
          return;
        }

        batchIndex += 1;
        if (deps.onReplayBatchSent) {
          await deps.onReplayBatchSent(batchIndex);
        }

        if (cursor >= highWaterSeq || currentBatch.length < batchSize || clientDisconnected) {
          break;
        }

        currentBatch = await fetchBallBatch(deps.pool, {
          matchId,
          afterSeq: cursor,
          highWaterSeq,
          limit: batchSize,
        });
      }

      if (!clientDisconnected && !res.destroyed) {
        res.end(']}');
      }
    } catch (error) {
      // Streaming failed after headers were sent: destroy socket so the client
      // never sees a misleadingly valid closed JSON array.
      deps.logger.error({ err: error, matchId, cursor, highWaterSeq }, 'Ball replay stream failed');
      if (!res.destroyed) {
        res.destroy();
      }
    } finally {
      req.off('close', onClose);
    }
  });

  router.get('/:id/commentary', async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const highWaterBallSeq = await getMatchHighWaterSeq(deps.pool, matchId);
    if (highWaterBallSeq === null) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }

    const since = parseSinceQueryParam(req.query.since);
    let limit = 100;
    if (req.query.limit !== undefined) {
      const rawLimit = typeof req.query.limit === 'string' && /^\d+$/.test(req.query.limit)
        ? Number(req.query.limit) : NaN;
      if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 500) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Query parameter "limit" must be an integer between 1 and 500.',
        );
      }
      limit = rawLimit;
    }

    const latestCommentarySeq = await getCommentaryHighWaterSeq(deps.pool, matchId);
    if (since >= latestCommentarySeq) {
      res.status(200).json({
        matchId,
        latestCommentarySeq,
        updates: [],
        pagination: {
          hasMore: false,
          nextSince: since,
        },
      });
      return;
    }

    const rows = await readCommentaryUpdatesInRange(
      deps.pool,
      matchId,
      since,
      latestCommentarySeq,
      limit + 1,
    );
    const hasMore = rows.length > limit;
    const updates = hasMore ? rows.slice(0, limit) : rows;
    const nextSince =
      updates.length > 0 ? updates[updates.length - 1]!.commentarySeq : since;

    res.status(200).json({
      matchId,
      latestCommentarySeq,
      updates,
      pagination: {
        hasMore,
        nextSince,
      },
    });
  });

  router.post(
    '/:id/simulate',
    deps.authenticate,
    requireRole('admin'),
    adminSimulateLimiter,
    async (req, res) => {
      const matchId = String(req.params.id ?? '').trim();
      emptySimulateBodySchema.parse(req.body);

      const outcome = await deps.simulatorService.advanceMatch(matchId, {
        mode: 'manual',
      });

      if (outcome.status !== 'committed') {
        throw new AppError(503, 'SIMULATION_UNAVAILABLE', 'Match simulation could not complete.');
      }

      deps.simulatorScheduler.markManualDelivery(outcome.latestSeq);

      res.status(200).json({
        ball: outcome.ball,
        latestSeq: outcome.latestSeq,
      });
    },
  );

  return router;
}
