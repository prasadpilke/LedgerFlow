import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, Warehouse } from '../../types/api';
import { STOCK_MOVES, stockRegisterColumns, type StockMove } from './stockRegister';

interface MovementItem extends StockMove {
  productId: string;
  productName: string;
  sku: string;
}

/** Every item that came in or went out, and why. */
export function StockHistoryPage() {
  const { activeOrg } = useAuth();
  const [page, setPage] = useState(1);
  const [movementType, setMovementType] = useState('');
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const warehousesQ = useQuery({
    queryKey: ['warehouses-active'],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
  });
  /** A new filter starts on the first page again. */
  const filter = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };
  const filtered = Boolean(movementType || search || warehouseId || from || to);

  const movementsQ = useQuery({
    queryKey: ['inventory-movements', activeOrg?.organizationId, page, movementType, search, warehouseId, from, to],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      for (const [name, value] of Object.entries({ movementType, search, warehouseId, from, to })) {
        if (value) params.set(name, value);
      }
      return apiClient.get<PaginatedData<MovementItem>>(`/inventory/movements?${params.toString()}`);
    },
  });

  const columns: ColumnDef<MovementItem>[] = [
    {
      key: 'productName',
      header: 'Product',
      render: (m) => (
        <>
          <Link to={`/inventory/products/${m.productId}`} className="font-semibold text-brand hover:underline">
            {m.productName}
          </Link>
          <span className="block text-ink-secondary">{m.sku}</span>
        </>
      ),
    },
    ...stockRegisterColumns<MovementItem>(),
  ];

  return (
    <div>
      <PageHeader
        title="Stock history"
        subtitle="Every item that came in or went out, and why."
      />
      <DataTable
        columns={columns}
        data={movementsQ.data?.items ?? []}
        rowKey={(m) => m.id}
        isLoading={movementsQ.isLoading}
        error={movementsQ.isError ? apiErrorMessage(movementsQ.error) : null}
        search={search}
        onSearchChange={filter(setSearch)}
        searchPlaceholder="Search product or item code"
        emptyTitle={filtered ? 'Nothing found' : 'Nothing has moved yet'}
        emptyMessage={
          filtered
            ? 'Try other dates, another place or another search.'
            : 'Every purchase, sale, transfer and correction is written down here.'
        }
        pagination={movementsQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <>
          <div className="w-52">
            <Select
              size="sm"
              searchable={false}
              aria-label="What happened"
              value={movementType}
              onChange={(e) => filter(setMovementType)(e.target.value)}
            >
              <option value="">Everything</option>
              {Object.entries(STOCK_MOVES).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-48">
            <Select
              size="sm"
              aria-label="Warehouse"
              value={warehouseId}
              onChange={(e) => filter(setWarehouseId)(e.target.value)}
            >
              <option value="">All warehouses</option>
              {(warehousesQ.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink">
            From
            <input
              type="date"
              className="h-10 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
              value={from}
              max={to || undefined}
              onChange={(e) => filter(setFrom)(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            To
            <input
              type="date"
              className="h-10 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
              value={to}
              min={from || undefined}
              onChange={(e) => filter(setTo)(e.target.value)}
            />
          </label>
          </>
        }
      />
    </div>
  );
}
