import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { checkDatabaseReadiness } from '../../db/pool.js';
import { requireRole } from '../../middleware/auth.js';
import type { CommentaryWorker } from '../commentary/commentary.worker.js';
import type { SimulatorScheduler } from '../simulator/simulator.scheduler.js';

export function createAdminRouter(
  pool: Pool,
  authenticate: RequestHandler,
  options: {
    nodeEnv: string;
    readinessTimeoutMs: number;
    simulatorScheduler?: SimulatorScheduler;
    commentaryWorker?: CommentaryWorker;
  },
): Router {
  const router = Router();

  router.get('/status', authenticate, requireRole('admin'), async (_req, res) => {
    const dbReady = await checkDatabaseReadiness(pool, options.readinessTimeoutMs);
    const simulator = options.simulatorScheduler
      ? await options.simulatorScheduler.getStatus()
      : undefined;
    const commentary = options.commentaryWorker
      ? await options.commentaryWorker.getStatus()
      : undefined;

    res.status(200).json({
      status: 'ok',
      service: 'krikbuzz-api',
      environment: options.nodeEnv,
      database: dbReady ? 'connected' : 'unavailable',
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      ...(simulator !== undefined ? { simulator } : {}),
      ...(commentary !== undefined ? { commentary } : {}),
    });
  });

  return router;
}
