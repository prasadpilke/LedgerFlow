import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callsOf, inDays, openShop } from './ruleHelpers.js';
import { loginWithOtp } from './testHelpers.js';

type Row = Record<string, unknown>;

describe('Access, search, settings and login', () => {
  let shop: Awaited<ReturnType<typeof openShop>>;
  let owner: (typeof shop)['owner'];
  let counterBill: { id: string; number: string };
  let invoice: { id: string; number: string };
  let roles: Array<{ id: string; code: string }>;

  const hire = async (mobileNumber: string, fullName: string, permissions: string[], extra: Row = {}) => {
    const saved = await owner.post('/organizations/staff', {
      fullName,
      mobileNumber,
      roleId: roles.find((r) => r.code === 'cashier')!.id,
      permissions,
      ...extra,
    });
    const agent = request.agent(shop.ctx.app);
    await loginWithOtp(agent, mobileNumber);
    return { ...callsOf(agent), saved };
  };

  beforeAll(async () => {
    shop = await openShop();
    owner = shop.owner;
    roles = (await owner.get('/organizations/roles')).roles;
    const make = async (body: Row) => {
      const { invoice: made } = await owner.post('/sales/invoices', {
        warehouseId: shop.warehouseId,
        finalizeImmediately: true,
        items: [{ productId: shop.productId, quantity: 1, unitPrice: 100 }],
        ...body,
      });
      return { id: made.id, number: made.invoiceNumber };
    };
    counterBill = await make({ docType: 'pos_bill', walkInCustomerName: 'Buyer', initialPayment: { amount: 118, paymentMethod: 'cash' } });
    invoice = await make({ customerId: shop.customerId });
  }, 60_000);
  afterAll(() => shop.ctx.cleanup());

  it('finds only what the person may open', async () => {
    const counter = await hire('9811100031', 'Counter Person', ['pos:view', 'pos:create']);
    const find = (q: string) => counter.get(`/dashboard/search?q=${encodeURIComponent(q)}`);
    expect((await find(counterBill.number)).invoices.map((i: Row) => i.id)).toEqual([counterBill.id]);
    expect((await find(invoice.number)).invoices).toHaveLength(0);
    const all = await find('a');
    expect([...all.customers, ...all.suppliers, ...all.purchases, ...all.quotations]).toHaveLength(0);
  });

  it('finds quotations and orders by their number, and takes % as a plain sign', async () => {
    await owner.post('/quotations', { customerId: shop.customerId, items: [{ productId: shop.productId, quantity: 1, unitPrice: 100 }] });
    const quotation = (await owner.get('/quotations')).items[0];
    const found = await owner.get(`/dashboard/search?q=${encodeURIComponent(quotation.quotationNumber)}`);
    expect(found.quotations).toHaveLength(1);
    expect((await owner.get('/dashboard/search?q=%25')).products).toHaveLength(0);
  });

  it('tells the page the warehouse of a person, and says whose number it is', async () => {
    const yard = await owner.post('/warehouses', { name: 'Yard', code: 'YARD' });
    const person = await hire('9811100032', 'Yard Person', ['invoices:view', 'invoices:create'], { assignedWarehouseId: yard.id });
    const me = await person.get('/auth/me');
    expect(me.memberships[0].assignedWarehouseId).toBe(yard.id);
    expect(person.saved.fullName).toBe('Yard Person');
  });

  it('lets only people who may change a credit limit bill above it', async () => {
    const small = await owner.post('/customers', { name: 'Small Limit', state: 'Karnataka', creditLimit: 100 });
    const body = {
      customerId: small.id,
      warehouseId: shop.warehouseId,
      finalizeImmediately: true,
      overrideCreditLimit: true,
      items: [{ productId: shop.productId, quantity: 2, unitPrice: 100 }],
    };
    const biller = await hire('9811100033', 'Biller', ['invoices:view', 'invoices:create']);
    await biller.refuses('post', '/sales/invoices', body, /credit limit/);
    await owner.post('/sales/invoices', body);
  });

  it('renews a login with the long-lived cookie, and not without it', async () => {
    const agent = request.agent(shop.ctx.app);
    const login = await loginWithOtp(agent, '9811100033');
    const cookies = (login.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!);
    // An empty one clears the earlier login first
    const renewal = cookies.filter((c) => /refresh/i.test(c) && !c.endsWith('='));
    expect(renewal).toHaveLength(1);
    const renewed = await request(shop.ctx.app).post('/api/v1/auth/refresh').set('Cookie', renewal);
    expect(renewed.status).toBe(200);
    const fresh = (renewed.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!);
    expect((await request(shop.ctx.app).get('/api/v1/auth/me').set('Cookie', fresh)).status).toBe(200);
    expect((await request(shop.ctx.app).post('/api/v1/auth/refresh')).status).toBe(401);
  });

  it('says that access is off instead of offering a new business', async () => {
    const person = await hire('9811100034', 'Leaving Person', ['pos:view']);
    const { membershipId } = (await owner.get('/organizations/staff')).find((s: Row) => s.fullName === 'Leaving Person');
    await owner.put(`/organizations/staff/${membershipId}`, { isActive: false });
    const me = await person.get('/auth/me');
    expect(me).toMatchObject({ closedAccess: 'staff_off', requiresOnboarding: false });
  });

  it('keeps the state, the currency and the numbers of a business right', async () => {
    await owner.refuses('put', '/organizations/current', { state: 'Maharashtra' }, /Karnataka/);
    await owner.refuses('put', '/organizations/current', { currency: 'USD' }, /already in INR/);
    await owner.refuses('put', '/organizations/settings', { seriesConfig: { pos_bill: { prefix: 'INV' } } }, /both start with INV/);
    await owner.refuses('put', '/organizations/settings', { periodLockDate: inDays(0) }, /yesterday/);
    expect((await owner.get('/organizations/current')).currencyFixed).toBe(true);
  });

  it('shows alerts by what a person may see, each with their own read mark', async () => {
    await owner.put(`/products/${shop.productId}`, { minStockLevel: 500 });
    await owner.post('/notifications/refresh');
    const stockPerson = await hire('9811100035', 'Stock Person', ['stock:view', 'products:view']);
    const mine = await stockPerson.get('/notifications');
    expect(mine.items.map((n: Row) => n.eventType)).toContain('low_stock');
    await stockPerson.post('/notifications/mark-all-read');
    expect((await stockPerson.get('/notifications')).unreadCount).toBe(0);
    expect((await owner.get('/notifications')).unreadCount).toBeGreaterThan(0);
  });
});
