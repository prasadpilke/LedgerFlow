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
  Calculator,
  CalendarCheck,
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
  IndianRupee,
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
  ReceiptIndianRupee,
  ReceiptText,
  Repeat,
  RotateCcw,
  Route,
  Scale,
  Settings,
  Shapes,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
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
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';

/** Each kind of work has one place in the app, and one strong colour (see styles/tokens.css). */
export type AreaId = 'today' | 'sell' | 'buy' | 'stock' | 'money' | 'reports' | 'setup';

export interface AreaLink {
  label: string;
  /** What the page is for, in words any new employee understands. */
  hint: string;
  to: string;
  /** Any one of these codes is enough to see the link. */
  permission?: string[];
  icon: LucideIcon;
  /** Kept under "More", so the row only holds the everyday pages. */
  more?: boolean;
}

export interface WorkArea {
  id: AreaId;
  label: string;
  icon: LucideIcon;
  links: AreaLink[];
}

export const WORK_AREAS: WorkArea[] = [
  {
    id: 'today',
    label: 'Today',
    icon: CalendarCheck,
    links: [
      { label: 'Overview', hint: 'What needs attention and how the business is doing', to: '/dashboard', permission: ['dashboard:view'], icon: LayoutDashboard },
      { label: 'Approvals', hint: 'Requests waiting for a yes or no', to: '/approvals', permission: ['approvals:view'], icon: CheckSquare },
      { label: 'Notifications', hint: 'Low stock, overdue bills and other alerts', to: '/notifications', icon: Bell },
    ],
  },
  {
    id: 'sell',
    label: 'Sell',
    icon: ReceiptIndianRupee,
    links: [
      { label: 'Invoices', hint: 'Every bill you have made, paid or not', to: '/sales/invoices', permission: ['invoices:view', 'pos:view', 'proforma:view', 'delivery_challans:view'], icon: FileText },
      { label: 'New invoice', hint: 'Make a bill for a customer', to: '/sales/new', permission: ['invoices:create'], icon: FilePlus2 },
      { label: 'Counter sale', hint: 'Quick billing at the shop counter', to: '/sales/pos', permission: ['pos:view'], icon: Store },
      { label: 'Quotations', hint: 'Give a price before the sale', to: '/sales/quotations', permission: ['quotations:view'], icon: FileSpreadsheet },
      { label: 'Sales orders', hint: 'Orders accepted but not yet billed', to: '/sales/orders', permission: ['sales_orders:view'], icon: ClipboardList },
      { label: 'Customers', hint: 'Who buys from you and what they owe', to: '/contacts/customers', permission: ['customers:view'], icon: UserCheck },
      { label: 'Receipts and refunds', hint: 'Money from customers, money returned, and TDS', to: '/sales/receipts-refunds', permission: ['payment_receipts:view'], icon: HandCoins, more: true },
      { label: 'Payment reminders', hint: 'Messages for customers whose payment is due', to: '/settings/followups', permission: ['payment_receipts:view'], icon: BellRing, more: true },
      { label: 'Sales returns', hint: 'Take goods back and give a credit note', to: '/sales/returns', permission: ['credit_notes:view'], icon: Undo2, more: true },
      { label: 'Delivery challans', hint: 'Send goods now and make the bill later', to: '/sales/challans', permission: ['delivery_challans:view'], icon: Truck, more: true },
      { label: 'Proforma invoices', hint: 'An advance bill that does not touch stock or GST', to: '/sales/proforma', permission: ['proforma:view'], icon: FileClock, more: true },
      { label: 'Price lists', hint: 'Special prices for chosen customers', to: '/sales/price-lists', permission: ['price_lists:view'], icon: Tags, more: true },
      { label: 'Repeat invoices', hint: 'Bills you repeat every week, month or quarter', to: '/sales/auto-billing', permission: ['recurring_job_work:view'], icon: Repeat, more: true },
      { label: 'E-invoice', hint: 'The file for the e-invoice portal, and the IRN it gives you', to: '/sales/e-invoice', permission: ['invoices:view'], icon: QrCode, more: true },
      { label: 'E-way bills', hint: 'The file for the e-way bill portal when goods travel', to: '/compliance/eway-dispatch', permission: ['delivery_challans:view', 'invoices:view'], icon: Route, more: true },
      { label: 'Export invoices', hint: 'Bills in another currency with port and shipping details', to: '/sales/export', permission: ['invoices:view'], icon: Globe, more: true },
      { label: 'Job work', hint: 'Material sent out or taken in for processing', to: '/sales/job-work', permission: ['recurring_job_work:view'], icon: Briefcase, more: true },
      { label: 'Sales adjustments', hint: 'Add to the amount of a bill already made', to: '/sales/adjustments', permission: ['invoices:view'], icon: FileDiff, more: true },
    ],
  },
  {
    id: 'buy',
    label: 'Buy',
    icon: ShoppingBag,
    links: [
      { label: 'Purchase bills', hint: 'Every bill from your suppliers', to: '/purchases', permission: ['purchase_bills:view'], icon: ReceiptText },
      { label: 'New purchase', hint: "Enter a supplier's bill and add its stock", to: '/purchases/new', permission: ['purchase_bills:create'], icon: PlusCircle },
      { label: 'Purchase orders', hint: 'Orders you have placed with suppliers', to: '/purchases/orders', permission: ['purchase_orders:view'], icon: ShoppingCart },
      { label: 'Goods received', hint: 'Check a delivery in and note any damage', to: '/purchases/receipts', permission: ['goods_receipts:view'], icon: PackageCheck },
      { label: 'Suppliers', hint: 'Who you buy from and what you owe', to: '/contacts/suppliers', permission: ['vendors:view'], icon: Factory },
      { label: 'Supplier payments', hint: 'Money you have paid to suppliers', to: '/purchases/payouts', permission: ['payments_made:view'], icon: Banknote, more: true },
      { label: 'Supplier refunds', hint: 'Money suppliers have given back', to: '/purchases/refunds', permission: ['payments_made:view'], icon: RotateCcw, more: true },
      { label: 'Purchase returns', hint: 'Send goods back and record a debit note', to: '/purchases/returns', permission: ['debit_notes:view'], icon: PackageX, more: true },
    ],
  },
  {
    id: 'stock',
    label: 'Stock',
    icon: Boxes,
    links: [
      { label: 'Products', hint: 'Your items, their prices and GST rates', to: '/inventory/products', permission: ['products:view'], icon: Package },
      { label: 'Stock in hand', hint: 'How much you have, and where', to: '/inventory/stock', permission: ['stock:view'], icon: PackageSearch },
      { label: 'Transfers', hint: 'Move stock from one place to another', to: '/inventory/transfers', permission: ['warehouse_transfers:view'], icon: ArrowLeftRight },
      { label: 'Stock count', hint: 'Count the shelves and correct the numbers', to: '/inventory/stock-counts', permission: ['stock_adjustments:view'], icon: ClipboardCheck },
      { label: 'Warehouses', hint: 'Your shops, godowns and stores', to: '/inventory/warehouses', permission: ['warehouses:view'], icon: Warehouse },
      { label: 'Batches and expiry', hint: 'Batch numbers, and what expires soon', to: '/inventory/batches', permission: ['stock:view'], icon: CalendarClock, more: true },
      { label: 'Stock history', hint: 'Every item that came in or went out', to: '/inventory/history', permission: ['stock:view'], icon: History, more: true },
      { label: 'Categories and units', hint: 'Product groups, and pieces, kilos or metres', to: '/inventory/categories', permission: ['products:view'], icon: Shapes, more: true },
    ],
  },
  {
    id: 'money',
    label: 'Money',
    icon: IndianRupee,
    links: [
      { label: 'Payments', hint: 'All money received and paid', to: '/payments', permission: ['payment_receipts:view', 'payments_made:view'], icon: CreditCard },
      { label: 'Ledgers', hint: 'The full account of a customer, a supplier, cash or bank', to: '/books/ledgers', permission: ['books:view'], icon: BookOpen },
      { label: 'Dues', hint: 'Who owes you, whom you owe, and how late', to: '/finance/ageing', permission: ['reports:view'], icon: Hourglass },
      { label: 'Expenses', hint: 'Rent, salaries, transport and other costs', to: '/finance/expenses', permission: ['expenses:view'], icon: Receipt },
      { label: 'Bank accounts', hint: 'Balances in bank, cash and UPI', to: '/books/bank-accounts', permission: ['bank_accounts:view'], icon: Landmark },
      { label: 'Account heads', hint: 'The heads your books are kept under', to: '/books/accounts', permission: ['books:view'], icon: ListTree, more: true },
      { label: 'Journal vouchers', hint: 'Entries made directly in the books', to: '/books/journals', permission: ['books:view'], icon: NotebookPen, more: true },
      { label: 'Period lock', hint: 'Close your books up to a date', to: '/books/period-lock', permission: ['settings:edit'], icon: Lock, more: true },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: BarChart3,
    links: [
      { label: 'All reports', hint: 'Sales, purchases, stock, expenses and profit', to: '/reports', permission: ['reports:view'], icon: PieChart },
      { label: 'Financial statements', hint: 'Trial balance, profit and loss, balance sheet', to: '/reports/financial-statements', permission: ['reports:view'], icon: Scale },
      { label: 'GST summary', hint: 'GST collected, GST paid and the difference', to: '/reports/tax', permission: ['reports:view', 'gst_reports:view'], icon: Percent },
      { label: 'GST matching', hint: 'Check your purchases against GSTR-2A and 2B', to: '/compliance/gst', permission: ['gst_reports:view'], icon: BadgePercent },
      { label: 'Stock value', hint: 'What your stock is worth today', to: '/reports/stock', permission: ['reports:view'], icon: Calculator },
      { label: 'Payments register', hint: 'Every payment in and out, by date', to: '/reports/payments', permission: ['reports:view'], icon: ArrowDownUp },
    ],
  },
  {
    id: 'setup',
    label: 'Setup',
    icon: Settings,
    links: [
      { label: 'Business profile', hint: 'Name, address and contact details', to: '/settings/profile', permission: ['settings:view'], icon: Building2 },
      { label: 'GST details', hint: 'Your GSTIN, which puts GST on your bills', to: '/settings/tax', permission: ['settings:view'], icon: ShieldCheck },
      { label: 'Staff', hint: 'Who can log in, and what each person may do', to: '/team/staff', permission: ['staff:view'], icon: IdCard },
      { label: 'Roles', hint: 'Ready-made access for common jobs', to: '/team/roles', permission: ['staff:view'], icon: Users },
      { label: 'Invoice settings', hint: 'Terms, bank details and notes printed on bills', to: '/settings/invoice', permission: ['settings:view'], icon: FileCog },
      { label: 'Import data', hint: 'Bring products and parties in from a CSV file', to: '/settings/import', permission: ['settings:edit'], icon: Upload },
      { label: 'Digital signature', hint: 'Pictures of your signature and stamp', to: '/digital-signature', permission: ['settings:view'], icon: Signature, more: true },
      { label: 'Signatory', hint: 'The words under the signature on your bills', to: '/settings/signatory', permission: ['settings:edit'], icon: PenTool, more: true },
      { label: 'Document design', hint: 'Layout, paper size and columns of printed bills', to: '/settings/document-designer', permission: ['settings:edit'], icon: Palette, more: true },
      { label: 'Numbering', hint: 'The letters in front of each bill number', to: '/settings/numbering', permission: ['settings:edit'], icon: Hash, more: true },
      { label: 'Business rules', hint: 'When a sale is stopped or needs approval', to: '/settings/modules', permission: ['settings:edit'], icon: ToggleRight, more: true },
      { label: 'Merge duplicates', hint: 'Join two records of the same product or party', to: '/settings/cleanup', permission: ['settings:edit'], icon: Merge, more: true },
      { label: 'Trash', hint: 'Bring back something deleted by mistake', to: '/settings/trash', permission: ['settings:edit'], icon: Trash2, more: true },
      { label: 'Appearance', hint: 'Light or dark, only for you', to: '/settings/preferences', permission: ['settings:view'], icon: SlidersHorizontal, more: true },
    ],
  },
];

/** The areas and pages open to someone. `can` tells whether they hold any one of the codes. */
export function areasFor(can: (...codes: string[]) => boolean): WorkArea[] {
  return WORK_AREAS.map((area) => ({
    ...area,
    links: area.links.filter((l) => !l.permission || can(...l.permission)),
  })).filter((area) => area.links.length > 0);
}

/** The most specific link for a URL, so /purchases/orders is not taken for /purchases. */
export function findPlace(pathname: string): { area: WorkArea; link?: AreaLink } {
  let best: { area: WorkArea; link?: AreaLink } = { area: WORK_AREAS[0]! };
  for (const area of WORK_AREAS) {
    for (const link of area.links) {
      const matches = pathname === link.to || pathname.startsWith(`${link.to}/`);
      if (matches && link.to.length > (best.link?.to.length ?? 0)) best = { area, link };
    }
  }
  return best;
}

export interface QuickCreateItem {
  label: string;
  to: string;
  permission: string[];
  icon: LucideIcon;
}

/** Everything the "New" button can start. `?new=1` opens the form on the target page. */
export const QUICK_CREATE_GROUPS: Array<{ area: AreaId; heading: string; items: QuickCreateItem[] }> = [
  {
    area: 'sell',
    heading: 'Sell',
    items: [
      { label: 'Invoice', to: '/sales/new', permission: ['invoices:create'], icon: FilePlus2 },
      { label: 'Quotation', to: '/sales/quotations?new=1', permission: ['quotations:create'], icon: FileSpreadsheet },
      { label: 'Sales order', to: '/sales/orders?new=1', permission: ['sales_orders:create'], icon: ClipboardList },
      { label: 'Delivery challan', to: '/sales/challans?new=1', permission: ['delivery_challans:create'], icon: Truck },
      { label: 'Proforma invoice', to: '/sales/proforma?new=1', permission: ['proforma:create'], icon: FileClock },
      { label: 'Credit note', to: '/sales/returns?new=1', permission: ['credit_notes:create'], icon: Undo2 },
      { label: 'Customer', to: '/contacts/customers?new=1', permission: ['customers:create'], icon: UserCheck },
    ],
  },
  {
    area: 'buy',
    heading: 'Buy',
    items: [
      { label: 'Purchase bill', to: '/purchases/new', permission: ['purchase_bills:create'], icon: ReceiptText },
      { label: 'Debit note', to: '/purchases/returns?new=1', permission: ['debit_notes:create'], icon: PackageX },
      { label: 'Supplier', to: '/contacts/suppliers?new=1', permission: ['vendors:create'], icon: Factory },
    ],
  },
  {
    area: 'stock',
    heading: 'Stock',
    items: [
      { label: 'Product', to: '/inventory/products?new=1', permission: ['products:create'], icon: Package },
      { label: 'Stock correction', to: '/inventory/stock?new=1', permission: ['stock_adjustments:create'], icon: SlidersHorizontal },
    ],
  },
  {
    area: 'money',
    heading: 'Money',
    items: [
      { label: 'Payment received', to: '/sales/receipts-refunds?new=1', permission: ['payment_receipts:create'], icon: HandCoins },
      { label: 'Payment to supplier', to: '/purchases/payouts?new=1', permission: ['payments_made:create'], icon: Banknote },
      { label: 'Expense', to: '/finance/expenses?new=1', permission: ['expenses:create'], icon: Receipt },
    ],
  },
];
