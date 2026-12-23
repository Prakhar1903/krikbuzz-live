import { Router, type RequestHandler } from 'express';
import { AppError } from '../../utils/errors.js';
import { parseLeaderboardQuery } from './leaderboard.schemas.js';
import type { LeaderboardService } from './leaderboard.service.js';

export interface LeaderboardRouterDeps {
  readonly leaderboardService: LeaderboardService;
  readonly optionalAuthenticate: RequestHandler;
}

export function createLeaderboardRouter(deps: LeaderboardRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.get('/', deps.optionalAuthenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const { limit, offset } = parseLeaderboardQuery({
      limit: req.query.limit,
      offset: req.query.offset,
    });

    const data = await deps.leaderboardService.getMatchLeaderboard({
      matchId,
      userId: req.user?.id ?? null,
      limit,
      offset,
    });

    res.setHeader('Cache-Control', 'no-store');

    res.status(200).json(data);
  });

  return router;
}
