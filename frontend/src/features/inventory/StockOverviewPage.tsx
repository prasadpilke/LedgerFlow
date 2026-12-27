import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { DrawerFooter, SlideOverDrawer } from '../../components/ui/SlideOverDrawer';
import { Select } from '../../components/ui/Select';
import { useCreateParam } from '../../hooks/useCreateParam';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { formatCurrency, formatNumber } from '../../utils/format';
import { quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface InventoryRow {
  productId: string;
  name: string;
  sku: string;
  categoryName: string | null;
  unitShortName: string;
  purchasePrice: string;
  minStockLevel: string;
  currentStock: string;
  stockValue: string;
  isLowStock: boolean;
}

export function StockOverviewPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustItem, setAdjustItem] = useState<InventoryRow | null>(null);
  const [adjType, setAdjType] = useState<'positive' | 'negative'>('positive');
  const [adjQty, setAdjQty] = useState('1');
  const [adjRemarks, setAdjRemarks] = useState('');

  const inventoryQ = useQuery({
    queryKey: ['inventory-overview', activeOrg?.organizationId, page, search, lowStockOnly],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '20',
      });
      if (search) params.set('search', search);
      if (lowStockOnly) params.set('lowStockOnly', 'true');
      return apiClient.get<PaginatedData<InventoryRow>>(`/inventory?${params.toString()}`);
    },
  });

  const adjustableQ = useQuery({
    queryKey: ['inventory-adjustable', activeOrg?.organizationId],
    queryFn: () => apiClient.get<PaginatedData<InventoryRow>>('/inventory?limit=100'),
    enabled: adjustOpen,
  });
  const adjustable = [...(adjustableQ.data?.items ?? [])];
  if (adjustItem && !adjustable.some((r) => r.productId === adjustItem.productId)) {
    adjustable.unshift(adjustItem);
  }

  const adjustMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/inventory/adjustments', {
        productId: adjustItem?.productId,
        adjustmentType: adjType,
        quantity: Number(adjQty),
        remarks: adjRemarks,
      }),
    onSuccess: () => {
      syncEntity(qc, 'inventories', { businessId: activeOrg?.organizationId });
      showToast('success', 'Stock updated');
      setAdjustOpen(false);
      setAdjRemarks('');
    },
    onError: (err) => {
      showToast('error', 'Adjustment failed', apiErrorMessage(err));
    },
  });

  const openAdjust = (row: InventoryRow | null) => {
    setAdjustItem(row);
    setAdjustOpen(true);
  };

  useCreateParam(() => openAdjust(null));

  const columns: ColumnDef<InventoryRow>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (r) => (
        <div>
          <Link to={`/inventory/products/${r.productId}`} className="font-medium text-brand hover:underline">
            {r.name}
          </Link>
          <p className="text-xs text-ink-secondary">
            {r.sku}
            {r.categoryName ? ` · ${r.categoryName}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'currentStock',
      header: 'Available Stock',
      align: 'right',
      render: (r) => (
        <span className="font-medium">
          {formatNumber(r.currentStock)} {r.unitShortName}
        </span>
      ),
    },
    {
      key: 'minStockLevel',
      header: 'Reorder Level',
      align: 'right',
      render: (r) => `${formatNumber(r.minStockLevel)} ${r.unitShortName}`,
    },
    {
      key: 'stockValue',
      header: 'Stock Value',
      align: 'right',
      render: (r) => formatCurrency(r.stockValue, currency),
    },
    {
      key: 'status',
      header: 'Alert',
      render: (r) => (r.isLowStock ? <StatusBadge status="low_stock" /> : <StatusBadge status="active" />),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) =>
        hasPermission('stock_adjustments:create') ? (
          <Button size="sm" variant="secondary" onClick={() => openAdjust(r)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Adjust
          </Button>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stock Overview"
        subtitle="Real-time inventory balances and reorder alerts"
        actions={
          hasPermission('stock_adjustments:create') && (
            <Button onClick={() => openAdjust(null)}>
              <SlidersHorizontal className="h-4 w-4" />
              Stock Adjustment
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={inventoryQ.data?.items ?? []}
        rowKey={(r) => r.productId}
        isLoading={inventoryQ.isLoading}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search products..."
        pagination={inventoryQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <label className="inline-flex items-center gap-1.5 text-xs text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => {
                setLowStockOnly(e.target.checked);
                setPage(1);
              }}
            />
            Low stock only
          </label>
        }
      />

      <SlideOverDrawer
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Stock Adjustment"
      >
        <div className="space-y-4">
          <Select
            label="Product"
            required
            searchable
            value={adjustItem?.productId ?? ''}
            onChange={(e) => setAdjustItem(adjustable.find((r) => r.productId === e.target.value) ?? null)}
            description={
              adjustItem
                ? `In stock: ${formatNumber(adjustItem.currentStock)} ${adjustItem.unitShortName}`
                : undefined
            }
          >
            <option value="">Select product...</option>
            {adjustable.map((r) => (
              <option key={r.productId} value={r.productId}>
                {r.name} ({r.sku})
              </option>
            ))}
          </Select>
          <Select
            label="Adjustment Type"
            value={adjType}
            onChange={(e) => setAdjType(e.target.value as 'positive' | 'negative')}
          >
            <option value="positive">Positive Adjustment (Add)</option>
            <option value="negative">Negative Adjustment (Remove)</option>
          </Select>
          <Input
            label="Quantity"
            {...quantityInputProps(adjustItem?.unitShortName)}
            error={quantityProblem(adjQty, adjustItem?.unitShortName) ?? undefined}
            value={adjQty}
            onChange={(e) => setAdjQty(e.target.value)}
            required
          />
          <Input
            label="Remarks"
            value={adjRemarks}
            onChange={(e) => setAdjRemarks(e.target.value)}
            placeholder="Reason for adjustment"
          />
          <DrawerFooter>
            <Button variant="secondary" onClick={() => setAdjustOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => adjustMutation.mutate()}
              disabled={!adjustItem || Boolean(quantityProblem(adjQty, adjustItem.unitShortName))}
              isLoading={adjustMutation.isPending}>
              Confirm Adjustment
            </Button>
          </DrawerFooter>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
