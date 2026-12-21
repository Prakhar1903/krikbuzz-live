import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { checkDatabaseReadiness } from './db/pool.js';
import { createAuthenticateMiddleware } from './middleware/auth.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createAuthRateLimiter } from './middleware/rate-limit.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createMatchesRouter } from './modules/matches/matches.routes.js';
import type { ApiErrorBody } from '@krikbuzz/shared';

export interface CreateAppDependencies {
  config: AppConfig;
  pool: Pool;
  logger?: Logger;
}

export function createApp({ config, pool, logger }: CreateAppDependencies): Express {
  const app = express();
  const appLogger = logger ?? createLogger(config.logLevel);

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    pinoHttp({
      logger: appLogger,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[REDACTED]',
      },
      customLogLevel: (_req, res, err) => {
        if (res.statusCode >= 500 || err) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    }),
  );

  app.use(helmet());

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow non-browser clients (curl, automated tests, health checks)
        if (!origin) {
          callback(null, true);
          return;
        }
        if (config.clientOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  // Liveness endpoint: must NEVER access PostgreSQL or any external dependency.
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  // Readiness endpoint: bounded PostgreSQL connectivity check.
  app.get('/api/readiness', async (_req, res) => {
    const ready = await checkDatabaseReadiness(pool, config.readinessTimeoutMs);
    if (!ready) {
      const body: ApiErrorBody = {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database is unavailable.',
        },
      };
      res.status(503).json(body);
      return;
    }

    res.status(200).json({ status: 'ready', database: 'connected' });
  });

  const authenticate = createAuthenticateMiddleware(pool, config.jwtSecret);
  const authRateLimiter = createAuthRateLimiter(
    config.authRateLimitWindowMs,
    config.authRateLimitMax,
  );

  app.use(
    '/api/auth',
    createAuthRouter(
      pool,
      {
        jwtSecret: config.jwtSecret,
        jwtExpiresIn: config.jwtExpiresIn,
      },
      authenticate,
      authRateLimiter,
    ),
  );

  app.use('/api/matches', createMatchesRouter(pool));

  app.use(
    '/api/admin',
    createAdminRouter(pool, authenticate, {
      nodeEnv: config.nodeEnv,
      readinessTimeoutMs: config.readinessTimeoutMs,
    }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(appLogger));

  return app;
}
