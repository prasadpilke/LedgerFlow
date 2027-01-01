import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  QuickAddSupplierModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { StatusBadge } from '../../components/ui/Badge';
import { ItemPicker } from '../../components/ItemPicker';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Textarea } from '../../components/ui/Textarea';
import { useRateCheck } from '../../components/useRateCheck';
import { useCreateParam } from '../../hooks/useCreateParam';
import { useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useSearchText } from '../../hooks/useSearchText';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, Supplier } from '../../types/api';
import { formatCurrency, formatDate, todayIso } from '../../utils/format';
import { stockText } from '../../utils/stockUnits';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps } from '../../utils/unitPrecision';

interface OrderLine {
  item: SellableItem | null;
  quantity: string;
  unitCost: string;
}

const EMPTY_LINE: OrderLine = { item: null, quantity: '1', unitCost: '' };

interface PoRow {
  id: string;
  poNumber: string;
  orderDate: string;
  expectedDate: string | null;
  supplierId: string;
  supplierNameSnapshot: string;
  warehouseId: string;
  warehouseName: string;
  status: string;
  grandTotal: string;
}

interface PoDetail {
  purchaseOrder: PoRow & { notes: string | null };
  items: Array<{
    id: string;
    productId: string;
    productNameSnapshot: string;
    skuSnapshot: string;
    unitShortName: string;
    looseUnitShortName: string | null;
    piecesPerUnit: number | null;
    orderedQuantity: string;
    receivedQuantity: string;
    unitCost: string;
    lineTotal: string;
  }>;
}

/** Orders to suppliers. */
export function PurchaseOrdersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canCreate = hasPermission('purchase_orders:create');
  const canManage = hasPermission('purchase_orders:edit');
  const canReceive = hasPermission('goods_receipts:create');
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useSearchText();
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const [supplierId, setSupplierId] = useState('');
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [submitForApproval, setSubmitForApproval] = useState(false);
  const [lines, setLines] = useState<OrderLine[]>([
    EMPTY_LINE,
  ]);
  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitialName, setSupInitialName] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice(
    'stock', createOpen,
  );

  const listQ = useQuery({
    queryKey: ['purchase-orders', page, search, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '15' });
      if (search) p.set('search', search);
      if (statusFilter) p.set('status', statusFilter);
      return apiClient.get<PaginatedData<PoRow>>(`/purchase-orders?${p.toString()}`);
    },
  });

  const detailQ = useQuery({
    queryKey: ['purchase-order', detailId],
    enabled: Boolean(detailId),
    queryFn: () => apiClient.get<PoDetail>(`/purchase-orders/${detailId}`),
  });

  const suppliersQ = useQuery({
    queryKey: ['suppliers-lookup-po'],
    enabled: createOpen,
    queryFn: () => apiClient.getAll<Supplier>('/suppliers?status=active'),
  });

  const { checkRates, freeItemsDialog } = useRateCheck('Do you get this free?');
  const catalog = useCatalogItems(createOpen);

  const createMutation = useMutation({
    mutationFn: async () => {
      const ordered = lines.flatMap((l) => (l.item ? [{ ...l, item: l.item }] : []));
      if (ordered.length === 0) throw new FormError('Add at least one product');
      assertQuantities(ordered.map((l) => ({ name: l.item.name, quantity: l.quantity, unit: l.item.unitShortName })));
      return apiClient.post('/purchase-orders', {
        supplierId,
        warehouseId: warehouseId || undefined,
        expectedDate: expectedDate || undefined,
        notes: notes || undefined,
        submitForApproval,
        items: ordered.map((l) => ({
          productId: l.item.productId,
          variantId: l.item.variantId,
          quantity: Number(l.quantity),
          unitCost: Number(l.unitCost),
        })),
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'purchaseOrders', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setSupplierId('');
      setExpectedDate('');
      setSubmitForApproval(false);
      setNotes('');
      setLines([EMPTY_LINE]);
      showToast('success', submitForApproval ? 'Order saved. It waits under Approvals' : 'Purchase order saved');
    },
    onError: (err) => {
      showToast('error', 'The order was not saved', apiErrorMessage(err));
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ordered' | 'cancelled' }) =>
      apiClient.post(`/purchase-orders/${id}/status`, { status }),
    onSuccess: (_, vars) => {
      syncEntity(qc, 'purchaseOrders', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['purchase-order', vars.id] });
      setCancelling(false);
      showToast('success', vars.status === 'cancelled' ? 'Order cancelled' : 'Order marked as ordered');
    },
    onError: (err) => {
      showToast('error', 'The order was not changed', apiErrorMessage(err));
    },
  });

  const suppliers = mergeCreated(suppliersQ.data?.items, extraSuppliers);
  const updateLine = (idx: number, patch: Partial<OrderLine>) =>
    setLines((p) => p.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const columns: ColumnDef<PoRow>[] = [
    {
      key: 'supplierNameSnapshot',
      header: 'Supplier',
      render: (p) => (
        <>
          <OpenRow onClick={() => setDetailId(p.id)}>{p.supplierNameSnapshot}</OpenRow>
          <span className="block text-ink-secondary">{p.poNumber}</span>
        </>
      ),
    },
    { key: 'orderDate', header: 'Ordered on', render: (p) => formatDate(p.orderDate) },
    { key: 'warehouseName', header: 'Deliver to', render: (p) => p.warehouseName },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (p) => <span className="font-semibold">{formatCurrency(p.grandTotal, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) =>
        canReceive &&
        ['approved', 'ordered', 'partially_received'].includes(p.status) && (
          <RowActions>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/purchases/receipts?poId=${p.id}`)}
            >
              Receive goods
            </Button>
          </RowActions>
        ),
    },
  ];

  const itemColumns: ColumnDef<PoDetail['items'][number]>[] = [
    {
      key: 'productNameSnapshot',
      header: 'Product',
      render: (it) => <span className="font-semibold">{it.productNameSnapshot}</span>,
    },
    {
      key: 'orderedQuantity',
      header: 'Ordered',
      align: 'right',
      render: (it) => stockText(it.orderedQuantity, it),
    },
    { key: 'receivedQuantity', header: 'Received', align: 'right', render: (it) => stockText(it.receivedQuantity, it) },
    { key: 'unitCost', header: 'Rate', align: 'right', render: (it) => formatCurrency(it.unitCost, currency) },
    { key: 'lineTotal', header: 'Total', align: 'right', render: (it) => formatCurrency(it.lineTotal, currency) },
  ];

  const order = detailQ.data?.purchaseOrder;
  const partlyIn = order?.status === 'partially_received';

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase orders"
        subtitle="Orders you have placed with suppliers. Receive the goods from here when they arrive."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New purchase order
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(p) => p.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        emptyTitle="No purchase orders here"
        emptyMessage="Write one with New purchase order before you call a supplier."
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search supplier or order no."
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-48">
            <Select
              size="sm"
              searchable={false}
              aria-label="Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any status</option>
              <option value="pending_approval">Waiting for approval</option>
              <option value="approved">Approved</option>
              <option value="ordered">Ordered</option>
              <option value="partially_received">Partly received</option>
              <option value="received">Received</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New purchase order"
        hint="Your stock goes up when the goods arrive, not now."
        width="full"
        facts={[
          { label: 'Supplier', value: suppliers.find((s) => s.id === supplierId)?.name },
          { label: 'Deliver to', value: warehouses.find((w) => w.id === warehouseId)?.name },
          { label: 'Products', value: lines.filter((l) => l.item).length },
          {
            label: 'Value without GST',
            value: formatCurrency(lines.reduce((sum, l) => sum + Number(l.quantity) * Number(l.unitCost), 0), currency),
          },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            checkRates(
              lines.flatMap((l) => (l.item ? [{ name: l.item.name, unitPrice: l.unitCost }] : [])),
              () => createMutation.mutate(),
            );
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select
              label="Deliver to"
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
              label="Expected on (optional)"
              type="date"
              min={todayIso()}
              value={expectedDate}
              onChange={(e) => setExpectedDate(e.target.value)}
            />
          </div>

          <Lines onAdd={() => setLines((p) => [...p, EMPTY_LINE])}>
            {lines.map((line, idx) => (
              <Line
                key={idx}
                number={idx + 1}
                onRemove={lines.length > 1 ? () => setLines((p) => p.filter((_, i) => i !== idx)) : undefined}
              >
                <LineField size="wide">
                  <ItemPicker
                    label="Product"
                    items={catalog}
                    value={line.item}
                    onChange={(item) => updateLine(idx, { item, unitCost: Number(item?.purchasePrice ?? 0) > 0 ? String(Number(item?.purchasePrice)) : '' })}
                  />
                </LineField>
                <LineField>
                  <Input
                    label="Quantity"
                    description={line.item?.unitShortName}
                    {...quantityInputProps(line.item?.unitShortName)}
                    value={line.quantity}
                    onChange={(e) =>
                      setLines((p) =>
                        p.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)),
                      )
                    }
                  />
                </LineField>
                <LineField size="money">
                  <Input
                    label="Rate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={line.unitCost}
                    onChange={(e) =>
                      setLines((p) =>
                        p.map((x, i) => (i === idx ? { ...x, unitCost: e.target.value } : x)),
                      )
                    }
                  />
                </LineField>
              </Line>
            ))}
          </Lines>

          <Textarea label="Note (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <label className="flex items-start gap-2.5 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={submitForApproval}
              onChange={(e) => setSubmitForApproval(e.target.checked)}
            />
            <span>
              <span className="font-medium">Ask for approval first</span>
              <span className="block text-ink-secondary">
                The order waits under Approvals until someone says yes.
              </span>
            </span>
          </label>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save purchase order
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={order ? `Purchase order ${order.poNumber}` : 'Purchase order'}
        reading
        width="full"
        facts={
          order && [
            { label: 'Supplier', value: order.supplierNameSnapshot },
            { label: 'Deliver to', value: order.warehouseName },
            ...(order.expectedDate ? [{ label: 'Expected on', value: formatDate(order.expectedDate) }] : []),
            { label: 'Total', value: formatCurrency(order.grandTotal, currency) },
            { label: 'Status', value: <StatusBadge status={order.status} /> },
          ]
        }
      >
        {order ? (
          <div className="space-y-5">
            {order.notes && <p className="text-sm text-ink-secondary">{order.notes}</p>}
            <DataTable columns={itemColumns} data={detailQ.data!.items} rowKey={(it) => it.id} />

            {(canManage || canReceive) && !['received', 'cancelled'].includes(order.status) && (
              <SlipFooter>
                {canManage && (
                  <Button variant="ghost" onClick={() => setCancelling(true)}>
                    {partlyIn ? 'Close the rest' : 'Cancel order'}
                  </Button>
                )}
                {canManage && order.status === 'approved' && (
                  <Button
                    variant="secondary"
                    onClick={() => statusMutation.mutate({ id: order.id, status: 'ordered' })}
                  >
                    Mark as ordered
                  </Button>
                )}
                {canReceive && ['approved', 'ordered', 'partially_received'].includes(order.status) && (
                  <Button onClick={() => navigate(`/purchases/receipts?poId=${order.id}`)}>Receive goods</Button>
                )}
              </SlipFooter>
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-secondary">
            {detailQ.isError ? apiErrorMessage(detailQ.error) : 'Opening the order'}
          </p>
        )}
      </Slip>

      {freeItemsDialog}
      <ConfirmDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        onConfirm={() => order && statusMutation.mutate({ id: order.id, status: 'cancelled' })}
        title={partlyIn ? 'Close the rest of this order?' : 'Cancel this order?'}
        message={
          partlyIn
            ? `What came in on ${order?.poNumber} stays in stock. The goods that are left are not expected any more.`
            : `Order ${order?.poNumber} stays in the list as cancelled, and no goods can be received against it.`
        }
        confirmLabel={partlyIn ? 'Close the rest' : 'Cancel order'}
        isLoading={statusMutation.isPending}
      />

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
