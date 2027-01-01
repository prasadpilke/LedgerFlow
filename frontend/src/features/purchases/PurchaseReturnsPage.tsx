import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ReturnView } from '../../components/ReturnView';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Textarea } from '../../components/ui/Textarea';
import { Tabs } from '../../components/ui/Tabs';
import { useCreateParam } from '../../hooks/useCreateParam';
import { MoneyForm } from '../payments/MoneyForm';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { formatCurrency, formatDate, formatNumber } from '../../utils/format';
import { quantityInputProps } from '../../utils/unitPrecision';

interface PurchaseReturnRow {
  id: string;
  returnNumber: string;
  returnDate: string;
  purchaseNumber: string;
  supplierName: string;
  reason: string;
  totalAmount: string;
  status: string;
}

interface DebitNoteRow {
  id: string;
  debitNoteNumber: string;
  issueDate: string;
  totalAmount: string;
  remainingAmount: string;
  status: string;
  supplierId: string;
  supplierName: string;
  returnNumber: string | null;
}

interface PurchaseOption {
  id: string;
  purchaseNumber: string;
  supplierId: string;
  supplierNameSnapshot: string;
  balanceDue: string;
  status: string;
}

interface PurchaseDetailForReturn {
  purchase: PurchaseOption;
  items: Array<{
    id: string;
    productNameSnapshot: string;
    unitNameSnapshot: string;
    quantity: string;
    /** What came back from this line earlier. */
    returnedQuantity: string;
    unitCost: string;
  }>;
}

export function PurchaseReturnsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canReturn = hasPermission('debit_notes:create');
  const canApply = hasPermission('debit_notes:edit');
  const canRefund = canReturn && hasPermission('payments_made:create');
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<'returns' | 'debits'>('returns');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPurchaseId, setSelectedPurchaseId] = useState('');
  const [reason, setReason] = useState('');
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});

  const [applyModalDn, setApplyModalDn] = useState<DebitNoteRow | null>(null);
  const [applyTargetPurchaseId, setApplyTargetPurchaseId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [refunding, setRefunding] = useState<DebitNoteRow | null>(null);
  const [viewing, setViewing] = useState<PurchaseReturnRow | null>(null);

  const returnsQ = useQuery({
    queryKey: ['purchase-returns', page, search],
    enabled: tab === 'returns',
    queryFn: () =>
      apiClient.get<PaginatedData<PurchaseReturnRow>>(
        `/purchase-returns?page=${page}&limit=15&search=${encodeURIComponent(search)}`,
      ),
  });

  const debitNotesQ = useQuery({
    queryKey: ['debit-notes', page, search],
    enabled: tab === 'debits',
    queryFn: () => apiClient.get<PaginatedData<DebitNoteRow>>(
        `/debit-notes?page=${page}&limit=15&search=${encodeURIComponent(search)}`,
      ),
  });

  const purchasesQ = useQuery({
    queryKey: ['purchases-for-return'],
    enabled: createOpen || Boolean(applyModalDn),
    queryFn: () => apiClient.getAll<PurchaseOption>('/purchases'),
  });

  const purchaseDetailQ = useQuery({
    queryKey: ['purchase-for-return', selectedPurchaseId],
    enabled: createOpen && Boolean(selectedPurchaseId),
    queryFn: () => apiClient.get<PurchaseDetailForReturn>(`/purchases/${selectedPurchaseId}`),
  });

  useEffect(() => {
    if (purchaseDetailQ.data) {
      const next: Record<string, string> = {};
      for (const it of purchaseDetailQ.data.items) {
        next[it.id] = '0';
      }
      setReturnQtys(next);
    }
  }, [purchaseDetailQ.data]);

  const createMutation = useMutation({
    mutationFn: async () => {
      const items = Object.entries(returnQtys)
        .filter(([, q]) => Number(q) > 0)
        .map(([purchaseItemId, q]) => ({ purchaseItemId, quantity: Number(q) }));
      if (selectedPurchaseId && items.length === 0) throw new FormError('Type how many you send back');
      return apiClient.post('/purchase-returns', { purchaseId: selectedPurchaseId, reason, items });
    },
    onSuccess: () => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setSelectedPurchaseId('');
      setReason('');
      showToast('success', 'Return saved, with a debit note');
    },
    onError: (err) => {
      showToast('error', 'The return was not saved', apiErrorMessage(err));
    },
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/debit-notes/${applyModalDn!.id}/apply`, {
        purchaseId: applyTargetPurchaseId,
        amount: Number(applyAmount),
      }),
    onSuccess: () => {
      syncEntity(qc, 'purchases', { businessId: activeOrg?.organizationId });
      setApplyModalDn(null);
      showToast('success', 'The bill is lower by this amount');
    },
    onError: (err) => {
      showToast('error', 'The debit note was not used', apiErrorMessage(err));
    },
  });

  const receivedBills = (purchasesQ.data?.items ?? []).filter((p) =>
    ['received', 'partially_paid', 'paid'].includes(p.status),
  );
  const unpaidBills = (purchasesQ.data?.items ?? []).filter(
    (p) =>
      ['received', 'partially_paid'].includes(p.status) &&
      Number(p.balanceDue) > 0 &&
      (!applyModalDn || p.supplierId === applyModalDn.supplierId),
  );

  const returnCols: ColumnDef<PurchaseReturnRow>[] = [
    {
      key: 'supplierName',
      header: 'Supplier',
      render: (r) => (
        <>
          <OpenRow onClick={() => setViewing(r)}>{r.supplierName}</OpenRow>
          <span className="block text-ink-secondary">{r.returnNumber}</span>
        </>
      ),
    },
    { key: 'returnDate', header: 'Sent back on', render: (r) => formatDate(r.returnDate) },
    { key: 'purchaseNumber', header: 'From bill', render: (r) => r.purchaseNumber },
    { key: 'reason', header: 'Why', render: (r) => <span className="whitespace-normal">{r.reason}</span> },
    {
      key: 'totalAmount',
      header: 'Value',
      align: 'right',
      render: (r) => <span className="font-semibold">{formatCurrency(r.totalAmount, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  ];

  const debitCols: ColumnDef<DebitNoteRow>[] = [
    {
      key: 'supplierName',
      header: 'Supplier',
      render: (d) => (
        <>
          <span className="font-semibold">{d.supplierName}</span>
          <span className="block text-ink-secondary">{d.debitNoteNumber}</span>
        </>
      ),
    },
    { key: 'issueDate', header: 'Date', render: (d) => formatDate(d.issueDate) },
    { key: 'totalAmount', header: 'Amount', align: 'right', render: (d) => formatCurrency(d.totalAmount, currency) },
    {
      key: 'remainingAmount',
      header: 'Not used yet',
      align: 'right',
      render: (d) => <span className="font-semibold">{formatCurrency(d.remainingAmount, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (d) => <StatusBadge status={d.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (d) =>
        Number(d.remainingAmount) > 0 && (
          <RowActions>
            {canApply && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setApplyModalDn(d);
                  setApplyTargetPurchaseId('');
                  setApplyAmount(d.remainingAmount);
                }}
              >
                Use on a bill
              </Button>
            )}
            {canRefund && (
              <Button size="sm" variant="secondary" onClick={() => setRefunding(d)}>
                They paid it back
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const left = (it: { quantity: string; returnedQuantity: string }) =>
    Math.max(0, Number((Number(it.quantity) - Number(it.returnedQuantity)).toFixed(3)));

  const itemColumns: ColumnDef<PurchaseDetailForReturn['items'][number]>[] = [
    {
      key: 'productNameSnapshot',
      header: 'Product',
      render: (it) => <span className="font-semibold">{it.productNameSnapshot}</span>,
    },
    {
      key: 'quantity',
      header: 'You bought',
      align: 'right',
      render: (it) => `${formatNumber(it.quantity, 3)} ${it.unitNameSnapshot}`,
    },
    {
      key: 'left',
      header: 'Can still go back',
      align: 'right',
      render: (it) => (left(it) > 0 ? formatNumber(left(it), 3) : 'All returned'),
    },
    {
      key: 'back',
      header: 'Send back',
      render: (it) => (
        <div className="w-28">
          <Input
            {...quantityInputProps(
              // Older bills may hold part quantities of a whole unit.
              Number.isInteger(Number(it.quantity)) ? it.unitNameSnapshot : null,
              { allowZero: true },
            )}
            max={left(it)}
            aria-label={`${it.productNameSnapshot} to send back`}
            value={returnQtys[it.id] ?? '0'}
            onChange={(e) => setReturnQtys((p) => ({ ...p, [it.id]: e.target.value }))}
          />
        </div>
      ),
    },
  ];

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Purchase returns"
        subtitle="Send goods back to a supplier. The bill they came from gets lower at once, and what is left stays on a debit note."
        actions={
          canReturn ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New return
            </Button>
          ) : undefined
        }
      />

      <Tabs
        label="Purchase returns"
        value={tab}
        onChange={(id) => {
          setTab(id);
          setSearch('');
          setPage(1);
        }}
        tabs={[
          { id: 'returns', label: 'Goods sent back' },
          { id: 'debits', label: 'Debit notes' },
        ]}
      />

      {tab === 'returns' ? (
        <DataTable
          columns={returnCols}
          data={returnsQ.data?.items ?? []}
          rowKey={(r) => r.id}
          isLoading={returnsQ.isLoading}
          error={returnsQ.isError ? apiErrorMessage(returnsQ.error) : null}
          search={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Search return no. or bill no."
          emptyTitle="Nothing sent back"
          emptyMessage="Use New return when you send goods back to a supplier."
          pagination={returnsQ.data?.pagination}
          onPageChange={setPage}
        />
      ) : (
        <DataTable
          columns={debitCols}
          data={debitNotesQ.data?.items ?? []}
          rowKey={(d) => d.id}
          isLoading={debitNotesQ.isLoading}
          search={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Search supplier or note no."
          error={debitNotesQ.isError ? apiErrorMessage(debitNotesQ.error) : null}
          emptyTitle={search ? 'No debit note found' : 'No debit notes yet'}
          emptyMessage={search ? 'Try another name or number.' : 'Each return makes one.'}
          pagination={debitNotesQ.data?.pagination}
          onPageChange={setPage}
        />
      )}

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New return"
        hint="Stock goes down. The value is taken off this bill, and the rest is kept on a debit note."
        width="wide"
        facts={[
          { label: 'Supplier', value: purchaseDetailQ.data?.purchase.supplierNameSnapshot },
          { label: 'Bill no.', value: purchaseDetailQ.data?.purchase.purchaseNumber },
          { label: 'Products going back', value: Object.values(returnQtys).filter((q) => Number(q) > 0).length },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Select
            label="From which bill?"
            required
            value={selectedPurchaseId}
            onChange={(e) => setSelectedPurchaseId(e.target.value)}
          >
            <option value="">Choose a purchase bill</option>
            {receivedBills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.purchaseNumber}, {b.supplierNameSnapshot}
              </option>
            ))}
          </Select>

          {purchaseDetailQ.data && (
            <DataTable columns={itemColumns} data={purchaseDetailQ.data.items} rowKey={(it) => it.id} />
          )}

          <Textarea
            label="Why are you sending it back?"
            required
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save return
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(applyModalDn)}
        onClose={() => setApplyModalDn(null)}
        title={`Use debit note ${applyModalDn?.debitNoteNumber || ''}`}
        hint="Choose the bill you want to pay less on."
        facts={[
          { label: 'Supplier', value: applyModalDn?.supplierName },
          { label: 'Left on it', value: formatCurrency(applyModalDn?.remainingAmount, currency) },
          { label: 'Using now', value: applyAmount && formatCurrency(applyAmount, currency) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            applyMutation.mutate();
          }}
        >
          <p className="lg:hidden text-sm text-ink-secondary">
            {formatCurrency(applyModalDn?.remainingAmount, currency)} is left on it.
          </p>
          <Select
            label="On which bill?"
            required
            value={applyTargetPurchaseId}
            onChange={(e) => {
              setApplyTargetPurchaseId(e.target.value);
              const bill = unpaidBills.find((b) => b.id === e.target.value);
              const most = Math.min(Number(bill?.balanceDue ?? Infinity), Number(applyModalDn?.remainingAmount ?? 0));
              setApplyAmount(String(most));
            }}
          >
            <option value="">Choose an unpaid bill</option>
            {unpaidBills.map((b) => (
              <option key={b.id} value={b.id}>
                {b.purchaseNumber}, {formatCurrency(b.balanceDue, currency)} to pay
              </option>
            ))}
          </Select>
          <Input
            label="Amount"
            type="number"
            min="0.01"
            max={Math.min(
              Number(unpaidBills.find((b) => b.id === applyTargetPurchaseId)?.balanceDue ?? Infinity),
              Number(applyModalDn?.remainingAmount ?? 0),
            )}
            step="0.01"
            required
            value={applyAmount}
            onChange={(e) => setApplyAmount(e.target.value)}
          />
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setApplyModalDn(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={applyMutation.isPending}>
              Use it
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ReturnView
        row={viewing}
        side="purchase"
        party={viewing?.supplierName}
        bill={viewing?.purchaseNumber}
        currency={currency}
        onClose={() => setViewing(null)}
      />
      <MoneyForm
        open={Boolean(refunding)}
        onClose={() => setRefunding(null)}
        side="supplier"
        isRefund
        partyId={refunding?.supplierId ?? ''}
        note={refunding}
      />
    </div>
  );
}
