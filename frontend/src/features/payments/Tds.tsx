import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Purchase, SalesInvoice } from '../../types/api';
import { formatCurrency, formatDate, todayIso } from '../../utils/format';
import type { MoneySide } from './MoneyForm';

interface TdsRow {
  entry: {
    id: string;
    entryNumber: string;
    entryDate: string;
    sectionCode: string;
    ratePercent: string;
    baseAmount: string;
    tdsAmount: string;
    certificateNumber: string | null;
  };
  customerName: string | null;
  supplierName: string | null;
  billNumber: string | null;
}

const directionOf = (side: MoneySide) => (side === 'customer' ? 'receivable' : 'payable');

/** TDS that was kept back, and lowered what is still to be paid on a bill. */
export function TdsList({ side }: { side: MoneySide }) {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';
  const [removing, setRemoving] = useState<TdsRow | null>(null);
  const mayRemove = hasPermission(side === 'customer' ? 'payment_receipts:delete' : 'payments_made:delete');

  const listQ = useQuery({
    queryKey: ['payments', 'tds', side, activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: TdsRow[] }>(`/payments/tds?direction=${directionOf(side)}`),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/payments/tds/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'payments', { businessId: activeOrg?.organizationId });
      setRemoving(null);
      showToast('success', 'TDS entry removed');
    },
    onError: (err) => {
      setRemoving(null);
      showToast('error', 'The entry was not removed', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<TdsRow>[] = [
    {
      key: 'name',
      header: side === 'customer' ? 'Customer' : 'Supplier',
      render: (r) => (
        <>
          <span className="font-semibold">{r.customerName || r.supplierName || '-'}</span>
          <span className="block text-ink-secondary">{r.entry.entryNumber}</span>
        </>
      ),
    },
    { key: 'billNumber', header: 'Bill', render: (r) => r.billNumber || '-' },
    { key: 'entryDate', header: 'Date', render: ({ entry }) => formatDate(entry.entryDate) },
    {
      key: 'sectionCode',
      header: 'Section',
      render: ({ entry }) => `${entry.sectionCode}, ${Number(entry.ratePercent)}%`,
    },
    { key: 'certificateNumber', header: 'Certificate no.', render: ({ entry }) => entry.certificateNumber || '-' },
    {
      key: 'baseAmount',
      header: 'On an amount of',
      align: 'right',
      render: ({ entry }) => formatCurrency(entry.baseAmount, currency),
    },
    {
      key: 'tdsAmount',
      header: 'TDS',
      align: 'right',
      render: ({ entry }) => <span className="font-semibold">{formatCurrency(entry.tdsAmount, currency)}</span>,
    },
    ...(mayRemove
      ? [
          {
            key: 'actions',
            header: '',
            align: 'right' as const,
            render: (r: TdsRow) => (
              <RowActions>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(r)}>
                  Remove
                </Button>
              </RowActions>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={({ entry }) => entry.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        emptyTitle="No TDS entries yet"
        emptyMessage={
          side === 'customer'
            ? 'Add one when a customer pays you less because they deducted TDS.'
            : 'Add one when you pay a supplier less because you deducted TDS.'
        }
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && removeMutation.mutate(removing.entry.id)}
        title="Remove this TDS entry?"
        message={`${formatCurrency(removing?.entry.tdsAmount, currency)} is to be paid again${
          removing?.billNumber ? ` on ${removing.billNumber}` : ''
        }.`}
        confirmLabel="Remove"
        isLoading={removeMutation.isPending}
      />
    </>
  );
}

export function TdsForm({ open, onClose, side }: { open: boolean; onClose: () => void; side: MoneySide }) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const orgId = activeOrg?.organizationId;
  const currency = activeOrg?.currency || 'INR';
  const isCustomer = side === 'customer';

  const empty = { billId: '', date: todayIso(), section: '194C', rate: '2', base: '', certificate: '', notes: '' };
  const [form, setForm] = useState(empty);
  const set = (change: Partial<typeof empty>) => setForm((f) => ({ ...f, ...change }));
  useEffect(() => {
    if (open) setForm(empty);
  }, [open]);

  const billsQ = useQuery({
    queryKey: [isCustomer ? 'sales-invoices' : 'purchases', 'money-form', orgId],
    queryFn: () =>
      apiClient.getAll<SalesInvoice | Purchase>(
        isCustomer ? '/sales/invoices?status=unpaid' : '/purchases?status=unpaid',
      ),
    enabled: open,
  });
  const bills = (billsQ.data?.items ?? []).map((b) => ({
    id: b.id,
    number: 'invoiceNumber' in b ? b.invoiceNumber : b.purchaseNumber,
    name: 'invoiceNumber' in b ? b.customerNameSnapshot : b.supplierNameSnapshot,
    due: b.balanceDue,
    withoutGst: Number(b.grandTotal) - Number(b.taxAmount),
  }));
  const bill = bills.find((b) => b.id === form.billId);

  const save = useMutation({
    mutationFn: () =>
      apiClient.post('/payments/tds', {
        direction: directionOf(side),
        [isCustomer ? 'salesInvoiceId' : 'purchaseId']: form.billId,
        entryDate: form.date,
        sectionCode: form.section,
        ratePercent: Number(form.rate),
        baseAmount: Number(form.base),
        certificateNumber: form.certificate || undefined,
        notes: form.notes || undefined,
      }),
    onSuccess: () => {
      syncEntity(qc, 'payments', { businessId: orgId });
      showToast('success', 'TDS entry saved');
      onClose();
    },
    onError: (err) => showToast('error', 'The TDS entry was not saved', apiErrorMessage(err)),
  });

  return (
    <Slip
      open={open}
      onClose={onClose}
      title={isCustomer ? 'TDS a customer deducted' : 'TDS you deducted'}
      hint={
        isCustomer
          ? 'Tax the customer kept back and pays to the government for you. It lowers what they owe on the bill.'
          : 'Tax you keep back and pay to the government for the supplier. It lowers what you owe on the bill.'
      }
      facts={[
        { label: isCustomer ? 'Customer' : 'Supplier', value: bill?.name },
        { label: 'Still to pay', value: bill && formatCurrency(bill.due, currency) },
        { label: 'TDS', value: formatCurrency((Number(form.base) * Number(form.rate)) / 100, currency) },
        { label: 'Date', value: formatDate(form.date) },
      ]}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Select
          label="From which bill?"
          required
          value={form.billId}
          onChange={(e) => {
            const chosen = bills.find((b) => b.id === e.target.value);
            set({ billId: e.target.value, ...(chosen && { base: chosen.withoutGst.toFixed(2) }) });
          }}
        >
          <option value="">Choose an unpaid bill</option>
          {bills.map((b) => (
            <option key={b.id} value={b.id}>
              {b.number}, {b.name}, {formatCurrency(b.due, currency)} to pay
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            label="Section"
            required
            minLength={2}
            maxLength={30}
            value={form.section}
            onChange={(e) => set({ section: e.target.value })}
          />
          <Input
            label="Rate (%)"
            type="number"
            min="0.01"
            max="100"
            step="0.01"
            required
            value={form.rate}
            onChange={(e) => set({ rate: e.target.value })}
          />
          <Input
            label="On an amount of"
            type="number"
            min="0.01"
            step="0.01"
            required
            description="Usually the bill without GST"
            value={form.base}
            onChange={(e) => set({ base: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Date"
            type="date"
            required
            max={todayIso()}
            value={form.date}
            onChange={(e) => set({ date: e.target.value })}
          />
          <Input
            label="Certificate no. (optional)"
            value={form.certificate}
            onChange={(e) => set({ certificate: e.target.value })}
          />
        </div>
        <Input label="Note (optional)" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        <SlipFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={save.isPending}>
            Save TDS entry
          </Button>
        </SlipFooter>
      </form>
    </Slip>
  );
}
