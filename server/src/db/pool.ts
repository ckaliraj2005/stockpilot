import pg from 'pg';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';

// BIGINT columns (ids, quantities, cents) are safe to surface as JS numbers:
// every value in this system is far below Number.MAX_SAFE_INTEGER.
pg.types.setTypeParser(pg.types.builtins.INT8, (value: string) => Number(value));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value: string) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: Number(process.env.PG_POOL_MAX ?? 20),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  application_name: 'stockpilot-api',
});

pool.on('error', (error) => {
  logger.error('Unexpected error on idle PostgreSQL client', { error: error.message });
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params);
}

/** Returns the first row, or null. */
export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool,
): Promise<T | null> {
  const result = await db.query<T>(text, params);
  return result.rows[0] ?? null;
}

export async function queryMany<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool,
): Promise<T[]> {
  const result = await db.query<T>(text, params);
  return result.rows;
}

const RETRYABLE_DB_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
]);

function isRetryable(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    RETRYABLE_DB_CODES.has(String((error as { code: unknown }).code))
  );
}

export interface TransactionOptions {
  isolation?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';
  /** Total attempts including the first one. Deadlocks/serialization aborts are retried. */
  retries?: number;
}

/**
 * Runs `fn` inside a single database transaction.
 *
 * Deadlocks and serialization failures are retried with exponential backoff —
 * the callback must therefore be side-effect free outside the database.
 */
export async function transaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const attempts = options.retries ?? 3;
  const isolation = options.isolation ?? 'READ COMMITTED';
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const client = await pool.connect();
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already broken -- the pool will discard it */
      }
      lastError = error;
      if (!isRetryable(error) || attempt === attempts) throw error;
      const delay = 10 * 2 ** (attempt - 1) + Math.floor(Math.random() * 10);
      logger.warn('Retrying transaction after database conflict', { attempt, delay });
      await new Promise((resolve) => setTimeout(resolve, delay));
    } finally {
      client.release();
    }
  }
  throw lastError;
}
