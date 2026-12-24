import { Router, type RequestHandler } from 'express';
import type { RateLimitRequestHandler } from 'express-rate-limit';
import { AppError } from '../../utils/errors.js';
import { askRequestSchema } from './ask.schemas.js';
import type { AskService } from './ask.service.js';

export interface AskRouterDeps {
  readonly askService: AskService;
  readonly optionalAuthenticate: RequestHandler;
  readonly rateLimiter: RateLimitRequestHandler;
}

export function createAskRouter(deps: AskRouterDeps): Router {
  const router = Router({ mergeParams: true });

  router.post('/', deps.optionalAuthenticate, deps.rateLimiter, async (req, res) => {
    const matchId = String(req.params.id ?? '').trim();
    if (!matchId) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match was not found.');
    }

    const body = askRequestSchema.parse(req.body);
    const response = await deps.askService.askMatch({
      matchId,
      question: body.question,
      context: body.context,
      requestId: typeof req.id === 'string' ? req.id : undefined,
    });

    res.status(200).json(response);
  });

  return router;
}
