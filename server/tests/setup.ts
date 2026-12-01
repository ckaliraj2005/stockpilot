/**
 * Test environment. Must be imported before any application module so the
 * pool is created against the dedicated test database.
 */
process.env.NODE_ENV = 'test';

// Prefer an explicit TEST_DATABASE_URL. Otherwise derive the test database
// from the configured development URL, falling back to PostgreSQL's default
// port and the conventional stockpilot_test database name.
const source =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@localhost:5432/stockpilot';
process.env.DATABASE_URL = source.replace(/\/[^/?#]+(?=[?#]|$)/, '/stockpilot_test');
process.env.JWT_SECRET = 'integration-test-secret';
process.env.ENABLE_SWEEPER = 'false';
process.env.LOG_LEVEL = 'error';
process.env.RESERVATION_TTL_MINUTES = '30';
