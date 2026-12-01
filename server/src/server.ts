import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { expireStaleReservations } from './modules/orders.js';
import { logger } from './lib/logger.js';

async function main() {
  // Migrations are idempotent and guarded by an advisory lock, so they can run
  // on every boot (and concurrently across replicas) safely.
  if (process.env.RUN_MIGRATIONS_ON_BOOT !== 'false') {
    await runMigrations();
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info('API listening', { port: config.port, env: config.env });
  });

  let sweeper: NodeJS.Timeout | undefined;
  if (config.enableSweeper) {
    const tick = async () => {
      try {
        const cancelled = await expireStaleReservations();
        if (cancelled > 0) logger.info('Expired stale reservations', { orders: cancelled });
      } catch (error) {
        logger.error('Reservation sweeper failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };
    sweeper = setInterval(tick, config.sweeperIntervalMs);
    sweeper.unref();
  }

  const shutdown = async (signal: string) => {
    logger.info('Shutting down', { signal });
    if (sweeper) clearInterval(sweeper);
    server.close(async () => {
      await pool.end().catch(() => undefined);
      process.exit(0);
    });
    // Hard stop if connections refuse to drain.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error('Fatal startup error', {
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  });
  process.exit(1);
});
