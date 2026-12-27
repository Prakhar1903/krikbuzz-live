import { Router } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import { getPlayerProfileSnapshot } from './players.queries.js';

const PLAYER_ID_REGEX = /^[A-Z]{2,5}-\d{2}$/;
const ALLOWED_LIMITS = new Set([5, 10]);

export function parsePlayerFormLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return 5;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || !ALLOWED_LIMITS.has(parsed)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'limit must be 5 or 10.');
  }
  return parsed;
}

export interface PlayersRouterDeps {
  readonly pool: Pool;
}

export function createPlayersRouter(deps: PlayersRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.get('/:playerId', async (req, res) => {
    const params = req.params as Record<string, string | undefined>;
    const matchId = String(params.id ?? '').trim();
    const playerId = String(params.playerId ?? '').trim().toUpperCase();

    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }
    if (!PLAYER_ID_REGEX.test(playerId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid playerId format.');
    }

    const limit = parsePlayerFormLimit(req.query.limit);
    const result = await getPlayerProfileSnapshot(deps.pool, {
      matchId,
      playerId,
      limit,
    });

    if (result.status === 'match_not_found') {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" was not found.`);
    }
    if (result.status === 'player_not_found') {
      throw new AppError(404, 'PLAYER_NOT_FOUND', `Player "${playerId}" was not found.`);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(result.profile);
  });

  return router;
}
