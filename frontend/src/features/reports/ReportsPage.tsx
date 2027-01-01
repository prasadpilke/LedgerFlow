import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { DateRange } from '../../components/ui/DateRange';
import { Select } from '../../components/ui/Select';
import { Choice } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginationMeta } from '../../types/api';
import { saveCsvText } from '../../utils/csv';
import { codeLabel, formatCurrency, formatDate, todayIso } from '../../utils/format';
import { stockText, type StockUnits } from '../../utils/stockUnits';
import { STOCK_MOVES } from '../inventory/stockRegister';
import { VisualAnalyticsTab } from './components/VisualAnalyticsTab';

export type ReportTab =
  | 'visual'
  | 'sales'
  | 'product-sales'
  | 'customer-sales'
  | 'purchases'
  | 'stock'
  | 'warehouse-stock'
  | 'dead-stock'
  | 'near-expiry'
  | 'tax-summary'
  | 'profit-loss'
  | 'payments'
  | 'stock-movements';

interface ReportTabMeta {
  id: ReportTab;
  label: string;
  hint: string;
  hasDateRange?: boolean;
  hasSearch?: boolean;
  hasDays?: boolean;
  /** About one period, so it always has dates. It starts with the month that is running. */
  needsDates?: boolean;
}

const REPORT_TABS: ReportTabMeta[] = [
  { id: 'visual', label: 'Charts', hint: 'How the business is doing. Pick a report to see the full list.' },
  { id: 'profit-loss', label: 'Profit and loss', hint: 'Sales, less the cost of the goods, less expenses.', hasDateRange: true, needsDates: true },
  { id: 'tax-summary', label: 'GST summary', hint: 'GST you collected, GST you can claim back, and the difference.', hasDateRange: true, needsDates: true },
  { id: 'sales', label: 'Sales register', hint: 'Every bill you made, with its GST and profit.', hasDateRange: true, hasSearch: true },
  { id: 'product-sales', label: 'Profit by product', hint: 'What each product sold for, what it cost, and what you made.', hasDateRange: true, hasSearch: true },
  { id: 'customer-sales', label: 'Sales by customer', hint: 'What each customer bought, paid and still owes.', hasDateRange: true, hasSearch: true },
  { id: 'purchases', label: 'Purchase register', hint: "Every supplier's bill, with its GST and what you still owe.", hasDateRange: true, hasSearch: true },
  { id: 'stock', label: 'Stock value', hint: 'What you have, and what it is worth.', hasSearch: true },
  { id: 'warehouse-stock', label: 'Value by warehouse', hint: 'What each shop, godown or store is holding.' },
  { id: 'dead-stock', label: 'Not selling', hint: 'Products that sit on the shelf, and the money tied up in them.', hasDays: true },
  { id: 'near-expiry', label: 'Expiring soon', hint: 'Batches that have expired or are about to.', hasDays: true },
  { id: 'stock-movements', label: 'Stock in and out', hint: 'Every item that came in or went out.', hasDateRange: true, hasSearch: true },
  { id: 'payments', label: 'Payments register', hint: 'Every payment in and out, by date.', hasDateRange: true, hasSearch: true },
];

type ReportRow = Record<string, unknown>;

/** A quantity of a product with its unit. */
const quantity = (value: unknown, row: ReportRow) => stockText(value as string, row as unknown as StockUnits);

/** All reports in one page. The tab says which one is open. */
export function ReportsPage({ initialTab = 'visual' }: { initialTab?: ReportTab }) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<ReportTab>(initialTab);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [chosenFrom, setFromDate] = useState('');
  const [chosenTo, setToDate] = useState('');
  const [days, setDays] = useState('60');
  const [deadView, setDeadView] = useState<'dead' | 'slow'>('dead');
  const [exporting, setExporting] = useState(false);

  const activeMeta = REPORT_TABS.find((t) => t.id === tab) ?? REPORT_TABS[0];
  const fromDate = chosenFrom || (activeMeta.needsDates ? `${(chosenTo || todayIso()).slice(0, 7)}-01` : '');
  const toDate = chosenTo || (activeMeta.needsDates ? todayIso() : '');
  // A report opened from the menu stands alone. "All reports" lets you pick any of them.
  const canPick = initialTab === 'visual';

  const queryStr = useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('limit', '20');
    if (search && activeMeta.hasSearch) params.set('search', search);
    if (fromDate && activeMeta.hasDateRange) params.set('fromDate', fromDate);
    if (toDate && activeMeta.hasDateRange) params.set('toDate', toDate);
    if (activeMeta.hasDays) params.set('days', days);
    return params.toString();
  }, [page, search, fromDate, toDate, days, activeMeta]);

  const reportQ = useQuery({
    queryKey: ['report', tab, queryStr],
    queryFn: () => apiClient.get<unknown>(`/reports/${tab}?${queryStr}`),
    enabled: tab !== 'visual',
  });

  // Normalize heterogeneous report endpoint shapes cleanly
  const normalized = useMemo(() => {
    const raw = reportQ.data;
    if (!raw) {
      return {
        items: [] as ReportRow[],
        pagination: undefined as PaginationMeta | undefined,
        summary: undefined as Record<string, unknown> | undefined,
        byHsn: [] as ReportRow[],
      };
    }

    if (tab === 'warehouse-stock' && Array.isArray(raw)) {
      return { items: raw as ReportRow[] };
    }
    if (tab === 'near-expiry' && Array.isArray(raw)) {
      return { items: raw as ReportRow[] };
    }
    if (tab === 'dead-stock' && !Array.isArray(raw)) {
      const d = raw as { deadStock?: ReportRow[]; slowMoving?: ReportRow[]; cutoffDate?: string; windowDays?: number };
      const list = deadView === 'dead' ? d.deadStock ?? [] : d.slowMoving ?? [];
      return {
        items: list,
        summary: {
          deadCount: d.deadStock?.length ?? 0,
          slowCount: d.slowMoving?.length ?? 0,
          cutoffDate: d.cutoffDate,
          windowDays: d.windowDays,
        } as Record<string, unknown>,
      };
    }
    if (tab === 'tax-summary' && !Array.isArray(raw)) {
      const d = raw as { summary?: Record<string, unknown>; byRate?: ReportRow[]; byHsn?: ReportRow[] };
      return { items: d.byRate ?? [], summary: d.summary, byHsn: d.byHsn ?? [] };
    }
    if (tab === 'profit-loss' && !Array.isArray(raw)) {
      const d = raw as { summary?: Record<string, unknown>; expenseBreakdown?: ReportRow[] };
      return { items: d.expenseBreakdown ?? [], summary: d.summary };
    }

    const std = raw as {
      items?: ReportRow[];
      pagination?: PaginationMeta;
      summary?: Record<string, unknown>;
    };
    return {
      items: std.items ?? [],
      pagination: std.pagination,
      summary: std.summary,
    };
  }, [reportQ.data, tab, deadView]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams(queryStr);
      params.set('format', 'csv');
      saveCsvText(`ledgerflow-${tab}`, await apiClient.get<string>(`/reports/${tab}?${params.toString()}`));
      showToast('success', 'CSV file saved');
    } catch (err) {
      showToast('error', 'The file was not saved', apiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const renderColumns = (): ColumnDef<ReportRow>[] => {
    switch (tab) {
      case 'visual':
        return [];
      case 'sales':
        return [
          { key: 'invoiceNumber', header: 'Invoice no.', render: (r) => <span className="font-medium">{String(r.invoiceNumber)}</span> },
          { key: 'invoiceDate', header: 'Date', render: (r) => formatDate(String(r.invoiceDate)) },
          {
            key: 'customerNameSnapshot',
            header: 'Customer',
            render: (r) => (
              <>
                {String(r.customerNameSnapshot)}
                {Boolean(r.customerGstin) && <span className="block text-ink-secondary">{String(r.customerGstin)}</span>}
              </>
            ),
          },
          { key: 'taxableAmount', header: 'Before GST', align: 'right', render: (r) => formatCurrency(String(r.taxableAmount), currency) },
          { key: 'taxAmount', header: 'GST', align: 'right', render: (r) => formatCurrency(String(r.taxAmount), currency) },
          { key: 'grandTotal', header: 'Total', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.grandTotal), currency)}</span> },
          { key: 'estimatedGrossProfit', header: 'Estimated profit', align: 'right', render: (r) => formatCurrency(String(r.estimatedGrossProfit), currency) },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={String(r.status)} /> },
        ];
      case 'product-sales':
        return [
          { key: 'sku', header: 'Item code', render: (r) => String(r.sku) },
          { key: 'productName', header: 'Product', render: (r) => <span className="font-medium text-ink">{String(r.productName)}</span> },
          { key: 'quantitySold', header: 'Sold', align: 'right', render: (r) => quantity(r.quantitySold, r) },
          { key: 'taxableAmount', header: 'Before GST', align: 'right', render: (r) => formatCurrency(String(r.taxableAmount), currency) },
          { key: 'taxAmount', header: 'GST', align: 'right', render: (r) => formatCurrency(String(r.taxAmount), currency) },
          { key: 'cogs', header: 'Cost', align: 'right', render: (r) => formatCurrency(String(r.cogs), currency) },
          {
            key: 'grossProfit',
            header: 'Profit',
            align: 'right',
            render: (r) => (
              <span className={Number(r.grossProfit) >= 0 ? 'font-semibold text-status-successText' : 'font-semibold text-status-errorText'}>
                {formatCurrency(String(r.grossProfit), currency)}
              </span>
            ),
          },
        ];
      case 'customer-sales':
        return [
          { key: 'customerName', header: 'Customer', render: (r) => <span className="font-medium text-ink">{String(r.customerName)}</span> },
          { key: 'invoiceCount', header: 'Invoices', align: 'right', render: (r) => String(r.invoiceCount) },
          { key: 'taxableAmount', header: 'Before GST', align: 'right', render: (r) => formatCurrency(String(r.taxableAmount), currency) },
          { key: 'taxAmount', header: 'GST', align: 'right', render: (r) => formatCurrency(String(r.taxAmount), currency) },
          { key: 'totalInvoiced', header: 'Total', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.totalInvoiced), currency)}</span> },
          { key: 'totalPaid', header: 'Paid', align: 'right', render: (r) => formatCurrency(String(r.totalPaid), currency) },
          { key: 'balanceDue', header: 'Still to pay', align: 'right', render: (r) => formatCurrency(String(r.balanceDue), currency) },
        ];
      case 'purchases':
        return [
          {
            key: 'purchaseNumber',
            header: 'Bill no.',
            render: (r) => (
              <>
                <span className="font-medium">{String(r.purchaseNumber)}</span>
                {Boolean(r.supplierInvoiceNumber) && (
                  <span className="block text-ink-secondary">their bill {String(r.supplierInvoiceNumber)}</span>
                )}
              </>
            ),
          },
          { key: 'purchaseDate', header: 'Date', render: (r) => formatDate(String(r.purchaseDate)) },
          {
            key: 'supplierNameSnapshot',
            header: 'Supplier',
            render: (r) => (
              <>
                {String(r.supplierNameSnapshot)}
                {Boolean(r.supplierGstin) && <span className="block text-ink-secondary">{String(r.supplierGstin)}</span>}
              </>
            ),
          },
          { key: 'taxableAmount', header: 'Before GST', align: 'right', render: (r) => formatCurrency(String(r.taxableAmount), currency) },
          { key: 'taxAmount', header: 'GST', align: 'right', render: (r) => formatCurrency(String(r.taxAmount), currency) },
          { key: 'grandTotal', header: 'Total', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.grandTotal), currency)}</span> },
          { key: 'balanceDue', header: 'Still to pay', align: 'right', render: (r) => formatCurrency(String(r.balanceDue), currency) },
        ];
      case 'stock':
        return [
          { key: 'sku', header: 'Item code', render: (r) => String(r.sku) },
          { key: 'name', header: 'Product', render: (r) => <span className="font-medium">{String(r.name)}</span> },
          { key: 'hsnSac', header: 'HSN/SAC', render: (r) => String(r.hsnSac ?? '-') },
          { key: 'currentStock', header: 'In stock', align: 'right', render: (r) => quantity(r.currentStock, r) },
          { key: 'onTheWay', header: 'On the way', align: 'right', render: (r) => (Number(r.onTheWay) ? quantity(r.onTheWay, r) : '-') },
          { key: 'avgCost', header: 'Average cost', align: 'right', render: (r) => formatCurrency(String(r.avgCost ?? r.purchasePrice ?? 0), currency) },
          { key: 'stockValue', header: 'Value at cost', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.stockValue), currency)}</span> },
        ];
      case 'warehouse-stock':
        return [
          { key: 'warehouse_code', header: 'Code', render: (r) => String(r.warehouse_code) },
          { key: 'warehouse_name', header: 'Warehouse', render: (r) => <span className="font-medium text-ink">{String(r.warehouse_name)}</span> },
          { key: 'sku_count', header: 'Products in stock', align: 'right', render: (r) => String(r.sku_count) },
          { key: 'in_transit_count', header: 'Products on the way', align: 'right', render: (r) => String(r.in_transit_count) },
          { key: 'cost_valuation', header: 'Value at cost', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.cost_valuation), currency)}</span> },
          { key: 'retail_valuation', header: 'Value at selling price', align: 'right', render: (r) => formatCurrency(String(r.retail_valuation), currency) },
        ];
      case 'dead-stock':
        return [
          { key: 'sku', header: 'Item code', render: (r) => String(r.sku) },
          { key: 'name', header: 'Product', render: (r) => <span className="font-medium">{String(r.name)}</span> },
          { key: 'current_stock', header: 'In stock', align: 'right', render: (r) => quantity(r.current_stock, r) },
          { key: 'stock_value', header: 'Money tied up', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.stock_value), currency)}</span> },
          { key: 'sold_last_n_days', header: `Sold in ${days} days`, align: 'right', render: (r) => quantity(r.sold_last_n_days, r) },
          { key: 'last_sold_date', header: 'Last sold', render: (r) => (r.last_sold_date ? formatDate(String(r.last_sold_date)) : 'Never') },
        ];
      case 'near-expiry':
        return [
          { key: 'sku', header: 'Item code', render: (r) => String(r.sku) },
          { key: 'productName', header: 'Product', render: (r) => <span className="font-medium">{String(r.productName)}</span> },
          { key: 'batchNumber', header: 'Batch', render: (r) => String(r.batchNumber) },
          { key: 'warehouseName', header: 'Warehouse', render: (r) => String(r.warehouseName) },
          {
            key: 'expiryDate',
            header: 'Expires on',
            render: (r) => (
              <div className="flex items-center gap-2">
                <span>{formatDate(String(r.expiryDate))}</span>
                {Boolean(r.isExpired) && <Badge variant="danger">Expired</Badge>}
              </div>
            ),
          },
          { key: 'quantityAvailable', header: 'Left', align: 'right', render: (r) => quantity(r.quantityAvailable, r) },
          { key: 'stockValue', header: 'Value', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.stockValue), currency)}</span> },
        ];
      case 'tax-summary':
        return [
          {
            key: 'tax_rate',
            header: 'GST rate',
            render: (r) => (Boolean(r.is_tax_exempt) ? 'Exempt (0%)' : `${Number(r.tax_rate).toFixed(2)}%`),
          },
          { key: 'taxable_amount', header: 'Taxable sales', align: 'right', render: (r) => formatCurrency(String(r.taxable_amount), currency) },
          { key: 'cgst_amount', header: 'CGST', align: 'right', render: (r) => formatCurrency(String(r.cgst_amount), currency) },
          { key: 'sgst_amount', header: 'SGST', align: 'right', render: (r) => formatCurrency(String(r.sgst_amount), currency) },
          { key: 'igst_amount', header: 'IGST', align: 'right', render: (r) => formatCurrency(String(r.igst_amount), currency) },
          { key: 'total_tax', header: 'Total GST', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.total_tax), currency)}</span> },
        ];
      case 'profit-loss':
        return [
          { key: 'categoryName', header: 'Expense', render: (r) => <span className="font-medium text-ink">{String(r.categoryName)}</span> },
          { key: 'total', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.total), currency)}</span> },
        ];
      case 'payments':
        return [
          { key: 'paymentNumber', header: 'Payment no.', render: (r) => <span className="font-medium">{String(r.paymentNumber)}</span> },
          { key: 'paymentDate', header: 'Date', render: (r) => formatDate(String(r.paymentDate)) },
          { key: 'direction', header: 'In or out', render: (r) => (r.direction === 'incoming' ? 'Received' : 'Paid') },
          { key: 'partyName', header: 'Customer or supplier', render: (r) => String(r.partyName) },
          {
            key: 'paymentMethod',
            header: 'By',
            render: (r) => (
              <>
                {codeLabel(String(r.paymentMethod))}
                {Boolean(r.accountName) && <span className="block text-ink-secondary">{String(r.accountName)}</span>}
              </>
            ),
          },
          { key: 'amount', header: 'Amount', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(String(r.amount), currency)}</span> },
        ];
      case 'stock-movements':
        return [
          { key: 'createdAt', header: 'Date', render: (r) => formatDate(String(r.createdAt)) },
          { key: 'sku', header: 'Item code', render: (r) => String(r.sku) },
          { key: 'productName', header: 'Product', render: (r) => String(r.productName) },
          { key: 'warehouseName', header: 'Warehouse', render: (r) => String(r.warehouseName) },
          {
            key: 'movementType',
            header: 'What happened',
            render: (r) => STOCK_MOVES[String(r.movementType)] ?? codeLabel(String(r.movementType)),
          },
          {
            key: 'quantityChange',
            header: 'Change',
            align: 'right',
            render: (r) => {
              const n = Number(r.quantityChange);
              return (
                <span className={n >= 0 ? 'text-status-successText font-medium' : 'text-status-errorText font-medium'}>
                  {n > 0 && '+'}
                  {quantity(r.quantityChange, r)}
                </span>
              );
            },
          },
          { key: 'newBalance', header: 'Balance after', align: 'right', render: (r) => quantity(r.newBalance, r) },
          { key: 'referenceNumber', header: 'Reference', render: (r) => String(r.referenceNumber ?? '-') },
        ];
    }
  };

  const summary = normalized.summary;
  const dates = fromDate || toDate ? `${fromDate ? formatDate(fromDate) : 'The start'} to ${formatDate(toDate || todayIso())}` : 'All dates';
  const pages = normalized.pagination;
  const money = (amount: unknown) => formatCurrency(String(amount ?? 0), currency);

  return (
    <div className="space-y-5">
      <PageHeader
        title={tab === 'visual' ? 'All reports' : activeMeta.label}
        subtitle={activeMeta.hint}
        actions={
          <div className="flex items-center gap-2 no-print">
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="w-4 h-4" strokeWidth={1.75} />
              Print
            </Button>
            {tab !== 'visual' && (
              <Button variant="secondary" size="sm" onClick={handleExportCsv} isLoading={exporting}>
                <Download className="w-4 h-4" strokeWidth={1.75} />
                Save as CSV
              </Button>
            )}
          </div>
        }
      />

      {tab !== 'visual' && (
        <p className="hidden print:block text-lg font-semibold">
          {activeOrg?.organizationName}
          {activeMeta.hasDateRange && `, ${dates}`}
          {pages && pages.totalPages > 1 && ` (page ${pages.page} of ${pages.totalPages})`}
        </p>
      )}

      {canPick && (
        <div role="tablist" aria-label="Reports" className="flex flex-wrap gap-1.5 no-print">
          {REPORT_TABS.map((item) => {
            const selected = item.id === tab;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setTab(item.id);
                  setSearch('');
                  setPage(1);
                }}
                className={`h-10 px-3.5 rounded-md border text-sm font-semibold transition-colors ${
                  selected
                    ? 'bg-accent text-accent-on border-accent'
                    : 'bg-surface text-ink border-line-strong hover:border-brand hover:text-brand'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'visual' && <VisualAnalyticsTab />}

      {tab === 'sales' && summary && (
        <Totals
          items={[
            { label: 'Total billed', value: money(summary.grossRevenue) },
            { label: 'Before GST', value: money(summary.netRevenueExclTax) },
            { label: 'Money received', value: money(summary.cashReceived) },
            {
              label: 'Estimated profit',
              value: money(summary.estimatedGrossProfit),
              note: `Cost of the goods ${money(summary.costOfGoodsSold)}. Goods that came back later are not taken off here.`,
            },
          ]}
        />
      )}

      {tab === 'purchases' && summary && (
        <Totals
          items={[
            { label: 'Total bought', value: money(summary.totalPurchases) },
            { label: 'GST in it', value: money(summary.totalTax) },
            { label: 'Paid', value: money(summary.totalPaid) },
            { label: 'Still to pay', value: money(summary.totalPayable) },
          ]}
        />
      )}

      {tab === 'payments' && summary && (
        <Totals
          items={[
            { label: 'Money in', value: money(summary.incomingTotal) },
            { label: 'Money out', value: money(summary.outgoingTotal) },
          ]}
        />
      )}

      {tab === 'stock' && summary && (
        <Totals
          items={[
            { label: 'Worth, at what it cost you', value: money(summary.totalStockValue) },
            { label: 'Worth, at your selling price', value: money(summary.totalRetailValue) },
          ]}
        />
      )}

      {tab === 'dead-stock' && summary && (
        <Choice
          label="Which products"
          className="max-w-md"
          options={[
            { id: 'dead', label: `Did not sell (${String(summary.deadCount ?? 0)})` },
            { id: 'slow', label: `Sold slowly (${String(summary.slowCount ?? 0)})` },
          ]}
          value={deadView}
          onChange={setDeadView}
        />
      )}

      {tab === 'tax-summary' && summary && (
        <Totals
          items={[
            {
              label: 'GST on sales, after returns',
              value: money(summary.netOutputTax),
              note: `CGST ${money(summary.cgstOutput)}, SGST ${money(summary.sgstOutput)}, IGST ${money(summary.igstOutput)}`,
            },
            {
              label: 'GST you can claim back',
              value: money(summary.netInputTax),
              note: `On purchases of ${money(summary.taxablePurchases)}${
                Number(summary.expenseInputTax) > 0 ? `, and ${money(summary.expenseInputTax)} on expenses` : ''
              }${Number(summary.notClaimable) > 0 ? `. ${money(summary.notClaimable)} cannot be claimed` : ''}`,
            },
            {
              label: 'Taxable sales',
              value: money(summary.taxableSales),
              note: `Of these without GST ${money(summary.exemptSales)}`,
            },
            {
              label: 'GST to pay',
              value: money(summary.estimatedNetGstLiability),
              note: 'An estimate: GST on sales less what you can claim back',
              tone: Number(summary.estimatedNetGstLiability ?? 0) > 0 ? 'warning' : 'success',
            },
          ]}
        />
      )}

      {tab === 'profit-loss' && summary && (
        <div className="space-y-3">
          <Totals
            items={[
              {
                label: 'Sales before GST, after returns',
                value: money(summary.netRevenueAfterReturns),
                note: `Returns ${money(summary.salesReturnsExclTax)}`,
              },
              {
                label: 'Cost of the goods sold',
                value: money(summary.costOfGoodsSold),
                note: `Gross profit ${money(summary.grossProfit)}`,
              },
              {
                label: 'Expenses',
                value: money(summary.operatingExpenses),
                note: `Paid so far ${money(summary.expensesPaid)}`,
              },
              {
                label: 'Left after expenses',
                value: money(summary.estimatedNetOperatingResult),
                note: `Money received ${money(summary.cashReceived)}${
                  Number(summary.otherIncome) ? `. Other income ${money(summary.otherIncome)} is counted` : ''
                }`,
                tone: Number(summary.estimatedNetOperatingResult ?? 0) >= 0 ? 'success' : 'error',
              },
            ]}
          />
          <p className="text-sm text-ink-secondary">
            This is an estimate. It uses the average cost of each product on the day it was sold.
          </p>
        </div>
      )}

      {tab !== 'visual' && (
      <DataTable
        columns={renderColumns()}
        data={normalized.items}
        rowKey={(r) =>
          String(
            r.id ??
              r.productId ??
              r.batchId ??
              r.warehouse_id ??
              r.customerKey ??
              r.categoryName ??
              `${r.tax_rate}-${r.taxable_amount}`,
          )
        }
        isLoading={reportQ.isLoading}
        error={reportQ.isError ? apiErrorMessage(reportQ.error) : null}
        search={activeMeta.hasSearch ? search : undefined}
        onSearchChange={
          activeMeta.hasSearch
            ? (v) => {
                setSearch(v);
                setPage(1);
              }
            : undefined
        }
        searchPlaceholder="Search this report"
        pagination={normalized.pagination}
        onPageChange={setPage}
        emptyTitle={tab === 'profit-loss' ? 'No expenses in this period' : 'Nothing to show'}
        filters={
          activeMeta.hasDateRange || activeMeta.hasDays ? (
            <div className="flex flex-wrap items-center gap-2">
              {activeMeta.hasDateRange && (
                <DateRange
                  canBeEmpty={!activeMeta.needsDates}
                  from={fromDate}
                  to={toDate}
                  onChange={(from, to) => {
                    setFromDate(from);
                    setToDate(to);
                    setPage(1);
                  }}
                />
              )}
              {activeMeta.hasDays && (
                <div className="w-40">
                  <Select
                    searchable={false}
                    aria-label={tab === 'near-expiry' ? 'Expiring within' : 'Sales in the last'}
                    value={days}
                    onChange={(e) => {
                      setDays(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="15">15 days</option>
                    <option value="30">30 days</option>
                    <option value="45">45 days</option>
                    <option value="60">60 days</option>
                    <option value="90">90 days</option>
                    <option value="180">180 days</option>
                  </Select>
                </div>
              )}
            </div>
          ) : undefined
        }
      />
      )}

      {tab === 'tax-summary' && (normalized.byHsn?.length ?? 0) > 0 && (
        <Sheet title="By HSN code">
          <DataTable
            bare
            columns={[
              { key: 'hsn', header: 'HSN/SAC', render: (r) => <span className="font-medium">{String(r.hsn)}</span> },
              {
                key: 'quantity',
                header: 'Quantity',
                align: 'right',
                render: (r) => `${Number(r.quantity).toLocaleString('en-IN')} ${String(r.unit)}`,
              },
              ...renderColumns(),
            ]}
            data={normalized.byHsn ?? []}
            rowKey={(r) => `${r.hsn}-${r.tax_rate}-${r.unit}`}
          />
        </Sheet>
      )}
    </div>
  );
}
