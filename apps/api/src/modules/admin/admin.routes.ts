import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { checkDatabaseReadiness } from '../../db/pool.js';
import { requireRole } from '../../middleware/auth.js';
import type { SimulatorScheduler } from '../simulator/simulator.scheduler.js';

export function createAdminRouter(
  pool: Pool,
  authenticate: RequestHandler,
  options: {
    nodeEnv: string;
    readinessTimeoutMs: number;
    simulatorScheduler?: SimulatorScheduler;
  },
): Router {
  const router = Router();

  router.get('/status', authenticate, requireRole('admin'), async (_req, res) => {
    const dbReady = await checkDatabaseReadiness(pool, options.readinessTimeoutMs);
    const simulator = options.simulatorScheduler
      ? await options.simulatorScheduler.getStatus()
      : undefined;

    res.status(200).json({
      status: 'ok',
      service: 'krikbuzz-api',
      environment: options.nodeEnv,
      database: dbReady ? 'connected' : 'unavailable',
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      ...(simulator !== undefined ? { simulator } : {}),
    });
  });

  return router;
}
