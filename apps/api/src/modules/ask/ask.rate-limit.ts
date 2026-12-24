import type { Request } from 'express';
import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit';
import type { ApiErrorBody } from '@krikbuzz/shared';

export interface AskRateLimiterOptions {
  readonly windowMs?: number;
  readonly guestMax?: number;
  readonly userMax?: number;
}

export function createAskRateLimiter(
  options: AskRateLimiterOptions = {},
): RateLimitRequestHandler {
  const windowMs = options.windowMs ?? 60_000;
  const guestMax = options.guestMax ?? 10;
  const userMax = options.userMax ?? 20;

  return rateLimit({
    windowMs,
    limit: (req: Request) => (req.user ? userMax : guestMax),
    keyGenerator: (req: Request) =>
      req.user ? `ask:user:${req.user.id}` : `ask:ip:${req.ip ?? '127.0.0.1'}`,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many questions asked. Please wait a moment before asking again.',
        },
      };
      res.status(429).json(body);
    },
  });
}
