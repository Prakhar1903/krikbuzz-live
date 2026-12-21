import { Router } from 'express';
import type { Pool } from 'pg';
import { listMatches } from './matches.queries.js';

export function createMatchesRouter(pool: Pool): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const matches = await listMatches(pool);
    res.status(200).json({ matches });
  });

  return router;
}
