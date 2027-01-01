import { useQuery } from '@tanstack/react-query';
import { apiClient, apiErrorMessage } from '../services/apiClient';
import { formatCurrency, formatDate, formatNumber } from '../utils/format';
import { DataTable, type ColumnDef } from './ui/DataTable';
import { Slip } from './ui/Slip';

interface ReturnItem {
  id: string;
  productName: string;
  sku: string;
  unitName: string;
  quantity: string;
  lineTotal: string;
  condition?: 'saleable' | 'damaged';
}

interface ReturnRow {
  id: string;
  returnNumber: string;
  returnDate: string;
  reason: string;
  totalAmount: string;
}

interface ReturnDetail {
  items: ReturnItem[];
}

/** What was in one return, for a customer's and a supplier's returns. */
export function ReturnView({
  row,
  side,
  party,
  bill,
  currency,
  onClose,
}: {
  row: ReturnRow | null;
  side: 'sales' | 'purchase';
  party?: string;
  bill?: string;
  currency: string;
  onClose: () => void;
}) {
  const detailQ = useQuery({
    queryKey: [`${side}-returns`, 'detail', row?.id],
    enabled: Boolean(row),
    queryFn: () => apiClient.get<ReturnDetail>(`/${side}-returns/${row!.id}`),
  });

  const columns: ColumnDef<ReturnItem>[] = [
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
    {
      key: 'quantity',
      header: 'Quantity',
      align: 'right',
      render: (it) => `${formatNumber(it.quantity, 3)} ${it.unitName}`,
    },
    ...(side === 'sales'
      ? [
          {
            key: 'condition',
            header: 'Condition',
            render: (it: ReturnItem) => (it.condition === 'damaged' ? 'Damaged, not for sale' : 'Good, back in stock'),
          },
        ]
      : []),
    { key: 'lineTotal', header: 'Value', align: 'right', render: (it) => formatCurrency(it.lineTotal, currency) },
  ];

  return (
    <Slip
      open={Boolean(row)}
      onClose={onClose}
      title={`Return ${row?.returnNumber ?? ''}`}
      reading
      width="wide"
      facts={[
        { label: side === 'sales' ? 'Customer' : 'Supplier', value: party },
        { label: 'From bill', value: bill },
        { label: side === 'sales' ? 'Taken back on' : 'Sent back on', value: row && formatDate(row.returnDate) },
        { label: 'Value', value: row && formatCurrency(row.totalAmount, currency) },
      ]}
    >
      <div className="space-y-4">
        <p className="text-sm text-ink">{row?.reason}</p>
        <DataTable
          columns={columns}
          data={detailQ.data?.items ?? []}
          rowKey={(it) => it.id}
          isLoading={detailQ.isLoading}
          error={detailQ.isError ? apiErrorMessage(detailQ.error) : null}
        />
      </div>
    </Slip>
  );
}
