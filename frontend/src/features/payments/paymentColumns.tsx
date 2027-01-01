import type { ColumnDef } from '../../components/ui/DataTable';
import { RowActions } from '../../components/ui/DataTable';
import { UndoPayment } from '../../components/UndoPayment';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import type { PaymentRecord } from '../../types/api';
import { codeLabel, formatCurrency, formatDate } from '../../utils/format';

/** The columns every list of payments is made of. */
export function paymentColumns(currency: string): Record<
  'party' | 'date' | 'method' | 'purpose' | 'amount' | 'actions',
  ColumnDef<PaymentRecord>
> {
  return {
    party: {
      key: 'party',
      header: 'Name',
      render: (p) => (
        <>
          <span className="font-semibold">
            {p.customerName || p.supplierName || p.billPartyName || 'Walk-in customer'}
          </span>
          <span className="block text-ink-secondary">{p.paymentNumber}</span>
        </>
      ),
    },
    date: { key: 'paymentDate', header: 'Date', render: (p) => formatDate(p.paymentDate) },
    method: {
      key: 'paymentMethod',
      header: 'Paid by',
      render: (p) => (
        <span className="block min-w-[7rem]">
          {codeLabel(p.paymentMethod)}
          {p.referenceNumber && (
            <span className="block text-ink-secondary [overflow-wrap:anywhere]">{p.referenceNumber}</span>
          )}
          {p.accountName && <span className="block text-ink-secondary">{p.accountName}</span>}
        </span>
      ),
    },
    purpose: {
      key: 'purpose',
      header: 'For',
      render: (p) => (
        <span className="whitespace-normal">
          {p.noteNumber ? `Returned goods, ${p.noteNumber}` : p.billNumbers || 'Paid ahead or opening balance'}
        </span>
      ),
    },
    amount: {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (p) => <span className="font-semibold">{formatCurrency(p.amount, currency)}</span>,
    },
    actions: {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) => (
        <RowActions>
          {p.partyType === 'customer' && (
            <WhatsAppShareButton
              compact
              variant="ghost"
              documentType="PAYMENT_RECEIPT"
              documentId={p.id}
              documentNumber={p.paymentNumber}
              customerName={p.customerName ?? p.billPartyName ?? null}
              customerPhone={p.customerPhone}
              totalAmount={p.amount}
              currency={currency}
            />
          )}
          <UndoPayment payment={p} />
        </RowActions>
      ),
    },
  };
}
