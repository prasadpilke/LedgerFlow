-- 1. Which credit or debit note was used on which bill, so a cancelled bill can give it back.
CREATE TABLE IF NOT EXISTS note_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  credit_note_id UUID REFERENCES credit_notes(id) ON DELETE CASCADE,
  debit_note_id UUID REFERENCES debit_notes(id) ON DELETE CASCADE,
  sales_invoice_id UUID REFERENCES sales_invoices(id) ON DELETE CASCADE,
  purchase_id UUID REFERENCES purchases(id) ON DELETE CASCADE,
  amount NUMERIC(14, 2) NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (credit_note_id IS NOT NULL AND sales_invoice_id IS NOT NULL AND debit_note_id IS NULL AND purchase_id IS NULL)
    OR (debit_note_id IS NOT NULL AND purchase_id IS NOT NULL AND credit_note_id IS NULL AND sales_invoice_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_note_applications_invoice ON note_applications (organization_id, sales_invoice_id);
CREATE INDEX IF NOT EXISTS idx_note_applications_purchase ON note_applications (organization_id, purchase_id);

ALTER TABLE note_applications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON note_applications;
CREATE POLICY tenant_isolation_policy ON note_applications
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- 2. Money given back for returned goods uses up the note of that return.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS credit_note_id UUID REFERENCES credit_notes(id),
  ADD COLUMN IF NOT EXISTS debit_note_id UUID REFERENCES debit_notes(id);
CREATE INDEX IF NOT EXISTS idx_payments_org_customer ON payments (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_org_supplier ON payments (organization_id, supplier_id);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment ON payment_allocations (payment_id);

-- 3. A bill keeps the GSTIN it was made with, also when the business changes it later.
ALTER TABLE sales_invoices
  ADD COLUMN IF NOT EXISTS seller_gstin_snapshot VARCHAR(20),
  ADD COLUMN IF NOT EXISTS round_off NUMERIC(10, 2) NOT NULL DEFAULT 0;
UPDATE sales_invoices si
SET seller_gstin_snapshot = o.gstin
FROM organizations o
WHERE o.id = si.organization_id
  AND si.gst_applicable
  AND si.seller_gstin_snapshot IS NULL
  AND NULLIF(TRIM(o.gstin), '') IS NOT NULL;

-- 4. GST on a purchase can be claimed back only by a business with a GSTIN, from a supplier with one.
ALTER TABLE purchases
  ADD COLUMN IF NOT EXISTS gst_claimable BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS round_off NUMERIC(14, 2) NOT NULL DEFAULT 0;
UPDATE purchases p
SET gst_claimable = FALSE
FROM organizations o
WHERE o.id = p.organization_id
  AND p.gst_claimable
  AND (
    NULLIF(TRIM(o.gstin), '') IS NULL
    OR NULLIF(TRIM(p.supplier_gstin_snapshot), '') IS NULL
  );

-- 5. Everybody has their own "read" mark on a shared alert.
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (notification_id, user_id)
);

ALTER TABLE notification_reads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON notification_reads;
CREATE POLICY tenant_isolation_policy ON notification_reads
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- 6. An expense leaves the account on the day it is paid, and its GST can be claimed back.
ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS paid_date DATE,
  ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS vendor_gstin VARCHAR(20);
UPDATE expenses SET paid_date = expense_date WHERE status = 'paid' AND paid_date IS NULL;

-- 7. A voucher on cash or bank says which account it is.
ALTER TABLE journal_voucher_lines
  ADD COLUMN IF NOT EXISTS bank_account_id UUID REFERENCES bank_accounts(id);

-- 8. Work that is sold without stock, such as fitting or delivery.
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_service BOOLEAN NOT NULL DEFAULT FALSE;

-- 9. Rows of one bill are saved at the same moment, so the history needs an order of its own.
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS seq BIGSERIAL;

-- 10. The logo of the business itself, and a paper size of its own for the counter.
ALTER TABLE business_images DROP CONSTRAINT IF EXISTS business_images_kind_check;
ALTER TABLE business_images ADD CONSTRAINT business_images_kind_check
  CHECK (kind IN ('signature', 'stamp', 'company_logo', 'business_logo'));
ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS counter_paper_size VARCHAR(20);

-- 11. The day goods were made, typed together with their expiry date.
ALTER TABLE purchase_items ADD COLUMN IF NOT EXISTS manufacturing_date DATE;
ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS manufacturing_date DATE;

-- 12. A counted line stays empty until someone counts it, and a count can be called off.
ALTER TABLE stock_count_items ALTER COLUMN physical_quantity DROP NOT NULL;
ALTER TABLE stock_count_items ALTER COLUMN physical_quantity DROP DEFAULT;
ALTER TABLE stock_counts DROP CONSTRAINT IF EXISTS stock_counts_status_check;
ALTER TABLE stock_counts ADD CONSTRAINT stock_counts_status_check
  CHECK (status IN ('draft', 'submitted', 'approved', 'applied', 'rejected', 'cancelled'));
