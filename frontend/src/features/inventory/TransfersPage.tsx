import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { QuickAddProductModal, QuickAddWarehouseModal } from '../../components/quick-add';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { Textarea } from '../../components/ui/Textarea';
import { syncEntity } from '../../lib/syncCache';
import { useCreateParam } from '../../hooks/useCreateParam';
import { useSellableItems } from '../../hooks/useSellableItems';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, Warehouse } from '../../types/api';
import { formatDate } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';
import { stockNumber, stockProblem, stockText, toStockInput } from '../../utils/stockUnits';

interface TransferRow {
  id: string;
  transferNumber: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  fromWarehouseName: string;
  toWarehouseName: string;
  status: string;
  notes: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  createdAt: string;
}

interface TransferDetail extends TransferRow {
  fromWarehouse?: { id: string; name: string; code: string };
  toWarehouse?: { id: string; name: string; code: string };
  createdByName: string;
  items: Array<{
    id: string;
    productId: string;
    productName: string;
    sku: string;
    variantName: string | null;
    unitShortName: string;
    looseUnitShortName: string | null;
    piecesPerUnit: number | null;
    quantity: string;
    receivedQuantity: string;
  }>;
}

const DONE = { dispatch: 'The stock is on its way', receive: 'Stock received', cancel: 'Transfer cancelled' };

/** Moving stock between warehouses. */
export function TransfersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canCreate = hasPermission('warehouse_transfers:create');
  const canProcess = hasPermission('warehouse_transfers:edit');
  const canCancel = hasPermission('warehouse_transfers:delete');

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<TransferRow | null>(null);
  /** The transfer that is being received, and how much of each line has arrived. */
  const [receivingId, setReceivingId] = useState<string | null>(null);
  const [arrived, setArrived] = useState<Record<string, string>>({});

  const [fromWarehouseId, setFromWarehouseId] = useState('');
  const [toWarehouseId, setToWarehouseId] = useState('');
  const [dispatchImmediately, setDispatchImmediately] = useState(true);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Array<{ key: string; quantity: string }>>([
    { key: '', quantity: '1' },
  ]);
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [whTarget, setWhTarget] = useState<'from' | 'to'>('from');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [pendingProdLineIdx, setPendingProdLineIdx] = useState<number | null>(null);
  const [extraWarehouses, setExtraWarehouses] = useState<Warehouse[]>([]);

  const listQ = useQuery({
    queryKey: ['transfers', page, statusFilter],
    queryFn: () =>
      apiClient.get<PaginatedData<TransferRow>>(
        `/transfers?page=${page}&limit=15${statusFilter ? `&status=${statusFilter}` : ''}`,
      ),
  });

  const detailQ = useQuery({
    queryKey: ['transfer', detailId],
    enabled: Boolean(detailId),
    queryFn: () => apiClient.get<TransferDetail>(`/transfers/${detailId}`),
  });

  const receivingQ = useQuery({
    queryKey: ['transfer', receivingId],
    enabled: Boolean(receivingId),
    queryFn: () => apiClient.get<TransferDetail>(`/transfers/${receivingId}`),
  });
  const receiving = receivingQ.data;
  const arrivedOf = (it: TransferDetail['items'][number]) => arrived[it.id] ?? toStockInput(it.quantity, it);
  const missing = (receiving?.items ?? []).filter((it) => stockNumber(arrivedOf(it), it) < Number(it.quantity) - 0.0005);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-active'],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
  });

  const { items: products, isLoading: productsLoading } = useSellableItems(fromWarehouseId, createOpen);
  // Only places whose stock this business may change
  const places = mergeCreated(warehousesQ.data, extraWarehouses).filter(
    (w) => !w.isShared || w.accessMode === 'read_write',
  );
  const sendable = products.filter((p) => !p.isService);

  const createMutation = useMutation({
    mutationFn: async () => {
      const items = lines.flatMap((line) => {
        const product = products.find((p) => p.key === line.key);
        return product ? [{ line, product }] : [];
      });
      if (items.length === 0) throw new FormError('Add at least one product');
      for (const { line, product } of items) {
        const problem =
          stockProblem(line.quantity, product) ??
          (stockNumber(line.quantity, product) > Number(product.stock) + 0.0005
            ? `only ${stockText(Math.max(Number(product.stock), 0), product)} there`
            : null);
        if (problem) throw new FormError(`${product.name}: ${problem}`);
      }
      return apiClient.post('/transfers', {
        fromWarehouseId,
        toWarehouseId,
        dispatchImmediately,
        notes: notes || undefined,
        items: items.map(({ line, product }) => ({
          productId: product.productId,
          variantId: product.variantId,
          quantity: stockNumber(line.quantity, product),
        })),
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'transfers', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setNotes('');
      setLines([{ key: '', quantity: '1' }]);
      showToast('success', 'Transfer saved');
    },
    onError: (err) => {
      showToast('error', 'The transfer was not saved', apiErrorMessage(err));
    },
  });

  const actionMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'dispatch' | 'receive' | 'cancel' }) => {
      if (action !== 'receive' || !receiving) return apiClient.post(`/transfers/${id}/${action}`);
      for (const it of receiving.items) {
        const problem =
          stockProblem(arrivedOf(it), it, { allowZero: true }) ??
          (stockNumber(arrivedOf(it), it) > Number(it.quantity) + 0.0005
            ? `only ${stockText(it.quantity, it)} were sent`
            : null);
        if (problem) throw new FormError(`${it.productName}: ${problem}`);
      }
      return apiClient.post(`/transfers/${id}/receive`, {
        items: receiving.items.map((it) => ({
          itemId: it.id,
          receivedQuantity: stockNumber(arrivedOf(it), it),
        })),
      });
    },
    onSuccess: (_, vars) => {
      syncEntity(qc, 'transfers', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['transfer', vars.id] });
      setCancelling(null);
      setReceivingId(null);
      showToast('success', DONE[vars.action]);
    },
    onError: (err) => {
      setCancelling(null);
      showToast('error', 'The transfer was not changed', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<TransferRow>[] = [
    {
      key: 'route',
      header: 'From and to',
      render: (t) => (
        <>
          <OpenRow onClick={() => setDetailId(t.id)}>
            {t.fromWarehouseName} to {t.toWarehouseName}
          </OpenRow>
          <span className="block text-ink-secondary">{t.transferNumber}</span>
        </>
      ),
    },
    { key: 'createdAt', header: 'Date', render: (t) => formatDate(t.createdAt) },
    { key: 'status', header: 'Status', render: (t) => <StatusBadge status={t.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (t) => (
        <RowActions>
          {canProcess && t.status === 'draft' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => actionMutation.mutate({ id: t.id, action: 'dispatch' })}
              disabled={actionMutation.isPending}
            >
              Send
            </Button>
          )}
          {canProcess && t.status === 'in_transit' && (
            <Button
              size="sm"
              onClick={() => {
                setArrived({});
                setReceivingId(t.id);
              }}
            >
              Mark as received
            </Button>
          )}
          {canCancel && ['draft', 'in_transit'].includes(t.status) && (
            <Button size="sm" variant="ghost" onClick={() => setCancelling(t)}>
              Cancel
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  const itemColumns: ColumnDef<TransferDetail['items'][number]>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (it) => (
        <>
          <span className="font-semibold">{it.productName}</span>
          <span className="block text-ink-secondary">{[it.variantName, it.sku].filter(Boolean).join(', ')}</span>
        </>
      ),
    },
    { key: 'quantity', header: 'Sent', align: 'right', render: (it) => stockText(it.quantity, it) },
    {
      key: 'receivedQuantity',
      header: 'Received',
      align: 'right',
      render: (it) => (
        <span
          className={
            detailQ.data?.status === 'received' && Number(it.receivedQuantity) < Number(it.quantity) - 0.0005
              ? 'font-semibold text-status-errorText'
              : ''
          }
        >
          {stockText(it.receivedQuantity, it)}
        </span>
      ),
    },
  ];

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Transfers"
        subtitle="Move stock between your shops and godowns, and see what is still on the way."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New transfer
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(t) => t.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        emptyTitle="No transfers here"
        emptyMessage="Use New transfer to move stock from one of your places to another."
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-44">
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
              <option value="draft">Draft</option>
              <option value="in_transit">In transit</option>
              <option value="received">Received</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New transfer"
        hint="Stock leaves one place and arrives at the other."
        width="wide"
        facts={[
          { label: 'From', value: places.find((w) => w.id === fromWarehouseId)?.name },
          { label: 'To', value: places.find((w) => w.id === toWarehouseId)?.name },
          { label: 'Products', value: lines.filter((l) => l.key).length },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="From"
              required
              value={fromWarehouseId}
              onChange={(e) => {
                setFromWarehouseId(e.target.value);
                setLines([{ key: '', quantity: '1' }]);
                if (e.target.value === toWarehouseId) setToWarehouseId('');
              }}
              addNewLabel="New warehouse"
              onAddNew={
                hasPermission('warehouses:create')
                  ? (q) => {
                      setWhTarget('from');
                      setWhInitialName(q);
                      setWhQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Choose a warehouse</option>
              {places.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            <Select
              label="To"
              required
              value={toWarehouseId}
              onChange={(e) => setToWarehouseId(e.target.value)}
              addNewLabel="New warehouse"
              onAddNew={
                hasPermission('warehouses:create')
                  ? (q) => {
                      setWhTarget('to');
                      setWhInitialName(q);
                      setWhQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Choose a warehouse</option>
              {places
                .filter((w) => w.id !== fromWarehouseId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </Select>
          </div>

          <Lines onAdd={() => setLines((p) => [...p, { key: '', quantity: '1' }])}>
            {lines.map((line, idx) => (
              <Line
                key={idx}
                number={idx + 1}
                onRemove={lines.length > 1 ? () => setLines((p) => p.filter((_, i) => i !== idx)) : undefined}
              >
                <LineField size="wide">
                  <Select
                    label="Product"
                    value={line.key}
                    onChange={(e) =>
                      setLines((p) =>
                        p.map((x, i) => (i === idx ? { ...x, key: e.target.value } : x)),
                      )
                    }
                    addNewLabel="New product"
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
                    <option value="">
                      {!fromWarehouseId
                        ? 'First choose where it leaves from'
                        : productsLoading
                          ? 'Loading…'
                          : sendable.length === 0
                            ? 'Nothing is kept there'
                            : 'Choose a product'}
                    </option>
                    {sendable.map((prod) => (
                      <option key={prod.key} value={prod.key}>
                        {prod.name} ({prod.sku}), {stockText(Math.max(Number(prod.stock), 0), prod)} there
                      </option>
                    ))}
                  </Select>
                </LineField>
                <LineField size="stock">
                  <StockQuantity
                    label="Quantity"
                    item={products.find((p) => p.key === line.key)}
                    value={line.quantity}
                    onChange={(quantity) =>
                      setLines((p) => p.map((x, i) => (i === idx ? { ...x, quantity } : x)))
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
              checked={dispatchImmediately}
              onChange={(e) => setDispatchImmediately(e.target.checked)}
            />
            <span>
              <span className="font-medium">Send it now</span>
              <span className="block text-ink-secondary">
                The stock leaves the first warehouse at once, and joins the second when someone marks it as received.
              </span>
            </span>
          </label>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save transfer
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={detailQ.data ? `Transfer ${detailQ.data.transferNumber}` : 'Transfer'}
        reading
        width="wide"
        facts={
          detailQ.data && [
            { label: 'From', value: detailQ.data.fromWarehouse?.name },
            { label: 'To', value: detailQ.data.toWarehouse?.name },
            { label: 'Made by', value: detailQ.data.createdByName },
            { label: 'Status', value: <StatusBadge status={detailQ.data.status} /> },
          ]
        }
      >
        {detailQ.data ? (
          <div className="space-y-5">
            {detailQ.data.notes && <p className="text-sm text-ink-secondary">{detailQ.data.notes}</p>}
            <DataTable
              columns={itemColumns}
              data={detailQ.data.items}
              rowKey={(it) => it.id}
            />
          </div>
        ) : (
          <p className="text-sm text-ink-secondary">
            {detailQ.isError ? apiErrorMessage(detailQ.error) : 'Opening the transfer'}
          </p>
        )}
      </Slip>

      <Slip
        open={Boolean(receivingId)}
        onClose={() => setReceivingId(null)}
        title="What has arrived?"
        hint="Change a quantity if fewer came than were sent. What is missing is written off as lost on the way."
        width="wide"
        facts={
          receiving && [
            { label: 'Transfer', value: receiving.transferNumber },
            { label: 'From', value: receiving.fromWarehouse?.name },
            { label: 'To', value: receiving.toWarehouse?.name },
          ]
        }
      >
        {receiving ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              actionMutation.mutate({ id: receiving.id, action: 'receive' });
            }}
          >
            <ul className="divide-y divide-line border-y border-line">
              {receiving.items.map((it) => (
                <li key={it.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm">
                    <p className="font-semibold text-ink">{it.productName}</p>
                    <p className="text-ink-secondary">
                      {it.variantName ? `${it.variantName}, ` : ''}
                      {stockText(it.quantity, it)} sent
                    </p>
                  </div>
                  <div className="w-full sm:w-56">
                    <StockQuantity
                      label={`${it.productName} arrived`}
                      hideLabel
                      allowZero
                      item={it}
                      value={arrivedOf(it)}
                      onChange={(qty) => setArrived((a) => ({ ...a, [it.id]: qty }))}
                    />
                  </div>
                </li>
              ))}
            </ul>
            {missing.length > 0 && (
              <p role="status" className="text-sm font-medium text-status-warningText">
                Written off as lost:{' '}
                {missing
                  .map((it) => `${stockText(Number(it.quantity) - stockNumber(arrivedOf(it), it), it)} of ${it.productName}`)
                  .join(', ')}
              </p>
            )}
            <SlipFooter>
              <Button type="button" variant="secondary" onClick={() => setReceivingId(null)}>
                Cancel
              </Button>
              <Button type="submit" isLoading={actionMutation.isPending}>
                Add to stock
              </Button>
            </SlipFooter>
          </form>
        ) : (
          <p className="text-sm text-ink-secondary">
            {receivingQ.isError ? apiErrorMessage(receivingQ.error) : 'Opening the transfer'}
          </p>
        )}
      </Slip>

      <ConfirmDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        onConfirm={() => cancelling && actionMutation.mutate({ id: cancelling.id, action: 'cancel' })}
        title="Cancel this transfer?"
        message={
          cancelling?.status === 'in_transit'
            ? `The stock goes back to ${cancelling.fromWarehouseName}.`
            : 'Nothing has moved yet, so your stock stays as it is.'
        }
        confirmLabel="Cancel transfer"
        isLoading={actionMutation.isPending}
      />

      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitialName}
        onCreated={(wh) => {
          setExtraWarehouses((p) => [...p, wh]);
          if (whTarget === 'from') setFromWarehouseId(wh.id);
          else setToWarehouseId(wh.id);
        }}
      />
      <QuickAddProductModal
        open={prodQuickOpen}
        onClose={() => {
          setProdQuickOpen(false);
          setPendingProdLineIdx(null);
        }}
        initialName={prodInitialName}
        onCreated={(prod) => {
          if (pendingProdLineIdx !== null) {
            setLines((prev) =>
              prev.map((x, i) => (i === pendingProdLineIdx ? { ...x, key: prod.id } : x)),
            );
          }
          setPendingProdLineIdx(null);
        }}
      />
    </div>
  );
}
