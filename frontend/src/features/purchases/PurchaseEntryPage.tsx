import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal } from 'decimal.js';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  QuickAddProductModal,
  QuickAddSupplierModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader } from '../../components/ui/Card';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, Product, Supplier } from '../../types/api';
import { calcLine, toDecimal } from '../../utils/billing';
import { clampEndDate } from '../../utils/dates';
import { formatCurrency, todayIso } from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertLineQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface PurchaseLine {
  productId: string;
  quantity: string;
  unitCost: string;
  discountAmount: string;
  gst: GstChoice;
}

const EMPTY_LINE: PurchaseLine = {
  productId: '',
  quantity: '1',
  unitCost: '0',
  discountAmount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

export function PurchaseEntryPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const currency = activeOrg?.currency || 'INR';

  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitialName, setSupInitialName] = useState('');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [pendingProdLineIdx, setPendingProdLineIdx] = useState<number | null>(null);
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);

  const [supplierId, setSupplierId] = useState('');
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice('stock');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [receiveImmediately, setReceiveImmediately] = useState(true);
  const [paidAmount, setPaidAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card' | 'bank_transfer'>('bank_transfer');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');

  const [lines, setLines] = useState<PurchaseLine[]>([EMPTY_LINE]);

  const suppliersQ = useQuery({
    queryKey: ['suppliers-select', activeOrg?.organizationId],
    queryFn: () => apiClient.get<PaginatedData<Supplier>>('/suppliers?limit=100&status=active'),
  });

  const productsQ = useQuery({
    queryKey: ['products-select', activeOrg?.organizationId],
    queryFn: () => apiClient.get<PaginatedData<Product>>('/products?limit=100&status=active'),
  });

  const productsList = mergeCreated(productsQ.data?.items, extraProducts);
  const suppliersList = mergeCreated(suppliersQ.data?.items, extraSuppliers);

  const applyProductToLine = (index: number, prod: Product) => {
    setLines((prev) =>
      prev.map((l, idx) =>
        idx === index
          ? {
              ...l,
              productId: prod.id,
              unitCost: String(Number(prod.purchasePrice ?? 0)),
              gst: toGstChoice(prod),
            }
          : l,
      ),
    );
  };

  const handleProductChange = (index: number, productId: string) => {
    const prod = productsList.find((p) => p.id === productId);
    if (!prod) {
      setLines((prev) =>
        prev.map((l, idx) => (idx === index ? { ...l, productId: '' } : l)),
      );
      return;
    }
    applyProductToLine(index, prod);
  };

  const updateLine = (index: number, patch: Partial<PurchaseLine>) => {
    setLines((prev) => prev.map((l, idx) => (idx === index ? { ...l, ...patch } : l)));
  };

  const calcPurchaseLine = (l: PurchaseLine) =>
    calcLine({
      quantity: l.quantity,
      unitPrice: l.unitCost,
      discountType: 'amount',
      discount: l.discountAmount,
      taxRate: l.gst.taxRate,
      gstEnabled: true,
    });

  const previewTotals = lines.map(calcPurchaseLine).reduce(
    (acc, line) => ({
      subtotal: acc.subtotal.plus(line.gross),
      tax: acc.tax.plus(line.tax),
      total: acc.total.plus(line.total),
    }),
    { subtotal: new Decimal(0), tax: new Decimal(0), total: new Decimal(0) },
  );

  const netGrandTotal = Decimal.max(0, previewTotals.total.minus(toDecimal(discountAmount)));

  const submitMutation = useMutation({
    mutationFn: async () => {
      const validLines = lines.filter((l) => l.productId);
      if (!supplierId) throw new FormError('Please select a supplier');
      if (validLines.length === 0) throw new FormError('Add at least one product');
      assertLineQuantities(validLines, productsList);
      if (dueDate && dueDate < purchaseDate) {
        throw new FormError('Due date cannot be before the purchase date');
      }

      return apiClient.post<{ purchase: { id: string } }>('/purchases', {
        supplierId,
        warehouseId: warehouseId || undefined,
        supplierInvoiceNumber: supplierInvoiceNumber || undefined,
        purchaseDate,
        dueDate: dueDate || undefined,
        discountAmount: Number(discountAmount || 0),
        notes: notes || undefined,
        receiveImmediately,
        initialPayment:
          receiveImmediately && Number(paidAmount) > 0
            ? {
                amount: Number(paidAmount),
                paymentMethod,
                referenceNumber: referenceNumber || undefined,
              }
            : undefined,
        items: validLines.map((l) => ({
          productId: l.productId,
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
          discountAmount: Number(l.discountAmount || 0),
          gstType: l.gst.gstType,
          taxRate: Number(l.gst.taxRate),
        })),
      });
    },
    onSuccess: (res) => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      showToast('success', receiveImmediately ? 'Purchase received and stock updated' : 'Purchase saved as draft');
      navigate(`/purchases/${res.purchase.id}`);
    },
    onError: (err) => showToast('error', 'Could not save purchase', apiErrorMessage(err)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase Entry"
        subtitle="Record supplier bills and update inventory upon receipt"
      />

      <Card className="p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <Select
            label="Supplier"
            required
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            addNewLabel="Add New Supplier"
            onAddNew={
              hasPermission('vendors:create')
                ? (q) => {
                    setSupInitialName(q);
                    setSupQuickOpen(true);
                  }
                : undefined
            }
          >
            <option value="">Select Supplier</option>
            {suppliersList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select
            label="Receive Inventory"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            addNewLabel="Add New Warehouse"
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
            label="Supplier Bill #"
            value={supplierInvoiceNumber}
            onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
            placeholder="SUP-2026-01"
          />
          <Input
            label="Purchase Date"
            type="date"
            value={purchaseDate}
            onChange={(e) => {
              setPurchaseDate(e.target.value);
              setDueDate((due) => clampEndDate(due, e.target.value));
            }}
          />
          <Input
            label="Due Date"
            type="date"
            min={purchaseDate}
            error={dueDate && dueDate < purchaseDate ? 'Before the purchase date' : undefined}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>

        <div className="overflow-x-auto border border-line rounded-md">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-surface-bg border-b border-line text-xs font-semibold text-ink-secondary">
                <th className="p-2.5 min-w-[220px]">Product</th>
                <th className="p-2.5 w-24">Qty</th>
                <th className="p-2.5 w-28">Unit Cost</th>
                <th className="p-2.5 w-24">Discount (₹)</th>
                <th className="p-2.5 w-40">GST %</th>
                <th className="p-2.5 w-28 text-right">Line Total</th>
                <th className="p-2.5 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {lines.map((line, idx) => {
                const unit = productsList.find((p) => p.id === line.productId)?.unitShortName;
                const problem = line.productId ? quantityProblem(line.quantity, unit) : null;

                return (
                  <tr key={idx}>
                    <td className="p-2">
                      <Select
                        searchable
                        aria-label={`Product line ${idx + 1}`}
                        value={line.productId}
                        onChange={(e) => handleProductChange(idx, e.target.value)}
                        addNewLabel="Add New Product"
                        onAddNew={
                          hasPermission('products:create')
                            ? (q) => {
                                setProdInitialName(q);
                                setPendingProdLineIdx(idx);
                                setProdQuickOpen(true);
                              }
                            : undefined
                        }
                      >
                        <option value="">Select Product</option>
                        {productsList.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.sku})
                          </option>
                        ))}
                      </Select>
                      {problem && <p className="text-[11px] text-status-errorText mt-1">{problem}</p>}
                    </td>
                    <td className="p-2">
                      <input
                        {...quantityInputProps(unit)}
                        aria-label={`Quantity for line ${idx + 1}`}
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-md border border-line-strong bg-surface text-ink text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unitCost}
                        onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-md border border-line-strong bg-surface text-ink text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.discountAmount}
                        onChange={(e) => updateLine(idx, { discountAmount: e.target.value })}
                        className="w-full h-9 px-2.5 rounded-md border border-line-strong bg-surface text-ink text-sm focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                      />
                    </td>
                    <td className="p-2">
                      <GstSelect
                        size="sm"
                        aria-label={`GST for line ${idx + 1}`}
                        value={line.gst}
                        onChange={(gst) => updateLine(idx, { gst })}
                      />
                    </td>
                    <td className="p-2 text-right text-sm font-medium">
                      {formatCurrency(calcPurchaseLine(line).total.toFixed(2), currency)}
                    </td>
                    <td className="p-2 text-center">
                      {lines.length > 1 && (
                        <button
                          type="button"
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
          Add Line Item
        </Button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-3 border-t border-line">
          <div className="space-y-4">
            <label className="flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={receiveImmediately}
                onChange={(e) => setReceiveImmediately(e.target.checked)}
              />
              <span>Mark goods received immediately (increases stock)</span>
            </label>

            {receiveImmediately && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-surface-bg rounded-md border border-line">
                <Input
                  label="Amount Paid"
                  type="number"
                  min="0"
                  step="0.01"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                />
                <Select
                  label="Payment Method"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                </Select>
                <Input
                  label="Reference #"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                />
              </div>
            )}

            <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="bg-surface-bg border border-line rounded-md p-4 space-y-2 h-fit">
            <div className="flex justify-between text-sm">
              <span className="text-ink-secondary">Subtotal</span>
              <span>{formatCurrency(previewTotals.subtotal.toFixed(2), currency)}</span>
            </div>
            <div className="flex justify-between items-center text-sm">
              <span className="text-ink-secondary">Additional Discount</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="w-28 h-8 px-2 text-right rounded border border-line-strong bg-surface text-sm"
              />
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-ink-secondary">Tax Total</span>
              <span>{formatCurrency(previewTotals.tax.toFixed(2), currency)}</span>
            </div>
            <div className="flex justify-between text-base font-semibold border-t border-line pt-2">
              <span>Grand Total</span>
              <span>{formatCurrency(netGrandTotal.toFixed(2), currency)}</span>
            </div>
            <div className="pt-3 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => navigate('/purchases')}>
                Cancel
              </Button>
              <Button onClick={() => submitMutation.mutate()} isLoading={submitMutation.isPending}>
                {receiveImmediately ? 'Save & Receive Goods' : 'Save as Draft'}
              </Button>
            </div>
          </div>
        </div>
      </Card>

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
      <QuickAddProductModal
        open={prodQuickOpen}
        onClose={() => {
          setProdQuickOpen(false);
          setPendingProdLineIdx(null);
        }}
        initialName={prodInitialName}
        onCreated={(prod) => {
          setExtraProducts((p) => [...p, prod]);
          if (pendingProdLineIdx !== null) {
            applyProductToLine(pendingProdLineIdx, prod);
          }
          setPendingProdLineIdx(null);
        }}
      />
    </div>
  );
}
