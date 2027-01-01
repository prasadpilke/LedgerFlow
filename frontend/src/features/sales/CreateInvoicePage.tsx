import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal } from 'decimal.js';
import { Camera, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BusinessGstinSetup } from '../../components/BusinessGstinSetup';
import { DiscountInput, discountProblem, type DiscountType } from '../../components/DiscountInput';
import {
  QuickAddCustomerModal,
  QuickAddProductModal,
  QuickAddTermsModal,
  QuickAddWarehouseModal,
  type TermsTemplate,
} from '../../components/quick-add';
import { AccountChoice, MethodOptions, type PaymentMethod } from '../../components/PaymentFields';
import { SignatureSection, useDocumentSignature } from '../../components/SignatureSection';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader, Sheet, Sums } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { Choice } from '../../components/ui/Tabs';
import { Textarea } from '../../components/ui/Textarea';
import { StateOptions } from '../../components/TaxPlaceFields';
import { UnitChoice } from '../../components/UnitChoice';
import { useRateCheck } from '../../components/useRateCheck';
import { useCustomerRates } from '../../hooks/useCustomerRates';
import {
  findSellableItem,
  sellableKey,
  stockShortage,
  toSellableItems,
  useSellableItems,
  type SellableItem,
} from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { salesDocName } from '../../lib/salesDocs';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Customer, SalesInvoice, SalesInvoiceItem } from '../../types/api';
import { calcLine, canChargeGst, toDecimal } from '../../utils/billing';
import { clampEndDate } from '../../utils/dates';
import { formatCurrency, plainNumber, todayIso } from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { resolveImageUrl } from '../../utils/imageUrl';
import { mergeCreated } from '../../utils/queryInvalidation';
import { stockText } from '../../utils/stockUnits';
import { assertQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface InvoiceLine {
  /** Matches SellableItem.key; empty until a product is picked. */
  key: string;
  productId: string;
  variantId: string | null;
  batchId: string | null;
  name: string;
  unit: string;
  /** Sold in single pieces out of a full unit. */
  loose: boolean;
  description: string;
  hsnSac: string | null;
  quantity: string;
  unitPrice: string;
  discountType: DiscountType;
  discount: string;
  gst: GstChoice;
}

interface DraftInvoice {
  invoice: SalesInvoice;
  items: SalesInvoiceItem[];
}

const EMPTY_LINE: InvoiceLine = {
  key: '',
  productId: '',
  variantId: null,
  batchId: null,
  name: '',
  unit: '',
  loose: false,
  description: '',
  hsnSac: null,
  quantity: '1',
  unitPrice: '',
  discountType: 'percent',
  discount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

/** These documents never take a payment. */
const NON_RECEIVABLE_DOCS = ['proforma', 'export_proforma', 'dispatch_challan'];

function toInvoiceLine(item: SalesInvoiceItem): InvoiceLine {
  const discountType = item.discountType ?? 'percent';
  return {
    key: sellableKey(item.productId, item.variantId),
    productId: item.productId,
    variantId: item.variantId ?? null,
    batchId: item.batchId ?? null,
    name: item.productNameSnapshot,
    unit: item.unitNameSnapshot,
    loose: (item.piecesPerUnit ?? 1) > 1,
    description: item.descriptionSnapshot ?? '',
    hsnSac: item.hsnSacSnapshot ?? null,
    quantity: plainNumber(item.quantity),
    unitPrice: plainNumber(item.unitPrice),
    discountType,
    discount: plainNumber(discountType === 'amount' ? item.discountAmount : item.discountPercent),
    gst: toGstChoice(item),
  };
}

/** The invoice stores one discount total; the header part is what the items do not explain. */
function headerDiscount({ invoice, items }: DraftInvoice): string {
  return items
    .reduce((left, item) => left.minus(item.discountAmount), new Decimal(invoice.discountAmount))
    .toString();
}

/** Creates an invoice, or edits a saved draft when the address has an invoice id. */
export function CreateInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg } = useAuth();
  const draftQ = useQuery({
    queryKey: ['invoice-draft', activeOrg?.organizationId, id],
    queryFn: () => apiClient.get<DraftInvoice>(`/sales/invoices/${id}`),
    enabled: Boolean(id),
    // The form keeps its own copy, so it must start from fresh data and not be reloaded.
    gcTime: 0,
    staleTime: Infinity,
  });

  if (!id) return <InvoiceForm key="new" />;
  if (draftQ.data?.invoice.status === 'draft') return <InvoiceForm key={id} draft={draftQ.data} />;
  return (
    <Card className="p-5 text-sm text-ink-secondary space-y-2">
      <p>
        {draftQ.isLoading
          ? 'Opening the draft'
          : draftQ.data
            ? `${draftQ.data.invoice.invoiceNumber} is finished, so it cannot be edited any more.`
            : (apiErrorMessage(draftQ.error) ?? 'This invoice could not be opened.')}
      </p>
      {!draftQ.isLoading && (
        <Link to={draftQ.data ? `/sales/invoices/${id}` : '/sales/invoices'} className="font-semibold text-brand hover:underline">
          {draftQ.data ? 'Open the invoice' : 'All invoices'}
        </Link>
      )}
    </Card>
  );
}

function InvoiceForm({ draft }: { draft?: DraftInvoice }) {
  const saved = draft?.invoice;
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currency = activeOrg?.currency || 'INR';

  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [pendingProdLineIdx, setPendingProdLineIdx] = useState<number | null>(null);
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);

  const [searchParams] = useSearchParams();
  const [customerId, setCustomerId] = useState(saved?.customerId ?? searchParams.get('customerId') ?? '');
  const [walkInCustomerName, setWalkInCustomerName] = useState(
    saved && !saved.customerId ? saved.customerNameSnapshot : 'Walk-in customer',
  );
  const { warehouses, warehouseId, selectedWarehouse, setWarehouseId, addWarehouse } =
    useWarehouseChoice('sell', true, saved?.warehouseId ?? '');
  const { items: sellable, isLoading: sellableLoading } = useSellableItems(warehouseId);
  const [invoiceDate, setInvoiceDate] = useState(saved?.invoiceDate ?? todayIso());
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? '');
  const [customerPoNumber, setCustomerPoNumber] = useState(saved?.customerPoNumber ?? '');
  const [paymentTerms, setPaymentTerms] = useState(saved?.paymentTerms ?? '');
  const [placeOfSupply, setPlaceOfSupply] = useState(saved?.placeOfSupply ?? activeOrg?.state ?? '');
  const [extraDiscount, setExtraDiscount] = useState(draft ? headerDiscount(draft) : '0');
  const [shippingCharges, setShippingCharges] = useState(plainNumber(saved?.shippingCharges));
  const [packagingCharges, setPackagingCharges] = useState(plainNumber(saved?.packagingCharges));
  const [additionalCharges, setAdditionalCharges] = useState(plainNumber(saved?.additionalCharges));
  const signature = useDocumentSignature(
    saved
      ? {
          showSignature: Boolean(saved.showSignature),
          signatureUrl: saved.signatureUrl ?? null,
          stampUrl: saved.stampUrl ?? null,
        }
      : null,
  );
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [termsAndConditions, setTermsAndConditions] = useState(saved?.termsAndConditions ?? '');
  const [internalRemarks, setInternalRemarks] = useState(saved?.internalRemarks ?? '');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);

  const [chosenMode, setPaymentMode] = useState<'full' | 'partial' | 'credit' | null>(null);
  // A company usually pays later. Money counts as received only when somebody says so.
  const paymentMode = chosenMode ?? (customerId ? 'credit' : 'full');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentAccount, setPaymentAccount] = useState('');
  const [partialAmount, setPartialAmount] = useState('0');
  const [paymentRef, setPaymentRef] = useState('');

  const [lines, setLines] = useState<InvoiceLine[]>(draft?.items.map(toInvoiceLine) ?? [EMPTY_LINE]);

  // The same key for the same items, so a second press never makes a second bill.
  const saveKey = useMemo(() => `invoice-${Date.now()}-${Math.random()}`, [lines]);

  const customersQ = useQuery({
    queryKey: ['customers-billing', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
  });

  const [termsOpen, setTermsOpen] = useState(false);
  const termsQ = useQuery({
    queryKey: ['terms-templates', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: TermsTemplate[] }>('/terms-templates'),
  });
  const savedTerms = termsQ.data?.items ?? [];

  const customersList = mergeCreated(customersQ.data?.items, extraCustomers);
  const company = customersList.find((c) => c.id === customerId);

  const canAddCustomer = hasPermission('customers:create');
  const canAddProduct = hasPermission('products:create');
  const canAddWarehouse = hasPermission('warehouses:create');

  const docName = salesDocName(saved?.docType);
  const isExportDoc = saved?.docType === 'export_tax' || saved?.docType === 'export_proforma';
  // Mirrors the server: no GST without a GSTIN, and export bills are zero-rated unless chosen.
  const gstEnabled = canChargeGst(activeOrg) && (!isExportDoc || Boolean(saved?.gstApplicable));
  const takesPayment = !NON_RECEIVABLE_DOCS.includes(saved?.docType ?? '');
  const isInterState = Boolean(
    gstEnabled &&
      activeOrg?.state &&
      placeOfSupply &&
      activeOrg.state.trim().toLowerCase() !== placeOfSupply.trim().toLowerCase(),
  );

  const handleCustomerChange = (id: string, overrideCust?: Customer) => {
    setCustomerId(id);
    const cust = overrideCust ?? customersList.find((c) => c.id === id);
    setPlaceOfSupply(cust?.state || activeOrg?.state || '');
  };

  // Opened from a customer's own page: their state is known once the list is here.
  const openedFor = saved ? '' : searchParams.get('customerId');
  const openedForState = customersQ.data?.items.find((c) => c.id === openedFor)?.state;
  useEffect(() => {
    if (openedForState) setPlaceOfSupply(openedForState);
  }, [openedForState]);

  // A draft keeps the rates it was saved with until another customer is chosen.
  const keepsRates = Boolean(saved) && customerId === (saved?.customerId ?? '');
  const rateOf = useCustomerRates(
    customerId,
    useCallback(
      (newRate) => {
        if (keepsRates) return;
        setLines((prev) =>
          prev.map((l) => {
            const item = sellable.find((s) => s.key === l.key);
            return item ? { ...l, unitPrice: newRate(item, l.loose, l.unitPrice) } : l;
          }),
        );
      },
      [keepsRates, sellable],
    ),
  );
  const { checkRates, freeItemsDialog } = useRateCheck();

  const newLine = (item: SellableItem, loose = false): InvoiceLine => ({
    ...EMPTY_LINE,
    key: item.key,
    productId: item.productId,
    variantId: item.variantId,
    name: item.name,
    loose,
    ...rateOf(item, loose),
    description: item.description ?? '',
    hsnSac: item.hsnSac,
    gst: toGstChoice(item),
  });

  const setLineItem = (index: number, item: SellableItem | undefined) =>
    setLines((prev) =>
      prev.map((l, idx) =>
        idx === index
          ? { ...(item ? newLine(item) : EMPTY_LINE), quantity: l.quantity }
          : l,
      ),
    );

  /** Adds a scanned item: one more of a line that already has it, else a new line. */
  const addMatchedItem = (item: SellableItem, loose = false) => {
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.key === item.key && l.loose === loose);
      if (existingIdx >= 0) {
        return prev.map((l, i) =>
          i === existingIdx ? { ...l, quantity: String(Number(l.quantity || 0) + 1) } : l,
        );
      }
      const emptyIdx = prev.findIndex((l) => !l.productId);
      if (emptyIdx >= 0) return prev.map((l, i) => (i === emptyIdx ? newLine(item, loose) : l));
      return [...prev, newLine(item, loose)];
    });
  };

  const lookupCode = async (rawCode: string) => {
    if (!rawCode.trim()) return;
    try {
      const found = await findSellableItem(rawCode, warehouseId, sellable);
      addMatchedItem(found.item, found.loose);
      setBarcodeInput('');
    } catch (err) {
      showToast('error', 'No such product', apiErrorMessage(err));
    }
  };

  const changeWarehouse = (id: string) => {
    setWarehouseId(id);
    // A batch belongs to one warehouse.
    setLines((prev) => prev.map((l) => ({ ...l, batchId: null })));
  };

  useEffect(() => {
    if (!cameraOpen) return;
    setCameraError('');
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('This browser cannot open the camera. Use a barcode scanner, or type the item code.');
        return;
      }
      const BarcodeDetectorCtor = (window as unknown as { BarcodeDetector?: new () => { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      if (!BarcodeDetectorCtor) {
        setCameraError('This browser cannot read barcodes with the camera. Use a barcode scanner, or type the item code.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (cancelled || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const detector = new BarcodeDetectorCtor();
        const scanLoop = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              await lookupCode(codes[0].rawValue);
              setCameraOpen(false);
              return;
            }
          } catch {
            // ignore frame decode error
          }
          rafId = requestAnimationFrame(scanLoop);
        };
        rafId = requestAnimationFrame(scanLoop);
      } catch {
        setCameraError('The camera did not open. Allow it in your browser, or type the item code.');
      }
    };

    startCamera();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraOpen]);

  const updateLine = (idx: number, patch: Partial<InvoiceLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const calcInvoiceLine = (line: InvoiceLine) =>
    calcLine({ ...line, taxRate: line.gst.taxRate, gstEnabled });

  /** Explains why a line cannot be billed as typed, or returns null. */
  const lineProblem = (line: InvoiceLine): string | null => {
    if (!line.productId) return null;
    const problem =
      quantityProblem(line.quantity, line.unit) ??
      discountProblem(line.discountType, line.discount, calcInvoiceLine(line).gross.toNumber());
    if (problem) return problem;
    if (sellableLoading || !selectedWarehouse) return null;
    const stocked = sellable.find((s) => s.key === line.key);
    if (!stocked) return `Not kept in ${selectedWarehouse.name}`;
    return stockShortage(stocked, lines);
  };

  // Preview calculation matching backend decimal logic
  const preview = lines.map(calcInvoiceLine).reduce(
    (acc, line) => ({
      subtotal: acc.subtotal.plus(line.gross),
      lineDiscount: acc.lineDiscount.plus(line.discount),
      tax: acc.tax.plus(line.tax),
      total: acc.total.plus(line.total),
    }),
    {
      subtotal: new Decimal(0),
      lineDiscount: new Decimal(0),
      tax: new Decimal(0),
      total: new Decimal(0),
    },
  );

  const chargesTotal = toDecimal(shippingCharges)
    .plus(toDecimal(packagingCharges))
    .plus(toDecimal(additionalCharges));
  const grandTotal = Decimal.max(
    0,
    preview.total.minus(toDecimal(extraDiscount)).plus(chargesTotal),
  );
  const amountPaidNum =
    !takesPayment || paymentMode === 'credit'
      ? 0
      : paymentMode === 'full'
        ? Number(grandTotal.toFixed(2))
        : toDecimal(partialAmount).toNumber();
  const balanceDue = takesPayment ? Decimal.max(0, grandTotal.minus(amountPaidNum)) : new Decimal(0);

  const saveMutation = useMutation({
    mutationFn: async (finalizeImmediately: boolean) => {
      const validLines = lines.filter((l) => l.productId);
      if (validLines.length === 0) throw new FormError('Add at least one product');
      assertQuantities(validLines);
      if (dueDate && dueDate < invoiceDate) {
        throw new FormError('The due date is before the invoice date');
      }

      const payload = {
        customerId: customerId || null,
        walkInCustomerName: !customerId ? walkInCustomerName : undefined,
        warehouseId: warehouseId || undefined,
        invoiceDate,
        dueDate: dueDate || undefined,
        customerPoNumber: customerPoNumber || undefined,
        paymentTerms: paymentTerms || undefined,
        placeOfSupply: placeOfSupply || undefined,
        discountAmount: Number(extraDiscount || 0),
        shippingCharges: Number(shippingCharges || 0),
        packagingCharges: Number(packagingCharges || 0),
        additionalCharges: Number(additionalCharges || 0),
        notes: notes || undefined,
        termsAndConditions: termsAndConditions || undefined,
        internalRemarks: internalRemarks || undefined,
        ...signature.payload,
        finalizeImmediately,
        initialPayment:
          finalizeImmediately && amountPaidNum > 0
            ? {
                // Without an amount the server settles its own total in full.
                amount: paymentMode === 'full' ? undefined : amountPaidNum,
                paymentMethod,
                bankAccountId: paymentAccount || undefined,
                referenceNumber: paymentRef || undefined,
              }
            : undefined,
        items: validLines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          batchId: l.batchId,
          hsnSac: l.hsnSac,
          description: l.description || undefined,
          quantity: Number(l.quantity),
          loose: l.loose,
          unitPrice: Number(l.unitPrice || 0),
          discountType: l.discountType,
          discountPercent: l.discountType === 'percent' ? Number(l.discount || 0) : 0,
          discountAmount: l.discountType === 'amount' ? Number(l.discount || 0) : 0,
          gstType: l.gst.gstType,
          taxRate: Number(l.gst.taxRate),
        })),
      };
      return saved
        ? apiClient.put<{ invoice: { id: string } }>(`/sales/invoices/${saved.id}`, payload)
        : apiClient.post<{ invoice: { id: string } }>('/sales/invoices', { ...payload, idempotencyKey: saveKey });
    },
    onSuccess: (res, finalizeImmediately) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', finalizeImmediately ? `${docName} saved` : 'Draft saved');
      navigate(`/sales/invoices/${res.invoice.id}`);
    },
    onError: (err) => showToast('error', 'The bill was not saved', apiErrorMessage(err)),
  });

  const save = (finish: boolean) =>
    checkRates(
      lines.filter((l) => l.productId),
      () => saveMutation.mutate(finish),
    );

  const money = (amount: Decimal | number) => formatCurrency(amount.toFixed(2), currency);
  const hasCharges = [extraDiscount, shippingCharges, packagingCharges, additionalCharges].some((v) => Number(v) > 0);

  const lineColumns: ColumnDef<{ line: InvoiceLine; idx: number; itemLabel: string }>[] = [
    {
      key: 'product',
      header: 'Product',
      render: ({ line, idx }) => {
        const stocked = sellable.find((s) => s.key === line.key);
        const problem = lineProblem(line);
        return (
          <div className="min-w-[13rem]">
            <Select
              searchable
              aria-label={`Product ${idx + 1}`}
              value={line.key}
              onChange={(e) => setLineItem(idx, sellable.find((s) => s.key === e.target.value))}
              addNewLabel="New product"
              onAddNew={
                canAddProduct
                  ? (q) => {
                      setProdInitialName(q);
                      setPendingProdLineIdx(idx);
                      setProdQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Choose a product</option>
              {line.key && !stocked && <option value={line.key}>{line.name}</option>}
              {sellable.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </Select>
            {problem ? (
              <p className="mt-1 text-xs text-status-errorText">{problem}</p>
            ) : (
              stocked && (
                <p className="mt-1 text-xs text-ink-secondary">
                  {stocked.isService ? 'Service, no stock kept' : `${stockText(Math.max(Number(stocked.stock), 0), stocked)} in stock`}
                </p>
              )
            )}
          </div>
        );
      },
    },
    {
      key: 'quantity',
      header: 'Quantity',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-24">
          <Input
            {...quantityInputProps(line.unit)}
            aria-label={`Quantity for ${itemLabel}`}
            value={line.quantity}
            onChange={(e) => updateLine(idx, { quantity: e.target.value })}
          />
          <UnitChoice
            item={sellable.find((s) => s.key === line.key)}
            unit={line.unit}
            loose={line.loose}
            itemLabel={itemLabel}
            onChange={(loose) => {
              const item = sellable.find((s) => s.key === line.key);
              if (item) updateLine(idx, { loose, ...rateOf(item, loose) });
            }}
          />
        </div>
      ),
    },
    {
      key: 'unitPrice',
      header: 'Rate',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-28">
          <Input
            type="number"
            min="0"
            step="0.01"
            aria-label={`Rate for ${itemLabel}`}
            value={line.unitPrice}
            onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
          />
        </div>
      ),
    },
    {
      key: 'discount',
      header: 'Discount',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-32">
          <DiscountInput
            type={line.discountType}
            value={line.discount}
            itemLabel={itemLabel}
            onChange={(patch) => updateLine(idx, patch)}
          />
        </div>
      ),
    },
    ...(gstEnabled
      ? [
          {
            key: 'gst',
            header: 'GST',
            render: ({ line, idx, itemLabel }: { line: InvoiceLine; idx: number; itemLabel: string }) => (
              <div className="w-40 max-w-full">
                <GstSelect
                  aria-label={`GST for ${itemLabel}`}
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
      render: ({ line }) => <span className="font-semibold">{money(calcInvoiceLine(line).total)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ idx, itemLabel }) =>
        lines.length > 1 && (
          <RowActions>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remove ${itemLabel}`}
              onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
            >
              Remove
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={saved ? `Edit draft ${saved.invoiceNumber}` : 'New invoice'}
        subtitle="Choose the company, add the items, save. GST and stock are worked out for you."
      />

      <Sheet title="1. Who is it for?">
        <div className="p-4 space-y-4">
          {!canChargeGst(activeOrg) && <BusinessGstinSetup />}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Select
              label="Company"
              value={customerId}
              onChange={(e) => handleCustomerChange(e.target.value)}
              addNewLabel="New company"
              onAddNew={
                canAddCustomer
                  ? (q) => {
                      setCustInitialName(q);
                      setCustQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">No company, a person</option>
              {saved?.customerId && !customersList.some((c) => c.id === saved.customerId) && (
                <option value={saved.customerId}>{saved.customerNameSnapshot}</option>
              )}
              {customersList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </Select>
            {!customerId && (
              <Input
                label="Their name"
                value={walkInCustomerName}
                onChange={(e) => setWalkInCustomerName(e.target.value)}
              />
            )}
            <Input
              label="Invoice date"
              type="date"
              max={todayIso()}
              value={invoiceDate}
              onChange={(e) => {
                setInvoiceDate(e.target.value);
                setDueDate((due) => clampEndDate(due, e.target.value));
              }}
            />
            <Input
              label="Due on (optional)"
              type="date"
              min={invoiceDate}
              error={dueDate && dueDate < invoiceDate ? 'Before the invoice date' : undefined}
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>

          {company && (
            <div className="flex items-center gap-3">
              {company.logoUrl && (
                <img
                  src={resolveImageUrl(company.logoUrl)}
                  alt={`${company.name} logo`}
                  className="h-12 w-24 shrink-0 object-contain"
                />
              )}
              <p className="min-w-0 text-sm text-ink-secondary">
                <span className="block font-semibold text-ink">{company.name}</span>
                {[company.gstin && `GSTIN ${company.gstin}`, company.phone, company.email, company.billingAddress]
                  .filter(Boolean)
                  .join(', ')}
              </p>
            </div>
          )}

          <MoreFields startOpen={Boolean(saved?.customerPoNumber)}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Input
                label="Their order no. (optional)"
                value={customerPoNumber}
                onChange={(e) => setCustomerPoNumber(e.target.value)}
              />
              <Input
                label="Payment terms (optional)"
                placeholder="As in Invoice settings"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
              />
              <Select
                label="Place of supply (state)"
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                description={
                  gstEnabled
                    ? isInterState
                      ? 'Another state, so IGST is charged'
                      : 'Your own state, so CGST and SGST are charged'
                    : 'Printed on the bill'
                }
              >
                {StateOptions({ current: placeOfSupply, abroad: true })}
              </Select>
            </div>
          </MoreFields>
        </div>
      </Sheet>

      <Sheet title="2. What are you selling?">
        <div className="p-4 flex flex-wrap items-end gap-x-6 gap-y-4 border-b border-line">
          <div className="w-full sm:w-64">
            <Select
              label="Goods leave from"
              value={warehouseId}
              onChange={(e) => changeWarehouse(e.target.value)}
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
          </div>
          <form
            className="w-full sm:w-auto sm:flex-1 max-w-xl flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void lookupCode(barcodeInput);
            }}
          >
            <Input
              label="Barcode or item code"
              placeholder="Scan it, or type it and press Enter"
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
            />
            <Button type="submit" variant="secondary">
              Add
            </Button>
            <Button type="button" variant="secondary" onClick={() => setCameraOpen(true)}>
              <Camera className="h-4 w-4" strokeWidth={1.75} />
              Camera
            </Button>
          </form>
        </div>
        <DataTable
          bare
          columns={lineColumns}
          data={lines.map((line, idx) => ({ line, idx, itemLabel: line.name || `item ${idx + 1}` }))}
          rowKey={({ idx }) => String(idx)}
        />
        <div className="p-3 border-t border-line">
          <Button type="button" variant="ghost" size="sm" onClick={() => setLines((prev) => [...prev, EMPTY_LINE])}>
            <Plus className="h-4 w-4" />
            Add another item
          </Button>
        </div>
      </Sheet>

      <Sheet title={takesPayment ? '3. How are they paying?' : '3. Total'}>
        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            {takesPayment && (
              <>
                <Choice
                  label="Payment"
                  options={[
                    { id: 'full', label: 'Paid in full' },
                    { id: 'partial', label: 'Part paid' },
                    { id: 'credit', label: 'Pay later' },
                  ]}
                  value={paymentMode}
                  onChange={setPaymentMode}
                />
                {paymentMode !== 'credit' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {paymentMode === 'partial' && (
                      <Input
                        label="Amount received"
                        type="number"
                        min="0"
                        error={toDecimal(partialAmount).gt(grandTotal) ? 'More than the total' : undefined}
                        step="0.01"
                        value={partialAmount}
                        onChange={(e) => setPartialAmount(e.target.value)}
                      />
                    )}
                    <Select
                      label="Paid by"
                      searchable={false}
                      value={paymentMethod}
                      onChange={(e) => {
                        setPaymentMethod(e.target.value as PaymentMethod);
                        setPaymentAccount('');
                      }}
                    >
                      {MethodOptions()}
                    </Select>
                    <AccountChoice
                      method={paymentMethod}
                      moneyIn
                      value={paymentAccount}
                      onChange={setPaymentAccount}
                    />
                    {paymentMethod !== 'cash' && (
                      <Input
                        label={paymentMethod === 'cheque' ? 'Cheque no. (optional)' : 'Reference no. (optional)'}
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                      />
                    )}
                  </div>
                )}
              </>
            )}

            <MoreFields label="Extra discount, delivery and other charges" startOpen={hasCharges}>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Input
                  label="Extra discount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={extraDiscount}
                  onChange={(e) => setExtraDiscount(e.target.value)}
                />
                <Input
                  label="Delivery"
                  type="number"
                  min="0"
                  step="0.01"
                  value={shippingCharges}
                  onChange={(e) => setShippingCharges(e.target.value)}
                />
                <Input
                  label="Packing"
                  type="number"
                  min="0"
                  step="0.01"
                  value={packagingCharges}
                  onChange={(e) => setPackagingCharges(e.target.value)}
                />
                <Input
                  label="Other charges"
                  type="number"
                  min="0"
                  step="0.01"
                  value={additionalCharges}
                  onChange={(e) => setAdditionalCharges(e.target.value)}
                />
              </div>
            </MoreFields>

            <MoreFields
              label="Notes, terms and signature"
              startOpen={Boolean(saved && (saved.notes || saved.termsAndConditions || saved.internalRemarks))}
            >
              <Textarea
                label="Note to the customer (optional)"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Thank you for your order"
              />
              <Select
                label="Saved terms"
                value={savedTerms.find((t) => t.body === termsAndConditions)?.id ?? ''}
                onChange={(e) => setTermsAndConditions(savedTerms.find((t) => t.id === e.target.value)?.body ?? '')}
                addNewLabel="New terms"
                onAddNew={() => setTermsOpen(true)}
              >
                <option value="">None</option>
                {savedTerms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </Select>
              <Textarea
                label="Terms printed on the bill (optional)"
                value={termsAndConditions}
                onChange={(e) => setTermsAndConditions(e.target.value)}
                placeholder="Goods can be returned within 7 days with this bill."
              />
              <Input
                label="Note for your team, never printed (optional)"
                value={internalRemarks}
                onChange={(e) => setInternalRemarks(e.target.value)}
              />
              <SignatureSection signature={signature} />
            </MoreFields>
          </div>

          <div>
            <Sums
              rows={[
                { label: 'Items', value: money(preview.subtotal) },
                ...(preview.lineDiscount.gt(0)
                  ? [{ label: 'Discount on items', value: `-${money(preview.lineDiscount)}` }]
                  : []),
                ...(Number(extraDiscount) > 0
                  ? [{ label: 'Extra discount', value: `-${money(toDecimal(extraDiscount))}` }]
                  : []),
                ...(gstEnabled
                  ? isInterState
                    ? [{ label: 'IGST', value: money(preview.tax) }]
                    : [
                        { label: 'CGST', value: money(preview.tax.div(2)) },
                        { label: 'SGST', value: money(preview.tax.div(2)) },
                      ]
                  : []),
                ...(chargesTotal.gt(0) ? [{ label: 'Delivery and other charges', value: money(chargesTotal) }] : []),
                { label: 'Total', value: money(grandTotal), total: true },
                ...(takesPayment
                  ? [
                      { label: 'Paid now', value: money(amountPaidNum) },
                      {
                        label: 'Still to pay',
                        value: money(balanceDue),
                        tone: balanceDue.gt(0) ? ('warning' as const) : undefined,
                      },
                    ]
                  : []),
              ]}
            />
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => save(false)}
                isLoading={saveMutation.isPending && !saveMutation.variables}
                disabled={saveMutation.isPending}
              >
                {saved ? 'Save draft' : 'Save as a draft'}
              </Button>
              <Button
                onClick={() => save(true)}
                isLoading={saveMutation.isPending && saveMutation.variables}
                disabled={saveMutation.isPending}
              >
                Save {docName.toLowerCase()}
              </Button>
            </div>
          </div>
        </div>
      </Sheet>

      <Modal open={cameraOpen} onClose={() => setCameraOpen(false)} title="Scan a barcode">
        {cameraError ? (
          <p className="text-sm text-status-warningText">{cameraError}</p>
        ) : (
          <div className="rounded-md overflow-hidden border border-line bg-black aspect-video">
            <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
          </div>
        )}
      </Modal>
      {freeItemsDialog}
      <QuickAddTermsModal
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onCreated={(t) => setTermsAndConditions(t.body)}
      />
      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        variant="company"
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          handleCustomerChange(cust.id, cust);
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
        onClose={() => {
          setProdQuickOpen(false);
          setPendingProdLineIdx(null);
        }}
        initialName={prodInitialName}
        onCreated={(prod) => {
          const [item] = toSellableItems(prod);
          if (pendingProdLineIdx !== null) setLineItem(pendingProdLineIdx, item);
          else addMatchedItem(item);
          setPendingProdLineIdx(null);
        }}
      />
    </div>
  );
}
