import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal } from 'decimal.js';
import { Barcode, Camera, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { BusinessGstinSetup } from '../../components/BusinessGstinSetup';
import { DiscountInput, discountProblem, type DiscountType } from '../../components/DiscountInput';
import {
  QuickAddCustomerModal,
  QuickAddProductModal,
  QuickAddTermsDrawer,
  QuickAddWarehouseModal,
  type TermsTemplate,
} from '../../components/quick-add';
import { SignatureSection, useDocumentSignature } from '../../components/SignatureSection';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader } from '../../components/ui/Card';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import {
  findSellableItem,
  sellableKey,
  toSellableItems,
  useSellableItems,
  type SellableItem,
} from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Customer, PaginatedData, SalesInvoice, SalesInvoiceItem } from '../../types/api';
import { calcLine, canChargeGst, toDecimal } from '../../utils/billing';
import { clampEndDate } from '../../utils/dates';
import { formatCurrency, formatNumber, hasSellingPrice, todayIso } from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { resolveImageUrl } from '../../utils/imageUrl';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface InvoiceLine {
  /** Matches SellableItem.key; empty until a product is picked. */
  key: string;
  productId: string;
  variantId: string | null;
  batchId: string | null;
  name: string;
  unit: string;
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
  description: '',
  hsnSac: null,
  quantity: '1',
  unitPrice: '',
  discountType: 'percent',
  discount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

const CELL_INPUT =
  'w-full h-9 px-2.5 rounded-md border border-line-strong bg-surface text-ink text-sm placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand';

/** These documents never take a payment. */
const NON_RECEIVABLE_DOCS = ['proforma', 'export_proforma', 'dispatch_challan'];

const plain = (value: string | null | undefined) => String(Number(value ?? 0));

function toInvoiceLine(item: SalesInvoiceItem): InvoiceLine {
  const discountType = item.discountType ?? 'percent';
  return {
    key: sellableKey(item.productId, item.variantId),
    productId: item.productId,
    variantId: item.variantId ?? null,
    batchId: item.batchId ?? null,
    name: item.productNameSnapshot,
    unit: item.unitNameSnapshot,
    description: item.descriptionSnapshot ?? '',
    hsnSac: item.hsnSacSnapshot ?? null,
    quantity: plain(item.quantity),
    unitPrice: plain(item.unitPrice),
    discountType,
    discount: plain(discountType === 'amount' ? item.discountAmount : item.discountPercent),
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
          ? 'Loading draft invoice...'
          : draftQ.data
            ? `${draftQ.data.invoice.invoiceNumber} is no longer a draft, so it cannot be edited.`
            : (apiErrorMessage(draftQ.error) ?? 'Could not load this invoice.')}
      </p>
      {!draftQ.isLoading && (
        <Link to={draftQ.data ? `/sales/invoices/${id}` : '/sales/invoices'} className="text-brand hover:underline">
          {draftQ.data ? 'Open the invoice' : 'Back to All Invoices'}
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

  const [customerId, setCustomerId] = useState(saved?.customerId ?? '');
  const [walkInCustomerName, setWalkInCustomerName] = useState(
    saved && !saved.customerId ? saved.customerNameSnapshot : 'Walk-in Customer',
  );
  const { warehouses, warehouseId, selectedWarehouse, setWarehouseId, addWarehouse } =
    useWarehouseChoice('sell', true, saved?.warehouseId ?? '');
  const { items: sellable, isLoading: sellableLoading } = useSellableItems(warehouseId);
  const [invoiceDate, setInvoiceDate] = useState(saved?.invoiceDate ?? todayIso());
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? '');
  const [customerPoNumber, setCustomerPoNumber] = useState(saved?.customerPoNumber ?? '');
  const [paymentTerms, setPaymentTerms] = useState(saved?.paymentTerms ?? 'Due on Receipt');
  const [placeOfSupply, setPlaceOfSupply] = useState(saved?.placeOfSupply ?? activeOrg?.state ?? '');
  const [extraDiscount, setExtraDiscount] = useState(draft ? headerDiscount(draft) : '0');
  const [shippingCharges, setShippingCharges] = useState(plain(saved?.shippingCharges));
  const [packagingCharges, setPackagingCharges] = useState(plain(saved?.packagingCharges));
  const [additionalCharges, setAdditionalCharges] = useState(plain(saved?.additionalCharges));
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

  const [paymentMode, setPaymentMode] = useState<'full' | 'partial' | 'credit'>('full');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card' | 'bank_transfer'>('cash');
  const [partialAmount, setPartialAmount] = useState('0');
  const [paymentRef, setPaymentRef] = useState('');

  const [lines, setLines] = useState<InvoiceLine[]>(draft?.items.map(toInvoiceLine) ?? [EMPTY_LINE]);

  const customersQ = useQuery({
    queryKey: ['customers-billing', activeOrg?.organizationId],
    queryFn: () => apiClient.get<PaginatedData<Customer>>('/customers?limit=100&status=active'),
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
    if (cust?.state) {
      setPlaceOfSupply(cust.state);
    }
  };

  const newLine = (item: SellableItem): InvoiceLine => ({
    ...EMPTY_LINE,
    key: item.key,
    productId: item.productId,
    variantId: item.variantId,
    name: item.name,
    unit: item.unit,
    description: item.description ?? '',
    hsnSac: item.hsnSac,
    unitPrice: hasSellingPrice(item.sellingPrice) ? String(Number(item.sellingPrice)) : '',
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
  const addMatchedItem = (item: SellableItem) => {
    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.key === item.key);
      if (existingIdx >= 0) {
        return prev.map((l, i) =>
          i === existingIdx ? { ...l, quantity: String(Number(l.quantity || 0) + 1) } : l,
        );
      }
      const emptyIdx = prev.findIndex((l) => !l.productId);
      if (emptyIdx >= 0) return prev.map((l, i) => (i === emptyIdx ? newLine(item) : l));
      return [...prev, newLine(item)];
    });
  };

  const lookupCode = async (rawCode: string) => {
    if (!rawCode.trim()) return;
    try {
      addMatchedItem(await findSellableItem(rawCode, warehouseId, sellable));
      setBarcodeInput('');
    } catch (err) {
      showToast('error', 'Product not found', apiErrorMessage(err));
    }
  };

  const changeWarehouse = (id: string) => {
    setWarehouseId(id);
    // A batch belongs to one warehouse.
    setLines((prev) => prev.map((l) => ({ ...l, batchId: null })));
  };

  const handleBarcodeScan = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    await lookupCode(barcodeInput);
  };

  useEffect(() => {
    if (!cameraOpen) return;
    setCameraError('');
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not supported on this device or browser. Use keyboard barcode scanner or type SKU.');
        return;
      }
      const BarcodeDetectorCtor = (window as unknown as { BarcodeDetector?: new () => { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      if (!BarcodeDetectorCtor) {
        setCameraError('Browser BarcodeDetector API is unavailable here. Use USB scanner input or type barcode/SKU manually.');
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
        setCameraError('Could not access camera. Ensure camera permission is granted or use keyboard scanner.');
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
    if (!stocked) return `Not stocked in ${selectedWarehouse.name}`;
    return Number(line.quantity) > Number(stocked.stock)
      ? `Only ${formatNumber(stocked.stock, 3)} ${line.unit} available`
      : null;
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
      if (validLines.length === 0) throw new FormError('Add at least one product to the invoice');
      assertQuantities(validLines);
      if (dueDate && dueDate < invoiceDate) {
        throw new FormError('Due date cannot be before the invoice date');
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
        : apiClient.post<{ invoice: { id: string } }>('/sales/invoices', payload);
    },
    onSuccess: (res, finalizeImmediately) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', finalizeImmediately ? 'Invoice finalized' : 'Draft invoice saved');
      navigate(`/sales/invoices/${res.invoice.id}`);
    },
    onError: (err) => showToast('error', 'Could not save invoice', apiErrorMessage(err)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={saved ? `Edit Draft ${saved.invoiceNumber}` : 'Create Sales Invoice'}
        subtitle="Fast billing with automatic GST calculation and atomic stock updates"
      />

      <Card className="p-5 space-y-5">
        {!canChargeGst(activeOrg) && <BusinessGstinSetup />}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Select
            label="Company"
            value={customerId}
            onChange={(e) => handleCustomerChange(e.target.value)}
            addNewLabel="Add New Company"
            onAddNew={
              canAddCustomer
                ? (q) => {
                    setCustInitialName(q);
                    setCustQuickOpen(true);
                  }
                : undefined
            }
          >
            <option value="">Select Company</option>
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
              label="Buyer Name (No Company)"
              value={walkInCustomerName}
              onChange={(e) => setWalkInCustomerName(e.target.value)}
            />
          )}

          <Select
            label="Dispatch Warehouse"
            value={warehouseId}
            onChange={(e) => changeWarehouse(e.target.value)}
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

          <Input
            label="Invoice Date"
            type="date"
            value={invoiceDate}
            onChange={(e) => {
              setInvoiceDate(e.target.value);
              setDueDate((due) => clampEndDate(due, e.target.value));
            }}
          />
          <Input
            label="Due Date"
            type="date"
            min={invoiceDate}
            error={dueDate && dueDate < invoiceDate ? 'Before the invoice date' : undefined}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
          <Input
            label="Company PO / Ref #"
            placeholder="Optional PO #"
            value={customerPoNumber}
            onChange={(e) => setCustomerPoNumber(e.target.value)}
          />
          <Input
            label="Payment Terms"
            value={paymentTerms}
            onChange={(e) => setPaymentTerms(e.target.value)}
          />
          <Input
            label="Place of Supply (State)"
            value={placeOfSupply}
            onChange={(e) => setPlaceOfSupply(e.target.value)}
            description={
              gstEnabled
                ? isInterState
                  ? 'Inter-state supply: IGST applies'
                  : 'Intra-state supply: CGST + SGST applies'
                : 'Printed on the bill'
            }
          />
        </div>

        {company && (
          <div className="flex items-center gap-3 p-3 rounded-md border border-line">
            {company.logoUrl && (
              <img
                src={resolveImageUrl(company.logoUrl)}
                alt={`${company.name} logo`}
                className="h-12 w-24 shrink-0 object-contain"
              />
            )}
            <div className="min-w-0 text-xs text-ink-secondary">
              <p className="text-sm font-semibold text-ink">{company.name}</p>
              <p>
                {[company.gstin && `GSTIN: ${company.gstin}`, company.phone, company.email, company.billingAddress]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-bg p-3 rounded-md border border-line">
          <div className="flex items-center gap-2 flex-1 max-w-lg">
            <div className="relative flex-1">
              <Barcode className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                onKeyDown={handleBarcodeScan}
                placeholder="Scan barcode or type SKU and press Enter..."
                className="w-full h-9 pl-9 pr-3 rounded-md border border-line-strong bg-surface text-sm text-ink"
              />
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setCameraOpen(true)}>
              <Camera className="h-3.5 w-3.5" />
              Camera
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto border border-line rounded-md">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-bg border-b border-line text-xs font-semibold text-ink-secondary">
                <th className="p-2.5 min-w-[230px]">Product</th>
                <th className="p-2.5 w-24">Qty</th>
                <th className="p-2.5 w-28">Rate</th>
                <th className="p-2.5 w-32">Discount</th>
                {gstEnabled && <th className="p-2.5 w-40">GST %</th>}
                <th className="p-2.5 w-28 text-right">Amount</th>
                <th className="p-2.5 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((line, idx) => {
                const stocked = sellable.find((s) => s.key === line.key);
                const problem = lineProblem(line);
                const itemLabel = line.name || `line ${idx + 1}`;

                return (
                  <tr key={idx}>
                    <td className="p-2">
                      <Select
                        searchable
                        aria-label={`Product line ${idx + 1}`}
                        value={line.key}
                        onChange={(e) => setLineItem(idx, sellable.find((s) => s.key === e.target.value))}
                        addNewLabel="Add New Product"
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
                        <option value="">Select Product</option>
                        {line.key && !stocked && <option value={line.key}>{line.name}</option>}
                        {sellable.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.name} ({p.sku}) | Stock: {formatNumber(p.stock, 3)} {p.unit}
                          </option>
                        ))}
                      </Select>
                      {problem ? (
                        <p className="text-[11px] text-status-errorText mt-1">{problem}</p>
                      ) : (
                        stocked && (
                          <p className="text-[11px] text-ink-secondary mt-1">
                            Available: {formatNumber(stocked.stock, 3)} {stocked.unit}
                          </p>
                        )
                      )}
                    </td>
                    <td className="p-2 align-top">
                      <input
                        {...quantityInputProps(line.unit)}
                        aria-label={`Quantity for ${itemLabel}`}
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        className={CELL_INPUT}
                      />
                    </td>
                    <td className="p-2 align-top">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Rate"
                        aria-label={`Rate for ${itemLabel}`}
                        value={line.unitPrice}
                        onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                        className={CELL_INPUT}
                      />
                    </td>
                    <td className="p-2 align-top">
                      <DiscountInput
                        type={line.discountType}
                        value={line.discount}
                        itemLabel={itemLabel}
                        onChange={(patch) => updateLine(idx, patch)}
                      />
                    </td>
                    {gstEnabled && (
                      <td className="p-2 align-top">
                        <GstSelect
                          size="sm"
                          aria-label={`GST for ${itemLabel}`}
                          value={line.gst}
                          onChange={(gst) => updateLine(idx, { gst })}
                        />
                      </td>
                    )}
                    <td className="p-2 align-top text-right text-sm font-medium pt-3.5">
                      {formatCurrency(calcInvoiceLine(line).total.toFixed(2), currency)}
                    </td>
                    <td className="p-2 align-top text-center pt-3">
                      {lines.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove ${itemLabel}`}
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-ink-muted hover:text-status-errorText"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setLines((prev) => [...prev, EMPTY_LINE])}
        >
          <Plus className="h-3.5 w-3.5" />
          Add Item
        </Button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3 border-t border-line">
          <div className="space-y-4">
            {takesPayment && (
              <div className="p-4 bg-surface-bg border border-line rounded-md space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Payment Details (on Finalize)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Select
                    label="Payment Status"
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value as typeof paymentMode)}
                  >
                    <option value="full">Full Payment</option>
                    <option value="partial">Partial Payment</option>
                    <option value="credit">Credit / Unpaid</option>
                  </Select>

                  {paymentMode !== 'credit' && (
                    <Select
                      label="Method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                      <option value="bank_transfer">Bank Transfer</option>
                    </Select>
                  )}

                  {paymentMode === 'partial' && (
                    <Input
                      label="Amount Received"
                      type="number"
                      min="0"
                      step="0.01"
                      value={partialAmount}
                      onChange={(e) => setPartialAmount(e.target.value)}
                    />
                  )}

                  {paymentMode !== 'credit' && (
                    <Input
                      label="Reference #"
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="UPI / Txn ID"
                    />
                  )}
                </div>
              </div>
            )}

            <SignatureSection signature={signature} />

            <Textarea
              label="Invoice Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Thank you for your business"
            />
            <Select
              label="Saved Terms"
              value={savedTerms.find((t) => t.body === termsAndConditions)?.id ?? ''}
              onChange={(e) => setTermsAndConditions(savedTerms.find((t) => t.id === e.target.value)?.body ?? '')}
              addNewLabel="Add Terms"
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
              label="Terms & Conditions (Printed)"
              value={termsAndConditions}
              onChange={(e) => setTermsAndConditions(e.target.value)}
              placeholder="Goods once sold will not be taken back unless defective."
            />
            <Input
              label="Internal Remarks (Not Printed)"
              value={internalRemarks}
              onChange={(e) => setInternalRemarks(e.target.value)}
              placeholder="Internal dispatch or salesperson note"
            />
          </div>

          <div className="bg-surface-bg border border-line rounded-md p-4 space-y-2 h-fit">
            <div className="flex justify-between text-sm">
              <span className="text-ink-secondary">Subtotal</span>
              <span>{formatCurrency(preview.subtotal.toFixed(2), currency)}</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-ink-secondary">Item Discounts</span>
              <span>-{formatCurrency(preview.lineDiscount.toFixed(2), currency)}</span>
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-ink-secondary">Additional Discount</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={extraDiscount}
                onChange={(e) => setExtraDiscount(e.target.value)}
                className="w-28 h-9 px-2.5 text-right rounded-md border border-line-strong bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-ink-secondary">Shipping Charges</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={shippingCharges}
                onChange={(e) => setShippingCharges(e.target.value)}
                className="w-28 h-9 px-2.5 text-right rounded-md border border-line-strong bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-ink-secondary">Packaging Charges</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={packagingCharges}
                onChange={(e) => setPackagingCharges(e.target.value)}
                className="w-28 h-9 px-2.5 text-right rounded-md border border-line-strong bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-ink-secondary">Additional Charges</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={additionalCharges}
                onChange={(e) => setAdditionalCharges(e.target.value)}
                className="w-28 h-9 px-2.5 text-right rounded-md border border-line-strong bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
            </div>
            {gstEnabled && (
              isInterState ? (
                <div className="flex justify-between text-sm">
                  <span className="text-ink-secondary">IGST</span>
                  <span>{formatCurrency(preview.tax.toFixed(2), currency)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-secondary">CGST</span>
                    <span>{formatCurrency(preview.tax.div(2).toFixed(2), currency)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-ink-secondary">SGST</span>
                    <span>{formatCurrency(preview.tax.div(2).toFixed(2), currency)}</span>
                  </div>
                </>
              )
            )}
            <div className="flex justify-between text-base font-semibold border-t border-line pt-2">
              <span>Grand Total</span>
              <span>{formatCurrency(grandTotal.toFixed(2), currency)}</span>
            </div>
            <div className="flex justify-between text-sm text-status-successText">
              <span>Amount Paid</span>
              <span>{formatCurrency(amountPaidNum, currency)}</span>
            </div>
            <div className="flex justify-between text-sm font-medium text-status-warningText">
              <span>Balance Due</span>
              <span>{formatCurrency(balanceDue.toFixed(2), currency)}</span>
            </div>

            <div className="pt-3 flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => saveMutation.mutate(false)}
                isLoading={saveMutation.isPending}
              >
                {saved ? 'Save Draft' : 'Save as Draft'}
              </Button>
              <Button
                onClick={() => saveMutation.mutate(true)}
                isLoading={saveMutation.isPending}
              >
                Generate &amp; Finalize Invoice
              </Button>
            </div>
          </div>
        </div>
      </Card>

      <Modal open={cameraOpen} onClose={() => setCameraOpen(false)} title="Camera Barcode Scanner">
        <div className="space-y-3">
          {cameraError ? (
            <div className="p-3 rounded bg-status-warningBg border border-status-warningBorder text-xs text-status-warningText">
              {cameraError}
            </div>
          ) : (
            <div className="rounded overflow-hidden border border-line bg-black aspect-video">
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              placeholder="Or type barcode / SKU manually..."
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
            />
            <Button
              type="button"
              onClick={async () => {
                await lookupCode(barcodeInput);
                setCameraOpen(false);
              }}
            >
              Add Item
            </Button>
          </div>
        </div>
      </Modal>
      <QuickAddTermsDrawer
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
