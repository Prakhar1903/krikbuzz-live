import rateLimit from 'express-rate-limit';
import type { ApiErrorBody } from '@krikbuzz/shared';

export function createAuthRateLimiter(windowMs: number, max: number) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      const body: ApiErrorBody = {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Please try again later.',
        },
      };
      res.status(429).json(body);
    },
  });
}
