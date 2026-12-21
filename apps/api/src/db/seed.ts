import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { getDatabaseUrl } from '../config/env.js';
import { getSeedsDir } from '../utils/paths.js';
import { createDatabasePool } from './pool.js';

export async function runSeeds(pool: Pool, seedsDir: string = getSeedsDir()): Promise<string[]> {
  const entries = await fs.readdir(seedsDir, { withFileTypes: true });
  const seedFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const executed: string[] = [];
  for (const filename of seedFiles) {
    const fullPath = path.join(seedsDir, filename);
    const sql = await fs.readFile(fullPath, 'utf8');
    await pool.query(sql);
    executed.push(filename);
  }
  return executed;
}

async function main(): Promise<void> {
  const pool = createDatabasePool(getDatabaseUrl());
  try {
    const executed = await runSeeds(pool);
    console.log(`Database seeds complete. Executed: ${executed.join(', ') || 'none'}.`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Seed failed');
    process.exitCode = 1;
  });
}
