import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requirePermission } from '../../middleware/requirePermission.js';
import type { PermissionCode } from '../organizations/constants.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { isoDate } from '../../utils/inputs.js';
import { paginationQuerySchema } from '../../utils/pagination.js';
import { AnalyticsService, type AnalyticsRange } from './analytics.service.js';
import { ReportsService, toCsv, type ReportFilter } from './reports.service.js';

const reportQuerySchema = paginationQuerySchema.extend({
  fromDate: isoDate.optional(),
  toDate: isoDate.optional(),
  warehouseId: z.string().uuid().optional(),
  days: z.coerce.number().int().min(1).max(730).optional(),
  format: z.enum(['json', 'csv']).optional().default('json'),
});

type Item = Record<string, unknown>;
/** The heading of a column in the CSV file, and the field that goes under it. */
type Columns = Array<[string, string]>;

/** These hold codes such as bank_transfer. */
const CODES = ['status', 'movementType', 'direction', 'paymentMethod'];

const csvOf = (columns: Columns, items: Item[]) =>
  toCsv(
    columns.map(([heading]) => heading),
    items.map((item) =>
      columns.map(([, field]) =>
        CODES.includes(field) ? String(item[field]).replace(/_/g, ' ') : (item[field] as string | number | null),
      ),
    ),
  );

const UNITS: Columns = [
  ['Unit', 'unitShortName'],
  ['Pieces in one', 'piecesPerUnit'],
];

const GST_SPLIT: Columns = [
  ['Taxable amount', 'taxable_amount'],
  ['CGST', 'cgst_amount'],
  ['SGST', 'sgst_amount'],
  ['IGST', 'igst_amount'],
  ['Total GST', 'total_tax'],
];

/** Routes of all reports. */
export function createReportsRouter(dbProvider: DatabaseProvider): Router {
  const router = Router();
  const service = new ReportsService(dbProvider);
  const analyticsService = new AnalyticsService(dbProvider);

  router.get('/analytics', requirePermission('reports:view'), async (req: Request, res: Response, next) => {
    try {
      const q = z
        .object({
          range: z.enum(['7d', '30d', '90d', 'fy', 'custom']).optional().default('30d'),
          startDate: isoDate.optional(),
          endDate: isoDate.optional(),
        })
        .parse(req.query);
      const data = await analyticsService.getBusinessAnalytics(req.tenant!.organizationId, {
        range: q.range as AnalyticsRange,
        startDate: q.startDate,
        endDate: q.endDate,
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  /** One report: JSON for the page, or every row of it as a CSV file. */
  const report = (
    path: string,
    load: (organizationId: string, filter: ReportFilter) => Promise<unknown>,
    toFile: (data: never) => string,
    permissions: PermissionCode[] = ['reports:view'],
  ) =>
    router.get(path, requirePermission(...permissions), async (req: Request, res: Response, next) => {
      try {
        const q = reportQuerySchema.parse(req.query);
        const data = await load(req.tenant!.organizationId, { ...q, exportAll: q.format === 'csv' });
        if (q.format !== 'csv') {
          res.json({ success: true, data });
          return;
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${path.slice(1)}.csv"`);
        res.send(toFile(data as never));
      } catch (err) {
        next(err);
      }
    });

  const listed =
    (columns: Columns) =>
    ({ items }: { items: Item[] }) =>
      csvOf(columns, items);

  report(
    '/sales',
    (org, f) => service.salesReport(org, f),
    listed([
      ['Invoice no.', 'invoiceNumber'],
      ['Date', 'invoiceDate'],
      ['Customer', 'customerNameSnapshot'],
      ['Customer GSTIN', 'customerGstin'],
      ['Place of supply', 'placeOfSupply'],
      ['Status', 'status'],
      ['Taxable amount', 'taxableAmount'],
      ['CGST', 'cgstAmount'],
      ['SGST', 'sgstAmount'],
      ['IGST', 'igstAmount'],
      ['Total GST', 'taxAmount'],
      ['Total', 'grandTotal'],
      ['Paid', 'paidAmount'],
      ['Still to pay', 'balanceDue'],
      ['Estimated profit', 'estimatedGrossProfit'],
    ]),
  );

  report(
    '/product-sales',
    (org, f) => service.productSalesReport(org, f),
    listed([
      ['Item code', 'sku'],
      ['Product', 'productName'],
      ['Sold', 'quantitySold'],
      ...UNITS,
      ['Taxable amount', 'taxableAmount'],
      ['GST', 'taxAmount'],
      ['Total', 'revenue'],
      ['Cost', 'cogs'],
      ['Profit', 'grossProfit'],
    ]),
  );

  report(
    '/customer-sales',
    (org, f) => service.customerSalesReport(org, f),
    listed([
      ['Customer', 'customerName'],
      ['Invoices', 'invoiceCount'],
      ['Taxable amount', 'taxableAmount'],
      ['GST', 'taxAmount'],
      ['Total after returns', 'totalInvoiced'],
      ['Paid', 'totalPaid'],
      ['Still to pay', 'balanceDue'],
    ]),
  );

  report(
    '/purchases',
    (org, f) => service.purchaseReport(org, f),
    listed([
      ['Bill no.', 'purchaseNumber'],
      ['Date', 'purchaseDate'],
      ["Supplier's bill no.", 'supplierInvoiceNumber'],
      ['Supplier', 'supplierNameSnapshot'],
      ['Supplier GSTIN', 'supplierGstin'],
      ['Supplier state', 'supplierState'],
      ['Status', 'status'],
      ['Taxable amount', 'taxableAmount'],
      ['GST', 'taxAmount'],
      ['Total', 'grandTotal'],
      ['Paid', 'paidAmount'],
      ['Still to pay', 'balanceDue'],
    ]),
  );

  const stockFile = listed([
    ['Item code', 'sku'],
    ['Product', 'name'],
    ['HSN/SAC', 'hsnSac'],
    ['Category', 'categoryName'],
    ['In stock', 'currentStock'],
    ['On the way', 'onTheWay'],
    ...UNITS,
    ['Warn me at', 'minStockLevel'],
    ['Average cost', 'avgCost'],
    ['Value at cost', 'stockValue'],
  ]);
  report('/stock', (org, f) => service.stockReport(org, f), stockFile);
  report('/products', (org, f) => service.stockReport(org, f), stockFile);
  report('/low-stock', (org, f) => service.stockReport(org, f, true), stockFile);

  report(
    '/warehouse-stock',
    (org) => service.warehouseStockReport(org),
    (items: Item[]) =>
      csvOf(
        [
          ['Code', 'warehouse_code'],
          ['Warehouse', 'warehouse_name'],
          ['Products in stock', 'sku_count'],
          ['Products on the way', 'in_transit_count'],
          ['Value at cost', 'cost_valuation'],
          ['Value at selling price', 'retail_valuation'],
        ],
        items,
      ),
  );

  report(
    '/dead-stock',
    (org, f) => service.deadAndSlowMovingReport(org, f.days),
    (data: { deadStock: Item[]; slowMoving: Item[]; windowDays: number }) =>
      csvOf(
        [
          ['List', 'list'],
          ['Item code', 'sku'],
          ['Product', 'name'],
          ['In stock', 'current_stock'],
          ...UNITS,
          ['Money tied up', 'stock_value'],
          [`Sold in ${data.windowDays} days`, 'sold_last_n_days'],
          ['Last sold', 'last_sold_date'],
        ],
        [
          ...data.deadStock.map((r) => ({ ...r, list: 'Did not sell' })),
          ...data.slowMoving.map((r) => ({ ...r, list: 'Sold slowly' })),
        ],
      ),
  );

  report(
    '/near-expiry',
    (org, f) => service.nearExpiryReport(org, f.days),
    (items: Item[]) =>
      csvOf(
        [
          ['Item code', 'sku'],
          ['Product', 'productName'],
          ['Batch no.', 'batchNumber'],
          ['Warehouse', 'warehouseName'],
          ['Expires on', 'expiryDate'],
          ['Expired', 'expired'],
          ['Left', 'quantityAvailable'],
          ...UNITS,
          ['Value', 'stockValue'],
        ],
        items.map((r) => ({ ...r, expired: r.isExpired ? 'Yes' : 'No' })),
      ),
  );

  report(
    '/tax-summary',
    (org, f) => service.taxSummaryReport(org, f),
    (data: Awaited<ReturnType<ReportsService['taxSummaryReport']>>) =>
      [
        toCsv(
          ['GST summary', `${data.dateRange.fromDate} to ${data.dateRange.toDate}`],
          [
            ['Taxable sales, after returns', data.summary.taxableSales],
            ['GST on sales, after returns', data.summary.netOutputTax],
            ['GST you can claim back', data.summary.netInputTax],
            ['GST to pay (estimate)', data.summary.estimatedNetGstLiability],
          ],
        ),
        csvOf([['GST rate %', 'tax_rate'], ...GST_SPLIT], data.byRate),
        csvOf(
          [['HSN/SAC', 'hsn'], ['GST rate %', 'tax_rate'], ['Unit', 'unit'], ['Quantity', 'quantity'], ...GST_SPLIT],
          data.byHsn,
        ),
      ].join('\n\n'),
    ['gst_reports:view', 'reports:view'],
  );

  report(
    '/profit-loss',
    (org, f) => service.profitLossReport(org, f),
    (data: Awaited<ReturnType<ReportsService['profitLossReport']>>) =>
      toCsv(
        ['Profit and loss', `${data.dateRange.fromDate} to ${data.dateRange.toDate}`],
        [
          ['Sales before GST, after returns', data.summary.netRevenueAfterReturns],
          ['Cost of the goods sold', data.summary.costOfGoodsSold],
          ['Gross profit', data.summary.grossProfit],
          ...data.expenseBreakdown.map((r) => [`Expense: ${r.categoryName}`, r.total]),
          ['All expenses', data.summary.operatingExpenses],
          ['Other income', data.summary.otherIncome],
          ['Left after expenses', data.summary.estimatedNetOperatingResult],
        ],
      ),
  );

  const duesFile = (who: string) =>
    listed([
      [who, 'name'],
      ['Phone', 'phone'],
      ['Opening balance', 'openingBalance'],
      ['Owed today', 'totalOutstanding'],
    ]);
  report('/customer-outstanding', (org, f) => service.customerOutstandingReport(org, f), duesFile('Customer'));
  report('/supplier-outstanding', (org, f) => service.supplierOutstandingReport(org, f), duesFile('Supplier'));

  report(
    '/payments',
    (org, f) => service.paymentReport(org, f),
    listed([
      ['Payment no.', 'paymentNumber'],
      ['Date', 'paymentDate'],
      ['In or out', 'direction'],
      ['Customer or supplier', 'partyName'],
      ['Paid by', 'paymentMethod'],
      ['Account', 'accountName'],
      ['Amount', 'amount'],
      ['Reference', 'referenceNumber'],
      ['Note', 'notes'],
    ]),
  );

  report(
    '/stock-movements',
    (org, f) => service.stockMovementsReport(org, f),
    listed([
      ['Date', 'day'],
      ['Item code', 'sku'],
      ['Product', 'productName'],
      ['Warehouse', 'warehouseName'],
      ['What happened', 'movementType'],
      ['Change', 'quantityChange'],
      ['Balance after', 'newBalance'],
      ...UNITS,
      ['Reference', 'referenceNumber'],
      ['Note', 'remarks'],
      ['By', 'createdByName'],
    ]),
  );

  return router;
}
