import type { Pool } from 'pg';
import type { PublicUser, UserRole } from '@krikbuzz/shared';

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

interface UserAuthRow extends UserRow {
  password_hash: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  };
}

export async function createFanUser(
  pool: Pool,
  input: { name: string; email: string; passwordHash: string },
): Promise<PublicUser> {
  // Explicitly assign 'fan' role on the server; never accept client-supplied roles.
  const result = await pool.query<UserRow>(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'fan')
     RETURNING id, name, email, role`,
    [input.name, input.email, input.passwordHash],
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error('Failed to create user record.');
  }
  return mapPublicUser(row);
}

export async function findUserAuthByEmail(
  pool: Pool,
  email: string,
): Promise<{ user: PublicUser; passwordHash: string } | null> {
  const result = await pool.query<UserAuthRow>(
    `SELECT id, name, email, role, password_hash
     FROM users
     WHERE email = $1`,
    [email],
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    user: mapPublicUser(row),
    passwordHash: row.password_hash,
  };
}

export async function findUserById(pool: Pool, id: string): Promise<PublicUser | null> {
  if (!UUID_REGEX.test(id)) {
    return null;
  }

  const result = await pool.query<UserRow>(
    `SELECT id, name, email, role
     FROM users
     WHERE id = $1`,
    [id],
  );

  const row = result.rows[0];
  return row ? mapPublicUser(row) : null;
}
