import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  onboardOwner,
  type TestAgent,
  type TestContext,
} from './testHelpers.js';
import { inDays } from './ruleHelpers.js';

/** A date some days from now, far enough from midnight that the time zone does not matter. */
describe('Loose pieces and expiry dates', () => {
  let ctx: TestContext;
  let owner: TestAgent;
  let mainWh: string;
  let shopWh: string;
  let box: string;
  let pcs: string;
  let supplierId: string;

  const api = (path: string) => `/api/v1${path}`;
  const post = (path: string, body: Record<string, unknown> = {}) => owner.post(api(path)).send(body);
  const ok = async (path: string, body: Record<string, unknown> = {}) => {
    const res = await post(path, body);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    return res.body.data;
  };
  const fails = async (path: string, body: Record<string, unknown>, message: RegExp) => {
    const res = await post(path, body);
    expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.body.error.message).toMatch(message);
  };
  const product = (body: Record<string, unknown>) =>
    ok('/products', { unitId: box, sellingPrice: 120, taxRate: 0, ...body });
  const boxed = (body: Record<string, unknown>) =>
    product({ purchasePrice: 60, looseUnitId: pcs, piecesPerUnit: 12, ...body });
  const stock = async (productId: string, warehouseId = mainWh) => {
    const res = await owner.get(api(`/warehouses/${warehouseId}/stock?limit=100`));
    const row = res.body.data.stock.items.find((r: { productId: string }) => r.productId === productId);
    return Number(row?.quantity ?? 0);
  };
  const sellable = async (productId: string) => {
    const res = await owner.get(api(`/products?limit=100&warehouseId=${mainWh}`));
    return Number(res.body.data.items.find((p: { id: string }) => p.id === productId).currentStock);
  };
  const batches = async (productId: string, warehouseId = mainWh) => {
    const res = await owner.get(
      api(`/inventory/batches?productId=${productId}&warehouseId=${warehouseId}&limit=100`),
    );
    return res.body.data.items.map((b: { batchNumber: string; quantityAvailable: string }) => [
      b.batchNumber,
      Number(b.quantityAvailable),
    ]) as Array<[string, number]>;
  };
  const sale = (items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
    walkInCustomerName: 'Buyer',
    warehouseId: mainWh,
    finalizeImmediately: true,
    items,
    ...extra,
  });

  beforeAll(async () => {
    ctx = await createTestContext();
    owner = request.agent(ctx.app);
    const orgId = await onboardOwner(owner, '9822220077', {
      ownerFullName: 'Stock Owner',
      businessName: 'Stock House',
      businessType: 'retail',
      addressLine1: '1 Main Road',
      city: 'Pune',
      pinCode: '411001',
      country: 'India',
      gstRegistered: false,
    });
    owner.set('X-Business-Id', orgId);
    mainWh = (await owner.get(api('/warehouses'))).body.data[0].id;
    shopWh = (await ok('/warehouses', { name: 'Shop', code: 'SHOP' })).id;
    const units = (await owner.get(api('/units'))).body.data as Array<{ id: string; shortName: string }>;
    box = units.find((u) => u.shortName === 'BOX')!.id;
    pcs = units.find((u) => u.shortName === 'PCS')!.id;
    supplierId = (await ok('/suppliers', { name: 'Maker' })).id;
  }, 60000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('sells single pieces out of a box and never loses one to rounding', async () => {
    const soap = await boxed({ name: 'Soap', sku: 'SOAP', openingStock: 5, looseBarcode: '111222' });

    for (let i = 0; i < 12; i++) {
      await ok('/sales/invoices', sale([{ productId: soap.id, quantity: 1, loose: true }]));
    }
    expect(await stock(soap.id)).toBe(4);

    const { invoice, items } = await ok(
      '/sales/invoices',
      sale([
        { productId: soap.id, quantity: 1 },
        { productId: soap.id, quantity: 7, loose: true },
      ]),
    );
    expect(items.map((l: { unitNameSnapshot: string }) => l.unitNameSnapshot)).toEqual(['BOX', 'PCS']);
    // 1 box at 120 and 7 pieces at 120 / 12, bought at 60 a box.
    expect(invoice.grandTotal).toBe('190.00');
    expect(invoice.costTotal).toBe('95.00');
    expect(await stock(soap.id)).toBeCloseTo(2 + 5 / 12, 7);

    await fails(
      '/sales/invoices',
      sale([{ productId: soap.id, quantity: 30, loose: true }]),
      /2 BOX \+ 5 PCS there, 2 BOX \+ 6 PCS needed/,
    );
    await fails('/sales/invoices', sale([{ productId: soap.id, quantity: 1.5, loose: true }]), /PCS/);

    await ok(`/sales/invoices/${invoice.id}/cancel`, { reason: 'Wrong buyer' });
    expect(await stock(soap.id)).toBe(4);

    const scan = await owner.get(api('/products/lookup?code=111222'));
    expect(scan.body.data).toMatchObject({ productId: soap.id, loose: true, piecesPerUnit: 12 });
  });

  it('takes loose pieces back and counts them in reports', async () => {
    const pen = await boxed({ name: 'Pen', sku: 'PEN', openingStock: 2, loosePrice: 15 });
    const { invoice } = await ok(
      '/sales/invoices',
      sale([{ productId: pen.id, quantity: 6, loose: true }], { discountAmount: 9 }),
    );
    expect(invoice.grandTotal).toBe('81.00');
    const detail = await owner.get(api(`/sales/invoices/${invoice.id}`));
    const line = detail.body.data.items[0];
    const { creditNote } = await ok('/sales-returns', {
      salesInvoiceId: invoice.id,
      reason: 'Did not write',
      items: [{ salesInvoiceItemId: line.id, quantity: 4, condition: 'saleable' }],
    });
    // The bill discount of 10% was given on these pieces too.
    expect(creditNote.totalAmount).toBe('54.00');
    expect(await stock(pen.id)).toBeCloseTo(1 + 10 / 12, 7);
    await fails(`/sales/invoices/${invoice.id}/cancel`, { reason: 'Too late' }, /returned/);
  });

  it('keeps loose pieces on quotations and orders up to the invoice, with the discount', async () => {
    const cup = await boxed({ name: 'Cup', sku: 'CUP', openingStock: 3 });
    const { quotation } = await ok('/quotations', {
      customerName: 'Buyer',
      discountAmount: 10,
      items: [{ productId: cup.id, quantity: 6, loose: true }],
    });
    const order = await ok(`/quotations/${quotation.id}/convert-to-order`);
    const { invoice } = await ok(`/sales-orders/${order.id}/convert-to-invoice`, {
      finalizeImmediately: true,
    });
    expect(invoice.grandTotal).toBe('50.00');
    expect(await stock(cup.id)).toBe(2.5);
  });

  it('asks for sensible loose units and keeps every barcode for one product', async () => {
    await fails(
      '/products',
      { name: 'A', sku: 'A1', unitId: box, sellingPrice: 1, taxRate: 0, looseUnitId: box, piecesPerUnit: 5 },
      /different/,
    );
    await fails(
      '/products',
      { name: 'A', sku: 'A2', unitId: box, sellingPrice: 1, taxRate: 0, looseUnitId: pcs },
      /how many/,
    );
    await fails(
      '/products',
      { name: 'A', sku: 'A3', unitId: box, sellingPrice: 1, taxRate: 0, barcode: '111222' },
      /already used by Soap/,
    );
    const jar = await boxed({ name: 'Jar', sku: 'JAR', openingStock: 0.25 });
    const res = await owner.put(api(`/products/${jar.id}`)).send({ looseUnitId: null });
    expect(res.status).toBe(400);
    expect(await stock(jar.id)).toBe(0.25);
  });

  it('needs an expiry date wherever dated goods come in', async () => {
    const base = { name: 'Milk', sku: 'MILK', unitId: pcs, sellingPrice: 30, taxRate: 0, trackBatches: true };
    await fails('/products', { ...base, openingStock: 5 }, /expiry date of Milk/);
    const milk = await ok('/products', { ...base, openingStock: 5, openingExpiryDate: inDays(20) });
    expect(await batches(milk.id)).toEqual([[`EXP-${inDays(20)}`, 5]]);

    const bill = {
      supplierId,
      warehouseId: mainWh,
      receiveImmediately: true,
      items: [{ productId: milk.id, quantity: 4, unitCost: 20 }],
    };
    await fails('/purchases', bill, /expiry date of Milk/);
    await fails(
      '/inventory/adjustments',
      { productId: milk.id, adjustmentType: 'positive', quantity: 1 },
      /expiry date of Milk/,
    );

    // A draft bill keeps the date but makes no batch until the goods come in, however often it is edited.
    const dated = [{ productId: milk.id, quantity: 4, unitCost: 20, batchNumber: 'M4', expiryDate: inDays(9) }];
    const { purchase } = await ok('/purchases', { ...bill, receiveImmediately: false, items: dated });
    for (let i = 0; i < 2; i++) {
      const edit = await owner.put(api(`/purchases/${purchase.id}`)).send({ items: dated });
      expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    }
    expect(await batches(milk.id)).toHaveLength(1);
    await ok(`/purchases/${purchase.id}/receive`);
    expect(await batches(milk.id)).toEqual([['M4', 4], [`EXP-${inDays(20)}`, 5]]);
    expect(await stock(milk.id)).toBe(9);
  });

  it('sells what expires first, never sells expired goods, and returns into the same batch', async () => {
    const curd = await product({
      name: 'Curd', sku: 'CURD', unitId: pcs, trackBatches: true, openingStock: 3, openingExpiryDate: inDays(-3),
    });
    const add = (batchNumber: string, days: number, quantity: number) =>
      ok('/inventory/batches', { productId: curd.id, batchNumber, expiryDate: inDays(days), quantity });
    await add('LATE', 60, 5);
    await add('SOON', 10, 2);
    expect(await sellable(curd.id)).toBe(7);

    const { invoice } = await ok('/sales/invoices', sale([{ productId: curd.id, quantity: 4 }]));
    expect(await batches(curd.id)).toEqual([[`EXP-${inDays(-3)}`, 3], ['LATE', 3]]);
    await fails('/sales/invoices', sale([{ productId: curd.id, quantity: 4 }]), /Only 3 PCS of Curd has not expired/);

    const detail = (await owner.get(api(`/sales/invoices/${invoice.id}`))).body.data;
    expect(detail.items[0].batches.map((b: { batchNumber: string }) => b.batchNumber)).toEqual(['SOON', 'LATE']);
    const back = (quantity: number) =>
      ok('/sales-returns', {
        salesInvoiceId: invoice.id,
        reason: 'Extra',
        items: [{ salesInvoiceItemId: detail.items[0].id, quantity, condition: 'saleable' }],
      });
    await back(1);
    await back(2);
    expect(await batches(curd.id)).toEqual([[`EXP-${inDays(-3)}`, 3], ['SOON', 2], ['LATE', 4]]);
  });

  it('moves batches between warehouses, also back when the transfer is cancelled', async () => {
    const jam = await product({
      name: 'Jam', sku: 'JAM', trackBatches: true, openingStock: 6, openingExpiryDate: inDays(90),
      looseUnitId: pcs, piecesPerUnit: 10,
    });
    const move = { fromWarehouseId: mainWh, toWarehouseId: shopWh, dispatchImmediately: true };
    const first = await ok('/transfers', { ...move, items: [{ productId: jam.id, quantity: 2.3 }] });
    await ok(`/transfers/${first.id}/receive`);
    expect(await batches(jam.id, shopWh)).toEqual([[`EXP-${inDays(90)}`, 2.3]]);
    const twice = await post(`/transfers/${first.id}/receive`);
    expect(twice.status).toBe(409);
    const second = await ok('/transfers', { ...move, items: [{ productId: jam.id, quantity: 1 }] });
    await ok(`/transfers/${second.id}/cancel`);
    expect(await batches(jam.id)).toEqual([[`EXP-${inDays(90)}`, 3.7]]);
    expect(await stock(jam.id)).toBe(3.7);
  });

  it('dates stock that was there before, and counts batch by batch', async () => {
    const tea = await product({ name: 'Tea', sku: 'TEA', unitId: pcs, openingStock: 10 });
    const turnOn = await owner.put(api(`/products/${tea.id}`)).send({ trackBatches: true });
    expect(turnOn.status, JSON.stringify(turnOn.body)).toBe(200);
    const undated = (await owner.get(api('/inventory/undated-stock'))).body.data;
    expect(undated).toEqual([expect.objectContaining({ productId: tea.id, unitShortName: 'PCS' })]);
    expect(Number(undated[0].quantity)).toBe(10);

    const date = { productId: tea.id, warehouseId: mainWh, batchNumber: 'T1', expiryDate: inDays(50), alreadyInStock: true };
    await ok('/inventory/batches', { ...date, quantity: 6 });
    await fails('/inventory/batches', { ...date, quantity: 5 }, /Only 4 PCS of Tea/);
    expect(await stock(tea.id)).toBe(10);

    const count = await ok('/stock-counts', { warehouseId: mainWh, productIds: [tea.id] });
    expect(count.items).toHaveLength(2);
    const t1 = count.items.find((i: { batchNumber: string }) => i.batchNumber === 'T1');
    const res = await owner
      .put(api(`/stock-counts/${count.id}/items`))
      .send({ entries: [{ itemId: t1.id, countedQuantity: 5 }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await ok(`/stock-counts/${count.id}/submit`);
    await ok(`/stock-counts/${count.id}/approve`);
    expect(await batches(tea.id)).toEqual([['T1', 5]]);
    expect(await stock(tea.id)).toBe(9);
    const late = await post(`/stock-counts/${count.id}/reject`);
    expect(late.status).toBe(409);
  });
});
