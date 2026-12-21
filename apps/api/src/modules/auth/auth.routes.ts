import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import { loginSchema, signupSchema } from './auth.schemas.js';
import { loginUser, signupFan, type AuthServiceOptions } from './auth.service.js';

export function createAuthRouter(
  pool: Pool,
  authOptions: AuthServiceOptions,
  authenticate: RequestHandler,
  authRateLimiter: RequestHandler,
): Router {
  const router = Router();

  router.post('/signup', authRateLimiter, async (req, res) => {
    const input = signupSchema.parse(req.body);
    const result = await signupFan(pool, input, authOptions);
    res.status(201).json(result);
  });

  router.post('/login', authRateLimiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const result = await loginUser(pool, input, authOptions);
    res.status(200).json(result);
  });

  router.get('/me', authenticate, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}
