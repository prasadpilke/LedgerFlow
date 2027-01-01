import request from 'supertest';
import { expect } from 'vitest';
import { createTestContext, onboardOwner, type TestAgent, type TestContext } from './testHelpers.js';
import { isoDaysAfter } from '../utils/money.js';

/** The date in India, as the app counts it. A UTC date is a day behind between midnight and 5:30 am. */
export const inDays = isoDaysAfter;

/** Short calls for one logged-in person. */
export function callsOf(agent: TestAgent) {
  const url = (path: string) => `/api/v1${path}`;
  const check = async (call: PromiseLike<request.Response>) => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    return res.body.data ?? res.text;
  };
  return {
    agent,
    get: (path: string) => check(agent.get(url(path))),
    post: (path: string, body: object = {}) => check(agent.post(url(path)).send(body)),
    put: (path: string, body: object) => check(agent.put(url(path)).send(body)),
    del: (path: string) => check(agent.delete(url(path))),
    /** The call is refused, and the message says why. */
    refuses: async (method: 'get' | 'post' | 'put' | 'delete', path: string, body: object, message: RegExp) => {
      const res = await agent[method](url(path)).send(body);
      expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(JSON.stringify(res.body.error)).toMatch(message);
    },
  };
}

/** A shop in Karnataka with GST, one product with 100 pieces in stock, a customer and a supplier. */
export async function openShop() {
  const ctx: TestContext = await createTestContext();
  const agent = request.agent(ctx.app);
  const orgId = await onboardOwner(agent, '9811100011', {
    ownerFullName: 'Rule Owner',
    businessName: 'Rule Traders',
    businessType: 'retail',
    addressLine1: '1 Main Road',
    city: 'Bengaluru',
    state: 'Karnataka',
    pinCode: '560001',
    gstRegistered: true,
    gstin: '29ABCDE1234F1ZW',
  });
  const owner = callsOf(agent);
  const units: Array<{ id: string; shortName: string }> = await owner.get('/units');
  const unitId = units.find((u) => u.shortName === 'PCS')!.id;
  const warehouses: Array<{ id: string; isDefault: boolean }> = await owner.get('/warehouses');
  const warehouseId = warehouses.find((w) => w.isDefault)!.id;
  const product = await owner.post('/products', {
    name: 'Steel Bolt',
    sku: 'BOLT',
    unitId,
    purchasePrice: 60,
    sellingPrice: 100,
    taxRate: 18,
    openingStock: 100,
  });
  const customer = await owner.post('/customers', { name: 'Asha Industries', state: 'Karnataka', phone: '9811100022' });
  const supplier = await owner.post('/suppliers', {
    name: 'Metal House',
    state: 'Karnataka',
    gstin: '29FGHIJ5678K1ZX',
  });
  return { ctx, orgId, owner, unitId, warehouseId, productId: product.id, customerId: customer.id, supplierId: supplier.id };
}
