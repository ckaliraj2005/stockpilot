import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, query, transaction } from './pool.js';
import { logger } from '../lib/logger.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function runMigrations(): Promise<void> {
  const client = await pool.connect();
  try {
    // Serialise concurrent migrators (e.g. two app replicas booting together).
    await client.query('SELECT pg_advisory_lock(918273645)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       TEXT PRIMARY KEY,
        checksum   TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    const applied = new Map<string, string>();
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM schema_migrations',
    );
    for (const row of rows) applied.set(row.name, row.checksum);

    for (const file of files) {
      const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = applied.get(file);

      if (previous === checksum) continue;
      if (previous && previous !== checksum) {
        throw new Error(
          `Migration ${file} was modified after being applied. Create a new migration instead.`,
        );
      }

      logger.info(`Applying migration ${file}`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    logger.info('Database schema is up to date');
  } finally {
    await client.query('SELECT pg_advisory_unlock(918273645)').catch(() => undefined);
    client.release();
  }
}

/** Drops every object in `public`. Used by the test harness only. */
export async function resetDatabase(): Promise<void> {
  await transaction(async (client) => {
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  });
  await runMigrations();
}

const isDirectRun = process.argv[1]?.replace(/\\/g, '/').endsWith('db/migrate.ts') ||
  process.argv[1]?.replace(/\\/g, '/').endsWith('db/migrate.js');

if (isDirectRun) {
  (process.argv.includes('--reset') ? resetDatabase() : runMigrations())
    .then(async () => {
      if (process.argv.includes('--reset')) logger.warn('Schema dropped and rebuilt (--reset)');
      await pool.end();
      process.exit(0);
    })
    .catch(async (error) => {
      logger.error('Migration failed', { error: error instanceof Error ? error.message : String(error) });
      await pool.end().catch(() => undefined);
      process.exit(1);
    });
}
