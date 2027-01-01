import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCreateParam } from '../../hooks/useCreateParam';
import { MoneyForm } from '../payments/MoneyForm';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { PaginatedData } from '../../types/api';
import { formatCurrency, formatDate, formatNumber } from '../../utils/format';
import { quantityInputProps } from '../../utils/unitPrecision';

interface SalesReturnRow {
  id: string;
  returnNumber: string;
  returnDate: string;
  salesInvoiceId: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone?: string | null;
  reason: string;
  totalAmount: string;
  status: string;
}

interface CreditNoteRow {
  id: string;
  creditNoteNumber: string;
  issueDate: string;
  totalAmount: string;
  appliedAmount: string;
  remainingAmount: string;
  status: string;
  customerId: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  returnNumber: string | null;
}

interface InvoiceOption {
  id: string;
  invoiceNumber: string;
  customerId: string | null;
  customerNameSnapshot: string;
  docType: string;
  balanceDue: string;
  status: string;
}

interface InvoiceDetailForReturn {
  invoice: InvoiceOption;
  items: Array<{
    id: string;
    productNameSnapshot: string;
    unitNameSnapshot: string;
    skuSnapshot: string;
    quantity: string;
    /** What came back from this line earlier. */
    returnedQuantity: string;
    unitPrice: string;
  }>;
}

export function SalesReturnsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const canReturn = hasPermission('credit_notes:create');
  const canApply = hasPermission('credit_notes:edit');
  const canRefund = canReturn && hasPermission('payment_receipts:create');
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<'returns' | 'credits'>('returns');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(searchParams.get('invoiceId') || '');
  const [reason, setReason] = useState('');
  const [returnLines, setReturnLines] = useState<
    Record<string, { qty: string; condition: 'saleable' | 'damaged' }>
  >({});

  const [applyModalCn, setApplyModalCn] = useState<CreditNoteRow | null>(null);
  const [applyTargetInvoiceId, setApplyTargetInvoiceId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [refunding, setRefunding] = useState<CreditNoteRow | null>(null);
  const [viewing, setViewing] = useState<SalesReturnRow | null>(null);

  useEffect(() => {
    const qInv = searchParams.get('invoiceId');
    if (qInv && canReturn) {
      setSelectedInvoiceId(qInv);
      setCreateOpen(true);
    }
  }, [searchParams, canReturn]);

  const returnsQ = useQuery({
    queryKey: ['sales-returns', page, search],
    enabled: tab === 'returns',
    queryFn: () =>
      apiClient.get<PaginatedData<SalesReturnRow>>(
        `/sales-returns?page=${page}&limit=15&search=${encodeURIComponent(search)}`,
      ),
  });

  const creditNotesQ = useQuery({
    queryKey: ['credit-notes', page, search],
    enabled: tab === 'credits',
    queryFn: () => apiClient.get<PaginatedData<CreditNoteRow>>(
        `/credit-notes?page=${page}&limit=15&search=${encodeURIComponent(search)}`,
      ),
  });

  const invoicesQ = useQuery({
    queryKey: ['invoices-for-return'],
    enabled: createOpen || Boolean(applyModalCn),
    queryFn: () => apiClient.getAll<InvoiceOption>('/sales/invoices'),
  });

  const invoiceDetailQ = useQuery({
    queryKey: ['invoice-for-return', selectedInvoiceId],
    enabled: createOpen && Boolean(selectedInvoiceId),
    queryFn: () => apiClient.get<InvoiceDetailForReturn>(`/sales/invoices/${selectedInvoiceId}`),
  });

  useEffect(() => {
    if (invoiceDetailQ.data) {
      const next: Record<string, { qty: string; condition: 'saleable' | 'damaged' }> = {};
      for (const it of invoiceDetailQ.data.items) {
        next[it.id] = { qty: '0', condition: 'saleable' };
      }
      setReturnLines(next);
    }
  }, [invoiceDetailQ.data]);

  const createMutation = useMutation({
    mutationFn: async () => {
      const items = Object.entries(returnLines)
        .filter(([, v]) => Number(v.qty) > 0)
        .map(([salesInvoiceItemId, v]) => ({
          salesInvoiceItemId,
          quantity: Number(v.qty),
          condition: v.condition,
        }));
      if (selectedInvoiceId && items.length === 0) throw new FormError('Type how many came back');
      return apiClient.post('/sales-returns', { salesInvoiceId: selectedInvoiceId, reason, items });
    },
    onSuccess: () => {
      syncEntity(qc, 'salesReturns', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setSelectedInvoiceId('');
      setReason('');
      showToast('success', 'Return saved, with a credit note');
    },
    onError: (err) => {
      showToast('error', 'The return was not saved', apiErrorMessage(err));
    },
  });

  const applyMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/credit-notes/${applyModalCn!.id}/apply`, {
        salesInvoiceId: applyTargetInvoiceId,
        amount: Number(applyAmount),
      }),
    onSuccess: () => {
      syncEntity(qc, 'creditNotes', { businessId: activeOrg?.organizationId });
      setApplyModalCn(null);
      showToast('success', 'The bill is lower by this amount');
    },
    onError: (err) => {
      showToast('error', 'The credit note was not used', apiErrorMessage(err));
    },
  });

  const finalizedInvoices = (invoicesQ.data?.items ?? []).filter(
    (i) =>
      ['finalized', 'partially_paid', 'paid'].includes(i.status) &&
      ['tax_invoice', 'pos_bill', 'export_tax'].includes(i.docType),
  );
  const unpaidInvoices = (invoicesQ.data?.items ?? []).filter(
    (i) =>
      ['finalized', 'partially_paid'].includes(i.status) &&
      Number(i.balanceDue) > 0 &&
      (!applyModalCn?.customerId || i.customerId === applyModalCn.customerId),
  );

  const returnCols: ColumnDef<SalesReturnRow>[] = [
    {
      key: 'customerName',
      header: 'Customer',
      render: (r) => (
        <>
          <OpenRow onClick={() => setViewing(r)}>{r.customerName}</OpenRow>
          <span className="block text-ink-secondary">{r.returnNumber}</span>
        </>
      ),
    },
    { key: 'returnDate', header: 'Taken back on', render: (r) => formatDate(r.returnDate) },
    { key: 'invoiceNumber', header: 'From bill', render: (r) => (
        <Link to={`/sales/invoices/${r.salesInvoiceId}`} className="font-semibold text-brand hover:underline">
          {r.invoiceNumber}
        </Link>
      ) },
    { key: 'reason', header: 'Why', render: (r) => <span className="whitespace-normal">{r.reason}</span> },
    {
      key: 'totalAmount',
      header: 'Value',
      align: 'right',
      render: (r) => <span className="font-semibold">{formatCurrency(r.totalAmount, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => (
        <RowActions>
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="SALES_RETURN"
            documentId={r.id}
            documentNumber={r.returnNumber}
            customerName={r.customerName}
            customerPhone={r.customerPhone}
            totalAmount={r.totalAmount}
            currency={currency}
          />
        </RowActions>
      ),
    },
  ];

  const creditCols: ColumnDef<CreditNoteRow>[] = [
    {
      key: 'customerName',
      header: 'Customer',
      render: (c) => (
        <>
          <span className="font-semibold">{c.customerName || 'No saved customer'}</span>
          <span className="block text-ink-secondary">{c.creditNoteNumber}</span>
        </>
      ),
    },
    { key: 'issueDate', header: 'Date', render: (c) => formatDate(c.issueDate) },
    { key: 'totalAmount', header: 'Amount', align: 'right', render: (c) => formatCurrency(c.totalAmount, currency) },
    {
      key: 'remainingAmount',
      header: 'Not used yet',
      align: 'right',
      render: (c) => <span className="font-semibold">{formatCurrency(c.remainingAmount, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) => (
        <RowActions>
          {canApply && c.customerId && Number(c.remainingAmount) > 0 && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setApplyModalCn(c);
                setApplyTargetInvoiceId('');
                setApplyAmount(c.remainingAmount);
              }}
            >
              Use on a bill
            </Button>
          )}
          {canRefund && Number(c.remainingAmount) > 0 && (
            <Button size="sm" variant="secondary" onClick={() => setRefunding(c)}>
              Give money back
            </Button>
          )}
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="CREDIT_NOTE"
            documentId={c.id}
            documentNumber={c.creditNoteNumber}
            customerName={c.customerName}
            customerPhone={c.customerPhone}
            totalAmount={c.totalAmount}
            currency={currency}
          />
        </RowActions>
      ),
    },
  ];

  const lineOf = (id: string) => returnLines[id] ?? { qty: '0', condition: 'saleable' as const };
  const updateReturnLine = (id: string, change: Partial<{ qty: string; condition: 'saleable' | 'damaged' }>) =>
    setReturnLines((p) => ({ ...p, [id]: { ...lineOf(id), ...change } }));

  const left = (it: { quantity: string; returnedQuantity: string }) =>
    Math.max(0, Number((Number(it.quantity) - Number(it.returnedQuantity)).toFixed(3)));

  const itemColumns: ColumnDef<InvoiceDetailForReturn['items'][number]>[] = [
    {
      key: 'productNameSnapshot',
      header: 'Product',
      render: (it) => <span className="font-semibold">{it.productNameSnapshot}</span>,
    },
    {
      key: 'quantity',
      header: 'They bought',
      align: 'right',
      render: (it) => `${formatNumber(it.quantity, 3)} ${it.unitNameSnapshot}`,
    },
    {
      key: 'left',
      header: 'Can still come back',
      align: 'right',
      render: (it) => (left(it) > 0 ? formatNumber(left(it), 3) : 'All returned'),
    },
    {
      key: 'back',
      header: 'Taking back',
      render: (it) => (
        <div className="w-28">
          <Input
            {...quantityInputProps(
              // Older bills may hold part quantities of a whole unit.
              Number.isInteger(Number(it.quantity)) ? it.unitNameSnapshot : null,
              { allowZero: true },
            )}
            max={left(it)}
            aria-label={`${it.productNameSnapshot} to take back`}
            value={lineOf(it.id).qty}
            onChange={(e) => updateReturnLine(it.id, { qty: e.target.value })}
          />
        </div>
      ),
    },
    {
      key: 'condition',
      header: 'Condition',
      render: (it) => (
        <div className="w-52 max-w-full">
          <Select
            searchable={false}
            aria-label={`Condition of ${it.productNameSnapshot}`}
            value={lineOf(it.id).condition}
            onChange={(e) => updateReturnLine(it.id, { condition: e.target.value as 'saleable' | 'damaged' })}
          >
            <option value="saleable">Good, back into stock</option>
            <option value="damaged">Damaged, not for sale</option>
          </Select>
        </div>
      ),
    },
  ];

  useCreateParam(() => setCreateOpen(true));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales returns"
        subtitle="Take goods back from a customer. The bill they came from gets lower at once, and what is left stays on a credit note."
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
        label="Sales returns"
        value={tab}
        onChange={(id) => {
          setTab(id);
          setSearch('');
          setPage(1);
        }}
        tabs={[
          { id: 'returns', label: 'Goods taken back' },
          { id: 'credits', label: 'Credit notes' },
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
          emptyTitle="Nothing taken back"
          emptyMessage="Use New return when a customer brings goods back."
          pagination={returnsQ.data?.pagination}
          onPageChange={setPage}
        />
      ) : (
        <DataTable
          columns={creditCols}
          data={creditNotesQ.data?.items ?? []}
          rowKey={(c) => c.id}
          isLoading={creditNotesQ.isLoading}
          search={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Search customer or note no."
          error={creditNotesQ.isError ? apiErrorMessage(creditNotesQ.error) : null}
          emptyTitle={search ? 'No credit note found' : 'No credit notes yet'}
          emptyMessage={search ? 'Try another name or number.' : 'Each return makes one.'}
          pagination={creditNotesQ.data?.pagination}
          onPageChange={setPage}
        />
      )}

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New return"
        hint="Good pieces go back into stock. The value is taken off this bill, and the rest is kept on a credit note."
        width="full"
        facts={[
          { label: 'Customer', value: invoiceDetailQ.data?.invoice.customerNameSnapshot },
          { label: 'Bill no.', value: invoiceDetailQ.data?.invoice.invoiceNumber },
          { label: 'Products coming back', value: Object.values(returnLines).filter((l) => Number(l.qty) > 0).length },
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
            value={selectedInvoiceId}
            onChange={(e) => setSelectedInvoiceId(e.target.value)}
          >
            <option value="">Choose a bill</option>
            {finalizedInvoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.customerNameSnapshot}, {inv.invoiceNumber}
              </option>
            ))}
          </Select>

          {invoiceDetailQ.data && (
            <DataTable columns={itemColumns} data={invoiceDetailQ.data.items} rowKey={(it) => it.id} />
          )}

          <Textarea
            label="Why did it come back?"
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
        open={Boolean(applyModalCn)}
        onClose={() => setApplyModalCn(null)}
        title={`Use credit note ${applyModalCn?.creditNoteNumber || ''}`}
        hint="Choose the bill the customer should pay less on."
        facts={[
          { label: 'Customer', value: applyModalCn?.customerName },
          { label: 'Left on it', value: formatCurrency(applyModalCn?.remainingAmount, currency) },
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
            {formatCurrency(applyModalCn?.remainingAmount, currency)} is left on it.
          </p>
          <Select
            label="On which bill?"
            required
            value={applyTargetInvoiceId}
            onChange={(e) => {
              setApplyTargetInvoiceId(e.target.value);
              const bill = unpaidInvoices.find((b) => b.id === e.target.value);
              const most = Math.min(Number(bill?.balanceDue ?? Infinity), Number(applyModalCn?.remainingAmount ?? 0));
              setApplyAmount(String(most));
            }}
          >
            <option value="">Choose an unpaid bill</option>
            {unpaidInvoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.invoiceNumber}, {formatCurrency(inv.balanceDue, currency)} to pay
              </option>
            ))}
          </Select>
          <Input
            label="Amount"
            type="number"
            min="0.01"
            max={Math.min(
              Number(unpaidInvoices.find((b) => b.id === applyTargetInvoiceId)?.balanceDue ?? Infinity),
              Number(applyModalCn?.remainingAmount ?? 0),
            )}
            step="0.01"
            required
            value={applyAmount}
            onChange={(e) => setApplyAmount(e.target.value)}
          />
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setApplyModalCn(null)}>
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
        side="sales"
        party={viewing?.customerName}
        bill={viewing?.invoiceNumber}
        currency={currency}
        onClose={() => setViewing(null)}
      />
      <MoneyForm
        open={Boolean(refunding)}
        onClose={() => setRefunding(null)}
        side="customer"
        isRefund
        partyId={refunding?.customerId ?? ''}
        note={refunding}
      />
    </div>
  );
}
