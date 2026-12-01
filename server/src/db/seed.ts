/**
 * Demo data seeder.
 *
 * The seeder is deterministic (seeded PRNG) so screenshots and tests are
 * reproducible across machines. It TRUNCATES the domain tables: run it only
 * against a development database.
 */
import bcrypt from 'bcryptjs';
import type pg from 'pg';
import { pool, transaction } from './pool.js';
import { runMigrations } from './migrate.js';
import { logger } from '../lib/logger.js';

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);
const pick = <T>(items: T[]): T => items[Math.floor(rand() * items.length)]!;
const between = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
const daysAgo = (days: number, hours = 0) =>
  new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);

const PRODUCTS = [
  { sku: 'LAP-14P', name: 'ProBook 14" Laptop', price: 129_900, cost: 98_000, reorder: 25 },
  { sku: 'LAP-16X', name: 'ProBook 16" Creator', price: 189_900, cost: 141_000, reorder: 15 },
  { sku: 'MON-27Q', name: '27" QHD Monitor', price: 44_900, cost: 31_500, reorder: 30 },
  { sku: 'MON-34W', name: '34" Ultrawide Monitor', price: 79_900, cost: 58_000, reorder: 12 },
  { sku: 'KBD-MX3', name: 'MX Mechanical Keyboard', price: 14_900, cost: 8_700, reorder: 60 },
  { sku: 'MSE-ERG', name: 'Ergonomic Wireless Mouse', price: 8_900, cost: 4_900, reorder: 80 },
  { sku: 'HDS-NC7', name: 'NoiseCancelling Headphones', price: 29_900, cost: 18_400, reorder: 40 },
  { sku: 'DOC-USBC', name: 'USB-C Docking Station', price: 24_900, cost: 15_200, reorder: 35 },
  { sku: 'CAM-4K', name: '4K Streaming Webcam', price: 12_900, cost: 7_100, reorder: 50 },
  { sku: 'SSD-2TB', name: '2TB NVMe SSD', price: 19_900, cost: 13_000, reorder: 45 },
  { sku: 'CHR-ERG', name: 'Ergonomic Office Chair', price: 39_900, cost: 24_500, reorder: 20 },
  { sku: 'DSK-STD', name: 'Standing Desk 140cm', price: 54_900, cost: 36_000, reorder: 10 },
];

const WAREHOUSES = [
  { code: 'WH-CENTRAL', name: 'Central Distribution Center', address: '1400 Commerce St, Dallas, TX' },
  { code: 'WH-EAST', name: 'East Coast Hub', address: '88 Harbor Way, Newark, NJ' },
  { code: 'WH-WEST', name: 'West Coast Fulfillment', address: '2120 Truckee Ln, Reno, NV' },
];

const CUSTOMERS = [
  { name: 'Acme Studios', email: 'ops@acmestudios.com', phone: '+1 415 555 0134' },
  { name: 'Northwind Labs', email: 'purchasing@northwindlabs.io', phone: '+1 206 555 0198' },
  { name: 'Brightline Media', email: 'hello@brightlinemedia.tv', phone: '+1 312 555 0171' },
  { name: 'Cobalt Analytics', email: 'finance@cobalt-analytics.com', phone: '+1 617 555 0142' },
  { name: 'Foundry & Co.', email: 'orders@foundryandco.com', phone: '+1 512 555 0166' },
  { name: 'Lumen Robotics', email: 'supply@lumenrobotics.ai', phone: '+1 408 555 0121' },
  { name: 'Harborline Logistics', email: 'accounts@harborline.co', phone: '+1 843 555 0110' },
  { name: 'Juniper Health', email: 'it@juniperhealth.org', phone: '+1 919 555 0155' },
];

const USERS = [
  { email: 'admin@stockpilot.dev', password: 'Admin123!', name: 'Avery Stone', role: 'ADMIN' },
  { email: 'manager@stockpilot.dev', password: 'Manager123!', name: 'Priya Raman', role: 'MANAGER' },
  { email: 'staff@stockpilot.dev', password: 'Staff123!', name: 'Diego Alvarez', role: 'STAFF' },
  { email: 'viewer@stockpilot.dev', password: 'Viewer123!', name: 'Sam Okafor', role: 'VIEWER' },
];

async function insertMovement(
  client: pg.PoolClient,
  args: {
    productId: number; warehouseId: number; type: string; qty: number; reserved?: number;
    refType: string; refId: number | null; note?: string; userId: number | null; at: Date;
  },
) {
  await client.query(
    `INSERT INTO inventory_movements
       (product_id, warehouse_id, type, quantity_delta, reserved_delta,
        reference_type, reference_id, note, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [args.productId, args.warehouseId, args.type, args.qty, args.reserved ?? 0,
     args.refType, args.refId, args.note ?? '', args.userId, args.at],
  );
}

async function seed() {
  await runMigrations();

  await transaction(async (client) => {
    await client.query(`
      TRUNCATE refunds, payments, inventory_reservations, order_status_history, order_items,
               orders, stock_transfer_items, stock_transfers, inventory_movements, inventory,
               customers, products, warehouses, idempotency_keys, users
      RESTART IDENTITY CASCADE
    `);

    // --- users -------------------------------------------------------------
    const userIds: Record<string, number> = {};
    for (const user of USERS) {
      const hash = await bcrypt.hash(user.password, 10);
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO users (email, password_hash, full_name, role)
         VALUES ($1,$2,$3,$4) RETURNING id`,
        [user.email, hash, user.name, user.role],
      );
      userIds[user.role] = rows[0]!.id;
    }
    const adminId = userIds.ADMIN!;
    const managerId = userIds.MANAGER!;
    const staffId = userIds.STAFF!;

    // --- warehouses --------------------------------------------------------
    const warehouseIds: number[] = [];
    for (const warehouse of WAREHOUSES) {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO warehouses (code, name, address) VALUES ($1,$2,$3) RETURNING id`,
        [warehouse.code, warehouse.name, warehouse.address],
      );
      warehouseIds.push(rows[0]!.id);
    }

    // --- products ----------------------------------------------------------
    const productIds: number[] = [];
    for (const product of PRODUCTS) {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO products (sku, name, description, unit_price_cents, cost_price_cents, reorder_level)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [product.sku, product.name, `Demo catalogue item ${product.sku}`,
         product.price, product.cost, product.reorder],
      );
      productIds.push(rows[0]!.id);
    }

    // --- opening stock -----------------------------------------------------
    const opening = new Map<string, number>(); // `${productId}:${warehouseId}` -> qty
    for (const [pIndex, productId] of productIds.entries()) {
      for (const [wIndex, warehouseId] of warehouseIds.entries()) {
        // Healthy opening stock; a few SKUs are squeezed at the end of the
        // seed so the low-stock analytics have something to report.
        const qty = between(140, 420) + (pIndex + wIndex) * 3;
        opening.set(`${productId}:${warehouseId}`, qty);
        await client.query(
          `INSERT INTO inventory (product_id, warehouse_id, quantity_on_hand)
           VALUES ($1,$2,$3)`,
          [productId, warehouseId, qty],
        );
        await insertMovement(client, {
          productId, warehouseId, type: 'RECEIPT', qty,
          refType: 'OPENING_STOCK', refId: null,
          note: 'Opening balance', userId: adminId, at: daysAgo(60),
        });
      }
    }

    // --- customers ---------------------------------------------------------
    const customerIds: number[] = [];
    for (const customer of CUSTOMERS) {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO customers (name, email, phone) VALUES ($1,$2,$3) RETURNING id`,
        [customer.name, customer.email, customer.phone],
      );
      customerIds.push(rows[0]!.id);
    }

    // --- orders ------------------------------------------------------------
    const statusPlan: Array<'PENDING_PAYMENT' | 'PAID' | 'FULFILLED' | 'CANCELLED' | 'REFUNDED'> = [
      ...Array<'FULFILLED'>(24).fill('FULFILLED'),
      ...Array<'PAID'>(5).fill('PAID'),
      ...Array<'PENDING_PAYMENT'>(4).fill('PENDING_PAYMENT'),
      ...Array<'CANCELLED'>(4).fill('CANCELLED'),
      ...Array<'REFUNDED'>(3).fill('REFUNDED'),
    ];

    for (const status of statusPlan) {
      const createdAt = daysAgo(between(0, 44), between(0, 23));
      const warehouseId = pick(warehouseIds);
      const customerId = pick(customerIds);
      const lineCount = between(1, 3);
      const chosen = [...productIds].sort(() => rand() - 0.5).slice(0, lineCount);

      const lines = chosen.map((productId) => {
        const product = PRODUCTS[productIds.indexOf(productId)]!;
        const quantity = between(1, 4);
        return { productId, quantity, unitPriceCents: product.price, lineTotalCents: product.price * quantity };
      });
      const subtotal = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
      const { rows: numberRows } = await client.query<{ n: string }>(
        `SELECT 'SO-' || lpad(nextval('order_number_seq')::text, 6, '0') AS n`,
      );
      const orderNumber = numberRows[0]!.n;

      const { rows: orderRows } = await client.query<{ id: number }>(
        `INSERT INTO orders
           (order_number, customer_id, warehouse_id, status, subtotal_cents, total_cents,
            created_at, created_by, paid_at, fulfilled_at, cancelled_at)
         VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [orderNumber, customerId, warehouseId, status, subtotal, createdAt,
         status === 'PENDING_PAYMENT' ? staffId : managerId,
         ['PAID', 'FULFILLED', 'REFUNDED'].includes(status) ? createdAt : null,
         status === 'FULFILLED' ? createdAt : null,
         ['CANCELLED', 'REFUNDED'].includes(status) ? createdAt : null],
      );
      const orderId = orderRows[0]!.id;

      for (const line of lines) {
        const { rows: itemRows } = await client.query<{ id: number }>(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, line_total_cents)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [orderId, line.productId, line.quantity, line.unitPriceCents, line.lineTotalCents],
        );
        const itemId = itemRows[0]!.id;

        if (status === 'FULFILLED') {
          await client.query(
            `UPDATE inventory SET quantity_on_hand = quantity_on_hand - $3
              WHERE product_id = $1 AND warehouse_id = $2`,
            [line.productId, warehouseId, line.quantity],
          );
          await insertMovement(client, {
            productId: line.productId, warehouseId, type: 'SALE', qty: -line.quantity,
            refType: 'ORDER', refId: orderId, note: `Order ${orderNumber} fulfilled`,
            userId: managerId, at: createdAt,
          });
        } else if (status === 'PAID' || status === 'PENDING_PAYMENT') {
          await client.query(
            `UPDATE inventory SET quantity_reserved = quantity_reserved + $3
              WHERE product_id = $1 AND warehouse_id = $2`,
            [line.productId, warehouseId, line.quantity],
          );
          await client.query(
            `INSERT INTO inventory_reservations
               (order_id, order_item_id, product_id, warehouse_id, quantity, status, expires_at, created_at)
             VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7)`,
            [orderId, itemId, line.productId, warehouseId, line.quantity,
             new Date(Date.now() + 30 * 60_000), createdAt],
          );
          await insertMovement(client, {
            productId: line.productId, warehouseId, type: 'RESERVATION', qty: 0,
            reserved: line.quantity, refType: 'ORDER', refId: orderId,
            note: `Reserved for ${orderNumber}`, userId: staffId, at: createdAt,
          });
        } else {
          // Cancelled / refunded: stock was reserved then released.
          await insertMovement(client, {
            productId: line.productId, warehouseId, type: 'RELEASE', qty: 0,
            reserved: 0, refType: 'ORDER', refId: orderId,
            note: `Order ${orderNumber} ${status.toLowerCase()}`, userId: managerId, at: createdAt,
          });
        }
      }

      await client.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by, created_at)
         VALUES ($1, NULL, 'PENDING_PAYMENT', 'Order placed', $2, $3)`,
        [orderId, staffId, createdAt],
      );
      if (status === 'PAID') {
        await client.query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by, created_at)
           VALUES ($1, 'PENDING_PAYMENT', 'PAID', 'Payment captured', $2, $3)`,
          [orderId, managerId, createdAt],
        );
      }
      if (status === 'FULFILLED') {
        await client.query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by, created_at)
           VALUES ($1, 'PENDING_PAYMENT', 'PAID', 'Payment captured', $2, $3),
                  ($1, 'PAID', 'FULFILLED', 'Order fulfilled', $2, $3)`,
          [orderId, managerId, createdAt],
        );
      }
      if (status === 'CANCELLED' || status === 'REFUNDED') {
        await client.query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by, created_at)
           VALUES ($1, 'PENDING_PAYMENT', $2, 'Customer request', $3, $4)`,
          [orderId, status, managerId, createdAt],
        );
      }

      if (['PAID', 'FULFILLED', 'REFUNDED'].includes(status)) {
        const { rows: paymentRows } = await client.query<{ id: number }>(
          `INSERT INTO payments (order_id, amount_cents, method, status, transaction_ref, created_at)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [orderId, subtotal, pick(['CARD', 'BANK_TRANSFER', 'WALLET']),
           status === 'REFUNDED' ? 'REFUNDED' : 'SUCCEEDED',
           `SIM-${orderNumber}`, createdAt],
        );
        if (status === 'REFUNDED') {
          await client.query(
            `INSERT INTO refunds (order_id, payment_id, amount_cents, reason, status, processed_by, created_at)
             VALUES ($1,$2,$3,'Customer cancellation','COMPLETED',$4,$5)`,
            [orderId, paymentRows[0]!.id, subtotal, managerId, createdAt],
          );
        }
      }
    }

    // --- transfers ---------------------------------------------------------
    const transferPlans: Array<{ status: 'COMPLETED' | 'IN_TRANSIT' | 'CANCELLED'; from: number; to: number }> = [
      { status: 'COMPLETED', from: 0, to: 1 },
      { status: 'COMPLETED', from: 0, to: 2 },
      { status: 'IN_TRANSIT', from: 1, to: 2 },
      { status: 'CANCELLED', from: 2, to: 1 },
    ];
    for (const plan of transferPlans) {
      const fromWarehouseId = warehouseIds[plan.from]!;
      const toWarehouseId = warehouseIds[plan.to]!;
      const items = [...productIds].sort(() => rand() - 0.5).slice(0, between(1, 3)).map((productId) => ({
        productId,
        quantity: between(5, 25),
      }));
      const { rows: numberRows } = await client.query<{ n: string }>(
        `SELECT 'TR-' || lpad(nextval('transfer_number_seq')::text, 6, '0') AS n`,
      );
      const transferNumber = numberRows[0]!.n;
      const createdAt = daysAgo(between(1, 20));

      const { rows: transferRows } = await client.query<{ id: number }>(
        `INSERT INTO stock_transfers
           (transfer_number, from_warehouse_id, to_warehouse_id, status, note, created_by,
            created_at, completed_at, cancelled_at)
         VALUES ($1,$2,$3,$4,'Scheduled replenishment',$5,$6,$7,$8) RETURNING id`,
        [transferNumber, fromWarehouseId, toWarehouseId, plan.status, managerId, createdAt,
         plan.status === 'COMPLETED' ? createdAt : null,
         plan.status === 'CANCELLED' ? createdAt : null],
      );
      const transferId = transferRows[0]!.id;

      for (const item of items) {
        await client.query(
          'INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES ($1,$2,$3)',
          [transferId, item.productId, item.quantity],
        );
        if (plan.status === 'CANCELLED') continue; // stock never left
        await client.query(
          `UPDATE inventory SET quantity_on_hand = quantity_on_hand - $3
            WHERE product_id = $1 AND warehouse_id = $2`,
          [item.productId, fromWarehouseId, item.quantity],
        );
        await insertMovement(client, {
          productId: item.productId, warehouseId: fromWarehouseId, type: 'TRANSFER_OUT',
          qty: -item.quantity, refType: 'TRANSFER', refId: transferId,
          note: `Transfer ${transferNumber} dispatched`, userId: managerId, at: createdAt,
        });
        if (plan.status === 'COMPLETED') {
          await client.query(
            `UPDATE inventory SET quantity_on_hand = quantity_on_hand + $3
              WHERE product_id = $1 AND warehouse_id = $2`,
            [item.productId, toWarehouseId, item.quantity],
          );
          await insertMovement(client, {
            productId: item.productId, warehouseId: toWarehouseId, type: 'TRANSFER_IN',
            qty: item.quantity, refType: 'TRANSFER', refId: transferId,
            note: `Transfer ${transferNumber} received`, userId: managerId, at: createdAt,
          });
        }
      }
    }

    // --- low stock signal --------------------------------------------------
    // Drain two fast-moving SKUs down to (almost) their reservations so the
    // low-stock analytics and reorder alerts have real data to show.
    for (const productIndex of [4, 8]) {
      const productId = productIds[productIndex]!;
      for (const warehouseId of warehouseIds) {
        const { rows } = await client.query<{ onHand: number; reserved: number }>(
          `SELECT quantity_on_hand AS "onHand", quantity_reserved AS "reserved"
             FROM inventory WHERE product_id = $1 AND warehouse_id = $2 FOR UPDATE`,
          [productId, warehouseId],
        );
        const current = rows[0];
        if (!current) continue;
        const target = current.reserved + between(0, 3);
        if (target === current.onHand) continue;
        await client.query(
          `UPDATE inventory SET quantity_on_hand = $3 WHERE product_id = $1 AND warehouse_id = $2`,
          [productId, warehouseId, target],
        );
        await insertMovement(client, {
          productId, warehouseId, type: 'ADJUSTMENT', qty: target - current.onHand,
          refType: 'CYCLE_COUNT', refId: null,
          note: 'Cycle count adjustment', userId: managerId, at: daysAgo(0, 2),
        });
      }
    }

    logger.info('Seed complete', {
      users: USERS.length,
      products: PRODUCTS.length,
      warehouses: WAREHOUSES.length,
      orders: statusPlan.length,
      transfers: transferPlans.length,
    });
    logger.info('Demo login: admin@stockpilot.dev / Admin123!');
  });
}

seed()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (error) => {
    logger.error('Seeding failed', { error: error instanceof Error ? error.message : String(error) });
    await pool.end().catch(() => undefined);
    process.exit(1);
  });

