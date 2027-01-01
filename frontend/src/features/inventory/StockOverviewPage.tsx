import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { useCanSeeCosts } from '../../hooks/useCanSeeCosts';
import { useCreateParam } from '../../hooks/useCreateParam';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { formatCurrency } from '../../utils/format';
import { stockText, type StockUnits } from '../../utils/stockUnits';
import { StockCorrection } from './StockCorrection';

interface InventoryRow extends StockUnits {
  productId: string;
  name: string;
  sku: string;
  categoryName: string | null;
  purchasePrice: string;
  minStockLevel: string;
  currentStock: string;
  stockValue: string;
  isLowStock: boolean;
}

/** How much there is of each product, and what to reorder. */
export function StockOverviewPage() {
  const { activeOrg, hasPermission } = useAuth();
  const canSeeCosts = useCanSeeCosts();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustId, setAdjustId] = useState<string>();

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

  const openAdjust = (productId?: string) => {
    setAdjustId(productId);
    setAdjustOpen(true);
  };

  useCreateParam(() => openAdjust());

  const columns: ColumnDef<InventoryRow>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (r) => (
        <>
          <Link to={`/inventory/products/${r.productId}`} className="font-semibold text-brand hover:underline">
            {r.name}
          </Link>
          <span className="block text-ink-secondary">{[r.sku, r.categoryName].filter(Boolean).join(', ')}</span>
        </>
      ),
    },
    {
      key: 'currentStock',
      header: 'In stock',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap items-center justify-end gap-x-2">
          {r.isLowStock && <StatusBadge status="low_stock" />}
          <span className="font-semibold">
            {stockText(r.currentStock, r)}
          </span>
        </div>
      ),
    },
    {
      key: 'minStockLevel',
      header: 'Reorder at',
      align: 'right',
      render: (r) => stockText(r.minStockLevel, r),
    },
    ...(canSeeCosts
      ? [
          {
            key: 'stockValue',
            header: 'Value',
            align: 'right' as const,
            render: (r: InventoryRow) => formatCurrency(r.stockValue, currency),
          },
        ]
      : []),
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        hasPermission('stock_adjustments:create') && (
          <RowActions>
            <Button size="sm" variant="ghost" onClick={() => openAdjust(r.productId)}>
              Correct
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stock in hand"
        subtitle="How much you have of each product, and what needs reordering."
        actions={
          hasPermission('stock_adjustments:create') && (
            <Button onClick={() => openAdjust()}>
              <SlidersHorizontal className="h-4 w-4" />
              Correct stock
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={inventoryQ.data?.items ?? []}
        rowKey={(r) => r.productId}
        isLoading={inventoryQ.isLoading}
        error={inventoryQ.isError ? apiErrorMessage(inventoryQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search name, item code or barcode"
        emptyTitle="No products here"
        emptyMessage="Products you add show up here with their stock."
        pagination={inventoryQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <label className="h-10 flex items-center gap-2 text-sm text-ink cursor-pointer">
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

      <StockCorrection open={adjustOpen} onClose={() => setAdjustOpen(false)} productId={adjustId} />
    </div>
  );
}
