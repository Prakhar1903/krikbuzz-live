import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import type { UserRole } from '@krikbuzz/shared';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { findUserById } from '../modules/auth/auth.queries.js';

export function createAuthenticateMiddleware(pool: Pool, jwtSecret: string) {
  return async function authenticate(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length === 0) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
      return;
    }

    let payload: { userId: string; role: UserRole };
    try {
      payload = verifyAccessToken(token, jwtSecret);
    } catch {
      next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.'));
      return;
    }

    // Re-read the user from PostgreSQL so deleted users are rejected
    // and server-side role changes take effect immediately.
    const user = await findUserById(pool, payload.userId);
    if (!user) {
      next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.'));
      return;
    }

    req.user = user;
    next();
  };
}

export function createOptionalAuthenticateMiddleware(pool: Pool, jwtSecret: string) {
  const strictAuthenticate = createAuthenticateMiddleware(pool, jwtSecret);
  return async function optionalAuthenticate(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    if (req.headers.authorization === undefined) {
      next();
      return;
    }
    await strictAuthenticate(req, res, next);
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return function authorize(req: Request, _res: Response, next: NextFunction): void {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, 'FORBIDDEN', 'You do not have permission to access this resource.'));
      return;
    }

    next();
  };
}
