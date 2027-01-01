import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DashboardService } from '../modules/dashboard/dashboard.service.js';
import { isoDaysAfter } from '../utils/money.js';
import { callsOf, openShop } from './ruleHelpers.js';
import { loginWithOtp } from './testHelpers.js';

const today = isoDaysAfter(0);
type Row = Record<string, unknown>;

describe('Correcting payments, expiry alerts and logos on bills', () => {
  let shop: Awaited<ReturnType<typeof openShop>>;
  let owner: (typeof shop)['owner'];

  beforeAll(async () => {
    shop = await openShop();
    owner = shop.owner;
  }, 60_000);
  afterAll(() => shop.ctx.cleanup());

  /** A finished bill. 1 piece is 118 with GST. */
  const bill = async (quantity: number, extra: Row = {}) =>
    (
      await owner.post('/sales/invoices', {
        customerId: shop.customerId,
        warehouseId: shop.warehouseId,
        finalizeImmediately: true,
        items: [{ productId: shop.productId, quantity, unitPrice: 100 }],
        ...extra,
      })
    ).invoice;
  const openBill = async (id: string) => (await owner.get(`/sales/invoices/${id}`)).invoice;
  const pay = (body: Row) =>
    owner.post('/payments', { partyType: 'customer', paymentMethod: 'cash', paymentDate: today, ...body });
  const correct = (id: string, body: Row) =>
    owner.put(`/payments/${id}`, { paymentMethod: 'cash', paymentDate: today, ...body });

  it('changes how and when it was paid, and keeps number, bill and amount', async () => {
    const sold = await bill(10);
    const paid = await pay({ salesInvoiceId: sold.id, amount: 500 });
    await correct(paid.id, {
      amount: 500,
      paymentMethod: 'upi',
      paymentDate: isoDaysAfter(-2),
      referenceNumber: 'UPI-77',
    });

    const now = await owner.get(`/payments/${paid.id}`);
    expect(now).toMatchObject({
      paymentNumber: paid.paymentNumber,
      amount: '500.00',
      paymentMethod: 'upi',
      paymentDate: isoDaysAfter(-2),
      referenceNumber: 'UPI-77',
      billNumbers: sold.invoiceNumber,
    });
    expect((await openBill(sold.id)).balanceDue).toBe('680.00');
    await owner.post(`/payments/${paid.id}/undo`);
    expect((await openBill(sold.id)).balanceDue).toBe('1180.00');
    await owner.post(`/sales/invoices/${sold.id}/cancel`, { reason: 'Test done' });
  });

  it('puts a new amount on the same bill first, then on the oldest, and keeps the rest', async () => {
    const older = await bill(1);
    const newer = await bill(2);
    const paid = await pay({ salesInvoiceId: newer.id, amount: 100 });

    await correct(paid.id, { amount: 300 });
    expect((await openBill(newer.id)).status).toBe('paid');
    expect((await openBill(older.id)).balanceDue).toBe('54.00');

    await correct(paid.id, { amount: 400 });
    expect((await openBill(older.id)).status).toBe('paid');
    const list = await owner.get(`/payments?partyType=customer&partyId=${shop.customerId}`);
    expect(list.items.filter((p: Row) => p.id === paid.id)).toHaveLength(1);
    expect(Number((await owner.get(`/customers/${shop.customerId}`)).outstandingAmount)).toBe(-46);

    await correct(paid.id, { amount: 50 });
    // It has paid both bills by now, so the smaller amount goes to the older one.
    expect((await openBill(older.id)).balanceDue).toBe('68.00');
    expect((await openBill(newer.id)).balanceDue).toBe('236.00');
    await owner.post(`/payments/${paid.id}/undo`);
  });

  it('never uses more of a payment than it holds, when money was paid ahead besides', async () => {
    const buyer = await owner.post('/customers', { name: 'Two Payments', state: 'Karnataka' });
    await pay({ customerId: buyer.id, amount: 1000 });
    const first = await bill(1, { customerId: buyer.id });
    const second = await bill(5, { customerId: buyer.id });
    const paid = await pay({ salesInvoiceId: first.id, amount: 18 });
    await correct(paid.id, { amount: 218 });
    expect((await openBill(first.id)).status).toBe('paid');
    // 218 paid 118 here, so only 100 is left for the second bill. The 1000 stays as it was.
    expect((await openBill(second.id)).balanceDue).toBe('490.00');
  });

  it('refuses what cannot be true', async () => {
    const walkIn = await bill(1, { customerId: undefined, walkInCustomerName: 'Passer-by' });
    const paid = await pay({ salesInvoiceId: walkIn.id, amount: 100 });
    await owner.refuses('put', `/payments/${paid.id}`, { amount: 200, paymentMethod: 'cash', paymentDate: today }, /Only 118\.00/);
    await owner.refuses('put', `/payments/${paid.id}`, { amount: 0, paymentMethod: 'cash', paymentDate: today }, /amount/);
    await owner.refuses(
      'put',
      `/payments/${paid.id}`,
      { amount: 100, paymentMethod: 'cash', paymentDate: isoDaysAfter(3) },
      /future/,
    );
    // A refused change leaves everything as it was.
    expect((await openBill(walkIn.id)).balanceDue).toBe('18.00');
    expect((await owner.get(`/payments/${paid.id}`)).amount).toBe('100.00');
  });

  it('gives back no more than the note of a return holds', async () => {
    const buyer = await owner.post('/customers', { name: 'Returns Something', state: 'Karnataka' });
    const sold = await owner.post('/sales/invoices', {
      customerId: buyer.id,
      warehouseId: shop.warehouseId,
      finalizeImmediately: true,
      items: [{ productId: shop.productId, quantity: 2, unitPrice: 100 }],
    });
    await pay({ salesInvoiceId: sold.invoice.id, amount: 236 });
    await owner.post('/sales-returns', {
      salesInvoiceId: sold.invoice.id,
      reason: 'Broken',
      items: [{ salesInvoiceItemId: sold.items[0].id, quantity: 1, condition: 'saleable' }],
    });
    const notes = await owner.get('/credit-notes?limit=100');
    const note = (notes.items as Row[]).find((n) => n.customerId === buyer.id)!;
    const refund = await pay({ customerId: buyer.id, creditNoteId: note.id, isRefund: true, amount: 118 });

    await owner.refuses(
      'put',
      `/payments/${refund.id}`,
      { amount: 119, paymentMethod: 'cash', paymentDate: today },
      /Only 118\.00 is left/,
    );
    await correct(refund.id, { amount: 100 });
    const after = ((await owner.get('/credit-notes?limit=100')).items as Row[]).find((n) => n.id === note.id)!;
    expect(after.remainingAmount).toBe('18.00');
  });

  it('lets only people who may undo a payment change it', async () => {
    const sold = await bill(1);
    const paid = await pay({ salesInvoiceId: sold.id, amount: 18 });
    const { roles } = (await owner.get('/organizations/roles')) as { roles: Row[] };
    const cashier = roles.find((r) => r.code === 'cashier')!;
    await owner.post('/organizations/staff', { fullName: 'Till Person', mobileNumber: '9811100077', roleId: cashier.id });
    const agent = request.agent(shop.ctx.app);
    await loginWithOtp(agent, '9811100077');
    agent.set('X-Business-Id', shop.orgId);
    await callsOf(agent).refuses('put', `/payments/${paid.id}`, { amount: 1, paymentMethod: 'cash', paymentDate: today }, /permission/i);
  });

  it('warns 72, 48 and 24 hours before goods expire, each time as a new alert', async () => {
    const milk = await owner.post('/products', {
      name: 'Milk',
      sku: 'MILK',
      unitId: shop.unitId,
      sellingPrice: 30,
      trackBatches: true,
      openingStock: 4,
      openingExpiryDate: isoDaysAfter(4),
    });
    const moveExpiry = (days: number) =>
      shop.ctx.dbProvider.withTenant(shop.orgId, (tx) =>
        tx.execute(sql`UPDATE product_batches SET expiry_date = ${isoDaysAfter(days)} WHERE product_id = ${milk.id}`),
      );
    const alerts = async () => {
      await owner.post('/notifications/refresh');
      return ((await owner.get('/notifications?limit=100')).items as Row[]).filter((n) => String(n.title).startsWith('Milk'));
    };

    expect(await alerts()).toHaveLength(0);
    for (const [days, words] of [
      [3, 'in 72 hours (3 days)'],
      [2, 'in 48 hours (2 days)'],
      [1, 'in 24 hours (1 day)'],
      [0, 'today'],
    ] as const) {
      await moveExpiry(days);
      const [alert, ...more] = await alerts();
      expect(more).toHaveLength(0);
      expect(alert).toMatchObject({ title: `Milk expires ${words}`, isRead: false });
      await owner.post(`/notifications/${alert.id}/read`);
      // The same day it stays read.
      expect((await alerts())[0].isRead).toBe(true);
    }
    await moveExpiry(-1);
    expect((await alerts())[0]).toMatchObject({ title: 'Milk has expired', isRead: false });
  });

  it('prints your logo on sales and purchases, and the logo of a buyer who has one', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const file = { filename: 'logo.png', contentType: 'image/png' };
    const sold = await bill(1);
    const bought = await owner.post('/purchases', {
      supplierId: shop.supplierId,
      warehouseId: shop.warehouseId,
      supplierInvoiceNumber: 'MH-1',
      receiveImmediately: true,
      items: [{ productId: shop.productId, quantity: 1, unitCost: 60, taxRate: 18 }],
    });
    expect((await owner.get(`/sales/invoices/${sold.id}`)).organization.logoUrl).toBeNull();

    const saved = await owner.agent.post('/api/v1/organizations/current/logo').attach('logo', png, file);
    expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
    const logo = saved.body.data.logoUrl;
    expect((await owner.get(`/sales/invoices/${sold.id}`)).organization.logoUrl).toBe(logo);
    const purchase = await owner.get(`/purchases/${(bought.purchase ?? bought).id}`);
    expect(purchase.organization.logoUrl).toBe(logo);

    // A buyer without a logo has none on the bill; added later it is there, also on the earlier bill.
    expect((await openBill(sold.id)).customerLogoUrl).toBeNull();
    const buyerLogo = await owner.agent
      .post('/api/v1/business-images')
      .field('kind', 'company_logo')
      .attach('image', png, file);
    expect(buyerLogo.status, JSON.stringify(buyerLogo.body)).toBe(201);
    await owner.put(`/customers/${shop.customerId}`, { logoUrl: buyerLogo.body.data.url });
    expect((await openBill(sold.id)).customerLogoUrl).toBe(buyerLogo.body.data.url);
  });

  it('ends the charts of the Today page on the Indian date, also just after midnight', async () => {
    // 19:30 UTC on the 10th is already 1:00 at night on the 11th in India.
    vi.useFakeTimers({ now: new Date('2026-06-10T19:30:00Z'), toFake: ['Date'] });
    try {
      const charts = await new DashboardService(shop.ctx.dbProvider).getCharts(shop.orgId);
      expect([charts.fromDate, charts.toDate]).toEqual(['2026-05-29', '2026-06-11']);
    } finally {
      vi.useRealTimers();
    }
  });
});
