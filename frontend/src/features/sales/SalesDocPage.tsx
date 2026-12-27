import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightCircle,
  Barcode,
  FilePlus2,
  Plus,
  Printer,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  QuickAddCustomerModal,
  QuickAddProductModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCreateParam } from '../../hooks/useCreateParam';
import {
  findSellableItem,
  toSellableItems,
  useSellableItems,
  type SellableItem,
} from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { salesDocPermission } from '../../lib/salesDocAccess';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, PaginatedData, SalesInvoice } from '../../types/api';
import { calcLine, canChargeGst } from '../../utils/billing';
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatSellingPrice,
  hasSellingPrice,
  todayIso,
} from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

export type SalesDocMode =
  | 'pos_bill'
  | 'proforma'
  | 'dispatch_challan'
  | 'export'
  | 'sales_adjustment';

const MODE_CONFIG: Record<
  SalesDocMode,
  {
    title: string;
    subtitle: string;
    docTypeQuery: string;
    createLabel: string;
    emptyText: string;
  }
> = {
  pos_bill: {
    title: 'Counter POS',
    subtitle: 'Fast single-screen retail billing with barcode lookup, instant tender toggle, and receipt print',
    docTypeQuery: 'pos_bill',
    createLabel: 'Complete & Print POS Bill',
    emptyText: 'No Counter POS bills recorded yet.',
  },
  proforma: {
    title: 'Proforma Bills',
    subtitle: 'Pre-tax proforma quotes (no stock or GST impact) with 1-click Tax Invoice conversion',
    docTypeQuery: 'proforma',
    createLabel: 'New Proforma Bill',
    emptyText: 'No Proforma Bills created yet.',
  },
  dispatch_challan: {
    title: 'Dispatch Challans',
    subtitle: 'Track goods dispatched on delivery/approval; deducts stock now and converts to invoice cleanly',
    docTypeQuery: 'dispatch_challan',
    createLabel: 'New Dispatch Challan',
    emptyText: 'No Dispatch Challans recorded yet.',
  },
  export: {
    title: 'Export Billing',
    subtitle: 'Export Tax & Export Proforma billing with foreign currency, LUT/Bond, Port Code & Shipping Bill',
    docTypeQuery: 'export_tax',
    createLabel: 'New Export Bill',
    emptyText: 'No Export Bills created yet.',
  },
  sales_adjustment: {
    title: 'Sales Adjustments',
    subtitle: 'Upward price or tax adjustments linked to existing invoices updating party receivables',
    docTypeQuery: 'sales_adjustment',
    createLabel: 'New Sales Adjustment',
    emptyText: 'No Sales Adjustments posted yet.',
  },
};

interface CartLine {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  gst: GstChoice;
}

export function SalesDocPage({ mode }: { mode: SalesDocMode }) {
  const cfg = MODE_CONFIG[mode];
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const orgCurrency = activeOrg?.currency || 'INR';

  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [exportSubFilter, setExportSubFilter] = useState<'export_tax' | 'export_proforma'>('export_tax');
  const [createOpen, setCreateOpen] = useState(mode === 'pos_bill');

  // Shared form state
  const [customerId, setCustomerId] = useState('');
  const [walkInName, setWalkInName] = useState('Walk-in Customer');
  const [invoiceDate, setInvoiceDate] = useState(todayIso());
  const [posTender, setPosTender] = useState<'cash' | 'upi' | 'card'>('cash');
  const [posSearch, setPosSearch] = useState('');
  const [notes, setNotes] = useState('');

  // Export fields
  const [exportType, setExportType] = useState<'export_tax' | 'export_proforma'>('export_tax');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [exchangeRate, setExchangeRate] = useState('84.50');
  const [lutBondNumber, setLutBondNumber] = useState('');
  const [portCode, setPortCode] = useState('');
  const [shippingBillNumber, setShippingBillNumber] = useState('');
  const [shippingBillDate, setShippingBillDate] = useState('');

  // Adjustment link
  const [parentInvoiceId, setParentInvoiceId] = useState('');

  const [lines, setLines] = useState<CartLine[]>([]);

  const activeDocFilter = mode === 'export' ? exportSubFilter : cfg.docTypeQuery;

  const docsQ = useQuery({
    queryKey: ['sales-docs', mode, exportSubFilter, page, search, activeOrg?.organizationId],
    queryFn: () => {
      const p = new URLSearchParams({
        page: String(page),
        limit: '15',
        docType: activeDocFilter,
      });
      if (search) p.set('search', search);
      return apiClient.get<PaginatedData<SalesInvoice>>(`/sales/invoices?${p.toString()}`);
    },
  });

  const { warehouses, warehouseId, selectedWarehouse, setWarehouseId, addWarehouse } =
    useWarehouseChoice('sell');
  const { items: sellable, isLoading: sellableLoading } = useSellableItems(warehouseId);

  const customersQ = useQuery({
    queryKey: ['customers-doc-builder', activeOrg?.organizationId],
    queryFn: () => apiClient.get<PaginatedData<Customer>>('/customers?limit=100&status=active'),
  });

  const invoicesLookupQ = useQuery({
    queryKey: ['invoices-adj-lookup', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<PaginatedData<SalesInvoice>>('/sales/invoices?limit=50&docType=tax_invoice&status=finalized'),
    enabled: mode === 'sales_adjustment',
  });

  const customersList = mergeCreated(customersQ.data?.items, extraCustomers);

  const canAddCustomer = hasPermission('customers:create');
  const canAddProduct = hasPermission('products:create');
  const canAddWarehouse = hasPermission('warehouses:create');
  const filteredPosProducts = useMemo(() => {
    const q = posSearch.trim().toLowerCase();
    if (!q) return sellable.slice(0, 12);
    return sellable
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)),
      )
      .slice(0, 12);
  }, [sellable, posSearch]);

  const addItemToCart = (item: SellableItem) => {
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.key === item.key);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: String(Number(l.quantity) + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          key: item.key,
          productId: item.productId,
          variantId: item.variantId,
          name: item.name,
          sku: item.sku,
          unit: item.unit,
          quantity: '1',
          unitPrice: hasSellingPrice(item.sellingPrice) ? String(Number(item.sellingPrice)) : '',
          gst: toGstChoice(item),
        },
      ];
    });
  };

  const updateLine = (idx: number, patch: Partial<CartLine>) =>
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));

  const scanCode = async () => {
    const code = posSearch.trim();
    if (!code) return;
    try {
      const item =
        filteredPosProducts.length === 1
          ? filteredPosProducts[0]
          : await findSellableItem(code, warehouseId, sellable);
      addItemToCart(item);
      setPosSearch('');
    } catch (err) {
      showToast('error', 'Product not found', apiErrorMessage(err));
    }
  };

  /** Explains why a cart line cannot be billed as typed, or returns null. */
  const lineProblem = (l: CartLine): string | null => {
    const problem = quantityProblem(l.quantity, l.unit);
    if (problem) return problem;
    const stocked = sellable.find((s) => s.key === l.key);
    if (sellableLoading || !selectedWarehouse) return null;
    if (!stocked) return `Not stocked in ${selectedWarehouse.name}`;
    return Number(l.quantity) > Number(stocked.stock)
      ? `Only ${formatNumber(stocked.stock, 3)} ${l.unit} available`
      : null;
  };

  // Mirrors the server: no GST without a GSTIN, and export bills are zero-rated.
  const gstEnabled = canChargeGst(activeOrg) && mode !== 'export';

  const cartEstimatedTotal = useMemo(() => {
    return lines.reduce(
      (sum, l) =>
        sum + calcLine({ ...l, taxRate: l.gst.taxRate, gstEnabled }).total.toNumber(),
      0,
    );
  }, [lines, gstEnabled]);

  useCreateParam(() => setCreateOpen(true));

  const createMutation = useMutation({
    mutationFn: async () => {
      assertQuantities(lines);
      const targetDocType =
        mode === 'export' ? exportType : (cfg.docTypeQuery as SalesInvoice['docType']);
      const shouldFinalize =
        mode === 'pos_bill' ||
        mode === 'dispatch_challan' ||
        mode === 'sales_adjustment' ||
        mode === 'proforma' ||
        mode === 'export';

      return apiClient.post<{ invoice: SalesInvoice }>('/sales/invoices', {
        docType: targetDocType,
        customerId: customerId || null,
        walkInCustomerName: walkInName || 'Walk-in Customer',
        warehouseId: warehouseId || undefined,
        invoiceDate,
        notes: notes || undefined,
        currencyCode: mode === 'export' ? currencyCode : undefined,
        exchangeRate: mode === 'export' ? Number(exchangeRate) : undefined,
        lutBondNumber: mode === 'export' ? lutBondNumber || undefined : undefined,
        portCode: mode === 'export' ? portCode || undefined : undefined,
        shippingBillNumber: mode === 'export' ? shippingBillNumber || undefined : undefined,
        shippingBillDate: mode === 'export' && shippingBillDate ? shippingBillDate : undefined,
        parentInvoiceId: mode === 'sales_adjustment' && parentInvoiceId ? parentInvoiceId : undefined,
        finalizeImmediately: shouldFinalize,
        initialPayment:
          mode === 'pos_bill' && cartEstimatedTotal > 0
            ? {
                // No amount: the server settles its own total in full.
                paymentMethod: posTender,
              }
            : undefined,
        items: lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice || 0),
          gstType: l.gst.gstType,
          taxRate: Number(l.gst.taxRate),
        })),
        idempotencyKey: `sales-${mode}-${Date.now()}`,
      });
    },
    onSuccess: (res) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `${res.invoice.invoiceNumber} created`);
      setLines([]);
      if (mode !== 'pos_bill') {
        setCreateOpen(false);
      } else {
        navigate(`/sales/invoices/${res.invoice.id}`);
      }
    },
    onError: (err) => {
      showToast('error', 'Failed', apiErrorMessage(err));
    },
  });

  const convertMutation = useMutation({
    mutationFn: (id: string) => apiClient.post<{ invoice: SalesInvoice }>(`/sales/invoices/${id}/convert`, {}),
    onSuccess: (res) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `Converted to ${res.invoice.invoiceNumber}`);
      navigate(`/sales/invoices/${res.invoice.id}`);
    },
    onError: (err) => {
      showToast('error', 'Conversion failed', apiErrorMessage(err));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.post('/trash/delete', { entityType: 'sales_invoice', entityId: id }),
    onSuccess: () => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', 'Moved to Trash & Recovery');
    },
    onError: (err) => {
      showToast('error', 'Delete failed', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<SalesInvoice>[] = [
    {
      key: 'invoiceNumber',
      header: 'Doc #',
      render: (d) => (
        <Link to={`/sales/invoices/${d.id}`} className="font-semibold text-brand hover:underline">
          {d.invoiceNumber}
        </Link>
      ),
    },
    { key: 'invoiceDate', header: 'Date', render: (d) => formatDate(d.invoiceDate) },
    { key: 'customerNameSnapshot', header: 'Customer / Party', render: (d) => d.customerNameSnapshot },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <StatusBadge status={d.status} />,
    },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (d) => (
        <span className="font-medium">
          {formatCurrency(d.grandTotal, d.currencyCode || orgCurrency)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center gap-1.5">
          <Link
            to={`/sales/invoices/${d.id}`}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-line hover:bg-surface-subtle text-ink"
          >
            <Printer className="h-3.5 w-3.5" />
            View / Print
          </Link>
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="INVOICE"
            documentId={d.id}
            documentNumber={d.invoiceNumber}
            documentLabel={
              mode === 'proforma'
                ? 'Proforma Bill'
                : mode === 'pos_bill'
                  ? 'POS Receipt'
                  : mode === 'dispatch_challan'
                    ? 'Dispatch Challan'
                    : 'Invoice'
            }
            customerName={d.customerNameSnapshot}
            customerPhone={d.customerPhoneSnapshot}
            totalAmount={d.grandTotal}
            balanceDue={d.balanceDue}
            currency={d.currencyCode || orgCurrency}
          />
          {(mode === 'proforma' || mode === 'dispatch_challan' || mode === 'export') &&
            d.status !== 'converted' &&
            d.docType !== 'export_tax' &&
            hasPermission('invoices:create') && (
              <Button
                size="sm"
                onClick={() => convertMutation.mutate(d.id)}
                isLoading={convertMutation.isPending}
              >
                <ArrowRightCircle className="h-3.5 w-3.5" />
                Convert to Invoice
              </Button>
            )}
          {hasPermission(salesDocPermission(d.docType, 'delete')) && (
            <button
              type="button"
              onClick={() => deleteMutation.mutate(d.id)}
              title="Move to Trash"
              className="p-1.5 rounded text-ink-secondary hover:text-red-600 hover:bg-surface-subtle"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={cfg.title}
        subtitle={cfg.subtitle}
        actions={
          mode !== 'pos_bill' &&
          hasPermission(salesDocPermission(cfg.docTypeQuery, 'create')) && (
            <Button onClick={() => setCreateOpen(true)}>
              <FilePlus2 className="h-4 w-4" />
              {cfg.createLabel}
            </Button>
          )
        }
      />

      {mode === 'pos_bill' && hasPermission('pos:create') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Quick Product Picker */}
          <Card className="lg:col-span-7 p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Barcode className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={posSearch}
                  onChange={(e) => setPosSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void scanCode();
                  }}
                  placeholder="Scan barcode or search product / SKU..."
                  className="w-full h-10 pl-9 pr-3 text-sm rounded-md border border-line bg-surface text-ink"
                />
              </div>
              <Select
                size="sm"
                searchable={false}
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                aria-label="POS Warehouse"
                addNewLabel="Add New Warehouse"
                onAddNew={
                  canAddWarehouse
                    ? (q) => {
                        setWhInitialName(q);
                        setWhQuickOpen(true);
                      }
                    : undefined
                }
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {warehouseLabel(w)}
                  </option>
                ))}
              </Select>
              {canAddProduct && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setProdInitialName(posSearch.trim());
                    setProdQuickOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {posSearch.trim() ? `Add "${posSearch.trim()}"` : 'Add Product'}
                </Button>
              )}
            </div>

            {filteredPosProducts.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-line rounded-lg space-y-2">
                <p className="text-xs text-ink-secondary">
                  {sellableLoading
                    ? 'Loading products...'
                    : posSearch.trim()
                      ? `No products in ${selectedWarehouse?.name ?? 'this warehouse'} match "${posSearch.trim()}".`
                      : `No products are stocked in ${selectedWarehouse?.name ?? 'this warehouse'} yet.`}
                </p>
                {canAddProduct && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setProdInitialName(posSearch.trim());
                      setProdQuickOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {posSearch.trim()
                      ? `Add "${posSearch.trim()}" as new product`
                      : 'Add New Product'}
                  </Button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredPosProducts.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => addItemToCart(p)}
                    className="text-left p-3 rounded-lg border border-line bg-surface hover:border-brand hover:bg-surface-subtle transition-colors"
                  >
                    <div className="font-medium text-sm text-ink truncate">{p.name}</div>
                    <div className="text-xs text-ink-secondary">{p.sku}</div>
                    <div className="mt-1.5 flex items-center justify-between text-xs font-semibold text-brand">
                      <span>{formatSellingPrice(p.sellingPrice, orgCurrency)}</span>
                      <Badge variant="neutral">
                        Stock: {formatNumber(p.stock, 3)} {p.unit}
                      </Badge>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Card>

          {/* Right Cart & Payment */}
          <Card className="lg:col-span-5 p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                  <ShoppingCart className="h-4 w-4 text-brand" />
                  Current Counter Cart ({lines.length})
                </h2>
                {lines.length > 0 && (
                  <button type="button" onClick={() => setLines([])} className="text-xs text-red-600 hover:underline">
                    Clear Cart
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Select
                  label="Buyer (Optional)"
                  size="sm"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  addNewLabel="Add New Buyer"
                  onAddNew={
                    canAddCustomer
                      ? (q) => {
                          setCustInitialName(q);
                          setCustQuickOpen(true);
                        }
                      : undefined
                  }
                >
                  <option value="">Walk-in Customer</option>
                  {customersList.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
                {!customerId && (
                  <Input
                    label="Walk-in Name"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                  />
                )}
              </div>

              {lines.length > 0 && (
                <div className="flex items-center gap-2 text-[11px] font-semibold text-ink-secondary border-b border-line pb-1.5">
                  <span className="flex-1">Item</span>
                  <span className="w-16 text-right">Qty</span>
                  <span className="w-24 text-right">Rate (₹)</span>
                  <span className="w-[22px]" />
                </div>
              )}
              <div className="divide-y divide-line max-h-60 overflow-y-auto">
                {lines.length === 0 ? (
                  <p className="text-xs text-ink-secondary py-6 text-center">
                    Click products on the left or scan a barcode to add items.
                  </p>
                ) : (
                  lines.map((l, idx) => {
                    const problem = lineProblem(l);
                    return (
                      <div key={l.key} className="py-2 flex items-center gap-2 text-xs">
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-ink truncate">{l.name}</div>
                          {problem ? (
                            <div className="text-[11px] text-status-errorText">{problem}</div>
                          ) : (
                            <div className="text-[11px] text-ink-muted">
                              {l.sku} · {l.unit}
                            </div>
                          )}
                        </div>
                        <input
                          {...quantityInputProps(l.unit)}
                          aria-label={`Quantity for ${l.name}`}
                          value={l.quantity}
                          onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                          className="w-16 h-8 px-2 rounded border border-line bg-surface text-ink text-right"
                        />
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Rate"
                          aria-label={`Rate for ${l.name}`}
                          value={l.unitPrice}
                          onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                          className="w-24 h-8 px-2 rounded border border-line bg-surface text-ink text-right"
                        />
                        <button
                          type="button"
                          aria-label={`Remove ${l.name}`}
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-ink-muted hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="space-y-3 border-t border-line pt-3">
              <div className="flex items-center justify-between text-base font-semibold text-ink">
                <span>Payable Total</span>
                <span>{formatCurrency(cartEstimatedTotal, orgCurrency)}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['cash', 'upi', 'card'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setPosTender(t)}
                    className={`h-9 rounded-md border text-xs font-semibold uppercase transition-colors ${
                      posTender === t
                        ? 'bg-brand text-white border-brand'
                        : 'bg-surface border-line text-ink hover:bg-surface-subtle'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <Button
                className="w-full"
                disabled={lines.length === 0}
                isLoading={createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                {cfg.createLabel}
              </Button>
            </div>
          </Card>
        </div>
      )}

      <DataTable
        columns={columns}
        data={docsQ.data?.items ?? []}
        rowKey={(d) => d.id}
        isLoading={docsQ.isLoading}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search document # or party..."
        pagination={docsQ.data?.pagination}
        onPageChange={setPage}
        emptyMessage={cfg.emptyText}
        filters={
          mode === 'export' ? (
            <div className="w-48">
              <Select
                size="sm"
                searchable={false}
                value={exportSubFilter}
                onChange={(e) => setExportSubFilter(e.target.value as 'export_tax' | 'export_proforma')}
              >
                <option value="export_tax">Export Tax Bills</option>
                <option value="export_proforma">Export Proforma</option>
              </Select>
            </div>
          ) : undefined
        }
      />

      {mode !== 'pos_bill' && (
          <Modal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          title={cfg.createLabel}
          maxWidth="max-w-3xl"
        >
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                addNewLabel="Add New Customer"
                onAddNew={
                  canAddCustomer
                    ? (q) => {
                        setCustInitialName(q);
                        setCustQuickOpen(true);
                      }
                    : undefined
                }
              >
                <option value="">Walk-in / Manual Party</option>
                {customersList.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              {!customerId && (
                <Input label="Party Name" value={walkInName} onChange={(e) => setWalkInName(e.target.value)} />
              )}
              <Input label="Document Date" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              <Select
                label="Warehouse"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                addNewLabel="Add New Warehouse"
                onAddNew={
                  canAddWarehouse
                    ? (q) => {
                        setWhInitialName(q);
                        setWhQuickOpen(true);
                      }
                    : undefined
                }
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {warehouseLabel(w)}
                  </option>
                ))}
              </Select>
            </div>

            {mode === 'export' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-surface-subtle border border-line">
                <Select
                  label="Export Bill Type"
                  value={exportType}
                  onChange={(e) => setExportType(e.target.value as 'export_tax' | 'export_proforma')}
                >
                  <option value="export_tax">Export Tax Bill</option>
                  <option value="export_proforma">Export Proforma</option>
                </Select>
                <Select label="Currency" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="INR">INR (₹)</option>
                </Select>
                <Input label="Exchange Rate" type="number" step="0.01" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} />
                <Input label="LUT / Bond Number" value={lutBondNumber} onChange={(e) => setLutBondNumber(e.target.value)} />
                <Input label="Port Code" value={portCode} onChange={(e) => setPortCode(e.target.value)} />
                <Input label="Shipping Bill No." value={shippingBillNumber} onChange={(e) => setShippingBillNumber(e.target.value)} />
                <Input label="Shipping Bill Date" type="date" value={shippingBillDate} onChange={(e) => setShippingBillDate(e.target.value)} />
              </div>
            )}

            {mode === 'sales_adjustment' && (
              <Select
                label="Link to Existing Sales Invoice"
                value={parentInvoiceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setParentInvoiceId(id);
                  const found = (invoicesLookupQ.data?.items ?? []).find((x) => x.id === id);
                  if (found?.customerId) setCustomerId(found.customerId);
                }}
              >
                <option value="">Select Invoice to Adjust...</option>
                {(invoicesLookupQ.data?.items ?? []).map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} · {inv.customerNameSnapshot} ({formatCurrency(inv.grandTotal, orgCurrency)})
                  </option>
                ))}
              </Select>
            )}

            {/* Shared Line Builder */}
            <div className="space-y-2 border-t border-line pt-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink">Line Items</span>
                <Select
                  size="sm"
                  value=""
                  onChange={(e) => {
                    const item = sellable.find((x) => x.key === e.target.value);
                    if (item) addItemToCart(item);
                  }}
                  addNewLabel="Add New Product"
                  onAddNew={
                    canAddProduct
                      ? (q) => {
                          setProdInitialName(q);
                          setProdQuickOpen(true);
                        }
                      : undefined
                  }
                >
                  <option value="">+ Add Product...</option>
                  {sellable.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name} ({p.sku}) | Stock: {formatNumber(p.stock, 3)} {p.unit}
                    </option>
                  ))}
                </Select>
              </div>
              {lines.length > 0 && (
                <div className="grid grid-cols-12 gap-2 text-xs font-semibold text-ink-secondary">
                  <span className="col-span-4">Item</span>
                  <span className="col-span-2">Qty</span>
                  <span className="col-span-2">Rate</span>
                  <span className="col-span-3">GST %</span>
                </div>
              )}
              {lines.map((l, idx) => {
                const problem = quantityProblem(l.quantity, l.unit);
                return (
                  <div key={l.key} className="grid grid-cols-12 gap-2 items-center text-xs">
                    <div className="col-span-4 min-w-0">
                      <div className="font-medium text-ink truncate">{l.name}</div>
                      {problem && <div className="text-[11px] text-status-errorText">{problem}</div>}
                    </div>
                    <div className="col-span-2">
                      <input
                        {...quantityInputProps(l.unit)}
                        aria-label={`Quantity for ${l.name}`}
                        value={l.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        className="w-full h-9 px-2 rounded border border-line bg-surface text-ink"
                      />
                    </div>
                    <div className="col-span-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Enter rate"
                        aria-label={`Rate for ${l.name}`}
                        value={l.unitPrice}
                        onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                        className="w-full h-9 px-2 rounded border border-line bg-surface text-ink"
                      />
                    </div>
                    <div className="col-span-3">
                      <GstSelect
                        size="sm"
                        aria-label={`GST for ${l.name}`}
                        disabled={!gstEnabled}
                        value={l.gst}
                        onChange={(gst) => updateLine(idx, { gst })}
                      />
                    </div>
                    <div className="col-span-1 text-right">
                      <button
                        type="button"
                        aria-label={`Remove ${l.name}`}
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-ink-muted hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <Input label="Notes / Remarks" value={notes} onChange={(e) => setNotes(e.target.value)} />

            <div className="flex items-center justify-between pt-3 border-t border-line">
              <div className="text-sm font-semibold text-ink">
                Total: {formatCurrency(cartEstimatedTotal, mode === 'export' ? currencyCode : orgCurrency)}
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button
                  disabled={lines.length === 0}
                  isLoading={createMutation.isPending}
                  onClick={() => createMutation.mutate()}
                >
                  Save Document
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        variant={mode === 'pos_bill' ? 'pos' : 'customer'}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          setCustomerId(cust.id);
        }}
      />
      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitialName}
        onCreated={addWarehouse}
      />
      <QuickAddProductModal
        open={prodQuickOpen}
        onClose={() => setProdQuickOpen(false)}
        initialName={prodInitialName}
        onCreated={(prod) => {
          toSellableItems(prod).forEach(addItemToCart);
          setPosSearch('');
        }}
      />
    </div>
  );
}
