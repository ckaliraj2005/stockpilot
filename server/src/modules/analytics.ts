import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { parseQuery } from '../lib/validation.js';
import { requireAuth } from '../middleware/auth.js';

const rangeQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  limit: z.coerce.number().int().min(1).max(50).default(8),
});

/** Statuses that represent realised revenue. */
const REVENUE_STATUSES = ['PAID', 'FULFILLED'];

export const analyticsRouter = Router();

analyticsRouter.get(
  '/summary',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { days } = parseQuery(rangeQuery, req);

    const [totals, inventory, statuses, reservationStats] = await Promise.all([
      queryOne<{
        revenueCents: number; orders: number; paidOrders: number; averageOrderCents: number;
        refundedCents: number;
      }>(
        `SELECT
           COALESCE(SUM(total_cents) FILTER (WHERE status = ANY($2)), 0)::bigint AS "revenueCents",
           COUNT(*)::int AS orders,
           COUNT(*) FILTER (WHERE status = ANY($2))::int AS "paidOrders",
           COALESCE(AVG(total_cents) FILTER (WHERE status = ANY($2)), 0)::bigint AS "averageOrderCents",
           COALESCE((SELECT SUM(amount_cents) FROM refunds WHERE status = 'COMPLETED'
                      AND created_at >= now() - ($1 || ' days')::interval), 0)::bigint AS "refundedCents"
         FROM orders
        WHERE created_at >= now() - ($1 || ' days')::interval`,
        [String(days), REVENUE_STATUSES],
      ),
      queryOne<{
        unitsOnHand: number; unitsReserved: number; inventoryValueCents: number;
        retailValueCents: number; skuCount: number;
      }>(
        `SELECT
           COALESCE(SUM(i.quantity_on_hand), 0)::bigint AS "unitsOnHand",
           COALESCE(SUM(i.quantity_reserved), 0)::bigint AS "unitsReserved",
           COALESCE(SUM(i.quantity_on_hand * p.cost_price_cents), 0)::bigint AS "inventoryValueCents",
           COALESCE(SUM(i.quantity_on_hand * p.unit_price_cents), 0)::bigint AS "retailValueCents",
           COUNT(DISTINCT i.product_id)::int AS "skuCount"
         FROM inventory i JOIN products p ON p.id = i.product_id`,
      ),
      query(
        `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total_cents),0)::bigint AS "valueCents"
           FROM orders GROUP BY status`,
      ),
      queryOne<{ activeReservations: number; unitsReserved: number }>(
        `SELECT COUNT(*)::int AS "activeReservations", COALESCE(SUM(quantity),0)::bigint AS "unitsReserved"
           FROM inventory_reservations WHERE status = 'ACTIVE'`,
      ),
    ]);

    const lowStock = await queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM (
         SELECT p.id FROM products p
           LEFT JOIN inventory i ON i.product_id = p.id
          WHERE p.is_active
          GROUP BY p.id, p.reorder_level
         HAVING COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0) <= p.reorder_level
       ) low`,
    );

    res.json({
      data: {
        windowDays: days,
        revenueCents: totals?.revenueCents ?? 0,
        refundedCents: totals?.refundedCents ?? 0,
        orders: totals?.orders ?? 0,
        paidOrders: totals?.paidOrders ?? 0,
        averageOrderCents: totals?.averageOrderCents ?? 0,
        unitsOnHand: inventory?.unitsOnHand ?? 0,
        unitsReserved: inventory?.unitsReserved ?? 0,
        inventoryValueCents: inventory?.inventoryValueCents ?? 0,
        retailValueCents: inventory?.retailValueCents ?? 0,
        skuCount: inventory?.skuCount ?? 0,
        lowStockCount: lowStock?.count ?? 0,
        activeReservations: reservationStats?.activeReservations ?? 0,
        ordersByStatus: statuses.rows,
      },
    });
  }),
);

analyticsRouter.get(
  '/sales-trend',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { days } = parseQuery(rangeQuery, req);
    const rows = await query(
      `WITH series AS (
         SELECT generate_series(
           (now() - ($1 || ' days')::interval)::date,
           now()::date,
           '1 day'
         )::date AS day
       )
       SELECT s.day,
              COALESCE(COUNT(o.id), 0)::int AS orders,
              COALESCE(SUM(o.total_cents), 0)::bigint AS "revenueCents"
         FROM series s
         LEFT JOIN orders o
           ON o.created_at::date = s.day AND o.status = ANY($2)
        GROUP BY s.day ORDER BY s.day`,
      [String(days), REVENUE_STATUSES],
    );
    res.json({ data: rows.rows });
  }),
);

analyticsRouter.get(
  '/top-products',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { days, limit } = parseQuery(rangeQuery, req);
    const rows = await query(
      `SELECT p.id, p.sku, p.name,
              SUM(oi.quantity)::int AS "unitsSold",
              SUM(oi.line_total_cents)::bigint AS "revenueCents"
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
        WHERE o.status = ANY($2) AND o.created_at >= now() - ($1 || ' days')::interval
        GROUP BY p.id ORDER BY "revenueCents" DESC LIMIT $3`,
      [String(days), REVENUE_STATUSES, limit],
    );
    res.json({ data: rows.rows });
  }),
);

analyticsRouter.get(
  '/inventory-by-warehouse',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const rows = await query(
      `SELECT w.id, w.code, w.name,
              COALESCE(SUM(i.quantity_on_hand), 0)::bigint AS "unitsOnHand",
              COALESCE(SUM(i.quantity_reserved), 0)::bigint AS "unitsReserved",
              COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0)::bigint AS "unitsAvailable",
              COALESCE(SUM(i.quantity_on_hand * p.cost_price_cents), 0)::bigint AS "valueCents",
              COUNT(DISTINCT i.product_id)::int AS "skuCount"
         FROM warehouses w
         LEFT JOIN inventory i ON i.warehouse_id = w.id
         LEFT JOIN products p ON p.id = i.product_id
        GROUP BY w.id ORDER BY "valueCents" DESC`,
    );
    res.json({ data: rows.rows });
  }),
);

analyticsRouter.get(
  '/low-stock',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const rows = await query(
      `SELECT p.id, p.sku, p.name, p.reorder_level AS "reorderLevel",
              COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0)::bigint AS "available"
         FROM products p
         LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.is_active
        GROUP BY p.id
       HAVING COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0) <= p.reorder_level
        ORDER BY "available" ASC`,
    );
    res.json({ data: rows.rows });
  }),
);

analyticsRouter.get(
  '/movement-activity',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { days } = parseQuery(rangeQuery, req);
    const rows = await query(
      `SELECT type, COUNT(*)::int AS count, COALESCE(SUM(ABS(quantity_delta)), 0)::bigint AS units
         FROM inventory_movements
        WHERE created_at >= now() - ($1 || ' days')::interval
        GROUP BY type ORDER BY count DESC`,
      [String(days)],
    );
    res.json({ data: rows.rows });
  }),
);
