import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Textarea } from '../../components/ui/Textarea';
import { useCanSeeCosts } from '../../hooks/useCanSeeCosts';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { formatCurrency } from '../../utils/format';
import { stockText } from '../../utils/stockUnits';

interface WarehouseRow {
  id: string;
  organizationId: string;
  ownerBusinessName?: string;
  name: string;
  code: string;
  address: string | null;
  contactPerson: string | null;
  contactNumber: string | null;
  isDefault: boolean;
  accessMode?: 'read_write' | 'sell_only' | 'read_only';
  isShared?: boolean;
  isActive: boolean;
  totalUnits: string;
  totalInTransit: string;
  totalValuation: string;
  skuCount: number;
}

interface OwnerPoolResponse {
  businesses: Array<{
    id: string;
    name: string;
    businessType: string;
    city: string | null;
    gstin: string | null;
  }>;
  inventories: Array<{
    id: string;
    organizationId: string;
    ownerBusinessName: string;
    name: string;
    code: string;
    address: string | null;
    links: Array<{
      id: string;
      businessId: string;
      businessName: string;
      inventoryId: string;
      isDefault: boolean;
      accessMode: 'read_write' | 'sell_only' | 'read_only';
    }>;
  }>;
}

interface WarehouseStockRow {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  variantName: string | null;
  unitShortName: string;
  looseUnitShortName: string | null;
  piecesPerUnit: number | null;
  quantity: string;
  inTransitQuantity: string;
  avgCost: string;
  valuation: string;
}

const emptyForm = {
  name: '',
  code: '',
  address: '',
  contactPerson: '',
  phone: '',
  isDefault: false,
};

/** What a business may do with a warehouse that another business shares with it. */
const ACCESS = {
  read_write: 'Full use',
  sell_only: 'Selling only',
  read_only: 'Looking only',
};

export function WarehousesPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canCreate = hasPermission('warehouses:create');
  const canManage = hasPermission('warehouses:edit');
  const canSeeCosts = useCanSeeCosts();
  const currency = activeOrg?.currency || 'INR';

  const [includeInactive, setIncludeInactive] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

  const [archiving, setArchiving] = useState<WarehouseRow | null>(null);
  const [stockModalWh, setStockModalWh] = useState<WarehouseRow | null>(null);
  const [stockSearch, setStockSearch] = useState('');
  const [stockPage, setStockPage] = useState(1);

  const whQ = useQuery({
    queryKey: ['warehouses', includeInactive],
    queryFn: () => apiClient.get<WarehouseRow[]>(`/warehouses?includeInactive=${includeInactive}`),
  });

  const ownerPoolQ = useQuery({
    queryKey: ['warehouses-owner-pool', activeOrg?.organizationId],
    enabled: Boolean(activeOrg?.isOwner && canManage),
    queryFn: () => apiClient.get<OwnerPoolResponse>('/warehouses/owner-pool'),
  });

  const linkMutation = useMutation({
    mutationFn: (payload: {
      warehouseId: string;
      targetBusinessId: string;
      isDefault?: boolean;
      accessMode?: 'read_write' | 'sell_only' | 'read_only';
    }) =>
      apiClient.post(`/warehouses/${payload.warehouseId}/links`, {
        targetBusinessId: payload.targetBusinessId,
        isDefault: payload.isDefault,
        accessMode: payload.accessMode,
      }),
    onSuccess: () => {
      syncEntity(qc, 'inventories', { businessId: activeOrg?.organizationId });
      showToast('success', 'Sharing saved');
    },
    onError: (err) => {
      showToast('error', 'The sharing was not changed', apiErrorMessage(err));
    },
  });

  const unlinkMutation = useMutation({
    mutationFn: (payload: { warehouseId: string; targetBusinessId: string }) =>
      apiClient.delete(`/warehouses/${payload.warehouseId}/links/${payload.targetBusinessId}`),
    onSuccess: () => {
      syncEntity(qc, 'inventories', { businessId: activeOrg?.organizationId });
      showToast('success', 'Sharing stopped');
    },
    onError: (err) => {
      showToast('error', 'The sharing was not changed', apiErrorMessage(err));
    },
  });

  const stockQ = useQuery({
    queryKey: ['warehouse-stock', stockModalWh?.id, stockPage, stockSearch],
    enabled: Boolean(stockModalWh?.id),
    queryFn: () =>
      apiClient.get<{ warehouse: WarehouseRow; stock: PaginatedData<WarehouseStockRow> }>(
        `/warehouses/${stockModalWh!.id}/stock?page=${stockPage}&limit=15&search=${encodeURIComponent(stockSearch)}`,
      ),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      editingId
        ? apiClient.put(`/warehouses/${editingId}`, {
            ...form,
            address: form.address || null,
            contactPerson: form.contactPerson || null,
            phone: form.phone || null,
          })
        : apiClient.post('/warehouses', {
            ...form,
            address: form.address || null,
            contactPerson: form.contactPerson || null,
            phone: form.phone || null,
          }),
    onSuccess: () => {
      syncEntity(qc, 'warehouses', { businessId: activeOrg?.organizationId });
      setFormOpen(false);
      setEditingId(null);
      setForm(emptyForm);
      showToast('success', 'Warehouse saved');
    },
    onError: (err) => {
      showToast('error', 'The warehouse was not saved', apiErrorMessage(err));
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/warehouses/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'warehouses', { businessId: activeOrg?.organizationId });
      showToast('success', 'Warehouse archived');
      setArchiving(null);
    },
    onError: (err) => {
      setArchiving(null);
      showToast('error', 'The warehouse was not archived', apiErrorMessage(err));
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => apiClient.put(`/warehouses/${id}`, { isActive: true }),
    onSuccess: () => {
      syncEntity(qc, 'warehouses', { businessId: activeOrg?.organizationId });
      showToast('success', 'The warehouse is back');
    },
    onError: (err) => showToast('error', 'The warehouse was not brought back', apiErrorMessage(err)),
  });

  const editingIsMain = Boolean(editingId && whQ.data?.find((w) => w.id === editingId)?.isDefault);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm);
    setFormOpen(true);
  };

  const openEdit = (w: WarehouseRow) => {
    setEditingId(w.id);
    setForm({
      name: w.name,
      code: w.code,
      address: w.address ?? '',
      contactPerson: w.contactPerson ?? '',
      phone: w.contactNumber ?? '',
      isDefault: w.isDefault,
    });
    setFormOpen(true);
  };

  const columns: ColumnDef<WarehouseRow>[] = [
    {
      key: 'name',
      header: 'Warehouse',
      render: (w) => (
        <>
          <span className="inline-flex flex-wrap items-center gap-2">
            <OpenRow
              onClick={() => {
                setStockModalWh(w);
                setStockPage(1);
                setStockSearch('');
              }}
            >
              {w.name}
            </OpenRow>
            {w.isDefault && <Badge variant="info">Main</Badge>}
            {!w.isActive && <StatusBadge status="archived" />}
          </span>
          <span className="block text-ink-secondary">
            {w.isShared
              ? `Shared by ${w.ownerBusinessName}, ${ACCESS[w.accessMode ?? 'read_write'].toLowerCase()}`
              : w.code}
          </span>
        </>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (w) => (
        <>
          {w.contactPerson || w.contactNumber || '-'}
          <span className="block whitespace-normal text-ink-secondary">
            {(w.contactPerson && w.contactNumber) || w.address}
          </span>
        </>
      ),
    },
    { key: 'skuCount', header: 'Products', align: 'right', render: (w) => w.skuCount },
    ...(canSeeCosts
      ? [
          {
            key: 'totalValuation',
            header: 'Value',
            align: 'right' as const,
            render: (w: WarehouseRow) => (
              <span className="font-semibold">{formatCurrency(w.totalValuation, currency)}</span>
            ),
          },
        ]
      : []),
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (w) =>
        canManage &&
        !w.isShared && (
          <RowActions>
            {w.isActive ? (
              <Button size="sm" variant="ghost" onClick={() => openEdit(w)}>
                Edit
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => restoreMutation.mutate(w.id)}
                disabled={restoreMutation.isPending}
              >
                Bring back
              </Button>
            )}
            {w.isActive && !w.isDefault && hasPermission('warehouses:delete') && (
              <Button size="sm" variant="ghost" onClick={() => setArchiving(w)}>
                Archive
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const stockColumns: ColumnDef<WarehouseStockRow>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (s) => (
        <>
          <span className="font-semibold">{s.productName}</span>
          <span className="block text-ink-secondary">{[s.variantName, s.sku].filter(Boolean).join(', ')}</span>
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'In stock',
      align: 'right',
      render: (s) => (
        <span className="font-semibold">
          {stockText(s.quantity, s)}
        </span>
      ),
    },
    { key: 'inTransitQuantity', header: 'On the way', align: 'right', render: (s) => stockText(s.inTransitQuantity, s) },
    ...(canSeeCosts
      ? [
          {
            key: 'avgCost',
            header: 'Average cost',
            align: 'right' as const,
            render: (s: WarehouseStockRow) => formatCurrency(s.avgCost, currency),
          },
          {
            key: 'valuation',
            header: 'Value',
            align: 'right' as const,
            render: (s: WarehouseStockRow) => formatCurrency(s.valuation, currency),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Warehouses"
        subtitle="The shops, godowns and stores where you keep stock, and what each one holds."
        actions={
          canCreate && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New warehouse
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={whQ.data ?? []}
        rowKey={(w) => w.id}
        isLoading={whQ.isLoading}
        error={whQ.isError ? apiErrorMessage(whQ.error) : null}
        emptyTitle="No warehouses yet"
        emptyMessage="Add the shop or godown where you keep your stock."
        filters={
          <label className="h-10 flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            Show archived ones too
          </label>
        }
      />

      {activeOrg?.isOwner && canManage && ownerPoolQ.data && ownerPoolQ.data.inventories.length > 0 && (
        <Sheet title="Share stock between your businesses">
          <p className="px-4 pt-3 text-sm text-ink-secondary max-w-[70ch]">
            Tick a business to let it use a warehouse. Every business you tick sells from the same stock.
          </p>
          <ul className="divide-y divide-line">
            {ownerPoolQ.data.inventories.map((inv) => (
              <li key={inv.id} className="px-4 py-4 grid gap-3 lg:grid-cols-[14rem_minmax(0,1fr)]">
                <div>
                  <p className="font-semibold text-ink">{inv.name}</p>
                  <p className="text-sm text-ink-secondary">Belongs to {inv.ownerBusinessName}</p>
                </div>
                <ul className="space-y-2">
                  {ownerPoolQ.data.businesses.map((biz) => {
                    const link = inv.links.find((l) => l.businessId === biz.id);
                    const owns = biz.id === inv.organizationId;
                    return (
                      <li key={biz.id} className="min-h-10 flex flex-wrap items-center gap-x-4 gap-y-2">
                        <label className="w-full sm:w-64 flex items-center gap-2 text-sm font-medium text-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(link)}
                            disabled={owns || linkMutation.isPending || unlinkMutation.isPending}
                            onChange={(e) => {
                              if (e.target.checked) {
                                linkMutation.mutate({
                                  warehouseId: inv.id,
                                  targetBusinessId: biz.id,
                                  isDefault: false,
                                  accessMode: 'read_write',
                                });
                              } else {
                                unlinkMutation.mutate({
                                  warehouseId: inv.id,
                                  targetBusinessId: biz.id,
                                });
                              }
                            }}
                          />
                          {biz.name}
                        </label>
                        {link && (
                          <>
                            {owns ? (
                              <span className="w-40 text-sm text-ink-secondary">Owner, full use</span>
                            ) : (
                            <div className="w-40">
                              <Select
                                size="sm"
                                searchable={false}
                                aria-label={`What ${biz.name} can do with ${inv.name}`}
                                value={link.accessMode}
                                disabled={linkMutation.isPending}
                                onChange={(e) =>
                                  linkMutation.mutate({
                                    warehouseId: inv.id,
                                    targetBusinessId: biz.id,
                                    isDefault: link.isDefault,
                                    accessMode: e.target.value as 'read_write' | 'sell_only' | 'read_only',
                                  })
                                }
                              >
                                {Object.entries(ACCESS).map(([mode, label]) => (
                                  <option key={mode} value={mode}>
                                    {label}
                                  </option>
                                ))}
                              </Select>
                            </div>
                            )}
                            {link.isDefault ? (
                              <Badge variant="info">Main</Badge>
                            ) : (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={linkMutation.isPending}
                                onClick={() =>
                                  linkMutation.mutate({
                                    warehouseId: inv.id,
                                    targetBusinessId: biz.id,
                                    isDefault: true,
                                    accessMode: link.accessMode,
                                  })
                                }
                              >
                                Make it the main one
                              </Button>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </Sheet>
      )}

      <Slip
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? 'Edit warehouse' : 'New warehouse'}
        hint="A shop, a godown, or any place where you keep stock."
        facts={[
          { label: 'Name', value: form.name },
          { label: 'Short code', value: form.code },
          { label: 'Contact person', value: form.contactPerson },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Name"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            />
            <Input
              label="Short code"
              required
              placeholder="GODOWN-2"
              value={form.code}
              onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Contact person (optional)"
              value={form.contactPerson}
              onChange={(e) => setForm((p) => ({ ...p, contactPerson: e.target.value }))}
            />
            <Input
              label="Phone (optional)"
              value={form.phone}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            />
          </div>
          <Textarea
            label="Address (optional)"
            rows={2}
            value={form.address}
            onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
          />
          {editingIsMain ? (
            <p className="text-sm text-ink-secondary">
              This is your main warehouse. To change that, make another one the main warehouse.
            </p>
          ) : (
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm((p) => ({ ...p, isDefault: e.target.checked }))}
              />
              Use this as the main warehouse
            </label>
          )}
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              Save warehouse
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ConfirmDialog
        open={Boolean(archiving)}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archiveMutation.mutate(archiving.id)}
        title="Archive this warehouse?"
        message={`${archiving?.name} will no longer be offered on new bills. It must be empty first, so move out any stock it still holds.`}
        confirmLabel="Archive"
        isLoading={archiveMutation.isPending}
      />

      <Slip
        open={Boolean(stockModalWh)}
        onClose={() => setStockModalWh(null)}
        title={stockModalWh ? `Stock in ${stockModalWh.name}` : 'Stock'}
        reading
        width="full"
        facts={[
          { label: 'Products', value: stockModalWh?.skuCount },
          ...(canSeeCosts ? [{ label: 'Value', value: formatCurrency(stockModalWh?.totalValuation, currency) }] : []),
        ]}
      >
        <DataTable
          columns={stockColumns}
          data={stockQ.data?.stock.items ?? []}
          rowKey={(r) => r.id}
          isLoading={stockQ.isLoading}
          error={stockQ.isError ? apiErrorMessage(stockQ.error) : null}
          search={stockSearch}
          onSearchChange={(v) => {
            setStockSearch(v);
            setStockPage(1);
          }}
          searchPlaceholder="Search name or item code"
          emptyTitle="No stock here"
          emptyMessage="Bring some in with a purchase or a transfer."
          pagination={stockQ.data?.stock.pagination}
          onPageChange={setStockPage}
        />
      </Slip>
    </div>
  );
}
