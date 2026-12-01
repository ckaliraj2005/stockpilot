import './setup.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  orderPayload,
  setupDatabase,
  startServer,
  stockOf,
  stopServer,
  type Fixtures,
  type TestClient,
} from './helpers.js';

let api: TestClient;
let f: Fixtures;

before(async () => {
  api = await startServer();
  f = await setupDatabase(api);
});

after(async () => {
  await stopServer();
});

const key = () => randomUUID();

describe('inventory adjustments', () => {
  it('receives stock and records a movement', async () => {
    const before = await stockOf(f.warehouseBId, f.productBId);
    const response = await api.post(
      '/api/inventory/adjustments',
      {
        productId: f.productBId,
        warehouseId: f.warehouseBId,
        quantityDelta: 25,
        type: 'RECEIPT',
        note: 'Supplier delivery',
      },
      f.staffToken,
    );
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.data.quantityOnHand, before.onHand + 25);

    const movements = await api.get(
      `/api/inventory/movements?productId=${f.productBId}&warehouseId=${f.warehouseBId}&limit=1`,
      f.staffToken,
    );
    assert.equal(movements.body.data[0].type, 'RECEIPT');
    assert.equal(movements.body.data[0].quantityDelta, 25);
  });

  it('refuses adjustments that would uncover reserved stock', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productId, quantity: 6 }] }),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    assert.equal(created.status, 201);
    const before = await stockOf(f.warehouseId, f.productId);

    const response = await api.post(
      '/api/inventory/adjustments',
      {
        productId: f.productId,
        warehouseId: f.warehouseId,
        quantityDelta: -(before.onHand - 1),
        note: 'Bad cycle count',
      },
      f.managerToken,
    );
    assert.equal(response.status, 409);
    assert.match(response.body.error.message, /reserved/i);
  });
});

describe('warehouse transfers', () => {
  it('moves stock between warehouses atomically through in-transit state', async () => {
    const sourceBefore = await stockOf(f.warehouseBId, f.productBId);
    const destBefore = await stockOf(f.warehouseId, f.productBId);

    const created = await api.post(
      '/api/transfers',
      {
        fromWarehouseId: f.warehouseBId,
        toWarehouseId: f.warehouseId,
        items: [{ productId: f.productBId, quantity: 15 }],
        note: 'Rebalance stock',
      },
      f.staffToken,
    );
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const transferId = created.body.data.id;
    assert.equal(created.body.data.status, 'IN_TRANSIT');

    // Dispatched: gone from source, not yet available at destination.
    assert.equal((await stockOf(f.warehouseBId, f.productBId)).onHand, sourceBefore.onHand - 15);
    assert.equal((await stockOf(f.warehouseId, f.productBId)).onHand, destBefore.onHand);

    const completed = await api.post(`/api/transfers/${transferId}/complete`, {}, f.staffToken);
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.data.status, 'COMPLETED');
    assert.equal((await stockOf(f.warehouseId, f.productBId)).onHand, destBefore.onHand + 15);

    // Completing twice must not double-credit.
    const again = await api.post(`/api/transfers/${transferId}/complete`, {}, f.staffToken);
    assert.equal(again.status, 409);

    const detail = await api.get(`/api/transfers/${transferId}`, f.staffToken);
    assert.equal(detail.body.data.items[0].quantity, 15);
  });

  it('returns goods to the source when an in-transit transfer is cancelled', async () => {
    const sourceBefore = await stockOf(f.warehouseBId, f.productBId);
    const created = await api.post(
      '/api/transfers',
      {
        fromWarehouseId: f.warehouseBId,
        toWarehouseId: f.warehouseId,
        items: [{ productId: f.productBId, quantity: 5 }],
      },
      f.managerToken,
    );
    assert.equal(created.status, 201);
    const transferId = created.body.data.id;
    assert.equal((await stockOf(f.warehouseBId, f.productBId)).onHand, sourceBefore.onHand - 5);

    const cancelled = await api.post(`/api/transfers/${transferId}/cancel`, {}, f.managerToken);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.status, 'CANCELLED');
    assert.equal((await stockOf(f.warehouseBId, f.productBId)).onHand, sourceBefore.onHand);
  });

  it('cannot transfer units that are reserved for orders', async () => {
    const stock = await stockOf(f.warehouseId, f.productId);
    const reservedOnly = 10; // entire stock of product A in warehouse A
    assert.equal(stock.onHand, reservedOnly);

    const created = await api.post(
      '/api/transfers',
      {
        fromWarehouseId: f.warehouseId,
        toWarehouseId: f.warehouseBId,
        items: [{ productId: f.productId, quantity: 10 }],
      },
      f.staffToken,
    );
    assert.equal(created.status, 409);
    assert.equal(created.body.error.code, 'INSUFFICIENT_STOCK');
    assert.equal(created.body.error.details.shortages[0].available, 4);
  });

  it('rejects transfers between the same warehouse', async () => {
    const response = await api.post(
      '/api/transfers',
      {
        fromWarehouseId: f.warehouseId,
        toWarehouseId: f.warehouseId,
        items: [{ productId: f.productBId, quantity: 1 }],
      },
      f.staffToken,
    );
    assert.equal(response.status, 400);
  });
});

describe('analytics', () => {
  it('reports inventory and sales aggregates', async () => {
    const summary = await api.get('/api/analytics/summary?days=30', f.viewerToken);
    assert.equal(summary.status, 200);
    assert.equal(typeof summary.body.data.revenueCents, 'number');
    assert.ok(summary.body.data.unitsOnHand > 0);

    const trend = await api.get('/api/analytics/sales-trend?days=7', f.viewerToken);
    assert.equal(trend.body.data.length, 8);

    const warehouses = await api.get('/api/analytics/inventory-by-warehouse', f.viewerToken);
    assert.equal(warehouses.body.data.length, 2);

    const lowStock = await api.get('/api/analytics/low-stock', f.viewerToken);
    assert.ok(Array.isArray(lowStock.body.data));
  });
});

