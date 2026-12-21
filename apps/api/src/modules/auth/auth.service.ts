import type { Pool } from 'pg';
import type { AuthResponse } from '@krikbuzz/shared';
import { AppError, isPgError } from '../../utils/errors.js';
import { signAccessToken } from '../../utils/jwt.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { createFanUser, findUserAuthByEmail } from './auth.queries.js';
import type { LoginInput, SignupInput } from './auth.schemas.js';

export interface AuthServiceOptions {
  jwtSecret: string;
  jwtExpiresIn: number;
}

const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password.';

export async function signupFan(
  pool: Pool,
  input: SignupInput,
  options: AuthServiceOptions,
): Promise<AuthResponse> {
  const passwordHash = await hashPassword(input.password);

  try {
    const user = await createFanUser(pool, {
      name: input.name,
      email: input.email,
      passwordHash,
    });

    const token = signAccessToken(
      { userId: user.id, role: user.role },
      options.jwtSecret,
      options.jwtExpiresIn,
    );

    return { token, user };
  } catch (error) {
    // PostgreSQL unique_violation (23505) guarantees atomic duplicate protection
    // under concurrent signup requests.
    if (isPgError(error) && error.code === '23505') {
      throw new AppError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'An account with this email address already exists.',
      );
    }
    throw error;
  }
}

export async function loginUser(
  pool: Pool,
  input: LoginInput,
  options: AuthServiceOptions,
): Promise<AuthResponse> {
  const found = await findUserAuthByEmail(pool, input.email);
  if (!found) {
    throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
  }

  const valid = await verifyPassword(found.passwordHash, input.password);
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
  }

  const token = signAccessToken(
    { userId: found.user.id, role: found.user.role },
    options.jwtSecret,
    options.jwtExpiresIn,
  );

  return { token, user: found.user };
}
