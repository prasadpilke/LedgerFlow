-- 0017_billing_upgrades.sql
-- GST type labels, item discount mode, buyer company logos, signature & stamp library,
-- signatures on quotations, and the 12-digit e-way bill number on invoices.
-- Additive only: the previously deployed API keeps working against this schema.

-- 1. GST type next to the numeric rate. NULL on older rows means "derive from is_tax_exempt".
ALTER TABLE products ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20);
ALTER TABLE sales_invoice_items ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20);
ALTER TABLE quotation_items ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20);
ALTER TABLE purchase_items ADD COLUMN IF NOT EXISTS gst_type VARCHAR(20);

ALTER TABLE products DROP CONSTRAINT IF EXISTS chk_products_gst_type;
ALTER TABLE products ADD CONSTRAINT chk_products_gst_type
  CHECK (gst_type IS NULL OR gst_type IN ('NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST'));
ALTER TABLE sales_invoice_items DROP CONSTRAINT IF EXISTS chk_sales_invoice_items_gst_type;
ALTER TABLE sales_invoice_items ADD CONSTRAINT chk_sales_invoice_items_gst_type
  CHECK (gst_type IS NULL OR gst_type IN ('NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST'));
ALTER TABLE quotation_items DROP CONSTRAINT IF EXISTS chk_quotation_items_gst_type;
ALTER TABLE quotation_items ADD CONSTRAINT chk_quotation_items_gst_type
  CHECK (gst_type IS NULL OR gst_type IN ('NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST'));
ALTER TABLE purchase_items DROP CONSTRAINT IF EXISTS chk_purchase_items_gst_type;
ALTER TABLE purchase_items ADD CONSTRAINT chk_purchase_items_gst_type
  CHECK (gst_type IS NULL OR gst_type IN ('NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST'));

-- 2. Item discount entered as a percentage or as a rupee amount.
ALTER TABLE sales_invoice_items
  ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'percent';
ALTER TABLE quotation_items
  ADD COLUMN IF NOT EXISTS discount_type VARCHAR(10) NOT NULL DEFAULT 'percent';
ALTER TABLE sales_invoice_items DROP CONSTRAINT IF EXISTS chk_sales_invoice_items_discount_type;
ALTER TABLE sales_invoice_items ADD CONSTRAINT chk_sales_invoice_items_discount_type
  CHECK (discount_type IN ('percent', 'amount'));
ALTER TABLE quotation_items DROP CONSTRAINT IF EXISTS chk_quotation_items_discount_type;
ALTER TABLE quotation_items ADD CONSTRAINT chk_quotation_items_discount_type
  CHECK (discount_type IN ('percent', 'amount'));

-- 3. Signatures, stamps and buyer company logos. The image lives in the row, so prints and
--    share links never depend on an expiring storage URL. Deleting only hides an image from
--    the library: documents that already use it must keep printing it.
CREATE TABLE IF NOT EXISTS business_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('signature', 'stamp', 'company_logo')),
  name VARCHAR(120) NOT NULL,
  mime_type VARCHAR(30) NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  data_base64 TEXT NOT NULL CHECK (LENGTH(data_base64) <= 1500000),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_business_images_library
  ON business_images (organization_id, kind) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_business_images_default
  ON business_images (organization_id, kind) WHERE is_default AND deleted_at IS NULL;

ALTER TABLE business_images ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON business_images;
CREATE POLICY tenant_isolation_policy ON business_images
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);

-- 4. Buyer company logo, document signature and e-way bill number.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE sales_invoices
  ADD COLUMN IF NOT EXISTS customer_email_snapshot VARCHAR(255),
  ADD COLUMN IF NOT EXISTS customer_logo_url TEXT,
  ADD COLUMN IF NOT EXISTS signature_url TEXT,
  ADD COLUMN IF NOT EXISTS stamp_url TEXT,
  ADD COLUMN IF NOT EXISTS eway_bill_number VARCHAR(12);
ALTER TABLE quotations
  ADD COLUMN IF NOT EXISTS show_signature BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS signature_url TEXT,
  ADD COLUMN IF NOT EXISTS stamp_url TEXT;

ALTER TABLE sales_invoices DROP CONSTRAINT IF EXISTS chk_sales_invoices_eway_bill_number;
ALTER TABLE sales_invoices ADD CONSTRAINT chk_sales_invoices_eway_bill_number
  CHECK (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$');

-- 5. Images already saved in the template settings become the first library entries.
INSERT INTO business_images (organization_id, kind, name, mime_type, data_base64, is_default)
SELECT s.organization_id, 'signature', 'Signature',
       SUBSTRING(s.signature_image_url FROM '^data:(image/(?:png|jpeg|webp));base64,'),
       SUBSTRING(s.signature_image_url FROM POSITION(',' IN s.signature_image_url) + 1),
       TRUE
FROM invoice_settings s
WHERE s.signature_image_url ~ '^data:image/(png|jpeg|webp);base64,'
  AND NOT EXISTS (
    SELECT 1 FROM business_images b WHERE b.organization_id = s.organization_id AND b.kind = 'signature'
  );

INSERT INTO business_images (organization_id, kind, name, mime_type, data_base64, is_default)
SELECT s.organization_id, 'stamp', 'Company stamp',
       SUBSTRING(s.stamp_image_url FROM '^data:(image/(?:png|jpeg|webp));base64,'),
       SUBSTRING(s.stamp_image_url FROM POSITION(',' IN s.stamp_image_url) + 1),
       TRUE
FROM invoice_settings s
WHERE s.stamp_image_url ~ '^data:image/(png|jpeg|webp);base64,'
  AND NOT EXISTS (
    SELECT 1 FROM business_images b WHERE b.organization_id = s.organization_id AND b.kind = 'stamp'
  );
