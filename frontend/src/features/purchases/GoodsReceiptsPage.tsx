import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  QuickAddSupplierModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { ExpiryMark, ExpiryPopup, NO_DATES, packPayload, type PackDates } from '../../components/ExpiryPopup';
import { ItemPicker } from '../../components/ItemPicker';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { Textarea } from '../../components/ui/Textarea';
import { useCreateParam } from '../../hooks/useCreateParam';
import { sellableKey, useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, Supplier } from '../../types/api';
import { formatCurrency, formatDate } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';
import { stockNumber, stockProblem, stockText, toStockInput } from '../../utils/stockUnits';

interface GrnRow {
  id: string;
  grnNumber: string;
  receiptDate: string;
  purchaseOrderId: string | null;
  poNumber: string | null;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  warehouseName: string;
  notes: string | null;
}

interface GrnDetail {
  goodsReceipt: GrnRow;
  items: Array<{
    id: string;
    productName: string;
    sku: string;
    unitShortName: string;
    looseUnitShortName: string | null;
    piecesPerUnit: number | null;
    receivedQuantity: string;
    damagedQuantity: string;
    unitCost: string;
    batchNumber: string | null;
    expiryDate: string | null;
  }>;
  linkedBill: { id: string; purchaseNumber: string } | null;
}

interface GrnLineDraft {
  purchaseOrderItemId?: string | null;
  item: SellableItem | null;
  /** Typed as in utils/stockUnits: "4", or "4+3" for 4 boxes and 3 pieces. */
  receivedQuantity: string;
  damagedQuantity: string;
  unitCost: string;
  dates: PackDates;
}

const EMPTY_LINE: GrnLineDraft = {
  item: null,
  receivedQuantity: '1',
  damagedQuantity: '0',
  unitCost: '0',
  dates: NO_DATES,
};

export function GoodsReceiptsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canCreate = hasPermission('goods_receipts:create');
  const canCreateBill = hasPermission('purchase_bills:create');
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const [purchaseOrderId, setPurchaseOrderId] = useState(searchParams.get('poId') || '');
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [createPurchaseBill, setCreatePurchaseBill] = useState(true);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [lines, setLines] = useState<GrnLineDraft[]>([EMPTY_LINE]);
  /** The line whose expiry date is being asked for. */
  const [datesFor, setDatesFor] = useState<number | null>(null);
  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitialName, setSupInitialName] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice('stock');

  useEffect(() => {
    const qPo = searchParams.get('poId');
    if (qPo && canCreate) {
      setPurchaseOrderId(qPo);
      setCreateOpen(true);
    }
  }, [searchParams, canCreate]);

  const listQ = useQuery({
    queryKey: ['goods-receipts', page, search],
    queryFn: () =>
      apiClient.get<PaginatedData<GrnRow>>(
        `/goods-receipts?page=${page}&limit=15&search=${encodeURIComponent(search)}`,
      ),
  });

  const detailQ = useQuery({
    queryKey: ['goods-receipt', detailId],
    enabled: Boolean(detailId),
    queryFn: () => apiClient.get<GrnDetail>(`/goods-receipts/${detailId}`),
  });

  const catalog = useCatalogItems(createOpen);

  const poDetailQ = useQuery({
    queryKey: ['po-for-grn', purchaseOrderId],
    enabled: createOpen && Boolean(purchaseOrderId),
    queryFn: () =>
      apiClient.get<{
        purchaseOrder: { id: string; poNumber: string; supplierId: string; warehouseId: string };
        items: Array<{
          id: string;
          productId: string;
          variantId: string | null;
          orderedQuantity: string;
          receivedQuantity: string;
          unitCost: string;
        }>;
      }>(`/purchase-orders/${purchaseOrderId}`),
  });

  useEffect(() => {
    if (poDetailQ.data && purchaseOrderId && catalog.length > 0) {
      setSupplierId(poDetailQ.data.purchaseOrder.supplierId);
      setWarehouseId(poDetailQ.data.purchaseOrder.warehouseId);
      const poLines = poDetailQ.data.items
        .filter((it) => Number(it.orderedQuantity) > Number(it.receivedQuantity))
        .map((it) => {
          const item = catalog.find((c) => c.key === sellableKey(it.productId, it.variantId)) ?? null;
          return {
            ...EMPTY_LINE,
            purchaseOrderItemId: it.id,
            item,
            receivedQuantity: toStockInput(Number(it.orderedQuantity) - Number(it.receivedQuantity), item ?? undefined),
            unitCost: it.unitCost,
          };
        });
      if (poLines.length > 0) setLines(poLines);
    }
  }, [poDetailQ.data, purchaseOrderId, catalog]);

  const suppliersQ = useQuery({
    queryKey: ['suppliers-lookup-grn'],
    enabled: createOpen,
    queryFn: () => apiClient.getAll<Supplier>('/suppliers?status=active'),
  });

  const lacksDate = (l: GrnLineDraft) =>
    Boolean(l.item?.trackBatches && !l.dates.expiryDate && stockNumber(l.receivedQuantity, l.item) > 0);

  /** Saves the dates of one line and goes on to the next line that has none yet. */
  const saveDates = (dates: PackDates) => {
    if (datesFor === null) return;
    updateLine(datesFor, { dates });
    const next = lines.findIndex((l, i) => i !== datesFor && lacksDate(l));
    setDatesFor(next >= 0 ? next : null);
  };

  /** An empty form for the next delivery, which has nothing to do with the last order. */
  const closeForm = () => {
    setCreateOpen(false);
    setPurchaseOrderId('');
    setSupplierId('');
    setNotes('');
    setSupplierInvoiceNumber('');
    setCreatePurchaseBill(true);
    setLines([EMPTY_LINE]);
    setDatesFor(null);
    if (searchParams.has('poId')) setSearchParams({}, { replace: true });
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const arrived = lines.flatMap(({ item, ...l }) =>
        item && (stockNumber(l.receivedQuantity, item) > 0 || stockNumber(l.damagedQuantity, item) > 0)
          ? [{ ...l, item }]
          : [],
      );
      if (arrived.length === 0) throw new FormError('Add at least one product that arrived');
      for (const l of arrived) {
        const problem =
          stockProblem(l.receivedQuantity || '0', l.item, { allowZero: true }) ??
          stockProblem(l.damagedQuantity || '0', l.item, { allowZero: true });
        if (problem) throw new FormError(`${l.item.name}: ${problem}`);
      }
      const undated = lines.findIndex(lacksDate);
      if (undated >= 0) {
        setDatesFor(undated);
        throw new FormError(`Enter the expiry date of ${lines[undated].item?.name}`);
      }
      return apiClient.post<{ linkedBill: { purchaseNumber: string } | null }>('/goods-receipts', {
        supplierId,
        purchaseOrderId: purchaseOrderId || null,
        warehouseId: warehouseId || undefined,
        notes: notes || undefined,
        createPurchaseBill: createPurchaseBill && canCreateBill,
        supplierInvoiceNumber: supplierInvoiceNumber || undefined,
        items: arrived.map((l) => ({
          purchaseOrderItemId: l.purchaseOrderItemId || null,
          productId: l.item.productId,
          variantId: l.item.variantId,
          receivedQuantity: stockNumber(l.receivedQuantity, l.item),
          damagedQuantity: stockNumber(l.damagedQuantity, l.item),
          unitCost: Number(l.unitCost || 0),
          ...(l.item.trackBatches && packPayload(l.dates)),
        })),
      });
    },
    onSuccess: ({ linkedBill: bill }) => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'purchaseOrders', { businessId: activeOrg?.organizationId });
      const anyGood = lines.some((l) => l.item && stockNumber(l.receivedQuantity, l.item) > 0);
      closeForm();
      showToast(
        'success',
        anyGood ? 'Goods added to stock' : 'Delivery saved. Nothing was added to stock',
        bill ? `Purchase bill ${bill.purchaseNumber} is ready.` : undefined,
      );
    },
    onError: (err) => {
      showToast('error', 'The goods were not saved', apiErrorMessage(err));
    },
  });

  const createBillMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ purchase: { id: string; purchaseNumber: string } }>(`/goods-receipts/${id}/create-bill`, {}),
    onSuccess: ({ purchase: bill }) => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['goods-receipt', detailId] });
      showToast('success', `Purchase bill ${bill.purchaseNumber} saved`);
      navigate(`/purchases/${bill.id}`);
    },
    onError: (err) => {
      showToast('error', 'The bill was not made', apiErrorMessage(err));
    },
  });

  const suppliers = mergeCreated(suppliersQ.data?.items, extraSuppliers);

  const columns: ColumnDef<GrnRow>[] = [
    {
      key: 'supplierName',
      header: 'Supplier',
      render: (g) => (
        <>
          <OpenRow onClick={() => setDetailId(g.id)}>{g.supplierName}</OpenRow>
          <span className="block text-ink-secondary">{g.grnNumber}</span>
        </>
      ),
    },
    { key: 'receiptDate', header: 'Arrived on', render: (g) => formatDate(g.receiptDate) },
    { key: 'poNumber', header: 'Purchase order', render: (g) => g.poNumber || 'None' },
    { key: 'warehouseName', header: 'Put in', render: (g) => g.warehouseName },
  ];

  const itemColumns: ColumnDef<GrnDetail['items'][number]>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (it) => (
        <>
          <span className="font-semibold">{it.productName}</span>
          <span className="block text-ink-secondary">{it.sku}</span>
        </>
      ),
    },
    { key: 'receivedQuantity', header: 'Good', align: 'right', render: (it) => stockText(it.receivedQuantity, it) },
    {
      key: 'damagedQuantity',
      header: 'Damaged',
      align: 'right',
      render: (it) => (
        <span className={Number(it.damagedQuantity) > 0 ? 'font-semibold text-status-errorText' : ''}>
          {stockText(it.damagedQuantity, it)}
        </span>
      ),
    },
    { key: 'unitCost', header: 'Rate', align: 'right', render: (it) => formatCurrency(it.unitCost, currency) },
    {
      key: 'batchNumber',
      header: 'Batch',
      render: (it) => (
        <>
          {it.batchNumber || '-'}
          {it.expiryDate && <span className="block text-ink-secondary">expires {formatDate(it.expiryDate)}</span>}
        </>
      ),
    },
  ];

  const receipt = detailQ.data?.goodsReceipt;
  const linkedBill = detailQ.data?.linkedBill;

  const updateLine = (index: number, change: Partial<GrnLineDraft>) =>
    setLines((p) => p.map((x, i) => (i === index ? { ...x, ...change } : x)));

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Goods received"
        subtitle="Check deliveries into a warehouse, and note damaged pieces, batch and expiry."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Receive goods
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(g) => g.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        emptyTitle="No deliveries here"
        emptyMessage="Check one in with Receive goods when a supplier delivers."
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search supplier or number"
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
      />

      <Slip
        open={createOpen}
        onClose={closeForm}
        title="Receive goods"
        hint="Count the delivery in. Only the good pieces are added to stock."
        width="full"
        facts={[
          ...(purchaseOrderId
            ? [{ label: 'For order', value: poDetailQ.data?.purchaseOrder.poNumber ?? 'Opening it' }]
            : []),
          { label: 'Supplier', value: suppliers.find((s) => s.id === supplierId)?.name },
          { label: 'Put them in', value: warehouses.find((w) => w.id === warehouseId)?.name },
          { label: 'Products', value: lines.filter((l) => l.item).length },
          {
            label: 'Value of the good pieces',
            value: formatCurrency(
              lines.reduce((sum, l) => sum + stockNumber(l.receivedQuantity, l.item ?? undefined) * Number(l.unitCost), 0),
              currency,
            ),
          },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Supplier"
              required
              // The order says who delivers.
              disabled={Boolean(purchaseOrderId)}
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
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select
              label="Put them in"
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
            />
          </div>

          <Lines
            title="What arrived"
            onAdd={() => setLines((p) => [...p, EMPTY_LINE])}
          >
            {lines.map((line, idx) => (
              <Line
                key={idx}
                number={idx + 1}
                long
                onRemove={lines.length > 1 ? () => setLines((p) => p.filter((_, i) => i !== idx)) : undefined}
              >
                <div className="w-full">
                  <ItemPicker
                    label="Product"
                    items={catalog}
                    value={line.item}
                    onChange={(item) => {
                      updateLine(idx, {
                        item,
                        purchaseOrderItemId: null,
                        dates: NO_DATES,
                        unitCost: String(Number(item?.purchasePrice ?? 0)),
                      });
                      if (item?.trackBatches) setDatesFor(idx);
                    }}
                  />
                </div>
                <LineField size="stock">
                  <StockQuantity
                    label="Good"
                    allowZero
                    item={line.item ?? undefined}
                    value={line.receivedQuantity}
                    onChange={(receivedQuantity) => updateLine(idx, { receivedQuantity })}
                  />
                </LineField>
                <LineField size="stock">
                  <StockQuantity
                    label="Damaged"
                    allowZero
                    item={line.item ?? undefined}
                    value={line.damagedQuantity}
                    onChange={(damagedQuantity) => updateLine(idx, { damagedQuantity })}
                  />
                </LineField>
                <LineField size="money">
                  <Input
                    label="Rate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.unitCost}
                    onChange={(e) => updateLine(idx, { unitCost: e.target.value })}
                  />
                </LineField>
                {line.item?.trackBatches && (
                  <div className="w-full">
                    <ExpiryMark value={line.dates} product={line.item.name} onOpen={() => setDatesFor(idx)} />
                  </div>
                )}
              </Line>
            ))}
          </Lines>

          <Textarea label="Note (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

          {canCreateBill && (
            <label className="flex items-start gap-2.5 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={createPurchaseBill}
                onChange={(e) => setCreatePurchaseBill(e.target.checked)}
              />
              <span>
                <span className="font-medium">Make the purchase bill too</span>
                <span className="block text-ink-secondary">
                  For the good pieces. If you leave it out, you can make it later from this delivery.
                </span>
              </span>
            </label>
          )}

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={closeForm}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Add to stock
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={receipt ? `Delivery ${receipt.grnNumber}` : 'Delivery'}
        reading
        width="full"
        facts={
          receipt && [
            { label: 'Supplier', value: receipt.supplierName },
            { label: 'Arrived on', value: formatDate(receipt.receiptDate) },
            { label: 'Put in', value: receipt.warehouseName },
            { label: 'Purchase order', value: receipt.poNumber || 'None' },
            { label: 'Purchase bill', value: linkedBill ? linkedBill.purchaseNumber : 'Not made yet' },
          ]
        }
      >
        {receipt ? (
          <div className="space-y-5">
            {receipt.notes && <p className="text-sm text-ink-secondary">{receipt.notes}</p>}
            <DataTable columns={itemColumns} data={detailQ.data!.items} rowKey={(it) => it.id} />

            {canCreateBill && !linkedBill && (
              <SlipFooter>
                <Button
                  onClick={() => createBillMutation.mutate(receipt.id)}
                  isLoading={createBillMutation.isPending}
                >
                  Make the purchase bill
                </Button>
              </SlipFooter>
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-secondary">
            {detailQ.isError ? apiErrorMessage(detailQ.error) : 'Opening the delivery'}
          </p>
        )}
      </Slip>

      <ExpiryPopup
        open={createOpen && datesFor !== null}
        onClose={() => setDatesFor(null)}
        product={(datesFor !== null && lines[datesFor]?.item?.name) || 'This product'}
        about={
          datesFor !== null && lines[datesFor]?.item
            ? stockText(stockNumber(lines[datesFor].receivedQuantity, lines[datesFor].item), lines[datesFor].item)
            : undefined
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
