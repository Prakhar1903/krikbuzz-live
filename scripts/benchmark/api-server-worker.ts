import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { createApp } from '../../apps/api/src/app.js';
import { createDatabasePool } from '../../apps/api/src/db/pool.js';
import { createTestConfig } from '../../apps/api/tests/helpers.js';
import { assertBenchmarkDatabase, getBenchmarkDatabaseUrl } from './common.js';

async function main(): Promise<void> {
  const dbUrl = getBenchmarkDatabaseUrl();
  const logger = pino({ level: 'silent' });
  const pool = createDatabasePool(dbUrl, logger);
  await assertBenchmarkDatabase(pool);

  const config = createTestConfig({
    databaseUrl: dbUrl,
    simulatorEnabled: false,
    logLevel: 'silent',
  });
  const app = createApp({ config, pool, logger });

  const server = app.listen(0, '127.0.0.1', () => {
    const addr = server.address() as AddressInfo;
    if (process.send) {
      process.send({
        type: 'ready',
        port: addr.port,
        pid: process.pid,
      });
    }
  });

  process.on('message', (msg: unknown) => {
    if (typeof msg === 'object' && msg !== null && (msg as { type?: string }).type === 'getPoolStats') {
      process.send?.({
        type: 'poolStats',
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
      });
    } else if (typeof msg === 'object' && msg !== null && (msg as { type?: string }).type === 'shutdown') {
      server.close(async () => {
        await pool.end();
        process.exit(0);
      });
    }
  });
}

void main();
