import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QuickAddProductModal } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { useCanSeeCosts } from '../../hooks/useCanSeeCosts';
import { useCreateParam } from '../../hooks/useCreateParam';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Category, PaginatedData, Product } from '../../types/api';
import { formatCurrency, formatSellingPrice, hasSellingPrice } from '../../utils/format';
import { gstLabel } from '../../utils/gstOptions';
import { stockText } from '../../utils/stockUnits';

/** The list of products. */
export function ProductsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [categoryId, setCategoryId] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [archiving, setArchiving] = useState<Product | null>(null);

  const productsQ = useQuery({
    queryKey: ['products', activeOrg?.organizationId, page, search, status, categoryId, lowStockOnly, sortBy, sortOrder],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '15',
        status,
        sortBy,
        sortOrder,
      });
      if (search) params.set('search', search);
      if (categoryId) params.set('categoryId', categoryId);
      if (lowStockOnly) params.set('lowStockOnly', 'true');
      return apiClient.get<PaginatedData<Product>>(`/products?${params.toString()}`);
    },
  });

  const categoriesQ = useQuery({
    queryKey: ['categories', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Category[]>('/categories'),
  });

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  useCreateParam(openCreate);

  const openEdit = (p: Product) => {
    setEditing(p);
    setModalOpen(true);
  };

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/products/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'products', { businessId: activeOrg?.organizationId });
      showToast('success', 'Product archived');
      setArchiving(null);
    },
    onError: (err) => {
      setArchiving(null);
      showToast('error', 'The product was not archived', apiErrorMessage(err));
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/products/${id}/restore`),
    onSuccess: () => {
      syncEntity(qc, 'products', { businessId: activeOrg?.organizationId });
      showToast('success', 'The product is back');
    },
    onError: (err) => showToast('error', 'The product was not brought back', apiErrorMessage(err)),
  });

  const handleSort = (key: string) => {
    if (sortBy === key) {
      setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortOrder('asc');
    }
  };

  const canSeeCosts = useCanSeeCosts();

  const columns: ColumnDef<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      sortable: true,
      render: (p) => (
        <>
          <Link to={`/inventory/products/${p.id}`} className="font-semibold text-brand hover:underline">
            {p.name}
          </Link>
          <span className="block text-ink-secondary">
            {[p.sku, p.categoryName, p.preferredSupplierName && `from ${p.preferredSupplierName}`]
              .filter(Boolean)
              .join(', ')}
          </span>
        </>
      ),
    },
    ...(canSeeCosts
      ? [
          {
            key: 'purchasePrice',
            header: 'Purchase price',
            align: 'right' as const,
            render: (p: Product) =>
              p.purchasePrice !== null && p.purchasePrice !== undefined
                ? formatCurrency(p.purchasePrice, currency)
                : '-',
          },
        ]
      : []),
    {
      key: 'sellingPrice',
      header: 'Selling price',
      align: 'right',
      sortable: true,
      render: (p) => (
        <span className={hasSellingPrice(p.sellingPrice) ? '' : 'text-ink-secondary'}>
          {formatSellingPrice(p.sellingPrice, currency)}
        </span>
      ),
    },
    {
      key: 'taxRate',
      header: 'GST',
      align: 'right',
      render: (p) => gstLabel(p),
    },
    {
      key: 'currentStock',
      header: 'Stock',
      align: 'right',
      render: (p) => {
        if (p.isService) return <span className="text-ink-secondary">Service</span>;
        const low = Number(p.minStockLevel) > 0 && Number(p.currentStock) <= Number(p.minStockLevel);
        return (
          <div className="flex flex-wrap items-center justify-end gap-x-2">
            {low && <StatusBadge status="low_stock" />}
            <span className="font-semibold">
              {stockText(p.currentStock, p)}
            </span>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusBadge status={p.status} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) => (
        <RowActions>
          {hasPermission('products:edit') && (
            <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
              Edit
            </Button>
          )}
          {p.status === 'archived' && hasPermission('products:edit') && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => restoreMutation.mutate(p.id)}
              disabled={restoreMutation.isPending}
            >
              Bring back
            </Button>
          )}
          {p.status === 'active' && hasPermission('products:delete') && (
            <Button size="sm" variant="ghost" onClick={() => setArchiving(p)}>
              Archive
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle="Everything you buy and sell, with prices and GST rates."
        actions={
          hasPermission('products:create') && (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New product
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={productsQ.data?.items ?? []}
        rowKey={(p) => p.id}
        isLoading={productsQ.isLoading}
        error={productsQ.isError ? 'The products could not be loaded' : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search name, item code or barcode"
        emptyTitle="No products here"
        emptyMessage="Add one with New product, or try another search."
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={handleSort}
        pagination={productsQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <>
            <div className="w-44">
              <Select
                size="sm"
                aria-label="Category"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {categoriesQ.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-36">
              <Select
                size="sm"
                searchable={false}
                aria-label="Status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="all">All products</option>
              </Select>
            </div>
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
          </>
        }
      />

      <QuickAddProductModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editing={editing}
      />

      <ConfirmDialog
        open={Boolean(archiving)}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archiveMutation.mutate(archiving.id)}
        title="Archive this product?"
        message={`${archiving?.name} will no longer be offered on new bills. Old bills and its stock history stay as they are. It can be brought back later.`}
        confirmLabel="Archive"
        isLoading={archiveMutation.isPending}
      />
    </div>
  );
}
