-- ============================================================================
-- Smart Inventory, Order & Multi-Warehouse Management System
-- Migration 001 -- initial schema
--
-- Design notes
--  * Money is stored as integer minor units (cents) to avoid floating point
--    drift. The API exposes both the integer and a formatted decimal string.
--  * Status columns are TEXT + CHECK constraints instead of native enums so
--    new states can be added with a cheap constraint swap.
--  * Inventory keeps `quantity_on_hand` and `quantity_reserved` on the same
--    row. Availability is derived (on_hand - reserved) and the row is always
--    locked FOR UPDATE before mutation, which makes oversell impossible.
--  * Every stock mutation also writes an immutable `inventory_movements` row.
-- ============================================================================

CREATE TABLE users (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email         TEXT        NOT NULL UNIQUE,
    password_hash TEXT        NOT NULL,
    full_name     TEXT        NOT NULL,
    role          TEXT        NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')),
    is_active     BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE warehouses (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code       TEXT        NOT NULL UNIQUE,
    name       TEXT        NOT NULL,
    address    TEXT        NOT NULL DEFAULT '',
    is_active  BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE products (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku          TEXT        NOT NULL UNIQUE,
    name         TEXT        NOT NULL,
    description  TEXT        NOT NULL DEFAULT '',
    unit_price_cents BIGINT  NOT NULL CHECK (unit_price_cents >= 0),
    cost_price_cents BIGINT  NOT NULL DEFAULT 0 CHECK (cost_price_cents >= 0),
    reorder_level    INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    is_active    BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customers (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email      TEXT        NOT NULL UNIQUE,
    name       TEXT        NOT NULL,
    phone      TEXT        NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------------
CREATE TABLE inventory (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id         BIGINT      NOT NULL REFERENCES products(id)   ON DELETE RESTRICT,
    warehouse_id       BIGINT      NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    quantity_on_hand   BIGINT      NOT NULL DEFAULT 0,
    quantity_reserved  BIGINT      NOT NULL DEFAULT 0,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT inventory_qty_non_negative CHECK (quantity_on_hand >= 0 AND quantity_reserved >= 0),
    -- Invariant: we can never reserve more than we physically hold.
    CONSTRAINT inventory_reserved_le_on_hand CHECK (quantity_reserved <= quantity_on_hand),
    CONSTRAINT inventory_product_warehouse_unique UNIQUE (product_id, warehouse_id)
);

CREATE INDEX inventory_warehouse_idx ON inventory (warehouse_id);

CREATE TABLE inventory_movements (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id     BIGINT      NOT NULL REFERENCES products(id)   ON DELETE RESTRICT,
    warehouse_id   BIGINT      NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    type           TEXT        NOT NULL CHECK (type IN (
                       'RECEIPT', 'ADJUSTMENT', 'SALE', 'RESERVATION', 'RELEASE',
                       'TRANSFER_OUT', 'TRANSFER_IN', 'RETURN')),
    quantity_delta BIGINT      NOT NULL,          -- signed, applied to on_hand
    reserved_delta BIGINT      NOT NULL DEFAULT 0, -- signed, applied to reserved
    reference_type TEXT        NOT NULL DEFAULT '',
    reference_id   BIGINT,
    note           TEXT        NOT NULL DEFAULT '',
    created_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX inventory_movements_product_idx ON inventory_movements (product_id, created_at DESC);
CREATE INDEX inventory_movements_ref_idx     ON inventory_movements (reference_type, reference_id);

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
CREATE TABLE orders (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_number    TEXT        NOT NULL UNIQUE,
    customer_id     BIGINT      NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    warehouse_id    BIGINT      NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    status          TEXT        NOT NULL CHECK (status IN (
                        'PENDING_PAYMENT', 'PAID', 'FULFILLED', 'CANCELLED', 'REFUNDED')),
    subtotal_cents  BIGINT      NOT NULL CHECK (subtotal_cents >= 0),
    total_cents     BIGINT      NOT NULL CHECK (total_cents >= 0),
    currency        TEXT        NOT NULL DEFAULT 'USD',
    notes           TEXT        NOT NULL DEFAULT '',
    idempotency_key TEXT        UNIQUE,       -- NULLs are distinct in PostgreSQL
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    paid_at         TIMESTAMPTZ,
    fulfilled_at    TIMESTAMPTZ,
    cancelled_at    TIMESTAMPTZ
);

CREATE INDEX orders_created_at_idx  ON orders (created_at DESC);
CREATE INDEX orders_status_idx      ON orders (status);
CREATE INDEX orders_customer_idx    ON orders (customer_id);

CREATE TABLE order_items (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id        BIGINT NOT NULL REFERENCES orders(id)   ON DELETE CASCADE,
    product_id      BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents BIGINT NOT NULL CHECK (unit_price_cents >= 0),
    line_total_cents BIGINT NOT NULL CHECK (line_total_cents >= 0),
    CONSTRAINT order_items_unique_product UNIQUE (order_id, product_id)
);

-- Reservations are first class so that "reserve" and "release" are auditable,
-- and so an abandoned order can be swept by a background expiry job.
CREATE TABLE inventory_reservations (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id     BIGINT NOT NULL REFERENCES orders(id)   ON DELETE CASCADE,
    order_item_id BIGINT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
    product_id   BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    warehouse_id BIGINT NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    quantity     INTEGER NOT NULL CHECK (quantity > 0),
    status       TEXT NOT NULL DEFAULT 'ACTIVE'
                 CHECK (status IN ('ACTIVE', 'RELEASED', 'CONSUMED')),
    expires_at   TIMESTAMPTZ NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT inventory_reservations_unique_item UNIQUE (order_item_id)
);

CREATE INDEX inventory_reservations_active_idx ON inventory_reservations (status, expires_at);

CREATE TABLE order_status_history (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id    BIGINT      NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status   TEXT        NOT NULL,
    reason      TEXT        NOT NULL DEFAULT '',
    changed_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX order_status_history_order_idx ON order_status_history (order_id, created_at);

CREATE TABLE payments (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id        BIGINT      NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    amount_cents    BIGINT      NOT NULL CHECK (amount_cents > 0),
    method          TEXT        NOT NULL CHECK (method IN ('CARD', 'BANK_TRANSFER', 'CASH', 'WALLET')),
    status          TEXT        NOT NULL DEFAULT 'SUCCEEDED'
                    CHECK (status IN ('SUCCEEDED', 'REFUNDED')),
    transaction_ref TEXT        NOT NULL UNIQUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id      BIGINT      NOT NULL REFERENCES orders(id)  ON DELETE RESTRICT,
    payment_id    BIGINT      NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    amount_cents  BIGINT      NOT NULL CHECK (amount_cents > 0),
    reason        TEXT        NOT NULL DEFAULT '',
    status        TEXT        NOT NULL DEFAULT 'COMPLETED'
                  CHECK (status IN ('COMPLETED', 'FAILED')),
    processed_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Warehouse to warehouse transfers
-- ---------------------------------------------------------------------------
CREATE TABLE stock_transfers (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transfer_number   TEXT   NOT NULL UNIQUE,
    from_warehouse_id BIGINT NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    to_warehouse_id   BIGINT NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    status            TEXT   NOT NULL CHECK (status IN ('IN_TRANSIT', 'COMPLETED', 'CANCELLED')),
    note              TEXT   NOT NULL DEFAULT '',
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ,
    cancelled_at      TIMESTAMPTZ,
    CONSTRAINT stock_transfers_distinct_warehouses CHECK (from_warehouse_id <> to_warehouse_id)
);

CREATE TABLE stock_transfer_items (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    transfer_id BIGINT  NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id  BIGINT  NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity    INTEGER NOT NULL CHECK (quantity > 0),
    CONSTRAINT stock_transfer_items_unique_product UNIQUE (transfer_id, product_id)
);

-- ---------------------------------------------------------------------------
-- Idempotency ledger
--
-- Records Idempotency-Key header + request fingerprint + captured response so
-- a retried request replays the original result instead of double reserving
-- stock or double charging. Unique (scope, key) is the correctness primitive.
-- ---------------------------------------------------------------------------
CREATE TABLE idempotency_keys (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scope           TEXT        NOT NULL,
    key             TEXT        NOT NULL,
    request_hash    TEXT        NOT NULL,
    status          TEXT        NOT NULL DEFAULT 'IN_PROGRESS'
                    CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
    response_status INTEGER,
    response_body   JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    CONSTRAINT idempotency_unique_scope_key UNIQUE (scope, key)
);

CREATE INDEX idempotency_created_idx ON idempotency_keys (created_at);

-- ---------------------------------------------------------------------------
-- Sequence-backed human readable numbers (order / transfer)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE order_number_seq    START 1000;
CREATE SEQUENCE transfer_number_seq START 1000;

-- Keep updated_at fresh without relying on every call site.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_updated_at       BEFORE UPDATE ON users       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER warehouses_updated_at  BEFORE UPDATE ON warehouses  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER products_updated_at    BEFORE UPDATE ON products    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER inventory_updated_at   BEFORE UPDATE ON inventory   FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER orders_updated_at      BEFORE UPDATE ON orders      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER reservations_updated_at BEFORE UPDATE ON inventory_reservations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
