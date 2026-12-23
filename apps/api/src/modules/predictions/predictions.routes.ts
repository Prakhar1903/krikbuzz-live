import { Router, type RequestHandler } from 'express';
import { AppError } from '../../utils/errors.js';
import { submitPredictionSchema } from './predictions.schemas.js';
import type { PredictionsService } from './predictions.service.js';

export interface PredictionsRouterDeps {
  readonly predictionsService: PredictionsService;
  readonly authenticate: RequestHandler;
  readonly optionalAuthenticate: RequestHandler;
}

export function createPredictionsRouter(deps: PredictionsRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.get('/', deps.optionalAuthenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const state = await deps.predictionsService.getPredictionState(
      matchId,
      req.user?.id ?? null,
    );

    // Prevent shared caches from storing personalized prediction responses.
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(state);
  });

  router.post('/', deps.authenticate, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    const body = submitPredictionSchema.parse(req.body);

    const prediction = await deps.predictionsService.submitPrediction({
      matchId,
      userId: req.user.id,
      innings: body.innings,
      over: body.over,
      bucket: body.bucket,
      expectedCycleNumber: body.expectedCycleNumber,
    });

    res.status(201).json({ prediction });
  });

  return router;
}
