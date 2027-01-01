import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  loginWithOtp,
  onboardOwner,
  type TestAgent,
  type TestContext,
} from './testHelpers.js';

type Role = { id: string; code: string };

describe('Mobile OTP, granular staff permissions and business isolation', () => {
  let ctx: TestContext;
  let ownerA: TestAgent;
  let ownerB: TestAgent;
  let orgAId: string;
  let orgBId: string;
  let rolesA: Role[];
  let rolesB: Role[];
  let productAId: string;
  let warehouseAId: string;
  let customerAId: string;
  let supplierAId: string;
  let supplierBId: string;
  let productBId: string;
  let bankAId: string;

  const roleId = (roles: Role[], code: string) => roles.find((r) => r.code === code)!.id;

  async function addStaff(mobileNumber: string, permissions: string[], roleCode = 'cashier') {
    const res = await ownerA.post('/api/v1/organizations/staff').send({
      fullName: `Staff ${mobileNumber}`,
      mobileNumber,
      roleId: roleId(rolesA, roleCode),
      permissions,
    });
    expect(res.status).toBe(201);
    const agent = request.agent(ctx.app);
    const login = await loginWithOtp(agent, mobileNumber);
    expect(login.status).toBe(200);
    expect(login.body.data.requiresOnboarding).toBe(false);
    return { agent, membershipId: res.body.data.id as string };
  }

  beforeAll(async () => {
    ctx = await createTestContext();
    ownerA = request.agent(ctx.app);
    ownerB = request.agent(ctx.app);
    // Business setup needs only a name, a type and optionally a GSTIN
    orgAId = await onboardOwner(ownerA, '9700000001', {
      businessName: 'Alpha Hardware',
      businessType: 'retail',
      gstin: '29ABCDE1234F1ZW',
    });
    orgBId = await onboardOwner(ownerB, '9700000002', {
      businessName: 'Beta Depot',
      businessType: 'wholesale',
    });

    rolesA = (await ownerA.get('/api/v1/organizations/roles')).body.data.roles;
    rolesB = (await ownerB.get('/api/v1/organizations/roles')).body.data.roles;

    const seed = async (agent: TestAgent, sku: string) => {
      const unitId = (await agent.get('/api/v1/units')).body.data[0].id;
      const res = await agent.post('/api/v1/products').send({
        name: `Product ${sku}`,
        sku,
        unitId,
        purchasePrice: 450,
        sellingPrice: 700,
        taxRate: 18,
        openingStock: 20,
      });
      expect(res.status).toBe(201);
      return res.body.data.id as string;
    };
    productAId = await seed(ownerA, 'A-1');
    productBId = await seed(ownerB, 'B-1');
    warehouseAId = (await ownerA.get('/api/v1/warehouses')).body.data[0].id;
    customerAId = (
      await ownerA.post('/api/v1/customers').send({ name: 'Alpha Customer', state: 'Karnataka' })
    ).body.data.id;
    supplierAId = (await ownerA.post('/api/v1/suppliers').send({ name: 'Alpha Vendor' })).body.data.id;
    supplierBId = (await ownerB.post('/api/v1/suppliers').send({ name: 'Beta Vendor' })).body.data.id;
    bankAId = (
      await ownerA
        .post('/api/v1/books/bank-accounts')
        .send({ accountName: 'Alpha Current', bankName: 'HDFC Bank', accountNumber: '123', isDefault: true })
    ).body.data.id;
    expect([customerAId, supplierAId, supplierBId, bankAId].every(Boolean)).toBe(true);
  }, 60000);

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('validates mobile numbers, consumes OTPs once, limits guesses and rate limits requests', async () => {
    const agent = request.agent(ctx.app);
    const bad = await agent.post('/api/v1/auth/request-otp').send({ mobileNumber: '12345' });
    expect(bad.status).toBe(422);

    const first = await agent.post('/api/v1/auth/request-otp').send({ mobileNumber: '9700000009' });
    expect(first.status).toBe(200);
    expect(first.body.data.mobileNumber).toBe('+919700000009');
    expect(first.body.data.devOtp).toMatch(/^\d{6}$/);
    const verify = (otp: string) =>
      agent.post('/api/v1/auth/verify-otp').send({ mobileNumber: '+91 97000 00009', otp });
    expect((await verify(first.body.data.devOtp)).status).toBe(200);
    expect((await verify(first.body.data.devOtp)).status).toBe(400);

    const second = await agent.post('/api/v1/auth/request-otp').send({ mobileNumber: '9700000009' });
    const right = second.body.data.devOtp as string;
    const wrong = right === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i += 1) expect((await verify(wrong)).status).toBe(400);
    expect((await verify(right)).status).toBe(400);

    for (let i = 0; i < 3; i += 1) {
      await agent.post('/api/v1/auth/request-otp').send({ mobileNumber: '9700000009' });
    }
    const limited = await agent.post('/api/v1/auth/request-otp').send({ mobileNumber: '9700000009' });
    expect(limited.status).toBe(429);

    const stored = await ctx.dbProvider.db.execute('SELECT otp_hash FROM auth_otps');
    expect(JSON.stringify(stored.rows)).not.toContain(right);
  });

  it('derives the state from GSTIN and stores numbers in E.164 form', async () => {
    const org = await ownerA.get('/api/v1/organizations/current');
    expect(org.body.data.organization.state).toBe('Karnataka');
    expect(org.body.data.organization.gstRegistered).toBe(true);
    const me = await ownerA.get('/api/v1/auth/me');
    expect(me.body.data.user.mobileNumber).toBe('+919700000001');
  });

  it('applies exact per-staff permissions, with create implying view', async () => {
    const { agent, membershipId } = await addStaff('9700000011', ['quotations:create']);
    const me = await agent.get('/api/v1/auth/me');
    expect([...me.body.data.permissions].sort()).toEqual(['quotations:create', 'quotations:view']);

    expect((await agent.get('/api/v1/quotations')).status).toBe(200);
    expect((await agent.get('/api/v1/products')).status).toBe(200); // needed to build a quotation
    expect((await agent.get('/api/v1/sales/invoices')).status).toBe(403);
    expect((await agent.get('/api/v1/purchases')).status).toBe(403);
    expect((await agent.get('/api/v1/organizations/staff')).status).toBe(403);
    expect((await agent.get('/api/v1/expenses')).status).toBe(403);
    expect((await agent.post('/api/v1/customers').send({ name: 'Nope' })).status).toBe(403);

    // A permission change applies to the very next request
    const updated = await ownerA
      .put(`/api/v1/organizations/staff/${membershipId}`)
      .send({ permissions: ['purchase_bills:view'] });
    expect(updated.status).toBe(200);
    expect((await agent.get('/api/v1/quotations')).status).toBe(403);
    expect((await agent.get('/api/v1/purchases')).status).toBe(200);

    await ownerA.put(`/api/v1/organizations/staff/${membershipId}`).send({ isActive: false });
    expect((await agent.get('/api/v1/purchases')).status).toBe(403);
  });

  it('keeps staff on their role while the saved permissions match it', async () => {
    const roles = (await ownerA.get('/api/v1/organizations/roles')).body.data.roles as Array<{
      code: string;
      permissions: string[];
    }>;
    const preset = roles.find((r) => r.code === 'cashier')!.permissions;
    const { membershipId } = await addStaff('9700000019', preset);
    const isCustom = async () =>
      (await ownerA.get('/api/v1/organizations/staff')).body.data.find(
        (m: { membershipId: string }) => m.membershipId === membershipId,
      ).hasCustomPermissions;
    expect(await isCustom()).toBe(false);

    const save = (permissions: string[]) =>
      ownerA.put(`/api/v1/organizations/staff/${membershipId}`).send({ permissions });
    expect((await save(['quotations:view'])).status).toBe(200);
    expect(await isCustom()).toBe(true);
    expect((await save(preset)).status).toBe(200);
    expect(await isCustom()).toBe(false);
  });

  it('separates sales documents by type', async () => {
    const { agent } = await addStaff('9700000012', ['pos:create']);
    const line = { items: [{ productId: productAId, quantity: 1 }] };
    const pos = await agent.post('/api/v1/sales/invoices').send({ ...line, docType: 'pos_bill' });
    expect(pos.status).toBe(201);
    const invoice = await agent.post('/api/v1/sales/invoices').send(line);
    expect(invoice.status).toBe(403);

    const owned = await ownerA.post('/api/v1/sales/invoices').send(line);
    expect(owned.status).toBe(201);
    const list = await agent.get('/api/v1/sales/invoices');
    expect(list.body.data.items.map((i: { docType: string }) => i.docType)).toEqual(['pos_bill']);
    const id = owned.body.data.invoice.id;
    expect((await agent.get(`/api/v1/sales/invoices/${id}`)).status).toBe(403);
    expect((await agent.post(`/api/v1/sales/invoices/${id}/cancel`).send({ reason: 'test' })).status).toBe(403);
    const share = await agent
      .post('/api/v1/documents/share-link')
      .send({ documentType: 'INVOICE', documentId: id });
    expect(share.status).toBe(403);
    const trash = await agent
      .post('/api/v1/trash/delete')
      .send({ entityType: 'sales_invoice', entityId: id });
    expect(trash.status).toBe(403);
  });

  it('stops staff managers from granting more than they hold or editing themselves', async () => {
    const { agent, membershipId } = await addStaff('9700000013', [
      'staff:view',
      'staff:create',
      'staff:edit',
      'quotations:view',
    ]);
    const escalate = await agent.post('/api/v1/organizations/staff').send({
      fullName: 'Friend',
      mobileNumber: '9700000014',
      roleId: roleId(rolesA, 'cashier'),
      permissions: ['settings:edit'],
    });
    expect(escalate.status).toBe(403);
    const allowed = await agent.post('/api/v1/organizations/staff').send({
      fullName: 'Friend',
      mobileNumber: '9700000014',
      roleId: roleId(rolesA, 'cashier'),
      permissions: ['quotations:view'],
    });
    expect(allowed.status).toBe(201);
    const self = await agent
      .put(`/api/v1/organizations/staff/${membershipId}`)
      .send({ permissions: ['settings:edit'] });
    expect(self.status).toBe(403);
    const viaRole = await agent
      .put(`/api/v1/organizations/roles/${roleId(rolesA, 'cashier')}/permissions`)
      .send({ permissions: ['settings:edit'] });
    expect(viaRole.status).toBe(403);
  });

  it('keeps one person’s access separate in each business', async () => {
    const dup = await ownerA.post('/api/v1/organizations/staff').send({
      fullName: 'Duplicate',
      mobileNumber: '9700000011',
      roleId: roleId(rolesA, 'cashier'),
    });
    expect(dup.status).toBe(409);

    await addStaff('9700000015', ['expenses:view']);
    const inB = await ownerB.post('/api/v1/organizations/staff').send({
      fullName: 'Shared Person',
      mobileNumber: '9700000015',
      roleId: roleId(rolesB, 'cashier'),
      permissions: ['quotations:view'],
    });
    expect(inB.status).toBe(201);
    const crossRole = await ownerB.post('/api/v1/organizations/staff').send({
      fullName: 'Wrong role',
      mobileNumber: '9700000016',
      roleId: roleId(rolesA, 'cashier'),
    });
    expect(crossRole.status).toBeGreaterThanOrEqual(400);

    const agent = request.agent(ctx.app);
    const login = await loginWithOtp(agent, '9700000015');
    expect(login.body.data.memberships).toHaveLength(2);
    const get = (path: string, business: string) => agent.get(path).set('X-Business-Id', business);
    expect((await get('/api/v1/expenses', orgAId)).status).toBe(200);
    expect((await get('/api/v1/expenses', orgBId)).status).toBe(403);
    expect((await get('/api/v1/quotations', orgBId)).status).toBe(200);
    expect((await get('/api/v1/quotations', orgAId)).status).toBe(403);
  });

  it('rejects every attempt to use another business’s records', async () => {
    const line = (productId: string) => ({ items: [{ productId, quantity: 1, unitCost: 10 }] });
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['/api/v1/sales/invoices', line(productAId)],
      ['/api/v1/sales/invoices', { ...line(productBId), customerId: customerAId }],
      ['/api/v1/sales/invoices', { ...line(productBId), warehouseId: warehouseAId }],
      ['/api/v1/sales/invoices', { ...line(productBId), bankAccountId: bankAId }],
      ['/api/v1/quotations', line(productAId)],
      ['/api/v1/sales-orders', line(productAId)],
      ['/api/v1/purchases', { ...line(productAId), supplierId: supplierBId }],
      ['/api/v1/purchases', { ...line(productBId), supplierId: supplierAId }],
      ['/api/v1/purchase-orders', { ...line(productBId), supplierId: supplierBId, warehouseId: warehouseAId }],
      ['/api/v1/goods-receipts', { supplierId: supplierBId, warehouseId: warehouseAId, items: [{ productId: productBId, receivedQuantity: 1, unitCost: 10 }] }],
      ['/api/v1/goods-receipts', { supplierId: supplierBId, items: [{ productId: productAId, receivedQuantity: 1, unitCost: 10 }] }],
      ['/api/v1/inventory/adjustments', { productId: productAId, adjustmentType: 'positive', quantity: 5, remarks: 'cross' }],
      ['/api/v1/inventory/adjustments', { productId: productBId, warehouseId: warehouseAId, adjustmentType: 'positive', quantity: 5, remarks: 'cross' }],
      ['/api/v1/price-lists', { name: 'Cross', customerId: customerAId, items: [{ productId: productAId, customPrice: 1 }] }],
      ['/api/v1/payments', { partyType: 'customer', customerId: customerAId, amount: 1, paymentMethod: 'cash' }],
      ['/api/v1/stock-counts', { warehouseId: warehouseAId }],
    ];
    for (const [url, body] of attempts) {
      const res = await ownerB.post(url).send(body);
      expect([400, 403, 404], `${url} ${JSON.stringify(body)} -> ${res.status} ${JSON.stringify(res.body)}`).toContain(res.status);
    }
    const stock = await ownerA.get('/api/v1/inventory?limit=100');
    expect(Number(stock.body.data.items[0].currentStock)).toBe(20);

    expect((await ownerB.put(`/api/v1/warehouses/${warehouseAId}`).send({ name: 'Mine' })).status).toBe(404);
    for (const header of ['X-Business-Id', 'X-Organization-Id']) {
      expect((await ownerB.get('/api/v1/products').set(header, orgAId)).status).toBe(403);
    }
  });

  it('lets owners and staff edit their own profile and shows it at once', async () => {
    // Smallest valid PNG
    const photo =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const saved = await ownerA.patch('/api/v1/auth/profile').send({
      fullName: 'Asha Rao',
      email: 'Asha@Example.com',
      designation: 'Managing Partner',
      avatarInitials: 'ar',
      avatarUrl: photo,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({
      fullName: 'Asha Rao',
      email: 'asha@example.com',
      designation: 'Managing Partner',
      avatarInitials: 'AR',
      mobileNumber: '+919700000001',
      emailEditable: true,
    });
    expect(saved.body.data.avatarUrl).toMatch(/^data:image\/png;base64,/);

    const me = (await ownerA.get('/api/v1/auth/me')).body.data;
    expect(me.user).toMatchObject({ fullName: 'Asha Rao', avatarInitials: 'AR', emailVerified: false });
    expect(me.memberships[0].designation).toBe('Managing Partner');

    // Clearing the optional fields leaves the rest alone
    const cleared = await ownerA.patch('/api/v1/auth/profile').send({ avatarUrl: null, avatarInitials: '' });
    expect(cleared.body.data).toMatchObject({ fullName: 'Asha Rao', avatarUrl: null, avatarInitials: null });

    const { agent } = await addStaff('9700000018', ['invoices:view']);
    expect((await agent.patch('/api/v1/auth/profile').send({ designation: 'Counter Sales' })).status).toBe(200);
    expect((await agent.patch('/api/v1/auth/profile').send({ email: 'asha@example.com' })).status).toBe(409);
    expect((await request(ctx.app).get('/api/v1/auth/profile')).status).toBe(401);
  });

  it('rejects bad profile input and never lets the login number or role change', async () => {
    const bad = [
      { fullName: '' },
      { email: 'not-an-email' },
      { avatarInitials: 'ABCD' },
      { avatarUrl: 'https://example.com/me.png' },
      { avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { mobileNumber: '9711111111' },
      { platformRole: 'SUPER_ADMIN' },
      {},
    ];
    for (const body of bad) {
      expect((await ownerA.patch('/api/v1/auth/profile').send(body)).status, JSON.stringify(body)).toBe(422);
    }
    // Claims to be a PNG but is not one
    const fake = await ownerA.patch('/api/v1/auth/profile').send({ avatarUrl: 'data:image/png;base64,aGVsbG8=' });
    expect(fake.status).toBe(400);
  });

  it('keeps a typed-in contact email from opening the account to an email login', async () => {
    ctx.authProvider.addAccount('contact@example.com', 'Password123!');
    expect((await ownerB.patch('/api/v1/auth/profile').send({ email: 'contact@example.com' })).status).toBe(200);
    const login = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ email: 'contact@example.com', password: 'Password123!' });
    expect(login.status).toBe(401);
  });

  it('locks the email of accounts that still sign in with it', async () => {
    ctx.authProvider.addAccount('older@example.com', 'Password123!');
    const agent = request.agent(ctx.app);
    const login = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'older@example.com', password: 'Password123!' });
    expect(login.status).toBe(200);
    const business = await agent
      .post('/api/v1/auth/onboarding/complete')
      .send({ businessName: 'Older Traders', businessType: 'retail' });
    expect(business.status).toBe(201);
    expect((await agent.get('/api/v1/auth/profile')).body.data.emailEditable).toBe(false);
    expect((await agent.patch('/api/v1/auth/profile').send({ email: 'new@example.com' })).status).toBe(400);
    expect((await agent.patch('/api/v1/auth/profile').send({ fullName: 'Older Owner' })).status).toBe(200);
  });

  it('keeps row level security on for every public table', async () => {
    const res = await ctx.dbProvider.db.execute(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND (NOT c.relrowsecurity OR NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))
    `);
    expect(res.rows).toEqual([]);
  });

  it('keeps terms templates separate per business', async () => {
    const created = await ownerA
      .post('/api/v1/terms-templates')
      .send({ title: 'Standard', body: 'Goods once sold will not be taken back.', isDefault: true });
    expect(created.status).toBe(201);
    expect((await ownerB.get('/api/v1/terms-templates')).body.data.items).toEqual([]);
    expect((await ownerB.delete(`/api/v1/terms-templates/${created.body.data.id}`)).status).toBe(404);
  });

  it('hides costs and financials from billing staff', async () => {
    const { agent } = await addStaff('9700000017', ['dashboard:view', 'products:view', 'invoices:create']);
    const products = await agent.get('/api/v1/products');
    expect(Number(products.body.data.items[0].sellingPrice)).toBe(700);
    expect(products.body.data.items[0].purchasePrice).toBeNull();
    const dash = await agent.get('/api/v1/dashboard/summary');
    expect(dash.status).toBe(200);
    expect(dash.body.data.grossProfit).toBeNull();
    expect(dash.body.data.rangeExpenses).toBeNull();
    expect(dash.body.data.outstandingPayables).toBeNull();
  });
});
