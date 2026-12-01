# Architecture

This document explains how StockPilot is put together and, more importantly, **why** it is put
together this way. It is written to be defended in a code review: each section names the invariant
being protected, the mechanism that protects it, and the test that proves it.

---

## 1. System shape

```
┌──────────────────────────────┐        ┌──────────────────────────────┐
│  React SPA (Vite)            │  HTTPS │  Express API (TypeScript)    │
│  React Query + Recharts      │ ─────► │  auth → RBAC → validation    │
│  JWT in localStorage         │  JSON  │  idempotency → transaction   │
└──────────────────────────────┘        └──────────────┬───────────────┘
                                                       │ pg pool (max 20)
                                                       ▼
                                        ┌──────────────────────────────┐
                                        │  PostgreSQL 16               │
                                        │  row locks, CHECK constraints│
                                        │  append-only ledgers         │
                                        └──────────────────────────────┘
```

Three deployable units collapse into one for convenience:

- `npm run dev` — API on `:4000`, Vite dev server on `:5173` with `/api` proxied.
- `npm run build && npm start` — one Node process serves the API **and** `client/dist`.
- `docker compose up` — PostgreSQL plus that single process.

There is no queue and no cache. Everything that must be correct is a database transaction; anything
else is derived.

---

## 2. Layering

```
routes            src/modules/*.ts        HTTP shape, zod validation, role gates
domain helpers    src/modules/stock.ts    locking, availability, ledger writes
                  src/modules/orders.ts   order state machine + reservations (exported helpers)
infrastructure    src/db/pool.ts          query helpers, transaction() with retry
                  src/db/migrate.ts       checksummed migrations + advisory lock
cross-cutting     src/middleware/*        auth, RBAC, idempotency, errors, async adapter
```

Rules that keep the code honest:

- **Routes never build SQL for stock.** They call `lockStock` / `assertAvailability` / `addReserved` /
  `applyOnHandDelta`, which are the only places that mutate `inventory`.
- **Business operations take a `PoolClient`.** `cancelOrderWithinTransaction` is shared by the HTTP
  handler and the expiry sweeper, so expiry and manual cancellation cannot drift apart.
- **Errors are typed.** `ApiError` subclasses carry HTTP status, a stable code, and optional
  `details` (e.g. per-line shortages). One error middleware maps everything, including zod and
  PostgreSQL constraint violations.

---

## 3. The three invariants

Everything else is plumbing. These are the properties the system must never violate:

### I1 — `0 ≤ quantity_reserved ≤ quantity_on_hand` for every inventory row

Enforced at three levels:

1. **Serialisation.** Every writer locks the affected rows `FOR UPDATE` before reading availability.
   Readers of availability therefore see committed state only.
2. **Domain checks.** `assertAvailability` refuses a reservation larger than
   `on_hand - reserved`; the adjustment path refuses deltas that would push on-hand below reserved
   or below zero.
3. **Database constraint.**
   ```sql
   CONSTRAINT inventory_reserved_within_on_hand
     CHECK (quantity_reserved >= 0 AND quantity_reserved <= quantity_on_hand)
   ```

Why all three? Level 1 is the concurrency mechanism, level 2 produces good error messages, and
level 3 means a future refactor that forgets a lock fails loudly instead of silently overselling.

### I2 — Every stock change has a ledger entry, and the ledger is append-only

`recordMovement` inserts into `inventory_movements` in the same transaction as the mutation. There
is no UPDATE/DELETE path for movements in the application. The ledger is the audit trail: who
changed what, in which warehouse, why, and against which order/transfer/adjustment.

### I3 — An order's stored status is consistent with its reservations, payment and refunds

State transitions and their side effects share one transaction:

| Transition | Side effects (same transaction) |
| --- | --- |
| create | reserve stock, reservations `ACTIVE`, history row, `RESERVATION` movements |
| pay | payment `SUCCEEDED`, `paid_at`, history row |
| fulfil | on-hand −qty, reserved −qty, reservations `CONSUMED`, `SALE` movements, history |
| cancel (unpaid) | reserved −qty, reservations `RELEASED`, `RELEASE` movements, history |
| cancel (paid) | the above **plus** refund row, payment `REFUNDED`, order `REFUNDED` |
| expire | same as unpaid cancel, reason "Reservation expired" |

The `simulatePaymentFailure` option exists precisely to prove this: it throws after stock release,
and the integration test (`refunds a paid order…`) plus manual UI demo show that the rollback leaves
the order `PAID` with its reservation intact.

---

## 4. Concurrency control

### 4.1 Why row locks and not optimistic concurrency?

For an inventory system the contended resource is a single row. `SELECT ... FOR UPDATE` gives
serialisable behaviour for that row with one round trip and no retry loop in the happy path.
Optimistic versioning would move the retry into application code and make the "insufficient stock"
message depend on a retry outcome. At this scale — one Postgres, moderate write rate — pessimistic
row locks are simpler and measurably correct.

### 4.2 Lock ordering

`lockStock` sorts product ids ascending and locks them in that order. Transfers additionally lock
warehouses in ascending id order. This is a **global lock order**; two transactions that touch the
same set of rows will acquire them in the same sequence, which eliminates the classic deadlock.

Deadlocks are still *possible* in theory (e.g. a future code path that locks out of order), so
`transaction()` catches `40001` (serialisation failure) and `40P01` (deadlock detected), and retries
the whole closure up to 3 times with jittered backoff. Retrying is safe because each attempt starts
from a fresh transaction and the closure is written to be re-runnable.

### 4.3 Walkthrough: 25 buyers, 10 units

```
T1  BEGIN
T1  INSERT inventory rows if missing
T1  SELECT ... FOR UPDATE            <- locks row, sees on_hand=10, reserved=0
T1  available = 10 >= 1 -> addReserved(1)
T2  BEGIN
T2  SELECT ... FOR UPDATE            <- blocks on T1's row lock
T1  INSERT order, reservations, movements
T1  COMMIT                           <- lock released, reserved=1
T2  ... resumes, re-reads reserved=1
...
T10 succeeds (reserved=10)
T11 available = 0 -> InsufficientStockError -> ROLLBACK
```

Because T2's `SELECT` runs after T1 commits, it observes T1's reservation. No read-then-write gap
exists. The test `never oversells: 10 units, 25 concurrent orders` asserts exactly this.

### 4.4 SKIP LOCKED for the sweeper

The reservation-expiry sweeper must not fight live checkout traffic. It selects candidate orders
with `FOR UPDATE SKIP LOCKED`, so it skips rows another transaction is working on and processes the
rest. Cancellation itself goes through the same locked path as a manual cancel.

---

## 5. Idempotency

### 5.1 Contract

`POST /api/orders` requires `Idempotency-Key`. The middleware (`src/middleware/idempotency.ts`)
implements a small state machine in the `idempotency_keys` table:

```
        ┌──────────────┐  handler ok + res.json  ┌─────────────┐
insert  │  IN_PROGRESS │ ──────────────────────► │  COMPLETED  │
───────►│  row         │                         │  status+body│
        └──────┬───────┘                         └──────┬──────┘
               │ handler threw                          │ same key
               ▼                                        ▼
          row deleted  ◄── client may retry       replay response
```

- Unique `(scope, key)` makes claiming atomic: `INSERT ... ON CONFLICT DO NOTHING`.
- A request fingerprint (SHA-256 of the stable body) distinguishes "same request" from "same key,
  different request" → `409 IDEMPOTENCY_CONFLICT`.
- In-flight duplicates get `409 IDEMPOTENCY_IN_PROGRESS` rather than blocking a connection.
- On handler failure the key row is deleted, so a genuine retry is allowed.
- `exposedHeaders: ['Idempotency-Replayed']` lets the browser client (and tests) observe replay.

### 5.2 Why the middleware must await the handler

Express 4 ignores returned promises, so the idempotency wrapper could not know when the handler
finished — it captured `res.json` but then immediately tried to mark the key complete while the
handler was still running. The fix was twofold:

1. `asyncHandler` **returns** the promise so wrappers can `await` completion (a rejected promise is
   still forwarded to `next`).
2. The wrapper restores `res.status`/`res.json` semantics and stores the captured body after the
   handler resolves.

This is a good example of a bug that only appears under concurrency: sequential replay tests pass
even when the key is never marked complete *if* the read path happens to see the stored body. The
concurrent duplicate test is what forced the correct implementation.

### 5.3 Defence in depth

`orders.idempotency_key` is also `UNIQUE`. Even if the middleware were bypassed, the database would
reject a second order with the same key.

---

## 6. Order lifecycle

```
                    ┌──────────────── cancel ────────────────┐
                    ▼                                        │
PENDING_PAYMENT ──pay──► PAID ──fulfil──► FULFILLED          │
      │                    │                                 │
      └───── cancel ───────┴──────── cancel ─────────────────┘
              │                         │
              ▼                         ▼
          CANCELLED                 REFUNDED
```

- `PENDING_PAYMENT -> PAID` creates a payment row with a gateway-style reference.
- `PAID -> FULFILLED` consumes reservations (on-hand and reserved both decrease).
- `PENDING_PAYMENT -> CANCELLED` releases reservations.
- `PAID -> REFUNDED` releases reservations, inserts a refund, marks the payment `REFUNDED`.
- Anything else returns `409 INVALID_STATE_TRANSITION`, including paying twice or fulfilling an
  unpaid order.

Reservations carry `expires_at = now() + RESERVATION_TTL_MINUTES`. The sweeper cancels expired
`PENDING_PAYMENT` orders, which is what stops an abandoned checkout from locking stock forever.

---

## 7. Transfers

A transfer is a two-phase move chosen so that stock is never counted in two warehouses at once:

1. **Dispatch** — lock source rows, assert availability, `on_hand -= qty`, write `TRANSFER_OUT`,
   create the transfer `IN_TRANSIT`. The units exist nowhere sellable.
2. **Receive** — lock destination rows, `on_hand += qty`, write `TRANSFER_IN`, status `COMPLETED`.
3. **Cancel** — only while `IN_TRANSIT`: `on_hand += qty` back at the source, `TRANSFER_IN` with a
   return note, status `CANCELLED`.

The status check happens **inside** the locked transaction, so two simultaneous `complete` calls
cannot both credit the destination: the loser sees `COMPLETED` and gets `409`.

---

## 8. Money

All prices are integer minor units in `BIGINT` columns. The column and DTO names keep their
historical `*Cents` suffix, but the unit depends on the dataset: the generic demo treats them as US
cents, while the shipped Tamil Nadu textile dataset uses **paise** and stores `currency = 'INR'` on
orders. The API never accepts a price from the client for order lines — it reads
`products.unit_price_cents` while holding the stock lock and recomputes line totals. This removes a
whole class of tampering and rounding bugs. Formatting happens only in the React layer
(`Intl.NumberFormat('en-IN', { currency: 'INR' })` for the Indian dataset).

Migration `002_trade_fields.sql` adds the B2B trade attributes without rewriting the applied
baseline: `products.hsn_code`, `products.gst_rate_percent`, `products.wholesale_price_cents`,
`customers.gstin`, `customers.shipping_address` and `customers.credit_limit_cents`. They are
nullable/defaulted, so generic payloads and the original seed keep working. GST is stored as a
percentage (not computed into the total) because the project models order totals as goods value;
tax-inclusive invoicing would be a separate, explicit step.

The `pg` driver returns `BIGINT` as strings by default; `pool.ts` installs a global type parser so
`BIGINT` becomes a JS number. Domain values are far below `Number.MAX_SAFE_INTEGER`; if monetary
values ever approached that, the parser would be scoped to non-money columns instead.

---

## 9. Auth and RBAC

- Passwords are bcrypt hashes (cost 10). Login is rate limited per IP.
- JWTs are HS256, signed with `JWT_SECRET`, containing `sub`, `email`, `role`, `name`, TTL 12h.
- `requireAuth` verifies the token and sets `req.user`; `requireRole(...)` gates routes. Roles are
  hierarchy-free: each route lists exactly who may call it, so adding a role is an explicit change.
- `PATCH /auth/users/:id` refuses self-demotion/self-deactivation, preventing an admin from locking
  themselves out.
- The client stores the token in `localStorage` for simplicity. In a hardening pass this would move
  to an httpOnly refresh cookie with short-lived access tokens; the API already separates auth
  middleware from route logic, so the change is contained.

---

## 10. Failure handling

| Failure | Behaviour |
| --- | --- |
| Validation error | `400 VALIDATION_ERROR` with field details |
| Missing/invalid token | `401 UNAUTHORIZED`; client clears session and redirects |
| Wrong role | `403 FORBIDDEN` |
| Unknown id | `404 NOT_FOUND` |
| Insufficient stock | `409 INSUFFICIENT_STOCK` + per-line `shortages` |
| Illegal transition | `409 INVALID_STATE_TRANSITION` |
| Unique violation (SKU, email, key) | mapped from PG `23505` to `409 CONFLICT` |
| Deadlock / serialisation | transaction retried with jitter, then `500` |
| Database down | `/api/health` returns `503`; requests fail fast |
| Process shutdown | SIGINT/SIGTERM drains HTTP, ends the pool, force-exits after 10s |

The server logs structured JSON (method, path, status, duration) and never logs request bodies, so
credentials cannot leak into logs.

---

## 11. Testing strategy

`server/tests` uses Node's built-in test runner with a real PostgreSQL database and the real HTTP
app — no mocks for the parts that matter. `startServer` listens on an ephemeral port; `setupDatabase`
resets the `public` schema, runs migrations, and creates a small fixture set (users, warehouse,
products, customers).

The suite is deliberately adversarial:

- **Concurrency**: `Promise.all` of 25 order creations against 10 units; asserts exactly 10
  successes and that reserved = 10.
- **Idempotency**: sequential replay, concurrent duplicate submissions, payload mismatch, missing
  header, handler failure.
- **Atomicity**: transfer dispatch/complete/cancel with intermediate stock assertions; double
  complete rejected.
- **State machine**: fulfil-before-pay, pay-twice, cancel-fulfilled.
- **Expiry**: manually backdate `expires_at`, run the sweeper, assert status and stock.
- **RBAC**: viewer write blocked, staff cancel blocked, viewer read allowed.

Run with `npm test`. The database is reset per run, so the suite is deterministic and repeatable.

---

## 12. Demo datasets

There are two seeders, deliberately separate from the test fixtures:

| Command | Data |
| --- | --- |
| `npm run db:seed` | Generic electronics/office demo; deterministic, used by the quick start |
| `npm run db:seed:tn` | Kaveri Silks & Textiles — Tamil Nadu textile retail/wholesale dataset |

Both are destructive and intended for development/demo databases. The TN seeder is plain SQL at
`server/src/db/seeds/tamil-nadu-textile.sql`, executed on one pooled client after pending migrations
by `server/src/db/seed-tamil-nadu.ts`. Keeping it as SQL means it can also be run with `psql` in CI
or a container without the TypeScript toolchain.

The TN dataset is built to exercise the domain, not just to look realistic:

- four warehouses with different stock profiles;
- 18 SKUs with HSN, GST, wholesale and retail prices;
- 10 customers with GSTIN, shipping address and credit limit;
- orders across every state, plus a refunded festival order;
- two completed and two in-transit transfers;
- an opening-balance movement for every inventory row and a full ledger for seeded orders/transfers;
- `SKU-KNC-001` at `WH-KPM-02` left at **3 on hand / 2 reserved**, so the oversell path is
  reproducible by hand exactly as the integration test reproduces it.

The frontend also ships a typed mock (`client/src/mocks/mockTamilNaduTextileData.ts`) for dashboard
and chart work that mirrors the API shapes.

---

## 13. What I would change at 10× scale

1. **Separate the sweeper** into a worker with a leader election or `pg_try_advisory_lock`, so web
   replicas do not duplicate sweep work.
2. **Partition `inventory_movements` by month** (or move to an append-only event store) once the
   ledger dominates table size; analytics already read it with bounded windows.
3. **Read replicas for analytics**, keeping the primary for locking writes.
4. **httpOnly cookies + refresh tokens** and per-user rate limits.
5. **Idempotency TTL cleanup** (a scheduled delete for keys older than 24h) — the table is small but
   unbounded today.
6. **Observability**: OpenTelemetry spans around transaction attempts, plus a metric for lock waits.

None of these change the invariants; they change how much traffic the same design can absorb.
