import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  newPaymentDetails,
  newSaveKey,
  PaymentFields,
  paymentPayload,
  type PaymentDetails,
} from '../../components/PaymentFields';
import { QuickAddCustomerModal, QuickAddSupplierModal } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, Purchase, SalesInvoice, Supplier } from '../../types/api';
import { codeLabel, formatCurrency, formatDate } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';

export type MoneySide = 'customer' | 'supplier';

interface OpenNote {
  id: string;
  creditNoteNumber?: string;
  debitNoteNumber?: string;
  remainingAmount: string;
  customerId?: string | null;
  customerName?: string | null;
  supplierId?: string;
  supplierName?: string | null;
}

const WORDS = {
  customer: {
    pay: 'Take a payment',
    payHint: 'Choose a bill and its amount is filled in for you.',
    refund: 'Give money back',
    refundHint: 'For goods a customer brought back, or money they paid ahead.',
    note: 'credit note',
  },
  supplier: {
    pay: 'Pay a supplier',
    payHint: 'Choose a bill and its amount is filled in for you.',
    refund: 'Refund from a supplier',
    refundHint: 'For goods you sent back, or money you paid ahead.',
    note: 'debit note',
  },
};

/**
 * Money from or to a customer or a supplier. A refund needs a reason: the note of a return, or money
 * that was paid ahead.
 */
export function MoneyForm({
  open,
  onClose,
  side,
  isRefund = false,
  partyId: presetPartyId = '',
  note: presetNote,
}: {
  open: boolean;
  onClose: () => void;
  side: MoneySide;
  isRefund?: boolean;
  partyId?: string;
  /** The note this refund is for. */
  note?: { id: string; remainingAmount: string } | null;
}) {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const orgId = activeOrg?.organizationId;
  const currency = activeOrg?.currency || 'INR';
  const words = WORDS[side];
  const fromCustomer = side === 'customer';

  const [partyId, setPartyId] = useState('');
  const [billId, setBillId] = useState('');
  const [noteId, setNoteId] = useState('');
  const [amount, setAmount] = useState('');
  const [details, setDetails] = useState<PaymentDetails>(newPaymentDetails());
  const [notes, setNotes] = useState('');
  const [saveKey, setSaveKey] = useState('');
  const [newName, setNewName] = useState<string | null>(null);
  const [created, setCreated] = useState<Array<Customer | Supplier>>([]);

  useEffect(() => {
    if (!open) return;
    setPartyId(presetPartyId);
    setBillId('');
    setNoteId(presetNote?.id ?? '');
    setAmount(presetNote ? String(Number(presetNote.remainingAmount)) : '');
    setDetails(newPaymentDetails(fromCustomer ? 'upi' : 'bank_transfer'));
    setNotes('');
    setSaveKey(newSaveKey(`${side}-money`));
  }, [open, side, isRefund, presetPartyId, presetNote, fromCustomer]);

  const partiesQ = useQuery({
    queryKey: [fromCustomer ? 'customers' : 'suppliers', 'money-form', orgId],
    queryFn: () => apiClient.getAll<Customer | Supplier>(fromCustomer ? '/customers' : '/suppliers'),
    enabled: open,
  });
  const billsQ = useQuery({
    queryKey: [fromCustomer ? 'sales-invoices' : 'purchases', 'money-form', orgId],
    queryFn: () =>
      apiClient.getAll<SalesInvoice | Purchase>(
        fromCustomer ? '/sales/invoices?status=unpaid' : '/purchases?status=unpaid',
      ),
    enabled: open && !isRefund,
  });
  const notesQ = useQuery({
    queryKey: [fromCustomer ? 'credit-notes' : 'debit-notes', 'money-form', orgId],
    queryFn: () => apiClient.getAll<OpenNote>(fromCustomer ? '/credit-notes?status=open' : '/debit-notes?status=open'),
    enabled: open && isRefund,
  });

  const parties = mergeCreated(partiesQ.data?.items, created);
  const bills = (billsQ.data?.items ?? [])
    .map((b) =>
      'invoiceNumber' in b
        ? {
            id: b.id,
            number: b.invoiceNumber,
            partyId: b.customerId ?? '',
            name: b.customerNameSnapshot,
            due: b.balanceDue,
            currency: b.currencyCode || currency,
          }
        : {
            id: b.id,
            number: b.purchaseNumber,
            partyId: b.supplierId,
            name: b.supplierNameSnapshot,
            due: b.balanceDue,
            currency,
          },
    )
    .filter((b) => !partyId || b.partyId === partyId);
  const openNotes = (notesQ.data?.items ?? [])
    .map((n) => ({
      id: n.id,
      number: n.creditNoteNumber ?? n.debitNoteNumber ?? '',
      partyId: n.customerId ?? n.supplierId ?? '',
      name: n.customerName ?? n.supplierName ?? 'Walk-in customer',
      left: n.remainingAmount,
    }))
    .filter((n) => !partyId || n.partyId === partyId || n.id === noteId);
  const bill = bills.find((b) => b.id === billId);
  const note = openNotes.find((n) => n.id === noteId);

  const save = useMutation({
    mutationFn: () =>
      apiClient.post<{ settled?: Array<{ number: string; amount: string }> }>('/payments', {
        partyType: side,
        isRefund,
        [fromCustomer ? 'customerId' : 'supplierId']: partyId || undefined,
        [fromCustomer ? 'salesInvoiceId' : 'purchaseId']: billId || undefined,
        [fromCustomer ? 'creditNoteId' : 'debitNoteId']: noteId || undefined,
        amount: Number(amount),
        ...paymentPayload(details),
        notes: notes || undefined,
        idempotencyKey: saveKey,
      }),
    onSuccess: (saved) => {
      syncEntity(qc, 'payments', { businessId: orgId });
      syncEntity(qc, 'creditNotes', { businessId: orgId });
      const paid = (saved.settled ?? []).reduce((sum, s) => sum + Number(s.amount), 0);
      const ahead = Number(amount) - paid;
      showToast(
        'success',
        isRefund ? 'Refund saved' : 'Payment saved',
        isRefund || billId
          ? undefined
          : [
              saved.settled?.length ? `Used for ${saved.settled.map((s) => s.number).join(', ')}.` : '',
              ahead > 0.005 ? `${formatCurrency(ahead, currency)} is for the opening balance or kept as paid ahead.` : '',
            ]
              .filter(Boolean)
              .join(' ') || undefined,
      );
      onClose();
    },
    onError: (err) => showToast('error', isRefund ? 'The refund was not saved' : 'The payment was not saved', apiErrorMessage(err)),
  });

  const QuickAdd = fromCustomer ? QuickAddCustomerModal : QuickAddSupplierModal;

  return (
    <>
      <Slip
        open={open}
        onClose={onClose}
        title={isRefund ? words.refund : words.pay}
        hint={isRefund ? words.refundHint : words.payHint}
        facts={[
          {
            label: fromCustomer ? 'Customer' : 'Supplier',
            value: bill?.name ?? note?.name ?? parties.find((x) => x.id === partyId)?.name,
          },
          ...(bill ? [{ label: 'Still to pay', value: formatCurrency(bill.due, bill.currency) }] : []),
          ...(note ? [{ label: `Left on the ${words.note}`, value: formatCurrency(note.left, currency) }] : []),
          { label: 'Amount', value: amount && formatCurrency(amount, bill?.currency ?? currency) },
          { label: 'Date', value: formatDate(details.date) },
          { label: 'Paid by', value: codeLabel(details.method) },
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
            label={fromCustomer ? 'Customer' : 'Supplier'}
            required={!billId && !noteId}
            value={partyId}
            onChange={(e) => {
              setPartyId(e.target.value);
              setBillId('');
              setNoteId('');
            }}
            addNewLabel={fromCustomer ? 'New customer' : 'New supplier'}
            onAddNew={
              !isRefund && hasPermission(fromCustomer ? 'customers:create' : 'vendors:create') ? setNewName : undefined
            }
          >
            <option value="">{fromCustomer ? 'Choose a customer' : 'Choose a supplier'}</option>
            {parties.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>

          {isRefund ? (
            <Select
              label="What is it for?"
              value={noteId}
              onChange={(e) => {
                const chosen = openNotes.find((n) => n.id === e.target.value);
                setNoteId(e.target.value);
                if (chosen) {
                  setPartyId(chosen.partyId);
                  setAmount(String(Number(chosen.left)));
                }
              }}
            >
              <option value="">{fromCustomer ? 'Money they paid ahead' : 'Money you paid ahead'}</option>
              {openNotes.map((n) => (
                <option key={n.id} value={n.id}>
                  Returned goods: {n.number}, {n.name}, {formatCurrency(n.left, currency)} left
                </option>
              ))}
            </Select>
          ) : (
            <div>
              <Select
                label="For which bill? (optional)"
                value={billId}
                onChange={(e) => {
                  const chosen = bills.find((b) => b.id === e.target.value);
                  setBillId(e.target.value);
                  if (chosen) {
                    setPartyId(chosen.partyId);
                    setAmount(String(Number(chosen.due)));
                  }
                }}
              >
                <option value="">Oldest bills first</option>
                {bills.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.number}, {b.name}, {formatCurrency(b.due, b.currency)} to pay
                  </option>
                ))}
              </Select>
              {!billId && (
                <p className="mt-1 text-xs text-ink-secondary">
                  It pays the opening balance and the oldest bills first. What is left is kept as paid ahead.
                </p>
              )}
            </div>
          )}

          <Input
            label={bill && bill.currency !== currency ? `Amount in ${bill.currency}` : 'Amount'}
            type="number"
            min="0.01"
            max={bill ? Number(bill.due) : note ? Number(note.left) : undefined}
            step="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <PaymentFields value={details} onChange={setDetails} moneyIn={fromCustomer !== isRefund} />
          <Input label="Note (optional)" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" isLoading={save.isPending}>
              {isRefund ? 'Save refund' : 'Save payment'}
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <QuickAdd
        open={newName !== null}
        onClose={() => setNewName(null)}
        initialName={newName ?? ''}
        onCreated={(party: Customer | Supplier) => {
          setCreated((all) => [...all, party]);
          setPartyId(party.id);
        }}
      />
    </>
  );
}
