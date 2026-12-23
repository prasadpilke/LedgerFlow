-- 0012_strict_business_isolation.sql
-- organizations(id) is the business id; organization_id is the canonical business scope column.
--   1. Adds the scope column to the only two business-owned tables that lacked it.
--   2. Adds composite (organization_id, fk) foreign keys so PostgreSQL itself rejects any row that
--      references another business's customer, supplier, invoice, bank account, role, etc.
--   3. Guarantees an organization_id-leading index on every business-owned table.
--   4. Enables RLS on every public table and closes policies that were open when no tenant was set.
-- Idempotent.

-- ============================================================================
-- 1. SCOPE ROLE TABLES
-- ============================================================================

ALTER TABLE role_permissions
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE;
UPDATE role_permissions rp SET organization_id = r.organization_id
FROM roles r WHERE r.id = rp.role_id AND rp.organization_id IS NULL;
ALTER TABLE role_permissions ALTER COLUMN organization_id SET NOT NULL;

ALTER TABLE membership_roles
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE;
UPDATE membership_roles mr SET organization_id = m.organization_id
FROM organization_memberships m WHERE m.id = mr.membership_id AND mr.organization_id IS NULL;
ALTER TABLE membership_roles ALTER COLUMN organization_id SET NOT NULL;

-- ============================================================================
-- 2. COMPOSITE TENANT FOREIGN KEYS
-- ============================================================================
-- products, product_variants, product_batches and warehouses are excluded as targets because the
-- many-to-many shared inventory model (business_inventories) lets a linked business reference them;
-- those are guarded in the API layer.
-- NOT VALID: enforced for every new or changed row without failing on historic data.

DO $$
DECLARE
  fk RECORD;
  new_name TEXT;
BEGIN
  FOR fk IN
    SELECT c.conname, child.relname AS child_table, parent.relname AS parent_table, a.attname AS child_column
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid
    JOIN pg_class parent ON parent.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = child.oid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND array_length(c.conkey, 1) = 1
      AND parent.relname NOT IN ('products', 'product_variants', 'product_batches', 'warehouses')
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = child.oid AND x.attname = 'organization_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = parent.oid AND x.attname = 'organization_id' AND NOT x.attisdropped)
  LOOP
    new_name := left('tenant_' || fk.child_table || '_' || fk.child_column, 63);
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = new_name);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (organization_id, id)',
      left('uq_' || fk.parent_table || '_org_id', 63), fk.parent_table);
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I) REFERENCES %I (organization_id, id) NOT VALID',
      fk.child_table, new_name, fk.child_column, fk.parent_table);
  END LOOP;
END $$;

-- bank_account_id columns were created without any foreign key
DO $$
DECLARE
  tbl TEXT;
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_accounts_org_id ON bank_accounts (organization_id, id);
  FOREACH tbl IN ARRAY ARRAY['sales_invoices', 'payments', 'expenses'] LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenant_' || tbl || '_bank_account_id');
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (organization_id, bank_account_id) REFERENCES bank_accounts (organization_id, id) NOT VALID',
      tbl, 'tenant_' || tbl || '_bank_account_id');
  END LOOP;
END $$;

-- ============================================================================
-- 3. BUSINESS-LEADING INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_sales_invoice_items_org_invoice ON sales_invoice_items (organization_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_org_purchase ON purchase_items (organization_id, purchase_id);
CREATE INDEX IF NOT EXISTS idx_quotation_items_org_quotation ON quotation_items (organization_id, quotation_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_items_org_order ON sales_order_items (organization_id, sales_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_org_invoice ON payment_allocations (organization_id, sales_invoice_id);

DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT c.oid, c.relname, a.attnum
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
    WHERE c.relkind = 'r'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid = tbl.oid AND i.indkey[0] = tbl.attnum AND i.indpred IS NULL
    ) THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (organization_id)',
        left('idx_' || tbl.relname || '_org', 63), tbl.relname);
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 4. RLS ON EVERY PUBLIC TABLE
-- ============================================================================
-- Tables without a tenant policy are reachable by the API server's database role only,
-- never through Supabase's public PostgREST roles.

DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT c.oid, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    WHERE c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl.relname);
    IF NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = tbl.oid) THEN
      EXECUTE format(
        'CREATE POLICY backend_only_policy ON %I
           USING (current_user NOT IN (''anon'', ''authenticated''))
           WITH CHECK (current_user NOT IN (''anon'', ''authenticated''))',
        tbl.relname);
    END IF;
  END LOOP;
END $$;

-- These tenant policies intentionally allow an unset tenant (login discovery, share-link lookup),
-- which also exposed them to PostgREST. Restrict that path to the API server.
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['organization_memberships', 'business_inventories', 'document_share_tokens'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS backend_only_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY backend_only_policy ON %I AS RESTRICTIVE
         USING (current_user NOT IN (''anon'', ''authenticated''))
         WITH CHECK (current_user NOT IN (''anon'', ''authenticated''))',
      tbl);
  END LOOP;
END $$;
