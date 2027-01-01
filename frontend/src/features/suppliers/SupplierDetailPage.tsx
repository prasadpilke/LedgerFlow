import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AccountTable, saveAccountCsv, type AccountEntry } from '../../components/AccountTable';
import { QuickAddSupplierModal } from '../../components/quick-add';
import { UndoPayment } from '../../components/UndoPayment';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { LoadError } from '../../components/ui/LoadError';
import { Tabs } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { MoneyForm } from '../payments/MoneyForm';
import { apiClient } from '../../services/apiClient';
import type { PaymentRecord, Purchase, Supplier } from '../../types/api';
import { codeLabel, formatCurrency, formatDues, formatDate } from '../../utils/format';

interface DebitNoteRow {
  id: string;
  debitNoteNumber: string;
  issueDate: string;
  totalAmount: string;
  remainingAmount: string;
  status: string;
}

/** One supplier: what was bought, paid and is still to be paid. */
export function SupplierDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<'ledger' | 'purchases' | 'debits'>('ledger');

  const detailQ = useQuery({
    queryKey: ['supplier-detail', id],
    queryFn: () =>
      apiClient.get<{
        supplier: Supplier;
        purchases: Purchase[];
        payments: PaymentRecord[];
        debitNotes?: DebitNoteRow[];
        openDebitBalance?: string;
        outstandingAmount: string;
        ledger?: AccountEntry[];
      }>(`/suppliers/${id}`),
    enabled: Boolean(id),
  });

  const d = detailQ.data;

  const money = (amount: string | number) => formatCurrency(amount, currency);

  const billColumns: ColumnDef<Purchase>[] = [
    {
      key: 'purchaseNumber',
      header: 'Bill no.',
      render: (pur) => (
        <Link to={`/purchases/${pur.id}`} className="font-semibold text-brand hover:underline">
          {pur.purchaseNumber}
        </Link>
      ),
    },
    { key: 'purchaseDate', header: 'Date', render: (pur) => formatDate(pur.purchaseDate) },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (pur) => money(pur.grandTotal) },
    { key: 'status', header: 'Status', render: (pur) => <StatusBadge status={pur.status} /> },
  ];

  const paymentColumns: ColumnDef<PaymentRecord>[] = [
    { key: 'paymentNumber', header: 'Payment no.', render: (pay) => <span className="font-semibold">{pay.paymentNumber}</span> },
    { key: 'paymentDate', header: 'Date', render: (pay) => formatDate(pay.paymentDate) },
    { key: 'paymentMethod', header: 'Paid by', render: (pay) => codeLabel(pay.paymentMethod) },
    { key: 'purpose', header: 'For', render: (pay) => pay.noteNumber || pay.billNumbers || 'Paid ahead' },
    { key: 'amount', header: 'Amount', align: 'right', render: (pay) => money(pay.amount) },
    { key: 'actions', header: '', align: 'right', render: (pay) => <UndoPayment payment={pay} /> },
  ];

  const debitColumns: ColumnDef<DebitNoteRow>[] = [
    { key: 'debitNoteNumber', header: 'Debit note no.', render: (dn) => <span className="font-semibold">{dn.debitNoteNumber}</span> },
    { key: 'issueDate', header: 'Date', render: (dn) => formatDate(dn.issueDate) },
    { key: 'totalAmount', header: 'Amount', align: 'right', render: (dn) => money(dn.totalAmount) },
    { key: 'remainingAmount', header: 'Still to use', align: 'right', render: (dn) => money(dn.remainingAmount) },
    { key: 'status', header: 'Status', render: (dn) => <StatusBadge status={dn.status} /> },
  ];

  const s = d?.supplier;

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ to: '/contacts/suppliers', label: 'All suppliers' }}
        title={s?.name || 'Supplier'}
        subtitle={
          s &&
          ([s.contactPerson, s.phone, s.email, s.gstin && `GSTIN ${s.gstin}`, s.address, s.state].filter(Boolean).join(', ') ||
            'No contact details saved')
        }
        actions={
          d && (
            <>
              {d.supplier.status === 'active' && hasPermission('purchase_bills:create') && (
                <LinkButton to={`/purchases/new?supplierId=${id}`}>New purchase bill</LinkButton>
              )}
              {hasPermission('payments_made:create') && (
                <Button variant="secondary" onClick={() => setPaying(true)}>
                  Pay them
                </Button>
              )}
              {hasPermission('vendors:edit') && (
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
              {Boolean(d.ledger?.length) && (
                <Button variant="secondary" onClick={() => saveAccountCsv(d.supplier.name, d.ledger ?? [], 'supplier')}>
                  <Download className="h-4 w-4" strokeWidth={1.75} />
                  Save account as CSV
                </Button>
              )}
            </>
          )
        }
      />

      {detailQ.isError && <LoadError onRetry={() => void detailQ.refetch()} />}

      {d && (
        <>
          <Totals
            items={[
              {
                label: 'You owe',
                value: formatDues(d.outstandingAmount, currency),
                note: s?.paymentTerms ? `Payment terms: ${s.paymentTerms}` : undefined,
                tone: Number(d.outstandingAmount) > 0 ? 'warning' : undefined,
              },
              { label: 'Debit notes still to use', value: money(d.openDebitBalance ?? '0') },
            ]}
          />

          <Tabs
            label="Supplier records"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'ledger', label: 'Account' },
              { id: 'purchases', label: `Bills and payments (${d.purchases.length + d.payments.length})` },
              { id: 'debits', label: `Debit notes (${d.debitNotes?.length ?? 0})` },
            ]}
          />

          {tab === 'ledger' && (
            <AccountTable
              currency={currency}
              entries={d.ledger ?? []}
              side="supplier"
            />
          )}

          {tab === 'purchases' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <Sheet title="Purchase bills">
                <DataTable
                  bare
                  columns={billColumns}
                  data={d.purchases}
                  rowKey={(pur) => pur.id}
                  emptyTitle="No bills yet"
                  emptyMessage="Bills from this supplier show up here."
                />
              </Sheet>
              <Sheet title="Payments made">
                <DataTable
                  bare
                  columns={paymentColumns}
                  data={d.payments}
                  rowKey={(pay) => pay.id}
                  emptyTitle="No payments yet"
                  emptyMessage="Money you pay this supplier shows up here."
                />
              </Sheet>
            </div>
          )}

          {tab === 'debits' && (
            <>
              <DataTable
                columns={debitColumns}
                data={d.debitNotes ?? []}
                rowKey={(dn) => dn.id}
                emptyTitle="No debit notes yet"
                emptyMessage="You get one when you send goods back."
              />
              <Link to="/purchases/returns" className="inline-block text-sm font-semibold text-brand hover:underline">
                Open purchase returns
              </Link>
            </>
          )}
        </>
      )}

      <MoneyForm open={paying} onClose={() => setPaying(false)} side="supplier" partyId={id} />
      <QuickAddSupplierModal open={editing} onClose={() => setEditing(false)} editing={d?.supplier} />
    </div>
  );
}
