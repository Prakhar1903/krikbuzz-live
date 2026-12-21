import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import { type UserRole, USER_ROLES } from '@krikbuzz/shared';

const JWT_ALGORITHM: jwt.Algorithm = 'HS256';

export interface VerifiedTokenPayload {
  userId: string;
  role: UserRole;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

export function signAccessToken(
  payload: { userId: string; role: UserRole },
  secret: string,
  expiresIn: string,
): string {
  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    expiresIn: expiresIn as SignOptions['expiresIn'],
    subject: payload.userId,
  };

  return jwt.sign({ role: payload.role }, secret, options);
}

export function verifyAccessToken(token: string, secret: string): VerifiedTokenPayload {
  const decoded = jwt.verify(token, secret, {
    algorithms: [JWT_ALGORITHM],
  }) as JwtPayload | string;

  if (typeof decoded === 'string' || typeof decoded.sub !== 'string' || decoded.sub.length === 0) {
    throw new Error('Invalid token subject.');
  }

  if (!isUserRole(decoded.role)) {
    throw new Error('Invalid token role claim.');
  }

  return {
    userId: decoded.sub,
    role: decoded.role,
  };
}
