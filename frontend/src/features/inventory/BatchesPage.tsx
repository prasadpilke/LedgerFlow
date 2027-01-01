import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { ExpiryPopup, NO_DATES, type PackDates } from '../../components/ExpiryPopup';
import { ItemPicker } from '../../components/ItemPicker';
import { QuickAddWarehouseModal } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { Choice } from '../../components/ui/Tabs';
import { useCanSeeCosts } from '../../hooks/useCanSeeCosts';
import { useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, ProductBatch, Warehouse } from '../../types/api';
import { formatCurrency, formatDate, todayIso } from '../../utils/format';
import { stockNumber, stockProblem, stockText, toStockInput, type StockUnits } from '../../utils/stockUnits';

interface UndatedStock extends StockUnits {
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  warehouseId: string;
  warehouseName: string;
  quantity: string;
}

const EMPTY_FORM = {
  batchNumber: '',
  manufacturingDate: '',
  expiryDate: '',
  costPrice: '',
  quantity: '1',
};

/** Batches and expiry dates, and stock that still needs a date. */
export function BatchesPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canAdjust = hasPermission('stock_adjustments:create');
  const canSeeCosts = useCanSeeCosts();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [filterMode, setFilterMode] = useState<'all' | 'near45' | 'expired'>('all');
  const [warehouseId, setWarehouseId] = useState('');
  const [includeEmpty, setIncludeEmpty] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  /** Set while a date is given to goods that are already in stock. */
  const [undated, setUndated] = useState<UndatedStock | null>(null);
  const [item, setItem] = useState<SellableItem | null>(null);
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const {
    warehouses: stockWarehouses,
    warehouseId: batchWarehouseId,
    setWarehouseId: setBatchWarehouseId,
    addWarehouse,
  } = useWarehouseChoice('stock', createOpen);
  const [form, setForm] = useState(EMPTY_FORM);
  const catalog = useCatalogItems(createOpen);
  const counted = undated ?? item ?? undefined;

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: '20',
    includeEmpty: String(includeEmpty),
  });
  if (warehouseId) queryParams.set('warehouseId', warehouseId);
  if (filterMode === 'near45') queryParams.set('nearExpiryDays', '45');
  if (filterMode === 'expired') queryParams.set('expiredOnly', 'true');

  const batchesQ = useQuery({
    queryKey: ['batches', queryParams.toString()],
    queryFn: () => apiClient.get<PaginatedData<ProductBatch>>(`/inventory/batches?${queryParams.toString()}`),
  });

  const warehousesQ = useQuery({
    queryKey: ['warehouses-active'],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
  });

  const undatedQ = useQuery({
    queryKey: ['undated-stock', activeOrg?.organizationId],
    queryFn: () => apiClient.get<UndatedStock[]>('/inventory/undated-stock'),
    enabled: hasPermission('stock:view'),
  });

  const [editing, setEditing] = useState<ProductBatch | null>(null);
  const editMutation = useMutation({
    mutationFn: (dates: PackDates) =>
      apiClient.put(`/inventory/batches/${editing!.id}`, {
        batchNumber: dates.batchNumber || undefined,
        manufacturingDate: dates.manufacturingDate || null,
        expiryDate: dates.expiryDate,
      }),
    onSuccess: () => {
      for (const key of ['batches', 'product-batches', 'notifications', 'dashboard']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setEditing(null);
      showToast('success', 'Batch saved');
    },
    onError: (err) => showToast('error', 'The batch was not changed', apiErrorMessage(err)),
  });

  const openForm = (row: UndatedStock | null) => {
    setUndated(row);
    setItem(null);
    setForm(row ? { ...EMPTY_FORM, quantity: toStockInput(row.quantity, row) } : EMPTY_FORM);
    setCreateOpen(true);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const target = undated ?? item;
      if (!target) throw new FormError('Choose a product');
      const problem = stockProblem(form.quantity, target);
      if (problem) throw new FormError(problem);
      return apiClient.post('/inventory/batches', {
        productId: target.productId,
        variantId: target.variantId,
        warehouseId: undated?.warehouseId ?? (batchWarehouseId || undefined),
        batchNumber: form.batchNumber || undefined,
        manufacturingDate: form.manufacturingDate || null,
        expiryDate: form.expiryDate,
        costPrice: form.costPrice ? Number(form.costPrice) : undefined,
        quantity: stockNumber(form.quantity, target),
        alreadyInStock: Boolean(undated),
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'inventories', { businessId: activeOrg?.organizationId });
      for (const key of ['batches', 'undated-stock', 'product-batches']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setCreateOpen(false);
      showToast('success', undated ? 'Expiry date saved' : 'Batch saved');
    },
    onError: (err) => {
      showToast('error', undated ? 'The date was not saved' : 'The batch was not saved', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<ProductBatch>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (b) => (
        <>
          <span className="font-semibold">{b.productName}</span>
          <span className="block text-ink-secondary">{[b.variantName, b.sku].filter(Boolean).join(', ')}</span>
        </>
      ),
    },
    { key: 'batchNumber', header: 'Batch no.', render: (b) => b.batchNumber },
    { key: 'warehouseName', header: 'Where', render: (b) => b.warehouseName },
    {
      key: 'expiryDate',
      header: 'Expires on',
      render: (b) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          {formatDate(b.expiryDate)}
          {b.isExpired && <StatusBadge status="expired" />}
        </span>
      ),
    },
    {
      key: 'quantityAvailable',
      header: 'Left',
      align: 'right',
      render: (b) => <span className="font-semibold">{stockText(b.quantityAvailable, b)}</span>,
    },
    ...(canSeeCosts
      ? [
          {
            key: 'costPrice',
            header: 'Cost each',
            align: 'right' as const,
            render: (b: ProductBatch) => formatCurrency(b.costPrice, currency),
          },
          {
            key: 'stockValue',
            header: 'Value',
            align: 'right' as const,
            render: (b: ProductBatch) => formatCurrency(b.stockValue ?? 0, currency),
          },
        ]
      : []),
    ...(hasPermission('stock_adjustments:edit')
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (b: ProductBatch) => (
              <RowActions>
                <Button size="sm" variant="ghost" onClick={() => setEditing(b)}>
                  Change
                </Button>
              </RowActions>
            ),
          },
        ]
      : []),
  ];

  const undatedColumns: ColumnDef<UndatedStock>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (r) => (
        <>
          <span className="font-semibold">{r.productName}</span>
          {r.variantName && <span className="block text-ink-secondary">{r.variantName}</span>}
        </>
      ),
    },
    { key: 'warehouseName', header: 'Where', render: (r) => r.warehouseName },
    {
      key: 'quantity',
      header: 'Without a date',
      align: 'right',
      render: (r) => <span className="font-semibold">{stockText(r.quantity, r)}</span>,
    },
    ...(canAdjust
      ? [
          {
            key: 'actions',
            header: '',
            render: (r: UndatedStock) => (
              <RowActions>
                <Button size="sm" variant="secondary" onClick={() => openForm(r)}>
                  Set date
                </Button>
              </RowActions>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Batches and expiry"
        subtitle="How much of each batch is left, where it is, and when it expires."
        actions={
          canAdjust ? (
            <Button onClick={() => openForm(null)}>
              <Plus className="h-4 w-4" />
              New batch
            </Button>
          ) : undefined
        }
      />

      {(undatedQ.data?.length ?? 0) > 0 && (
        <Sheet title="Stock that still needs an expiry date">
          <DataTable
            bare
            columns={undatedColumns}
            data={undatedQ.data ?? []}
            rowKey={(r) => `${r.productId}:${r.variantId ?? ''}:${r.warehouseId}`}
          />
        </Sheet>
      )}

      <div className="overflow-x-auto">
        <Choice
          label="Which batches"
          className="w-max"
          value={filterMode}
          onChange={(mode) => {
            setFilterMode(mode);
            setPage(1);
          }}
          options={[
            { id: 'all', label: 'All batches' },
            { id: 'near45', label: 'Expire in 45 days' },
            { id: 'expired', label: 'Expired' },
          ]}
        />
      </div>

      <DataTable
        columns={columns}
        data={batchesQ.data?.items ?? []}
        rowKey={(b) => b.id}
        isLoading={batchesQ.isLoading}
        error={batchesQ.isError ? apiErrorMessage(batchesQ.error) : null}
        emptyTitle="No batches here"
        emptyMessage="Turn on &quot;It has an expiry date&quot; for a product. A batch is then written down each time it comes in."
        pagination={batchesQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <>
            <div className="w-52">
              <Select
                size="sm"
                aria-label="Warehouse"
                value={warehouseId}
                onChange={(e) => {
                  setWarehouseId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All warehouses</option>
                {(warehousesQ.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
            </div>
            <label className="h-10 flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={includeEmpty}
                onChange={(e) => {
                  setIncludeEmpty(e.target.checked);
                  setPage(1);
                }}
              />
              Show finished batches
            </label>
          </>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={undated ? 'Set the expiry date' : 'New batch'}
        hint={
          undated
            ? 'These goods are already in stock. The quantity in stock does not change.'
            : 'Adds new goods to your stock, with one expiry date.'
        }
        facts={[
          { label: 'Product', value: undated ? [undated.productName, undated.variantName].filter(Boolean).join(', ') : item?.name },
          { label: 'Batch no.', value: form.batchNumber },
          { label: 'Quantity', value: counted && stockText(stockNumber(form.quantity, counted), counted) },
          { label: 'Expires on', value: form.expiryDate && formatDate(form.expiryDate) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          {!undated && (
            <div>
              <ItemPicker
                label="Product"
                required
                items={catalog.filter((i) => i.trackBatches)}
                value={item}
                onChange={setItem}
              />
              {item && !item.trackBatches && (
                <p className="mt-1 text-xs text-status-errorText">
                  This product keeps no expiry dates. Edit it and turn on "It has an expiry date".
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {!undated && (
            <Select
              label="Warehouse"
              value={batchWarehouseId}
              onChange={(e) => setBatchWarehouseId(e.target.value)}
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
              {stockWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {warehouseLabel(w)}
                </option>
              ))}
            </Select>
            )}
            <Input
              label="Batch no. (optional)"
              value={form.batchNumber}
              onChange={(e) => setForm((p) => ({ ...p, batchNumber: e.target.value }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <StockQuantity
              label="Quantity"
              required
              item={counted}
              description={undated ? `${stockText(undated.quantity, undated)} have no date yet` : undefined}
              value={form.quantity}
              onChange={(quantity) => setForm((p) => ({ ...p, quantity }))}
            />
            <Input
              label="Expires on"
              type="date"
              required
              description={form.expiryDate && form.expiryDate < todayIso() ? 'This date has passed, so the goods cannot be sold' : undefined}
              value={form.expiryDate}
              onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))}
            />
          </div>

          <MoreFields>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Made on (optional)"
                type="date"
                value={form.manufacturingDate}
                onChange={(e) => setForm((p) => ({ ...p, manufacturingDate: e.target.value }))}
              />
              <Input
                label="Cost of one (optional)"
                type="number"
                min="0"
                step="0.01"
                description="Blank means the product's purchase price"
                value={form.costPrice}
                onChange={(e) => setForm((p) => ({ ...p, costPrice: e.target.value }))}
              />
            </div>
          </MoreFields>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              {undated ? 'Save date' : 'Save batch'}
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ExpiryPopup
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Change this batch"
        product={[editing?.productName, editing?.variantName].filter(Boolean).join(', ')}
        about={editing ? `${stockText(editing.quantityAvailable, editing)} left in ${editing.warehouseName}` : undefined}
        value={
          editing
            ? {
                expiryDate: editing.expiryDate?.slice(0, 10) ?? '',
                batchNumber: editing.batchNumber,
                manufacturingDate: editing.manufacturingDate?.slice(0, 10) ?? '',
              }
            : NO_DATES
        }
        saveLabel="Save batch"
        isSaving={editMutation.isPending}
        onSave={(dates) => editMutation.mutate(dates)}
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
