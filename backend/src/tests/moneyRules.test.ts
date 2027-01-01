import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inDays, openShop } from './ruleHelpers.js';

const today = inDays(0);
type Row = Record<string, unknown>;

describe('Money after returns, in reports, GST and the books', () => {
  let shop: Awaited<ReturnType<typeof openShop>>;
  let owner: (typeof shop)['owner'];

  beforeAll(async () => {
    shop = await openShop();
    owner = shop.owner;
  }, 60_000);
  afterAll(() => shop.ctx.cleanup());

  const bill = (quantity: number, extra: Row = {}) =>
    owner.post('/sales/invoices', {
      customerId: shop.customerId,
      warehouseId: shop.warehouseId,
      finalizeImmediately: true,
      items: [{ productId: shop.productId, quantity, unitPrice: 100 }],
      ...extra,
    });
  const buy = (quantity: number, number: string, extra: Row = {}) =>
    owner.post('/purchases', {
      supplierId: shop.supplierId,
      warehouseId: shop.warehouseId,
      supplierInvoiceNumber: number,
      receiveImmediately: true,
      items: [{ productId: shop.productId, quantity, unitCost: 60, taxRate: 18 }],
      ...extra,
    });
  const openBill = async (id: string) => (await owner.get(`/sales/invoices/${id}`)).invoice;
  const month = `fromDate=${inDays(-40)}&toDate=${today}`;

  it('takes a return off sales, GST, profit and what the customer owes', async () => {
    const before = (await owner.get(`/reports/sales?${month}`)).summary;
    const sold = await bill(10);
    await owner.post('/sales-returns', {
      salesInvoiceId: sold.invoice.id,
      reason: 'Wrong size',
      items: [{ salesInvoiceItemId: sold.items[0].id, quantity: 4, condition: 'saleable' }],
    });
    expect(Number((await openBill(sold.invoice.id)).balanceDue)).toBe(708);

    const gst = (await owner.get(`/reports/tax-summary?${month}`)) as { summary: Row; byHsn: Row[] };
    expect(Number(gst.summary.netOutputTax)).toBe(108);
    expect(gst.byHsn.reduce((sum, r) => sum + Number(r.taxable_amount), 0)).toBe(600);
    const profit = (await owner.get(`/reports/profit-loss?${month}`)).summary;
    expect(Number(profit.costOfGoodsSold)).toBe(360);
    expect(Number((await owner.get(`/customers/${shop.customerId}`)).outstandingAmount)).toBe(708);
    expect(before).toBeDefined();
  });

  it('puts money without a bill on the oldest bill, and keeps the rest as paid ahead', async () => {
    await owner.post('/payments', {
      partyType: 'customer',
      customerId: shop.customerId,
      amount: 1000,
      paymentMethod: 'cash',
    });
    const next = await bill(5);
    expect(Number(next.invoice.balanceDue)).toBe(590);
    await owner.post('/payments/use-advance', { partyType: 'customer', billId: next.invoice.id });
    expect(Number((await openBill(next.invoice.id)).balanceDue)).toBe(298);
  });

  it('asks how the money goes back when a paid bill is cancelled, and takes the goods back', async () => {
    const paid = await bill(2, {
      customerId: undefined,
      walkInCustomerName: 'Passer-by',
      initialPayment: { amount: 236, paymentMethod: 'cash' },
    });
    await owner.refuses('post', `/sales/invoices/${paid.invoice.id}/cancel`, { reason: 'Mistake' }, /money is given back/);
    await owner.post(`/sales/invoices/${paid.invoice.id}/cancel`, {
      reason: 'Mistake',
      refund: { paymentMethod: 'cash' },
    });
    expect((await openBill(paid.invoice.id)).status).toBe('cancelled');
  });

  it('spreads freight over the goods, and refuses the same supplier bill twice', async () => {
    const first = await buy(10, 'MH-1', { shippingCharges: 100 });
    expect(Number(first.purchase.grandTotal)).toBe(808);
    const again = await owner.agent.post('/api/v1/purchases').send({
      supplierId: shop.supplierId,
      warehouseId: shop.warehouseId,
      supplierInvoiceNumber: 'MH-1',
      receiveImmediately: true,
      items: [{ productId: shop.productId, quantity: 1, unitCost: 60 }],
    });
    expect(again.status).toBe(409);
    await owner.refuses(
      'post',
      '/purchases',
      { supplierId: shop.supplierId, purchaseDate: inDays(3), items: [{ productId: shop.productId, quantity: 1, unitCost: 1 }] },
      /future|later than today/i,
    );
  });

  it('matches GSTR-2B rows with purchases, however the bill number is written', async () => {
    const row = { supplierGstin: '29FGHIJ5678K1ZX', invoiceDate: today };
    const period = today.slice(0, 7);
    const load = (records: Row[]) => owner.post('/compliance/gstr-portal/import', { returnType: '2B', filingPeriod: period, records });
    await load([
      { ...row, invoiceNumber: 'mh/1', taxableAmount: 600, cgstAmount: 54, sgstAmount: 54, invoiceTotal: 808 },
      { ...row, invoiceNumber: 'MH-9', taxableAmount: 50, totalTax: 9 },
    ]);
    const list = () => owner.get(`/compliance/gstr-portal?returnType=2B&period=${period}`);
    const status = async (number: string) =>
      (await list()).portalRecords.find((r: Row) => r.invoiceNumber === number)?.matchStatus;
    expect(await status('mh/1')).toBe('matched');
    expect(await status('MH-9')).toBe('missing_in_books');
    expect((await load([{ ...row, invoiceNumber: 'MH-9', taxableAmount: 55, totalTax: 9.9 }])).replacedCount).toBe(1);
    await owner.del(`/compliance/gstr-portal?returnType=2B&period=${period}`);
    expect((await list()).portalRecords).toHaveLength(0);
  });

  it('gives every report as a file with plain headings', async () => {
    for (const report of [
      'sales', 'product-sales', 'purchases', 'stock', 'warehouse-stock', 'low-stock', 'dead-stock', 'near-expiry',
      'stock-movements', 'tax-summary', 'profit-loss', 'payments',
    ]) {
      const res = await owner.agent.get(`/api/v1/reports/${report}?format=csv`);
      expect(res.status, report).toBe(200);
      expect(res.headers['content-type'], report).toMatch(/text\/csv/);
      expect(res.text.split('\r\n')[0]!.split('\n')[0], report).toMatch(/^"?[A-Z][A-Za-z]/);
    }
  });

  it('moves money between accounts, and closes only an empty one', async () => {
    const shopCash = await owner.post('/books/bank-accounts', { accountName: 'Shop drawer', accountType: 'cash' });
    const bank = await owner.post('/books/bank-accounts', { accountName: 'City Bank', accountType: 'bank', openingBalance: 5000 });
    const move = (body: Row) => owner.post('/books/move-money', body);
    await move({ kind: 'transfer', accountId: bank.id, toAccountId: shopCash.id, amount: 1500 });
    await move({ kind: 'owner_in', accountId: bank.id, amount: 200 });
    const balance = async (id: string) =>
      Number((await owner.get('/books/bank-accounts')).items.find((b: Row) => b.id === id)?.currentBalance);
    expect(await balance(bank.id)).toBe(3700);
    expect(await balance(shopCash.id)).toBe(1500);
    await owner.refuses('delete', `/books/bank-accounts/${shopCash.id}`, {}, /1,?500/);
    await move({ kind: 'transfer', accountId: shopCash.id, toAccountId: bank.id, amount: 1500 });
    await owner.del(`/books/bank-accounts/${shopCash.id}`);

    const page = await owner.get(`/books/bank-accounts/${bank.id}/transactions?page=1&limit=2&onlyOpen=true`);
    expect(page.pagination.total).toBe(3);
    expect(page.transactions).toHaveLength(2);
    await owner.put(`/books/bank-accounts/${bank.id}`, { accountName: 'City Bank, current' });
    expect(await balance(bank.id)).toBe(5200);
  });

  it('keeps journals in balance and named, and lets them be deleted', async () => {
    const heads: Array<{ id: string; code: string }> = (await owner.get('/books/accounts')).items;
    const head = (code: string) => heads.find((h) => h.code === code)!.id;
    const other = heads.find((h) => !['1100', '2000', '1001', '1010'].includes(h.code))!.id;
    await owner.refuses(
      'post',
      '/books/journals',
      { narration: 'No name', lines: [{ accountId: head('1100'), debitAmount: 10, creditAmount: 0 }, { accountId: other, debitAmount: 0, creditAmount: 10 }] },
      /customer/i,
    );
    const owes = async () => Number((await owner.get(`/customers/${shop.customerId}`)).outstandingAmount);
    const before = await owes();
    await owner.post('/books/journals', {
      narration: 'Interest for paying late',
      lines: [
        { accountId: head('1100'), customerId: shop.customerId, debitAmount: 50, creditAmount: 0 },
        { accountId: other, debitAmount: 0, creditAmount: 50 },
      ],
    });
    expect(await owes()).toBe(before + 50);
    const voucher = (await owner.get('/books/journals?search=Interest')).items[0];
    await owner.post('/trash/delete', { entityType: 'journal_voucher', entityId: voucher.id });
    expect(await owes()).toBe(before);
    const books = await owner.get('/books/financial-statements');
    expect(Number(books.trialBalance.totalDebits ?? 0)).toBe(Number(books.trialBalance.totalCredits ?? 0));
  });
});
