import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';
import { query } from './db/pool.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './modules/auth.js';
import { customerRouter, productRouter, warehouseRouter } from './modules/catalog.js';
import { inventoryRouter } from './modules/inventory.js';
import { transferRouter } from './modules/transfers.js';
import { orderRouter } from './modules/orders.js';
import { analyticsRouter } from './modules/analytics.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
        return callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      exposedHeaders: ['Idempotency-Replayed'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      logger.info('request', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  });

  const authLimiter = rateLimit({
    windowMs: 60_000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts' } },
  });

  app.get('/api/health', async (_req, res) => {
    try {
      await query('SELECT 1');
      res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()), version: '1.0.0' });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'unreachable' });
    }
  });

  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);

  app.use('/api/auth', authRouter);
  app.use('/api/products', productRouter);
  app.use('/api/warehouses', warehouseRouter);
  app.use('/api/customers', customerRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/transfers', transferRouter);
  app.use('/api/orders', orderRouter);
  app.use('/api/analytics', analyticsRouter);

  // Single-container deployment: serve the built React client when present.
  const staticDir = process.env.STATIC_DIR ?? join(process.cwd(), '..', 'client', 'dist');
  if (existsSync(join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir, { maxAge: '1h', index: false }));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(join(staticDir, 'index.html'));
    });
    logger.info('Serving client build', { staticDir });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
