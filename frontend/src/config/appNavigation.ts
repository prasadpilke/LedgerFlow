import {
  ArrowDownUp,
  ArrowLeftRight,
  BadgePercent,
  Banknote,
  BarChart3,
  Bell,
  BellRing,
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  CalendarClock,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Factory,
  FileClock,
  FileCog,
  FileDiff,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Globe,
  HandCoins,
  Hash,
  History,
  Hourglass,
  IdCard,
  Landmark,
  LayoutDashboard,
  ListTree,
  Lock,
  Merge,
  NotebookPen,
  Package,
  PackageCheck,
  PackageSearch,
  PackageX,
  Palette,
  PenTool,
  Percent,
  PieChart,
  PlusCircle,
  QrCode,
  Receipt,
  ReceiptText,
  Repeat,
  RotateCcw,
  Route,
  Scale,
  Settings,
  Shapes,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Signature,
  SlidersHorizontal,
  Store,
  Tags,
  ToggleRight,
  Trash2,
  Truck,
  Undo2,
  Upload,
  UserCheck,
  UserCog,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';

export interface NavChild {
  label: string;
  to: string;
  /** Any one of these codes is enough to see the link. */
  permission?: string[];
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  permission?: string[];
  to?: string;
  icon: LucideIcon;
  children?: NavChild[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Dashboard',
    to: '/dashboard',
    permission: ['dashboard:view'],
    icon: LayoutDashboard,
  },
  {
    label: 'Sales',
    icon: FileText,
    children: [
      { label: 'Counter POS', to: '/sales/pos', permission: ['pos:view'], icon: Store },
      { label: 'Create Invoice', to: '/sales/new', permission: ['invoices:create'], icon: FilePlus2 },
      { label: 'Proforma Bills', to: '/sales/proforma', permission: ['proforma:view'], icon: FileClock },
      { label: 'Dispatch Challans', to: '/sales/challans', permission: ['delivery_challans:view'], icon: Truck },
      { label: 'Quotations', to: '/sales/quotations', permission: ['quotations:view'], icon: FileSpreadsheet },
      { label: 'Sales Orders', to: '/sales/orders', permission: ['sales_orders:view'], icon: ClipboardList },
      { label: 'All Invoices', to: '/sales/invoices', permission: ['invoices:view', 'pos:view', 'proforma:view', 'delivery_challans:view'], icon: FileText },
      { label: 'Auto-Billing', to: '/sales/auto-billing', permission: ['recurring_job_work:view'], icon: Repeat },
      { label: 'Export Billing', to: '/sales/export', permission: ['invoices:view'], icon: Globe },
      { label: 'Job Work Orders', to: '/sales/job-work', permission: ['recurring_job_work:view'], icon: Briefcase },
      { label: 'Sales Adjustments', to: '/sales/adjustments', permission: ['invoices:view'], icon: FileDiff },
      { label: 'Returns & Credits', to: '/sales/returns', permission: ['credit_notes:view'], icon: Undo2 },
      { label: 'Customer Receipts & Refunds', to: '/sales/receipts-refunds', permission: ['payment_receipts:view'], icon: HandCoins },
      { label: 'Price Lists', to: '/sales/price-lists', permission: ['price_lists:view'], icon: Tags },
      { label: 'E-Invoice Hub', to: '/sales/e-invoice', permission: ['invoices:view'], icon: QrCode },
    ],
  },
  {
    label: 'Purchases',
    icon: ShoppingBag,
    children: [
      { label: 'Purchase Orders', to: '/purchases/orders', permission: ['purchase_orders:view'], icon: ClipboardList },
      { label: 'Goods Receipts', to: '/purchases/receipts', permission: ['goods_receipts:view'], icon: PackageCheck },
      { label: 'Purchase Bills', to: '/purchases', permission: ['purchase_bills:view'], icon: ReceiptText },
      { label: 'New Purchase Bill', to: '/purchases/new', permission: ['purchase_bills:create'], icon: PlusCircle },
      { label: 'Supplier Payouts', to: '/purchases/payouts', permission: ['payments_made:view'], icon: Banknote },
      { label: 'Supplier Refunds', to: '/purchases/refunds', permission: ['payments_made:view'], icon: RotateCcw },
      { label: 'Returns & Debits', to: '/purchases/returns', permission: ['debit_notes:view'], icon: PackageX },
    ],
  },
  {
    label: 'Inventory',
    icon: Boxes,
    children: [
      { label: 'Products & Variants', to: '/inventory/products', permission: ['products:view'], icon: Package },
      { label: 'Categories & Units', to: '/inventory/categories', permission: ['products:view'], icon: Shapes },
      { label: 'Warehouses', to: '/inventory/warehouses', permission: ['warehouses:view'], icon: Warehouse },
      { label: 'Stock Transfers', to: '/inventory/transfers', permission: ['warehouse_transfers:view'], icon: ArrowLeftRight },
      { label: 'Batches & Expiry', to: '/inventory/batches', permission: ['stock:view'], icon: CalendarClock },
      { label: 'Stock Counts', to: '/inventory/stock-counts', permission: ['stock_adjustments:view'], icon: ClipboardCheck },
      { label: 'Stock Overview', to: '/inventory/stock', permission: ['stock:view'], icon: Boxes },
      { label: 'Stock History', to: '/inventory/history', permission: ['stock:view'], icon: History },
    ],
  },
  {
    label: 'Compliance & Dispatch',
    icon: Shield,
    children: [
      { label: 'E-Way Dispatch', to: '/compliance/eway-dispatch', permission: ['delivery_challans:view', 'invoices:view'], icon: Route },
      { label: 'GST Compliance', to: '/compliance/gst', permission: ['gst_reports:view'], icon: BadgePercent },
    ],
  },
  {
    label: 'Contacts',
    icon: Users,
    children: [
      { label: 'Customers', to: '/contacts/customers', permission: ['customers:view'], icon: UserCheck },
      { label: 'Suppliers', to: '/contacts/suppliers', permission: ['vendors:view'], icon: Factory },
    ],
  },
  {
    label: 'Books & Accounting',
    icon: CreditCard,
    children: [
      { label: 'Party & Cash Ledgers', to: '/books/ledgers', permission: ['books:view'], icon: BookOpen },
      { label: 'Payments', to: '/payments', permission: ['payment_receipts:view', 'payments_made:view'], icon: CreditCard },
      { label: 'Bank Accounts', to: '/books/bank-accounts', permission: ['bank_accounts:view'], icon: Landmark },
      { label: 'Account Directory', to: '/books/accounts', permission: ['books:view'], icon: ListTree },
      { label: 'Journal Vouchers', to: '/books/journals', permission: ['books:view'], icon: NotebookPen },
      { label: 'Expenses', to: '/finance/expenses', permission: ['expenses:view'], icon: Receipt },
      { label: 'Ageing & Overdue', to: '/finance/ageing', permission: ['reports:view'], icon: Hourglass },
      { label: 'Period Lock', to: '/books/period-lock', permission: ['settings:edit'], icon: Lock },
      { label: 'Approvals Queue', to: '/approvals', permission: ['approvals:view'], icon: CheckSquare },
      { label: 'Notifications', to: '/notifications', icon: Bell },
    ],
  },
  {
    label: 'Reports',
    icon: BarChart3,
    children: [
      { label: 'Reports Center', to: '/reports', permission: ['reports:view'], icon: PieChart },
      { label: 'Financial Statements', to: '/reports/financial-statements', permission: ['reports:view'], icon: Scale },
      { label: 'Tax & GST Summary', to: '/reports/tax', permission: ['reports:view', 'gst_reports:view'], icon: Percent },
      { label: 'Stock & Valuation', to: '/reports/stock', permission: ['reports:view'], icon: PackageSearch },
      { label: 'Purchases & Payments', to: '/reports/payments', permission: ['reports:view'], icon: ArrowDownUp },
    ],
  },
  {
    label: 'Team',
    icon: UserCog,
    children: [
      { label: 'Staff', to: '/team/staff', permission: ['staff:view'], icon: IdCard },
      { label: 'Roles & Permissions', to: '/team/roles', permission: ['staff:view'], icon: ShieldCheck },
    ],
  },
  {
    label: 'Digital Signature',
    to: '/digital-signature',
    permission: ['settings:view'],
    icon: Signature,
  },
  {
    label: 'Settings',
    icon: Settings,
    children: [
      { label: 'Business Profile', to: '/settings/profile', permission: ['settings:view'], icon: Building2 },
      { label: 'Invoice & Operations', to: '/settings/invoice', permission: ['settings:view'], icon: FileCog },
      { label: 'Document Designer', to: '/settings/document-designer', permission: ['settings:edit'], icon: Palette },
      { label: 'Authorized Signatory', to: '/settings/signatory', permission: ['settings:edit'], icon: PenTool },
      { label: 'Numbering & Series', to: '/settings/numbering', permission: ['settings:edit'], icon: Hash },
      { label: 'Module Preferences', to: '/settings/modules', permission: ['settings:edit'], icon: ToggleRight },
      { label: 'Payment Follow-ups', to: '/settings/followups', permission: ['settings:edit'], icon: BellRing },
      { label: 'Data Import Wizard', to: '/settings/import', permission: ['settings:edit'], icon: Upload },
      { label: 'Data Cleanup', to: '/settings/cleanup', permission: ['settings:edit'], icon: Merge },
      { label: 'Trash & Recovery', to: '/settings/trash', permission: ['settings:edit'], icon: Trash2 },
      { label: 'Preferences', to: '/settings/preferences', permission: ['settings:view'], icon: SlidersHorizontal },
    ],
  },
];

export interface QuickCreateItem {
  label: string;
  to: string;
  permission: string[];
  icon: LucideIcon;
}

/** The header quick-create grid. `?new=1` opens the create drawer on the target page. */
export const QUICK_CREATE_GROUPS: Array<{ heading: string; items: QuickCreateItem[] }> = [
  {
    heading: 'Sales',
    items: [
      { label: 'Invoice', to: '/sales/new', permission: ['invoices:create'], icon: FilePlus2 },
      { label: 'Quotation', to: '/sales/quotations?new=1', permission: ['quotations:create'], icon: FileSpreadsheet },
      { label: 'Payment Receipt', to: '/sales/receipts-refunds?new=1', permission: ['payment_receipts:create'], icon: HandCoins },
      { label: 'Proforma Invoice', to: '/sales/proforma?new=1', permission: ['proforma:create'], icon: FileClock },
      { label: 'Delivery Challan', to: '/sales/challans?new=1', permission: ['delivery_challans:create'], icon: Truck },
      { label: 'Credit Note', to: '/sales/returns?new=1', permission: ['credit_notes:create'], icon: Undo2 },
      { label: 'Sales Order', to: '/sales/orders?new=1', permission: ['sales_orders:create'], icon: ClipboardList },
      { label: 'Customer', to: '/contacts/customers?new=1', permission: ['customers:create'], icon: UserCheck },
    ],
  },
  {
    heading: 'Purchases',
    items: [
      { label: 'Purchase Bill', to: '/purchases/new', permission: ['purchase_bills:create'], icon: ReceiptText },
      { label: 'Expense', to: '/finance/expenses?new=1', permission: ['expenses:create'], icon: Receipt },
      { label: 'Supplier Payment', to: '/purchases/payouts?new=1', permission: ['payments_made:create'], icon: Banknote },
      { label: 'Debit Note', to: '/purchases/returns?new=1', permission: ['debit_notes:create'], icon: PackageX },
      { label: 'Supplier', to: '/contacts/suppliers?new=1', permission: ['vendors:create'], icon: Factory },
    ],
  },
  {
    heading: 'Inventory',
    items: [
      { label: 'Product', to: '/inventory/products?new=1', permission: ['products:create'], icon: Package },
      { label: 'Stock Adjustment', to: '/inventory/stock?new=1', permission: ['stock_adjustments:create'], icon: SlidersHorizontal },
    ],
  },
];
