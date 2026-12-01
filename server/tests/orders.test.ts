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

describe('order creation & stock reservation', () => {
  it('requires authentication', async () => {
    const response = await api.post('/api/orders', orderPayload(f), undefined, {
      'Idempotency-Key': key(),
    });
    assert.equal(response.status, 401);
  });

  it('creates an order, prices it server-side and reserves stock', async () => {
    const idempotencyKey = key();
    const response = await api.post('/api/orders', orderPayload(f, {
      items: [
        { productId: f.productId, quantity: 2 },
        { productId: f.productBId, quantity: 3 },
      ],
      // A client-supplied price must be ignored.
      unitPriceCents: 1,
    }), f.staffToken, { 'Idempotency-Key': idempotencyKey });

    assert.equal(response.status, 201, JSON.stringify(response.body));
    const order = response.body.data;
    assert.equal(order.status, 'PENDING_PAYMENT');
    assert.equal(order.subtotalCents, 2 * 2500 + 3 * 1000);
    assert.equal(order.items.length, 2);

    const stock = await stockOf(f.warehouseId, f.productId);
    assert.deepEqual(stock, { onHand: 10, reserved: 2 });
  });

  it('replays the response for a repeated Idempotency-Key', async () => {
    const idempotencyKey = key();
    const first = await api.post('/api/orders', orderPayload(f), f.staffToken, {
      'Idempotency-Key': idempotencyKey,
    });
    const second = await api.post('/api/orders', orderPayload(f), f.staffToken, {
      'Idempotency-Key': idempotencyKey,
    });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.body.data.id, first.body.data.id);
    assert.equal(second.headers.get('idempotency-replayed'), 'true');

    const { queryOne } = await import('../src/db/pool.js');
    const count = await queryOne<{ count: number }>(
      'SELECT count(*)::int AS count FROM orders WHERE idempotency_key = $1',
      [idempotencyKey],
    );
    assert.equal(count!.count, 1);
  });

  it('rejects reusing a key with a different payload', async () => {
    const idempotencyKey = key();
    await api.post('/api/orders', orderPayload(f), f.staffToken, {
      'Idempotency-Key': idempotencyKey,
    });
    const changed = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productBId, quantity: 2 }] }),
      f.staffToken,
      { 'Idempotency-Key': idempotencyKey },
    );
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error.code, 'IDEMPOTENCY_CONFLICT');
  });

  it('requires an Idempotency-Key', async () => {
    const response = await api.post('/api/orders', orderPayload(f), f.staffToken);
    assert.equal(response.status, 400);
    assert.match(response.body.error.message, /Idempotency-Key/);
  });

  it('handles concurrent duplicate submissions (double-click) exactly once', async () => {
    const idempotencyKey = key();
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () =>
        api.post('/api/orders', orderPayload(f), f.staffToken, {
          'Idempotency-Key': idempotencyKey,
        }),
      ),
    );
    const created = attempts.filter((r) => r.status === 201);
    const rejected = attempts.filter((r) => r.status === 409);
    assert.ok(created.length >= 1);
    assert.equal(created.length + rejected.length, 8);
    // Every successful response refers to the same single order.
    assert.equal(new Set(created.map((r) => r.body.data.id)).size, 1);
    assert.ok(
      rejected.every((r) => r.body.error.code === 'IDEMPOTENCY_IN_PROGRESS'),
      'in-flight duplicates are told to retry',
    );

    const { queryOne } = await import('../src/db/pool.js');
    const { count } = (await queryOne<{ count: number }>(
      'SELECT count(*)::int AS count FROM orders WHERE idempotency_key = $1',
      [idempotencyKey],
    ))!;
    assert.equal(count, 1);
  });
});

describe('concurrent orders for limited inventory', () => {
  it('never oversells: 10 units, 25 concurrent orders', async () => {
    const { queryOne } = await import('../src/db/pool.js');
    const product = await queryOne<{ id: number }>(
      `INSERT INTO products (sku, name, unit_price_cents, cost_price_cents)
       VALUES ('SKU-SCARCE', 'Scarce Widget', 5000, 2000) RETURNING id`,
    );
    const scarceId = product!.id;
    await queryOne(
      `INSERT INTO inventory (product_id, warehouse_id, quantity_on_hand)
       VALUES ($1, $2, 10)`,
      [scarceId, f.warehouseId],
    );

    const responses = await Promise.all(
      Array.from({ length: 25 }, () =>
        api.post(
          '/api/orders',
          orderPayload({ ...f, productId: scarceId }),
          f.staffToken,
          { 'Idempotency-Key': key() },
        ),
      ),
    );

    const successes = responses.filter((r) => r.status === 201);
    const failures = responses.filter((r) => r.status === 409);
    assert.equal(successes.length, 10, 'exactly the available units may be sold');
    assert.equal(failures.length, 15);
    assert.ok(failures.every((r) => r.body.error.code === 'INSUFFICIENT_STOCK'));

    const stock = await stockOf(f.warehouseId, scarceId);
    assert.deepEqual(stock, { onHand: 10, reserved: 10 });

    const reserved = await queryOne<{ units: number }>(
      `SELECT COALESCE(SUM(quantity_reserved),0)::int AS units FROM inventory WHERE product_id = $1`,
      [scarceId],
    );
    assert.equal(reserved!.units, 10);
  });
});

describe('order lifecycle', () => {
  it('cancels an unpaid order and releases the reservation', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productBId, quantity: 4 }] }),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    assert.equal(created.status, 201);
    const before = await stockOf(f.warehouseId, f.productBId);

    const cancelled = await api.post(
      `/api/orders/${created.body.data.id}/cancel`,
      { reason: 'Customer changed mind' },
      f.managerToken,
    );
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.refunded, false);

    const after = await stockOf(f.warehouseId, f.productBId);
    assert.equal(after.reserved, before.reserved - 4);
    assert.equal(after.onHand, before.onHand);
  });

  it('pays, fulfils and decrements on-hand stock', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productBId, quantity: 2 }] }),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    const orderId = created.body.data.id;
    const before = await stockOf(f.warehouseId, f.productBId);

    const paid = await api.post(`/api/orders/${orderId}/pay`, { method: 'CARD' }, f.staffToken);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.data.status, 'SUCCEEDED');

    const fulfilled = await api.post(`/api/orders/${orderId}/fulfill`, {}, f.staffToken);
    assert.equal(fulfilled.status, 200, JSON.stringify(fulfilled.body));
    assert.equal(fulfilled.body.data.status, 'FULFILLED');

    const after = await stockOf(f.warehouseId, f.productBId);
    assert.equal(after.onHand, before.onHand - 2);
    assert.equal(after.reserved, before.reserved - 2);

    const detail = await api.get(`/api/orders/${orderId}`, f.staffToken);
    assert.equal(detail.body.data.reservations[0].status, 'CONSUMED');
    assert.equal(detail.body.data.history.at(-1).toStatus, 'FULFILLED');
  });

  it('refunds a paid order when cancelled and releases stock', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productBId, quantity: 1 }] }),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    const orderId = created.body.data.id;
    await api.post(`/api/orders/${orderId}/pay`, { method: 'WALLET' }, f.staffToken);

    const cancelled = await api.post(
      `/api/orders/${orderId}/cancel`,
      { reason: 'Refund requested' },
      f.managerToken,
    );
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.refunded, true);
    assert.equal(cancelled.body.data.status, 'REFUNDED');

    const detail = await api.get(`/api/orders/${orderId}`, f.managerToken);
    assert.equal(detail.body.data.refunds.length, 1);
    assert.equal(detail.body.data.refunds[0].amountCents, 1000);
    assert.equal(detail.body.data.payment.status, 'REFUNDED');
  });

  it('rejects invalid state transitions', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    const orderId = created.body.data.id;
    const fulfillUnpaid = await api.post(`/api/orders/${orderId}/fulfill`, {}, f.staffToken);
    assert.equal(fulfillUnpaid.status, 409);
    assert.equal(fulfillUnpaid.body.error.code, 'INVALID_STATE_TRANSITION');

    await api.post(`/api/orders/${orderId}/pay`, { method: 'CARD' }, f.staffToken);
    const payTwice = await api.post(`/api/orders/${orderId}/pay`, { method: 'CARD' }, f.staffToken);
    assert.equal(payTwice.status, 409);
  });

  it('expires stale reservations and returns stock to the pool', async () => {
    const created = await api.post(
      '/api/orders',
      orderPayload(f, { items: [{ productId: f.productBId, quantity: 3 }] }),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    const orderId = created.body.data.id;
    const before = await stockOf(f.warehouseId, f.productBId);

    const { query } = await import('../src/db/pool.js');
    await query(
      `UPDATE inventory_reservations SET expires_at = now() - interval '1 minute' WHERE order_id = $1`,
      [orderId],
    );

    const { expireStaleReservations } = await import('../src/modules/orders.js');
    const cancelled = await expireStaleReservations();
    assert.ok(cancelled >= 1);

    const detail = await api.get(`/api/orders/${orderId}`, f.staffToken);
    assert.equal(detail.body.data.status, 'CANCELLED');
    const after = await stockOf(f.warehouseId, f.productBId);
    assert.equal(after.reserved, before.reserved - 3);
  });
});

describe('role based access control', () => {
  it('blocks viewers from writing and staff from cancelling', async () => {
    const viewerCreate = await api.post(
      '/api/orders',
      orderPayload(f),
      f.viewerToken,
      { 'Idempotency-Key': key() },
    );
    assert.equal(viewerCreate.status, 403);

    const viewerRead = await api.get('/api/orders', f.viewerToken);
    assert.equal(viewerRead.status, 200);

    const staffCreate = await api.post(
      '/api/orders',
      orderPayload(f),
      f.staffToken,
      { 'Idempotency-Key': key() },
    );
    const staffCancel = await api.post(
      `/api/orders/${staffCreate.body.data.id}/cancel`,
      {},
      f.staffToken,
    );
    assert.equal(staffCancel.status, 403);

    const viewerProduct = await api.post(
      '/api/products',
      { sku: 'NOPE-1', name: 'Nope', unitPriceCents: 100 },
      f.viewerToken,
    );
    assert.equal(viewerProduct.status, 403);
  });
});
