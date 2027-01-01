import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  QuickAddCustomerModal,
  QuickAddProductModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge, Sums } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { AccountChoice } from '../../components/PaymentFields';
import { Choice } from '../../components/ui/Tabs';
import { UnitChoice } from '../../components/UnitChoice';
import { useRateCheck } from '../../components/useRateCheck';
import { useCustomerRates } from '../../hooks/useCustomerRates';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCreateParam } from '../../hooks/useCreateParam';
import {
  findSellableItem,
  matchCode,
  stockShortage,
  toSellableItems,
  useSellableItems,
  type SellableItem,
} from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { salesDocPermission } from '../../lib/salesDocAccess';
import { salesDocName, salesDocStatus } from '../../lib/salesDocs';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, PaginatedData, SalesInvoice } from '../../types/api';
import { calcLine, canChargeGst } from '../../utils/billing';
import {
  formatCurrency,
  formatDate,
  formatSellingPrice,
  todayIso,
} from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { stockText } from '../../utils/stockUnits';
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
    emptyTitle: string;
    emptyText: string;
  }
> = {
  pos_bill: {
    title: 'Counter sale',
    subtitle: 'Tap or scan the items, take the payment, save the bill.',
    docTypeQuery: 'pos_bill',
    createLabel: 'Save bill',
    emptyTitle: 'No counter bills yet',
    emptyText: 'Every bill made at the counter is listed here.',
  },
  proforma: {
    title: 'Proforma invoices',
    subtitle: 'An advance bill for the customer. Stock and GST are not touched until you turn it into an invoice.',
    docTypeQuery: 'proforma',
    createLabel: 'New proforma invoice',
    emptyTitle: 'No proforma invoices yet',
    emptyText: 'Make one when a customer wants to see the bill before they pay.',
  },
  dispatch_challan: {
    title: 'Delivery challans',
    subtitle: 'Send goods now and bill later. Stock goes down today; turn the challan into an invoice when you are ready.',
    docTypeQuery: 'dispatch_challan',
    createLabel: 'New delivery challan',
    emptyTitle: 'No delivery challans yet',
    emptyText: 'Make one when goods have to leave before the bill is ready.',
  },
  export: {
    title: 'Export invoices',
    subtitle: 'Bills in another currency, with LUT, port code and shipping bill details.',
    docTypeQuery: 'export_tax',
    createLabel: 'New export invoice',
    emptyTitle: 'Nothing here yet',
    emptyText: 'Make an export invoice when you sell to a customer in another country.',
  },
  sales_adjustment: {
    title: 'Sales adjustments',
    subtitle: 'Add to the amount of a bill you have already made. The customer then owes the extra.',
    docTypeQuery: 'sales_adjustment',
    createLabel: 'New sales adjustment',
    emptyTitle: 'No sales adjustments yet',
    emptyText: 'Make one when a finished bill was too low.',
  },
};

/** Product tiles shown at first, and added by every press of "Show more". */
const TILES = 12;

interface CartLine {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  sku: string;
  unit: string;
  /** Sold in single pieces out of a full unit. */
  loose: boolean;
  quantity: string;
  unitPrice: string;
  gst: GstChoice;
}

/**
 * Counter sale, proforma, delivery challan, export bill and adjustment. They share one page, and the mode sets
 * what differs.
 */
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
  const [deleting, setDeleting] = useState<SalesInvoice | null>(null);

  // Shared form state
  const [customerId, setCustomerId] = useState('');
  const [walkInName, setWalkInName] = useState('Walk-in customer');
  const [invoiceDate, setInvoiceDate] = useState(todayIso());
  const [posTender, setPosTender] = useState<'cash' | 'upi' | 'card'>('cash');
  const [posAccount, setPosAccount] = useState('');
  const [posSearch, setPosSearch] = useState('');
  const [tileCount, setTileCount] = useState(TILES);
  const [notes, setNotes] = useState('');

  // Export fields
  const [exportType, setExportType] = useState<'export_tax' | 'export_proforma'>('export_tax');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [exchangeRate, setExchangeRate] = useState('');
  const [lutBondNumber, setLutBondNumber] = useState('');
  const [portCode, setPortCode] = useState('');
  const [shippingBillNumber, setShippingBillNumber] = useState('');
  const [shippingBillDate, setShippingBillDate] = useState('');

  // Adjustment link
  const [parentInvoiceId, setParentInvoiceId] = useState('');
  const [askLut, setAskLut] = useState(false);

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

  const rateOf = useCustomerRates(
    customerId,
    useCallback(
      (newRate) =>
        setLines((prev) =>
          prev.map((l) => {
            const item = sellable.find((s) => s.key === l.key);
            return item ? { ...l, unitPrice: newRate(item, l.loose, l.unitPrice) } : l;
          }),
        ),
      [sellable],
    ),
  );
  const { checkRates, freeItemsDialog } = useRateCheck();

  const customersQ = useQuery({
    queryKey: ['customers-doc-builder', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
  });

  const invoicesLookupQ = useQuery({
    queryKey: ['invoices-adj-lookup', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.getAll<SalesInvoice>('/sales/invoices?docType=tax_invoice'),
    enabled: mode === 'sales_adjustment',
  });

  const finishedInvoices = (invoicesLookupQ.data?.items ?? []).filter((i) =>
    ['finalized', 'partially_paid', 'paid'].includes(i.status),
  );
  const customersList = mergeCreated(customersQ.data?.items, extraCustomers);

  const canAddCustomer = hasPermission('customers:create');
  const canAddProduct = hasPermission('products:create');
  const canAddWarehouse = hasPermission('warehouses:create');
  const matching = useMemo(() => {
    const words = posSearch.trim().toLowerCase().split(/\s+/);
    return sellable.filter((p) => {
      const text = [p.name, p.sku, p.barcode, p.looseBarcode].join(' ').toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [sellable, posSearch]);
  const tiles = matching.slice(0, tileCount);

  const addItemToCart = (item: SellableItem, loose = false) => {
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.key === item.key && l.loose === loose);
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
          loose,
          quantity: '1',
          ...rateOf(item, loose),
          gst: toGstChoice(item),
        },
      ];
    });
  };

  const updateLine = (idx: number, patch: Partial<CartLine>) =>
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));

  const searchFor = (text: string) => {
    setPosSearch(text);
    setTileCount(TILES);
  };

  /** Enter in the search box: a scanned code, or the only product with that name. */
  const pickSearched = async () => {
    const code = posSearch.trim();
    if (!code) return;
    try {
      const exact = matchCode(code, sellable);
      if (!exact && matching.length > 1) {
        showToast('info', `${matching.length} products match`, 'Tap the right one.');
        return;
      }
      const { item, loose } =
        exact ??
        (matching.length === 1
          ? { item: matching[0], loose: false }
          : await findSellableItem(code, warehouseId, sellable));
      addItemToCart(item, loose);
      searchFor('');
    } catch (err) {
      showToast('error', 'No such product', apiErrorMessage(err));
    }
  };

  /** Explains why a cart line cannot be billed as typed, or returns null. */
  const lineProblem = (l: CartLine): string | null => {
    const problem = quantityProblem(l.quantity, l.unit);
    if (problem) return problem;
    const stocked = sellable.find((s) => s.key === l.key);
    if (sellableLoading || !selectedWarehouse) return null;
    if (!stocked) return `Not kept in ${selectedWarehouse.name}`;
    return stockShortage(stocked, lines);
  };

  // Mirrors the server: no GST without a GSTIN, and export bills are zero-rated.
  const gstEnabled = canChargeGst(activeOrg) && mode !== 'export';

  const cart = useMemo(() => {
    const sums = lines.map((l) => calcLine({ ...l, taxRate: l.gst.taxRate, gstEnabled }));
    const add = (part: 'taxable' | 'tax' | 'total') => sums.reduce((sum, l) => sum + l[part].toNumber(), 0);
    return { items: add('taxable'), gst: add('tax'), total: add('total') };
  }, [lines, gstEnabled]);
  // The same key for the same items, so a second press never makes a second bill.
  const saveKey = useMemo(() => `sales-${mode}-${Date.now()}-${Math.random()}`, [lines, mode]);

  useCreateParam(() => setCreateOpen(true));

  const save = () => checkRates(lines, () => createMutation.mutate());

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
        walkInCustomerName: walkInName || 'Walk-in customer',
        warehouseId: warehouseId || undefined,
        // The counter page can stay open overnight.
        invoiceDate: mode === 'pos_bill' ? todayIso() : invoiceDate,
        notes: notes || undefined,
        currencyCode: mode === 'export' ? currencyCode : undefined,
        exchangeRate: mode === 'export' ? (currencyCode === 'INR' ? 1 : Number(exchangeRate)) : undefined,
        lutBondNumber: mode === 'export' ? lutBondNumber || undefined : undefined,
        portCode: mode === 'export' ? portCode || undefined : undefined,
        shippingBillNumber: mode === 'export' ? shippingBillNumber || undefined : undefined,
        shippingBillDate: mode === 'export' && shippingBillDate ? shippingBillDate : undefined,
        parentInvoiceId: mode === 'sales_adjustment' && parentInvoiceId ? parentInvoiceId : undefined,
        finalizeImmediately: shouldFinalize,
        initialPayment:
          mode === 'pos_bill' && cart.total > 0
            ? {
                // No amount: the server settles its own total in full.
                paymentMethod: posTender,
                bankAccountId: posAccount || undefined,
              }
            : undefined,
        items: lines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          quantity: Number(l.quantity),
          loose: l.loose,
          unitPrice: Number(l.unitPrice || 0),
          gstType: l.gst.gstType,
          taxRate: Number(l.gst.taxRate),
        })),
        idempotencyKey: saveKey,
      });
    },
    onSuccess: (res) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `${res.invoice.invoiceNumber} saved`);
      setLines([]);
      setCustomerId('');
      setWalkInName('Walk-in customer');
      setNotes('');
      setParentInvoiceId('');
      if (mode !== 'pos_bill') {
        setCreateOpen(false);
      } else {
        navigate(`/sales/invoices/${res.invoice.id}`);
      }
    },
    onError: (err) => {
      showToast('error', 'It was not saved', apiErrorMessage(err));
    },
  });

  const convertMutation = useMutation({
    mutationFn: (id: string) => apiClient.post<{ invoice: SalesInvoice }>(`/sales/invoices/${id}/convert`, {}),
    onSuccess: (res) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `Invoice ${res.invoice.invoiceNumber} is ready`);
      navigate(`/sales/invoices/${res.invoice.id}`);
    },
    onError: (err) => {
      showToast('error', 'The invoice was not made', apiErrorMessage(err));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.post('/trash/delete', { entityType: 'sales_invoice', entityId: id }),
    onSuccess: () => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', 'Moved to the trash');
      setDeleting(null);
    },
    onError: (err) => {
      showToast('error', 'It was not moved to the trash', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<SalesInvoice>[] = [
    {
      key: 'customerNameSnapshot',
      header: 'Customer',
      render: (d) => (
        <>
          <Link to={`/sales/invoices/${d.id}`} className="font-semibold text-brand hover:underline">
            {d.customerNameSnapshot}
          </Link>
          <span className="block text-ink-secondary">{d.invoiceNumber}</span>
        </>
      ),
    },
    { key: 'invoiceDate', header: 'Date', render: (d) => formatDate(d.invoiceDate) },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (d) => formatCurrency(d.grandTotal, d.currencyCode || orgCurrency),
    },
    { key: 'status', header: 'Status', render: (d) => <StatusBadge status={salesDocStatus(d)} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (d) => (
        <RowActions>
          {(mode === 'proforma' || mode === 'dispatch_challan' || mode === 'export') &&
            d.status !== 'converted' &&
            d.status !== 'cancelled' &&
            d.docType !== 'export_tax' &&
            hasPermission('invoices:create') && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => convertMutation.mutate(d.id)}
                isLoading={convertMutation.isPending && convertMutation.variables === d.id}
                disabled={convertMutation.isPending}
              >
                Make the invoice
              </Button>
            )}
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="INVOICE"
            documentId={d.id}
            documentNumber={d.invoiceNumber}
            documentLabel={salesDocName(d.docType)}
            customerName={d.customerNameSnapshot}
            customerPhone={d.customerPhoneSnapshot}
            totalAmount={d.grandTotal}
            balanceDue={d.balanceDue}
            currency={d.currencyCode || orgCurrency}
          />
          {['draft', 'cancelled'].includes(d.status) && hasPermission(salesDocPermission(d.docType, 'delete')) && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Delete ${d.invoiceNumber}`}
              onClick={() => setDeleting(d)}
            >
              Delete
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  /** Boxes to pieces, or back. When the other unit is already on the bill, both lines become one. */
  const changeUnit = (idx: number, key: string, loose: boolean) => {
    const item = sellable.find((s) => s.key === key);
    if (!item) return;
    setLines((prev) => {
      const other = prev.findIndex((l) => l.key === key && l.loose === loose);
      if (other < 0) return prev.map((l, i) => (i === idx ? { ...l, loose, ...rateOf(item, loose) } : l));
      const quantity = String(Number(prev[other].quantity || 0) + Number(prev[idx].quantity || 0));
      return prev.map((l, i) => (i === other ? { ...l, quantity } : l)).filter((_, i) => i !== idx);
    });
  };

  const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));
  const lineTotal = (l: CartLine) => calcLine({ ...l, taxRate: l.gst.taxRate, gstEnabled }).total.toFixed(2);
  const formCurrency = mode === 'export' ? currencyCode : orgCurrency;

  const lineColumns: ColumnDef<{ line: CartLine; idx: number }>[] = [
    {
      key: 'name',
      header: 'Item',
      render: ({ line }) => {
        // Papers that move no stock may ask for more than there is.
        const movesStock = mode === 'dispatch_challan' || (mode === 'export' && exportType === 'export_tax');
        const problem = movesStock ? lineProblem(line) : quantityProblem(line.quantity, line.unit);
        return (
          <div className="whitespace-normal min-w-[9rem]">
            <span className="font-semibold">{line.name}</span>
            <span className={`block text-xs ${problem ? 'text-status-errorText' : 'text-ink-secondary'}`}>
              {problem ?? line.sku}
            </span>
          </div>
        );
      },
    },
    {
      key: 'quantity',
      header: 'Quantity',
      render: ({ line, idx }) => (
        <div className="w-24">
          <Input
            {...quantityInputProps(line.unit)}
            aria-label={`Quantity for ${line.name}`}
            value={line.quantity}
            onChange={(e) => updateLine(idx, { quantity: e.target.value })}
          />
          <UnitChoice
            item={sellable.find((s) => s.key === line.key)}
            unit={line.unit}
            loose={line.loose}
            itemLabel={line.name}
            onChange={(loose) => changeUnit(idx, line.key, loose)}
          />
        </div>
      ),
    },
    {
      key: 'unitPrice',
      header: 'Rate',
      render: ({ line, idx }) => (
        <div className="w-28">
          <Input
            type="number"
            min="0"
            step="0.01"
            aria-label={`Rate for ${line.name}`}
            value={line.unitPrice}
            onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
          />
        </div>
      ),
    },
    ...(gstEnabled
      ? [
          {
            key: 'gst',
            header: 'GST',
            render: ({ line, idx }: { line: CartLine; idx: number }) => (
              <div className="w-36 max-w-full">
                <GstSelect
                  aria-label={`GST for ${line.name}`}
                  value={line.gst}
                  onChange={(gst) => updateLine(idx, { gst })}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: ({ line }) => <span className="font-semibold">{formatCurrency(lineTotal(line), formCurrency)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ line, idx }) => (
        <RowActions>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Remove ${line.name}`}
            onClick={() => removeLine(idx)}
          >
            Remove
          </Button>
        </RowActions>
      ),
    },
  ];

  const openNewProduct = () => {
    setProdInitialName(posSearch.trim());
    setProdQuickOpen(true);
  };

  const warehouseSelect = (label: string) => (
    <Select
      label={label}
      value={warehouseId}
      onChange={(e) => setWarehouseId(e.target.value)}
      addNewLabel="New warehouse"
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
  );

  const customerFields = (label: string, addNewLabel: string) => (
    <>
      <Select
        label={label}
        value={customerId}
        onChange={(e) => setCustomerId(e.target.value)}
        addNewLabel={addNewLabel}
        onAddNew={
          canAddCustomer
            ? (q) => {
                setCustInitialName(q);
                setCustQuickOpen(true);
              }
            : undefined
        }
      >
        <option value="">Not in my list</option>
        {customersList.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      {!customerId && (
        <Input label="Name on the bill" value={walkInName} onChange={(e) => setWalkInName(e.target.value)} />
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={cfg.title}
        subtitle={cfg.subtitle}
        actions={
          mode !== 'pos_bill' &&
          hasPermission(salesDocPermission(cfg.docTypeQuery, 'create')) && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              {cfg.createLabel}
            </Button>
          )
        }
      />

      {mode === 'pos_bill' && hasPermission('pos:create') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Sheet title="1. Tap the items" className="lg:col-span-7">
            <div className="p-4 space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <form
                  className="w-full sm:w-auto sm:flex-1 sm:min-w-[16rem]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void pickSearched();
                  }}
                >
                  <label htmlFor="counter-search" className="mb-1 block text-sm font-semibold text-ink">
                    Search products
                  </label>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-accent-ink"
                      strokeWidth={2}
                    />
                    <input
                      id="counter-search"
                      type="search"
                      autoFocus
                      autoComplete="off"
                      placeholder="Name, item code or barcode"
                      value={posSearch}
                      onChange={(e) => searchFor(e.target.value)}
                      className="h-12 w-full rounded-md border-2 border-line-strong bg-surface pl-11 pr-3 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-[3px] focus:ring-brand/25"
                    />
                  </div>
                </form>
                <div className="w-full sm:w-52">{warehouseSelect('Selling from')}</div>
              </div>

              {tiles.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-secondary">
                  {sellableLoading
                    ? 'Getting your products'
                    : posSearch.trim()
                      ? `Nothing in ${selectedWarehouse?.name ?? 'this place'} is called "${posSearch.trim()}".`
                      : `${selectedWarehouse?.name ?? 'This place'} has no products yet.`}
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
                  {tiles.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => addItemToCart(p)}
                      className="p-3 flex flex-col text-left rounded-md border border-line bg-surface hover:border-brand hover:bg-surface-subtle transition-colors"
                    >
                      <span className="text-sm font-semibold text-ink line-clamp-2">{p.name}</span>
                      <span className="text-xs text-ink-secondary">{p.sku}</span>
                      <span className="mt-auto pt-2 text-base font-semibold text-ink">
                        {formatSellingPrice(p.sellingPrice, orgCurrency)}
                      </span>
                      <span className={`text-xs ${p.isService || Number(p.stock) > 0 ? 'text-ink-secondary' : 'text-status-errorText'}`}>
                        {p.isService ? 'Service' : Number(p.stock) > 0 ? `${stockText(p.stock, p)} left` : 'Out of stock'}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-ink-secondary">
                  {tiles.length > 0 && `${tiles.length} of ${matching.length} products`}
                  {matching.length > tiles.length && (
                    <button
                      type="button"
                      onClick={() => setTileCount((n) => n + TILES)}
                      className="ml-2 font-semibold text-brand hover:underline underline-offset-4"
                    >
                      Show more
                    </button>
                  )}
                </p>
                {canAddProduct && (
                  <Button type="button" size="sm" variant="ghost" onClick={openNewProduct}>
                    {posSearch.trim() ? `Add "${posSearch.trim()}" as a new product` : 'New product'}
                  </Button>
                )}
              </div>
            </div>
          </Sheet>

          <Sheet
            title="2. The bill"
            className="lg:col-span-5"
            action={
              lines.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLines([])}
                  className="text-sm font-semibold underline underline-offset-4"
                >
                  Start again
                </button>
              )
            }
          >
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{customerFields('Buyer', 'New buyer')}</div>

              {lines.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-secondary border-y border-line">
                  Tap an item, or scan its barcode, to put it on the bill.
                </p>
              ) : (
                <div>
                  <div className="flex items-center gap-2 pb-1.5 text-sm font-semibold text-ink border-b border-line">
                    <span className="flex-1">Item</span>
                    <span className="w-24 text-right">Qty</span>
                    <span className="w-28 text-right">Rate (₹)</span>
                  </div>
                  <div className="divide-y divide-line max-h-80 overflow-y-auto">
                    {lines.map((l, idx) => {
                      const problem = lineProblem(l);
                      return (
                        <div key={`${l.key}:${l.loose}`} className="py-2.5 flex items-start gap-2">
                          <div className="flex-1 min-w-0 text-sm">
                            <p className="font-semibold text-ink break-words">{l.name}</p>
                            {problem && <p className="text-xs text-status-errorText">{problem}</p>}
                            <button
                              type="button"
                              aria-label={`Remove ${l.name}`}
                              onClick={() => removeLine(idx)}
                              className="text-brand hover:underline underline-offset-4"
                            >
                              Remove
                            </button>
                          </div>
                          <div className="w-24">
                            <Input
                              {...quantityInputProps(l.unit)}
                              aria-label={`Quantity for ${l.name}`}
                              className="text-right"
                              value={l.quantity}
                              onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                            />
                            <UnitChoice
                              item={sellable.find((s) => s.key === l.key)}
                              unit={l.unit}
                              loose={l.loose}
                              itemLabel={l.name}
                              onChange={(loose) => changeUnit(idx, l.key, loose)}
                            />
                          </div>
                          <div className="w-28">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              aria-label={`Rate for ${l.name}`}
                              className="text-right"
                              value={l.unitPrice}
                              onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-line space-y-3">
                {gstEnabled && (
                  <div className="space-y-1 text-sm text-ink-secondary">
                    <p className="flex justify-between gap-3">
                      <span>Items</span>
                      <span>{formatCurrency(cart.items, orgCurrency)}</span>
                    </p>
                    <p className="flex justify-between gap-3">
                      <span>GST</span>
                      <span>{formatCurrency(cart.gst, orgCurrency)}</span>
                    </p>
                  </div>
                )}
                <p className="flex items-baseline justify-between gap-3">
                  <span className="text-base font-semibold text-ink">To pay</span>
                  <span className="font-display text-2xl font-bold text-ink">{formatCurrency(cart.total, orgCurrency)}</span>
                </p>
                <Choice
                  label="Paid by"
                  options={[
                    { id: 'cash', label: 'Cash' },
                    { id: 'upi', label: 'UPI' },
                    { id: 'card', label: 'Card' },
                  ]}
                  value={posTender}
                  onChange={(tender) => {
                    setPosTender(tender);
                    setPosAccount('');
                  }}
                />
                <AccountChoice method={posTender} moneyIn value={posAccount} onChange={setPosAccount} />
                <Button
                  className="w-full"
                  disabled={lines.length === 0}
                  isLoading={createMutation.isPending}
                  onClick={save}
                >
                  {cfg.createLabel}
                </Button>
              </div>
            </div>
          </Sheet>
        </div>
      )}

      {mode === 'pos_bill' && <h2 className="text-lg font-bold text-ink">Earlier counter bills</h2>}
      <DataTable
        columns={columns}
        data={docsQ.data?.items ?? []}
        rowKey={(d) => d.id}
        isLoading={docsQ.isLoading}
        error={docsQ.isError ? apiErrorMessage(docsQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search customer or number"
        pagination={docsQ.data?.pagination}
        onPageChange={setPage}
        emptyTitle={search ? 'Nothing found' : cfg.emptyTitle}
        emptyMessage={search ? 'Try another name or number.' : cfg.emptyText}
        filters={
          mode === 'export' ? (
            <div className="w-52">
              <Select
                size="sm"
                searchable={false}
                aria-label="Kind"
                value={exportSubFilter}
                onChange={(e) => {
                  setExportSubFilter(e.target.value as 'export_tax' | 'export_proforma');
                  setPage(1);
                }}
              >
                <option value="export_tax">Export invoices</option>
                <option value="export_proforma">Export proforma invoices</option>
              </Select>
            </div>
          ) : undefined
        }
      />

      {freeItemsDialog}
      <ConfirmDialog
        open={askLut}
        onClose={() => setAskLut(false)}
        onConfirm={() => {
          setAskLut(false);
          save();
        }}
        title="Save without an LUT?"
        message="No GST is charged on this bill. For that you need a letter of undertaking (LUT) or a bond. Its number goes under LUT, port and shipping bill."
        confirmLabel="Save without it"
        variant="primary"
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteMutation.mutate(deleting.id)}
        title={`Move ${deleting?.invoiceNumber ?? 'it'} to the trash?`}
        message="It can be brought back from Trash in Setup. Stock and payments stay as they are, so if the sale did not happen, open the bill and cancel it instead."
        confirmLabel="Move to trash"
        isLoading={deleteMutation.isPending}
      />

      {mode !== 'pos_bill' && (
        <Slip
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          title={cfg.createLabel}
          hint={cfg.subtitle}
          width="full"
          facts={[
            { label: 'Customer', value: customersList.find((c) => c.id === customerId)?.name ?? walkInName },
            { label: 'Date', value: formatDate(invoiceDate) },
            { label: 'Products', value: lines.length },
            { label: gstEnabled ? 'Total with GST' : 'Total', value: formatCurrency(cart.total, formCurrency) },
          ]}
        >
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'export' && exportType === 'export_tax' && !lutBondNumber.trim()) setAskLut(true);
              else save();
            }}
          >
            {mode === 'export' && (
              <Choice
                label="Kind"
                options={[
                  { id: 'export_tax', label: 'Export invoice' },
                  { id: 'export_proforma', label: 'Export proforma invoice' },
                ]}
                value={exportType}
                onChange={setExportType}
              />
            )}

            {mode === 'sales_adjustment' && (
              <Select
                label="Which bill was too low?"
                required
                value={parentInvoiceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setParentInvoiceId(id);
                  const found = finishedInvoices.find((x) => x.id === id);
                  if (found?.customerId) setCustomerId(found.customerId);
                }}
              >
                <option value="">Choose an invoice</option>
                {finishedInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.customerNameSnapshot}, {inv.invoiceNumber} ({formatCurrency(inv.grandTotal, orgCurrency)})
                  </option>
                ))}
              </Select>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {customerFields('Customer', 'New customer')}
              <Input label="Date" type="date" max={todayIso()} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              {warehouseSelect('Warehouse')}
              {mode === 'export' && (
                <>
                  <Select
                    label="Currency"
                    searchable={false}
                    value={currencyCode}
                    onChange={(e) => setCurrencyCode(e.target.value)}
                  >
                    <option value="USD">US dollar (USD)</option>
                    <option value="EUR">Euro (EUR)</option>
                    <option value="GBP">Pound (GBP)</option>
                    <option value="INR">Rupee (INR)</option>
                  </Select>
                  {currencyCode !== 'INR' && (
                    <Input
                      label={`Rupees for 1 ${currencyCode}`}
                      description="Use the rate of the bill date"
                      type="number"
                      required
                      min="0.0001"
                      step="0.0001"
                      value={exchangeRate}
                      onChange={(e) => setExchangeRate(e.target.value)}
                    />
                  )}
                </>
              )}
            </div>

            {mode === 'export' && (
              <MoreFields label="LUT, port and shipping bill">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="LUT or bond no." value={lutBondNumber} onChange={(e) => setLutBondNumber(e.target.value)} />
                  <Input label="Port code" value={portCode} onChange={(e) => setPortCode(e.target.value)} />
                  <Input
                    label="Shipping bill no."
                    value={shippingBillNumber}
                    onChange={(e) => setShippingBillNumber(e.target.value)}
                  />
                  <Input
                    label="Shipping bill date"
                    type="date"
                    value={shippingBillDate}
                    onChange={(e) => setShippingBillDate(e.target.value)}
                  />
                </div>
              </MoreFields>
            )}

            <div className="space-y-3">
              <Select
                label="Add an item"
                value=""
                onChange={(e) => {
                  const item = sellable.find((x) => x.key === e.target.value);
                  if (item) addItemToCart(item);
                }}
                addNewLabel="New product"
                onAddNew={
                  canAddProduct
                    ? (q) => {
                        setProdInitialName(q);
                        setProdQuickOpen(true);
                      }
                    : undefined
                }
              >
                <option value="">Choose a product</option>
                {sellable.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} ({p.sku}), {p.isService ? 'service' : `${stockText(Math.max(Number(p.stock), 0), p)} in stock`}
                  </option>
                ))}
              </Select>
              {lines.length > 0 && (
                <>
                  <DataTable
                    columns={lineColumns}
                    data={lines.map((line, idx) => ({ line, idx }))}
                    rowKey={({ line }) => `${line.key}:${line.loose}`}
                  />
                  <Sums
                    rows={[
                      {
                        label: gstEnabled ? 'Total with GST' : 'Total',
                        value: formatCurrency(cart.total, formCurrency),
                        total: true,
                      },
                    ]}
                  />
                </>
              )}
            </div>

            <Input label="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />

            <SlipFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={lines.length === 0} isLoading={createMutation.isPending}>
                Save {salesDocName(mode === 'export' ? exportType : cfg.docTypeQuery).toLowerCase()}
              </Button>
            </SlipFooter>
          </form>
        </Slip>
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
          toSellableItems(prod).forEach((item) => addItemToCart(item));
          searchFor('');
        }}
      />
    </div>
  );
}
