-- LedgerFlow loose pieces and expiry dates
-- Selling pieces out of a box, and an expiry date for every batch that comes in.
-- Only adds columns and makes stock quantities more exact, so older code keeps working.

-- 1. A product kept in one unit (BOX) can also be sold in a smaller one (PCS).
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS loose_unit_id UUID REFERENCES units(id),
  ADD COLUMN IF NOT EXISTS pieces_per_unit INTEGER,
  ADD COLUMN IF NOT EXISTS loose_price NUMERIC(14, 4),
  ADD COLUMN IF NOT EXISTS loose_barcode VARCHAR(120);

ALTER TABLE products DROP CONSTRAINT IF EXISTS chk_products_loose_unit;
ALTER TABLE products ADD CONSTRAINT chk_products_loose_unit CHECK (
  (loose_unit_id IS NULL AND pieces_per_unit IS NULL)
  OR (loose_unit_id IS NOT NULL AND pieces_per_unit BETWEEN 2 AND 10000)
);

-- How many of the unit on a bill line make one stock unit: 1 for a box, 12 for a piece of a box of 12.
ALTER TABLE sales_invoice_items ADD COLUMN IF NOT EXISTS pieces_per_unit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE quotation_items ADD COLUMN IF NOT EXISTS pieces_per_unit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS pieces_per_unit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE purchase_items ADD COLUMN IF NOT EXISTS pieces_per_unit INTEGER NOT NULL DEFAULT 1;

-- The order of the lines as they were typed.
ALTER TABLE sales_invoice_items ADD COLUMN IF NOT EXISTS line_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quotation_items ADD COLUMN IF NOT EXISTS line_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS line_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_items ADD COLUMN IF NOT EXISTS line_no INTEGER NOT NULL DEFAULT 0;

-- The GST choice of an order line, so its invoice charges the same.
ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20);

-- 2. One piece of a box of 12 is 0.08333333 of a box, so stock needs more than four decimals.
ALTER TABLE products
  ALTER COLUMN opening_stock TYPE NUMERIC(20, 8),
  ALTER COLUMN min_stock_level TYPE NUMERIC(20, 8);
ALTER TABLE stock_balances
  ALTER COLUMN quantity TYPE NUMERIC(20, 8),
  ALTER COLUMN in_transit_quantity TYPE NUMERIC(20, 8);
ALTER TABLE stock_movements
  ALTER COLUMN quantity_change TYPE NUMERIC(20, 8),
  ALTER COLUMN previous_balance TYPE NUMERIC(20, 8),
  ALTER COLUMN new_balance TYPE NUMERIC(20, 8);
ALTER TABLE product_batches
  ALTER COLUMN quantity_received TYPE NUMERIC(20, 8),
  ALTER COLUMN quantity_available TYPE NUMERIC(20, 8);
ALTER TABLE stock_transfer_items
  ALTER COLUMN quantity TYPE NUMERIC(20, 8),
  ALTER COLUMN received_quantity TYPE NUMERIC(20, 8);
ALTER TABLE stock_count_items
  ALTER COLUMN expected_quantity TYPE NUMERIC(20, 8),
  ALTER COLUMN physical_quantity TYPE NUMERIC(20, 8),
  ALTER COLUMN variance_quantity TYPE NUMERIC(20, 8);
ALTER TABLE goods_receipt_items
  ALTER COLUMN received_quantity TYPE NUMERIC(20, 8),
  ALTER COLUMN damaged_quantity TYPE NUMERIC(20, 8);
ALTER TABLE sales_invoice_items ALTER COLUMN cost_price_snapshot TYPE NUMERIC(20, 8);

-- 3. A purchase bill keeps the batch and expiry date that were typed, so a draft does not make a batch.
ALTER TABLE purchase_items
  ADD COLUMN IF NOT EXISTS batch_number VARCHAR(100),
  ADD COLUMN IF NOT EXISTS expiry_date DATE;

-- 4. Goods with expiry dates are counted batch by batch.
ALTER TABLE stock_count_items ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES product_batches(id);

-- 5. Sales did not take from batches unless a batch was picked, so some batches claim more than the
-- warehouse holds. What is left in stock belongs to the batches that expire last.
WITH lots AS (
  SELECT b.id,
         b.quantity_available AS claimed,
         GREATEST(COALESCE(sb.quantity, 0), 0) AS in_stock,
         COALESCE(SUM(b.quantity_available) OVER (
           PARTITION BY b.product_id, b.variant_id, b.warehouse_id
           ORDER BY b.expiry_date DESC NULLS FIRST, b.created_at DESC, b.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS later
  FROM product_batches b
  LEFT JOIN stock_balances sb
    ON sb.product_id = b.product_id
   AND sb.warehouse_id = b.warehouse_id
   AND sb.variant_id IS NOT DISTINCT FROM b.variant_id
)
UPDATE product_batches b
SET quantity_available = GREATEST(0, LEAST(lots.claimed, lots.in_stock - lots.later))
FROM lots
WHERE lots.id = b.id
  AND lots.claimed > GREATEST(0, lots.in_stock - lots.later);
