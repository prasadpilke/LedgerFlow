import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  QuickAddCustomerModal,
  QuickAddWarehouseModal,
} from '../../components/quick-add';
import { ItemPicker } from '../../components/ItemPicker';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Textarea } from '../../components/ui/Textarea';
import { UnitChoice } from '../../components/UnitChoice';
import { useRateCheck } from '../../components/useRateCheck';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCustomerRates } from '../../hooks/useCustomerRates';
import { useCreateParam } from '../../hooks/useCreateParam';
import { unitAndRate, useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useSearchText } from '../../hooks/useSearchText';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Customer, PaginatedData } from '../../types/api';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps } from '../../utils/unitPrecision';

interface OrderLine {
  item: SellableItem | null;
  /** Sold in single pieces out of a full unit. */
  loose: boolean;
  quantity: string;
  unitPrice: string;
}

const EMPTY_LINE: OrderLine = { item: null, loose: false, quantity: '1', unitPrice: '' };

interface SalesOrderRow {
  id: string;
  orderNumber: string;
  orderDate: string;
  expectedDeliveryDate: string | null;
  customerNameSnapshot: string;
  customerPhone?: string | null;
  warehouseId: string;
  warehouseName: string;
  status: string;
  grandTotal: string;
}

interface SalesOrderDetail {
  order: SalesOrderRow & { notes: string | null; quotationId: string | null };
  items: Array<{
    id: string;
    productId: string;
    productNameSnapshot: string;
    unitNameSnapshot: string;
    skuSnapshot: string;
    quantity: string;
    fulfilledQuantity: string;
    unitPrice: string;
    lineTotal: string;
  }>;
}

export function SalesOrdersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canCreate = hasPermission('sales_orders:create');
  const canManage = hasPermission('sales_orders:edit');
  const canBill = hasPermission('invoices:create');
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useSearchText();
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [fulfilQtys, setFulfilQtys] = useState<Record<string, string>>({});
  const [cancelling, setCancelling] = useState(false);

  const [customerId, setCustomerId] = useState('');
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<OrderLine[]>([
    EMPTY_LINE,
  ]);
  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice(
    'sell', createOpen,
  );

  const rateOf = useCustomerRates(
    customerId,
    useCallback(
      (newRate) =>
        setLines((prev) =>
          prev.map((l) => (l.item ? { ...l, unitPrice: newRate(l.item, l.loose, l.unitPrice) } : l)),
        ),
      [],
    ),
  );
  const { checkRates, freeItemsDialog } = useRateCheck();

  const listQ = useQuery({
    queryKey: ['sales-orders', page, search, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '15' });
      if (search) p.set('search', search);
      if (statusFilter) p.set('status', statusFilter);
      return apiClient.get<PaginatedData<SalesOrderRow>>(`/sales-orders?${p.toString()}`);
    },
  });

  const detailQ = useQuery({
    queryKey: ['sales-order', detailId],
    enabled: Boolean(detailId),
    queryFn: () => apiClient.get<SalesOrderDetail>(`/sales-orders/${detailId}`),
  });

  useEffect(() => {
    if (detailQ.data) {
      const map: Record<string, string> = {};
      for (const it of detailQ.data.items) {
        const rem = Math.max(0, Number(it.quantity) - Number(it.fulfilledQuantity));
        map[it.id] = String(rem);
      }
      setFulfilQtys(map);
    }
  }, [detailQ.data]);

  const customersQ = useQuery({
    queryKey: ['customers-lookup-so'],
    enabled: createOpen,
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
  });

  const catalog = useCatalogItems(createOpen);

  const updateLine = (idx: number, patch: Partial<OrderLine>) =>
    setLines((p) => p.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const unitOf = (line: OrderLine) => (line.item ? unitAndRate(line.item, line.loose).unit : undefined);

  const createMutation = useMutation({
    mutationFn: async () => {
      const ordered = lines.flatMap((l) => (l.item ? [{ ...l, item: l.item }] : []));
      if (ordered.length === 0) throw new FormError('Add at least one product');
      assertQuantities(ordered.map((l) => ({ name: l.item.name, quantity: l.quantity, unit: unitOf(l) })));
      return apiClient.post('/sales-orders', {
        customerId: customerId || null,
        warehouseId: warehouseId || undefined,
        expectedDeliveryDate: expectedDeliveryDate || undefined,
        notes: notes || undefined,
        items: ordered.map((l) => ({
          productId: l.item.productId,
          variantId: l.item.variantId,
          loose: l.loose,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
        })),
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'salesOrders', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setCustomerId('');
      setExpectedDeliveryDate('');
      setNotes('');
      setLines([EMPTY_LINE]);
      showToast('success', 'Sales order saved');
    },
    onError: (err) => {
      showToast('error', 'The order was not saved', apiErrorMessage(err));
    },
  });

  const order = detailQ.data?.order;
  const partlyBilled = order?.status === 'partially_fulfilled';
  const canCancel = canManage && ['draft', 'confirmed', 'partially_fulfilled'].includes(order?.status ?? '');

  const statusMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/sales-orders/${id}/status`, { status: 'cancelled' }),
    onSuccess: (_, id) => {
      syncEntity(qc, 'salesOrders', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['sales-order', id] });
      setCancelling(false);
      showToast('success', partlyBilled ? 'The rest of the order is closed' : 'Order cancelled');
    },
    onError: (err) => {
      showToast('error', 'The order was not changed', apiErrorMessage(err));
    },
  });

  const convertMutation = useMutation({
    mutationFn: (id: string) => {
      const items = Object.entries(fulfilQtys)
        .filter(([, q]) => Number(q) > 0)
        .map(([orderItemId, q]) => ({ orderItemId, quantity: Number(q) }));
      return apiClient.post<{ invoice: { id: string; invoiceNumber: string } }>(`/sales-orders/${id}/convert-to-invoice`, {
        finalizeImmediately: false,
        items,
      });
    },
    onSuccess: ({ invoice }) => {
      syncEntity(qc, 'salesOrders', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['sales-order', detailId] });
      showToast('success', `Draft invoice ${invoice.invoiceNumber} is ready`);
      navigate(`/sales/invoices/${invoice.id}`);
    },
    onError: (err) => {
      showToast('error', 'The invoice was not made', apiErrorMessage(err));
    },
  });

  const customers = mergeCreated(customersQ.data?.items, extraCustomers);

  useCreateParam(() => setCreateOpen(true));

  const columns: ColumnDef<SalesOrderRow>[] = [
    {
      key: 'customerNameSnapshot',
      header: 'Customer',
      render: (o) => (
        <>
          <OpenRow onClick={() => setDetailId(o.id)}>{o.customerNameSnapshot}</OpenRow>
          <span className="block text-ink-secondary">{o.orderNumber}</span>
        </>
      ),
    },
    { key: 'orderDate', header: 'Ordered on', render: (o) => formatDate(o.orderDate) },
    { key: 'expectedDeliveryDate', header: 'Deliver by', render: (o) => formatDate(o.expectedDeliveryDate) },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (o) => <span className="font-semibold">{formatCurrency(o.grandTotal, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (o) => <StatusBadge status={o.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (o) => (
        <RowActions>
          {canBill && ['confirmed', 'partially_fulfilled'].includes(o.status) && (
            <Button size="sm" variant="secondary" onClick={() => setDetailId(o.id)}>
              Make the invoice
            </Button>
          )}
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="SALES_ORDER"
            documentId={o.id}
            documentNumber={o.orderNumber}
            customerName={o.customerNameSnapshot}
            customerPhone={o.customerPhone}
            totalAmount={o.grandTotal}
            currency={currency}
          />
        </RowActions>
      ),
    },
  ];

  const canBillNow = Boolean(canBill && order && ['confirmed', 'partially_fulfilled'].includes(order.status));

  const itemColumns: ColumnDef<SalesOrderDetail['items'][number]>[] = [
    {
      key: 'productNameSnapshot',
      header: 'Product',
      render: (it) => (
        <>
          <span className="font-semibold">{it.productNameSnapshot}</span>
          <span className="block text-ink-secondary">{it.skuSnapshot}</span>
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'Ordered',
      align: 'right',
      render: (it) => `${formatNumber(it.quantity, 3)} ${it.unitNameSnapshot}`,
    },
    {
      key: 'fulfilledQuantity',
      header: 'Already billed',
      align: 'right',
      render: (it) => formatNumber(it.fulfilledQuantity, 3),
    },
    ...(canBillNow
      ? [
          {
            key: 'now',
            header: 'Bill now',
            render: (it: SalesOrderDetail['items'][number]) => {
              const remaining = Math.max(0, Number(it.quantity) - Number(it.fulfilledQuantity));
              if (remaining === 0) return <span className="text-ink-secondary">All billed</span>;
              return (
                <div className="w-28">
                  <Input
                    {...quantityInputProps(
                      // Older bills may hold part quantities of a whole unit.
                      Number.isInteger(Number(it.quantity)) ? it.unitNameSnapshot : null,
                      { allowZero: true },
                    )}
                    max={remaining}
                    aria-label={`${it.productNameSnapshot} to bill now`}
                    value={fulfilQtys[it.id] ?? '0'}
                    onChange={(e) => setFulfilQtys((p) => ({ ...p, [it.id]: e.target.value }))}
                  />
                </div>
              );
            },
          },
        ]
      : [
          {
            key: 'lineTotal',
            header: 'Total',
            align: 'right' as const,
            render: (it: SalesOrderDetail['items'][number]) => formatCurrency(it.lineTotal, currency),
          },
        ]),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales orders"
        subtitle="Orders you have accepted. Bill all of one, or only the part you are sending."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New sales order
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(o) => o.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search customer or order no."
        emptyTitle={search || statusFilter ? 'No order found' : 'No sales orders yet'}
        emptyMessage={
          search || statusFilter
            ? 'Try another name, number or status.'
            : 'Write one down when a customer orders now and takes the goods later.'
        }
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
              <option value="confirmed">Confirmed</option>
              <option value="partially_fulfilled">Partly billed</option>
              <option value="fulfilled">Billed</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New sales order"
        hint="An order you have accepted but not billed yet."
        width="full"
        facts={[
          { label: 'Customer', value: customers.find((c) => c.id === customerId)?.name ?? 'Walk-in customer' },
          { label: 'Goods leave from', value: warehouses.find((w) => w.id === warehouseId)?.name },
          { label: 'Deliver by', value: expectedDeliveryDate && formatDate(expectedDeliveryDate) },
          { label: 'Products', value: lines.filter((l) => l.item).length },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            checkRates(
              lines.flatMap((l) => (l.item ? [{ name: l.item.name, unitPrice: l.unitPrice }] : [])),
              () => createMutation.mutate(),
            );
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              addNewLabel="New customer"
              onAddNew={
                hasPermission('customers:create')
                  ? (q) => {
                      setCustInitialName(q);
                      setCustQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Walk-in customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select
              label="Goods leave from"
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
              label="Deliver by (optional)"
              type="date"
              min={todayIso()}
              value={expectedDeliveryDate}
              onChange={(e) => setExpectedDeliveryDate(e.target.value)}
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
                    onChange={(item) =>
                      updateLine(idx, { item, loose: false, unitPrice: item ? rateOf(item, false).unitPrice : '' })
                    }
                  />
                </LineField>
                <LineField>
                  <Input
                    label="Quantity"
                    {...quantityInputProps(unitOf(line))}
                    value={line.quantity}
                    onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                  />
                  <UnitChoice
                    item={line.item ?? undefined}
                    unit={unitOf(line) ?? ''}
                    loose={line.loose}
                    itemLabel={line.item?.name ?? `item ${idx + 1}`}
                    onChange={(loose) =>
                      line.item && updateLine(idx, { loose, unitPrice: rateOf(line.item, loose).unitPrice })
                    }
                  />
                </LineField>
                <LineField size="money">
                  <Input
                    label="Rate"
                    type="number"
                    min="0"
                    step="0.01"
                                        value={line.unitPrice}
                    onChange={(e) =>
                      setLines((p) => p.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x)))
                    }
                  />
                </LineField>
              </Line>
            ))}
          </Lines>

          <Textarea label="Note (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save sales order
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={order ? `Sales order ${order.orderNumber}` : 'Sales order'}
        reading
        width="full"
        facts={
          order && [
            { label: 'Customer', value: order.customerNameSnapshot },
            { label: 'Ordered on', value: formatDate(order.orderDate) },
            ...(order.expectedDeliveryDate
              ? [{ label: 'Deliver by', value: formatDate(order.expectedDeliveryDate) }]
              : []),
            { label: 'Goods leave from', value: order.warehouseName },
            { label: 'Total', value: formatCurrency(order.grandTotal, currency) },
            { label: 'Status', value: <StatusBadge status={order.status} /> },
          ]
        }
      >
        {order ? (
          <div className="space-y-5">
            {order.notes && <p className="text-sm text-ink-secondary whitespace-pre-line">{order.notes}</p>}
            {canBillNow && (
              <p className="text-sm text-ink-secondary">
                Sending only a part? Change the numbers under Bill now. The rest stays on the order.
              </p>
            )}
            <DataTable columns={itemColumns} data={detailQ.data?.items ?? []} rowKey={(it) => it.id} />

            <div>
              <WhatsAppShareButton
                documentType="SALES_ORDER"
                documentId={order.id}
                documentNumber={order.orderNumber}
                customerName={order.customerNameSnapshot}
                customerPhone={order.customerPhone}
                totalAmount={order.grandTotal}
                currency={currency}
              />
            </div>

            {(canCancel || canBillNow) && (
              <SlipFooter>
                {canCancel && (
                  <Button variant="ghost" onClick={() => setCancelling(true)}>
                    {partlyBilled ? 'Close the rest' : 'Cancel order'}
                  </Button>
                )}
                {canBillNow && (
                  <Button onClick={() => convertMutation.mutate(order.id)} isLoading={convertMutation.isPending}>
                    Make the invoice
                  </Button>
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
        onConfirm={() => order && statusMutation.mutate(order.id)}
        title={partlyBilled ? 'Close the rest of this order?' : 'Cancel this order?'}
        message={
          partlyBilled
            ? `What is billed from ${order?.orderNumber} stays. The goods that are left are not delivered any more.`
            : `Order ${order?.orderNumber} stays in the list as cancelled, and no invoice can be made from it.`
        }
        confirmLabel={partlyBilled ? 'Close the rest' : 'Cancel order'}
        isLoading={statusMutation.isPending}
      />

      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          setCustomerId(cust.id);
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
