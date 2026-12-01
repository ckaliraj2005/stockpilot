import 'dotenv/config';

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required(
    'DATABASE_URL',
    'postgres://postgres:postgres@localhost:5432/stockpilot',
  ),
  jwtSecret: required('JWT_SECRET', isProd ? '' : 'dev-only-insecure-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  // Reservations are released automatically after this window when an order is
  // left unpaid, so abandoned carts do not lock stock forever.
  reservationTtlMinutes: Number(process.env.RESERVATION_TTL_MINUTES ?? 30),
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://localhost:4173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  /** Run the background reservation-expiry sweeper (disable during tests). */
  enableSweeper: (process.env.ENABLE_SWEEPER ?? 'true') === 'true',
  sweeperIntervalMs: Number(process.env.SWEEPER_INTERVAL_MS ?? 60_000),
} as const;
