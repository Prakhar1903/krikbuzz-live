import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Pool, PoolClient } from 'pg';
import { getDatabaseUrl } from '../config/env.js';
import { getMigrationsDir } from '../utils/paths.js';
import { createDatabasePool } from './pool.js';

// Fixed advisory lock key for Krikbuzz migrations (arbitrary 64-bit integer)
const MIGRATION_LOCK_KEY = 42_019_001;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

async function ensureMigrationsTable(client: PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

export async function runMigrations(
  pool: Pool,
  migrationsDir: string = getMigrationsDir(),
): Promise<MigrationResult> {
  const client = await pool.connect();
  const applied: string[] = [];
  const skipped: string[] = [];

  try {
    // Prevent concurrent migration runs across replicas/processes
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await ensureMigrationsTable(client);

    const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
    const migrationFiles = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));

    const existingResult = await client.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations',
    );
    const existing = new Set(existingResult.rows.map((row) => row.filename));

    for (const filename of migrationFiles) {
      if (existing.has(filename)) {
        skipped.push(filename);
        continue;
      }

      const fullPath = path.join(migrationsDir, filename);
      const sql = await fs.readFile(fullPath, 'utf8');

      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        applied.push(filename);
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Preserve original migration error
        }
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Migration failed (${filename}): ${message}`, { cause: error });
      }
    }

    return { applied, skipped };
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch {
      // Connection may already be closed
    }
    client.release();
  }
}

async function main(): Promise<void> {
  const pool = createDatabasePool(getDatabaseUrl());
  try {
    const result = await runMigrations(pool);
    console.log(
      `Migrations complete. Applied: ${result.applied.length} (${result.applied.join(', ') || 'none'}), Skipped: ${result.skipped.length}.`,
    );
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Migration failed');
    process.exitCode = 1;
  });
}
