# StockPilot API reference

Base URL: `http://localhost:4000/api` (dev) — all paths below are relative to `/api`.

- **Transport**: JSON only. Send `Content-Type: application/json`.
- **Auth**: `Authorization: Bearer <JWT>` on every route except `/auth/login`, `/auth/register`
  (first account only) and `/health`.
- **Success envelope**: `{ "data": ... }`. Lists return
  `{ "data": [...], "pagination": { page, pageSize, total, totalPages } }`.
- **Errors**: non-2xx bodies are
  `{ "error": { "code": "...", "message": "...", "details"?: ... } }`.
- **Money**: every `*Cents` field is an integer number of minor units (BIGINT). The shipped
  Tamil Nadu textile dataset is INR, so **1 unit = 1 paise** and seeded orders carry
  `currency: "INR"`. The field names are kept for backward compatibility.

### Error codes

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Zod validation failed; `details` lists field issues |
| 401 | `UNAUTHORIZED` | Missing/invalid/expired token |
| 403 | `FORBIDDEN` | Authenticated but role is not allowed |
| 404 | `NOT_FOUND` | Resource does not exist |
| 409 | `INSUFFICIENT_STOCK` | `details.shortages[]` = `{ productId, sku, productName, warehouseId, requested, available }` |
| 409 | `INVALID_STATE_TRANSITION` | Order/transfer action not legal in its current state |
| 409 | `IDEMPOTENCY_CONFLICT` | Key reused with a different request body |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | Same key is currently executing; retry shortly |
| 409 | `CONFLICT` | Generic uniqueness/business conflict (e.g. duplicate SKU) |
| 429 | `RATE_LIMITED` | Auth endpoints: 20 requests/minute per IP |
| 500 | `INTERNAL_ERROR` | Unexpected failure (details hidden in production) |

### Roles

`ADMIN` > `MANAGER` > `STAFF` > `VIEWER`. Analysts should note that authorisation is enforced by
the API, not the UI.

| Capability | ADMIN | MANAGER | STAFF | VIEWER |
| --- | :-: | :-: | :-: | :-: |
| Read everything | ✅ | ✅ | ✅ | ✅ |
| Create/pay/fulfil orders | ✅ | ✅ | ✅ | — |
| Cancel order / refund | ✅ | ✅ | — | — |
| Adjust stock | ✅ | ✅ | ✅ | — |
| Create transfer / receive | ✅ | ✅ | ✅ | — |
| Cancel transfer | ✅ | ✅ | — | — |
| Products / warehouses write | ✅ | ✅ | — | — |
| Team management | ✅ | read | — | — |

---

## Health

### `GET /health`

Public. Returns `{ "status": "ok", "uptimeSeconds": n, "version": "1.0.0" }`, or `503` with
`{ "status": "degraded", "database": "unreachable" }`.

---

## Authentication

### `POST /auth/login`

Public, rate limited (20/min/IP).

```json
{ "email": "admin@stockpilot.dev", "password": "Admin123!" }
```

`200`:

```json
{
  "data": {
    "token": "eyJhbGciOi...",
    "user": { "id": 1, "email": "admin@stockpilot.dev", "fullName": "Avery Stone", "role": "ADMIN" }
  }
}
```

`401 UNAUTHORIZED` for wrong credentials or a deactivated account.

### `POST /auth/register`

Public **only while no users exist** (bootstraps the first admin, role forced to `ADMIN`).
Afterwards requires `ADMIN` and accepts `role`.

```json
{ "email": "sam@stockpilot.dev", "password": "min8chars", "fullName": "Sam Lee", "role": "STAFF" }
```

`201` → `{ "data": { id, email, fullName, role, isActive, createdAt } }`

### `GET /auth/me`

Any role. Returns the authenticated user.

### `GET /auth/users`

`ADMIN` or `MANAGER`. Returns `{ "data": User[] }` ordered by creation.

### `PATCH /auth/users/:id`

`ADMIN`. Body (all optional): `{ fullName?, role?, isActive?, password? }`.
Admins cannot demote or deactivate themselves (409). `200` → updated user.

---

## Products

### `GET /products`

Any role. Query: `search?`, `activeOnly?` (`'true'|'false'`, default `'true'`).

```json
{
  "data": [{
    "id": 1, "sku": "SKU-KNC-001", "name": "Kanchi Korvai Bridal Pattu — Maroon/Gold",
    "description": "Pure Kanchipuram silk, korvai border, zari pallu.",
    "hsnCode": "5407", "gstRatePercent": 5,
    "unitPriceCents": 4299900, "wholesalePriceCents": 3250000,
    "costPriceCents": 3100000, "reorderLevel": 5,
    "isActive": true, "totalOnHand": 46, "totalAvailable": 44
  }]
}
```

### `GET /products/:id`

Any role. Same shape plus `stock: InventoryRow[]` per warehouse.

### `POST /products` — `ADMIN`, `MANAGER`

```json
{
  "sku": "SKU-CHN-018", "name": "Chennai Boutique Blouse Piece — Zari", "description": "",
  "hsnCode": "5407", "gstRatePercent": 5,
  "unitPriceCents": 79900, "wholesalePriceCents": 52000,
  "costPriceCents": 42000, "reorderLevel": 75, "isActive": true
}
```

`hsnCode`, `gstRatePercent` and `wholesalePriceCents` are optional trade fields; they default to
`''`, `0` and `0` so existing payloads keep working.

`201`. SKU must match `^[A-Za-z0-9._-]+$` and be unique (`409 CONFLICT`).

### `PATCH /products/:id` — `ADMIN`, `MANAGER`

Any subset of the create body. `200`.

---

## Warehouses

### `GET /warehouses`

Any role. Includes aggregates:

```json
{
  "data": [{
    "id": 1, "code": "WH-CENTRAL", "name": "Central Distribution Center", "address": "...",
    "isActive": true, "skuCount": 12, "unitsOnHand": 4210,
    "unitsAvailable": 4184, "inventoryValueCents": 130255000
  }]
}
```

### `POST /warehouses` — `ADMIN`, `MANAGER`

```json
{ "code": "WH-NORTH", "name": "North Depot", "address": "", "isActive": true }
```

`201`.

### `PATCH /warehouses/:id` — `ADMIN`, `MANAGER`

Any subset. `200`.

---

## Customers

### `GET /customers`

Any role. `{ data: [{ id, name, email, phone, gstin, shippingAddress, creditLimitCents, orderCount, lifetimeValueCents }] }`

```json
{
  "data": [{
    "id": 1, "name": "Meenakshi Silks Madurai", "email": "accounts@meenakshisilks.test",
    "phone": "+91 452 234 7811", "gstin": "33AABCM1234E1Z5",
    "shippingAddress": "No. 18, West Masi Street, Madurai, Tamil Nadu 625001",
    "creditLimitCents": 50000000, "orderCount": 2, "lifetimeValueCents": 17519200
  }]
}
```

### `POST /customers` — `ADMIN`, `MANAGER`, `STAFF`

```json
{
  "name": "Meenakshi Silks Madurai", "email": "accounts@meenakshisilks.test",
  "phone": "+91 452 234 7811", "gstin": "33AABCM1234E1Z5",
  "shippingAddress": "No. 18, West Masi Street, Madurai 625001",
  "creditLimitCents": 50000000
}
```

`gstin`, `shippingAddress` and `creditLimitCents` are optional and default to empty/zero.

`201`. Email is unique (`409`). Order creation also auto-creates customers by email.

### `GET /customers/:id/orders`

Any role. Paginated orders for one customer (`page`, `pageSize`).

---

## Inventory

### `GET /inventory`

Any role. Query: `warehouseId?`, `productId?`, `search?`, `lowStock?` (`'true'` = available ≤
reorder level), `page` (default 1), `pageSize` (default 50, max 200).

```json
{
  "data": [{
    "id": 4, "productId": 9, "sku": "LAP-14P", "productName": "ProBook 14\" Laptop",
    "warehouseId": 1, "warehouseName": "Central Distribution Center", "warehouseCode": "WH-CENTRAL",
    "quantityOnHand": 40, "quantityReserved": 2, "quantityAvailable": 38,
    "reorderLevel": 25, "unitPriceCents": 129900, "stockValueCents": 3760000,
    "updatedAt": "2026-12-01T10:00:00.000Z"
  }],
  "pagination": { "page": 1, "pageSize": 50, "total": 1, "totalPages": 1 }
}
```

`quantity_reserved <= quantity_on_hand` is enforced by a database CHECK constraint.

### `GET /inventory/movements`

Any role. Query: `productId?`, `warehouseId?`, `limit?` (default 50, max 200). Returns
`{ "data": Movement[] }` newest first — the immutable stock ledger.

```json
{
  "id": 812, "productId": 9, "sku": "LAP-14P", "productName": "ProBook 14\" Laptop",
  "warehouseId": 1, "warehouseName": "Central Distribution Center",
  "type": "RESERVATION", "quantityDelta": 0, "reservedDelta": 2,
  "referenceType": "ORDER", "referenceId": 41, "note": "Order SO-001041",
  "createdByName": "Avery Stone", "createdAt": "2026-12-01T10:00:00.000Z"
}
```

Movement `type`s: `RECEIPT`, `ADJUSTMENT`, `RETURN`, `RESERVATION`, `RELEASE`, `SALE`,
`TRANSFER_OUT`, `TRANSFER_IN`.

### `POST /inventory/adjustments` — `ADMIN`, `MANAGER`, `STAFF`

```json
{
  "productId": 9, "warehouseId": 1, "quantityDelta": -3,
  "type": "ADJUSTMENT", "note": "Cycle count variance"
}
```

`201` → `{ "data": { id, quantityOnHand, quantityReserved, ... } }`.
A negative delta that would drop on-hand below reserved (or below zero) is rejected with
`409 CONFLICT`; the movement is recorded in the same transaction.

---

## Orders

### `GET /orders`

Any role. Query: `status?` (comma-separated list accepted), `warehouseId?`, `search?` (order number
or customer name), `page` (default 1), `pageSize` (default 20, max 100).

```json
{
  "data": [{
    "id": 41, "orderNumber": "SO-001041", "status": "PENDING_PAYMENT",
    "warehouseId": 1, "warehouseName": "Central Distribution Center",
    "customerId": 3, "customerName": "Nova Components",
    "subtotalCents": 259800, "totalCents": 259800, "notes": "",
    "createdAt": "2026-12-01T10:00:00.000Z",
    "paidAt": null, "fulfilledAt": null, "cancelledAt": null
  }],
  "pagination": { "page": 1, "pageSize": 20, "total": 41, "totalPages": 3 }
}
```

Statuses: `PENDING_PAYMENT`, `PAID`, `FULFILLED`, `CANCELLED`, `REFUNDED`.

### `GET /orders/:id`

Any role. Full detail:

```json
{
  "data": {
    "id": 41, "orderNumber": "SO-001041", "status": "PAID", "...": "header fields",
    "customerEmail": "accounts@meenakshisilks.test", "customerPhone": "+91 452 234 7811",
    "customerGstin": "33AABCM1234E1Z5",
    "customerShippingAddress": "No. 18, West Masi Street, Madurai, Tamil Nadu 625001",
    "items": [{
      "id": 77, "productId": 9, "sku": "LAP-14P", "productName": "ProBook 14\" Laptop",
      "quantity": 2, "unitPriceCents": 129900, "lineTotalCents": 259800
    }],
    "reservations": [{
      "id": 55, "productId": 9, "sku": "LAP-14P", "quantity": 2,
      "status": "ACTIVE", "expiresAt": "2026-12-01T10:30:00.000Z"
    }],
    "payment": {
      "id": 12, "amountCents": 259800, "method": "CARD", "status": "SUCCEEDED",
      "transactionRef": "PAY-8f2c1a", "createdAt": "2026-12-01T10:01:00.000Z"
    },
    "refunds": [],
    "history": [
      { "fromStatus": null, "toStatus": "PENDING_PAYMENT", "reason": "Order created", "createdAt": "..." },
      { "fromStatus": "PENDING_PAYMENT", "toStatus": "PAID", "reason": "Payment captured", "createdAt": "..." }
    ]
  }
}
```

### `POST /orders` — `ADMIN`, `MANAGER`, `STAFF` · **`Idempotency-Key` required**

Headers:

```
Idempotency-Key: <uuid or 8..200 char string>   (required)
```

Body:

```json
{
  "warehouseId": 2,
  "customerId": 3,
  "customer": {
    "name": "Meenakshi Silks Madurai", "email": "accounts@meenakshisilks.test",
    "phone": "+91 452 234 7811", "gstin": "33AABCM1234E1Z5",
    "shippingAddress": "No. 18, West Masi Street, Madurai 625001",
    "creditLimitCents": 50000000
  },
  "items": [
    { "productId": 1, "quantity": 1 },
    { "productId": 18, "quantity": 10 }
  ],
  "notes": "Deepavali bridal order"
}
```

`customerId` **or** `customer` (name + email) is required. Items must be non-empty, at most 50
lines, each quantity 1..10,000, no duplicate product ids. **Client-supplied prices are ignored** —
unit prices are read from the product table at reservation time.

Behaviour:

1. Validates the warehouse is active and every product is active.
2. Locks all relevant inventory rows `FOR UPDATE` in ascending `product_id` order.
3. Rejects the whole order (`409 INSUFFICIENT_STOCK`) if any line lacks available stock —
   `details.shortages` names every failing line.
4. Increments `quantity_reserved`, inserts order, items, reservations (with `expires_at =
   now + RESERVATION_TTL_MINUTES`), status history and `RESERVATION` movements.
5. Commits and stores the response under the idempotency key.

Response `201` with the order detail (same shape as `GET /orders/:id`, including `reservations`).
Replay returns the stored `201` plus header **`Idempotency-Replayed: true`**.

Errors: `400` missing key or invalid body, `409 INSUFFICIENT_STOCK`, `409 IDEMPOTENCY_CONFLICT`,
`409 IDEMPOTENCY_IN_PROGRESS`, `403` for `VIEWER`.

```bash
curl -X POST http://localhost:4000/api/orders \
  -H 'Content-Type: application/json' -H 'Authorization: Bearer $TOKEN' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"warehouseId":1,"customer":{"name":"Nova","email":"b@nova.test"},"items":[{"productId":9,"quantity":2}]}'
```

### `POST /orders/:id/pay` — `ADMIN`, `MANAGER`, `STAFF`

```json
{ "method": "CARD", "transactionRef": "optional-custom-ref" }
```

`method` ∈ `CARD`, `BANK_TRANSFER`, `CASH`, `WALLET`. Only from `PENDING_PAYMENT`; paying twice is
`409 INVALID_STATE_TRANSITION`. `200` → `{ "data": { id, orderId, amountCents, method, status: "SUCCEEDED", transactionRef } }`.

### `POST /orders/:id/fulfill` — `ADMIN`, `MANAGER`, `STAFF`

Only from `PAID`. Converts reservations to sales: `quantity_on_hand -= qty`,
`quantity_reserved -= qty`, reservations become `CONSUMED`, order becomes `FULFILLED`. `200` →
updated order header. Fulfilling before payment is `409`.

### `POST /orders/:id/cancel` — `ADMIN`, `MANAGER`

```json
{ "reason": "Customer changed their mind", "simulatePaymentFailure": false }
```

One transaction:

- `PENDING_PAYMENT` → releases reservations, order `CANCELLED`, `refunded: false`.
- `PAID` → releases reservations, inserts a `refunds` row, payment → `REFUNDED`, order `REFUNDED`,
  `refunded: true`.
- `FULFILLED` / `CANCELLED` / `REFUNDED` → `409 INVALID_STATE_TRANSITION`.

`simulatePaymentFailure: true` (paid orders) throws after stock release to demonstrate a full
rollback — the order stays `PAID` and stock stays reserved.

`200` → `{ "data": { "id": 41, "orderNumber": "SO-001041", "status": "REFUNDED", "refunded": true, "refundId": 7 } }`

---

## Transfers

Two-phase movement: dispatch deducts from the source immediately, receipt credits the destination.

### `GET /transfers`

Any role. Query: `status?`, `page`, `pageSize`.

```json
{
  "data": [{
    "id": 5, "transferNumber": "TR-000005", "status": "IN_TRANSIT",
    "fromWarehouseId": 1, "fromWarehouseName": "Central Distribution Center",
    "toWarehouseId": 3, "toWarehouseName": "West Coast Fulfillment",
    "note": "Rebalance", "createdByName": "Morgan Diaz",
    "createdAt": "...", "completedAt": null, "cancelledAt": null
  }],
  "pagination": { "page": 1, "pageSize": 20, "total": 5, "totalPages": 1 }
}
```

Statuses: `IN_TRANSIT`, `COMPLETED`, `CANCELLED`.

### `GET /transfers/:id`

Any role. Header plus `items: [{ productId, sku, productName, quantity }]`.

### `POST /transfers` — `ADMIN`, `MANAGER`, `STAFF`

```json
{
  "fromWarehouseId": 1,
  "toWarehouseId": 3,
  "note": "Rebalance stock",
  "items": [{ "productId": 9, "quantity": 5 }]
}
```

`201`. Locks both warehouses in ascending id order; `409 INSUFFICIENT_STOCK` if unavailable
(reservations count against availability); `400` if the warehouses are the same. Stock is deducted
from the source and a `TRANSFER_OUT` movement is written immediately.

### `POST /transfers/:id/complete` — `ADMIN`, `MANAGER`, `STAFF`

Only from `IN_TRANSIT`. Credits the destination and writes `TRANSFER_IN`. Completing twice → `409`.
`200` → `{ "data": { ..., "status": "COMPLETED", "completedAt": "..." } }`

### `POST /transfers/:id/cancel` — `ADMIN`, `MANAGER`

Only from `IN_TRANSIT`. Returns the goods to the source and writes a `TRANSFER_IN` (return) movement.
`200` → status `CANCELLED`.

---

## Analytics

All `GET`, any role. Optional `days` (default 30, 1..365) where relevant.

### `GET /analytics/summary?days=30`

```json
{
  "data": {
    "windowDays": 30,
    "revenueCents": 3389500,
    "refundedCents": 991600,
    "orders": 40,
    "paidOrders": 13,
    "averageOrderCents": 260731,
    "unitsOnHand": 8810,
    "unitsReserved": 26,
    "inventoryValueCents": 391020000,
    "retailValueCents": 512440000,
    "skuCount": 12,
    "lowStockCount": 2,
    "activeReservations": 13,
    "ordersByStatus": [{ "status": "PAID", "count": 5, "valueCents": 1299000 }]
  }
}
```

### `GET /analytics/sales-trend?days=30`

Daily series filling gaps: `{ "data": [{ "day": "2026-11-02", "orders": 2, "revenueCents": 129800 }] }`
(returns `days + 1` points to include today).

### `GET /analytics/top-products?days=30&limit=6`

`{ "data": [{ "id": 9, "sku": "LAP-14P", "name": "ProBook 14\" Laptop", "unitsSold": 9, "revenueCents": 1169100 }] }`

### `GET /analytics/inventory-by-warehouse`

`{ "data": [{ "id": 1, "code": "WH-CENTRAL", "name": "...", "unitsOnHand": 4210, "unitsReserved": 26, "unitsAvailable": 4184, "valueCents": 130255000, "skuCount": 12 }] }`

### `GET /analytics/low-stock`

`{ "data": [{ "id": 7, "sku": "KBD-MX3", "name": "MX Mechanical Keyboard", "reorderLevel": 60, "available": 5 }] }`

### `GET /analytics/movement-activity?days=30`

`{ "data": [{ "day": "2026-12-01", "receipts": 2, "sales": 5, "transfers": 1, "adjustments": 0 }] }`

---

## Idempotency details

| Header / state | Result |
| --- | --- |
| No `Idempotency-Key` on `POST /orders` | `400 VALIDATION_ERROR` |
| First request with a key | Executes, `201`, row stored `COMPLETED` |
| Repeat, completed | Replays stored status/body, `Idempotency-Replayed: true` |
| Repeat while first is still running | `409 IDEMPOTENCY_IN_PROGRESS` |
| Same key, different body | `409 IDEMPOTENCY_CONFLICT` |
| First request throws | Key row deleted → safe retry |

The request fingerprint is a SHA-256 of the stable JSON body, so retrying an identical request is
idempotent but changing the payload is rejected rather than silently ignored.

---

## Auth notes

- Tokens are HS256 JWTs carrying `sub` (user id), `email`, `role`, `name`; TTL `JWT_EXPIRES_IN`
  (default `12h`).
- Login and register are rate limited to 20 requests per minute per IP.
- A `401` response on any endpoint means "clear the local session and sign in again"; the web client
  does this automatically.
