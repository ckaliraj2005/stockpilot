import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { parseBody, parseQuery } from '../lib/validation.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { lockStock, recordMovement } from './stock.js';

const inventoryQuery = z.object({
  warehouseId: z.coerce.number().int().positive().optional(),
  productId: z.coerce.number().int().positive().optional(),
  search: z.string().max(120).optional(),
  lowStock: z.enum(['true', 'false']).default('false'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const movementQuery = z.object({
  productId: z.coerce.number().int().positive().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const adjustmentSchema = z.object({
  productId: z.number().int().positive(),
  warehouseId: z.number().int().positive(),
  /** Signed change applied to on-hand stock. Must not push it below zero or below reservations. */
  quantityDelta: z.number().int().refine((v) => v !== 0, 'quantityDelta cannot be zero'),
  type: z.enum(['RECEIPT', 'ADJUSTMENT', 'RETURN']).default('ADJUSTMENT'),
  note: z.string().max(500).default(''),
});

export const inventoryRouter = Router();

inventoryRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { warehouseId, productId, search, lowStock, page, pageSize } = parseQuery(inventoryQuery, req);
    const rows = await query(
      `SELECT i.id, i.product_id AS "productId", p.sku, p.name AS "productName",
              i.warehouse_id AS "warehouseId", w.name AS "warehouseName", w.code AS "warehouseCode",
              i.quantity_on_hand AS "quantityOnHand",
              i.quantity_reserved AS "quantityReserved",
              (i.quantity_on_hand - i.quantity_reserved) AS "quantityAvailable",
              p.reorder_level AS "reorderLevel",
              p.unit_price_cents AS "unitPriceCents",
              (i.quantity_on_hand * p.cost_price_cents) AS "stockValueCents",
              i.updated_at AS "updatedAt",
              COUNT(*) OVER()::int AS "totalCount"
         FROM inventory i
         JOIN products p ON p.id = i.product_id
         JOIN warehouses w ON w.id = i.warehouse_id
        WHERE ($1::bigint IS NULL OR i.warehouse_id = $1)
          AND ($2::bigint IS NULL OR i.product_id = $2)
          AND ($3::text IS NULL OR p.name ILIKE '%' || $3 || '%' OR p.sku ILIKE '%' || $3 || '%')
          AND ($4 = 'false' OR (i.quantity_on_hand - i.quantity_reserved) <= p.reorder_level)
        ORDER BY p.name, w.name
        LIMIT $5 OFFSET $6`,
      [warehouseId ?? null, productId ?? null, search ?? null, lowStock, pageSize, (page - 1) * pageSize],
    );
    const total = (rows.rows[0] as { totalCount?: number } | undefined)?.totalCount ?? 0;
    res.json({
      data: rows.rows.map(({ totalCount: _ignored, ...rest }) => rest),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }),
);

inventoryRouter.get(
  '/movements',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { productId, warehouseId, limit } = parseQuery(movementQuery, req);
    const rows = await query(
      `SELECT m.id, m.product_id AS "productId", p.sku, p.name AS "productName",
              m.warehouse_id AS "warehouseId", w.name AS "warehouseName",
              m.type, m.quantity_delta AS "quantityDelta",
              m.reserved_delta AS "reservedDelta",
              m.reference_type AS "referenceType", m.reference_id AS "referenceId",
              m.note, u.full_name AS "createdByName", m.created_at AS "createdAt"
         FROM inventory_movements m
         JOIN products p ON p.id = m.product_id
         JOIN warehouses w ON w.id = m.warehouse_id
         LEFT JOIN users u ON u.id = m.created_by
        WHERE ($1::bigint IS NULL OR m.product_id = $1)
          AND ($2::bigint IS NULL OR m.warehouse_id = $2)
        ORDER BY m.id DESC LIMIT $3`,
      [productId ?? null, warehouseId ?? null, limit],
    );
    res.json({ data: rows.rows });
  }),
);

/**
 * Manual stock adjustment / goods receipt. Runs under a row lock so it cannot
 * race with order reservations on the same inventory row.
 */
inventoryRouter.post(
  '/adjustments',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const body = parseBody(adjustmentSchema, req);
    const user = req.user!;

    const result = await transaction(async (client) => {
      const product = await queryOne<{ sku: string; name: string }>(
        'SELECT sku, name FROM products WHERE id = $1',
        [body.productId],
        client,
      );
      if (!product) throw ApiError.notFound('Product');
      const warehouse = await queryOne('SELECT id FROM warehouses WHERE id = $1', [body.warehouseId], client);
      if (!warehouse) throw ApiError.notFound('Warehouse');

      const locked = await lockStock(client, body.warehouseId, [body.productId]);
      const row = locked.get(body.productId);
      if (!row) throw ApiError.notFound('Inventory record');

      const nextOnHand = row.quantityOnHand + body.quantityDelta;
      if (nextOnHand < 0) {
        throw ApiError.conflict(
          `Adjustment would make on-hand stock negative (current ${row.quantityOnHand})`,
        );
      }
      if (nextOnHand < row.quantityReserved) {
        throw ApiError.conflict(
          `Adjustment would leave ${row.quantityReserved} reserved units uncovered. ` +
            'Release or fulfil the related orders first.',
        );
      }

      const updated = await queryOne(
        `UPDATE inventory SET quantity_on_hand = quantity_on_hand + $3
          WHERE product_id = $1 AND warehouse_id = $2
          RETURNING id, product_id AS "productId", warehouse_id AS "warehouseId",
                    quantity_on_hand AS "quantityOnHand", quantity_reserved AS "quantityReserved"`,
        [body.productId, body.warehouseId, body.quantityDelta],
        client,
      );

      await recordMovement(client, {
        productId: body.productId,
        warehouseId: body.warehouseId,
        type: body.type,
        quantityDelta: body.quantityDelta,
        reservedDelta: 0,
        referenceType: 'MANUAL_ADJUSTMENT',
        referenceId: null,
        note: body.note,
        createdBy: user.id,
      });

      return { ...updated, sku: product.sku, productName: product.name };
    });

    res.status(201).json({ data: result });
  }),
);
