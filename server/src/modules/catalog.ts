import { Router } from 'express';
import { z } from 'zod';
import { query, queryMany, queryOne } from '../db/pool.js';
import { ApiError } from '../lib/errors.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { parseBody, parseIdParam, parseQuery } from '../lib/validation.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const productSchema = z.object({
  sku: z.string().min(2).max(64).regex(/^[A-Za-z0-9._-]+$/, 'SKU may contain letters, numbers, dot, dash and underscore'),
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  hsnCode: z.string().max(16).default(''),
  gstRatePercent: z.number().min(0).max(28).default(0),
  unitPriceCents: z.number().int().min(0),
  wholesalePriceCents: z.number().int().min(0).default(0),
  costPriceCents: z.number().int().min(0).default(0),
  reorderLevel: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

const productUpdateSchema = productSchema.partial();

const productListQuery = z.object({
  search: z.string().max(120).optional(),
  activeOnly: z.enum(['true', 'false']).default('true'),
});

const warehouseSchema = z.object({
  code: z.string().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/, 'Invalid warehouse code'),
  name: z.string().min(1).max(160),
  address: z.string().max(500).default(''),
  isActive: z.boolean().default(true),
});

export const productRouter = Router();

productRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { search, activeOnly } = parseQuery(productListQuery, req);
    const rows = await queryMany(
      `SELECT p.id, p.sku, p.name, p.description,
              p.hsn_code AS "hsnCode",
              p.gst_rate_percent::double precision AS "gstRatePercent",
              p.unit_price_cents AS "unitPriceCents",
              p.wholesale_price_cents AS "wholesalePriceCents",
              p.cost_price_cents AS "costPriceCents",
              p.reorder_level AS "reorderLevel",
              p.is_active AS "isActive",
              p.created_at AS "createdAt",
              COALESCE(SUM(i.quantity_on_hand), 0)::bigint AS "totalOnHand",
              COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0)::bigint AS "totalAvailable"
         FROM products p
         LEFT JOIN inventory i ON i.product_id = p.id
        WHERE ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.sku ILIKE '%' || $1 || '%')
          AND ($2 = 'false' OR p.is_active = TRUE)
        GROUP BY p.id
        ORDER BY p.name ASC`,
      [search ?? null, activeOnly],
    );
    res.json({ data: rows });
  }),
);

productRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const product = await queryOne(
      `SELECT p.id, p.sku, p.name, p.description,
              p.hsn_code AS "hsnCode",
              p.gst_rate_percent::double precision AS "gstRatePercent",
              p.unit_price_cents AS "unitPriceCents",
              p.wholesale_price_cents AS "wholesalePriceCents",
              p.cost_price_cents AS "costPriceCents",
              p.reorder_level AS "reorderLevel",
              p.is_active AS "isActive",
              p.created_at AS "createdAt"
         FROM products p WHERE p.id = $1`,
      [id],
    );
    if (!product) throw ApiError.notFound('Product');

    const stock = await queryMany(
      `SELECT i.warehouse_id AS "warehouseId", w.name AS "warehouseName", w.code AS "warehouseCode",
              i.quantity_on_hand AS "quantityOnHand",
              i.quantity_reserved AS "quantityReserved",
              (i.quantity_on_hand - i.quantity_reserved) AS "quantityAvailable"
         FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id
        WHERE i.product_id = $1 ORDER BY w.name`,
      [id],
    );
    res.json({ data: { ...product, stock } });
  }),
);

productRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const body = parseBody(productSchema, req);
    const product = await queryOne(
      `INSERT INTO products
         (sku, name, description, hsn_code, gst_rate_percent, unit_price_cents,
          wholesale_price_cents, cost_price_cents, reorder_level, is_active)
       VALUES (upper($1), $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, sku, name, description,
                 hsn_code AS "hsnCode",
                 gst_rate_percent::double precision AS "gstRatePercent",
                 unit_price_cents AS "unitPriceCents",
                 wholesale_price_cents AS "wholesalePriceCents",
                 cost_price_cents AS "costPriceCents",
                 reorder_level AS "reorderLevel", is_active AS "isActive",
                 created_at AS "createdAt"`,
      [body.sku, body.name, body.description, body.hsnCode, body.gstRatePercent,
       body.unitPriceCents, body.wholesalePriceCents, body.costPriceCents,
       body.reorderLevel, body.isActive],
    );
    res.status(201).json({ data: product });
  }),
);

productRouter.patch(
  '/:id',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const body = parseBody(productUpdateSchema, req);
    if (Object.keys(body).length === 0) throw ApiError.badRequest('No fields to update');

    const product = await queryOne(
      `UPDATE products SET
          sku = COALESCE(upper($2), sku),
          name = COALESCE($3, name),
          description = COALESCE($4, description),
          hsn_code = COALESCE($5, hsn_code),
          gst_rate_percent = COALESCE($6, gst_rate_percent),
          unit_price_cents = COALESCE($7, unit_price_cents),
          wholesale_price_cents = COALESCE($8, wholesale_price_cents),
          cost_price_cents = COALESCE($9, cost_price_cents),
          reorder_level = COALESCE($10, reorder_level),
          is_active = COALESCE($11, is_active)
        WHERE id = $1
        RETURNING id, sku, name, description,
                  hsn_code AS "hsnCode",
                  gst_rate_percent::double precision AS "gstRatePercent",
                  unit_price_cents AS "unitPriceCents",
                  wholesale_price_cents AS "wholesalePriceCents",
                  cost_price_cents AS "costPriceCents",
                  reorder_level AS "reorderLevel", is_active AS "isActive"`,
      [id, body.sku ?? null, body.name ?? null, body.description ?? null,
       body.hsnCode ?? null, body.gstRatePercent ?? null,
       body.unitPriceCents ?? null, body.wholesalePriceCents ?? null,
       body.costPriceCents ?? null, body.reorderLevel ?? null, body.isActive ?? null],
    );
    if (!product) throw ApiError.notFound('Product');
    res.json({ data: product });
  }),
);

// ---------------------------------------------------------------------------
// Warehouses
// ---------------------------------------------------------------------------
export const warehouseRouter = Router();

warehouseRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const rows = await queryMany(
      `SELECT w.id, w.code, w.name, w.address, w.is_active AS "isActive", w.created_at AS "createdAt",
              COALESCE(COUNT(DISTINCT i.product_id), 0)::int AS "skuCount",
              COALESCE(SUM(i.quantity_on_hand), 0)::bigint AS "unitsOnHand",
              COALESCE(SUM(i.quantity_on_hand - i.quantity_reserved), 0)::bigint AS "unitsAvailable",
              COALESCE(SUM(i.quantity_on_hand * p.cost_price_cents), 0)::bigint AS "inventoryValueCents"
         FROM warehouses w
         LEFT JOIN inventory i ON i.warehouse_id = w.id
         LEFT JOIN products p ON p.id = i.product_id
        GROUP BY w.id
        ORDER BY w.name`,
    );
    res.json({ data: rows });
  }),
);

warehouseRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const body = parseBody(warehouseSchema, req);
    const warehouse = await queryOne(
      `INSERT INTO warehouses (code, name, address, is_active)
       VALUES (upper($1), $2, $3, $4)
       RETURNING id, code, name, address, is_active AS "isActive", created_at AS "createdAt"`,
      [body.code, body.name, body.address, body.isActive],
    );
    res.status(201).json({ data: warehouse });
  }),
);

warehouseRouter.patch(
  '/:id',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const body = parseBody(warehouseSchema.partial(), req);
    const warehouse = await queryOne(
      `UPDATE warehouses SET
          code = COALESCE(upper($2), code),
          name = COALESCE($3, name),
          address = COALESCE($4, address),
          is_active = COALESCE($5, is_active)
        WHERE id = $1
        RETURNING id, code, name, address, is_active AS "isActive", created_at AS "createdAt"`,
      [id, body.code ?? null, body.name ?? null, body.address ?? null, body.isActive ?? null],
    );
    if (!warehouse) throw ApiError.notFound('Warehouse');
    res.json({ data: warehouse });
  }),
);

// ---------------------------------------------------------------------------
// Customers (lightweight CRM -- created inline by orders when needed)
// ---------------------------------------------------------------------------
export const customerRouter = Router();

customerRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : null;
    const rows = await queryMany(
      `SELECT c.id, c.name, c.email, c.phone,
              c.gstin, c.shipping_address AS "shippingAddress",
              c.credit_limit_cents AS "creditLimitCents",
              c.created_at AS "createdAt",
              COUNT(o.id)::int AS "orderCount",
              COALESCE(SUM(o.total_cents) FILTER (WHERE o.status IN ('PAID','FULFILLED')), 0)::bigint AS "lifetimeValueCents"
         FROM customers c
         LEFT JOIN orders o ON o.customer_id = c.id
        WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.email ILIKE '%' || $1 || '%')
        GROUP BY c.id ORDER BY c.name LIMIT 500`,
      [search],
    );
    res.json({ data: rows });
  }),
);

const customerSchema = z.object({
  name: z.string().min(1).max(160),
  email: z.string().email().max(255),
  phone: z.string().max(40).default(''),
  gstin: z.string().max(20).default(''),
  shippingAddress: z.string().max(500).default(''),
  creditLimitCents: z.number().int().min(0).default(0),
});

customerRouter.post(
  '/',
  requireAuth,
  requireRole('ADMIN', 'MANAGER', 'STAFF'),
  asyncHandler(async (req, res) => {
    const body = parseBody(customerSchema, req);
    const customer = await queryOne(
      `INSERT INTO customers (name, email, phone, gstin, shipping_address, credit_limit_cents)
       VALUES ($1, lower($2), $3, upper($4), $5, $6)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         phone = EXCLUDED.phone,
         gstin = EXCLUDED.gstin,
         shipping_address = EXCLUDED.shipping_address,
         credit_limit_cents = EXCLUDED.credit_limit_cents
       RETURNING id, name, email, phone, gstin,
                 shipping_address AS "shippingAddress",
                 credit_limit_cents AS "creditLimitCents"`,
      [body.name, body.email, body.phone, body.gstin, body.shippingAddress, body.creditLimitCents],
    );
    res.status(201).json({ data: customer });
  }),
);

customerRouter.get(
  '/:id/orders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseIdParam(req);
    const orders = await queryMany(
      `SELECT id, order_number AS "orderNumber", status, total_cents AS "totalCents",
              created_at AS "createdAt"
         FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [id],
    );
    res.json({ data: orders });
  }),
);

// Kept for completeness: a product with history is never hard deleted.
export const inventoryGuard = async (productId: number): Promise<void> => {
  const row = await queryOne<{ units: number }>(
    'SELECT COALESCE(SUM(quantity_on_hand),0)::int AS units FROM inventory WHERE product_id = $1',
    [productId],
  );
  if ((row?.units ?? 0) > 0) {
    throw ApiError.conflict('Cannot deactivate a product that still holds stock');
  }
};

export { query };
