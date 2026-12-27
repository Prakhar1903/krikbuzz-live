import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { deriveFanAchievements, type PredictionProgressRow } from './achievements.js';

export interface AchievementsRouterDeps {
  readonly pool: Pool;
  readonly authenticate: RequestHandler;
}

export function createAchievementsRouter(deps: AchievementsRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.get('/', deps.authenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    // Derive strictly from authenticated req.user.id; never accept userId query/param.
    const result = await deps.pool.query<PredictionProgressRow>(
      `SELECT
         id,
         cycle_number,
         innings,
         over_number,
         status,
         points_awarded,
         settled_at
       FROM predictions
       WHERE match_id = $1
         AND user_id = $2
       ORDER BY cycle_number ASC, innings ASC, over_number ASC, id ASC`,
      [matchId, req.user.id],
    );

    const summary = deriveFanAchievements(matchId, result.rows);

    // Strictly private, never cache in shared proxies or service worker.
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    res.status(200).json(summary);
  });

  return router;
}
