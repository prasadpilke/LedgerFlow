import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AreaStrip } from '../components/layout/AreaStrip';
import { QuickAddCustomerModal, QuickAddProductModal } from '../components/quick-add';
import { CreateInvoicePage } from '../features/sales/CreateInvoicePage';
import { InvoicesListPage } from '../features/sales/InvoicesListPage';
import { SalesDocPage } from '../features/sales/SalesDocPage';
import { AuthProvider } from '../providers/AuthProvider';
import { ToastProvider } from '../providers/ToastProvider';
import { apiClient } from '../services/apiClient';
import { GST_OPTIONS } from '../utils/gstOptions';
import { quantityInputProps, quantityProblem } from '../utils/unitPrecision';

vi.mock('../services/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../services/apiClient')>('../services/apiClient');
  // getAll asks for the same lists, page by page
  const get = vi.fn();
  return { ...actual, apiClient: { get, getAll: get, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } };
});

const PRODUCT = {
  id: 'p1', name: 'Steel Bolt', sku: 'BOLT', barcode: null, hsnSac: '7318', description: null,
  sellingPrice: '100.0000', purchasePrice: '60.0000', taxRate: '18.0000', gstType: 'GST',
  isTaxExempt: false, unitShortName: 'PCS', currentStock: '5.0000', variants: [],
};
const DRAFT = {
  invoice: {
    id: 'inv1', invoiceNumber: 'INV-7', docType: 'tax_invoice', status: 'draft', customerId: 'c1',
    customerNameSnapshot: 'Asha Industries', customerPhoneSnapshot: null, warehouseId: 'w1',
    invoiceDate: '2026-12-01', dueDate: '2026-12-20', placeOfSupply: 'Maharashtra', gstApplicable: true,
    discountAmount: '35.00', shippingCharges: '10.00', packagingCharges: '0.00', additionalCharges: '0.00',
    grandTotal: '185.00', paidAmount: '0.00', balanceDue: '185.00', notes: 'Handle with care',
    showSignature: false, signatureUrl: null, stampUrl: null,
  },
  items: [{
    id: 'i1', productId: 'p1', variantId: null, batchId: null, productNameSnapshot: 'Steel Bolt', skuSnapshot: 'BOLT',
    unitNameSnapshot: 'PCS', descriptionSnapshot: null, quantity: '2.0000', unitPrice: '100.0000',
    discountType: 'amount', discountPercent: '12.5000', discountAmount: '25.00', taxRate: '0.0000',
    gstType: 'EXEMPTED', isTaxExempt: true,
  }],
};

let gstin: string | null;

beforeEach(() => {
  gstin = null;
  vi.clearAllMocks();
  const list = (items: unknown[]) => ({ items, pagination: { page: 1, limit: 100, total: items.length, totalPages: 1 } });
  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url === '/auth/me') {
      return {
        user: { id: 'u1', fullName: 'Asha Rao', role: 'USER' },
        memberships: [{
          membershipId: 'm1', organizationId: 'o1', organizationName: 'Rao Traders', isOwner: true, isActive: true,
          currency: 'INR', state: 'Maharashtra', gstRegistered: Boolean(gstin), gstin,
        }],
        activeOrganizationId: 'o1', roles: ['business_owner'], requiresOnboarding: false,
        permissions: ['settings:view', 'settings:edit', 'invoices:view', 'invoices:create', 'invoices:edit', 'pos:view', 'pos:create'],
      };
    }
    if (url === '/warehouses') {
      return [
        { id: 'w2', name: 'City Store', code: 'CS', isDefault: false, isShared: false },
        { id: 'w1', name: 'Main Warehouse', code: 'MAIN', isDefault: true, isShared: false },
      ];
    }
    if (url === '/sales/invoices/inv1') return DRAFT;
    if (url.startsWith('/sales/invoices')) return list([DRAFT.invoice, { ...DRAFT.invoice, id: 'inv2', invoiceNumber: 'INV-8', status: 'paid' }]);
    if (url.startsWith('/products')) return list(url.includes('warehouseId=w2') ? [] : [PRODUCT]);
    if (url.startsWith('/customers')) return list([{ id: 'c1', name: 'Asha Industries', phone: null, state: 'Maharashtra' }]);
    if (url === '/categories') return [];
    if (url === '/business-images') return { items: [], autoPlace: true };
    if (url === '/units') return [{ id: '3f0f7f0e-7f0e-4f0e-8f0e-3f0f7f0e7f0e', name: 'Pieces', shortName: 'PCS' }];
    return list([]);
  });
  const saved = { invoice: { id: 'inv1', invoiceNumber: 'INV-7' } };
  vi.mocked(apiClient.post).mockResolvedValue(saved);
  vi.mocked(apiClient.put).mockResolvedValue(saved);
});

function show(ui: ReactNode, route = '/') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[route]}>
        <ToastProvider>
          <AuthProvider>{ui}</AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const showDraft = () =>
  show(
    <Routes>
      <Route path="/sales/invoices/:id/edit" element={<CreateInvoicePage />} />
      <Route path="*" element={<p>Saved</p>} />
    </Routes>,
    '/sales/invoices/inv1/edit',
  );

describe('Quantity and GST rules', () => {
  it('allows decimals only for units that can be split, and never negatives', () => {
    expect(quantityProblem('1.5', 'PCS')).toMatch(/Whole numbers/);
    expect(quantityProblem('1.5', 'box')).toMatch(/Whole numbers/);
    expect(quantityProblem('1.125', 'KG')).toBeNull();
    expect(quantityProblem('1.1255', 'KG')).toMatch(/3 decimals/);
    expect(quantityProblem('-1', 'KG')).toMatch(/negative/);
    expect(quantityProblem('0', 'KG')).toMatch(/more than 0/);
    expect(quantityProblem('0', 'PCS', { allowZero: true })).toBeNull();
  });

  it('blocks "." for whole units and "-" for every unit', () => {
    render(
      <>
        <input aria-label="pcs" {...quantityInputProps('PCS')} />
        <input aria-label="kg" {...quantityInputProps('KG')} />
      </>,
    );
    // fireEvent returns false when the key was blocked.
    expect(fireEvent.keyDown(screen.getByLabelText('pcs'), { key: '.' })).toBe(false);
    expect(fireEvent.keyDown(screen.getByLabelText('pcs'), { key: '-' })).toBe(false);
    expect(fireEvent.keyDown(screen.getByLabelText('kg'), { key: '-' })).toBe(false);
    expect(fireEvent.keyDown(screen.getByLabelText('kg'), { key: '.' })).toBe(true);
    expect(screen.getByLabelText('pcs')).toHaveAttribute('step', '1');
  });

  it('offers the standard GST list', () => {
    expect(GST_OPTIONS.map((o) => o.label)).toEqual([
      'Not Applicable', 'GST @ 0%', 'Exempted', 'Non-GST', 'GST @ 0.1%', 'GST @ 0.25%', 'GST @ 1.5%', 'GST @ 3%',
      'GST @ 5%', 'GST @ 6%', 'GST @ 8.9%', 'GST @ 12%', 'GST @ 13.8%', 'GST @ 14%', 'GST @ 18%', 'GST @ 28%', 'GST @ 40%',
    ]);
  });
});

describe('Counter sale', () => {
  const addBolt = async () => {
    show(<SalesDocPage mode="pos_bill" />);
    const tile = await screen.findByRole('button', { name: /Steel Bolt/ });
    expect(tile).toHaveTextContent('5 PCS left');
    fireEvent.click(tile);
  };

  it('bills without GST when there is no GSTIN and lets the server settle the total', async () => {
    await addBolt();
    const qty = screen.getByLabelText('Quantity for Steel Bolt');
    const rate = screen.getByLabelText('Rate for Steel Bolt');
    expect(qty).toHaveValue(1);
    expect(rate).toHaveValue(100);
    expect(qty.compareDocumentPosition(rate)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const labels = screen.getByText('Rate (₹)').parentElement!;
    expect(labels).toHaveTextContent(/^ItemQtyRate \(₹\)$/);
    expect(screen.queryByText(/Default Store/)).not.toBeInTheDocument();
    expect(screen.queryByText('₹118.00')).not.toBeInTheDocument();

    fireEvent.change(qty, { target: { value: '9' } });
    expect(screen.getByText('Only 5 PCS in stock')).toBeInTheDocument();
    fireEvent.change(qty, { target: { value: '2' } });
    expect(screen.getAllByText('₹200.00').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Save bill' }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalled());
    const [url, body] = vi.mocked(apiClient.post).mock.calls[0] as [string, Record<string, any>];
    expect(url).toBe('/sales/invoices');
    expect(body.warehouseId).toBe('w1');
    expect(body.initialPayment).toEqual({ paymentMethod: 'cash' });
    expect(body).not.toHaveProperty('taxInclusive');
  });

  it('adds GST on top of the rate once a GSTIN is saved', async () => {
    gstin = '27ABCDE1234F1Z0';
    await addBolt();
    await waitFor(() => expect(screen.getAllByText('₹118.00').length).toBeGreaterThan(0));
  });
});

describe('Invoice form', () => {
  it('offers Edit only for drafts', async () => {
    show(<InvoicesListPage />);
    expect(await screen.findByRole('link', { name: 'Edit INV-7' })).toHaveAttribute('href', '/sales/invoices/inv1/edit');
    expect(screen.queryByRole('link', { name: 'Edit INV-8' })).not.toBeInTheDocument();
  });

  it('opens a draft prefilled and saves it in place', async () => {
    gstin = '27ABCDE1234F1Z0';
    showDraft();
    expect(await screen.findByRole('heading', { name: 'Edit draft INV-7' })).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity for Steel Bolt')).toHaveValue(2);
    expect(screen.getByLabelText('Discount for Steel Bolt')).toHaveValue(25);
    expect(screen.getByDisplayValue('Handle with care')).toBeInTheDocument();
    expect(screen.getByLabelText('Company')).toBeInTheDocument();
    // 2 x 100 - 25 on the item - 10 on the bill + 10 delivery, exempt from GST
    expect(screen.getAllByText('₹175.00').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /switch to percent/ }));
    fireEvent.change(screen.getByLabelText('Discount for Steel Bolt'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await screen.findByText('Saved');
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
      '/sales/invoices/inv1',
      expect.objectContaining({
        customerId: 'c1',
        warehouseId: 'w1',
        dueDate: '2026-12-20',
        discountAmount: 10,
        shippingCharges: 10,
        finalizeImmediately: false,
        showSignature: false,
        items: [expect.objectContaining({ discountType: 'percent', discountPercent: 10, discountAmount: 0, gstType: 'EXEMPTED' })],
      }),
    );
  });

  it('clears a due date that the invoice date moves past', async () => {
    showDraft();
    const due = await screen.findByLabelText('Due on (optional)');
    expect(due).toHaveAttribute('min', '2026-12-01');
    fireEvent.change(screen.getByLabelText('Invoice date'), { target: { value: '2026-12-25' } });
    expect(due).toHaveValue('');
    expect(due).toHaveAttribute('min', '2026-12-25');
  });

  it('switches GST on after the GSTIN is added from the bill', async () => {
    const user = userEvent.setup();
    show(<CreateInvoicePage />);
    await user.click(await screen.findByRole('button', { name: 'Add business GSTIN' }));
    expect(screen.queryByRole('columnheader', { name: 'GST' })).not.toBeInTheDocument();
    expect(screen.queryByText('CGST')).not.toBeInTheDocument();
    vi.mocked(apiClient.put).mockImplementation(async () => {
      gstin = '27ABCDE1234F1Z0';
      return {};
    });
    await user.type(screen.getByLabelText('Business GSTIN'), '27abcde1234f1z0');
    await user.click(screen.getByRole('button', { name: 'Save GSTIN' }));
    expect(await screen.findByRole('columnheader', { name: 'GST' })).toBeInTheDocument();
    expect(screen.getByText('CGST')).toBeInTheDocument();
    expect(apiClient.put).toHaveBeenCalledWith('/organizations/current', { gstRegistered: true, gstin: '27ABCDE1234F1Z0' });
  });
});

describe('Party and product forms', () => {
  it('asks a counter buyer for name, mobile and email only', async () => {
    show(<QuickAddCustomerModal open variant="pos" onClose={() => undefined} />);
    const form = await screen.findByRole('region', { name: 'New buyer' });
    expect(within(form).getAllByRole('textbox')).toHaveLength(3);
    expect(within(form).queryByText(/Opening balance|Payment terms|GSTIN/i)).not.toBeInTheDocument();
  });

  it('asks an invoice company for its logo, and no form for opening balance or terms', async () => {
    show(<QuickAddCustomerModal open variant="company" onClose={() => undefined} />);
    const form = await screen.findByRole('region', { name: 'New company' });
    expect(form).toHaveTextContent('Company name');
    expect(form).toHaveTextContent(/Logo/);
    expect(form).not.toHaveTextContent(/Opening balance|Payment terms/i);
  });

  it('refuses a product without a selling price', async () => {
    show(<QuickAddProductModal open onClose={() => undefined} initialName="Bolt" />);
    fireEvent.submit((await screen.findByLabelText(/^Selling price/)).closest('form')!);
    expect(await screen.findByText(/Selling price is required/)).toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});

describe('Navigation strip', () => {
  it('shows the pages of the area being worked in, and brings a page from "More" into the row', async () => {
    show(<AreaStrip />, '/digital-signature');
    const strip = await screen.findByRole('navigation', { name: 'Setup pages' });
    await waitFor(() => expect(within(strip).getAllByRole('link', { name: 'Digital signature' })).not.toHaveLength(0));
    for (const link of within(strip).getAllByRole('link', { name: 'Digital signature' })) {
      expect(link).toHaveAttribute('href', '/digital-signature');
      expect(link).toHaveAttribute('aria-current', 'page');
    }
    fireEvent.click(within(strip).getByRole('button', { name: 'More' }));
    const more = within(strip).getByRole('menu', { name: 'More Setup pages' });
    expect(within(more).getByRole('menuitem', { name: /^Numbering/ })).toHaveAttribute('href', '/settings/numbering');
  });
});
