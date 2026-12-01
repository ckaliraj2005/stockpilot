import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

type AsyncRoute = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/** Express 4 does not forward rejected promises -- this adapter does. */
export function asyncHandler(handler: AsyncRoute) {
  return (req: Request, res: Response, next: NextFunction) => {
    // Returned so wrappers (e.g. idempotency) can await handler completion.
    return Promise.resolve(handler(req, res, next)).catch(next);
  };
}

interface PgError {
  code?: string;
  constraint?: string;
  detail?: string;
}

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';
const CHECK_VIOLATION = '23514';

const CONSTRAINT_MESSAGES: Record<string, string> = {
  inventory_reserved_le_on_hand: 'Reserved quantity cannot exceed stock on hand',
  inventory_qty_non_negative: 'Inventory quantities cannot be negative',
};

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (error instanceof ApiError) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details },
    });
    return;
  }

  const pgError = error as PgError;
  if (pgError?.code === UNIQUE_VIOLATION) {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: CONSTRAINT_MESSAGES[pgError.constraint ?? ''] ??
          (pgError.constraint?.includes('sku')
            ? 'A product with this SKU already exists'
            : 'A conflicting record already exists'),
        details: pgError.constraint,
      },
    });
    return;
  }
  if (pgError?.code === FOREIGN_KEY_VIOLATION) {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'This record is referenced by other data and cannot be changed',
        details: pgError.detail,
      },
    });
    return;
  }
  if (pgError?.code === CHECK_VIOLATION) {
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: CONSTRAINT_MESSAGES[pgError.constraint ?? ''] ?? 'Data constraint violated',
        details: pgError.constraint,
      },
    });
    return;
  }

  logger.error('Unhandled request error', {
    method: req.method,
    path: req.originalUrl,
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  });

  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} does not exist`,
    },
  });
}

