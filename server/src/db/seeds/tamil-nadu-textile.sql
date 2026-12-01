-- ============================================================================
-- Kaveri Silks & Textiles Pvt. Ltd. -- Tamil Nadu demo dataset
--
-- Target schema: migrations 001 + 002 of this repository.
-- Money is stored in integer minor units. For this dataset the minor unit is
-- paise, so ₹42,999.00 is 4_299_900.
--
-- The script is destructive: it truncates every domain table first. Run it
-- only against a development/demo database.
--
-- Role mapping used by the existing RBAC model:
--   SUPER_ADMIN        -> ADMIN
--   WAREHOUSE_MANAGER  -> MANAGER
--   SALES_EXECUTIVE    -> STAFF
--   INVENTORY_AUDITOR  -> VIEWER
-- ============================================================================

BEGIN;

TRUNCATE refunds, payments, inventory_reservations, order_status_history, order_items,
         orders, stock_transfer_items, stock_transfers, inventory_movements, inventory,
         customers, products, warehouses, idempotency_keys, users
RESTART IDENTITY CASCADE;

-- ---------------------------------------------------------------------------
-- Users
-- Demo passwords (bcrypt cost 10):
--   admin@stockpilot.dev       Admin123!
--   manager@stockpilot.dev     Manager123!
--   staff@stockpilot.dev       Staff123!
--   viewer@stockpilot.dev      Viewer123!
--   md@kaverisilks.test        SuperAdmin123!
--   manager.kanchipuram@...    Manager123!
--   manager.tiruppur@...       Manager123!
--   manager.madurai@...        Manager123!
--   sales.wholesale@...        Sales123!
--   auditor@...                Audit123!
-- ---------------------------------------------------------------------------
INSERT INTO users (email, password_hash, full_name, role, is_active, created_at) VALUES
  ('admin@stockpilot.dev', '$2a$10$JqDexNFlQCB7h3LPC7ay/e.ckI5S2EuMEHSxxhluKbutXwQ0O3EZW',
   'K. Raghavan — Managing Director (SUPER_ADMIN)', 'ADMIN', TRUE, now() - interval '120 days'),
  ('manager@stockpilot.dev', '$2a$10$HDm4hqQuCodMWx2NmXq6euty71jzFl6nPn1.8jS.lCL4rwpg.OOmy',
   'Lakshmi Narayanan — Chennai Central Hub (WAREHOUSE_MANAGER)', 'MANAGER', TRUE, now() - interval '110 days'),
  ('staff@stockpilot.dev', '$2a$10$580FBWc7/FY648SG3FxJgeDEKsXXSk7GXjJOtJFWNSP.ei3JgePiO',
   'Divya Prakash — Retail Sales Executive (SALES_EXECUTIVE)', 'STAFF', TRUE, now() - interval '90 days'),
  ('viewer@stockpilot.dev', '$2a$10$EDyMsfcJJLxO4wYNmslRAOO0/ih9gfJQN1gekj.cKgx.Ui0H.HBxS',
   'V. Subbulakshmi — Inventory Auditor (INVENTORY_AUDITOR)', 'VIEWER', TRUE, now() - interval '85 days'),
  ('md@kaverisilks.test', '$2a$10$rsndQGclHTCub4/.PzHou.pFvJFWKpY3..Ock8AMr3xZ/u1szvzn6',
   'R. Kaveri — Managing Director (SUPER_ADMIN)', 'ADMIN', TRUE, now() - interval '120 days'),
  ('manager.kanchipuram@kaverisilks.test', '$2a$10$HDm4hqQuCodMWx2NmXq6euty71jzFl6nPn1.8jS.lCL4rwpg.OOmy',
   'S. Meenakshi — Kanchipuram Silk Vault (WAREHOUSE_MANAGER)', 'MANAGER', TRUE, now() - interval '100 days'),
  ('manager.tiruppur@kaverisilks.test', '$2a$10$HDm4hqQuCodMWx2NmXq6euty71jzFl6nPn1.8jS.lCL4rwpg.OOmy',
   'R. Karthik — Tiruppur Knitwear Depot (WAREHOUSE_MANAGER)', 'MANAGER', TRUE, now() - interval '100 days'),
  ('manager.madurai@kaverisilks.test', '$2a$10$HDm4hqQuCodMWx2NmXq6euty71jzFl6nPn1.8jS.lCL4rwpg.OOmy',
   'M. Alagappan — Madurai South Distribution (WAREHOUSE_MANAGER)', 'MANAGER', TRUE, now() - interval '100 days'),
  ('sales.wholesale@kaverisilks.test', '$2a$10$580FBWc7/FY648SG3FxJgeDEKsXXSk7GXjJOtJFWNSP.ei3JgePiO',
   'Arun Kumar — B2B Wholesale Sales (SALES_EXECUTIVE)', 'STAFF', TRUE, now() - interval '80 days'),
  ('auditor@kaverisilks.test', '$2a$10$EDyMsfcJJLxO4wYNmslRAOO0/ih9gfJQN1gekj.cKgx.Ui0H.HBxS',
   'P. Sundaram — Inventory Auditor (INVENTORY_AUDITOR)', 'VIEWER', TRUE, now() - interval '75 days');

-- ---------------------------------------------------------------------------
-- Warehouses
-- ---------------------------------------------------------------------------
INSERT INTO warehouses (code, name, address, is_active, created_at) VALUES
  ('WH-CHN-01', 'Chennai Central Hub',
   'No. 42, Usman Road, T. Nagar, Chennai, Tamil Nadu 600017', TRUE, now() - interval '120 days'),
  ('WH-KPM-02', 'Kanchipuram Weaving & Silk Vault',
   'No. 7, Gandhi Road, Kanchipuram, Tamil Nadu 631502', TRUE, now() - interval '120 days'),
  ('WH-TPR-03', 'Tiruppur Knitwear & Cotton Depot',
   'SF No. 118, Avinashi Road, Tiruppur, Tamil Nadu 641604', TRUE, now() - interval '120 days'),
  ('WH-MDU-04', 'Madurai South Distribution Center',
   'No. 21, Bypass Road, Madurai, Tamil Nadu 625010', TRUE, now() - interval '120 days');

-- ---------------------------------------------------------------------------
-- Products (retail price = unit_price_cents; wholesale price is separate)
-- ---------------------------------------------------------------------------
INSERT INTO products
  (sku, name, description, hsn_code, gst_rate_percent, unit_price_cents,
   wholesale_price_cents, cost_price_cents, reorder_level, is_active, created_at)
VALUES
  ('SKU-KNC-001', 'Kanchi Korvai Bridal Pattu — Maroon/Gold',
   'Pure Kanchipuram silk, korvai border, zari pallu. HSN 5407 · GST 5% · Wholesale ₹32,500 · MRP ₹42,999.',
   '5407', 5.00, 4299900, 3250000, 3100000, 5, TRUE, now() - interval '120 days'),
  ('SKU-KNC-002', 'Kanchi Zari Silk Saree — Emerald',
   'Pure silk with tested zari, traditional temple border. HSN 5407 · GST 5% · Wholesale ₹21,900 · MRP ₹28,999.',
   '5407', 5.00, 2899900, 2190000, 2050000, 8, TRUE, now() - interval '120 days'),
  ('SKU-ARN-003', 'Arani Soft Silk Saree — Rose',
   'Lightweight Arani soft silk, ideal for gifting and festive retail. HSN 5407 · GST 5% · Wholesale ₹9,800 · MRP ₹13,499.',
   '5407', 5.00, 1349900, 980000, 900000, 12, TRUE, now() - interval '115 days'),
  ('SKU-COI-004', 'Coimbatore Soft Silk Saree — Teal',
   'Coimbatore soft silk with contrast border. HSN 5407 · GST 5% · Wholesale ₹8,900 · MRP ₹12,999.',
   '5407', 5.00, 1299900, 890000, 820000, 12, TRUE, now() - interval '115 days'),
  ('SKU-MDU-005', 'Madurai Sungudi Cotton Saree — Mustard',
   'Hand block Sungudi print, pure cotton, daily and festive wear. HSN 5208 · GST 5% · Wholesale ₹1,850 · MRP ₹2,499.',
   '5208', 5.00, 249900, 185000, 160000, 40, TRUE, now() - interval '110 days'),
  ('SKU-MDU-006', 'Madurai Sungudi Border Saree — Indigo',
   'Sungudi cotton with contrast zari border. HSN 5208 · GST 5% · Wholesale ₹2,300 · MRP ₹3,199.',
   '5208', 5.00, 319900, 230000, 200000, 30, TRUE, now() - interval '110 days'),
  ('SKU-TPR-007', 'Tiruppur Combed Cotton Polo — Navy (Single)',
   '180 GSM combed cotton polo, single-piece retail pack. HSN 6105 · GST 5% · Wholesale ₹280 · MRP ₹399.',
   '6105', 5.00, 39900, 28000, 22000, 200, TRUE, now() - interval '105 days'),
  ('SKU-TPR-008', 'Tiruppur Cotton T-Shirt — Bulk Pack of 10',
   'Round-neck 180 GSM cotton tees, mixed sizes, wholesale pack. HSN 6109 · GST 5% · Wholesale ₹2,450 · MRP ₹3,499.',
   '6109', 5.00, 349900, 245000, 210000, 120, TRUE, now() - interval '105 days'),
  ('SKU-TPR-009', 'Tiruppur Kids Cotton T-Shirt — 2–4Y',
   'Soft combed cotton kids tee, retail single unit. HSN 6109 · GST 5% · Wholesale ₹190 · MRP ₹279.',
   '6109', 5.00, 27900, 19000, 15000, 180, TRUE, now() - interval '105 days'),
  ('SKU-SLM-010', 'Salem Pure Cotton Veshti — 3.6m',
   'Traditional 3.6m pure cotton veshti, starched finish. HSN 5208 · GST 5% · Wholesale ₹620 · MRP ₹899.',
   '5208', 5.00, 89900, 62000, 50000, 80, TRUE, now() - interval '100 days'),
  ('SKU-SLM-011', 'Salem Veshti & Angavastram Set — 4.0m',
   'Pure cotton 4.0m veshti with matching angavastram. HSN 5208 · GST 5% · Wholesale ₹1,150 · MRP ₹1,649.',
   '5208', 5.00, 164900, 115000, 95000, 60, TRUE, now() - interval '100 days'),
  ('SKU-ERD-012', 'Erode Handloom Bedsheet — Single',
   'Handloom cotton single bedsheet with one pillow cover. HSN 6302 · GST 5% · Wholesale ₹690 · MRP ₹999.',
   '6302', 5.00, 99900, 69000, 55000, 90, TRUE, now() - interval '95 days'),
  ('SKU-ERD-013', 'Erode Handloom Lungi — Checkered',
   'Soft handloom cotton lungi, 2.0m, assorted checks. HSN 6203 · GST 5% · Wholesale ₹340 · MRP ₹499.',
   '6203', 5.00, 49900, 34000, 27000, 150, TRUE, now() - interval '95 days'),
  ('SKU-CHT-014', 'Chettinad Cotton Dress Material — Unstitched',
   'Unstitched top, bottom and dupatta set in Chettinad cotton. HSN 5208 · GST 5% · Wholesale ₹780 · MRP ₹1,199.',
   '5208', 5.00, 119900, 78000, 65000, 70, TRUE, now() - interval '90 days'),
  ('SKU-KNC-015', 'Kanchipuram Bridal Silk Saree — Temple Border',
   'Heirloom bridal Kanchipuram silk with temple border and rich pallu. HSN 5407 · GST 5% · Wholesale ₹36,500 · MRP ₹49,999.',
   '5407', 5.00, 4999900, 3650000, 3450000, 4, TRUE, now() - interval '90 days'),
  ('SKU-TPR-016', 'Tiruppur Cotton Shorts — Men (Single)',
   'Combed cotton casual shorts, single retail unit. HSN 6103 · GST 5% · Wholesale ₹240 · MRP ₹349.',
   '6103', 5.00, 34900, 24000, 19000, 160, TRUE, now() - interval '85 days'),
  ('SKU-MDU-017', 'Madurai Handloom Towel Set — 2 Pieces',
   'Handloom cotton bath and hand towel set. HSN 6302 · GST 5% · Wholesale ₹410 · MRP ₹599.',
   '6302', 5.00, 59900, 41000, 33000, 100, TRUE, now() - interval '85 days'),
  ('SKU-CHN-018', 'Chennai Boutique Blouse Piece — Zari',
   'Unstitched zari blouse piece, 1m, coordinated with Kanchipuram silks. HSN 5407 · GST 5% · Wholesale ₹520 · MRP ₹799.',
   '5407', 5.00, 79900, 52000, 42000, 75, TRUE, now() - interval '80 days');

-- ---------------------------------------------------------------------------
-- Opening stock across all four warehouses.
-- Warehouse factor keeps the silk vault and knitwear depot realistic.
-- ---------------------------------------------------------------------------
WITH base(sku, qty) AS (VALUES
  ('SKU-KNC-001', 20), ('SKU-KNC-002', 18), ('SKU-ARN-003', 40), ('SKU-COI-004', 36),
  ('SKU-MDU-005', 120), ('SKU-MDU-006', 90), ('SKU-TPR-007', 900), ('SKU-TPR-008', 600),
  ('SKU-TPR-009', 500), ('SKU-SLM-010', 300), ('SKU-SLM-011', 220), ('SKU-ERD-012', 180),
  ('SKU-ERD-013', 400), ('SKU-CHT-014', 160), ('SKU-KNC-015', 10), ('SKU-TPR-016', 350),
  ('SKU-MDU-017', 300), ('SKU-CHN-018', 150)
)
INSERT INTO inventory (product_id, warehouse_id, quantity_on_hand, quantity_reserved, updated_at)
SELECT p.id, w.id,
       GREATEST(1, ROUND(b.qty * CASE w.code
         WHEN 'WH-CHN-01' THEN 1.00
         WHEN 'WH-KPM-02' THEN 0.35
         WHEN 'WH-TPR-03' THEN 1.20
         WHEN 'WH-MDU-04' THEN 0.80
       END)::int),
       0,
       now() - interval '60 days'
  FROM base b
  JOIN products p ON p.sku = b.sku
 CROSS JOIN warehouses w;

-- Deliberate edge cases: low-stock bridal saree, deep Sungudi/knitwear stock.
UPDATE inventory i
   SET quantity_on_hand = v.qty
  FROM (VALUES
    ('SKU-KNC-001', 'WH-KPM-02', 3),    -- only 3 bridal sarees left; 2 are reserved below
    ('SKU-KNC-002', 'WH-KPM-02', 12),
    ('SKU-KNC-015', 'WH-KPM-02', 8),
    ('SKU-MDU-005', 'WH-MDU-04', 240),
    ('SKU-MDU-006', 'WH-MDU-04', 120),
    ('SKU-MDU-017', 'WH-MDU-04', 300),
    ('SKU-TPR-007', 'WH-TPR-03', 900),
    ('SKU-TPR-008', 'WH-TPR-03', 600),
    ('SKU-TPR-009', 'WH-TPR-03', 500),
    ('SKU-CHN-018', 'WH-CHN-01', 150)
  ) AS v(sku, code, qty)
  JOIN products p ON p.sku = v.sku
  JOIN warehouses w ON w.code = v.code
 WHERE i.product_id = p.id AND i.warehouse_id = w.id;

-- Opening balance ledger entries.
INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT i.product_id, i.warehouse_id, 'RECEIPT', i.quantity_on_hand, 0,
       'OPENING_STOCK', NULL, 'Opening balance — Kaveri Silks & Textiles',
       (SELECT id FROM users WHERE email = 'admin@stockpilot.dev'),
       now() - interval '60 days'
  FROM inventory i;

-- ---------------------------------------------------------------------------
-- B2B and B2C customers
-- ---------------------------------------------------------------------------
INSERT INTO customers
  (name, email, phone, gstin, shipping_address, credit_limit_cents, created_at)
VALUES
  ('Meenakshi Silks Madurai', 'accounts@meenakshisilks.test', '+91 452 234 7811',
   '33AABCM1234E1Z5', 'No. 18, West Masi Street, Madurai, Tamil Nadu 625001', 50000000, now() - interval '100 days'),
  ('Nellai Tex Tirunelveli', 'orders@nellai-tex.test', '+91 462 233 1904',
   '33AACCN5678F1Z2', 'No. 55, Trivandrum Road, Tirunelveli, Tamil Nadu 627002', 35000000, now() - interval '95 days'),
  ('Kovai Fashion Mart', 'buying@kovaifashion.test', '+91 422 254 6720',
   '33AADCK9012G1Z8', 'No. 112, Cross Cut Road, Gandhipuram, Coimbatore, Tamil Nadu 641012', 40000000, now() - interval '90 days'),
  ('Chennai Silks & Sarees', 'purchase@chennaisilks.test', '+91 44 2434 5566',
   '33AAECC3456H1Z1', 'No. 7, Ranganathan Street, T. Nagar, Chennai, Tamil Nadu 600017', 75000000, now() - interval '85 days'),
  ('Thanjavur Weaves', 'hello@thanjavurweaves.test', '+91 4362 230 911',
   '33AAFCT7890J1Z4', 'No. 22, South Main Street, Thanjavur, Tamil Nadu 613001', 20000000, now() - interval '80 days'),
  ('Salem Cotton House', 'trade@salemcotton.test', '+91 427 226 4408',
   '33AAGCS2345K1Z7', 'No. 9, Omalur Main Road, Salem, Tamil Nadu 636009', 25000000, now() - interval '75 days'),
  ('Tiruppur Export Knits', 'exports@tiruppurknits.test', '+91 421 247 8822',
   '33AAHCT6789L1Z3', 'SF No. 44, SIDCO Industrial Estate, Tiruppur, Tamil Nadu 641604', 60000000, now() - interval '70 days'),
  ('Erode Handloom Co-op', 'coop@erodehandloom.test', '+91 424 222 7130',
   '33AAJCE1234M1Z6', 'No. 31, Brough Road, Erode, Tamil Nadu 638001', 15000000, now() - interval '65 days'),
  ('Kanchi Silk Boutique', 'boutique@kanchisilk.test', '+91 44 2722 1188',
   '33AAKCK5678N1Z9', 'No. 3, Gandhi Road, Kanchipuram, Tamil Nadu 631502', 30000000, now() - interval '60 days'),
  ('Madurai Sungudi Collective', 'collective@sungudi.test', '+91 452 260 4455',
   '33AALCM9012P1Z2', 'No. 67, East Chitrai Street, Madurai, Tamil Nadu 625001', 18000000, now() - interval '55 days');

-- ---------------------------------------------------------------------------
-- Orders -- deliberately covering every state and the edge cases
-- ---------------------------------------------------------------------------
INSERT INTO orders
  (order_number, customer_id, warehouse_id, status, subtotal_cents, total_cents,
   currency, notes, idempotency_key, created_by, created_at,
   paid_at, fulfilled_at, cancelled_at)
VALUES
  ('SO-001041', (SELECT id FROM customers WHERE email = 'accounts@meenakshisilks.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-KPM-02'), 'PENDING_PAYMENT', 0, 0, 'INR',
   'Bridal saree enquiry — stock held for payment confirmation',
   '8f14e45f-ea4f-4c8f-b2d4-8a3c1b2d3e4f',
   (SELECT id FROM users WHERE email = 'staff@stockpilot.dev'),
   now() - interval '2 hours', NULL, NULL, NULL),

  ('SO-001042', (SELECT id FROM customers WHERE email = 'buying@kovaifashion.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'PAID', 0, 0, 'INR',
   'Retail restock — payment captured, awaiting dispatch',
   'c9f0f895-fb98-4f0e-9b2d-7e6a5d4c3b2a',
   (SELECT id FROM users WHERE email = 'manager@stockpilot.dev'),
   now() - interval '1 day', now() - interval '23 hours', NULL, NULL),

  ('SO-001043', (SELECT id FROM customers WHERE email = 'orders@nellai-tex.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-MDU-04'), 'REFUNDED', 0, 0, 'INR',
   'Festival bulk order — cancelled by boutique, full refund issued',
   NULL,
   (SELECT id FROM users WHERE email = 'manager.madurai@kaverisilks.test'),
   now() - interval '5 days', now() - interval '5 days' + interval '1 hour',
   NULL, now() - interval '4 days'),

  ('SO-001044', (SELECT id FROM customers WHERE email = 'purchase@chennaisilks.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-TPR-03'), 'CANCELLED', 0, 0, 'INR',
   'Wholesale trial order — cancelled before payment',
   NULL,
   (SELECT id FROM users WHERE email = 'staff@stockpilot.dev'),
   now() - interval '3 days', NULL, NULL, now() - interval '3 days' + interval '2 hours'),

  ('SO-001045', (SELECT id FROM customers WHERE email = 'buying@kovaifashion.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-TPR-03'), 'FULFILLED', 0, 0, 'INR',
   'Knitwear replenishment — dispatched from Tiruppur',
   NULL,
   (SELECT id FROM users WHERE email = 'manager.tiruppur@kaverisilks.test'),
   now() - interval '7 days', now() - interval '7 days' + interval '1 hour',
   now() - interval '6 days', NULL),

  ('SO-001046', (SELECT id FROM customers WHERE email = 'accounts@meenakshisilks.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'FULFILLED', 0, 0, 'INR',
   'Chennai boutique dispatch — bridal saree and blouse piece',
   NULL,
   (SELECT id FROM users WHERE email = 'manager@stockpilot.dev'),
   now() - interval '10 days', now() - interval '10 days' + interval '1 hour',
   now() - interval '9 days', NULL),

  ('SO-001047', (SELECT id FROM customers WHERE email = 'boutique@kanchisilk.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-KPM-02'), 'FULFILLED', 0, 0, 'INR',
   'Bridal silk dispatch from the Kanchipuram vault',
   NULL,
   (SELECT id FROM users WHERE email = 'manager.kanchipuram@kaverisilks.test'),
   now() - interval '12 days', now() - interval '12 days' + interval '1 hour',
   now() - interval '11 days', NULL),

  ('SO-001048', (SELECT id FROM customers WHERE email = 'collective@sungudi.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-MDU-04'), 'FULFILLED', 0, 0, 'INR',
   'Sungudi wholesale replenishment — Madurai south',
   NULL,
   (SELECT id FROM users WHERE email = 'manager.madurai@kaverisilks.test'),
   now() - interval '15 days', now() - interval '15 days' + interval '1 hour',
   now() - interval '14 days', NULL),

  ('SO-001049', (SELECT id FROM customers WHERE email = 'trade@salemcotton.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'FULFILLED', 0, 0, 'INR',
   'Veshti and bedsheet retail order — Chennai flagship',
   NULL,
   (SELECT id FROM users WHERE email = 'manager@stockpilot.dev'),
   now() - interval '20 days', now() - interval '20 days' + interval '1 hour',
   now() - interval '19 days', NULL),

  ('SO-001050', (SELECT id FROM customers WHERE email = 'hello@thanjavurweaves.test'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'CANCELLED', 0, 0, 'INR',
   'Dress material order — cancelled by boutique before payment',
   NULL,
   (SELECT id FROM users WHERE email = 'staff@stockpilot.dev'),
   now() - interval '25 days', NULL, NULL, now() - interval '25 days' + interval '3 hours');

INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, line_total_cents)
SELECT o.id, p.id, v.qty, p.unit_price_cents, p.unit_price_cents * v.qty
  FROM (VALUES
    ('SO-001041', 'SKU-KNC-001', 2),
    ('SO-001042', 'SKU-KNC-002', 1),
    ('SO-001042', 'SKU-CHN-018', 10),
    ('SO-001043', 'SKU-MDU-005', 20),
    ('SO-001043', 'SKU-MDU-017', 10),
    ('SO-001044', 'SKU-TPR-008', 5),
    ('SO-001045', 'SKU-TPR-007', 12),
    ('SO-001045', 'SKU-TPR-009', 8),
    ('SO-001046', 'SKU-KNC-001', 2),
    ('SO-001046', 'SKU-CHN-018', 4),
    ('SO-001047', 'SKU-KNC-015', 1),
    ('SO-001048', 'SKU-MDU-005', 10),
    ('SO-001049', 'SKU-SLM-010', 20),
    ('SO-001049', 'SKU-ERD-012', 10),
    ('SO-001050', 'SKU-CHT-014', 15)
  ) AS v(order_number, sku, qty)
  JOIN orders o ON o.order_number = v.order_number
  JOIN products p ON p.sku = v.sku;

UPDATE orders o
   SET subtotal_cents = s.total_cents,
       total_cents = s.total_cents
  FROM (SELECT order_id, SUM(line_total_cents)::bigint AS total_cents
          FROM order_items GROUP BY order_id) s
 WHERE o.id = s.order_id;

-- ---------------------------------------------------------------------------
-- Reservations
-- PENDING_PAYMENT + PAID remain ACTIVE; FULFILLED consumed; cancellations released.
-- ---------------------------------------------------------------------------
INSERT INTO inventory_reservations
  (order_id, order_item_id, product_id, warehouse_id, quantity, status,
   expires_at, created_at, updated_at)
SELECT o.id, oi.id, oi.product_id, o.warehouse_id, oi.quantity,
       CASE o.status
         WHEN 'FULFILLED' THEN 'CONSUMED'
         WHEN 'CANCELLED' THEN 'RELEASED'
         WHEN 'REFUNDED' THEN 'RELEASED'
         ELSE 'ACTIVE'
       END,
       CASE o.status
         WHEN 'PENDING_PAYMENT' THEN now() + interval '30 minutes'
         WHEN 'PAID' THEN now() + interval '24 hours'
         ELSE o.created_at + interval '30 minutes'
       END,
       o.created_at, o.created_at
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
 WHERE o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

-- Active reservations are reflected in inventory.quantity_reserved.
UPDATE inventory i
   SET quantity_reserved = r.qty
  FROM (SELECT warehouse_id, product_id, SUM(quantity)::bigint AS qty
          FROM inventory_reservations
         WHERE status = 'ACTIVE'
         GROUP BY warehouse_id, product_id) r
 WHERE i.warehouse_id = r.warehouse_id AND i.product_id = r.product_id;

-- Fulfilled orders reduce physical on-hand stock.
UPDATE inventory i
   SET quantity_on_hand = i.quantity_on_hand - s.qty
  FROM (SELECT o.warehouse_id, oi.product_id, SUM(oi.quantity)::bigint AS qty
          FROM orders o
          JOIN order_items oi ON oi.order_id = o.id
         WHERE o.status = 'FULFILLED'
           AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050'
         GROUP BY o.warehouse_id, oi.product_id) s
 WHERE i.warehouse_id = s.warehouse_id AND i.product_id = s.product_id;

-- ---------------------------------------------------------------------------
-- Order status history
-- ---------------------------------------------------------------------------
INSERT INTO order_status_history (order_id, from_status, to_status, reason, changed_by, created_at)
SELECT o.id, NULL, 'PENDING_PAYMENT', 'Order placed — stock reserved', o.created_by, o.created_at
  FROM orders o WHERE o.order_number BETWEEN 'SO-001041' AND 'SO-001050'
UNION ALL
SELECT o.id, 'PENDING_PAYMENT', 'PAID', 'Payment captured', o.created_by, o.paid_at
  FROM orders o WHERE o.paid_at IS NOT NULL AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050'
UNION ALL
SELECT o.id, 'PAID', 'FULFILLED', 'Goods dispatched from warehouse', o.created_by, o.fulfilled_at
  FROM orders o WHERE o.fulfilled_at IS NOT NULL AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050'
UNION ALL
SELECT o.id, 'PENDING_PAYMENT', 'CANCELLED', 'Cancelled before payment — stock released', o.created_by, o.cancelled_at
  FROM orders o WHERE o.status = 'CANCELLED' AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050'
UNION ALL
SELECT o.id, 'PAID', 'REFUNDED', 'Festival order cancelled — full refund completed', o.created_by, o.cancelled_at
  FROM orders o WHERE o.status = 'REFUNDED' AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

-- ---------------------------------------------------------------------------
-- Payments and refunds
-- ---------------------------------------------------------------------------
INSERT INTO payments (order_id, amount_cents, method, status, transaction_ref, created_at)
SELECT o.id, o.total_cents,
       CASE o.order_number
         WHEN 'SO-001042' THEN 'BANK_TRANSFER'
         WHEN 'SO-001043' THEN 'CARD'
         WHEN 'SO-001045' THEN 'CARD'
         WHEN 'SO-001046' THEN 'WALLET'
         WHEN 'SO-001047' THEN 'BANK_TRANSFER'
         WHEN 'SO-001048' THEN 'CASH'
         ELSE 'CARD'
       END,
       CASE WHEN o.status = 'REFUNDED' THEN 'REFUNDED' ELSE 'SUCCEEDED' END,
       'PAY-TN-' || right(o.order_number, 6),
       o.paid_at
  FROM orders o
 WHERE o.paid_at IS NOT NULL AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

INSERT INTO refunds (order_id, payment_id, amount_cents, reason, status, processed_by, created_at)
SELECT o.id, p.id, o.total_cents,
       'Festival bulk order cancelled by customer — full refund',
       'COMPLETED',
       (SELECT id FROM users WHERE email = 'manager.madurai@kaverisilks.test'),
       o.cancelled_at
  FROM orders o
  JOIN payments p ON p.order_id = o.id
 WHERE o.status = 'REFUNDED' AND o.order_number = 'SO-001043';

-- ---------------------------------------------------------------------------
-- Order movement ledger
-- RESERVATION for every seeded order; RELEASE for cancelled/refunded; SALE for fulfilled.
-- ---------------------------------------------------------------------------
INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT oi.product_id, o.warehouse_id, 'RESERVATION', 0, oi.quantity,
       'ORDER', o.id, 'Reserved for ' || o.order_number, o.created_by, o.created_at
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
 WHERE o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT oi.product_id, o.warehouse_id, 'RELEASE', 0, -oi.quantity,
       'ORDER', o.id, 'Released from ' || o.order_number, o.created_by,
       COALESCE(o.cancelled_at, o.created_at)
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
 WHERE o.status IN ('CANCELLED', 'REFUNDED')
   AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT oi.product_id, o.warehouse_id, 'SALE', -oi.quantity, -oi.quantity,
       'ORDER', o.id, 'Sold via ' || o.order_number, o.created_by,
       COALESCE(o.fulfilled_at, o.created_at)
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
 WHERE o.status = 'FULFILLED'
   AND o.order_number BETWEEN 'SO-001041' AND 'SO-001050';

-- ---------------------------------------------------------------------------
-- Two-phase warehouse transfers
-- TR-001001: 250 Tiruppur polos -> Chennai (COMPLETED)
-- TR-001002: 120 Tiruppur t-shirt packs -> Chennai (IN_TRANSIT)
-- TR-001003: 60 Madurai Sungudi sarees -> Chennai (IN_TRANSIT)
-- TR-001004: 5 Kanchipuram silk sarees -> Chennai (COMPLETED)
-- ---------------------------------------------------------------------------
INSERT INTO stock_transfers
  (transfer_number, from_warehouse_id, to_warehouse_id, status, note,
   created_by, created_at, completed_at, cancelled_at)
VALUES
  ('TR-001001', (SELECT id FROM warehouses WHERE code = 'WH-TPR-03'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'COMPLETED',
   'Rebalance knitwear to the Chennai flagship', 
   (SELECT id FROM users WHERE email = 'manager.tiruppur@kaverisilks.test'),
   now() - interval '7 days', now() - interval '6 days', NULL),
  ('TR-001002', (SELECT id FROM warehouses WHERE code = 'WH-TPR-03'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'IN_TRANSIT',
   'Bulk t-shirt packs dispatched, awaiting Chennai receipt',
   (SELECT id FROM users WHERE email = 'manager.tiruppur@kaverisilks.test'),
   now() - interval '2 days', NULL, NULL),
  ('TR-001003', (SELECT id FROM warehouses WHERE code = 'WH-MDU-04'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'IN_TRANSIT',
   'Sungudi festival stock in transit to Chennai',
   (SELECT id FROM users WHERE email = 'manager.madurai@kaverisilks.test'),
   now() - interval '1 day', NULL, NULL),
  ('TR-001004', (SELECT id FROM warehouses WHERE code = 'WH-KPM-02'),
   (SELECT id FROM warehouses WHERE code = 'WH-CHN-01'), 'COMPLETED',
   'Bridal silk vault to Chennai showroom',
   (SELECT id FROM users WHERE email = 'manager.kanchipuram@kaverisilks.test'),
   now() - interval '10 days', now() - interval '9 days', NULL);

INSERT INTO stock_transfer_items (transfer_id, product_id, quantity)
SELECT t.id, p.id, v.qty
  FROM (VALUES
    ('TR-001001', 'SKU-TPR-007', 250),
    ('TR-001002', 'SKU-TPR-008', 120),
    ('TR-001003', 'SKU-MDU-005', 60),
    ('TR-001004', 'SKU-KNC-002', 5)
  ) AS v(transfer_number, sku, qty)
  JOIN stock_transfers t ON t.transfer_number = v.transfer_number
  JOIN products p ON p.sku = v.sku;

-- Dispatch removes stock from the source for every transfer.
UPDATE inventory i
   SET quantity_on_hand = i.quantity_on_hand - s.qty
  FROM (SELECT t.from_warehouse_id AS warehouse_id, ti.product_id, SUM(ti.quantity)::bigint AS qty
          FROM stock_transfers t
          JOIN stock_transfer_items ti ON ti.transfer_id = t.id
         GROUP BY t.from_warehouse_id, ti.product_id) s
 WHERE i.warehouse_id = s.warehouse_id AND i.product_id = s.product_id;

-- Receipt credits the destination only for completed transfers.
UPDATE inventory i
   SET quantity_on_hand = i.quantity_on_hand + s.qty
  FROM (SELECT t.to_warehouse_id AS warehouse_id, ti.product_id, SUM(ti.quantity)::bigint AS qty
          FROM stock_transfers t
          JOIN stock_transfer_items ti ON ti.transfer_id = t.id
         WHERE t.status = 'COMPLETED'
         GROUP BY t.to_warehouse_id, ti.product_id) s
 WHERE i.warehouse_id = s.warehouse_id AND i.product_id = s.product_id;

INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT ti.product_id, t.from_warehouse_id, 'TRANSFER_OUT', -ti.quantity, 0,
       'TRANSFER', t.id, 'Dispatched on ' || t.transfer_number, t.created_by, t.created_at
  FROM stock_transfers t
  JOIN stock_transfer_items ti ON ti.transfer_id = t.id
 WHERE t.transfer_number BETWEEN 'TR-001001' AND 'TR-001004';

INSERT INTO inventory_movements
  (product_id, warehouse_id, type, quantity_delta, reserved_delta,
   reference_type, reference_id, note, created_by, created_at)
SELECT ti.product_id, t.to_warehouse_id, 'TRANSFER_IN', ti.quantity, 0,
       'TRANSFER', t.id, 'Received on ' || t.transfer_number, t.created_by, t.completed_at
  FROM stock_transfers t
  JOIN stock_transfer_items ti ON ti.transfer_id = t.id
 WHERE t.status = 'COMPLETED'
   AND t.transfer_number BETWEEN 'TR-001001' AND 'TR-001004';

-- ---------------------------------------------------------------------------
-- Sample idempotency records for the two active orders. These demonstrate the
-- durable (scope, key) contract without pretending the requests are in flight.
-- ---------------------------------------------------------------------------
INSERT INTO idempotency_keys
  (scope, key, request_hash, status, response_status, response_body, created_at, completed_at)
VALUES
  ('orders:create', '8f14e45f-ea4f-4c8f-b2d4-8a3c1b2d3e4f',
   'b7f4cbb4b6e5b3a0d1c7e9f2a4b6c8d0e1f3a5b7c9d1e3f5a7b9c1d3e5f7a9b1',
   'COMPLETED', 201,
   '{"data":{"orderNumber":"SO-001041","status":"PENDING_PAYMENT"}}'::jsonb,
   now() - interval '2 hours', now() - interval '2 hours'),
  ('orders:create', 'c9f0f895-fb98-4f0e-9b2d-7e6a5d4c3b2a',
   'd4a6f8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f6',
   'COMPLETED', 201,
   '{"data":{"orderNumber":"SO-001042","status":"PAID"}}'::jsonb,
   now() - interval '1 day', now() - interval '1 day');

-- Keep API-generated order/transfer numbers ahead of the seeded examples.
SELECT setval('order_number_seq', 1100, TRUE);
SELECT setval('transfer_number_seq', 1100, TRUE);

COMMIT;

ANALYZE;

-- ============================================================================
-- Demo login summary
--   ADMIN   admin@stockpilot.dev       Admin123!
--   MANAGER manager@stockpilot.dev     Manager123!
--   STAFF   staff@stockpilot.dev       Staff123!
--   VIEWER  viewer@stockpilot.dev      Viewer123!
--
-- Edge cases to demonstrate:
--   * SKU-KNC-001 at WH-KPM-02: 3 on hand, 2 reserved by SO-001041 -> 1 available.
--   * SO-001042 (PAID) holds KNC-002 + CHN-018 reserved but not yet fulfilled.
--   * SO-001043 (REFUNDED) has a payment/refund pair and released reservations.
--   * TR-001001 and TR-001004 are COMPLETED; TR-001002/3 are IN_TRANSIT.
-- ============================================================================
