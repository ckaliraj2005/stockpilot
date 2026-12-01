import type pg from 'pg';
import { InsufficientStockError, type StockShortage } from '../lib/errors.js';

export interface StockLine {
  productId: number;
  quantity: number;
}

export interface LockedStock {
  id: number;
  productId: number;
  quantityOnHand: number;
  quantityReserved: number;
}

export interface MovementInput {
  productId: number;
  warehouseId: number;
  type:
    | 'RECEIPT' | 'ADJUSTMENT' | 'SALE' | 'RESERVATION'
    | 'RELEASE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'RETURN';
  quantityDelta: number;
  reservedDelta: number;
  referenceType: string;
  referenceId: number | null;
  note?: string;
  createdBy: number | null;
}

/** Insert an immutable stock ledger entry. */
export async function recordMovement(
  client: pg.PoolClient,
  movement: MovementInput,
): Promise<void> {
  await client.query(
    `INSERT INTO inventory_movements
       (product_id, warehouse_id, type, quantity_delta, reserved_delta,
        reference_type, reference_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      movement.productId,
      movement.warehouseId,
      movement.type,
      movement.quantityDelta,
      movement.reservedDelta,
      movement.referenceType,
      movement.referenceId,
      movement.note ?? '',
      movement.createdBy,
    ],
  );
}

/**
 * Locks inventory rows for a set of products in one warehouse.
 *
 * Rows are locked in ascending product_id order -- a global order that every
 * writer respects, which is what prevents deadlocks when two orders contain
 * the same products in different sequence.
 */
export async function lockStock(
  client: pg.PoolClient,
  warehouseId: number,
  productIds: number[],
): Promise<Map<number, LockedStock>> {
  const sorted = [...new Set(productIds)].sort((a, b) => a - b);
  if (sorted.length === 0) return new Map();

  // Make sure a row exists for every product/warehouse pair before locking.
  await client.query(
    `INSERT INTO inventory (product_id, warehouse_id)
     SELECT product_id, $2::bigint FROM unnest($1::bigint[]) AS product_id
     ON CONFLICT (product_id, warehouse_id) DO NOTHING`,
    [sorted, warehouseId],
  );

  const { rows } = await client.query<LockedStock>(
    `SELECT id, product_id AS "productId",
            quantity_on_hand AS "quantityOnHand",
            quantity_reserved AS "quantityReserved"
       FROM inventory
      WHERE warehouse_id = $1 AND product_id = ANY($2::bigint[])
      ORDER BY product_id
      FOR UPDATE`,
    [warehouseId, sorted],
  );

  return new Map(rows.map((row) => [row.productId, row]));
}

function available(row: LockedStock | undefined): number {
  if (!row) return 0;
  return row.quantityOnHand - row.quantityReserved;
}

/** Throws InsufficientStockError listing every shortage found. */
export function assertAvailability(
  locked: Map<number, LockedStock>,
  lines: StockLine[],
  meta: Map<number, { sku: string; name: string }>,
  warehouseId: number,
): void {
  const shortages: StockShortage[] = [];
  for (const line of lines) {
    const row = locked.get(line.productId);
    const free = available(row);
    if (free < line.quantity) {
      const info = meta.get(line.productId);
      shortages.push({
        productId: line.productId,
        sku: info?.sku ?? 'unknown',
        productName: info?.name ?? 'unknown',
        warehouseId,
        requested: line.quantity,
        available: free,
      });
    }
  }
  if (shortages.length > 0) throw new InsufficientStockError(shortages);
}

/** Increase the reserved counter (stock stays on hand, but is committed). */
export async function addReserved(
  client: pg.PoolClient,
  warehouseId: number,
  lines: StockLine[],
): Promise<void> {
  if (lines.length === 0) return;
  await client.query(
    `UPDATE inventory i
        SET quantity_reserved = i.quantity_reserved + v.quantity
       FROM (SELECT unnest($1::bigint[]) AS product_id,
                    unnest($2::int[])    AS quantity) v
      WHERE i.warehouse_id = $3 AND i.product_id = v.product_id`,
    [lines.map((l) => l.productId), lines.map((l) => l.quantity), warehouseId],
  );
}

/** Decrease the reserved counter without touching on-hand stock. */
export async function subtractReserved(
  client: pg.PoolClient,
  warehouseId: number,
  lines: StockLine[],
): Promise<void> {
  if (lines.length === 0) return;
  await client.query(
    `UPDATE inventory i
        SET quantity_reserved = i.quantity_reserved - v.quantity
       FROM (SELECT unnest($1::bigint[]) AS product_id,
                    unnest($2::int[])    AS quantity) v
      WHERE i.warehouse_id = $3 AND i.product_id = v.product_id`,
    [lines.map((l) => l.productId), lines.map((l) => l.quantity), warehouseId],
  );
}

/** Apply a signed change to on-hand stock. */
export async function applyOnHandDelta(
  client: pg.PoolClient,
  warehouseId: number,
  lines: Array<StockLine & { delta: number }>,
): Promise<void> {
  if (lines.length === 0) return;
  await client.query(
    `UPDATE inventory i
        SET quantity_on_hand = i.quantity_on_hand + v.delta
       FROM (SELECT unnest($1::bigint[]) AS product_id,
                    unnest($2::bigint[]) AS delta) v
      WHERE i.warehouse_id = $3 AND i.product_id = v.product_id`,
    [lines.map((l) => l.productId), lines.map((l) => l.delta), warehouseId],
  );
}
