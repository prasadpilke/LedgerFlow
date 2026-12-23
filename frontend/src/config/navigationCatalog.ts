import { FileText, Boxes, Factory, Shirt, Smartphone, Store, Truck, Wrench } from 'lucide-react';
import type { ElementType } from 'react';
import { NAV_GROUPS } from './appNavigation';

export interface FeatureCatalogItem {
  label: string;
  to: string;
  icon: ElementType;
}

export interface FeatureCatalogGroup {
  heading: string;
  sectionId: string;
  summary: string;
  items: FeatureCatalogItem[];
}

/** Same icon as the matching screen inside the app, so the two never drift apart. */
const APP_ICONS = new Map<string, ElementType>(
  NAV_GROUPS.flatMap((g) => [g, ...(g.children ?? [])]).map(({ label, icon }) => [label, icon]),
);

function item(label: string, to: string): FeatureCatalogItem {
  return { label, to, icon: APP_ICONS.get(label) ?? FileText };
}

export const FEATURES_MEGA_GROUPS: FeatureCatalogGroup[] = [
  {
    heading: 'INVENTORY MANAGEMENT',
    sectionId: 'inventory',
    summary: 'Real-time item tracking, variants, batches, warehouses, and physical audits.',
    items: [
      item('Products & Variants', '/features#inventory'),
      item('Categories & Units', '/features#inventory'),
      item('Warehouses', '/features#warehouses'),
      item('Stock Transfers', '/features#warehouses'),
      item('Batches & Expiry', '/features#inventory'),
      item('Stock Counts', '/features#inventory'),
      item('Stock Overview', '/features#inventory'),
      item('Stock History', '/features#inventory'),
      item('Data Import Wizard', '/features#reports'),
    ],
  },
  {
    heading: 'SALES & BILLING',
    sectionId: 'billing',
    summary: 'Counter POS, Proforma, Dispatch Challans, GST invoicing, Exports & E-Invoice.',
    items: [
      item('Counter POS', '/features#billing'),
      item('Create Invoice', '/features#billing'),
      item('Proforma Bills', '/features#billing'),
      item('Dispatch Challans', '/features#billing'),
      item('Quotations', '/features#billing'),
      item('Sales Orders', '/features#billing'),
      item('All Invoices', '/features#billing'),
      item('Auto-Billing', '/features#billing'),
      item('Export Billing', '/features#billing'),
      item('Job Work Orders', '/features#billing'),
      item('Sales Adjustments', '/features#billing'),
      item('Returns & Credits', '/features#billing'),
      item('Customer Receipts & Refunds', '/features#billing'),
      item('Price Lists', '/features#billing'),
      item('E-Invoice Hub', '/features#billing'),
    ],
  },
  {
    heading: 'PURCHASE MANAGEMENT',
    sectionId: 'purchases',
    summary: 'Purchase Orders, GRNs, supplier bills, payouts, refunds, and debit notes.',
    items: [
      item('Purchase Orders', '/features#purchases'),
      item('Goods Receipts', '/features#purchases'),
      item('Purchase Bills', '/features#purchases'),
      item('New Purchase Bill', '/features#purchases'),
      item('Supplier Payouts', '/features#purchases'),
      item('Supplier Refunds', '/features#purchases'),
      item('Returns & Debits', '/features#purchases'),
      item('Suppliers', '/features#purchases'),
    ],
  },
  {
    heading: 'FINANCE & REPORTING',
    sectionId: 'reports',
    summary: 'Ledgers, Bank reconciliation, Journal Vouchers, GST Compliance, and Statements.',
    items: [
      item('Party & Cash Ledgers', '/features#reports'),
      item('Payments', '/features#reports'),
      item('Bank Accounts', '/features#reports'),
      item('Account Directory', '/features#reports'),
      item('Journal Vouchers', '/features#reports'),
      item('Expenses', '/features#reports'),
      item('Ageing & Overdue', '/features#reports'),
      item('Financial Statements', '/features#reports'),
      item('Reports Center', '/features#reports'),
      item('Tax & GST Summary', '/features#reports'),
      item('Stock & Valuation', '/features#reports'),
      item('Purchases & Payments', '/features#reports'),
      item('E-Way Dispatch', '/features#reports'),
      item('GST Compliance', '/features#reports'),
    ],
  },
  {
    heading: 'TEAM & BUSINESS',
    sectionId: 'team',
    summary: 'Staff access, RBAC roles, Document Designer, Period Lock, and Data Utilities.',
    items: [
      item('Dashboard', '/features#reports'),
      item('Customers', '/features#team'),
      item('Staff', '/features#team'),
      item('Roles & Permissions', '/features#team'),
      item('Approvals Queue', '/features#team'),
      item('Notifications', '/features#team'),
      item('Period Lock', '/features#team'),
      item('Business Profile', '/features#team'),
      item('Invoice & Operations', '/features#team'),
      item('Document Designer', '/features#team'),
      item('Authorized Signatory', '/features#team'),
      item('Numbering & Series', '/features#team'),
      item('Module Preferences', '/features#team'),
      item('Payment Follow-ups', '/features#team'),
      item('Data Cleanup', '/features#team'),
      item('Trash & Recovery', '/features#team'),
      item('Preferences', '/features#team'),
    ],
  },
];

export interface IndustryCatalogItem {
  label: string;
  description: string;
  to: string;
  icon: ElementType;
}

export interface IndustryCatalogGroup {
  heading: string;
  items: IndustryCatalogItem[];
}

export const INDUSTRIES_MEGA_GROUPS: IndustryCatalogGroup[] = [
  {
    heading: 'COMMERCE & DISTRIBUTION',
    items: [
      {
        label: 'Retail Stores',
        description: 'Fast counter POS billing, barcode scanning, and multi-terminal stock sync.',
        to: '/industries#retail',
        icon: Store,
      },
      {
        label: 'Wholesale Businesses',
        description: 'Bulk pricing tiers, credit limits, and GST tax invoicing.',
        to: '/industries#wholesale',
        icon: Boxes,
      },
      {
        label: 'Distributors',
        description: 'Multi-warehouse transfers, dispatch challans, and route tracking.',
        to: '/industries#distributors',
        icon: Truck,
      },
      {
        label: 'Manufacturing',
        description: 'Raw material control, batch/expiry tracking, and purchase GRNs.',
        to: '/industries#manufacturing',
        icon: Factory,
      },
    ],
  },
  {
    heading: 'SPECIALIZED VERTICALS',
    items: [
      {
        label: 'Hardware & Sanitary',
        description: 'Variant and unit conversions, HSN-coded bills, and party ledgers.',
        to: '/industries#hardware',
        icon: Wrench,
      },
      {
        label: 'Electronics & Mobile Retailers',
        description: 'Serial/batch tracking, warranty logs, and stock audits.',
        to: '/industries#electronics',
        icon: Smartphone,
      },
      {
        label: 'Garments & Textiles',
        description: 'Size/color variants, seasonal stock counts, and fast reorders.',
        to: '/industries#garments',
        icon: Shirt,
      },
    ],
  },
];
