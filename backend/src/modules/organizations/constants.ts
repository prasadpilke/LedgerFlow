export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete'] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * Permission matrix rows. A permission code is `<feature key>:<action>`.
 * Every action listed here has a button or a check behind it.
 */
export const PERMISSION_FEATURES = [
  { key: 'invoices', group: 'Sales', label: 'Invoices', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'quotations', group: 'Sales', label: 'Quotations', actions: ['view', 'create', 'edit'] },
  { key: 'pos', group: 'Sales', label: 'POS / Retail Bill', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'payment_receipts', group: 'Sales', label: 'Payment Receipts', actions: ['view', 'create', 'delete'] },
  { key: 'credit_notes', group: 'Sales', label: 'Credit Notes & Returns', actions: ['view', 'create', 'edit'] },
  { key: 'delivery_challans', group: 'Sales', label: 'Delivery Challans', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'proforma', group: 'Sales', label: 'Proforma Invoices', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'sales_orders', group: 'Sales', label: 'Sales Orders', actions: ['view', 'create', 'edit'] },
  { key: 'recurring_job_work', group: 'Sales', label: 'Auto-Billing & Job Work', actions: ['view', 'create', 'edit'] },
  { key: 'purchase_bills', group: 'Purchases', label: 'Purchase Bills', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'purchase_orders', group: 'Purchases', label: 'Purchase Orders', actions: ['view', 'create', 'edit'] },
  { key: 'goods_receipts', group: 'Purchases', label: 'Goods Receipts', actions: ['view', 'create'] },
  { key: 'debit_notes', group: 'Purchases', label: 'Debit Notes & Returns', actions: ['view', 'create', 'edit'] },
  { key: 'products', group: 'Inventory & Warehouses', label: 'Products & Categories', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'opening_stock', group: 'Inventory & Warehouses', label: 'Opening Stock', actions: ['create'] },
  { key: 'stock', group: 'Inventory & Warehouses', label: 'Stock Levels & History', actions: ['view'] },
  { key: 'stock_adjustments', group: 'Inventory & Warehouses', label: 'Stock Adjustments & Counts', actions: ['view', 'create', 'edit'] },
  { key: 'warehouse_transfers', group: 'Inventory & Warehouses', label: 'Warehouse Transfers', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'warehouses', group: 'Inventory & Warehouses', label: 'Warehouses', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'expenses', group: 'Expenses', label: 'Expenses', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'customers', group: 'Parties / Ledgers', label: 'Customers', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'vendors', group: 'Parties / Ledgers', label: 'Vendors', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'price_lists', group: 'Parties / Ledgers', label: 'Price Lists', actions: ['view', 'create', 'edit'] },
  { key: 'payments_made', group: 'Banking & Payments', label: 'Payments Made', actions: ['view', 'create', 'delete'] },
  { key: 'bank_accounts', group: 'Banking & Payments', label: 'Bank Accounts', actions: ['view', 'create', 'edit'] },
  { key: 'books', group: 'Banking & Payments', label: 'Ledgers & Journals', actions: ['view', 'create'] },
  { key: 'dashboard', group: 'Reports', label: 'Dashboard', actions: ['view'] },
  { key: 'reports', group: 'Reports', label: 'Business Reports', actions: ['view'] },
  { key: 'gst_reports', group: 'Reports', label: 'GST & Compliance', actions: ['view'] },
  { key: 'settings', group: 'Settings', label: 'Business Settings', actions: ['view', 'edit'] },
  { key: 'staff', group: 'Settings', label: 'Staff & Permissions', actions: ['view', 'create', 'edit', 'delete'] },
  { key: 'approvals', group: 'Settings', label: 'Approvals', actions: ['view', 'edit'] },
] as const satisfies ReadonlyArray<{
  key: string;
  group: string;
  label: string;
  actions: readonly PermissionAction[];
}>;

type Feature = (typeof PERMISSION_FEATURES)[number];
export type PermissionCode = {
  [F in Feature as F['key']]: `${F['key']}:${F['actions'][number]}`;
}[Feature['key']];

export const ALL_PERMISSIONS = PERMISSION_FEATURES.flatMap((f) =>
  f.actions.map((a) => `${f.key}:${a}`),
) as [PermissionCode, ...PermissionCode[]];

/** Create, edit and delete are meaningless without view, so view is always granted alongside. */
export function withImpliedView(codes: Iterable<PermissionCode>): PermissionCode[] {
  const result = new Set<PermissionCode>();
  for (const code of codes) {
    result.add(code);
    const viewCode = `${code.split(':')[0]}:view` as PermissionCode;
    if (ALL_PERMISSIONS.includes(viewCode)) result.add(viewCode);
  }
  return ALL_PERMISSIONS.filter((code) => result.has(code));
}

function allOf(...features: Array<Feature['key']>): PermissionCode[] {
  return ALL_PERMISSIONS.filter((code) => features.includes(code.split(':')[0] as Feature['key']));
}

function viewOf(...features: Array<Feature['key']>): PermissionCode[] {
  return allOf(...features).filter((code) => code.endsWith(':view'));
}

const SALES_DOC_CREATE: PermissionCode[] = [
  'invoices:create',
  'pos:create',
  'quotations:create',
  'sales_orders:create',
  'delivery_challans:create',
  'proforma:create',
  'credit_notes:create',
  'recurring_job_work:create',
];
const PURCHASE_DOC_CREATE: PermissionCode[] = [
  'purchase_bills:create',
  'purchase_orders:create',
  'goods_receipts:create',
  'debit_notes:create',
];

/** Lists that document forms need for their dropdowns, even without access to the list page itself. */
export const PICKER_PERMISSIONS = {
  products: [
    'products:view',
    'price_lists:create',
    'price_lists:edit',
    'stock_adjustments:create',
    'warehouse_transfers:create',
    ...SALES_DOC_CREATE,
    ...PURCHASE_DOC_CREATE,
  ],
  warehouses: [
    'warehouses:view',
    'stock:view',
    'reports:view',
    'products:create',
    'stock_adjustments:create',
    'warehouse_transfers:create',
    ...SALES_DOC_CREATE,
    ...PURCHASE_DOC_CREATE,
  ],
  customers: [
    'customers:view',
    'books:view',
    'price_lists:create',
    'price_lists:edit',
    'payment_receipts:create',
    ...SALES_DOC_CREATE,
  ],
  vendors: ['vendors:view', 'books:view', 'payments_made:create', 'products:create', ...PURCHASE_DOC_CREATE],
  bankAccounts: [
    'bank_accounts:view',
    'books:view',
    'payment_receipts:create',
    'payments_made:create',
    'expenses:create',
    ...SALES_DOC_CREATE,
  ],
} satisfies Record<string, PermissionCode[]>;

/** The kinds of sales paper that share one table, with the letters they start with at first. */
export const SALES_SERIES = {
  tax_invoice: { name: 'Invoice', letters: 'INV' },
  pos_bill: { name: 'Counter bill', letters: 'POS' },
  proforma: { name: 'Proforma invoice', letters: 'PF' },
  dispatch_challan: { name: 'Delivery challan', letters: 'DC' },
  export_tax: { name: 'Export invoice', letters: 'EXP' },
  export_proforma: { name: 'Export proforma invoice', letters: 'EPF' },
  sales_adjustment: { name: 'Sales adjustment', letters: 'ADJ' },
} as const;
export type SalesSeries = keyof typeof SALES_SERIES;

export interface RoleTemplate {
  code: string;
  name: string;
  description: string;
  permissions: readonly PermissionCode[];
}

export const DEFAULT_ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    code: 'business_owner',
    name: 'Business Owner',
    description: 'Complete business control across all modules and settings',
    permissions: ALL_PERMISSIONS,
  },
  {
    code: 'business_admin',
    name: 'Business Admin',
    description: 'Business and staff management',
    permissions: ALL_PERMISSIONS,
  },
  {
    code: 'manager',
    name: 'Manager',
    description: 'Operational management across inventory, purchases, sales, expenses, approvals, and reports',
    permissions: ALL_PERMISSIONS.filter((code) => !allOf('settings', 'staff').includes(code)),
  },
  {
    code: 'accountant',
    name: 'Accountant',
    description: 'Financial records, payments, expenses, purchases, returns, and reports',
    permissions: [
      ...viewOf('invoices', 'pos', 'delivery_challans', 'proforma', 'recurring_job_work'),
      ...viewOf('products', 'stock', 'stock_adjustments', 'warehouse_transfers', 'warehouses'),
      ...allOf('payment_receipts', 'credit_notes', 'purchase_bills', 'purchase_orders', 'goods_receipts'),
      ...allOf('debit_notes', 'expenses', 'customers', 'vendors', 'price_lists', 'payments_made'),
      ...allOf('books', 'dashboard', 'reports', 'gst_reports'),
      'bank_accounts:view',
      'bank_accounts:edit',
    ],
  },
  {
    code: 'cashier',
    name: 'Cashier',
    description: 'Sales billing, quotations, orders, customer selection, and payment recording',
    permissions: [
      ...allOf('quotations', 'sales_orders', 'customers', 'recurring_job_work', 'dashboard'),
      ...viewOf('credit_notes', 'products', 'stock', 'warehouses', 'price_lists'),
      'invoices:view',
      'invoices:create',
      'invoices:edit',
      'pos:view',
      'pos:create',
      'pos:edit',
      'delivery_challans:view',
      'delivery_challans:create',
      'delivery_challans:edit',
      'proforma:view',
      'proforma:create',
      'proforma:edit',
      'payment_receipts:view',
      'payment_receipts:create',
    ],
  },
  {
    code: 'stock_manager',
    name: 'Stock Manager',
    description: 'Products, variants, batches, warehouses, transfers, purchases, and stock counts',
    permissions: [
      ...allOf('products', 'opening_stock', 'stock', 'stock_adjustments', 'warehouse_transfers', 'warehouses'),
      ...allOf('purchase_bills', 'purchase_orders', 'goods_receipts', 'vendors', 'dashboard'),
      'debit_notes:view',
    ],
  },
];

export const DEFAULT_UNITS: Array<{ name: string; shortName: string }> = [
  { name: 'Pieces', shortName: 'PCS' },
  { name: 'Kilograms', shortName: 'KG' },
  { name: 'Grams', shortName: 'GM' },
  { name: 'Litres', shortName: 'LTR' },
  { name: 'Millilitres', shortName: 'ML' },
  { name: 'Boxes', shortName: 'BOX' },
  { name: 'Packets', shortName: 'PKT' },
  { name: 'Dozens', shortName: 'DOZ' },
  { name: 'Metres', shortName: 'MTR' },
  { name: 'Sets', shortName: 'SET' },
];

export const DEFAULT_EXPENSE_CATEGORIES: string[] = [
  'Rent',
  'Electricity',
  'Internet',
  'Transport',
  'Packaging',
  'Maintenance',
  'Salaries',
  'Office Supplies',
  'Marketing',
  'Other Expenses',
];
