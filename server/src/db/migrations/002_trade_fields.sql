-- Trade-specific fields for the Tamil Nadu textile dataset.
--
-- The original schema deliberately kept the catalogue generic. These nullable/
-- zero-defaulted columns let the same API model Indian wholesale attributes
-- without breaking existing rows or requiring a separate product subtype.
-- Money remains integer minor units: paise when currency = 'INR'.

ALTER TABLE products
    ADD COLUMN hsn_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN gst_rate_percent NUMERIC(5, 2) NOT NULL DEFAULT 0
        CHECK (gst_rate_percent >= 0 AND gst_rate_percent <= 28),
    ADD COLUMN wholesale_price_cents BIGINT NOT NULL DEFAULT 0
        CHECK (wholesale_price_cents >= 0);

ALTER TABLE customers
    ADD COLUMN gstin TEXT NOT NULL DEFAULT '',
    ADD COLUMN shipping_address TEXT NOT NULL DEFAULT '',
    ADD COLUMN credit_limit_cents BIGINT NOT NULL DEFAULT 0
        CHECK (credit_limit_cents >= 0);

CREATE INDEX customers_gstin_idx ON customers (gstin) WHERE gstin <> '';
