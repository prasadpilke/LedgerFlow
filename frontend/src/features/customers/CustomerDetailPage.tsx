import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AccountTable, saveAccountCsv, type AccountEntry } from '../../components/AccountTable';
import { QuickAddCustomerModal } from '../../components/quick-add';
import { UndoPayment } from '../../components/UndoPayment';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet, StatusBadge, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { LoadError } from '../../components/ui/LoadError';
import { Tabs } from '../../components/ui/Tabs';
import { salesDocStatus } from '../../lib/salesDocs';
import { useAuth } from '../../providers/AuthProvider';
import { MoneyForm } from '../payments/MoneyForm';
import { apiClient } from '../../services/apiClient';
import type { Customer, PaymentRecord, SalesInvoice } from '../../types/api';
import { codeLabel, formatCurrency, formatDues, formatDate } from '../../utils/format';

interface CreditNoteRow {
  id: string;
  creditNoteNumber: string;
  issueDate: string;
  totalAmount: string;
  remainingAmount: string;
  status: string;
}

/** One customer: what they bought, paid and still have to pay. */
export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg, hasPermission } = useAuth();
  const currency = activeOrg?.currency || 'INR';
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<'ledger' | 'invoices' | 'credits'>('ledger');

  const detailQ = useQuery({
    queryKey: ['customer-detail', id],
    queryFn: () =>
      apiClient.get<{
        customer: Customer;
        invoices: SalesInvoice[];
        payments: PaymentRecord[];
        creditNotes?: CreditNoteRow[];
        openCreditBalance?: string;
        outstandingAmount: string;
        ledger?: AccountEntry[];
      }>(`/customers/${id}`),
    enabled: Boolean(id),
  });

  const d = detailQ.data;

  const money = (amount: string | number) => formatCurrency(amount, currency);

  const invoiceColumns: ColumnDef<SalesInvoice>[] = [
    {
      key: 'invoiceNumber',
      header: 'Bill no.',
      render: (inv) => (
        <Link to={`/sales/invoices/${inv.id}`} className="font-semibold text-brand hover:underline">
          {inv.invoiceNumber}
        </Link>
      ),
    },
    { key: 'invoiceDate', header: 'Date', render: (inv) => formatDate(inv.invoiceDate) },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (inv) => money(inv.grandTotal) },
    { key: 'status', header: 'Status', render: (inv) => <StatusBadge status={salesDocStatus(inv)} /> },
  ];

  const paymentColumns: ColumnDef<PaymentRecord>[] = [
    { key: 'paymentNumber', header: 'Receipt no.', render: (pay) => <span className="font-semibold">{pay.paymentNumber}</span> },
    { key: 'paymentDate', header: 'Date', render: (pay) => formatDate(pay.paymentDate) },
    { key: 'paymentMethod', header: 'Paid by', render: (pay) => codeLabel(pay.paymentMethod) },
    { key: 'purpose', header: 'For', render: (pay) => pay.noteNumber || pay.billNumbers || 'Paid ahead' },
    { key: 'amount', header: 'Amount', align: 'right', render: (pay) => money(pay.amount) },
    { key: 'actions', header: '', align: 'right', render: (pay) => <UndoPayment payment={pay} /> },
  ];

  const creditColumns: ColumnDef<CreditNoteRow>[] = [
    { key: 'creditNoteNumber', header: 'Credit note no.', render: (cn) => <span className="font-semibold">{cn.creditNoteNumber}</span> },
    { key: 'issueDate', header: 'Date', render: (cn) => formatDate(cn.issueDate) },
    { key: 'totalAmount', header: 'Amount', align: 'right', render: (cn) => money(cn.totalAmount) },
    { key: 'remainingAmount', header: 'Still to use', align: 'right', render: (cn) => money(cn.remainingAmount) },
    { key: 'status', header: 'Status', render: (cn) => <StatusBadge status={cn.status} /> },
  ];

  const c = d?.customer;
  const creditLimit = Number(c?.creditLimit ?? 0);

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ to: '/contacts/customers', label: 'All customers' }}
        title={c?.name || 'Customer'}
        subtitle={
          c &&
          ([c.phone, c.email, c.gstin && `GSTIN ${c.gstin}`, c.billingAddress, c.state].filter(Boolean).join(', ') ||
            'No contact details saved')
        }
        actions={
          d && (
            <>
              {d.customer.status === 'active' && hasPermission('invoices:create') && (
                <LinkButton to={`/sales/new?customerId=${id}`}>New bill</LinkButton>
              )}
              {hasPermission('payment_receipts:create') && (
                <Button variant="secondary" onClick={() => setPaying(true)}>
                  Take a payment
                </Button>
              )}
              {hasPermission('customers:edit') && (
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
              {Boolean(d.ledger?.length) && (
                <Button variant="secondary" onClick={() => saveAccountCsv(d.customer.name, d.ledger ?? [], 'customer')}>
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
                label: 'Owes you',
                value: formatDues(d.outstandingAmount, currency),
                note: creditLimit > 0 ? `Credit limit ${money(creditLimit)}` : undefined,
                tone: Number(d.outstandingAmount) > 0 ? 'warning' : undefined,
              },
              { label: 'Credit notes still to use', value: money(d.openCreditBalance ?? '0') },
            ]}
          />

          <Tabs
            label="Customer records"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'ledger', label: 'Account' },
              { id: 'invoices', label: `Invoices and payments (${d.invoices.length + d.payments.length})` },
              { id: 'credits', label: `Credit notes (${d.creditNotes?.length ?? 0})` },
            ]}
          />

          {tab === 'ledger' && (
            <AccountTable
              currency={currency}
              entries={d.ledger ?? []}
              side="customer"
            />
          )}

          {tab === 'invoices' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <Sheet title="Invoices">
                <DataTable
                  bare
                  columns={invoiceColumns}
                  data={d.invoices}
                  rowKey={(inv) => inv.id}
                  emptyTitle="No invoices yet"
                  emptyMessage="Bills you make for this customer show up here."
                />
              </Sheet>
              <Sheet title="Payments received">
                <DataTable
                  bare
                  columns={paymentColumns}
                  data={d.payments}
                  rowKey={(pay) => pay.id}
                  emptyTitle="No payments yet"
                  emptyMessage="Money this customer pays you shows up here."
                />
              </Sheet>
            </div>
          )}

          {tab === 'credits' && (
            <>
              <DataTable
                columns={creditColumns}
                data={d.creditNotes ?? []}
                rowKey={(cn) => cn.id}
                emptyTitle="No credit notes yet"
                emptyMessage="You get one when this customer returns goods."
              />
              <Link to="/sales/returns" className="inline-block text-sm font-semibold text-brand hover:underline">
                Open sales returns
              </Link>
            </>
          )}
        </>
      )}

      <MoneyForm open={paying} onClose={() => setPaying(false)} side="customer" partyId={id} />
      <QuickAddCustomerModal open={editing} onClose={() => setEditing(false)} editing={d?.customer} />
    </div>
  );
}
