import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { pool, query, queryOne, transaction, type Queryable } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { paginate, parseBody, parseIdParam, parseQuery } from '../lib/validation.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { applyOnHandDelta, assertAvailability, lockStock, recordMovement } from './stock.js';

const transferItemSchema = z
  .array(
    z.object({
      productId: z.number().int().positive(),
      quantity: z.number().int().min(1).max(100_000),
    }),
  )
  .min(1)
  .max(100)
  .refine(
    (items) => new Set(items.map((i) => i.productId)).size === items.length,
    'Duplicate products in transfer: combine them into a single line',
  );

const createTransferSchema = z.object({
  fromWarehouseId: z.number().int().positive(),
  toWarehouseId: z.number().int().positive(),
  items: transferItemSchema,
  note: z.string().max(500).default(''),
});

const transferListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['IN_TRANSIT', 'COMPLETED', 'CANCELLED']).optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
});

interface TransferRow {
  id: number;
  transferNumber: string;
  status: 'IN_TRANSIT' | 'COMPLETED' | 'CANCELLED';
  fromWarehouseId: number;
  toWarehouseId: number;
}

const transferColumns = `
  t.id,
  t.transfer_number AS "transferNumber",
  t.status,
  t.from_warehouse_id AS "fromWarehouseId",
  fw.name AS "fromWarehouseName",
  t.to_warehouse_id AS "toWarehouseId",
  tw.name AS "toWarehouseName",
  t.note,
  t.created_at AS "createdAt",
  t.completed_at AS "completedAt",
  t.cancelled_at AS "cancelledAt",
  u.full_name AS "createdByName"
`;

async function nextTransferNumber(client: pg.PoolClient): Promise<string> {
  const { rows } = await client.query<{ number: string }>(
    `SELECT 'TR-' || lpad(nextval('transfer_number_seq')::text, 6, '0') AS number`,
  );
  return rows[0]!.number;
}

async function loadTransferItems(client: Queryable, transferId: number) {
  const { rows } = await client.query(
    `SELECT ti.product_id AS "productId", p.sku, p.name AS "productName", ti.quantity
       FROM stock_transfer_items ti JOIN products p ON p.id = ti.product_id
      WHERE ti.transfer_id = $1 ORDER BY ti.id`,
    [transferId],
  );
  return rows;
}

/**
 * Lock inventory for both warehouses in a stable global order. Two opposing
 * transfers (A->B and B->A) can therefore never deadlock.
 */
async function lockBothWarehouses(
  client: pg.PoolClient,
  fromWarehouseId: number,
  toWarehouseId: number,
  productIds: number[],
) {
  const [first, second] = [fromWarehouseId, toWarehouseId].sort((a, b) => a - b) as [number, number];
  await lockStock(client, first, productIds);
  await lockStock(client, second, productIds);
}

export const transferRouter = Router();

transferRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { page, pageSize, status, warehouseId } = parseQuery(transferListQuery, req);
    const rows = await query(
      `SELECT ${transferColumns}, COUNT(*) OVER()::int AS "totalCount"
         FROM stock_transfers t
         JOIN warehouses fw ON fw.id = t.from_warehouse_id
         JOIN warehouses tw ON tw.id = t.to_warehouse_id
         LEFT JOIN users u ON u.id = t.created_by
        WHERE ($1::text IS NULL OR t.status = $1)
          AND ($2::bigint IS NULL OR t.from_warehouse_id = $2 OR t.to_warehouse_id = $2)
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT $3 OFFSET $4`,
      [status ?? null, warehouseId ?? null, pageSize, (page - 1) * pageSize],
    );
    const total = (rows.rows[0] as { totalCount?: number } | undefined)?.totalCount ?? 0;
    res.json(
      paginate(
        rows.rows.map(({ totalCount: _ignored, ...rest }) => rest),
        page,
        pageSize,
        total,
      ),
    );
  }),
);

transferRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const transfer = await queryOne(
      `SELECT ${transferColumns}
         FROM stock_transfers t
         JOIN warehouses fw ON fw.id = t.from_warehouse_id
         JOIN warehouses tw ON tw.id = t.to_warehouse_id
         LEFT JOIN users u ON u.id = t.created_by
        WHERE t.id = $1`,
      [id],
    );
    if (!transfer) throw ApiError.notFound('Transfer');
    res.json({ data: { ...transfer, items: await loadTransferItems(pool, id) } });
  }),
);

/**
 * Step 1: ship. Units leave the source warehouse immediately (goods in
 * transit) after checking they are not reserved for an order.
 */
transferRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const body = parseBody(createTransferSchema, req);
    const user = req.user!;
    if (body.fromWarehouseId === body.toWarehouseId) {
      throw ApiError.badRequest('Source and destination warehouses must differ');
    }

    const transfer = await transaction(async (client) => {
      const warehouses = await client.query<{ id: number; isActive: boolean }>(
        'SELECT id, is_active AS "isActive" FROM warehouses WHERE id = ANY($1::bigint[])',
        [[body.fromWarehouseId, body.toWarehouseId]],
      );
      if (warehouses.rows.length !== 2) throw ApiError.notFound('Warehouse');
      if (warehouses.rows.some((w) => !w.isActive)) {
        throw ApiError.badRequest('Both warehouses must be active');
      }

      const productIds = body.items.map((i) => i.productId);
      const products = await client.query<{ id: number; sku: string; name: string }>(
        'SELECT id, sku, name FROM products WHERE id = ANY($1::bigint[])',
        [productIds],
      );
      if (products.rows.length !== productIds.length) throw ApiError.notFound('Product');

      const locked = await lockStock(client, body.fromWarehouseId, productIds);
      assertAvailability(
        locked,
        body.items,
        new Map(products.rows.map((p) => [p.id, { sku: p.sku, name: p.name }])),
        body.fromWarehouseId,
      );

      const number = await nextTransferNumber(client);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO stock_transfers
           (transfer_number, from_warehouse_id, to_warehouse_id, status, note, created_by)
         VALUES ($1, $2, $3, 'IN_TRANSIT', $4, $5) RETURNING id`,
        [number, body.fromWarehouseId, body.toWarehouseId, body.note, user.id],
      );
      const transferId = rows[0]!.id;

      for (const item of body.items) {
        await client.query(
          'INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES ($1, $2, $3)',
          [transferId, item.productId, item.quantity],
        );
      }

      // Move stock out of the source; destination is credited on completion.
      await applyOnHandDelta(
        client,
        body.fromWarehouseId,
        body.items.map((i) => ({ productId: i.productId, quantity: i.quantity, delta: -i.quantity })),
      );
      for (const item of body.items) {
        await recordMovement(client, {
          productId: item.productId,
          warehouseId: body.fromWarehouseId,
          type: 'TRANSFER_OUT',
          quantityDelta: -item.quantity,
          reservedDelta: 0,
          referenceType: 'TRANSFER',
          referenceId: transferId,
          note: `Transfer ${number} to warehouse ${body.toWarehouseId}`,
          createdBy: user.id,
        });
      }

      return queryOne(
        `SELECT ${transferColumns}
           FROM stock_transfers t
           JOIN warehouses fw ON fw.id = t.from_warehouse_id
           JOIN warehouses tw ON tw.id = t.to_warehouse_id
           LEFT JOIN users u ON u.id = t.created_by
          WHERE t.id = $1`,
        [transferId],
        client,
      );
    });

    res.status(201).json({ data: transfer });
  }),
);

/** Step 2: receive. Credits the destination exactly once. */
transferRouter.post(
  '/:id/complete',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const user = req.user!;

    const transfer = await transaction(async (client) => {
      const { rows } = await client.query<TransferRow>(
        `SELECT id, transfer_number AS "transferNumber", status,
                from_warehouse_id AS "fromWarehouseId", to_warehouse_id AS "toWarehouseId"
           FROM stock_transfers WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const current = rows[0];
      if (!current) throw ApiError.notFound('Transfer');
      if (current.status !== 'IN_TRANSIT') {
        throw ApiError.invalidTransition(`Transfer is ${current.status.toLowerCase()}, not in transit`);
      }

      const items = await loadTransferItems(client, id);
      await lockBothWarehouses(
        client,
        current.fromWarehouseId,
        current.toWarehouseId,
        items.map((i) => i.productId),
      );
      await applyOnHandDelta(
        client,
        current.toWarehouseId,
        items.map((i) => ({ productId: i.productId, quantity: i.quantity, delta: i.quantity })),
      );
      for (const item of items) {
        await recordMovement(client, {
          productId: item.productId,
          warehouseId: current.toWarehouseId,
          type: 'TRANSFER_IN',
          quantityDelta: item.quantity,
          reservedDelta: 0,
          referenceType: 'TRANSFER',
          referenceId: id,
          note: `Received from transfer ${current.transferNumber}`,
          createdBy: user.id,
        });
      }

      await client.query(
        `UPDATE stock_transfers SET status = 'COMPLETED', completed_at = now() WHERE id = $1`,
        [id],
      );
      return queryOne(
        `SELECT ${transferColumns}
           FROM stock_transfers t
           JOIN warehouses fw ON fw.id = t.from_warehouse_id
           JOIN warehouses tw ON tw.id = t.to_warehouse_id
           LEFT JOIN users u ON u.id = t.created_by
          WHERE t.id = $1`,
        [id],
        client,
      );
    });

    res.json({ data: transfer });
  }),
);

/** Cancel an in-transit transfer and return the goods to the source warehouse. */
transferRouter.post(
  '/:id/cancel',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const user = req.user!;

    const transfer = await transaction(async (client) => {
      const { rows } = await client.query<TransferRow>(
        `SELECT id, transfer_number AS "transferNumber", status,
                from_warehouse_id AS "fromWarehouseId", to_warehouse_id AS "toWarehouseId"
           FROM stock_transfers WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const current = rows[0];
      if (!current) throw ApiError.notFound('Transfer');
      if (current.status !== 'IN_TRANSIT') {
        throw ApiError.invalidTransition(`Only in-transit transfers can be cancelled`);
      }

      const items = await loadTransferItems(client, id);
      await lockBothWarehouses(
        client,
        current.fromWarehouseId,
        current.toWarehouseId,
        items.map((i) => i.productId),
      );
      await applyOnHandDelta(
        client,
        current.fromWarehouseId,
        items.map((i) => ({ productId: i.productId, quantity: i.quantity, delta: i.quantity })),
      );
      for (const item of items) {
        await recordMovement(client, {
          productId: item.productId,
          warehouseId: current.fromWarehouseId,
          type: 'RETURN',
          quantityDelta: item.quantity,
          reservedDelta: 0,
          referenceType: 'TRANSFER',
          referenceId: id,
          note: `Transfer ${current.transferNumber} cancelled, stock returned`,
          createdBy: user.id,
        });
      }
      await client.query(
        `UPDATE stock_transfers SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
        [id],
      );
      return queryOne(
        `SELECT ${transferColumns}
           FROM stock_transfers t
           JOIN warehouses fw ON fw.id = t.from_warehouse_id
           JOIN warehouses tw ON tw.id = t.to_warehouse_id
           LEFT JOIN users u ON u.id = t.created_by
          WHERE t.id = $1`,
        [id],
        client,
      );
    });

    res.json({ data: transfer });
  }),
);
