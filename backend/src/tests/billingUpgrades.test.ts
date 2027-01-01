import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  onboardOwner,
  type TestAgent,
  type TestContext,
} from './testHelpers.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const GSTIN = '29ABCDE1234F1ZW';

describe('Billing rules, draft edits, shared stock, signatures and e-way export', () => {
  let ctx: TestContext;
  let owner: TestAgent;
  let orgId: string;
  let mainWh: string;
  let pcs: string;
  let kg: string;
  let bolt: string;
  let customerId: string;

  const api = (path: string) => `/api/v1${path}`;
  const createProduct = async (body: Record<string, unknown>, businessId = orgId) => {
    const res = await owner
      .post(api('/products'))
      .set('X-Business-Id', businessId)
      .send({ unitId: pcs, sellingPrice: 100, taxRate: 18, hsnSac: '7318', ...body });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data.id as string;
  };
  const createInvoice = (body: Record<string, unknown>, businessId = orgId) =>
    owner.post(api('/sales/invoices')).set('X-Business-Id', businessId).send(body);
  const stockOf = async (productId: string, warehouseId: string, businessId = orgId) => {
    const res = await owner
      .get(api(`/products?limit=100&warehouseId=${warehouseId}`))
      .set('X-Business-Id', businessId);
    expect(res.status).toBe(200);
    const row = res.body.data.items.find((p: { id: string }) => p.id === productId);
    return row ? Number(row.currentStock) : null;
  };

  beforeAll(async () => {
    ctx = await createTestContext();
    owner = request.agent(ctx.app);
    orgId = await onboardOwner(owner, '9822220001', {
      ownerFullName: 'Billing Owner',
      businessName: 'Billing House',
      businessType: 'retail',
      addressLine1: '1 Main Road',
      city: 'Bengaluru',
      pinCode: '560001',
      country: 'India',
      gstRegistered: false,
    });
    owner.set('X-Business-Id', orgId);
    mainWh = (await owner.get(api('/warehouses'))).body.data[0].id;
    const units = (await owner.get(api('/units'))).body.data as Array<{ id: string; shortName: string }>;
    pcs = units.find((u) => u.shortName === 'PCS')!.id;
    kg = units.find((u) => u.shortName === 'KG')!.id;
    bolt = await createProduct({ name: 'Bolt', sku: 'BOLT', openingStock: 100 });
    customerId = (
      await owner.post(api('/customers')).send({
        name: 'Acme Traders',
        phone: '9876500000',
        email: 'acme@example.test',
        state: 'Karnataka',
        pinCode: '560010',
        openingBalance: 500,
      })
    ).body.data.id;
  }, 60000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('checks quantities against the unit wherever stock enters or leaves', async () => {
    const product = { name: 'X', sellingPrice: 10, taxRate: 5 };
    const cases: Array<[string, Record<string, unknown>]> = [
      ['/products', { ...product, sku: 'X1', unitId: pcs, openingStock: 1.5 }],
      ['/products', { ...product, sku: 'X2', unitId: pcs, minStockLevel: 0.5 }],
      ['/products', { ...product, sku: 'X3', unitId: kg, openingStock: 1.2345 }],
      ['/products', { ...product, sku: 'X4', unitId: kg, openingStock: -1 }],
      ['/inventory/adjustments', { productId: bolt, adjustmentType: 'positive', quantity: 0.5 }],
      ['/sales/invoices', { items: [{ productId: bolt, quantity: 1.5 }] }],
      ['/sales/invoices', { items: [{ productId: bolt, quantity: 0 }] }],
      ['/quotations', { items: [{ productId: bolt, quantity: 1.5 }] }],
    ];
    for (const [path, body] of cases) {
      const res = await owner.post(api(path)).send(body);
      expect([400, 422], `${path} ${JSON.stringify(body)} -> ${res.status}`).toContain(res.status);
    }
    await createProduct({ name: 'Rice', sku: 'RICE', unitId: kg, openingStock: 12.125, taxRate: 5 });
    const badRate = await owner
      .post(api('/products'))
      .send({ ...product, sku: 'X5', unitId: pcs, taxRate: 17 });
    expect(badRate.status).toBe(422);
  });

  it('bills without GST until a GSTIN is saved, and settles POS bills at the server total', async () => {
    const pos = await createInvoice({
      docType: 'pos_bill',
      finalizeImmediately: true,
      // The old POS screen added 18% GST here and was refused.
      initialPayment: { amount: 236, paymentMethod: 'cash' },
      items: [{ productId: bolt, quantity: 2, unitPrice: 100, taxRate: 18 }],
    });
    expect(pos.status, JSON.stringify(pos.body)).toBe(201);
    expect(pos.body.data.invoice).toMatchObject({
      grandTotal: '200.00',
      paidAmount: '200.00',
      balanceDue: '0.00',
      taxAmount: '0.00',
      gstApplicable: false,
      status: 'paid',
    });

    // Registered without a GSTIN is still Non-GST.
    await owner.put(api('/organizations/current')).send({ gstRegistered: true });
    const draft = await createInvoice({ items: [{ productId: bolt, quantity: 1 }] });
    expect(draft.body.data.invoice.taxAmount).toBe('0.00');

    const bad = await owner
      .put(api('/organizations/current'))
      .send({ gstRegistered: true, gstin: '29ABC' });
    expect(bad.status).toBe(422);
    const saved = await owner
      .put(api('/organizations/current'))
      .send({ gstRegistered: true, gstin: GSTIN });
    expect(saved.status).toBe(200);
    expect(saved.body.data.state).toBe('Karnataka');

    const taxed = await createInvoice({
      docType: 'pos_bill',
      finalizeImmediately: true,
      initialPayment: { paymentMethod: 'upi' },
      items: [{ productId: bolt, quantity: 1 }],
    });
    expect(taxed.body.data.invoice).toMatchObject({ grandTotal: '118.00', paidAmount: '118.00' });

    // GST types other than GST never carry a rate.
    const exempt = await createInvoice({
      items: [{ productId: bolt, quantity: 1, gstType: 'NON_GST', taxRate: 18 }],
    });
    expect(exempt.body.data.invoice.taxAmount).toBe('0.00');
    expect(exempt.body.data.items[0]).toMatchObject({ gstType: 'NON_GST', isTaxExempt: true });
  });

  it('rejects due dates before the document date', async () => {
    const items = [{ productId: bolt, quantity: 1 }];
    const invoice = await createInvoice({ invoiceDate: '2026-06-10', dueDate: '2026-06-09', items });
    expect(invoice.status).toBe(422);
    expect(invoice.body.error.details.dueDate[0]).toMatch(/before the invoice date/);
    const quote = await owner
      .post(api('/quotations'))
      .send({ quotationDate: '2026-06-10', validUntil: '2026-06-09', items });
    expect(quote.status).toBe(422);
    const supplier = await owner.post(api('/suppliers')).send({ name: 'Steel Co' });
    const purchase = await owner.post(api('/purchases')).send({
      supplierId: supplier.body.data.id,
      purchaseDate: '2026-06-10',
      dueDate: '2026-06-09',
      items: [{ productId: bolt, quantity: 1, unitCost: 5 }],
    });
    expect(purchase.status).toBe(422);
    expect((await createInvoice({ invoiceDate: '2026-06-10', dueDate: '2026-06-10', items })).status).toBe(201);
  });

  it('edits a draft in place, then finalizes it once', async () => {
    const created = await createInvoice({
      customerId,
      items: [{ productId: bolt, quantity: 1, discountPercent: 10 }],
    });
    const { id, invoiceNumber } = created.body.data.invoice;
    const before = await stockOf(bolt, mainWh);

    const edit = {
      customerId,
      warehouseId: mainWh,
      shippingCharges: 20,
      notes: 'Edited',
      items: [
        { productId: bolt, quantity: 3, unitPrice: 100, discountType: 'amount', discountAmount: 50 },
      ],
    };
    const updated = await owner.put(api(`/sales/invoices/${id}`)).send(edit);
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.data.invoice).toMatchObject({
      id,
      invoiceNumber,
      status: 'draft',
      discountAmount: '50.00',
      taxableAmount: '250.00',
      taxAmount: '45.00',
      grandTotal: '315.00',
      notes: 'Edited',
    });
    expect(updated.body.data.items).toHaveLength(1);
    expect(updated.body.data.items[0].discountType).toBe('amount');
    expect(await stockOf(bolt, mainWh)).toBe(before);

    const tooMuch = await owner.put(api(`/sales/invoices/${id}`)).send({
      ...edit,
      items: [{ productId: bolt, quantity: 1, discountType: 'amount', discountAmount: 101 }],
    });
    expect(tooMuch.status).toBe(400);

    const final = await owner.put(api(`/sales/invoices/${id}`)).send({
      ...edit,
      finalizeImmediately: true,
      initialPayment: { paymentMethod: 'cash' },
    });
    expect(final.body.data.invoice).toMatchObject({ status: 'paid', invoiceNumber });
    expect(await stockOf(bolt, mainWh)).toBe(before! - 3);
    expect((await owner.put(api(`/sales/invoices/${id}`)).send(edit)).status).toBe(409);

    const list = await owner.get(api(`/sales/invoices?limit=100&search=${invoiceNumber}`));
    expect(list.body.data.items).toHaveLength(1);
  });

  it('keeps signatures and logos inside the business and prints them on shared documents', async () => {
    const upload = (kind: string) =>
      owner.post(api('/business-images')).field('kind', kind).attach('image', PNG, 'image.png');
    const signature = (await upload('signature')).body.data;
    const stamp = (await upload('stamp')).body.data;
    const logo = (await upload('company_logo')).body.data;
    expect(signature.isDefault).toBe(true);
    expect(logo.isDefault).toBe(false);
    const wrongType = await owner
      .post(api('/business-images'))
      .field('kind', 'signature')
      .attach('image', Buffer.from('<svg onload="alert(1)"/>'), 'x.png');
    expect(wrongType.status).toBe(400);

    const image = await request(ctx.app).get(api(signature.url));
    expect(image.status).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['cross-origin-resource-policy']).toBe('cross-origin');

    const items = [{ productId: bolt, quantity: 1 }];
    const withoutImage = await createInvoice({ showSignature: true, items });
    expect(withoutImage.status).toBe(400);
    const wrongKind = await createInvoice({ showSignature: true, signatureUrl: stamp.url, items });
    expect(wrongKind.status).toBe(400);

    await owner.put(api(`/customers/${customerId}`)).send({ logoUrl: logo.url, name: 'Acme Traders Ltd' });
    const customer = (await owner.get(api(`/customers/${customerId}`))).body.data;
    expect(JSON.stringify(customer)).toContain('"openingBalance":"500.00"');

    const quote = await owner.post(api('/quotations')).send({
      customerId,
      showSignature: true,
      signatureUrl: signature.url,
      stampUrl: stamp.url,
      items,
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    const invoice = await createInvoice({
      customerId,
      showSignature: true,
      signatureUrl: signature.url,
      stampUrl: null,
      items,
    });
    const share = async (documentType: string, documentId: string) => {
      const link = await owner.post(api('/documents/share-link')).send({ documentType, documentId });
      return (await request(ctx.app).get(api(`/public/share/${link.body.data.token}`))).body.data;
    };
    const sharedQuote = await share('QUOTATION', quote.body.data.quotation.id);
    expect(sharedQuote.signatory).toMatchObject({ signatureUrl: signature.url, stampUrl: stamp.url });
    const sharedInvoice = await share('INVOICE', invoice.body.data.invoice.id);
    expect(sharedInvoice.signatory).toMatchObject({ signatureUrl: signature.url, stampUrl: null });
    expect(sharedInvoice.customer.logoUrl).toBe(logo.url);
    expect(sharedInvoice.business.gstin).toBe(GSTIN);

    const off = await createInvoice({ showSignature: false, items });
    const sharedOff = await share('INVOICE', off.body.data.invoice.id);
    expect(sharedOff.signatory.signatureUrl).toBeNull();

    // Another business can neither list, use nor delete these images.
    const other = request.agent(ctx.app);
    await onboardOwner(other, '9822220002', {
      ownerFullName: 'Other',
      businessName: 'Other Shop',
      businessType: 'retail',
      country: 'India',
      gstRegistered: false,
    });
    expect((await other.get(api('/business-images'))).body.data.items).toEqual([]);
    expect((await other.delete(api(`/business-images/${signature.id}`))).status).toBe(404);
    const stolen = await other.post(api('/customers')).send({ name: 'Copy', logoUrl: logo.url });
    expect(stolen.status).toBe(400);

    // Deleting from the library keeps documents that already use the image intact.
    expect((await owner.delete(api(`/business-images/${signature.id}`))).status).toBe(200);
    expect((await request(ctx.app).get(api(signature.url))).status).toBe(200);
  });

  it('shows Non-GST bills without a GSTIN', async () => {
    const solo = request.agent(ctx.app);
    const soloOrg = await onboardOwner(solo, '9822220003', {
      ownerFullName: 'Solo',
      businessName: 'Solo Shop',
      businessType: 'retail',
      country: 'India',
      gstRegistered: false,
    });
    expect(soloOrg).toBeTruthy();
    const unitId = (await solo.get(api('/units'))).body.data[0].id;
    const product = await solo
      .post(api('/products'))
      .send({ name: 'Pen', sku: 'PEN', unitId, sellingPrice: 10, taxRate: 12, openingStock: 5 });
    const invoice = await solo
      .post(api('/sales/invoices'))
      .send({ items: [{ productId: product.body.data.id, quantity: 1 }] });
    await solo.put(api('/organizations/current')).send({ gstRegistered: true, gstin: GSTIN });
    const link = await solo
      .post(api('/documents/share-link'))
      .send({ documentType: 'INVOICE', documentId: invoice.body.data.invoice.id });
    const doc = (await request(ctx.app).get(api(`/public/share/${link.body.data.token}`))).body.data;
    expect(doc.gstApplicable).toBe(false);
    expect(doc.business.gstin).toBeNull();
    expect(doc.summary.taxAmount).toBe('0.00');
  });

  it('sells shared and main stock together and restores each warehouse on cancel', async () => {
    const branch = await owner.post(api('/organizations/businesses')).send({
      ownerFullName: 'Billing Owner',
      businessName: 'Billing Branch',
      businessType: 'retail',
      country: 'India',
      gstRegistered: false,
      sharedInventoryIds: [mainWh],
    });
    expect(branch.status, JSON.stringify(branch.body)).toBe(201);
    const branchId = branch.body.data.organization.id as string;
    const branchApi = (method: 'get' | 'post', path: string) =>
      owner[method](api(path)).set('X-Business-Id', branchId);
    const warehouses = (await branchApi('get', '/warehouses')).body.data as Array<{
      id: string;
      isShared: boolean;
    }>;
    let branchWh = warehouses.find((w) => !w.isShared)?.id;
    if (!branchWh) {
      const created = await branchApi('post', '/warehouses').send({ name: 'Main Warehouse', code: 'MAIN' });
      branchWh = created.body.data.id as string;
    }

    const nut = await createProduct({ name: 'Nut', sku: 'NUT', openingStock: 5 });
    // The branch sees only its own warehouse until products are stocked there.
    expect(await stockOf(nut, branchWh, branchId)).toBeNull();
    expect(await stockOf(nut, mainWh, branchId)).toBe(5);
    const stocked = await branchApi('post', '/inventory/adjustments').send({
      productId: nut,
      warehouseId: branchWh,
      adjustmentType: 'positive',
      quantity: 4,
    });
    expect(stocked.status, JSON.stringify(stocked.body)).toBeLessThan(300);
    expect(await stockOf(nut, branchWh, branchId)).toBe(4);
    expect(await stockOf(nut, mainWh, branchId)).toBe(9);
    expect(await stockOf(nut, mainWh)).toBe(5);

    const sell = (warehouseId: string, quantity: number) =>
      createInvoice(
        {
          docType: 'pos_bill',
          warehouseId,
          finalizeImmediately: true,
          initialPayment: { paymentMethod: 'cash' },
          items: [{ productId: nut, quantity }],
        },
        branchId,
      );
    expect((await sell(branchWh, 5)).status).toBe(409);
    const tooMany = await sell(mainWh, 10);
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.message).toMatch(/9 PCS in the shared and main warehouses, 10 PCS needed/);

    const sale = await sell(mainWh, 7);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(await stockOf(nut, mainWh)).toBe(0);
    expect(await stockOf(nut, branchWh, branchId)).toBe(2);

    const cancelled = await branchApi('post', `/sales/invoices/${sale.body.data.invoice.id}/cancel`).send({
      reason: 'Wrong item',
      refund: { paymentMethod: 'cash' },
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await stockOf(nut, mainWh)).toBe(5);
    expect(await stockOf(nut, branchWh, branchId)).toBe(4);
  });

  it('shows variant stock per warehouse, as it will be deducted', async () => {
    const shirt = await createProduct({ name: 'Shirt', sku: 'SHIRT' });
    const variant = await owner
      .post(api(`/products/${shirt}/variants`))
      .send({ variantName: 'Large', sku: 'SHIRT-L', openingStock: 6 });
    expect(variant.status).toBe(201);
    const res = await owner.get(api(`/products?limit=100&warehouseId=${mainWh}`));
    const row = res.body.data.items.find((p: { id: string }) => p.id === shirt);
    expect(Number(row.currentStock)).toBe(0);
    expect(row.variants).toHaveLength(1);
    expect(Number(row.variants[0].currentStock)).toBe(6);
  });

  it('exports e-way bills in the portal format and saves the issued number', async () => {
    const invoice = await createInvoice({
      customerId,
      finalizeImmediately: true,
      shippingCharges: 30,
      items: [{ productId: bolt, quantity: 2, unitPrice: 100 }],
    });
    const salesInvoiceId = invoice.body.data.invoice.id;
    const generate = (body: Record<string, unknown>) =>
      owner
        .post(api('/compliance/eway-bills'))
        .send({ salesInvoiceId, distanceKm: 20, transportMode: 'road', ...body });

    for (const body of [{}, { vehicleNumber: 'S' }, { transporterId: 'S' }]) {
      expect((await generate(body)).status).toBe(400);
    }
    const badPin = await generate({ vehicleNumber: 'KA01AB1234', toPincode: '12' });
    expect(badPin.status).toBe(400);
    expect(badPin.body.error.message).toMatch(/delivery pincode/);

    const created = await generate({ vehicleNumber: 'ka 01 ab 1234' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.data.ewayBillNumber).toBeNull();
    const [bill] = created.body.data.nicPayload.billLists;
    expect(bill).toMatchObject({
      userGstin: GSTIN,
      fromStateCode: 29,
      actualFromStateCode: 29,
      fromPincode: 560001,
      toPincode: 560010,
      toStateCode: 29,
      actualToStateCode: 29,
      totalValue: 200,
      cgstValue: 18,
      sgstValue: 18,
      OthValue: 30,
      totInvValue: 266,
      vehicleNo: 'KA01AB1234',
      mainHsnCode: 7318,
    });
    expect(bill).not.toHaveProperty('taxableValue');
    expect(bill.itemList).toEqual([
      expect.objectContaining({
        itemNo: 1,
        productName: 'Bolt',
        hsnCode: 7318,
        quantity: 2,
        qtyUnit: 'PCS',
        taxableAmount: 200,
        cgstRate: 9,
        sgstRate: 9,
        igstRate: 0,
      }),
    ]);

    const save = (ewayBillNumber: unknown) =>
      owner.patch(api(`/sales/invoices/${salesInvoiceId}/eway-bill-number`)).send({ ewayBillNumber });
    expect((await save('12345')).status).toBe(422);
    expect((await save('123456789012')).status).toBe(200);
    const list = await owner.get(api('/compliance/eway-bills'));
    expect(list.body.data.items[0].eway.ewayBillNumber).toBe('123456789012');
  });

  it('carries quote discounts, GST types and rupee discounts into the invoice', async () => {
    const quote = await owner.post(api('/quotations')).send({
      customerId,
      discountAmount: 10,
      items: [
        { productId: bolt, quantity: 1, unitPrice: 100, discountType: 'amount', discountAmount: 33.33 },
        { productId: bolt, quantity: 1, unitPrice: 50, gstType: 'EXEMPTED' },
      ],
    });
    expect(quote.status, JSON.stringify(quote.body)).toBe(201);
    const converted = await owner
      .post(api(`/quotations/${quote.body.data.quotation.id}/convert-to-invoice`))
      .send({});
    expect(converted.status, JSON.stringify(converted.body)).toBe(201);
    expect(converted.body.data.invoice.grandTotal).toBe(quote.body.data.quotation.grandTotal);
    expect(converted.body.data.items.map((i: { gstType: string }) => i.gstType).sort()).toEqual([
      'EXEMPTED',
      'GST',
    ]);
  });

  it('blocks signed-out access to the image library', async () => {
    const guest = request.agent(ctx.app);
    expect((await guest.get(api('/business-images'))).status).toBe(401);
    expect((await guest.get(api('/public/images/not-an-id'))).status).toBe(404);
  });
});
