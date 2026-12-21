import { pathToFileURL } from 'node:url';
import { getDatabaseUrl } from '../config/env.js';
import { runMigrations } from './migrate.js';
import { createDatabasePool } from './pool.js';
import { runSeeds } from './seed.js';
import { runAdminSeed } from './seed-admin.js';

async function main(): Promise<void> {
  const pool = createDatabasePool(getDatabaseUrl());
  try {
    const migrations = await runMigrations(pool);
    console.log(
      `Migrations complete. Applied: ${migrations.applied.length}, Skipped: ${migrations.skipped.length}.`,
    );

    const seeds = await runSeeds(pool);
    console.log(`Database seeds complete. Executed: ${seeds.join(', ') || 'none'}.`);

    const adminOutcome = await runAdminSeed(pool);
    if (adminOutcome.status === 'skipped') {
      console.log('Admin seed skipped (ADMIN_EMAIL and ADMIN_PASSWORD not set).');
    } else if (adminOutcome.status === 'created') {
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
    console.error(error instanceof Error ? error.message : 'Database deploy failed');
    process.exitCode = 1;
  });
}
