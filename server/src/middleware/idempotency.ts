import type { NextFunction, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { query, queryOne } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { asyncHandler } from './errorHandler.js';
import { logger } from '../lib/logger.js';

interface StoredKey {
  id: number;
  request_hash: string;
  status: 'IN_PROGRESS' | 'COMPLETED';
  response_status: number | null;
  response_body: unknown;
  created_at: Date;
}

const STALE_AFTER_MINUTES = 15;

/** Deterministic JSON so equivalent payloads hash identically. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function fingerprint(req: Request): string {
  return createHash('sha256')
    .update(stableStringify({ method: req.method, path: req.baseUrl + req.path, body: req.body ?? {} }))
    .digest('hex');
}

/**
 * Duplicate-submission protection.
 *
 * The `Idempotency-Key` header (outlives a single HTTP attempt, belongs to one
 * logical user action) is recorded under a unique (scope, key) constraint
 * *before* the handler runs. Therefore:
 *   - concurrent duplicates block on the unique index and observe IN_PROGRESS;
 *   - a retry after success replays the original response verbatim;
 *   - a retry after failure releases the key so the client may try again;
 *   - reusing a key with a different payload is rejected.
 */
export function idempotent(
  scope: string,
  handler: (req: Request, res: Response, next: NextFunction) => unknown,
  options: { required?: boolean } = {},
) {
  return asyncHandler(async (req, res, next: NextFunction) => {
    const key = req.header('Idempotency-Key')?.trim();
    if (!key) {
      if (options.required) {
        throw ApiError.badRequest(
          'An Idempotency-Key header is required for this endpoint',
          { header: 'Idempotency-Key' },
        );
      }
      await handler(req, res, next);
      return;
    }
    if (key.length < 8 || key.length > 255) {
      throw ApiError.badRequest('Idempotency-Key must be between 8 and 255 characters');
    }

    const hash = fingerprint(req);

    // Opportunistic cleanup of keys abandoned by a crashed process.
    await query(
      `DELETE FROM idempotency_keys
        WHERE status = 'IN_PROGRESS' AND created_at < now() - ($1 || ' minutes')::interval`,
      [String(STALE_AFTER_MINUTES)],
    ).catch(() => undefined);

    const inserted = await queryOne<{ id: number }>(
      `INSERT INTO idempotency_keys (scope, key, request_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (scope, key) DO NOTHING
       RETURNING id`,
      [scope, key, hash],
    );

    if (!inserted) {
      const existing = await queryOne<StoredKey>(
        'SELECT * FROM idempotency_keys WHERE scope = $1 AND key = $2',
        [scope, key],
      );
      if (!existing) throw ApiError.conflict('Could not resolve Idempotency-Key');

      if (existing.request_hash !== hash) {
        throw ApiError.conflict(
          'This Idempotency-Key was already used with a different request payload',
          'IDEMPOTENCY_CONFLICT',
        );
      }
      if (existing.status === 'COMPLETED') {
        logger.info('Replaying idempotent response', { scope, key });
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(existing.response_status ?? 200).json(existing.response_body);
        return;
      }
      throw ApiError.conflict(
        'A request with this Idempotency-Key is still being processed. Please retry shortly.',
        'IDEMPOTENCY_IN_PROGRESS',
      );
    }

    const recordId = inserted.id;
    const holder: { captured: { status: number; body: unknown } | null } = { captured: null };
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      holder.captured = { status: res.statusCode, body };
      return originalJson(body);
    }) as Response['json'];

    try {
      await handler(req, res, next);
    } catch (error) {
      // Release the key so the client can retry the same logical action.
      await query('DELETE FROM idempotency_keys WHERE id = $1', [recordId]).catch(() => undefined);
      throw error;
    }

    if (holder.captured) {
      await query(
        `UPDATE idempotency_keys
            SET status = 'COMPLETED', response_status = $2, response_body = $3::jsonb,
                completed_at = now()
          WHERE id = $1`,
        [recordId, holder.captured.status, JSON.stringify(holder.captured.body)],
      ).catch((error: unknown) => {
        logger.error('Failed to persist idempotent response', {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    } else {
      await query('DELETE FROM idempotency_keys WHERE id = $1', [recordId]).catch(() => undefined);
    }
  });
}


