import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ExpiryPopup, NO_DATES, packPayload, type PackDates } from '../../components/ExpiryPopup';
import { ItemPicker } from '../../components/ItemPicker';
import { QuickAddWarehouseModal } from '../../components/quick-add';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { Textarea } from '../../components/ui/Textarea';
import { useCreateParam } from '../../hooks/useCreateParam';
import { useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData, Warehouse } from '../../types/api';
import { formatDate } from '../../utils/format';
import { syncEntity } from '../../lib/syncCache';
import { mergeCreated } from '../../utils/queryInvalidation';
import { stockNumber, stockProblem, stockText, toStockInput, type StockUnits } from '../../utils/stockUnits';

interface StockCountSummary {
  id: string;
  countNumber: string;
  warehouseId: string;
  warehouseName: string;
  status: string;
  notes: string | null;
  submittedAt: string | null;
  appliedAt: string | null;
  createdAt: string;
}

interface StockCountItem extends StockUnits {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  variantName: string | null;
  trackBatches: boolean;
  batchNumber: string | null;
  expiryDate: string | null;
  expectedQuantity: string;
  physicalQuantity: string | null;
  varianceQuantity: string | null;
  remarks: string | null;
}

interface StockCountDetail extends StockCountSummary {
  items: StockCountItem[];
}

/** A line that was left empty has not been counted, which is not the same as nothing on the shelf. */
const isCounted = (qty: string) => /\d/.test(qty);

/** The server calls a count "submitted" and then "applied"; people wait for an approval and get it. */
const countStatus = (status: string) =>
  status === 'submitted' ? 'pending_approval' : status === 'applied' ? 'approved' : status;

export function StockCountsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canCreate = hasPermission('stock_adjustments:create');
  const canAdjust = hasPermission('stock_adjustments:edit');
  const canApprove = hasPermission('approvals:edit');

  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [newWarehouseId, setNewWarehouseId] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [extraWarehouses, setExtraWarehouses] = useState<Warehouse[]>([]);

  const [activeCountId, setActiveCountId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [asking, setAsking] = useState<{ what: 'approve' | 'reject' | 'cancel'; count: StockCountSummary } | null>(null);
  /** Goods on the shelf with a date that the list does not have. */
  const [foundOpen, setFoundOpen] = useState(false);
  const [foundItem, setFoundItem] = useState<SellableItem | null>(null);
  const [foundQty, setFoundQty] = useState('');
  const catalog = useCatalogItems(foundOpen);
  const [draftCounts, setDraftCounts] = useState<Record<string, { qty: string; remarks: string }>>({});

  const listQ = useQuery({
    queryKey: ['stock-counts', page],
    queryFn: () => apiClient.get<PaginatedData<StockCountSummary>>(`/stock-counts?page=${page}&limit=15`),
  });

  const detailQ = useQuery({
    queryKey: ['stock-count', activeCountId],
    enabled: Boolean(activeCountId),
    queryFn: () => apiClient.get<StockCountDetail>(`/stock-counts/${activeCountId}`),
  });

  useEffect(() => {
    if (detailQ.data) {
      const next: Record<string, { qty: string; remarks: string }> = {};
      for (const it of detailQ.data.items) {
        next[it.id] = {
          qty: it.physicalQuantity === null ? '' : toStockInput(it.physicalQuantity, it),
          remarks: it.remarks ?? '',
        };
      }
      setDraftCounts(next);
    }
  }, [detailQ.data]);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-active'],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
  });

  const places = mergeCreated(warehousesQ.data, extraWarehouses).filter((w) => !w.isShared);

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.post<StockCountDetail>('/stock-counts', {
        warehouseId: newWarehouseId,
        notes: newNotes || undefined,
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      setCreateOpen(false);
      setNewNotes('');
      setActiveCountId(created.id);
      showToast('success', 'Stock count started');
    },
    onError: (err) => {
      showToast('error', 'The count was not started', apiErrorMessage(err));
    },
  });

  const saveEntriesMutation = useMutation({
    mutationFn: async () => {
      const entries = (detailQ.data?.items ?? []).map((it) => {
        const { qty, remarks } = draftOf(it);
        const counted = isCounted(qty);
        const problem = counted && stockProblem(qty, it, { allowZero: true });
        if (problem) throw new FormError(`${it.productName}: ${problem}`);
        return { itemId: it.id, countedQuantity: counted ? stockNumber(qty, it) : null, remarks: remarks || null };
      });
      return apiClient.put(`/stock-counts/${activeCountId}/items`, { entries });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-count', activeCountId] });
      showToast('success', 'Count saved');
    },
    onError: (err) => {
      showToast('error', 'The count was not saved', apiErrorMessage(err));
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => apiClient.post(`/stock-counts/${activeCountId}/submit`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.invalidateQueries({ queryKey: ['stock-count', activeCountId] });
      qc.invalidateQueries({ queryKey: ['approvals'] });
      showToast('success', 'Count sent for approval');
    },
    onError: (err) => {
      showToast('error', 'The count was not sent', apiErrorMessage(err));
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/stock-counts/${id}/approve`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.invalidateQueries({ queryKey: ['stock-count'] });
      syncEntity(qc, 'inventories', { businessId: activeOrg?.organizationId });
      for (const key of ['approvals', 'batches', 'undated-stock', 'product-batches', 'inventory-movements']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setAsking(null);
      showToast('success', 'Count approved. Your stock now matches it.');
    },
    onError: (err) => {
      setAsking(null);
      showToast('error', 'The count was not approved', apiErrorMessage(err));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/stock-counts/${id}/reject`, { notes: 'Recount requested' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.invalidateQueries({ queryKey: ['stock-count'] });
      qc.invalidateQueries({ queryKey: ['approvals'] });
      setAsking(null);
      showToast('info', 'Sent back to be counted again. Your stock stays as it was.');
    },
    onError: (err) => {
      setAsking(null);
      showToast('error', 'The count was not sent back', apiErrorMessage(err));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/stock-counts/${id}/cancel`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.invalidateQueries({ queryKey: ['stock-count'] });
      qc.invalidateQueries({ queryKey: ['approvals'] });
      setAsking(null);
      setActiveCountId(null);
      showToast('success', 'Count cancelled. Your stock stays as it was.');
    },
    onError: (err) => {
      setAsking(null);
      showToast('error', 'The count was not cancelled', apiErrorMessage(err));
    },
  });

  const foundMutation = useMutation({
    mutationFn: async (dates: PackDates) => {
      if (!foundItem) throw new FormError('Choose a product');
      const problem = stockProblem(foundQty, foundItem);
      if (problem) throw new FormError(problem);
      // What was typed in the list is kept, because the list is read again.
      await saveEntriesMutation.mutateAsync();
      return apiClient.post(`/stock-counts/${activeCountId}/items`, {
        productId: foundItem.productId,
        variantId: foundItem.variantId,
        countedQuantity: stockNumber(foundQty, foundItem),
        ...packPayload(dates),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-count', activeCountId] });
      setFoundOpen(false);
      showToast('success', 'Added to the count');
    },
    onError: (err) => {
      showToast('error', 'It was not added', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<StockCountSummary>[] = [
    {
      key: 'warehouseName',
      header: 'Where',
      render: (c) => (
        <>
          <OpenRow onClick={() => setActiveCountId(c.id)}>{c.warehouseName}</OpenRow>
          <span className="block text-ink-secondary">{c.countNumber}</span>
        </>
      ),
    },
    { key: 'createdAt', header: 'Started on', render: (c) => formatDate(c.createdAt) },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={countStatus(c.status)} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) =>
        ((canApprove && c.status === 'submitted') || (canAdjust && c.status === 'draft')) && (
          <RowActions>
            {c.status === 'submitted' ? (
              <>
                <Button size="sm" onClick={() => setAsking({ what: 'approve', count: c })}>
                  Approve
                </Button>
                <Button size="sm" variant="danger" onClick={() => setAsking({ what: 'reject', count: c })}>
                  Count again
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setAsking({ what: 'cancel', count: c })}>
                Cancel
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const session = detailQ.data;
  const counting = session?.status === 'draft' && canAdjust;
  const draftOf = (it: StockCountItem) => draftCounts[it.id] ?? { qty: '', remarks: '' };
  const setDraft = (it: StockCountItem, change: Partial<{ qty: string; remarks: string }>) =>
    setDraftCounts((p) => ({ ...p, [it.id]: { ...draftOf(it), ...change } }));

  const wanted = search.trim().toLowerCase();
  const shownItems = (session?.items ?? []).filter((it) =>
    [it.productName, it.sku, it.variantName, it.batchNumber].some((text) => text?.toLowerCase().includes(wanted)) ||
    !wanted,
  );
  const countedLines = (session?.items ?? []).filter((it) =>
    counting ? isCounted(draftOf(it).qty) : it.physicalQuantity !== null,
  ).length;

  const sheetColumns: ColumnDef<StockCountItem>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (it) => (
        <>
          <span className="font-semibold">{it.productName}</span>
          <span className="block text-ink-secondary">{[it.variantName, it.sku].filter(Boolean).join(', ')}</span>
          {it.trackBatches && (
            <span className="block text-ink-secondary">
              {it.batchNumber
                ? `Batch ${it.batchNumber}, expires ${formatDate(it.expiryDate)}`
                : 'Without an expiry date'}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'expectedQuantity',
      header: 'In the app',
      align: 'right',
      render: (it) => stockText(it.expectedQuantity, it),
    },
    {
      key: 'physicalQuantity',
      header: 'On the shelf',
      align: 'right',
      render: (it) =>
        counting ? (
          <div className="w-52 sm:ml-auto">
            <StockQuantity
              label={`${it.productName} on the shelf`}
              hideLabel
              allowZero
              item={it}
              value={draftOf(it).qty}
              onChange={(qty) => setDraft(it, { qty })}
            />
          </div>
        ) : it.physicalQuantity === null ? (
          <span className="text-ink-secondary">Not counted</span>
        ) : (
          stockText(it.physicalQuantity, it)
        ),
    },
    {
      key: 'varianceQuantity',
      header: 'Difference',
      align: 'right',
      render: (it) => {
        const open = counting ? !isCounted(draftOf(it).qty) : it.physicalQuantity === null;
        if (open) return <span className="text-ink-secondary">-</span>;
        const difference =
          counting
            ? stockNumber(draftOf(it).qty, it) - Number(it.expectedQuantity)
            : Number(it.varianceQuantity ?? 0);
        if (Math.abs(difference) < 0.0005) return <span className="text-ink-secondary">None</span>;
        return (
          <span className={`font-semibold ${difference > 0 ? 'text-status-successText' : 'text-status-errorText'}`}>
            {stockText(Math.abs(difference), it)} {difference > 0 ? 'more' : 'less'}
          </span>
        );
      },
    },
    {
      key: 'remarks',
      header: 'Note',
      render: (it) =>
        counting ? (
          <Input
            aria-label={`Note for ${it.productName}`}
            placeholder="Broken, lost"
            value={draftOf(it).remarks}
            onChange={(e) => setDraft(it, { remarks: e.target.value })}
          />
        ) : (
          <span className="whitespace-normal">{it.remarks || '-'}</span>
        ),
    },
  ];

  const QUESTIONS = {
    approve: {
      title: 'Correct the stock to this count?',
      message: (place: string) => `The stock in ${place} changes to what was counted. Lines that were left empty stay as they are.`,
      yes: 'Approve',
      run: (id: string) => approveMutation.mutate(id),
    },
    reject: {
      title: 'Have it counted again?',
      message: () => 'The count opens again with the numbers that were typed in, so they can be corrected. Your stock does not change.',
      yes: 'Count again',
      run: (id: string) => rejectMutation.mutate(id),
    },
    cancel: {
      title: 'Cancel this count?',
      message: (place: string) => `The numbers typed in for ${place} are dropped. Your stock does not change.`,
      yes: 'Cancel count',
      run: (id: string) => cancelMutation.mutate(id),
    },
  };

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Stock count"
        subtitle="Count what is on the shelves, compare it with the app, and correct the difference."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New stock count
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(c) => c.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        emptyTitle="No stock counts yet"
        emptyMessage="Start one to compare what is on the shelves with what the app says."
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New stock count"
        hint="You get a list of what is kept there, and type in what you find on the shelf."
        facts={[{ label: 'Place', value: places.find((w) => w.id === newWarehouseId)?.name }]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Select
            label="Which place will you count?"
            required
            value={newWarehouseId}
            onChange={(e) => setNewWarehouseId(e.target.value)}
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
            <option value="">Choose a warehouse</option>
            {places.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
          <Textarea label="Note (optional)" rows={2} value={newNotes} onChange={(e) => setNewNotes(e.target.value)} />
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Start counting
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(activeCountId)}
        onClose={() => setActiveCountId(null)}
        title={session ? `Stock count ${session.countNumber}` : 'Stock count'}
        hint={
          session && counting
            ? 'Type what you find on the shelf, and 0 when there is nothing. Lines you leave empty are not changed. Your stock changes only after the count is approved.'
            : undefined
        }
        reading
        width="full"
        facts={
          session
            ? [
                { label: 'Place', value: session.warehouseName },
                { label: 'Lines counted', value: `${countedLines} of ${session.items.length}` },
                { label: 'Status', value: <StatusBadge status={countStatus(session.status)} /> },
              ]
            : undefined
        }
      >
        {session ? (
          <div className="space-y-4">
            {session.notes && !counting && <p className="text-sm text-ink-secondary">{session.notes}</p>}
            <DataTable
              columns={sheetColumns}
              data={shownItems}
              rowKey={(it) => it.id}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search name, item code or batch"
              emptyTitle={wanted ? 'Not in this count' : 'Nothing to count here'}
              emptyMessage={wanted ? 'Try another search.' : 'This place has no products yet.'}
            />
            {counting && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-4 py-3">
                <p className="text-sm text-ink-secondary">
                  Packs on the shelf with an expiry date that is not in the list?
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setFoundItem(null);
                    setFoundQty('');
                    setFoundOpen(true);
                  }}
                >
                  Add another date
                </Button>
              </div>
            )}
            {(counting || (session.status === 'submitted' && canApprove)) && (
              <SlipFooter>
                {counting ? (
                  <>
                    <Button variant="ghost" onClick={() => setAsking({ what: 'cancel', count: session })}>
                      Cancel this count
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => saveEntriesMutation.mutate()}
                      isLoading={saveEntriesMutation.isPending}
                    >
                      Save for later
                    </Button>
                    <Button
                      onClick={async () => {
                        // A count that was not saved shows its own message and is not sent.
                        const saved = await saveEntriesMutation.mutateAsync().then(
                          () => true,
                          () => false,
                        );
                        if (saved) submitMutation.mutate();
                      }}
                      disabled={countedLines === 0}
                      isLoading={submitMutation.isPending}
                    >
                      Send for approval
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => setAsking({ what: 'reject', count: session })}>
                      Count again
                    </Button>
                    <Button onClick={() => setAsking({ what: 'approve', count: session })}>
                      Approve and correct stock
                    </Button>
                  </>
                )}
              </SlipFooter>
            )}
          </div>
        ) : (
          <p className="text-sm text-ink-secondary">
            {detailQ.isError ? apiErrorMessage(detailQ.error) : 'Opening the count'}
          </p>
        )}
      </Slip>

      <ExpiryPopup
        open={foundOpen}
        onClose={() => setFoundOpen(false)}
        title="Another expiry date found"
        product={foundItem?.name ?? 'Choose the product'}
        value={NO_DATES}
        saveLabel="Add to the count"
        isSaving={foundMutation.isPending}
        onSave={(dates) => foundMutation.mutate(dates)}
      >
        <ItemPicker
          label="Product"
          required
          items={catalog.filter((i) => i.trackBatches)}
          value={foundItem}
          onChange={setFoundItem}
        />
        <StockQuantity
          label="How many are on the shelf?"
          required
          item={foundItem ?? undefined}
          value={foundQty}
          onChange={setFoundQty}
          showProblem={foundQty !== ''}
        />
      </ExpiryPopup>

      <ConfirmDialog
        open={Boolean(asking)}
        onClose={() => setAsking(null)}
        onConfirm={() => asking && QUESTIONS[asking.what].run(asking.count.id)}
        title={asking ? QUESTIONS[asking.what].title : ''}
        message={asking ? QUESTIONS[asking.what].message(asking.count.warehouseName) : ''}
        confirmLabel={asking ? QUESTIONS[asking.what].yes : ''}
        variant={asking?.what === 'approve' ? 'primary' : 'danger'}
        isLoading={approveMutation.isPending || rejectMutation.isPending || cancelMutation.isPending}
      />

      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitialName}
        onCreated={(wh) => {
          setExtraWarehouses((p) => [...p, wh]);
          setNewWarehouseId(wh.id);
        }}
      />
    </div>
  );
}
