import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal } from 'decimal.js';
import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  QuickAddSupplierModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { ExpiryMark, ExpiryPopup, NO_DATES, packPayload, type PackDates } from '../../components/ExpiryPopup';
import { ItemPicker } from '../../components/ItemPicker';
import { AccountChoice, MethodOptions, type PaymentMethod } from '../../components/PaymentFields';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader, Sheet, Sums } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { UnitChoice } from '../../components/UnitChoice';
import { useRateCheck } from '../../components/useRateCheck';
import { sellableKey, useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Purchase, Supplier } from '../../types/api';
import { calcLine, canChargeGst, toDecimal } from '../../utils/billing';
import { clampEndDate } from '../../utils/dates';
import { formatCurrency, plainNumber, todayIso } from '../../utils/format';
import { toGstChoice, type GstChoice, type GstType } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface PurchaseLine {
  item: SellableItem | null;
  /** Bought in single pieces out of a full unit. */
  loose: boolean;
  dates: PackDates;
  quantity: string;
  unitCost: string;
  discountAmount: string;
  gst: GstChoice;
}

const EMPTY_LINE: PurchaseLine = {
  item: null,
  loose: false,
  dates: NO_DATES,
  quantity: '1',
  unitCost: '',
  discountAmount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

interface DraftPurchase {
  purchase: Purchase;
  items: Array<{
    productId: string;
    variantId: string | null;
    productNameSnapshot: string;
    skuSnapshot: string;
    unitNameSnapshot: string;
    piecesPerUnit: number | string;
    trackBatches: boolean;
    batchNumber: string | null;
    manufacturingDate: string | null;
    expiryDate: string | null;
    quantity: string;
    unitCost: string;
    discountAmount: string;
    gstType: GstType | null;
    taxRate: string;
  }>;
}

/** A saved line. What the product list knows about the product is filled in once the list is here. */
const toLine = (i: DraftPurchase['items'][number]): PurchaseLine => ({
  item: {
    key: sellableKey(i.productId, i.variantId),
    productId: i.productId,
    variantId: i.variantId,
    name: i.productNameSnapshot,
    sku: i.skuSnapshot,
    barcode: null,
    description: null,
    hsnSac: null,
    sellingPrice: null,
    trackBatches: i.trackBatches,
    taxRate: i.taxRate,
    isTaxExempt: false,
    unitShortName: i.unitNameSnapshot,
    looseUnitShortName: i.unitNameSnapshot,
    piecesPerUnit: Number(i.piecesPerUnit),
    stock: '0',
  },
  loose: Number(i.piecesPerUnit) > 1,
  dates: {
    expiryDate: i.expiryDate ?? '',
    batchNumber: i.batchNumber ?? '',
    manufacturingDate: i.manufacturingDate ?? '',
  },
  quantity: plainNumber(i.quantity),
  unitCost: plainNumber(i.unitCost),
  discountAmount: plainNumber(i.discountAmount),
  gst: toGstChoice(i),
});

/** Enters a supplier's bill, or edits a saved draft when the address has its id. */
export function PurchaseEntryPage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg } = useAuth();
  const draftQ = useQuery({
    queryKey: ['purchase-draft', activeOrg?.organizationId, id],
    queryFn: () => apiClient.get<DraftPurchase>(`/purchases/${id}`),
    enabled: Boolean(id),
    // The form keeps its own copy, so it must start from fresh data and not be reloaded.
    gcTime: 0,
    staleTime: Infinity,
  });

  if (!id) return <PurchaseForm key="new" />;
  if (draftQ.data?.purchase.status === 'draft') return <PurchaseForm key={id} draft={draftQ.data} />;
  return (
    <Card className="p-5 text-sm text-ink-secondary space-y-2">
      <p>
        {draftQ.isLoading
          ? 'Opening the draft'
          : draftQ.data
            ? `The goods of ${draftQ.data.purchase.purchaseNumber} are in stock, so the bill cannot be edited. Cancel it and enter it again if it is wrong.`
            : (apiErrorMessage(draftQ.error) ?? 'This bill could not be opened.')}
      </p>
      {!draftQ.isLoading && (
        <Link to={draftQ.data ? `/purchases/${id}` : '/purchases'} className="font-semibold text-brand hover:underline">
          {draftQ.data ? 'Open the bill' : 'All purchase bills'}
        </Link>
      )}
    </Card>
  );
}

function PurchaseForm({ draft }: { draft?: DraftPurchase }) {
  const saved = draft?.purchase;
  const { activeOrg, hasPermission } = useAuth();
  const [searchParams] = useSearchParams();
  const canPay = hasPermission('payments_made:create');
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currency = activeOrg?.currency || 'INR';

  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitialName, setSupInitialName] = useState('');
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);

  const [supplierId, setSupplierId] = useState(saved?.supplierId ?? searchParams.get('supplierId') ?? '');
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice(
    'stock',
    true,
    saved?.warehouseId ?? '',
  );
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState(saved?.supplierInvoiceNumber ?? '');
  const [purchaseDate, setPurchaseDate] = useState(saved?.purchaseDate ?? todayIso());
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? '');
  const [discountAmount, setDiscountAmount] = useState(() =>
    draft
      ? draft.items
          .reduce((left, i) => left.minus(i.discountAmount), new Decimal(draft.purchase.discountAmount))
          .toString()
      : '0',
  );
  const [freight, setFreight] = useState(plainNumber(saved?.shippingCharges));
  const [otherCharges, setOtherCharges] = useState(plainNumber(saved?.additionalCharges));
  const [roundOff, setRoundOff] = useState(plainNumber(saved?.roundOff));
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [receiveImmediately, setReceiveImmediately] = useState(!saved);
  const [paidAmount, setPaidAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [accountId, setAccountId] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');

  const [lines, setLines] = useState<PurchaseLine[]>(draft?.items.map(toLine) ?? [EMPTY_LINE]);
  // The same key for the same lines, so a second press never makes a second bill.
  const saveKey = useMemo(() => `purchase-${Date.now()}-${Math.random()}`, [lines]);
  const { checkRates, freeItemsDialog } = useRateCheck('Did you get this free?');
  /** The line whose expiry date is being asked for. */
  const [datesFor, setDatesFor] = useState<number | null>(null);

  const suppliersQ = useQuery({
    queryKey: ['suppliers-select', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Supplier>('/suppliers?status=active'),
  });

  const items = useCatalogItems();
  const suppliersList = mergeCreated(suppliersQ.data?.items, extraSuppliers);
  const supplier = suppliersList.find((s) => s.id === supplierId);
  // A supplier without a GSTIN charges no GST.
  const hasGst = supplier ? Boolean(supplier.gstin) : !saved || Boolean(saved.supplierGstinSnapshot);

  useEffect(() => {
    if (items.length === 0) return;
    setLines((prev) =>
      prev.map((l) => (l.item ? { ...l, item: items.find((i) => i.key === l.item?.key) ?? l.item } : l)),
    );
  }, [items]);

  /** What one unit of the line costs: a full unit, or one piece out of it. */
  const costOf = (item: SellableItem, loose: boolean) => {
    const cost = Number(item.purchasePrice ?? 0) / (loose ? item.piecesPerUnit || 1 : 1);
    return cost > 0 ? String(Number(cost.toFixed(2))) : '';
  };

  /** A hint when a product costs more than it is sold for. */
  const dearerThanSold = ({ item, loose, unitCost }: PurchaseLine) => {
    const sold = Number(item?.sellingPrice ?? 0);
    if (!item || !sold) return null;
    const cost = Number(unitCost) * (loose ? item.piecesPerUnit || 1 : 1);
    return cost > sold ? `You sell one ${item.unitShortName} at ${formatCurrency(sold, currency)}` : null;
  };
  const unitOf = (line: PurchaseLine) =>
    line.loose ? line.item?.looseUnitShortName : line.item?.unitShortName;

  const updateLine = (index: number, patch: Partial<PurchaseLine>) => {
    setLines((prev) => prev.map((l, idx) => (idx === index ? { ...l, ...patch } : l)));
  };

  const lacksDate = (l: PurchaseLine) => Boolean(l.item?.trackBatches && !l.dates.expiryDate);

  /** Saves the dates of one line and goes on to the next line that has none yet. */
  const saveDates = (dates: PackDates) => {
    if (datesFor === null) return;
    updateLine(datesFor, { dates });
    const next = lines.findIndex((l, i) => i !== datesFor && lacksDate(l));
    setDatesFor(receiveImmediately && next >= 0 ? next : null);
  };

  const calcPurchaseLine = (l: PurchaseLine) =>
    calcLine({
      quantity: l.quantity,
      unitPrice: l.unitCost,
      discountType: 'amount',
      discount: l.discountAmount,
      taxRate: l.gst.taxRate,
      gstEnabled: hasGst,
    });

  const previewTotals = lines.map(calcPurchaseLine).reduce(
    (acc, line) => ({
      subtotal: acc.subtotal.plus(line.gross),
      discount: acc.discount.plus(line.discount),
      tax: acc.tax.plus(line.tax),
      total: acc.total.plus(line.total),
    }),
    { subtotal: new Decimal(0), discount: new Decimal(0), tax: new Decimal(0), total: new Decimal(0) },
  );

  const charges = toDecimal(freight).plus(toDecimal(otherCharges));
  const netGrandTotal = Decimal.max(
    0,
    previewTotals.total.minus(toDecimal(discountAmount)).plus(charges).plus(toDecimal(roundOff)),
  );
  const paysNow = receiveImmediately && canPay;
  const overpaid = paysNow && toDecimal(paidAmount).gt(netGrandTotal.toFixed(2));

  const submitMutation = useMutation({
    mutationFn: async () => {
      const validLines = lines.flatMap((l) => (l.item ? [{ ...l, item: l.item }] : []));
      if (!supplierId) throw new FormError('Choose the supplier');
      if (validLines.length === 0) throw new FormError('Add at least one product');
      assertQuantities(validLines.map((l) => ({ name: l.item.name, quantity: l.quantity, unit: unitOf(l) })));
      const undated = receiveImmediately ? lines.findIndex(lacksDate) : -1;
      if (undated >= 0) {
        setDatesFor(undated);
        throw new FormError(`Enter the expiry date of ${lines[undated].item?.name}`);
      }
      if (dueDate && dueDate < purchaseDate) {
        throw new FormError('The last day to pay cannot be before the bill date');
      }

      if (overpaid) throw new FormError('The amount paid is more than the total');
      const initialPayment =
        paysNow && Number(paidAmount) > 0
          ? {
              amount: Number(paidAmount),
              paymentMethod,
              bankAccountId: accountId || undefined,
              referenceNumber: referenceNumber || undefined,
            }
          : undefined;

      const payload = {
        supplierId,
        warehouseId: warehouseId || undefined,
        supplierInvoiceNumber: supplierInvoiceNumber || undefined,
        purchaseDate,
        dueDate: dueDate || undefined,
        discountAmount: Number(discountAmount || 0),
        notes: notes || undefined,
        shippingCharges: Number(freight || 0),
        additionalCharges: Number(otherCharges || 0),
        roundOff: Number(roundOff || 0),
        items: validLines.map((l) => ({
          productId: l.item.productId,
          variantId: l.item.variantId,
          loose: l.loose,
          ...(l.item.trackBatches && packPayload(l.dates)),
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
          discountAmount: Number(l.discountAmount || 0),
          gstType: hasGst ? l.gst.gstType : 'NOT_APPLICABLE',
          taxRate: hasGst ? Number(l.gst.taxRate) : 0,
        })),
      };
      if (!saved) {
        return apiClient.post<{ purchase: { id: string } }>('/purchases', {
          ...payload,
          receiveImmediately,
          initialPayment,
          idempotencyKey: saveKey,
        });
      }
      await apiClient.put(`/purchases/${saved.id}`, payload);
      if (receiveImmediately) await apiClient.post(`/purchases/${saved.id}/receive`, { initialPayment });
      return { purchase: { id: saved.id } };
    },
    onSuccess: (res) => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      showToast('success', receiveImmediately ? 'Purchase saved and stock added' : 'Draft saved');
      navigate(`/purchases/${res.purchase.id}`);
    },
    onError: (err) => showToast('error', 'The purchase was not saved', apiErrorMessage(err)),
  });

  const save = () =>
    checkRates(
      lines.flatMap((l) => (l.item ? [{ name: l.item.name, unitPrice: l.unitCost }] : [])),
      () => submitMutation.mutate(),
    );

  const lineColumns: ColumnDef<{ line: PurchaseLine; idx: number }>[] = [
    {
      key: 'product',
      header: 'Product',
      render: ({ line, idx }) => {
        const problem = line.item ? quantityProblem(line.quantity, unitOf(line)) : null;
        return (
          <div className="min-w-[14rem] space-y-1.5">
            <ItemPicker
              ariaLabel={`Product ${idx + 1}`}
              items={items}
              value={line.item}
              onChange={(item) => {
                updateLine(idx, {
                  item,
                  loose: false,
                  dates: NO_DATES,
                  unitCost: item ? costOf(item, false) : '',
                  gst: item ? toGstChoice(item) : EMPTY_LINE.gst,
                });
                if (item?.trackBatches && receiveImmediately) setDatesFor(idx);
              }}
            />
            {problem && <p className="text-xs text-status-errorText">{problem}</p>}
            {line.item?.trackBatches && (
              <ExpiryMark
                value={line.dates}
                product={line.item.name}
                missing={receiveImmediately ? undefined : 'Expiry date: when the goods arrive'}
                onOpen={() => setDatesFor(idx)}
              />
            )}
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
            {...quantityInputProps(unitOf(line))}
            aria-label={`Quantity ${idx + 1}`}
            value={line.quantity}
            onChange={(e) => updateLine(idx, { quantity: e.target.value })}
          />
          <UnitChoice
            item={line.item ?? undefined}
            unit={unitOf(line) ?? ''}
            loose={line.loose}
            itemLabel={line.item?.name ?? `item ${idx + 1}`}
            onChange={(loose) => line.item && updateLine(idx, { loose, unitCost: costOf(line.item, loose) })}
          />
        </div>
      ),
    },
    {
      key: 'unitCost',
      header: 'Rate',
      render: ({ line, idx }) => (
        <div className="w-28">
          <Input
            type="number"
            min="0"
            step="0.01"
            aria-label={`Rate ${idx + 1}`}
            value={line.unitCost}
            onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
          />
          {dearerThanSold(line) && (
            <p className="mt-1 whitespace-normal text-xs text-status-warningText">{dearerThanSold(line)}</p>
          )}
        </div>
      ),
    },
    {
      key: 'discountAmount',
      header: 'Discount (₹)',
      render: ({ line, idx }) => (
        <div className="w-24">
          <Input
            type="number"
            min="0"
            step="0.01"
            aria-label={`Discount ${idx + 1}`}
            value={line.discountAmount}
            onChange={(e) => updateLine(idx, { discountAmount: e.target.value })}
          />
        </div>
      ),
    },
    ...(hasGst
      ? [
          {
            key: 'gst',
            header: 'GST',
            render: ({ line, idx }: { line: PurchaseLine; idx: number }) => (
              <div className="w-40 max-w-full">
                <GstSelect
                  aria-label={`GST ${idx + 1}`}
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
      render: ({ line }) => (
        <span className="font-semibold">{formatCurrency(calcPurchaseLine(line).total.toFixed(2), currency)}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ idx }) =>
        lines.length > 1 && (
          <RowActions>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remove item ${idx + 1}`}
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
        title={saved ? `Edit draft ${saved.purchaseNumber}` : 'New purchase'}
        subtitle="Enter the bill your supplier gave you."
      />

      <Sheet title="1. The bill">
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <Select
            label="Supplier"
            required
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            addNewLabel="New supplier"
            onAddNew={
              hasPermission('vendors:create')
                ? (q) => {
                    setSupInitialName(q);
                    setSupQuickOpen(true);
                  }
                : undefined
            }
          >
            <option value="">Choose a supplier</option>
            {saved && !supplier && supplierId === saved.supplierId && (
              <option value={saved.supplierId}>{saved.supplierNameSnapshot}</option>
            )}
            {suppliersList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select
            label="Put the stock in"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            addNewLabel="New warehouse"
            onAddNew={
              hasPermission('warehouses:create')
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
            label="Their bill no. (optional)"
            value={supplierInvoiceNumber}
            onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
            placeholder="SUP-2026-01"
          />
          <Input
            label="Bill date"
            type="date"
            max={todayIso()}
            value={purchaseDate}
            onChange={(e) => {
              setPurchaseDate(e.target.value);
              setDueDate((due) => clampEndDate(due, e.target.value));
            }}
          />
          <Input
            label="Pay by (optional)"
            type="date"
            min={purchaseDate}
            error={dueDate && dueDate < purchaseDate ? 'Before the bill date' : undefined}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
        {(supplier && !hasGst) || (hasGst && !canChargeGst(activeOrg)) ? (
          <p className="px-4 pb-4 text-sm text-ink-secondary">
            {hasGst
              ? 'Your business has no GSTIN, so the GST you pay cannot be claimed back. It counts as part of the cost.'
              : `${supplier?.name} has no GSTIN, so there is no GST on this bill.`}
          </p>
        ) : null}
      </Sheet>

      <Sheet title="2. What you bought">
        <DataTable
          bare
          columns={lineColumns}
          data={lines.map((line, idx) => ({ line, idx }))}
          rowKey={({ idx }) => String(idx)}
        />
        <div className="p-3 border-t border-line">
          <Button type="button" variant="ghost" size="sm" onClick={() => setLines((prev) => [...prev, EMPTY_LINE])}>
            <Plus className="h-4 w-4" />
            Add another item
          </Button>
        </div>
      </Sheet>

      <Sheet title="3. Stock and payment">
        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <label className="flex items-start gap-2.5 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={receiveImmediately}
                onChange={(e) => setReceiveImmediately(e.target.checked)}
              />
              <span>
                <span className="font-medium">The goods have arrived</span>
                <span className="block text-ink-secondary">
                  {receiveImmediately
                    ? 'They are added to your stock when you save.'
                    : 'The bill is kept as a draft, and stock is added when you mark the goods as arrived.'}
                </span>
              </span>
            </label>

            {paysNow && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Paid now"
                  type="number"
                  min="0"
                  step="0.01"
                  description="Keep 0 to pay later"
                  error={overpaid ? 'More than the total' : undefined}
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                />
                <Select
                  label="Paid by"
                  searchable={false}
                  value={paymentMethod}
                  onChange={(e) => {
                    setPaymentMethod(e.target.value as PaymentMethod);
                    setAccountId('');
                  }}
                >
                  {MethodOptions()}
                </Select>
                <AccountChoice method={paymentMethod} moneyIn={false} value={accountId} onChange={setAccountId} />
                <Input
                  label="Reference no. (optional)"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                />
              </div>
            )}

            <MoreFields
              label="Freight, other charges and round off"
              startOpen={charges.gt(0) || Number(roundOff) !== 0}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Freight"
                  type="number"
                  min="0"
                  step="0.01"
                  value={freight}
                  onChange={(e) => setFreight(e.target.value)}
                />
                <Input
                  label="Other charges"
                  type="number"
                  min="0"
                  step="0.01"
                  value={otherCharges}
                  onChange={(e) => setOtherCharges(e.target.value)}
                />
                <Input
                  label="Round off"
                  description="Such as -0.40 or 0.60"
                  type="number"
                  min="-10"
                  max="10"
                  step="0.01"
                  value={roundOff}
                  onChange={(e) => setRoundOff(e.target.value)}
                />
              </div>
            </MoreFields>

            <Textarea label="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div>
            <Sums
              rows={[
                { label: 'Goods', value: formatCurrency(previewTotals.subtotal.toFixed(2), currency) },
                ...(previewTotals.discount.gt(0)
                  ? [
                      {
                        label: 'Discount on items',
                        value: `-${formatCurrency(previewTotals.discount.toFixed(2), currency)}`,
                      },
                    ]
                  : []),
                ...(hasGst ? [{ label: 'GST', value: formatCurrency(previewTotals.tax.toFixed(2), currency) }] : []),
                ...(charges.gt(0)
                  ? [{ label: 'Freight and other charges', value: formatCurrency(charges.toFixed(2), currency) }]
                  : []),
                ...(Number(roundOff) !== 0
                  ? [{ label: 'Round off', value: formatCurrency(toDecimal(roundOff).toFixed(2), currency) }]
                  : []),
                {
                  label: 'Extra discount',
                  value: (
                    <div className="w-28">
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        aria-label="Extra discount"
                        className="text-right"
                        value={discountAmount}
                        onChange={(e) => setDiscountAmount(e.target.value)}
                      />
                    </div>
                  ),
                },
                { label: 'Total', value: formatCurrency(netGrandTotal.toFixed(2), currency), total: true },
              ]}
            />
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => navigate(saved ? `/purchases/${saved.id}` : '/purchases')}>
                Cancel
              </Button>
              <Button onClick={save} isLoading={submitMutation.isPending}>
                {receiveImmediately ? 'Save purchase' : 'Save as a draft'}
              </Button>
            </div>
          </div>
        </div>
      </Sheet>

      {freeItemsDialog}
      <ExpiryPopup
        open={datesFor !== null}
        onClose={() => setDatesFor(null)}
        product={(datesFor !== null && lines[datesFor]?.item?.name) || 'This product'}
        about={
          datesFor !== null && lines[datesFor] ? `${lines[datesFor].quantity} ${unitOf(lines[datesFor]) ?? ''}` : undefined
        }
        value={(datesFor !== null && lines[datesFor]?.dates) || NO_DATES}
        onSave={saveDates}
      >
        <p className="text-sm text-ink-secondary">
          Packs with different dates? Add the product once for each date.
        </p>
      </ExpiryPopup>

      <QuickAddSupplierModal
        open={supQuickOpen}
        onClose={() => setSupQuickOpen(false)}
        initialName={supInitialName}
        onCreated={(sup) => {
          setExtraSuppliers((p) => [...p, sup]);
          setSupplierId(sup.id);
        }}
      />
      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitialName}
        onCreated={addWarehouse}
      />
    </div>
  );
}
