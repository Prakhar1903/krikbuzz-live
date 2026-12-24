import { createApp } from './app.js';
import { loadAppConfig } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createDatabasePool } from './db/pool.js';
import { createConfiguredChatService } from './modules/chat/index.js';
import { createSimulatorScheduler } from './modules/simulator/simulator.scheduler.js';
import { createSimulatorService } from './modules/simulator/simulator.service.js';
import { createWsHub } from './modules/ws/index.js';

const config = loadAppConfig();
const logger = createLogger(config.logLevel);
const pool = createDatabasePool(config.databaseUrl, logger);

const simulatorService = createSimulatorService({
  pool,
  logger,
  defaultSeed: config.simulatorSeed,
  intervalMs: config.simulatorIntervalMs,
  recoveryPolicy: config.simulatorRecoveryPolicy,
});

const simulatorScheduler = createSimulatorScheduler({
  service: simulatorService,
  logger,
  matchId: config.simulatorMatchId,
  intervalMs: config.simulatorIntervalMs,
  enabled: config.simulatorEnabled,
});

const chatService = createConfiguredChatService({
  config,
  pool,
  logger,
});

const app = createApp({
  config,
  pool,
  logger,
  simulatorService,
  chatService,
  simulatorScheduler,
});

const server = app.listen(config.port, config.host, () => {
  logger.info(
    {
      host: config.host,
      port: config.port,
      nodeEnv: config.nodeEnv,
      trustProxy: config.trustProxy,
    },
    'Krikbuzz API server listening',
  );
  simulatorScheduler.start();
});

const wsHub = createWsHub({
  pool,
  logger,
  server,
  simulatorService,
  chatService,
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, 'Graceful shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    // Stop scheduling new deliveries and wait for any active DB transaction
    // before closing WebSocket connections and the PostgreSQL pool.
    await simulatorScheduler.stop();

    await wsHub.stop();
    logger.info('WebSocket hub closed');

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    logger.info('HTTP server closed');

    await pool.end();
    logger.info('PostgreSQL pool closed');

    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Error during graceful shutdown');
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
