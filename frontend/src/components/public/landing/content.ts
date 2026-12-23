import {
  Armchair,
  ArrowLeftRight,
  BarChart3,
  Barcode,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  Cpu,
  CreditCard,
  Database,
  Factory,
  FileMinus2,
  FileSpreadsheet,
  FileText,
  History,
  Hourglass,
  IdCard,
  KeyRound,
  LayoutDashboard,
  PackageCheck,
  PackageSearch,
  PackageX,
  Percent,
  PieChart,
  Pill,
  Printer,
  ReceiptIndianRupee,
  ReceiptText,
  RefreshCw,
  Scale,
  Share2,
  ShieldCheck,
  Shirt,
  ShoppingCart,
  Smartphone,
  Store,
  Truck,
  UserCog,
  Users,
  Wallet,
  Warehouse,
  Wrench,
} from 'lucide-react';

export const WORKFLOW_NODES = [
  {
    label: 'Purchase Order',
    note: 'Issue supplier orders',
    detail: 'Raise an order to your supplier with the destination warehouse and expected delivery date.',
    icon: ShoppingCart,
  },
  {
    label: 'Goods Receipt',
    note: 'Verify stock intake',
    detail: 'Count what arrived and set damaged units aside before anything enters sellable stock.',
    icon: PackageCheck,
  },
  {
    label: 'Inventory Update',
    note: 'Live warehouse balance',
    detail: 'Good units are added to the warehouse and the weighted average cost is recalculated.',
    icon: Boxes,
  },
  {
    label: 'Sales Invoice',
    note: 'GST / Non-GST billing',
    detail: 'Bill the customer. Tax is worked out for you and stock is deducted when you finalize.',
    icon: FileText,
  },
  {
    label: 'Payment',
    note: 'Allocated receipts',
    detail: 'Record a full or part payment against the invoice, and the balance due updates.',
    icon: CreditCard,
  },
  {
    label: 'Reports',
    note: 'Sales, tax & margin',
    detail: 'The same entries feed your sales, tax and margin reports. Nothing is typed twice.',
    icon: BarChart3,
  },
];


export const FEATURE_SECTIONS = [
  {
    id: 'inventory-features',
    label: 'Inventory',
    icon: Boxes,
    eyebrow: 'Inventory Operations',
    title: 'Inventory that stays connected',
    subtitle: 'Track stock levels, warehouses, batches, and valuation from a single organization ledger.',
    cards: [
      {
        title: 'Centralized Inventory',
        icon: Database,
        description: 'Every invoice, purchase bill, and return reads and updates the same real-time catalog.',
      },
      {
        title: 'Multi-Warehouse Stock',
        icon: Warehouse,
        description: 'Monitor balances across Main Warehouse and branch store locations simultaneously.',
      },
      {
        title: 'Stock Transfers',
        icon: ArrowLeftRight,
        description: 'Dispatch inventory in transit and receive cleanly with cancellation rollback safety.',
      },
      {
        title: 'Batch & Expiry Tracking',
        icon: CalendarClock,
        description: 'Assign lot batches, surface 30-day expiry alerts, and block sales from expired batches.',
      },
      {
        title: 'Barcode Management',
        icon: Barcode,
        description: 'Generate internal EAN-13 barcodes and look up products or variants fast during billing.',
      },
      {
        title: 'Stock Valuation',
        icon: Scale,
        description: 'Recalculate weighted moving average cost on receipts and audit stock count variances.',
      },
    ],
  },
  {
    id: 'sales-features',
    label: 'Sales',
    icon: ReceiptIndianRupee,
    eyebrow: 'Billing & Revenue',
    title: 'Faster sales and billing',
    subtitle: 'Move from quote to sales order to GST invoice and payment collection without double entry.',
    cards: [
      {
        title: 'GST Billing',
        icon: Percent,
        description: 'Automatic intra-state CGST/SGST and inter-state IGST calculation with HSN/SAC details.',
      },
      {
        title: 'Quotations',
        icon: FileSpreadsheet,
        description: 'Create itemized estimates with validity dates and convert them cleanly to orders or bills.',
      },
      {
        title: 'Sales Orders',
        icon: ClipboardList,
        description: 'Confirm customer commitments and fulfill ordered units partially or in full.',
      },
      {
        title: 'Invoice Management',
        icon: FileText,
        description: 'Draft, finalize, Print / PDF, record sales returns, and issue applied credit notes.',
      },
      {
        title: 'Customer Management',
        icon: Users,
        description: 'Maintain customer credit limits, price lists, billing details, and overdue ageing.',
      },
      {
        title: 'Payment Tracking',
        icon: CreditCard,
        description: 'Allocate partial or full customer receipts safely with idempotency protection.',
      },
    ],
  },
  {
    id: 'purchase-features',
    label: 'Purchases',
    icon: ShoppingCart,
    eyebrow: 'Procurement',
    title: 'Complete purchase operations',
    subtitle: 'Keep supplier orders, physical receipts, damaged item exclusions, and vendor payables aligned.',
    cards: [
      {
        title: 'Purchase Management',
        icon: ReceiptText,
        description: 'Create draft or received supplier bills updating stock balances and input GST.',
      },
      {
        title: 'Purchase Orders',
        icon: ShoppingCart,
        description: 'Issue vendor purchase orders with destination warehouse and expected delivery dates.',
      },
      {
        title: 'Supplier Management',
        icon: Factory,
        description: 'Organize vendor contacts, GSTIN, credit terms, and supplier balance ledgers.',
      },
      {
        title: 'Goods Receipts',
        icon: PackageCheck,
        description: 'Inspect received vs damaged units before creating supplier bills automatically.',
      },
      {
        title: 'Purchase Returns',
        icon: PackageX,
        description: 'Return damaged or excess items cleanly from billed receipts.',
      },
      {
        title: 'Debit Notes',
        icon: FileMinus2,
        description: 'Generate supplier debit notes and adjust remaining vendor payable balances.',
      },
    ],
  },
  {
    id: 'reporting-features',
    label: 'Reports',
    icon: BarChart3,
    eyebrow: 'Analytics & Accounts',
    title: 'Know your business',
    subtitle: 'Access live operational metrics, expense tracking, party ledgers, and exportable business reports.',
    cards: [
      {
        title: 'Business Dashboard',
        icon: LayoutDashboard,
        description: 'Review sales, cash collections, stock alerts, and approvals across custom date presets.',
      },
      {
        title: 'Sales Reports',
        icon: BarChart3,
        description: 'Analyze invoice totals, product margins, customer revenue, and CSV exports.',
      },
      {
        title: 'Purchase Reports',
        icon: PieChart,
        description: 'Track period purchases, GST tax summaries, and supplier outstanding dues.',
      },
      {
        title: 'Inventory Reports',
        icon: PackageSearch,
        description: 'Monitor stock valuation by warehouse, low-stock lists, dead stock, and near-expiry lots.',
      },
      {
        title: 'Expense Tracking',
        icon: Wallet,
        description: 'Record operating expenses by category with approval status and profit impact.',
      },
      {
        title: 'Ledgers & Ageing',
        icon: Hourglass,
        description: 'Track customer receivables and supplier payables with bucketed overdue breakdowns.',
      },
    ],
  },
  {
    id: 'team-features',
    label: 'Team',
    icon: UserCog,
    eyebrow: 'Security & Governance',
    title: 'Team collaboration and security',
    subtitle: 'Assign cashiers and stock managers to shared business stock while protecting sensitive finances.',
    cards: [
      {
        title: 'Employee Accounts',
        icon: IdCard,
        description: 'Issue individual logins and sequential Employee IDs (EMP-0001) inside your team.',
      },
      {
        title: 'Role-Based Access',
        icon: ShieldCheck,
        description: 'Assign Cashier, Stock Manager, Accountant, Manager, or custom permission roles.',
      },
      {
        title: 'Shared Organization Inventory',
        icon: Share2,
        description: 'Employees operate directly on the business owner catalog without duplicated copies.',
      },
      {
        title: 'Organization Isolation',
        icon: Building2,
        description: 'Multi-tenant membership enforcement and PostgreSQL row isolation keep businesses separated.',
      },
      {
        title: 'Activity Tracking',
        icon: History,
        description: 'Record key inventory, invoice, and permission changes in the audit log.',
      },
      {
        title: 'Secure Authentication',
        icon: KeyRound,
        description: 'Mobile number and OTP login, HttpOnly session cookies, and an individual login for every person.',
      },
    ],
  },
];


export const HOME_INDUSTRIES = [
  {
    name: 'Retail Stores',
    desc: 'Fast counter billing, SKU/barcode lookup, and daily collection tracking.',
    to: '/industries#retail',
    icon: Store,
  },
  {
    name: 'Wholesale Businesses',
    desc: 'Custom price lists, credit limits, and receivables ageing.',
    to: '/industries#wholesale',
    icon: Boxes,
  },
  {
    name: 'Distributors',
    desc: 'Multi-warehouse stock transfers and sales order fulfillment.',
    to: '/industries#distributors',
    icon: Truck,
  },
  {
    name: 'Manufacturing',
    desc: 'Purchase orders, goods receipts, batches, and weighted average cost.',
    to: '/industries#manufacturing',
    icon: Factory,
  },
  {
    name: 'Electronics',
    desc: 'HSN codes, high-SKU catalogs, returns, and warranty batch tracking.',
    to: '/industries#electronics',
    icon: Cpu,
  },
  {
    name: 'Hardware & Sanitary',
    desc: 'Multi-unit measures, branch stores, and supplier payables.',
    to: '/industries#hardware',
    icon: Wrench,
  },
  {
    name: 'Garments & Textiles',
    desc: 'Size and color product variants with stock count audits.',
    to: '/industries#garments',
    icon: Shirt,
  },
  {
    name: 'Furniture',
    desc: 'Quotations converted to partial invoices with balance due tracking.',
    to: '/industries',
    icon: Armchair,
  },
  {
    name: 'Mobile Retailers',
    desc: 'Barcode lookups, GST tax receipts, and cashier access control.',
    to: '/industries#electronics',
    icon: Smartphone,
  },
  {
    name: 'Pharma & General Trading',
    desc: 'Batch expiry alerts with automated blocking of expired lot sales.',
    to: '/industries',
    icon: Pill,
  },
];

export const HERO_PHRASES = [
  'GST Billing in 15 Seconds',
  'Multi-Godown Stock Control',
  'Instant WhatsApp PDF Sharing',
  'Isolated Multi-Business ERP',
];

export const METRICS: Array<{
  label: string;
  note: string;
  value?: number;
  prefix?: string;
  suffix?: string;
  /** Shown as it is when there is no number to count to. */
  text?: string;
}> = [
  { value: 100, suffix: '%', label: 'Tenant Isolated', note: 'Every record belongs to one business' },
  { value: 15, suffix: 's', label: 'Invoice Generation', note: 'Customer, items, tax and total' },
  { value: 4, prefix: 'A', label: 'Print Ready', note: 'GST invoices on paper or PDF' },
  { text: 'Live', label: 'Multi-Warehouse Sync', note: 'Same numbers on every screen' },
];

/** Photo ids are from Unsplash (free licence). */
export const AUDIENCES = [
  {
    id: 'wholesalers',
    label: 'Wholesalers',
    line: 'Bulk orders on credit, billed at each customer’s own price.',
    workflow: [
      'Quote from the customer’s own price list',
      'Turn it into a sales order and fill it in full or in parts',
      'Raise the GST invoice and add it to the customer balance',
      'Match each receipt to the open invoices',
    ],
    highlights: ['Price lists per customer', 'Credit limits and ageing'],
    photo: '1586528116311-ad8dd3c8310d',
    alt: 'Large wholesale warehouse floor with cartons stacked on racks',
    to: '/industries#wholesale',
    icon: Boxes,
  },
  {
    id: 'distributors',
    label: 'Distributors',
    line: 'Stock moving between godowns, with every unit accounted for in transit.',
    workflow: [
      'Send a purchase order to your supplier',
      'Receive the goods and set damaged units aside',
      'Transfer stock from the main godown to a branch',
      'Send each delivery out with a dispatch challan',
    ],
    highlights: ['Godown transfers', 'Orders filled in parts'],
    photo: '1553413077-190dd305871c',
    alt: 'Aisle between tall racks of packed goods in a distribution warehouse',
    to: '/industries#distributors',
    icon: Truck,
  },
  {
    id: 'retail',
    label: 'Retail Chains',
    line: 'Quick counter billing in every branch, on one shared catalogue.',
    workflow: [
      'Scan or search the item at the counter',
      'Take cash, UPI or card',
      'Print the bill or send it on WhatsApp',
      'See the day’s sales and collections on the dashboard',
    ],
    highlights: ['Barcode lookup', 'Separate cashier logins'],
    photo: '1578916171728-46686eac8d58',
    alt: 'Bright supermarket aisle with stocked shelves on both sides',
    to: '/industries#retail',
    icon: Store,
  },
  {
    id: 'hardware',
    label: 'Hardware & Traders',
    line: 'Thousands of small items in mixed units, bought and sold on account.',
    workflow: [
      'Add each item once with its unit, HSN code and tax rate',
      'Enter the supplier bill to update stock and input GST',
      'Bill in pieces, boxes, kilos or metres',
      'Track what you owe and what is owed to you',
    ],
    highlights: ['Pieces, boxes, kilos, metres', 'Supplier balances'],
    photo: '1540103711724-ebf833bde8d1',
    alt: 'Drill, hammer, measuring tape and other hand tools laid out on a bench',
    to: '/industries#hardware',
    icon: Wrench,
  },
];

export const SECURITY_POINTS = [
  {
    title: 'Tenant Isolation',
    text: 'Every record belongs to one business.',
    note: 'Each request names a business_id, but the server treats it only as a hint: it looks up your active membership first and answers with an error if you do not belong. Queries then run inside that business alone, and row-level security is switched on for every table in the database.',
    icon: Building2,
  },
  {
    title: 'Mobile OTP Login',
    text: 'A one-time password instead of one that can be reused or shared.',
    note: 'An OTP expires after 5 minutes and stops working after 5 wrong attempts. Only a keyed hash of it is stored. Your session then lives in an HttpOnly cookie that scripts on the page cannot read.',
    icon: Smartphone,
  },
  {
    title: 'Role-Based Access',
    text: 'View, create, edit and delete are separate switches for each module.',
    note: 'The server checks the permission on every request, so hiding a button is never the only protection. A person can hold different permissions in each business, and nobody can grant more than they hold themselves.',
    icon: ShieldCheck,
  },
  {
    title: 'Real-Time Sync',
    text: 'One person bills or receives stock, and everyone else sees the new numbers.',
    note: 'The server pushes a small change notice to every open screen in the same business. Each screen then reloads only the lists that changed. Notices never cross from one business to another.',
    icon: RefreshCw,
  },
  {
    title: 'A4 Print-Ready GST Invoices',
    text: 'Laid out for A4 paper and PDF.',
    note: 'GSTIN, HSN codes, tax split, terms and signature are placed for A4 paper. Print from the invoice page, or let your customer save the PDF from the link you share.',
    icon: Printer,
  },
];

export const FAQS = [
  {
    q: 'Do I need a password to log in?',
    a: 'No. You and your staff log in with a mobile number and a one-time password. If you opened your account earlier with an email and password, you can still use it and add your mobile number later.',
  },
  {
    q: 'Can I run more than one business from the same login?',
    a: 'Yes. Add another business from the switcher at the top of the screen. Each one has its own stock, customers, invoices, staff and reports, and nothing is mixed between them.',
  },
  {
    q: 'How does LedgerFlow decide between CGST/SGST and IGST?',
    a: 'It compares your state with the place of supply on the invoice. Same state gives CGST and SGST; a different state gives IGST. The rate comes from the product, and you can bill with prices that include or exclude tax.',
  },
  {
    q: 'I am not registered for GST. Can I still use it?',
    a: 'Yes. Leave the GSTIN empty and create non-GST bills. Stock, payments and customer balances work the same way.',
  },
  {
    q: 'What will my staff be able to see?',
    a: 'Only what you allow. Start from a ready role such as Cashier, Stock Manager or Accountant, then switch single permissions on or off for each person. Purchase cost and profit stay hidden from billing staff.',
  },
  {
    q: 'How does sending an invoice on WhatsApp work?',
    a: 'Press the WhatsApp button on the document. WhatsApp opens with the message and a private link already filled in, and you press send. Your customer can view or download the PDF without an account. The link works for 30 days.',
  },
  {
    q: 'Can I bring in my existing products and customers?',
    a: 'Yes. You can import products, customers, suppliers and opening stock from CSV files, with a preview before anything is saved.',
  },
];
