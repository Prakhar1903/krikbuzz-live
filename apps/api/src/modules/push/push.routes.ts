import express, { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { AppError } from '../../utils/errors.js';
import {
  assertMatchExists,
  getUserPushSubscriptionStatus,
  revokePushSubscriptionByEndpoint,
  upsertPushSubscription,
} from './push.repository.js';
import {
  pushStatusQuerySchema,
  registerPushSubscriptionSchema,
  revokePushSubscriptionSchema,
  validateMatchIdParam,
} from './push.validation.js';

export interface PushRouterDeps {
  readonly pool: Pool;
  readonly authenticate: RequestHandler;
  readonly optionalAuthenticate: RequestHandler;
  readonly serverEnabled: boolean;
  readonly vapidPublicKey?: string;
  readonly maxSubscriptionsPerUser: number;
}

export function createPushRouter(deps: PushRouterDeps): Router {
  const router = Router({ mergeParams: true });
  const jsonParser = express.json({ limit: '8kb' });

  router.get('/', deps.optionalAuthenticate, async (req, res, next) => {
    try {
      const matchId = validateMatchIdParam(req.params.id as string | undefined);
      await assertMatchExists(deps.pool, matchId);

      const queryParsed = pushStatusQuerySchema.safeParse(req.query);
      if (!queryParsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid push status query.');
      }

      const exposedKey =
        deps.serverEnabled && deps.vapidPublicKey ? deps.vapidPublicKey : null;

      if (!req.user) {
        res.status(200).json({
          serverEnabled: exposedKey !== null,
          vapidPublicKey: exposedKey,
          authenticated: false,
          subscribed: false,
          subscriptionCount: 0,
        });
        return;
      }

      const status = await getUserPushSubscriptionStatus(deps.pool, {
        userId: req.user.id,
        matchId,
        endpointHash: queryParsed.data.endpointHash,
      });

      res.status(200).json({
        serverEnabled: exposedKey !== null,
        vapidPublicKey: exposedKey,
        authenticated: true,
        subscribed: status.subscribed,
        subscriptionCount: status.subscriptionCount,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', deps.authenticate, jsonParser, async (req, res, next) => {
    try {
      const matchId = validateMatchIdParam(req.params.id as string | undefined);
      if (!deps.serverEnabled || !deps.vapidPublicKey) {
        throw new AppError(
          503,
          'PUSH_NOTIFICATIONS_DISABLED',
          'Wicket push notifications are disabled on this server.',
        );
      }

      const parsed = registerPushSubscriptionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid push subscription payload.',
        );
      }

      const result = await upsertPushSubscription(deps.pool, {
        userId: req.user!.id,
        matchId,
        endpoint: parsed.data.endpoint,
        p256dhKey: parsed.data.keys.p256dh,
        authSecret: parsed.data.keys.auth,
        maxPerUser: deps.maxSubscriptionsPerUser,
      });

      res.status(200).json({
        subscribed: true,
        subscriptionCount: result.subscriptionCount,
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/', deps.authenticate, jsonParser, async (req, res, next) => {
    try {
      const matchId = validateMatchIdParam(req.params.id as string | undefined);
      const parsed = revokePushSubscriptionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message ?? 'Invalid push revocation payload.',
        );
      }

      const result = await revokePushSubscriptionByEndpoint(deps.pool, {
        userId: req.user!.id,
        matchId,
        endpoint: parsed.data.endpoint,
      });

      res.status(200).json({
        removed: result.removed,
        subscribed: false,
        subscriptionCount: result.subscriptionCount,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
