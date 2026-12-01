# StockPilot — Smart Inventory, Order & Multi-Warehouse Management

A production-shaped inventory platform: multi-warehouse stock, atomic reservations, idempotent
order submission, two-phase stock transfers, cancellations with refunds, role-based access control
and live analytics.

```
React 18 + TypeScript + React Query + Recharts + Vite
Node 20+ / Express 4 + TypeScript
PostgreSQL 16 (row locks, CHECK constraints, transactional ledger)
```

---

## Contents

- [Quick start](#quick-start)
- [Demo accounts](#demo-accounts)
- [Tamil Nadu textile dataset](#tamil-nadu-textile-dataset)
- [What it does](#what-it-does)
- [The hard problems and how they are solved](#the-hard-problems-and-how-they-are-solved)
- [Architecture](#architecture)
- [Data model](#data-model)
- [API](#api)
- [Tests](#tests)
- [Scripts](#scripts)
- [Docker (single container)](#docker-single-container)
- [Design decisions and trade-offs](#design-decisions-and-trade-offs)

---

## Quick start

Prerequisites: **Node.js 20+** and **PostgreSQL 14+** (16 and 17 tested). No Docker needed for local
dev.

```bash
# 1. Install dependencies for the API and the web app
npm run setup

# 2. Create the databases
createdb -U postgres stockpilot
createdb -U postgres stockpilot_test      # only needed to run the test suite

# 3. Configure the API
cp server/.env.example server/.env
#    -> set DATABASE_URL (and a real JWT_SECRET)

# 4. Apply the schema and load deterministic demo data
npm run db:setup

# 5. Run API (:4000) and web app (:5173) together
npm run dev
```

Open <http://localhost:5173> and sign in with a demo account.

> Using a PostgreSQL instance on a non-default port? Set it in `DATABASE_URL`, e.g.
> `postgres://postgres:postgres@localhost:5433/stockpilot`. The test suite reads
> `TEST_DATABASE_URL` (falling back to `DATABASE_URL` with the database name replaced by
> `stockpilot_test`), and **drops and recreates the `public` schema** — never point it at real data.

### Production-style single process

```bash
npm run build      # compiles the API and bundles the client
npm start          # Express serves /api and the built React app on :4000
```

When `client/dist` exists the API serves it, so one process (or one container) runs the whole app.

---

## Demo accounts

Seeded by `npm run db:seed` (deterministic — same data every run).

| Role | Email | Password | Can do |
| --- | --- | --- | --- |
| Admin | `admin@stockpilot.dev` | `Admin123!` | Everything, including team management |
| Manager | `manager@stockpilot.dev` | `Manager123!` | Catalogue, stock, transfers, orders, cancel/refund |
| Staff | `staff@stockpilot.dev` | `Staff123!` | Create/pay/fulfil orders, adjust stock, transfer stock |
| Viewer | `viewer@stockpilot.dev` | `Viewer123!` | Read-only access to every list and analytics |

Seed data: 12 products, 3 warehouses, 8 customers, 40 orders across all statuses, 4 transfers and
two deliberately low-stock SKUs so the reorder alerts are not empty.

### Tamil Nadu textile accounts

`npm run db:seed:tn` replaces the generic demo with **Kaveri Silks & Textiles Pvt. Ltd.** (see
[Tamil Nadu textile dataset](#tamil-nadu-textile-dataset)). It seeds the same four RBAC roles and
keeps the original credentials, plus a few named TN staff accounts:

| Business role | RBAC role | Email | Password |
| --- | --- | --- | --- |
| SUPER_ADMIN | `ADMIN` | `admin@stockpilot.dev` | `Admin123!` |
| WAREHOUSE_MANAGER | `MANAGER` | `manager@stockpilot.dev` | `Manager123!` |
| SALES_EXECUTIVE | `STAFF` | `staff@stockpilot.dev` | `Staff123!` |
| INVENTORY_AUDITOR | `VIEWER` | `viewer@stockpilot.dev` | `Viewer123!` |
| TN Managing Director | `ADMIN` | `md@kaverisilks.test` | `SuperAdmin123!` |
| TN Kanchipuram Vault Manager | `MANAGER` | `manager.kanchipuram@kaverisilks.test` | `Manager123!` |
| TN Wholesale Sales | `STAFF` | `sales.wholesale@kaverisilks.test` | `Sales123!` |
| TN Auditor | `VIEWER` | `auditor@kaverisilks.test` | `Audit123!` |

---

## Tamil Nadu textile dataset

The repository ships a realistic Indian textile seed in addition to the generic demo:

```bash
npm run db:seed:tn
```

It loads **Kaveri Silks & Textiles Pvt. Ltd.** into a development database: 4 Tamil Nadu
warehouses (`WH-CHN-01 Chennai`, `WH-KPM-02 Kanchipuram`, `WH-TPR-03 Tiruppur`, `WH-MDU-04
Madurai`), 18 textile SKUs with HSN code, GST rate, wholesale/retail price and reorder level, 10
B2B/B2C customers with GSTIN, shipping address and credit limit, 10 orders across every status, and
4 two-phase transfers (two `COMPLETED`, two `IN_TRANSIT`).

Deliberate edge cases for demos and interviews:

- `SKU-KNC-001` at `WH-KPM-02` has **3 on hand, 2 reserved → 1 available**, so a quantity-2 order
  returns `409 INSUFFICIENT_STOCK` while quantity 1 succeeds.
- `SO-001041` (`PENDING_PAYMENT`) and `SO-001042` (`PAID`) hold live reservations.
- `SO-001043` is a cancelled festival order with a `REFUNDED` payment and a completed refund row.
- `TR-001001` and `TR-001004` are completed; `TR-001002`/`TR-001003` are still in transit.
- Idempotency keys are pre-seeded for the active orders.

Money in this dataset is INR stored in paise (existing `*Cents` fields); the UI formats it as ₹.
See [`docs/tamil-nadu-seed.md`](docs/tamil-nadu-seed.md) for the full data dictionary and
[`docs/fixtures/tamil-nadu-api-payloads.json`](docs/fixtures/tamil-nadu-api-payloads.json) for
copy-paste API requests (create, oversell, pay, refund, transfer, replay, 25-request concurrency
probe). A typed frontend mock lives in
[`client/src/mocks/mockTamilNaduTextileData.ts`](client/src/mocks/mockTamilNaduTextileData.ts).

> The TN seeder truncates the domain tables first, so it replaces any existing demo data. Re-run
> `npm run db:seed` to go back to the generic dataset.

---

## What it does

**Orders** — server-priced line items, stock reserved at creation, then `pay → fulfil` or `cancel`.
Cancelling a paid order writes a refund row, flips the payment to `REFUNDED` and releases stock in
the same transaction.

**Inventory** — per-warehouse stock rows with `quantity_on_hand` / `quantity_reserved`. Manual
adjustments (receipt / cycle count / return) write an immutable movement ledger entry. Reserved
units can never be uncovered.

**Transfers** — dispatch deducts from the source (`IN_TRANSIT`), receipt credits the destination,
cancellation returns goods to the source. Both legs are single transactions.

**Analytics** — revenue, inventory value, reserved units, low-stock SKUs, daily sales trend, top
products, stock by warehouse and movement activity.

**Team & RBAC** — `ADMIN`, `MANAGER`, `STAFF`, `VIEWER`, enforced on every route by middleware and
mirrored in the UI (role-gated navigation and actions).

---

## The hard problems and how they are solved

### 1. Concurrent orders for limited inventory (no oversell)

Every stock mutation runs inside a database transaction and starts by locking the rows it will
touch:

```sql
SELECT ... FROM inventory
 WHERE warehouse_id = $1 AND product_id = ANY($2)
 ORDER BY product_id
 FOR UPDATE;
```

Two properties make this correct under load:

- **`FOR UPDATE`** serialises the stock check and the reservation. The second request blocks until
  the first commits, then re-reads the committed value — so it sees the reservation.
- **Deterministic lock ordering** (ascending `product_id`, ascending warehouse id) makes deadlocks
  structurally unlikely instead of merely rare. Any `40001`/`40P01` that still occurs is retried a
  bounded number of times with jitter (`transaction()` in `server/src/db/pool.ts`).
- The database is the last line of defence: `CHECK (quantity_reserved <= quantity_on_hand)` means a
  bug in application code cannot persist an oversell.

Verified by an integration test that fires **25 concurrent orders at 10 units** and asserts exactly
10 succeed, 15 fail with `INSUFFICIENT_STOCK`, and the reservation total equals 10.

### 2. Duplicate order submission (double-click / network retry)

`POST /api/orders` requires an **`Idempotency-Key`** header. The middleware inserts
`(scope, key)` into `idempotency_keys` with a unique constraint, so only one request can claim a key:

| Situation | Response |
| --- | --- |
| First request | runs the handler, stores status + body |
| Same key, request finished | replays the stored response, `Idempotency-Replayed: true` |
| Same key, request still running | `409 IDEMPOTENCY_IN_PROGRESS` (retry shortly) |
| Same key, different payload | `409 IDEMPOTENCY_CONFLICT` (fingerprint mismatch) |
| Handler threw | key row is deleted, so the client may safely retry |

There is a second, independent layer: `orders.idempotency_key` is `UNIQUE`. The UI generates one
key per composer session (`crypto.randomUUID()`), so retrying after a dropped connection can never
create a second order.

### 3. Reservation and release

Creating an order increments `quantity_reserved`. Payment keeps the reservation; fulfilment
converts it into an on-hand decrement (`quantity_on_hand -= qty`, `quantity_reserved -= qty`);
cancellation releases it. Reservations carry `expires_at`; a background sweeper
(`expireStaleReservations`) finds expired unpaid orders with `FOR UPDATE SKIP LOCKED` and cancels
them through the same code path as a manual cancel, returning the stock.

### 4. Warehouse transfers

`POST /api/transfers` locks both warehouses' stock rows in a fixed order, checks availability,
deducts the source, and creates an `IN_TRANSIT` transfer with line items. `POST .../complete`
credits the destination and writes a `TRANSFER_IN` movement. `POST .../cancel` credits the source
back. A transfer can only be completed or cancelled once — the status check happens inside the
locked transaction, so double-clicks hit `409 INVALID_STATE_TRANSITION`.

### 5. Cancellation and refunds, atomically

`cancelOrderWithinTransaction` locks the order, validates the state machine, releases reservations,
and — if a successful payment exists — inserts a `refunds` row and marks the payment `REFUNDED`
before flipping the order to `REFUNDED`. The UI can simulate a gateway failure to demonstrate that
a failure mid-way rolls the **whole** cancellation back (stock stays reserved, order stays `PAID`).

### 6. Transactional consistency

A single `transaction()` helper wraps `BEGIN` / `COMMIT` / `ROLLBACK` on one pooled client, with
isolation-level selection and retry for serialisation/deadlock errors. Every multi-table operation
(order create, pay, fulfil, cancel, transfer dispatch/receive/cancel, stock adjustment) is one
transaction. Money is stored as integer minor units (`BIGINT`, paise for the INR demo), never
floats.

### 7. RBAC

JWT bearer tokens carry `sub` and `role`. `requireAuth` verifies and loads `req.user`;
`requireRole('ADMIN', 'MANAGER')` gates routes. The frontend hides actions using the same role list,
but authorisation is always decided by the API — the UI is a convenience, not a control.

---

## Architecture

```
client/                         React SPA (Vite)
  src/lib/api.ts                typed fetch client, token store, error model
  src/lib/auth.tsx              session context (restore, login, logout, can())
  src/components/               layout, nav, UI kit, toasts
  src/pages/                    Login, Dashboard, Orders, NewOrder, OrderDetail,
                                Products, Inventory, Transfers, Warehouses, Users
  src/styles.css                design system (no CSS framework)

server/                         Express API
  src/app.ts                    middleware, route mounting, static client hosting
  src/server.ts                 boot: migrations, HTTP listen, sweeper, graceful shutdown
  src/config.ts                 env parsing (fails fast on missing JWT_SECRET in prod)
  src/db/pool.ts                query helpers, transaction() with retry, INT8 parser
  src/db/migrate.ts             checksummed SQL migrations + advisory lock
  src/db/migrations/001_init.sql
  src/db/migrations/002_trade_fields.sql
  src/db/seed.ts                deterministic generic demo data
  src/db/seed-tamil-nadu.ts     loader for the TN textile dataset
  src/db/seeds/tamil-nadu-textile.sql
  src/middleware/               auth/RBAC, idempotency, error mapping, async adapter
  src/modules/                  auth, catalog, stock, inventory, transfers, orders, analytics
  src/lib/                      errors, logger, money, validation
  tests/                        node:test integration suite (real HTTP, real database)
```

Request flow for `POST /api/orders`:

```
requireAuth -> requireRole -> require Idempotency-Key -> idempotency(scope)
  -> validate (zod) -> transaction()
       lock stock rows (FOR UPDATE, ordered)
       assert availability -> increment reserved -> insert order + items
       -> insert reservations + movement ledger
     COMMIT
  -> store response against idempotency key -> 201
```

### Data model

| Table | Purpose |
| --- | --- |
| `users` | accounts, bcrypt hashes, role |
| `warehouses` | physical locations |
| `products` | SKU catalogue, prices in minor units, reorder level, HSN/GST/wholesale |
| `customers` | buyers, matched by email; GSTIN, shipping address, credit limit |
| `inventory` | `(product, warehouse)` stock with `on_hand`, `reserved`, CHECK constraint |
| `inventory_movements` | append-only ledger of every stock change |
| `orders` / `order_items` | header + server-priced lines; unique idempotency key |
| `inventory_reservations` | per-line reservation with `expires_at` and state |
| `payments` / `refunds` | simulated gateway capture and refund records |
| `order_status_history` | audit trail of every transition |
| `transfers` / `transfer_items` | two-phase warehouse moves |
| `idempotency_keys` | `(scope, key)` unique, fingerprint, stored response |
| `schema_migrations` | applied migration checksums |

Order state machine:

```
PENDING_PAYMENT --pay--> PAID --fulfil--> FULFILLED
        |                  |
        +-----cancel-------+--cancel--> REFUNDED
        v
    CANCELLED
```

---

## API

Full reference: [`docs/API.md`](docs/API.md) · OpenAPI: [`docs/openapi.yaml`](docs/openapi.yaml)

All endpoints are under `/api`. Except for login/health everything needs
`Authorization: Bearer <token>`. Successful payloads are `{ "data": ... }`; lists add
`pagination`; errors are `{ "error": { "code", "message", "details?" } }`.

| Method | Path | Roles |
| --- | --- | --- |
| POST | `/auth/login` | public |
| POST | `/auth/register` | public (first account) / ADMIN |
| GET | `/auth/me`, `/auth/users` | any / ADMIN+MANAGER |
| PATCH | `/auth/users/:id` | ADMIN |
| GET/POST/PATCH | `/products`, `/warehouses` | read: any · write: ADMIN, MANAGER |
| GET | `/customers`, `/customers/:id/orders` | any |
| GET | `/inventory`, `/inventory/movements` | any |
| POST | `/inventory/adjustments` | ADMIN, MANAGER, STAFF |
| GET | `/orders`, `/orders/:id` | any |
| POST | `/orders` | ADMIN, MANAGER, STAFF (**Idempotency-Key required**) |
| POST | `/orders/:id/pay`, `/orders/:id/fulfill` | ADMIN, MANAGER, STAFF |
| POST | `/orders/:id/cancel` | ADMIN, MANAGER |
| GET/POST | `/transfers`, `/transfers/:id` | read: any · write: ADMIN, MANAGER, STAFF |
| POST | `/transfers/:id/complete` | ADMIN, MANAGER, STAFF |
| POST | `/transfers/:id/cancel` | ADMIN, MANAGER |
| GET | `/analytics/summary`, `sales-trend`, `top-products`, `inventory-by-warehouse`, `low-stock`, `movement-activity` | any |
| GET | `/health` | public |

Example — create an order (stock is reserved immediately):

```bash
curl -X POST http://localhost:4000/api/orders \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <token>' \
  -H 'Idempotency-Key: 3f1c2a7e-9b44-4d1e-8a0f-7c1d2e3f4a5b' \
  -d '{
    "warehouseId": 1,
    "customer": { "name": "Nova Components", "email": "buyer@nova.test" },
    "items": [{ "productId": 9, "quantity": 2 }],
    "notes": "Q1 hardware refresh"
  }'
```

---

## Tests

```bash
npm test           # 20 integration tests against stockpilot_test
```

The suite boots the real Express app, talks over HTTP, and asserts against the real database. It
recreates the schema once per run, so it is safe to re-run. Coverage includes:

- 25 concurrent orders against 10 units → exactly 10 succeed, no oversell
- concurrent duplicate submissions with one key → one order, same id replayed
- key replay, payload-mismatch conflict, missing key rejection
- reservation release on cancel, decrement on fulfil, refund row on paid cancel
- invalid state transitions (`fulfil` before `pay`, paying twice)
- reservation expiry sweeper returns stock
- transfer dispatch/receive/cancel atomicity and double-complete rejection
- adjustments that would uncover reserved stock are refused
- RBAC: viewer writes blocked, staff cannot cancel, viewer can read
- analytics aggregates

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | install server + client dependencies |
| `npm run db:setup` | run migrations and seed the generic demo data |
| `npm run db:seed:tn` | replace demo data with the Tamil Nadu textile dataset |
| `npm run dev` | API (`:4000`) + Vite (`:5173`) together |
| `npm run build` | compile API, bundle client |
| `npm start` | serve API and built client on `:4000` |
| `npm test` | integration test suite |
| `npm run typecheck` | strict TypeScript check, both packages |

Inside `server/`: `db:migrate`, `db:seed`, `db:seed:tn`, `dev`, `build`, `start`, `test`,
`typecheck`.

---

## Docker (single container)

```bash
docker compose up --build -d
docker compose exec api node dist/db/seed.js   # load demo data once
open http://localhost:4000
```

The multi-stage `Dockerfile` builds the client, compiles the API, and runs one Node process that
serves both. Compose brings up PostgreSQL 16, waits for its healthcheck, and the API applies
migrations on boot (guarded by an advisory lock, so it is safe with multiple replicas).

---

## Design decisions and trade-offs

- **PostgreSQL row locks over optimistic retries.** `SELECT ... FOR UPDATE` on the exact stock rows
  is simple to reason about and correct at this scale. An event-sourced or Redis-based reservation
  service would scale further but adds a second source of truth.
- **Integer cents, not floats.** `unit_price_cents BIGINT` removes rounding ambiguity; the API and
  UI only format at the edges.
- **Money and status are enforced by the database.** CHECK constraints and foreign keys back up
  application logic so bad states cannot be persisted even by a future bug.
- **Reservations expire.** Unpaid orders hold stock for `RESERVATION_TTL_MINUTES` (default 30) and
  are then auto-cancelled by a `SKIP LOCKED` sweeper, so abandoned carts cannot deadlock inventory.
- **Idempotency in the database.** A unique `(scope, key)` row with a stored response is durable
  across restarts and across replicas, unlike an in-memory cache.
- **Typed SQL over an ORM.** The queries that matter are the locking ones; keeping them explicit
  makes the concurrency story auditable.
- **Simulated payments.** Payment capture/refund is a recorded gateway reference rather than a real
  PSP integration, which keeps the domain logic (state machine, refund atomicity) intact and
  testable. The "simulate gateway failure" toggle exists to prove rollback.
