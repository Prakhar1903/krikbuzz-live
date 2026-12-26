import argon2 from 'argon2';
import { AppError } from './errors.js';

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

// Hash and verify share the same native memory budget (2 × 64 MiB).
const MAX_PENDING = 32;
const waiting: Array<() => void> = [];
let available = 2;

async function withPasswordSlot<T>(operation: () => Promise<T>): Promise<T> {
  if (available > 0) {
    available -= 1;
  } else {
    if (waiting.length >= MAX_PENDING) {
      throw new AppError(503, 'AUTH_BUSY', 'Sign-in is busy. Please retry shortly.', undefined, {
        'Retry-After': '5',
      });
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await operation();
  } finally {
    // Hand the reserved slot directly to the oldest waiter.
    const next = waiting.shift();
    if (next) next();
    else available += 1;
  }
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return withPasswordSlot(() => argon2.hash(plainPassword, ARGON2_OPTIONS));
}

export async function verifyPassword(hash: string, plainPassword: string): Promise<boolean> {
  return withPasswordSlot(async () => {
    try {
      return await argon2.verify(hash, plainPassword);
    } catch {
      return false;
    }
  });
}
