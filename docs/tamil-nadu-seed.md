# Tamil Nadu textile demo dataset

The repository ships two seeders:

| Command | Dataset |
| --- | --- |
| `npm run db:seed` | Original generic office/electronics demo (used by the README quick start) |
| `npm run db:seed:tn` | **Kaveri Silks & Textiles Pvt. Ltd.** — Tamil Nadu textile retail/wholesale dataset |

The Tamil Nadu seeder is destructive: it truncates the domain tables before loading. Run it only
against a development or demo database.

```bash
npm run db:seed:tn
```

It applies pending migrations first, then executes
[`server/src/db/seeds/tamil-nadu-textile.sql`](../server/src/db/seeds/tamil-nadu-textile.sql).
The SQL uses the real table names and constraints from this project, not a hypothetical schema.

## Role mapping

The requested business roles map onto the existing RBAC roles. No database enum change was needed:

| Business title | RBAC role | Seeded example |
| --- | --- | --- |
| SUPER_ADMIN / Managing Director | `ADMIN` | `admin@stockpilot.dev` / `Admin123!` |
| WAREHOUSE_MANAGER | `MANAGER` | `manager@stockpilot.dev` / `Manager123!` |
| SALES_EXECUTIVE | `STAFF` | `staff@stockpilot.dev` / `Staff123!` |
| INVENTORY_AUDITOR | `VIEWER` | `viewer@stockpilot.dev` / `Viewer123!` |

Additional warehouse managers and auditors are seeded with `@kaverisilks.test` addresses. See the
header of the SQL file for the full list and passwords.

## What is seeded

- **4 warehouses** — Chennai Central Hub, Kanchipuram Weaving & Silk Vault, Tiruppur Knitwear &
  Cotton Depot, Madurai South Distribution Center.
- **18 products** across Kanchipuram silk, Arani/Coimbatore soft silk, Madurai Sungudi, Tiruppur
  knitwear, Salem cotton, Erode handloom and Chettinad dress materials.
- **HSN / GST / wholesale / retail prices** — `products.hsn_code`, `products.gst_rate_percent`,
  `products.wholesale_price_cents`, `products.unit_price_cents`.
- **10 B2B/B2C customers** with GSTIN, Tamil Nadu shipping address and credit limit
  (`customers.gstin`, `customers.shipping_address`, `customers.credit_limit_cents`).
- **10 orders** spanning `PENDING_PAYMENT`, `PAID`, `FULFILLED`, `CANCELLED` and `REFUNDED`.
- **4 transfers** — two `COMPLETED`, two `IN_TRANSIT`.
- **Immutable movement ledger** entries for opening stock, reservations, releases, sales and both
  transfer legs.
- **Two idempotency records** for the active orders.

## Deliberate edge cases

| Scenario | Seed evidence | How to demonstrate |
| --- | --- | --- |
| Low-stock high-demand silk | `SKU-KNC-001` at `WH-KPM-02`: 3 on hand, 2 reserved by `SO-001041` → 1 available | Place an order for quantity 2 → `409 INSUFFICIENT_STOCK`; quantity 1 succeeds |
| Active reservations | `SO-001041` (`PENDING_PAYMENT`) and `SO-001042` (`PAID`) hold stock | Open the orders and inspect `reservations`; try cancelling `SO-001041` |
| Refunded festival order | `SO-001043` has `payment.status = REFUNDED` and a `refunds` row | Open order detail; stock is released, not reserved |
| Inter-warehouse transfers | `TR-001001`/`TR-001004` completed; `TR-001002`/`TR-001003` in transit | `POST /api/transfers/:id/complete` on an in-transit transfer, then compare both warehouses |
| Idempotency | `SO-001041` and `SO-001042` have stored keys | Replay a create request with the same key (see fixtures) |

## Mock API payloads

[`docs/fixtures/tamil-nadu-api-payloads.json`](fixtures/tamil-nadu-api-payloads.json) contains
ready-to-use JSON for:

- login demo accounts;
- create order (with GSTIN, shipping address and idempotency key);
- expected `409 INSUFFICIENT_STOCK` payload for the low-stock bridal saree;
- payment, cancel/refund and transfer creation/completion;
- idempotent replay expectations;
- a 25-request concurrency probe.

Example — create an order against the seeded `WH-KPM-02` vault:

```bash
TOKEN=$(curl -s http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@stockpilot.dev","password":"Admin123!"}' | jq -r '.data.token')

curl -X POST http://localhost:4000/api/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d' \
  -d '{
    "warehouseId": 2,
    "customer": {
      "name": "Meenakshi Silks Madurai",
      "email": "accounts@meenakshisilks.test",
      "gstin": "33AABCM1234E1Z5",
      "shippingAddress": "No. 18, West Masi Street, Madurai 625001"
    },
    "items": [{ "productId": 1, "quantity": 1 }],
    "notes": "Deepavali bridal order"
  }'
```

## Frontend mock module

[`client/src/mocks/mockTamilNaduTextileData.ts`](../client/src/mocks/mockTamilNaduTextileData.ts)
is a typed mock module for dashboard/chart work before the API is wired. It includes the four
warehouses, 18 products, customers, ten orders, transfers, a 7-day sales trend and an inventory
turnover series. `formatINR(paise)` formats ₹ using `Intl.NumberFormat('en-IN')`.

The real client now formats all `*Cents` values as INR too, because the demo dataset is Indian.
The API field names stay `*Cents` for backward compatibility; for this dataset those minor units
are paise.
