import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import type { AppConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { checkDatabaseReadiness } from './db/pool.js';
import {
  createAuthenticateMiddleware,
  createOptionalAuthenticateMiddleware,
} from './middleware/auth.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createAuthRateLimiter } from './middleware/rate-limit.js';
import { createAiCoordinator, type AiCoordinator } from './modules/ai/index.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import {
  createAskRateLimiter,
  createAskRouter,
  createConfiguredAskService,
  type AskService,
} from './modules/ask/index.js';
import {
  createChatRouter,
  createConfiguredChatService,
  type ChatService,
} from './modules/chat/index.js';
import type { CommentaryWorker } from './modules/commentary/index.js';
import {
  createLeaderboardRouter,
  createLeaderboardService,
  type LeaderboardService,
} from './modules/leaderboard/index.js';
import { createAchievementsRouter } from './modules/achievements/achievements.routes.js';
import { createMatchesRouter } from './modules/matches/matches.routes.js';
import { createPlayersRouter } from './modules/players/index.js';
import { createInningsSummaryRouter } from './modules/innings-summary/index.js';
import { createPushRouter } from './modules/push/index.js';
import {
  createPredictionsRouter,
  createPredictionsService,
  type PredictionsService,
} from './modules/predictions/index.js';
import {
  createSimulatorScheduler,
  type SimulatorScheduler,
} from './modules/simulator/simulator.scheduler.js';
import {
  createSimulatorService,
  type SimulatorService,
} from './modules/simulator/simulator.service.js';
import { getWebDistDir } from './utils/paths.js';
import type { ApiErrorBody } from '@krikbuzz/shared';

export interface CreateAppDependencies {
  config: AppConfig;
  pool: Pool;
  logger?: Logger;
  webDistDir?: string;
  simulatorService?: SimulatorService;
  simulatorScheduler?: SimulatorScheduler;
  predictionsService?: PredictionsService;
  leaderboardService?: LeaderboardService;
  chatService?: ChatService;
  askService?: AskService;
  commentaryWorker?: CommentaryWorker;
  aiCoordinator?: AiCoordinator;
  replayBatchSize?: number;
  onReplayBatchSent?: (batchIndex: number) => void | Promise<void>;
}

function isApiOrWsPath(pathname: string): boolean {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/')
  );
}

function hasFileExtension(pathname: string): boolean {
  return path.posix.extname(pathname) !== '';
}

export function createApp({
  config,
  pool,
  logger,
  webDistDir = getWebDistDir(),
  simulatorService,
  simulatorScheduler,
  predictionsService,
  leaderboardService,
  chatService,
  askService,
  commentaryWorker,
  aiCoordinator,
  replayBatchSize,
  onReplayBatchSent,
}: CreateAppDependencies): Express {
  const app = express();
  const appLogger = logger ?? createLogger(config.logLevel);

  const simService =
    simulatorService ??
    createSimulatorService({
      pool,
      logger: appLogger,
      defaultSeed: config.simulatorSeed,
      intervalMs: config.simulatorIntervalMs,
      recoveryPolicy: config.simulatorRecoveryPolicy,
      commentaryEnabled: config.aiCommentaryEnabled,
    });

  const simScheduler =
    simulatorScheduler ??
    createSimulatorScheduler({
      service: simService,
      logger: appLogger,
      matchId: config.simulatorMatchId,
      intervalMs: config.simulatorIntervalMs,
      enabled: config.simulatorEnabled,
    });

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    pinoHttp({
      logger: appLogger,
      // Keep headers, query values and request bodies out of access logs.
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, url: req.url?.split('?')[0] }),
      },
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
      exposedHeaders: ['Retry-After'],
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
  const optionalAuthenticate = createOptionalAuthenticateMiddleware(pool, config.jwtSecret);
  const authRateLimiter = createAuthRateLimiter(
    config.authRateLimitWindowMs,
    config.authRateLimitMax,
  );
  const predService = predictionsService ?? createPredictionsService(pool);
  const lbService = leaderboardService ?? createLeaderboardService(pool);
  const sharedAiCoordinator = aiCoordinator ?? createAiCoordinator();
  const resolvedChatService =
    chatService ??
    createConfiguredChatService({
      config,
      pool,
      logger: appLogger,
      aiCoordinator: sharedAiCoordinator,
    });
  const resolvedAskService =
    askService ??
    createConfiguredAskService({
      config,
      pool,
      logger: appLogger,
      aiCoordinator: sharedAiCoordinator,
    });
  const askRateLimiter = createAskRateLimiter({
    guestMax: config.askRateLimitGuest,
    userMax: config.askRateLimitUser,
  });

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

  app.use(
    '/api/matches/:id/players',
    createPlayersRouter({ pool }),
  );

  app.use(
    '/api/matches/:id/achievements',
    createAchievementsRouter({
      pool,
      authenticate,
    }),
  );

  app.use(
    '/api/matches/:id/predictions',
    createPredictionsRouter({
      predictionsService: predService,
      authenticate,
      optionalAuthenticate,
    }),
  );

  app.use(
    '/api/matches/:id/leaderboard',
    createLeaderboardRouter({
      leaderboardService: lbService,
      optionalAuthenticate,
    }),
  );

  app.use(
    '/api/matches/:id/chat',
    createChatRouter({
      chatService: resolvedChatService,
      authenticate,
      optionalAuthenticate,
    }),
  );

  app.use(
    '/api/matches/:id/ask',
    createAskRouter({
      askService: resolvedAskService,
      optionalAuthenticate,
      rateLimiter: askRateLimiter,
    }),
  );

  app.use('/api', createInningsSummaryRouter(pool));

  app.use(
    '/api/matches/:id/push-subscriptions',
    createPushRouter({
      pool,
      authenticate,
      optionalAuthenticate,
      serverEnabled: config.pushNotificationsEnabled && Boolean(config.pushVapidPublicKey),
      vapidPublicKey: config.pushVapidPublicKey,
      maxSubscriptionsPerUser: config.pushMaxSubscriptionsPerUser,
    }),
  );

  app.use(
    '/api/matches',
    createMatchesRouter({
      pool,
      logger: appLogger,
      authenticate,
      simulatorService: simService,
      simulatorScheduler: simScheduler,
      replayBatchSize,
      onReplayBatchSent,
    }),
  );

  app.use(
    '/api/admin',
    createAdminRouter(pool, authenticate, {
      nodeEnv: config.nodeEnv,
      readinessTimeoutMs: config.readinessTimeoutMs,
      simulatorScheduler: simScheduler,
      commentaryWorker,
    }),
  );

  // Unknown API routes and reserved /ws path must always return JSON 404,
  // never the frontend index.html.
  app.use((req, res, next) => {
    if (isApiOrWsPath(req.path)) {
      notFoundHandler(req, res);
      return;
    }
    next();
  });

  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(
      express.static(webDistDir, {
        index: false,
        fallthrough: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      }),
    );

    // Express 5-compatible SPA fallback (no '*' wildcard string).
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }

      if (hasFileExtension(req.path)) {
        res.status(404).type('text/plain').send('Not Found');
        return;
      }

      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath, (err) => {
        if (err) {
          next(err);
        }
      });
    });
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(appLogger));

  return app;
}
