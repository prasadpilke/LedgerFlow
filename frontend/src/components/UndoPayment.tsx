import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { syncEntity } from '../lib/syncCache';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../services/apiClient';
import type { PaymentRecord } from '../types/api';
import { formatCurrency } from '../utils/format';
import { PaymentFields, paymentPayload, type PaymentDetails } from './PaymentFields';
import { Button } from './ui/Button';
import { Facts } from './ui/Card';
import { Input } from './ui/Input';
import { LoadError } from './ui/LoadError';
import { Modal } from './ui/Modal';
import { Choice } from './ui/Tabs';
import { Textarea } from './ui/Textarea';

/** What the lists know about a payment. The popup itself asks the server for the rest. */
type PaymentRef = Pick<PaymentRecord, 'id' | 'paymentNumber' | 'partyType'>;

/**
 * The button behind every saved payment. It opens a popup that shows what was entered, to put right what is
 * wrong in it or to take the whole payment out.
 */
export function UndoPayment({ payment }: { payment: PaymentRef }) {
  const { hasPermission } = useAuth();
  const [open, setOpen] = useState(false);

  if (!hasPermission(payment.partyType === 'customer' ? 'payment_receipts:delete' : 'payments_made:delete')) {
    return null;
  }
  const close = () => setOpen(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Edit or undo ${payment.paymentNumber}`}
        onClick={() => setOpen(true)}
      >
        Edit or undo
      </Button>
      <Modal open={open} onClose={close} title={`Edit or undo ${payment.paymentNumber}`}>
        {open && <SavedPayment id={payment.id} onClose={close} />}
      </Modal>
    </>
  );
}

function SavedPayment({ id, onClose }: { id: string; onClose: () => void }) {
  const paymentQ = useQuery({
    queryKey: ['payment', id],
    queryFn: () => apiClient.get<PaymentRecord>(`/payments/${id}`),
    // The form starts from this answer, so it must not be an old one.
    gcTime: 0,
  });
  if (paymentQ.isError) return <LoadError onRetry={() => void paymentQ.refetch()} />;
  if (!paymentQ.data) return <p className="py-6 text-sm text-ink-secondary">Loading…</p>;
  return <CorrectionForm payment={paymentQ.data} onClose={onClose} />;
}

function CorrectionForm({ payment, onClose }: { payment: PaymentRecord; onClose: () => void }) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [what, setWhat] = useState<'edit' | 'undo'>('edit');
  const [amount, setAmount] = useState(String(Number(payment.amount)));
  const [details, setDetails] = useState<PaymentDetails>({
    date: payment.paymentDate,
    method: payment.paymentMethod,
    accountId: payment.bankAccountId ?? '',
    reference: payment.referenceNumber ?? '',
  });
  const [notes, setNotes] = useState(payment.notes ?? '');

  const money = (value: string | number) => formatCurrency(value, activeOrg?.currency);
  const amountChanged = Number(amount) !== Number(payment.amount);
  const changed =
    amountChanged ||
    details.date !== payment.paymentDate ||
    details.method !== payment.paymentMethod ||
    (details.accountId || null) !== payment.bankAccountId ||
    details.reference !== (payment.referenceNumber ?? '') ||
    notes !== (payment.notes ?? '');

  const save = useMutation({
    mutationFn: () =>
      what === 'undo'
        ? apiClient.post(`/payments/${payment.id}/undo`)
        : apiClient.put(`/payments/${payment.id}`, {
            amount: Number(amount),
            ...paymentPayload(details),
            notes: notes || undefined,
          }),
    onSuccess: () => {
      syncEntity(qc, 'payments', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'creditNotes', { businessId: activeOrg?.organizationId });
      showToast('success', `${payment.paymentNumber} was ${what === 'undo' ? 'undone' : 'corrected'}`);
      onClose();
    },
    onError: (err) =>
      showToast(
        'error',
        what === 'undo' ? 'The payment was not undone' : 'The payment was not changed',
        apiErrorMessage(err),
      ),
  });

  const usedFor = payment.noteNumber ?? payment.billNumbers;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Facts
        items={[
          {
            label: payment.direction === 'incoming' ? 'From' : 'To',
            value: payment.customerName ?? payment.supplierName ?? payment.billPartyName ?? 'Walk-in customer',
          },
          { label: 'For', value: usedFor ?? 'Paid ahead or opening balance' },
          { label: 'Saved amount', value: money(payment.amount) },
        ]}
      />
      <Choice
        label="What do you want to do?"
        options={[
          { id: 'edit', label: 'Correct a mistake' },
          { id: 'undo', label: 'Undo the whole payment' },
        ]}
        value={what}
        onChange={setWhat}
      />

      {what === 'edit' ? (
        <>
          <Input
            label="Amount"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <PaymentFields value={details} onChange={setDetails} moneyIn={payment.direction === 'incoming'} />
          <Textarea
            label="Note (optional)"
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {amountChanged && Number(amount) > 0 && (
            <p className="text-sm text-ink-secondary">
              {money(payment.amount)} becomes {money(amount)}
              {payment.billNumbers
                ? `. It is used for ${payment.billNumbers} first. Anything above that pays the oldest bill, or stays as paid ahead.`
                : '.'}
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-ink">
          {money(payment.amount)} is taken out of your books
          {payment.noteNumber
            ? `, and ${payment.noteNumber} can be used again`
            : payment.billNumbers
              ? `, and ${payment.billNumbers} ${payment.billNumbers.includes(',') ? 'are' : 'is'} open again for that amount`
              : ''}
          . Use this only for a payment that never happened.
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        {what === 'edit' ? (
          <Button type="submit" isLoading={save.isPending} disabled={!changed}>
            Save changes
          </Button>
        ) : (
          <Button type="submit" variant="danger" isLoading={save.isPending}>
            Undo payment
          </Button>
        )}
      </div>
    </form>
  );
}
