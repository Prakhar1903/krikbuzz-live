import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { getAdminSeedConfig, getDatabaseUrl } from '../config/env.js';
import { normalizeEmail } from '../utils/email.js';
import { hashPassword } from '../utils/password.js';
import { createDatabasePool } from './pool.js';

export type AdminSeedOutcome =
  | { status: 'skipped' }
  | { status: 'created'; email: string }
  | { status: 'exists'; email: string };

export class AdminSeedConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdminSeedConflictError';
  }
}

export async function runAdminSeed(
  pool: Pool,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AdminSeedOutcome> {
  const config = getAdminSeedConfig(env);
  if (!config) {
    return { status: 'skipped' };
  }

  const email = normalizeEmail(config.email);
  const existing = await pool.query<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE email = $1',
    [email],
  );

  const row = existing.rows[0];
  if (row) {
    if (row.role === 'admin') {
      return { status: 'exists', email };
    }
    throw new AdminSeedConflictError(
      'Cannot seed admin account: an existing non-admin user already owns the configured ADMIN_EMAIL. Existing fan accounts are never promoted automatically.',
    );
  }

  const passwordHash = await hashPassword(config.password);
  const inserted = await pool.query<{ id: string; role: string }>(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'admin')
     ON CONFLICT (email) DO NOTHING
     RETURNING id, role`,
    ['Administrator', email, passwordHash],
  );

  if (inserted.rows.length > 0) {
    return { status: 'created', email };
  }

  // Handle race if another process inserted the same email concurrently
  const recheck = await pool.query<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE email = $1',
    [email],
  );
  const recheckRow = recheck.rows[0];
  if (recheckRow && recheckRow.role === 'admin') {
    return { status: 'exists', email };
  }

  throw new AdminSeedConflictError(
    'Cannot seed admin account: an existing non-admin user already owns the configured ADMIN_EMAIL. Existing fan accounts are never promoted automatically.',
  );
}

async function main(): Promise<void> {
  const pool = createDatabasePool(getDatabaseUrl());
  try {
    const outcome = await runAdminSeed(pool);
    if (outcome.status === 'skipped') {
      console.log('Admin seed skipped (ADMIN_EMAIL and ADMIN_PASSWORD not set).');
    } else if (outcome.status === 'created') {
      console.log('Admin account created successfully.');
    } else {
      console.log('Admin account already exists; leaving unchanged.');
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Admin seed failed');
    process.exitCode = 1;
  });
}
