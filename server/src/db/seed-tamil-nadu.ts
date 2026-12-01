/**
 * Loads the Tamil Nadu textile demo dataset.
 *
 * The SQL file is intentionally plain PostgreSQL so it can also be executed
 * with psql/CI tooling. This wrapper just applies pending migrations first and
 * runs the file on one pooled client.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { runMigrations } from './migrate.js';
import { logger } from '../lib/logger.js';

const SEED_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  'seeds',
  'tamil-nadu-textile.sql',
);

export async function seedTamilNaduTextiles(): Promise<void> {
  await runMigrations();
  const sql = await readFile(SEED_FILE, 'utf8');
  const client = await pool.connect();
  try {
    await client.query(sql);
    logger.info('Tamil Nadu textile demo data loaded', { file: SEED_FILE });
  } finally {
    client.release();
  }
}

const isDirectRun =
  process.argv[1]?.replace(/\\/g, '/').endsWith('db/seed-tamil-nadu.ts') ||
  process.argv[1]?.replace(/\\/g, '/').endsWith('db/seed-tamil-nadu.js');

if (isDirectRun) {
  seedTamilNaduTextiles()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch(async (error) => {
      logger.error('Tamil Nadu seed failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      await pool.end().catch(() => undefined);
      process.exit(1);
    });
}
