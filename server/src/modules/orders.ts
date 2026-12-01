import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { query, queryMany, queryOne, transaction } from '../db/pool.js';
import { config } from '../config.js';
import { ApiError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { parseBody, parseIdParam, parseQuery, paginate } from '../lib/validation.js';
import { requireAuth, requireRole, type Role } from '../middleware/auth.js';
import { idempotent } from '../middleware/idempotency.js';
import {
  addReserved,
  applyOnHandDelta,
  assertAvailability,
  lockStock,
  recordMovement,
  subtractReserved,
  type StockLine,
} from './stock.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface OrderRow {
  id: number;
  orderNumber: string;
  status: OrderStatus;
  warehouseId: number;
  warehouseName: string;
  customerId: number;
  customerName: string;
  subtotalCents: number;
  totalCents: number;
  createdAt: Date;
}

type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'FULFILLED' | 'CANCELLED' | 'REFUNDED';

interface ReservationRow {
  id: number;
  orderItemId: number;
  productId: number;
  sku: string;
  productName: string;
  quantity: number;
  status: string;
}

const orderColumns = `
  o.id,
  o.order_number  AS "orderNumber",
  o.status,
  o.warehouse_id  AS "warehouseId",
  w.name          AS "warehouseName",
  o.customer_id   AS "customerId",
  c.name          AS "customerName",
  o.subtotal_cents AS "subtotalCents",
  o.total_cents   AS "totalCents",
  o.notes,
  o.created_at    AS "createdAt",
  o.paid_at       AS "paidAt",
  o.fulfilled_at  AS "fulfilledAt",
  o.cancelled_at  AS "cancelledAt"
`;

// ---------------------------------------------------------------------------
// Shared business operations (also used by the cancellation sweeper)
// ---------------------------------------------------------------------------
async function nextOrderNumber(client: pg.PoolClient): Promise<string> {
  const { rows } = await client.query<{ number: string }>(
    `SELECT 'SO-' || lpad(nextval('order_number_seq')::text, 6, '0') AS number`,
  );
  return rows[0]!.number;
}

async function changeStatus(
  client: pg.PoolClient,
  orderId: number,
  from: OrderStatus,
  to: OrderStatus,
  userId: number | null,
  reason: string,
): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE orders SET status = $2 WHERE id = $1 AND status = $3`,
    [orderId, to, from],
  );
  if (rowCount === 0) {
    throw ApiError.invalidTransition(`Order is no longer in ${from} status`);
  }
  await client.query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, from, to, reason, userId],
  );
}

/** Releases every ACTIVE reservation of an order and returns the stock lines. */
async function releaseOrderStock(
  client: pg.PoolClient,
  orderId: number,
  warehouseId: number,
  userId: number | null,
  reason: string,
): Promise<StockLine[]> {
  const { rows: reservations } = await client.query<ReservationRow>(
    `SELECT r.id, r.order_item_id AS "orderItemId", r.product_id AS "productId",
            p.sku, p.name AS "productName", r.quantity, r.status
       FROM inventory_reservations r
       JOIN products p ON p.id = r.product_id
      WHERE r.order_id = $1 AND r.status = 'ACTIVE'
      FOR UPDATE OF r`,
    [orderId],
  );
  if (reservations.length === 0) return [];

  // Lock inventory rows in the canonical order before mutating counters.
  await lockStock(client, warehouseId, reservations.map((r) => r.productId));

  const lines: StockLine[] = reservations.map((r) => ({
    productId: r.productId,
    quantity: r.quantity,
  }));
  await subtractReserved(client, warehouseId, lines);

  await client.query(
    `UPDATE inventory_reservations SET status = 'RELEASED' WHERE order_id = $1 AND status = 'ACTIVE'`,
    [orderId],
  );
  for (const r of reservations) {
    await recordMovement(client, {
      productId: r.productId,
      warehouseId,
      type: 'RELEASE',
      quantityDelta: 0,
      reservedDelta: -r.quantity,
      referenceType: 'ORDER',
      referenceId: orderId,
      note: reason,
      createdBy: userId,
    });
  }
  return lines;
}

/** Moves reserved units out of on-hand stock when an order ships. */
async function consumeOrderStock(
  client: pg.PoolClient,
  orderId: number,
  warehouseId: number,
  userId: number | null,
): Promise<void> {
  const { rows: reservations } = await client.query<ReservationRow>(
    `SELECT r.id, r.order_item_id AS "orderItemId", r.product_id AS "productId",
            p.sku, p.name AS "productName", r.quantity, r.status
       FROM inventory_reservations r
       JOIN products p ON p.id = r.product_id
      WHERE r.order_id = $1 AND r.status = 'ACTIVE'
      FOR UPDATE OF r`,
    [orderId],
  );
  if (reservations.length === 0) {
    throw ApiError.invalidTransition('This order has no active stock reservations to fulfil');
  }

  await lockStock(client, warehouseId, reservations.map((r) => r.productId));

  const productIds = reservations.map((r) => r.productId);
  const quantities = reservations.map((r) => r.quantity);
  await client.query(
    `UPDATE inventory i
        SET quantity_on_hand   = i.quantity_on_hand   - v.quantity,
            quantity_reserved  = i.quantity_reserved  - v.quantity
       FROM (SELECT unnest($1::bigint[]) AS product_id,
                    unnest($2::int[])    AS quantity) v
      WHERE i.warehouse_id = $3 AND i.product_id = v.product_id`,
    [productIds, quantities, warehouseId],
  );
  await client.query(
    `UPDATE inventory_reservations SET status = 'CONSUMED' WHERE order_id = $1 AND status = 'ACTIVE'`,
    [orderId],
  );
  for (const r of reservations) {
    await recordMovement(client, {
      productId: r.productId,
      warehouseId,
      type: 'SALE',
      quantityDelta: -r.quantity,
      reservedDelta: -r.quantity,
      referenceType: 'ORDER',
      referenceId: orderId,
      note: 'Order fulfilled',
      createdBy: userId,
    });
  }
}

/**
 * Cancels an order atomically: releases stock, refunds captured payment when
 * present, and records history. Caller must already hold the order row lock.
 */
export async function cancelOrderWithinTransaction(
  client: pg.PoolClient,
  order: { id: number; status: OrderStatus; warehouseId: number; totalCents: number },
  userId: number | null,
  reason: string,
  options: { simulatePaymentFailure?: boolean } = {},
): Promise<{ refunded: boolean }> {
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') {
    throw ApiError.invalidTransition(`Order is already ${order.status.toLowerCase()}`);
  }
  if (order.status === 'FULFILLED') {
    throw ApiError.invalidTransition(
      'Fulfilled orders cannot be cancelled. Create a return instead.',
    );
  }

  const paid = order.status === 'PAID';
  if (paid && options.simulatePaymentFailure) {
    throw ApiError.conflict('The payment gateway rejected the refund. The order was not cancelled.');
  }

  await releaseOrderStock(client, order.id, order.warehouseId, userId, reason || 'Order cancelled');

  if (paid) {
    const payment = await queryOne<{ id: number; amountCents: number }>(
      `SELECT id, amount_cents AS "amountCents" FROM payments
        WHERE order_id = $1 AND status = 'SUCCEEDED' FOR UPDATE`,
      [order.id],
      client,
    );
    if (!payment) throw ApiError.conflict('Paid order has no captured payment to refund');

    await client.query(
      `INSERT INTO refunds (order_id, payment_id, amount_cents, reason, status, processed_by)
       VALUES ($1, $2, $3, $4, 'COMPLETED', $5)`,
      [order.id, payment.id, payment.amountCents, reason || 'Customer cancellation', userId],
    );
    await client.query(`UPDATE payments SET status = 'REFUNDED' WHERE id = $1`, [payment.id]);
    await client.query(`UPDATE orders SET cancelled_at = now() WHERE id = $1`, [order.id]);
    await changeStatus(client, order.id, 'PAID', 'REFUNDED', userId, reason || 'Order cancelled');
    return { refunded: true };
  }

  await client.query(`UPDATE orders SET cancelled_at = now() WHERE id = $1`, [order.id]);
  await changeStatus(client, order.id, 'PENDING_PAYMENT', 'CANCELLED', userId, reason || 'Order cancelled');
  return { refunded: false };
}

async function loadOrderForUpdate(
  client: pg.PoolClient,
  orderId: number,
): Promise<{ id: number; status: OrderStatus; warehouseId: number; totalCents: number }> {
  const { rows } = await client.query<{
    id: number;
    status: OrderStatus;
    warehouseId: number;
    totalCents: number;
  }>(
    `SELECT id, status, warehouse_id AS "warehouseId", total_cents AS "totalCents"
       FROM orders WHERE id = $1 FOR UPDATE`,
    [orderId],
  );
  const order = rows[0];
  if (!order) throw ApiError.notFound('Order');
  return order;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
const customerInput = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().min(1).max(160).optional(),
  email: z.string().email().max(255).optional(),
  phone: z.string().max(40).optional(),
  gstin: z.string().max(20).optional(),
  shippingAddress: z.string().max(500).optional(),
  creditLimitCents: z.number().int().min(0).optional(),
});

const createOrderSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customer: customerInput.optional(),
  warehouseId: z.number().int().positive(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(10_000),
      }),
    )
    .min(1)
    .max(50)
    .refine(
      (items) => new Set(items.map((i) => i.productId)).size === items.length,
      'Duplicate products in order: combine them into a single line',
    ),
  notes: z.string().max(1000).default(''),
});

const cancelSchema = z.object({
  reason: z.string().max(500).default(''),
  simulatePaymentFailure: z.boolean().default(false),
});

const paySchema = z.object({
  method: z.enum(['CARD', 'BANK_TRANSFER', 'CASH', 'WALLET']).default('CARD'),
  transactionRef: z.string().min(3).max(120).optional(),
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.string().optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  search: z.string().max(120).optional(),
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
export const orderRouter = Router();

orderRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { page, pageSize, status, warehouseId, search } = parseQuery(listQuerySchema, req);
    const offset = (page - 1) * pageSize;
    const statuses = status ? status.split(',').filter(Boolean) : null;

    const rows = await query<OrderRow & { totalCount: number }>(
      `SELECT ${orderColumns}, COUNT(*) OVER()::int AS "totalCount"
         FROM orders o
         JOIN warehouses w ON w.id = o.warehouse_id
         JOIN customers c ON c.id = o.customer_id
        WHERE ($1::text[] IS NULL OR o.status = ANY($1::text[]))
          AND ($2::bigint IS NULL OR o.warehouse_id = $2)
          AND ($3::text IS NULL OR o.order_number ILIKE '%' || $3 || '%' OR c.name ILIKE '%' || $3 || '%')
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT $4 OFFSET $5`,
      [statuses, warehouseId ?? null, search ?? null, pageSize, offset],
    );

    const total = rows.rows[0]?.totalCount ?? 0;
    res.json(
      paginate(
        rows.rows.map(({ totalCount: _ignored, ...order }) => order),
        page,
        pageSize,
        total,
      ),
    );
  }),
);

orderRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const order = await queryOne(
      `SELECT ${orderColumns}, c.email AS "customerEmail", c.phone AS "customerPhone",
              c.gstin AS "customerGstin", c.shipping_address AS "customerShippingAddress"
         FROM orders o
         JOIN warehouses w ON w.id = o.warehouse_id
         JOIN customers c ON c.id = o.customer_id
        WHERE o.id = $1`,
      [id],
    );
    if (!order) throw ApiError.notFound('Order');

    const [items, reservations, payment, refunds, history] = await Promise.all([
      query(
        `SELECT oi.id, oi.product_id AS "productId", p.sku, p.name AS "productName",
                oi.quantity, oi.unit_price_cents AS "unitPriceCents",
                oi.line_total_cents AS "lineTotalCents"
           FROM order_items oi JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = $1 ORDER BY oi.id`,
        [id],
      ),
      query(
        `SELECT r.id, r.product_id AS "productId", p.sku, r.quantity, r.status,
                r.expires_at AS "expiresAt"
           FROM inventory_reservations r JOIN products p ON p.id = r.product_id
          WHERE r.order_id = $1 ORDER BY r.id`,
        [id],
      ),
      queryOne(
        `SELECT id, amount_cents AS "amountCents", method, status, transaction_ref AS "transactionRef",
                created_at AS "createdAt"
           FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1`,
        [id],
      ),
      query(
        `SELECT id, amount_cents AS "amountCents", reason, status, created_at AS "createdAt"
           FROM refunds WHERE order_id = $1 ORDER BY id`,
        [id],
      ),
      query(
        `SELECT from_status AS "fromStatus", to_status AS "toStatus", reason,
                created_at AS "createdAt"
           FROM order_status_history WHERE order_id = $1 ORDER BY id`,
        [id],
      ),
    ]);

    res.json({
      data: {
        ...order,
        items: items.rows,
        reservations: reservations.rows,
        payment,
        refunds: refunds.rows,
        history: history.rows,
      },
    });
  }),
);

/**
 * Place an order: price it server-side, reserve stock and commit atomically.
 *
 * Concurrency: the inventory rows are locked FOR UPDATE in a deterministic
 * order, so two orders competing for the last units are serialised and the
 * loser receives 409 INSUFFICIENT_STOCK instead of overselling.
 */
orderRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  idempotent(
    'orders.create',
    asyncHandler(async (req: Request, res: Response) => {
      const body = parseBody(createOrderSchema, req);
      const user = req.user!;

      const order = await transaction(async (client) => {
        const warehouse = await queryOne<{ id: number; isActive: boolean }>(
          'SELECT id, is_active AS "isActive" FROM warehouses WHERE id = $1',
          [body.warehouseId],
          client,
        );
        if (!warehouse) throw ApiError.notFound('Warehouse');
        if (!warehouse.isActive) throw ApiError.badRequest('Warehouse is not active');

        // Resolve / create the customer inside the transaction.
        let customerId: number;
        if (body.customerId ?? body.customer?.id) {
          customerId = (body.customerId ?? body.customer!.id)!;
          const exists = await queryOne('SELECT id FROM customers WHERE id = $1', [customerId], client);
          if (!exists) throw ApiError.notFound('Customer');
        } else {
          const customer = body.customer;
          if (!customer?.name || !customer?.email) {
            throw ApiError.badRequest('Provide customerId or customer { name, email }');
          }
          const created = await queryOne<{ id: number }>(
            `INSERT INTO customers (name, email, phone, gstin, shipping_address, credit_limit_cents)
             VALUES ($1, lower($2), $3, upper($4), $5, $6)
             ON CONFLICT (email) DO UPDATE
               SET name = EXCLUDED.name,
                   phone = EXCLUDED.phone,
                   gstin = CASE WHEN EXCLUDED.gstin = '' THEN customers.gstin ELSE EXCLUDED.gstin END,
                   shipping_address = CASE WHEN EXCLUDED.shipping_address = ''
                     THEN customers.shipping_address ELSE EXCLUDED.shipping_address END,
                   credit_limit_cents = GREATEST(customers.credit_limit_cents, EXCLUDED.credit_limit_cents)
             RETURNING id`,
            [customer.name, customer.email, customer.phone ?? '', customer.gstin ?? '',
             customer.shippingAddress ?? '', customer.creditLimitCents ?? 0],
            client,
          );
          customerId = created!.id;
        }

        // Prices always come from the database, never from the client.
        const productIds = body.items.map((i) => i.productId).sort((a, b) => a - b);
        const { rows: products } = await client.query<{
          id: number; sku: string; name: string; unitPriceCents: number; isActive: boolean;
        }>(
          `SELECT id, sku, name, unit_price_cents AS "unitPriceCents", is_active AS "isActive"
             FROM products WHERE id = ANY($1::bigint[])`,
          [productIds],
        );
        const productMap = new Map(products.map((p) => [p.id, p]));
        for (const item of body.items) {
          const product = productMap.get(item.productId);
          if (!product) throw ApiError.notFound(`Product ${item.productId}`);
          if (!product.isActive) {
            throw ApiError.badRequest(`Product ${product.sku} is not available for sale`);
          }
        }

        const lines = body.items.map((item) => {
          const product = productMap.get(item.productId)!;
          return {
            productId: item.productId,
            quantity: item.quantity,
            unitPriceCents: product.unitPriceCents,
            lineTotalCents: product.unitPriceCents * item.quantity,
          };
        });
        const subtotal = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
        const orderNumber = await nextOrderNumber(client);

        const { rows: orderRows } = await client.query<{ id: number }>(
          `INSERT INTO orders
             (order_number, customer_id, warehouse_id, status, subtotal_cents, total_cents,
              notes, idempotency_key, created_by)
           VALUES ($1, $2, $3, 'PENDING_PAYMENT', $4, $4, $5, $6, $7)
           RETURNING id`,
          [
            orderNumber,
            customerId,
            body.warehouseId,
            subtotal,
            body.notes,
            req.header('Idempotency-Key')?.trim() ?? null,
            user.id,
          ],
        );
        const orderId = orderRows[0]!.id;

        const itemIds: number[] = [];
        for (const line of lines) {
          const { rows } = await client.query<{ id: number }>(
            `INSERT INTO order_items
               (order_id, product_id, quantity, unit_price_cents, line_total_cents)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [orderId, line.productId, line.quantity, line.unitPriceCents, line.lineTotalCents],
          );
          itemIds.push(rows[0]!.id);
        }

        // Reserve stock -- fails the whole transaction if anything is short.
        const locked = await lockStock(client, body.warehouseId, productIds);
        assertAvailability(
          locked,
          lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
          new Map(products.map((p) => [p.id, { sku: p.sku, name: p.name }])),
          body.warehouseId,
        );
        await addReserved(
          client,
          body.warehouseId,
          lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        );

        const expiresAt = new Date(Date.now() + config.reservationTtlMinutes * 60_000);
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index]!;
          await client.query(
            `INSERT INTO inventory_reservations
               (order_id, order_item_id, product_id, warehouse_id, quantity, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [orderId, itemIds[index], line.productId, body.warehouseId, line.quantity, expiresAt],
          );
          await recordMovement(client, {
            productId: line.productId,
            warehouseId: body.warehouseId,
            type: 'RESERVATION',
            quantityDelta: 0,
            reservedDelta: line.quantity,
            referenceType: 'ORDER',
            referenceId: orderId,
            note: `Reserved for ${orderNumber}`,
            createdBy: user.id,
          });
        }

        await client.query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by)
           VALUES ($1, NULL, 'PENDING_PAYMENT', 'Order placed', $2)`,
          [orderId, user.id],
        );

        const created = await queryOne(
          `SELECT ${orderColumns}, c.email AS "customerEmail", c.phone AS "customerPhone",
                  c.gstin AS "customerGstin", c.shipping_address AS "customerShippingAddress"
             FROM orders o
             JOIN warehouses w ON w.id = o.warehouse_id
             JOIN customers c ON c.id = o.customer_id
            WHERE o.id = $1`,
          [orderId],
          client,
        );
        const items = await queryMany(
          `SELECT oi.id, oi.product_id AS "productId", p.sku, p.name AS "productName",
                  oi.quantity, oi.unit_price_cents AS "unitPriceCents",
                  oi.line_total_cents AS "lineTotalCents"
             FROM order_items oi JOIN products p ON p.id = oi.product_id
            WHERE oi.order_id = $1 ORDER BY oi.id`,
          [orderId],
          client,
        );
        return { ...created, items, reservationExpiresAt: expiresAt.toISOString() };
      });

      logger.info('Order created', { orderId: (order as { id?: number } | null)?.id });
      res.status(201).json({ data: order });
    }),
    { required: true },
  ),
);

orderRouter.post(
  '/:id/pay',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const body = parseBody(paySchema, req);
    const user = req.user!;

    const result = await transaction(async (client) => {
      const order = await loadOrderForUpdate(client, id);
      if (order.status === 'PAID') throw ApiError.invalidTransition('Order is already paid');
      if (order.status !== 'PENDING_PAYMENT') {
        throw ApiError.invalidTransition(`Cannot pay an order in ${order.status} status`);
      }

      // The stock must still be held at payment time.
      const active = await queryOne<{ count: number }>(
        `SELECT count(*)::int AS count FROM inventory_reservations
          WHERE order_id = $1 AND status = 'ACTIVE'`,
        [id],
        client,
      );
      if ((active?.count ?? 0) === 0) {
        throw ApiError.invalidTransition('The stock reservation has expired. Place a new order.');
      }

      const transactionRef = body.transactionRef ?? `SIM-${randomUUID()}`;
      const payment = await queryOne(
        `INSERT INTO payments (order_id, amount_cents, method, status, transaction_ref)
         VALUES ($1, $2, $3, 'SUCCEEDED', $4)
         RETURNING id, amount_cents AS "amountCents", method, status,
                   transaction_ref AS "transactionRef", created_at AS "createdAt"`,
        [id, order.totalCents, body.method, transactionRef],
        client,
      );
      await client.query('UPDATE orders SET paid_at = now() WHERE id = $1', [id]);
      await changeStatus(client, id, 'PENDING_PAYMENT', 'PAID', user.id, 'Payment captured');
      return payment;
    });

    res.json({ data: result });
  }),
);

orderRouter.post(
  '/:id/fulfill',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const user = req.user!;

    const order = await transaction(async (client) => {
      const current = await loadOrderForUpdate(client, id);
      if (current.status !== 'PAID') {
        throw ApiError.invalidTransition(`Only paid orders can be fulfilled (currently ${current.status})`);
      }
      await consumeOrderStock(client, id, current.warehouseId, user.id);
      await client.query('UPDATE orders SET fulfilled_at = now() WHERE id = $1', [id]);
      await changeStatus(client, id, 'PAID', 'FULFILLED', user.id, 'Order fulfilled');
      return queryOne(
        `SELECT ${orderColumns} FROM orders o
           JOIN warehouses w ON w.id = o.warehouse_id
           JOIN customers c ON c.id = o.customer_id
          WHERE o.id = $1`,
        [id],
        client,
      );
    });

    res.json({ data: order });
  }),
);

orderRouter.post(
  '/:id/cancel',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const body = parseBody(cancelSchema, req);
    const user = req.user!;

    const outcome = await transaction(async (client) => {
      const order = await loadOrderForUpdate(client, id);
      return cancelOrderWithinTransaction(client, order, user.id, body.reason, {
        simulatePaymentFailure: body.simulatePaymentFailure,
      });
    });

    res.json({
      data: {
        orderId: id,
        refunded: outcome.refunded,
        status: outcome.refunded ? 'REFUNDED' : 'CANCELLED',
      },
    });
  }),
);

/**
 * Sweeper: unpaid orders whose reservation TTL elapsed are cancelled and their
 * stock returned to the available pool. Safe to run on multiple instances --
 * each order row is locked with SKIP LOCKED.
 */
export async function expireStaleReservations(limit = 25): Promise<number> {
  const candidates = await query<{ orderId: number }>(
    `SELECT DISTINCT r.order_id AS "orderId"
       FROM inventory_reservations r
       JOIN orders o ON o.id = r.order_id
      WHERE r.status = 'ACTIVE' AND r.expires_at < now() AND o.status = 'PENDING_PAYMENT'
      LIMIT $1`,
    [limit],
  );

  let cancelled = 0;
  for (const { orderId } of candidates.rows) {
    try {
      await transaction(async (client) => {
        const locked = await client.query<{ id: number; status: OrderStatus; warehouseId: number; totalCents: number }>(
          `SELECT id, status, warehouse_id AS "warehouseId", total_cents AS "totalCents"
             FROM orders WHERE id = $1 FOR UPDATE SKIP LOCKED`,
          [orderId],
        );
        const order = locked.rows[0];
        if (!order || order.status !== 'PENDING_PAYMENT') return;
        await cancelOrderWithinTransaction(
          client,
          order,
          null,
          'Reservation expired before payment',
        );
        cancelled += 1;
      });
    } catch (error) {
      logger.warn('Failed to expire reservation', {
        orderId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return cancelled;
}

