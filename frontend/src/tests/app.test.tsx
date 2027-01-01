import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRouter } from '../app/AppRouter';
import { Badge } from '../components/ui/Badge';
import { StatusBadge } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { Select } from '../components/ui/Select';
import { ReportsPage } from '../features/reports/ReportsPage';
import { FinancialStatementsPage } from '../features/reports/FinancialStatementsPage';
import { SuperAdminPage } from '../features/admin/SuperAdminPage';
import { QuickAddProductModal } from '../components/quick-add';
import { WhatsAppShareButton } from '../components/WhatsAppShareButton';
import { WORK_AREAS } from '../config/appNavigation';
import { matchesEntityQueryKey } from '../lib/queryKeys';
import { resolveSyncTargets, syncEntity } from '../lib/syncCache';
import { formatSellingPrice, hasSellingPrice } from '../utils/format';
import {
  buildWhatsAppDocumentMessage,
  buildWhatsAppShareUrl,
  isMobileDevice,
  normalizeWhatsAppPhone,
} from '../utils/whatsapp';
import { SalesDocPage } from '../features/sales/SalesDocPage';
import { JournalVouchersPage } from '../features/books/BooksWorkspacePages';
import { ImportWizardPage } from '../features/settings/ImportWizardPage';
import { TrashRecoveryPage } from '../features/settings/UtilitiesPages';
import { ThemeProvider, useTheme } from '../providers/ThemeProvider';
import { ToastProvider } from '../providers/ToastProvider';

// Mock apiClient so tests don't make real network requests
vi.mock('../services/apiClient', async () => {
  const actual = await vi.importActual<typeof import('../services/apiClient')>('../services/apiClient');
  return {
    ...actual,
    apiClient: {
      get: vi.fn().mockRejectedValue(new actual.ApiClientError(401, 'UNAUTHORIZED', 'Auth required')),
      post: vi.fn().mockResolvedValue({ requiresOnboarding: false }),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    },
  };
});

import { AuthProvider } from '../providers/AuthProvider';

function renderAtRoute(route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>
        <ToastProvider>
          <AuthProvider>
            <ThemeProvider>
              <AppRouter />
            </ThemeProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function ThemeToggleHarness() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme-state">{`${theme}:${resolvedTheme}`}</span>
      <button type="button" onClick={() => setTheme('dark')}>
        Switch Dark
      </button>
      <button type="button" onClick={() => setTheme('light')}>
        Switch Light
      </button>
    </div>
  );
}

describe('LedgerFlow Frontend Foundation & Error Pages', () => {
  it('renders dedicated 401, 403, 404, 500, 503, maintenance, and offline pages', () => {
    const routes: Array<[string, RegExp]> = [
      ['/401', /Log in to open this page/i],
      ['/403', /This page is not open to you/i],
      ['/404', /There is nothing at this address/i],
      ['/500', /That did not work/i],
      ['/503', /LedgerFlow is not answering/i],
      ['/maintenance', /We are working on LedgerFlow/i],
      ['/offline', /You have no internet/i],
    ];

    for (const [route, heading] of routes) {
      const { unmount } = renderAtRoute(route);
      expect(screen.getByText(heading)).toBeInTheDocument();
      unmount();
    }
  });

  it('validates email login form inputs inline before submission', async () => {
    const user = userEvent.setup();
    renderAtRoute('/login/email');

    const submitBtn = await screen.findByRole('button', { name: 'Log in' });
    await user.click(submitBtn);

    expect(await screen.findByText(/Enter your email address or Employee ID/i)).toBeInTheDocument();
    expect(await screen.findByText(/Password is required/i)).toBeInTheDocument();
  });

  it('redirects unauthenticated users from protected /dashboard to /login', async () => {
    renderAtRoute('/dashboard');
    expect(await screen.findByRole('heading', { name: /Log in or start free/i })).toBeInTheDocument();
  });

  it('gives the Super Admin a login of its own', async () => {
    renderAtRoute('/admin');
    expect(await screen.findByRole('heading', { name: 'Super Admin' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Admin ID/)).toBeInTheDocument();
    expect(screen.queryByText(/mobile number/i)).not.toBeInTheDocument();
  });

  it('sends the retired /verify-email and /register pages to the mobile login', async () => {
    for (const route of ['/verify-email', '/register']) {
      const { unmount } = renderAtRoute(route);
      expect(await screen.findByRole('heading', { name: /Log in or start free/i })).toBeInTheDocument();
      unmount();
    }
  });

  it('renders DataTable empty state and rows properly', () => {
    const { rerender } = render(
      <DataTable
        columns={[{ key: 'name', header: 'Name', render: (r: { id: string; name: string }) => r.name }]}
        data={[]}
        rowKey={(r) => r.id}
        emptyTitle="Nothing here"
      />,
    );
    expect(screen.getByText('Nothing here')).toBeInTheDocument();

    rerender(
      <DataTable
        columns={[{ key: 'name', header: 'Name', render: (r: { id: string; name: string }) => r.name }]}
        data={[{ id: '1', name: 'Basmati Rice' }]}
        rowKey={(r) => r.id}
      />,
    );
    expect(screen.getByText('Basmati Rice')).toBeInTheDocument();
  });

  it('toggles Light and Dark themes on documentElement and persists to localStorage', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    localStorage.removeItem('ledgerflow_theme');
    document.documentElement.classList.remove('dark');

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <ThemeProvider>
                <ThemeToggleHarness />
              </ThemeProvider>
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: /Switch Dark/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem('ledgerflow_theme')).toBe('dark');
    expect(screen.getByTestId('theme-state')).toHaveTextContent('dark:dark');

    await user.click(screen.getByRole('button', { name: /Switch Light/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem('ledgerflow_theme')).toBe('light');
  });

  it('renders badges, the list of reports and the import page', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <Badge variant="danger">Expired</Badge>
              <StatusBadge status="in_transit" />
              <ReportsPage />
              <ImportWizardPage />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText('in transit')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'GST summary' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Profit and loss' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Not selling' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Import data' })).toBeInTheDocument();
    // Starts empty, so sample rows can never be saved by mistake
    expect(screen.getByLabelText(/^What the file says/)).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Check the lines' })).toBeDisabled();
  });

  it('toggles password visibility cleanly on Input type="password"', async () => {
    const user = userEvent.setup();
    render(<Input label="Password" type="password" defaultValue="Secret123!" />);

    const input = screen.getByLabelText('Password') as HTMLInputElement;
    expect(input.type).toBe('password');

    await user.click(screen.getByRole('button', { name: /Show password/i }));
    expect(input.type).toBe('text');

    await user.click(screen.getByRole('button', { name: /Hide password/i }));
    expect(input.type).toBe('password');
  });

  it('renders custom Select combobox, opens listbox, and updates value via mouse & keyboard', async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();
    render(
      <Select label="Role" defaultValue="cashier" onChange={handleChange}>
        <option value="cashier">Cashier</option>
        <option value="stock_manager">Stock Manager</option>
        <option value="accountant">Accountant</option>
      </Select>,
    );

    const trigger = screen.getByRole('combobox', { name: 'Role' });
    expect(trigger).toHaveTextContent('Cashier');

    await user.click(trigger);
    const listbox = screen.getByRole('listbox');
    expect(listbox).toBeInTheDocument();

    await user.click(screen.getByRole('option', { name: 'Stock Manager' }));
    expect(trigger).toHaveTextContent('Stock Manager');
    expect(handleChange).toHaveBeenCalled();
  });

  it('renders the public home page with its bill, menu and questions', async () => {
    window.scrollTo = vi.fn();
    const user = userEvent.setup();
    renderAtRoute('/');

    expect(await screen.findByRole('heading', { level: 1, name: /Write the bill once/ })).toBeInTheDocument();
    // Every page is in the bar itself on phones too, so there is no menu to open
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/why-ledgerflow',
      '/features',
      '/industries',
      '/pricing',
    ]);
    expect(screen.getAllByRole('link', { name: 'Start free' })[0]).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Partner with us' })).toHaveAttribute('href', '/partners');

    await user.click(screen.getByText('Do I need a password?'));
    expect(screen.getByText(/log in with a mobile number and a one-time password/)).toBeInTheDocument();
  });

  it('lists every page of the app on the features page', async () => {
    window.scrollTo = vi.fn();
    renderAtRoute('/features');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    for (const link of WORK_AREAS.flatMap((a) => a.links)) {
      expect(screen.getAllByText(link.label).length, link.label).toBeGreaterThan(0);
    }
  });

  it('renders Modal via document.body Portal at z-[100] and manages body scroll lock cleanly', () => {
    const { container, rerender } = render(
      <Modal open={true} onClose={vi.fn()} title="Employee Profile">
        <p>Ravi Kumar details</p>
      </Modal>,
    );

    // Must render inside document.body via Portal, NOT inside the inline component container
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Employee Profile' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.parentElement?.className).toContain('z-[100]');
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(document.body.style.overflow).toBe('hidden');

    rerender(
      <Modal open={false} onClose={vi.fn()} title="Employee Profile">
        <p>Ravi Kumar details</p>
      </Modal>,
    );
    expect(document.body.style.overflow).toBe('');
  });

  it('renders Partner With Us page and validates inquiry form fields', async () => {
    window.scrollTo = vi.fn();
    const user = userEvent.setup();
    renderAtRoute('/partners');

    expect(await screen.findByRole('heading', { name: 'Partner with LedgerFlow' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send enquiry' }));
    expect(await screen.findByText(/Enter your full name/i)).toBeInTheDocument();
  });

  it('renders the counter sale, journal vouchers, financial statements and trash pages', () => {
    const wrap = (node: React.ReactNode) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <ToastProvider>
              <AuthProvider>
                <ThemeProvider>{node}</ThemeProvider>
              </AuthProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };

    const pos = wrap(<SalesDocPage mode="pos_bill" />);
    expect(pos.getByRole('heading', { name: 'Counter sale' })).toBeInTheDocument();
    pos.unmount();

    const jv = wrap(<JournalVouchersPage />);
    expect(jv.getByRole('heading', { name: /Journal Vouchers/i })).toBeInTheDocument();
    jv.unmount();

    const fs = wrap(<FinancialStatementsPage />);
    expect(fs.getByRole('heading', { name: /Financial Statements/i })).toBeInTheDocument();
    fs.unmount();

    const tr = wrap(<TrashRecoveryPage />);
    expect(tr.getByRole('heading', { name: 'Trash' })).toBeInTheDocument();
    tr.unmount();
  });

  it('renders the charts and the platform profit page', () => {
    const wrap = (node: React.ReactNode) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <ToastProvider>
              <AuthProvider>
                <ThemeProvider>{node}</ThemeProvider>
              </AuthProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };

    const rep = wrap(<ReportsPage initialTab="visual" />);
    expect(rep.getByText('What to do next')).toBeInTheDocument();
    expect(rep.getByText('Sales, expenses and profit')).toBeInTheDocument();
    rep.unmount();

    const adm = wrap(<SuperAdminPage section="profit-share" />);
    expect(adm.getByRole('heading', { name: 'Profits' })).toBeInTheDocument();
    expect(adm.getByText('All businesses, highest profit first')).toBeInTheDocument();
    adm.unmount();
  });

  it('supports Select inline + Add New action with search pre-fill and optional selling price formatting', async () => {
    const user = userEvent.setup();
    const onAddNew = vi.fn();

    expect(hasSellingPrice(null)).toBe(false);
    expect(hasSellingPrice('')).toBe(false);
    expect(hasSellingPrice('0')).toBe(true);
    expect(formatSellingPrice(null)).toBe('Set at billing');

    render(
      <Select
        label="Customer"
        value=""
        onChange={() => undefined}
        addNewLabel="New customer"
        onAddNew={onAddNew}
      >
        <option value="">Walk-in Customer</option>
        <option value="c1">Existing Traders</option>
      </Select>,
    );

    const trigger = screen.getByRole('combobox');
    await user.click(trigger);

    const searchBox = screen.getByPlaceholderText('Type to search');
    await user.type(searchBox, 'Mahavir Traders');

    const dynamicAddBtn = screen.getByRole('button', {
      name: /Add "Mahavir Traders" as new customer/i,
    });
    expect(dynamicAddBtn).toBeInTheDocument();

    fireEvent.mouseDown(dynamicAddBtn);
    expect(onAddNew).toHaveBeenCalledWith('Mahavir Traders');
  });

  it('asks for the selling price of a new product, and keeps the purchase price optional', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <QuickAddProductModal
                open
                onClose={() => undefined}
                initialName="Tata Salt 1kg"
              />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByDisplayValue('Tata Salt 1kg')).toBeInTheDocument();
    expect(screen.getByLabelText('Selling price*')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More details' }));
    expect(screen.getByLabelText('Purchase price (optional)')).toBeInTheDocument();
  });

  it('normalizes Indian WhatsApp numbers, builds device-aware share URLs, and handles missing phone fallback', async () => {
    const user = userEvent.setup();

    expect(normalizeWhatsAppPhone('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('09876543210')).toBe('919876543210');
    expect(normalizeWhatsAppPhone('9876543210')).toBe('919876543210');

    expect(isMobileDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(true);
    expect(isMobileDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false);

    const msgWithDue = buildWhatsAppDocumentMessage({
      customerName: 'Apex Traders',
      documentLabel: 'Invoice',
      documentNumber: 'INV-2026-001',
      businessName: 'Hardware Shop',
      totalAmount: 1500,
      balanceDue: 500,
      shareUrl: 'https://ledgerflow2026.netlify.app/share/abc123',
    });
    expect(msgWithDue).toContain('Hello Apex Traders,');
    expect(msgWithDue).toContain('Here is your invoice INV-2026-001 from *Hardware Shop*.');
    expect(msgWithDue).toContain('Still to pay: ₹500.00');
    expect(msgWithDue).toContain('https://ledgerflow2026.netlify.app/share/abc123');

    const msgPaid = buildWhatsAppDocumentMessage({
      customerName: 'Apex Traders',
      documentLabel: 'Quotation',
      documentNumber: 'QT-001',
      businessName: 'Hardware Shop',
      totalAmount: 1500,
      balanceDue: 0,
      shareUrl: 'https://ledgerflow2026.netlify.app/share/abc123',
    });
    expect(msgPaid).not.toContain('Still to pay');

    expect(
      buildWhatsAppShareUrl(
        '9876543210',
        'Hi',
        'web',
        'Mozilla/5.0 (Linux; Android 14)',
      ),
    ).toBe('https://wa.me/919876543210?text=Hi');
    expect(
      buildWhatsAppShareUrl(
        '9876543210',
        'Hi',
        'web',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      ),
    ).toBe('https://web.whatsapp.com/send?phone=919876543210&text=Hi');
    expect(
      buildWhatsAppShareUrl(
        '9876543210',
        'Hi',
        'app',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      ),
    ).toBe('https://wa.me/919876543210?text=Hi');

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ToastProvider>
            <AuthProvider>
              <WhatsAppShareButton
                documentType="INVOICE"
                documentId="00000000-0000-0000-0000-000000000001"
                documentNumber="INV-2026-001"
                customerName="Walk-in Customer"
                customerPhone={null}
                totalAmount={1500}
              />
            </AuthProvider>
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Send invoice INV-2026-001 on WhatsApp' }));
    expect(await screen.findByLabelText(/^WhatsApp number/)).toBeInTheDocument();
  });

  it('resolves dependent sync targets and invalidates both standardized and selector query keys', () => {
    const invoiceTargets = resolveSyncTargets('invoices');
    expect(invoiceTargets).toContain('invoices');
    expect(invoiceTargets).toContain('products');
    expect(invoiceTargets).toContain('customers');
    expect(invoiceTargets).toContain('dashboard');
    expect(invoiceTargets).toContain('reports');

    expect(matchesEntityQueryKey(['products', 'org-1', {}], 'products')).toBe(true);
    expect(matchesEntityQueryKey(['products-billing', 'org-1'], 'products')).toBe(true);
    expect(matchesEntityQueryKey(['sales-invoices', 'org-1'], 'invoices')).toBe(true);
    expect(matchesEntityQueryKey(['dashboard-summary', 'org-1'], 'dashboard')).toBe(true);

    const qc = new QueryClient();
    const invSpy = vi.spyOn(qc, 'invalidateQueries');
    syncEntity(qc, 'products', { broadcast: false, businessId: 'org-1' });
    expect(invSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        refetchType: 'all',
      }),
    );
  });
});
