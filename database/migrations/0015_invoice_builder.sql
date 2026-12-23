-- 0015_invoice_builder.sql
-- Supply type, date of supply and signature toggle on invoices, plus reusable terms templates.

ALTER TABLE sales_invoices
  ADD COLUMN IF NOT EXISTS supply_type VARCHAR(10),
  ADD COLUMN IF NOT EXISTS supply_date DATE,
  ADD COLUMN IF NOT EXISTS show_signature BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE sales_invoices DROP CONSTRAINT IF EXISTS chk_sales_invoices_supply_type;
ALTER TABLE sales_invoices ADD CONSTRAINT chk_sales_invoices_supply_type
  CHECK (supply_type IS NULL OR supply_type IN ('B2B', 'B2C', 'SEZWP', 'SEZWOP', 'EXPWP', 'EXPWOP'));

CREATE TABLE IF NOT EXISTS terms_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  body TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, title)
);

ALTER TABLE terms_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_policy ON terms_templates;
CREATE POLICY tenant_isolation_policy ON terms_templates
  USING (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid);
