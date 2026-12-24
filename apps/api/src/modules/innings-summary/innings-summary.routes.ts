import { Router } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { readInningsSummariesForMatch } from './innings-summary.repository.js';

const VALID_MATCH_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function createInningsSummaryRouter(pool: Pool): Router {
  const router = Router();

  router.get('/matches/:id/innings-summaries', async (req, res, next) => {
    try {
      const rawId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!VALID_MATCH_ID_RE.test(rawId)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Match ID parameter is invalid.');
      }

      const rawCycle = req.query.cycleNumber;
      let cycleNumber: number | undefined;

      if (Array.isArray(rawCycle)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Duplicate query parameter "cycleNumber" is not allowed.',
        );
      }

      if (rawCycle !== undefined) {
        if (typeof rawCycle !== 'string' || !/^[1-9]\d*$/.test(rawCycle.trim())) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Query parameter "cycleNumber" must be a positive integer.',
          );
        }
        const parsedCycle = Number(rawCycle.trim());
        if (!Number.isSafeInteger(parsedCycle) || parsedCycle <= 0) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Query parameter "cycleNumber" must be a valid positive integer.',
          );
        }
        cycleNumber = parsedCycle;
      }

      const data = await readInningsSummariesForMatch(pool, {
        matchId: rawId,
        cycleNumber,
      });

      if (!data.matchExists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${rawId}" was not found.`);
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        matchId: rawId,
        cycleNumber: data.cycleNumber ?? 1,
        latestCompletedCycleNumber: data.latestCompletedCycleNumber,
        asOfSeq: data.asOfSeq,
        summaries: data.summaries,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
